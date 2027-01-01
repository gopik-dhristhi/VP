import assert from 'node:assert/strict'
import test from 'node:test'
import { Prisma } from '@prisma/client'
import { formatShippingAddress, pickDealerDetails } from './dealer-details.js'
import { canTransition, formatOrderNumber, orderInput, orderStatusInput, priceOrder, type OrderProduct } from './order.js'

const pump: OrderProduct = {
  id: 'p1',
  sku: 'PMP-100',
  name: 'Industrial pump',
  unit: 'pcs',
  hsnCode: '84137010',
  minOrderQty: 2,
  gstPercent: new Prisma.Decimal('18'),
  price: new Prisma.Decimal('1000.00'),
  currency: 'INR',
  discountType: 'PERCENT',
  discountValue: new Prisma.Decimal('10'),
  dealerDiscountType: 'NONE',
  dealerDiscountValue: new Prisma.Decimal('0'),
}

const validOrder = {
  requestKey: 'request-key-1',
  items: [{ productId: 'p1', quantity: 2 }],
  expectedTotal: '2124.00',
  shipToName: 'Northside Warehouse',
  contactPerson: 'Asha Rao',
  contactPhone: '+91 98765 43210',
  addressLine1: '12 Market Road',
  city: 'Pune',
  state: 'Maharashtra',
  postalCode: '411001',
  country: 'India',
}

test('priceOrder applies discount and adds GST on the discounted price', () => {
  const priced = priceOrder([{ productId: 'p1', quantity: 2 }], [pump])
  assert.ok(priced.ok)
  assert.equal(priced.subtotal.toFixed(2), '2000.00')
  assert.equal(priced.discountTotal.toFixed(2), '200.00')
  assert.equal(priced.taxTotal.toFixed(2), '324.00')
  assert.equal(priced.total.toFixed(2), '2124.00')
  assert.equal(priced.lines[0]?.unitPrice.toFixed(2), '900.00')
})

test('priceOrder stacks product and dealer discounts on the dealer list price', () => {
  const priced = priceOrder(
    [{ productId: 'p1', quantity: 2 }],
    [{
      ...pump,
      price: new Prisma.Decimal('998.00'),
      dealerDiscountType: 'PERCENT',
      dealerDiscountValue: new Prisma.Decimal('5'),
    }],
  )
  assert.ok(priced.ok)
  assert.equal(priced.lines[0]?.listPrice.toFixed(2), '998.00')
  assert.equal(priced.lines[0]?.unitPrice.toFixed(2), '853.29')
  assert.equal(priced.subtotal.toFixed(2), '1996.00')
  assert.equal(priced.discountTotal.toFixed(2), '289.42')
  assert.equal(priced.taxTotal.toFixed(2), '307.18')
  assert.equal(priced.total.toFixed(2), '2013.76')
})

test('priceOrder rounds GST half up to the nearest paisa', () => {
  const product = { ...pump, minOrderQty: 1, price: new Prisma.Decimal('0.25'), discountType: 'NONE' as const, gstPercent: new Prisma.Decimal('18') }
  const priced = priceOrder([{ productId: 'p1', quantity: 1 }], [product])
  assert.ok(priced.ok)
  assert.equal(priced.taxTotal.toFixed(2), '0.05')
})

test('priceOrder rejects unavailable products, low quantities, and mixed currencies', () => {
  assert.equal(priceOrder([{ productId: 'missing', quantity: 2 }], [pump]).ok, false)
  assert.equal(priceOrder([{ productId: 'p1', quantity: 1 }], [pump]).ok, false)
  const usd = { ...pump, id: 'p2', currency: 'USD' }
  assert.equal(priceOrder([{ productId: 'p1', quantity: 2 }, { productId: 'p2', quantity: 2 }], [pump, usd]).ok, false)
})

test('order input validates items and delivery details', () => {
  assert.equal(orderInput.safeParse(validOrder).success, true)
  assert.equal(orderInput.safeParse({ ...validOrder, items: [] }).success, false)
  assert.equal(orderInput.safeParse({ ...validOrder, items: [...validOrder.items, ...validOrder.items] }).success, false)
  assert.equal(orderInput.safeParse({ ...validOrder, items: [{ productId: 'p1', quantity: 1.5 }] }).success, false)
  assert.equal(orderInput.safeParse({ ...validOrder, contactPhone: 'abc' }).success, false)
  assert.equal(orderInput.safeParse({ ...validOrder, shipToName: '' }).success, false)
  assert.equal(orderInput.safeParse({ ...validOrder, contactEmail: 'nope' }).success, false)
  assert.equal(orderInput.safeParse({ ...validOrder, gstin: '123' }).success, false)
  assert.equal(orderInput.safeParse({ ...validOrder, requestedDeliveryDate: '2000-01-01' }).success, false)
  const withGstin = orderInput.parse({ ...validOrder, gstin: '27abcde1234f1z5' })
  assert.equal(withGstin.gstin, '27ABCDE1234F1Z5')
  assert.equal(withGstin.alternatePhone, '')
  assert.equal(orderStatusInput.safeParse({ status: 'REJECTED' }).success, false)
  assert.equal(orderStatusInput.safeParse({ status: 'REJECTED', reason: 'Out of stock' }).success, true)
})

test('order status transitions follow the role workflow', () => {
  assert.equal(canTransition('dealer', 'SUBMITTED', 'CANCELLED'), true)
  assert.equal(canTransition('dealer', 'CONFIRMED', 'CANCELLED'), false)
  assert.equal(canTransition('dealer', 'SUBMITTED', 'CONFIRMED'), false)
  assert.equal(canTransition('manufacturer', 'SUBMITTED', 'CONFIRMED'), true)
  assert.equal(canTransition('manufacturer', 'SUBMITTED', 'DELIVERED'), false)
  assert.equal(canTransition('manufacturer', 'CONFIRMED', 'DISPATCHED'), true)
  assert.equal(canTransition('manufacturer', 'DISPATCHED', 'DELIVERED'), true)
  assert.equal(canTransition('manufacturer', 'CANCELLED', 'CONFIRMED'), false)
  assert.equal(formatOrderNumber(7), 'ORD-00007')
})

test('shipping details format into a delivery address', () => {
  const parsed = pickDealerDetails(orderInput.parse(validOrder))
  assert.equal(formatShippingAddress(parsed), '12 Market Road\nPune, Maharashtra, 411001\nIndia')
})
