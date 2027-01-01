import assert from 'node:assert/strict'
import test from 'node:test'
import { Prisma } from '@prisma/client'
import { dealerPriceInput, discountInput, resolveDealerPricing } from './pricing.js'

const catalog = {
  catalogPrice: new Prisma.Decimal('1000.00'),
  productDiscountType: 'PERCENT' as const,
  productDiscountValue: new Prisma.Decimal('10'),
  dealerPrice: null,
  dealerDiscountType: 'NONE' as const,
  dealerDiscountValue: new Prisma.Decimal('0'),
}

test('dealer pricing uses the catalog price when no dealer price is set', () => {
  const priced = resolveDealerPricing(catalog)
  assert.equal(priced.listPrice.toFixed(2), '1000.00')
  assert.equal(priced.hasDealerPrice, false)
  assert.equal(priced.finalPrice, '900.00')
})

test('dealer prices stay independent and stack with product and dealer discounts', () => {
  const dealerOne = resolveDealerPricing({
    ...catalog,
    dealerPrice: new Prisma.Decimal('998.00'),
    dealerDiscountType: 'PERCENT',
    dealerDiscountValue: new Prisma.Decimal('5'),
  })
  const dealerTwo = resolveDealerPricing({
    ...catalog,
    dealerPrice: new Prisma.Decimal('995.00'),
    dealerDiscountType: 'PERCENT',
    dealerDiscountValue: new Prisma.Decimal('5'),
  })

  assert.equal(dealerOne.listPrice.toFixed(2), '998.00')
  assert.equal(dealerOne.finalPrice, '853.29')
  assert.equal(dealerTwo.listPrice.toFixed(2), '995.00')
  assert.equal(dealerTwo.finalPrice, '850.73')
})

test('dealer discount input and dealer price input reject invalid values', () => {
  assert.equal(discountInput.safeParse({ discountType: 'PERCENT', discountValue: '5' }).success, true)
  assert.equal(discountInput.safeParse({ discountType: 'AMOUNT', discountValue: '50.00' }).success, true)
  assert.equal(discountInput.safeParse({ discountType: 'NONE', discountValue: '5' }).success, false)
  assert.equal(discountInput.safeParse({ discountType: 'PERCENT', discountValue: '120' }).success, false)
  assert.equal(dealerPriceInput.safeParse({ price: '998.00' }).success, true)
  assert.equal(dealerPriceInput.safeParse({ price: '998.123' }).success, false)
})
