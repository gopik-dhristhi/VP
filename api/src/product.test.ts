import assert from 'node:assert/strict'
import test from 'node:test'
import { Prisma } from '@prisma/client'
import { computeFinalPrice, productInput } from './product.js'

const validProduct = {
  sku: 'PMP-100',
  name: 'Industrial pump',
  description: 'Spare pump',
  shortSummary: 'High-flow pump',
  category: 'Pumps',
  unit: 'pcs',
  minOrderQty: 2,
  hsnCode: '84137010',
  gstPercent: '18',
  price: '12500.00',
  currency: 'INR',
  discountType: 'NONE' as const,
  discountValue: '0',
}

test('product input accepts catalog details and both discount types', () => {
  const parsed = productInput.safeParse(validProduct)
  assert.equal(parsed.success, true)

  const percent = productInput.safeParse({ ...validProduct, discountType: 'PERCENT', discountValue: '10' })
  assert.equal(percent.success, true)

  const amount = productInput.safeParse({ ...validProduct, discountType: 'AMOUNT', discountValue: '500.00' })
  assert.equal(amount.success, true)
})

test('product input rejects invalid discounts, GST, and HSN codes', () => {
  assert.equal(productInput.safeParse({ ...validProduct, discountType: 'PERCENT', discountValue: '120' }).success, false)
  assert.equal(productInput.safeParse({ ...validProduct, discountType: 'AMOUNT', discountValue: '13000' }).success, false)
  assert.equal(productInput.safeParse({ ...validProduct, gstPercent: '120' }).success, false)
  assert.equal(productInput.safeParse({ ...validProduct, hsnCode: '84-137' }).success, false)
  assert.equal(productInput.safeParse({ ...validProduct, minOrderQty: 0 }).success, false)
})

test('final price applies percent and amount discounts', () => {
  const price = new Prisma.Decimal('12500.00')
  assert.equal(computeFinalPrice(price, 'NONE', new Prisma.Decimal('0')), '12500.00')
  assert.equal(computeFinalPrice(price, 'PERCENT', new Prisma.Decimal('10')), '11250.00')
  assert.equal(computeFinalPrice(price, 'AMOUNT', new Prisma.Decimal('500')), '12000.00')
})
