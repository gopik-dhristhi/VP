import assert from 'node:assert/strict'
import test from 'node:test'
import { Prisma } from '@prisma/client'
import { parseProductImport, planProductImport, type ExistingImportProduct } from './product-import.js'

const existing: ExistingImportProduct = {
  id: 'p1',
  sku: 'PMP-100',
  name: 'Industrial pump',
  description: 'Cast-iron, plant pump',
  shortSummary: '',
  category: 'Pumps',
  unit: 'pcs',
  minOrderQty: 1,
  hsnCode: '',
  gstPercent: new Prisma.Decimal('18'),
  price: new Prisma.Decimal('12500'),
  currency: 'INR',
  discountType: 'PERCENT',
  discountValue: new Prisma.Decimal('10'),
  active: true,
}

test('JSON import updates matching SKUs and creates new ones', () => {
  const rows = parseProductImport('json', JSON.stringify([
    { sku: 'PMP-100', price: 13000 },
    { sku: 'NEW-1', name: 'New valve', price: '250.50', id: 'ignored' },
  ]))
  const plan = planProductImport(rows, [existing])
  assert.deepEqual(plan.errors, [])
  assert.equal(plan.updated, 1)
  assert.equal(plan.created, 1)
  const [update, create] = plan.changes
  assert.equal(update?.input.price, '13000')
  assert.equal(update?.input.category, 'Pumps')
  assert.equal(update?.input.discountType, 'PERCENT')
  assert.equal(create?.kind, 'create')
  assert.equal(create?.input.currency, 'INR')
  assert.equal(create?.active, true)
})

test('CSV import handles quotes, line breaks, BOM, and escaped formulas', () => {
  const csv = '\uFEFFSKU,Name,Description,Price,Discount Type,Discount Value,Active\r\n'
    + 'A-1,"Valve, 2""","Line one\nLine two",100,percent,5,false\r\n'
    + "A-2,'=SUM(1),,200,,,\r\n"
  const plan = planProductImport(parseProductImport('csv', csv), [])
  assert.deepEqual(plan.errors, [])
  const [first, second] = plan.changes
  assert.equal(first?.input.name, 'Valve, 2"')
  assert.equal(first?.input.description, 'Line one\nLine two')
  assert.equal(first?.input.discountType, 'PERCENT')
  assert.equal(first?.active, false)
  assert.equal(second?.input.name, '=SUM(1)')
  assert.equal(second?.input.discountType, 'NONE')
})

test('unchanged products are skipped and NONE clears a discount', () => {
  const same = planProductImport(parseProductImport('csv', 'sku,price\nPMP-100,12500'), [existing])
  assert.equal(same.unchanged, 1)
  assert.equal(same.changes.length, 0)

  const cleared = planProductImport(parseProductImport('csv', 'sku,discountType\nPMP-100,NONE'), [existing])
  assert.deepEqual(cleared.errors, [])
  assert.equal(cleared.changes[0]?.input.discountValue, '0')
})

test('invalid and duplicate rows are reported', () => {
  const csv = 'sku,name,price\nA,One,10\nA,Two,20\nB,,30\nC,Three,abc'
  const plan = planProductImport(parseProductImport('csv', csv), [])
  assert.deepEqual(plan.errors.map((error) => error.row), [3, 4, 5])
})

test('malformed files are rejected', () => {
  assert.throws(() => parseProductImport('json', '{'), /valid JSON/)
  assert.throws(() => parseProductImport('json', '[]'), /any products/)
  assert.throws(() => parseProductImport('csv', 'name,price\nA,1'), /sku/)
  assert.throws(() => parseProductImport('csv', 'sku,colour\nA,red'), /Unknown product field/)
  assert.throws(() => parseProductImport('csv', 'sku,name\nA,"open'), /not closed/)
  assert.throws(() => parseProductImport('csv', 'sku,name\nA,b,c'), /more values/)
})
