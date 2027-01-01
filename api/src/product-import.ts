import type { Prisma, Product } from '@prisma/client'
import { z } from 'zod'
import { productInput, productWriteData, type ProductInput } from './product.js'

export const PRODUCT_IMPORT_MAX_CHARS = 2_000_000
export const PRODUCT_IMPORT_MAX_ROWS = 1000
export const PRODUCT_IMPORT_MAX_ERRORS = 50

export const productImportRequest = z.object({
  format: z.enum(['json', 'csv']),
  content: z.string().min(1).max(PRODUCT_IMPORT_MAX_CHARS),
  dryRun: z.boolean().default(false),
})

const productFields = [
  'sku',
  'name',
  'description',
  'shortSummary',
  'category',
  'unit',
  'minOrderQty',
  'hsnCode',
  'gstPercent',
  'price',
  'currency',
  'discountType',
  'discountValue',
  'active',
] as const

type ImportField = (typeof productFields)[number]

const ignoredFields = ['id', 'tenantId', 'finalPrice', 'hasImage', 'imageDataUrl', 'createdAt', 'updatedAt']

// Blank values for these fields mean "not provided".
const blankIsMissing = new Set<ImportField>(['minOrderQty', 'gstPercent', 'currency', 'discountType', 'discountValue', 'active'])

function normalizeKey(key: string) {
  return key.toLowerCase().replace(/[\s_-]/g, '')
}

const fieldByKey = new Map<string, ImportField>(productFields.map((field) => [normalizeKey(field), field]))
const ignoredKeys = new Set(ignoredFields.map(normalizeKey))

export const productImportSelect = {
  id: true,
  sku: true,
  name: true,
  description: true,
  shortSummary: true,
  category: true,
  unit: true,
  minOrderQty: true,
  hsnCode: true,
  gstPercent: true,
  price: true,
  currency: true,
  discountType: true,
  discountValue: true,
  active: true,
} as const

export type ExistingImportProduct = Pick<Product, keyof typeof productImportSelect>

export interface ImportRow {
  row: number
  values: Partial<Record<ImportField, unknown>>
}

export interface ImportError {
  row: number
  sku: string
  message: string
}

export type ImportChange =
  | { kind: 'create'; input: ProductInput; active: boolean }
  | { kind: 'update'; id: string; input: ProductInput; active: boolean; previousActive: boolean }

export interface ImportPlan {
  changes: ImportChange[]
  created: number
  updated: number
  unchanged: number
  errors: ImportError[]
}

export class ProductImportError extends Error {}

function resolveKey(key: string): ImportField | null {
  const normalized = normalizeKey(key)
  const field = fieldByKey.get(normalized)
  if (field) return field
  if (ignoredKeys.has(normalized)) return null
  throw new ProductImportError(`Unknown product field "${key.slice(0, 60)}"`)
}

