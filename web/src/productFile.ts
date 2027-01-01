import type { Product } from './api'

export type TransferFormat = 'json' | 'csv'

export const PRODUCT_IMPORT_MAX_BYTES = 2_000_000

export interface ProductImportResult {
  applied: boolean
  created: number
  updated: number
  unchanged: number
  errorCount: number
  errors: { row: number; sku: string; message: string }[]
}

export const productTransferFields = [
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
] as const satisfies readonly (keyof Product)[]

function csvCell(value: string | number | boolean) {
  let text = String(value)
  // Keep spreadsheet apps from running cell text as a formula. Import removes this prefix.
  if (typeof value === 'string' && /^'*[=+\-@\t\r]/.test(text)) text = `'${text}`
  return /[",\r\n]|^\s|\s$/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export function serializeProducts(products: Product[], format: TransferFormat) {
  if (format === 'json') {
    const rows = products.map((product) => Object.fromEntries(productTransferFields.map((field) => [field, product[field]])))
    return `${JSON.stringify(rows, null, 2)}\n`
  }
  const lines = [
    productTransferFields.join(','),
    ...products.map((product) => productTransferFields.map((field) => csvCell(product[field])).join(',')),
  ]
  return `\uFEFF${lines.join('\r\n')}\r\n`
}

export function downloadProducts(products: Product[], format: TransferFormat) {
  download(serializeProducts(products, format), format, `products-${new Date().toISOString().slice(0, 10)}`)
}

export function downloadProductTemplate(format: TransferFormat) {
  const content = format === 'json'
    ? `${JSON.stringify([{ sku: 'SKU-001', name: 'Sample product', price: '100.00' }], null, 2)}\n`
    : serializeProducts([], 'csv')
  download(content, format, 'products-template')
}

function download(content: string, format: TransferFormat, name: string) {
  const type = format === 'json' ? 'application/json' : 'text/csv'
  const url = URL.createObjectURL(new Blob([content], { type: `${type};charset=utf-8` }))
  const link = document.createElement('a')
  link.href = url
  link.download = `${name}.${format}`
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function detectTransferFormat(fileName: string): TransferFormat | null {
  const lower = fileName.toLowerCase()
  if (lower.endsWith('.json')) return 'json'
  if (lower.endsWith('.csv')) return 'csv'
  return null
}