function parseJson(content: string): ImportRow[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch {
    throw new ProductImportError('The file is not valid JSON')
  }

  let items: unknown[]
  if (Array.isArray(parsed)) {
    items = parsed
  } else if (isRecord(parsed) && Array.isArray(parsed.products)) {
    items = parsed.products
  } else if (isRecord(parsed) && Object.keys(parsed).some((key) => normalizeKey(key) === 'sku')) {
    items = [parsed]
  } else {
    throw new ProductImportError('JSON must be a list of products')
  }

  if (items.length > PRODUCT_IMPORT_MAX_ROWS) throw tooManyRows()

  return items.map((item, index) => {
    if (!isRecord(item)) throw new ProductImportError(`Item ${index + 1} is not a product object`)
    const values: ImportRow['values'] = {}
    const seen = new Set<ImportField>()
    for (const [key, value] of Object.entries(item)) {
      const field = resolveKey(key)
      if (!field) continue
      if (seen.has(field)) throw new ProductImportError(`Item ${index + 1} has the field "${field}" more than once`)
      seen.add(field)
      if (value === null) continue
      values[field] = value
    }
    return { row: index + 1, values }
  })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function tooManyRows() {
  return new ProductImportError(`Import up to ${PRODUCT_IMPORT_MAX_ROWS} products at a time`)
}

export function parseCsvRecords(content: string): { line: number; cells: string[] }[] {
  const records: { line: number; cells: string[] }[] = []
  let cells: string[] = []
  let cell = ''
  let quoted = false
  let closedQuote = false
  let line = 1
  let startLine = 1

  const endCell = () => {
    cells.push(cell)
    cell = ''
    closedQuote = false
  }
  const endRecord = () => {
    endCell()
    if (cells.some((value) => value.trim() !== '')) records.push({ line: startLine, cells })
    cells = []
    if (records.length > PRODUCT_IMPORT_MAX_ROWS + 1) throw tooManyRows()
  }

  for (let index = 0; index < content.length; index += 1) {
    const char = content[index]
    if (quoted) {
      if (char === '"') {
        if (content[index + 1] === '"') {
          cell += '"'
          index += 1
        } else {
          quoted = false
          closedQuote = true
        }
      } else {
        if (char === '\n') line += 1
        cell += char
      }
      continue
    }

    if (char === ',') {
      endCell()
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && content[index + 1] === '\n') index += 1
      endRecord()
      line += 1
      startLine = line
    } else if (char === '"' && cell.trim() === '' && !closedQuote) {
      cell = ''
      quoted = true
    } else if (closedQuote) {
      if (char?.trim() !== '') throw new ProductImportError(`Unexpected text after a quoted value on line ${line}`)
    } else {
      cell += char
    }
  }

  if (quoted) throw new ProductImportError(`A quoted value starting on line ${startLine} is not closed`)
  if (cell !== '' || cells.length > 0 || closedQuote) endRecord()
  return records
}

function unescapeFormula(value: string) {
  return /^'+[=+\-@\t\r]/.test(value) ? value.slice(1) : value
}

function parseCsv(content: string): ImportRow[] {
  const [header, ...records] = parseCsvRecords(content)
  if (!header) throw new ProductImportError('The file is empty')

  const seen = new Set<ImportField>()
  const columns = header.cells.map((name) => {
    const trimmed = name.trim()
    if (!trimmed) return null
    const field = resolveKey(trimmed)
    if (field) {
      if (seen.has(field)) throw new ProductImportError(`The column "${field}" appears more than once`)
      seen.add(field)
    }
    return field
  })
  if (!seen.has('sku')) throw new ProductImportError('The CSV file needs a "sku" column')

  return records.map(({ line, cells }) => {
    if (cells.length > columns.length && cells.slice(columns.length).some((value) => value.trim() !== '')) {
      throw new ProductImportError(`Line ${line} has more values than the header row`)
    }
    if (cells.length < columns.length) {
      throw new ProductImportError(`Line ${line} has fewer values than the header row`)
    }
    const values: ImportRow['values'] = {}
    columns.forEach((field, index) => {
      const value = cells[index] ?? ''
      if (field) values[field] = unescapeFormula(value)
      else if (!header.cells[index]?.trim() && value.trim()) {
        throw new ProductImportError(`Line ${line} has a value in a column without a header`)
      }
    })
    return { row: line, values }
  })
}

export function parseProductImport(format: 'json' | 'csv', content: string): ImportRow[] {
  const text = content.replace(/^\uFEFF/, '')
  if (!text.trim()) throw new ProductImportError('The file is empty')
  const rows = format === 'json' ? parseJson(text) : parseCsv(text)
  if (rows.length === 0) throw new ProductImportError('The file does not contain any products')
  return rows
}

function toText(value: unknown): string | null {
  if (typeof value === 'string') return value
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return null
}

function toActive(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value
  const text = toText(value)?.trim().toLowerCase()
  if (text === 'true' || text === 'yes' || text === '1' || text === 'active') return true
  if (text === 'false' || text === 'no' || text === '0' || text === 'archived') return false
  return null
}

export function importSku(row: ImportRow): string {
  return toText(row.values.sku)?.trim() ?? ''
}

function existingValues(product: ExistingImportProduct): Record<string, unknown> {
  return {
    sku: product.sku,
    name: product.name,
    description: product.description,
    shortSummary: product.shortSummary,
    category: product.category,
    unit: product.unit,
    minOrderQty: product.minOrderQty,
    hsnCode: product.hsnCode,
    gstPercent: product.gstPercent.toFixed(2),
    price: product.price.toFixed(2),
    currency: product.currency,
    discountType: product.discountType,
    discountValue: product.discountValue.toFixed(2),
  }
}

function sameData(product: ExistingImportProduct, data: ReturnType<typeof productWriteData>) {
  const sameDecimal = (left: Prisma.Decimal, right: Prisma.Decimal) => left.equals(right)
  return product.name === data.name
    && product.description === data.description
    && product.shortSummary === data.shortSummary
    && product.category === data.category
    && product.unit === data.unit
    && product.minOrderQty === data.minOrderQty
    && product.hsnCode === data.hsnCode
    && sameDecimal(product.gstPercent, data.gstPercent)
    && sameDecimal(product.price, data.price)
    && product.currency === data.currency
    && product.discountType === data.discountType
    && sameDecimal(product.discountValue, data.discountValue)
}

function normalizeRow(row: ImportRow): { values: Record<string, unknown>; active: boolean | undefined } | string {
  const values: Record<string, unknown> = {}
  let active: boolean | undefined

  for (const field of productFields) {
    const raw = row.values[field]
    if (raw === undefined) continue
    if (blankIsMissing.has(field) && typeof raw === 'string' && raw.trim() === '') continue

    if (field === 'active') {
      const parsed = toActive(raw)
      if (parsed === null) return 'active: Use true or false'
      active = parsed
      continue
    }

    const text = toText(raw)
    if (text === null) return `${field}: Enter a text or number value`
    if (text.includes('\u0000')) return `${field}: Contains an unsupported character`
    const trimmed = text.trim()

    if (field === 'minOrderQty') {
      if (!/^\d+$/.test(trimmed)) return 'minOrderQty: Enter a whole number'
      values[field] = Number(trimmed)
    } else if (field === 'discountType') {
      values[field] = trimmed.toUpperCase()
    } else {
      values[field] = trimmed
    }
  }

  return { values, active }
}

export function planProductImport(rows: ImportRow[], existing: ExistingImportProduct[]): ImportPlan {
  const bySku = new Map(existing.map((product) => [product.sku, product]))
  const firstRow = new Map<string, number>()
  const plan: ImportPlan = { changes: [], created: 0, updated: 0, unchanged: 0, errors: [] }

  for (const row of rows) {
    const sku = importSku(row)
    const fail = (message: string) => plan.errors.push({ row: row.row, sku: sku.slice(0, 80), message })

    if (!sku) {
      fail('sku: SKU is required')
      continue
    }
    const duplicate = firstRow.get(sku)
    if (duplicate !== undefined) {
      fail(`sku: This SKU is already used on row ${duplicate}`)
      continue
    }
    firstRow.set(sku, row.row)

    const normalized = normalizeRow(row)
    if (typeof normalized === 'string') {
      fail(normalized)
      continue
    }

    const current = bySku.get(sku)
    const merged: Record<string, unknown> = { ...(current ? existingValues(current) : {}), ...normalized.values }
    if (normalized.values.discountType === 'NONE' && normalized.values.discountValue === undefined) {
      merged.discountValue = '0'
    }

    const missing = (['name', 'price'] as const).filter((field) => merged[field] === undefined || merged[field] === '')
    if (missing.length > 0) {
      for (const field of missing) fail(`${field}: This field is required`)
      continue
    }

    const parsed = productInput.safeParse(merged)
    if (!parsed.success) {
      for (const issue of parsed.error.issues) fail(`${issue.path.join('.') || 'product'}: ${issue.message}`)
      continue
    }

    if (!current) {
      plan.changes.push({ kind: 'create', input: parsed.data, active: normalized.active ?? true })
      plan.created += 1
      continue
    }

    const active = normalized.active ?? current.active
    if (active === current.active && sameData(current, productWriteData(parsed.data))) {
      plan.unchanged += 1
      continue
    }
    plan.changes.push({ kind: 'update', id: current.id, input: parsed.data, active, previousActive: current.active })
    plan.updated += 1
  }

  return plan
}

export function importSummary(plan: ImportPlan, applied: boolean) {
  return {
    applied,
    created: plan.created,
    updated: plan.updated,
    unchanged: plan.unchanged,
    errorCount: plan.errors.length,
    errors: plan.errors.slice(0, PRODUCT_IMPORT_MAX_ERRORS),
  }
}
