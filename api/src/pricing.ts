import { Prisma, type DiscountType } from '@prisma/client'
import { z } from 'zod'
import { computeFinalPrice } from './product.js'

const moneyAmount = z.string().trim().regex(/^\d{1,10}(\.\d{1,2})?$/, 'Enter an amount with up to 2 decimal places')

function emptyToDefault(defaultValue: string) {
  return (value: unknown) => (value === '' || value === null || value === undefined ? defaultValue : value)
}

export const discountInput = z.object({
  discountType: z.enum(['NONE', 'PERCENT', 'AMOUNT']).default('NONE'),
  discountValue: z.preprocess(emptyToDefault('0'), moneyAmount),
}).superRefine((data, ctx) => {
  const discount = Number(data.discountValue)
  if (data.discountType === 'NONE' && discount !== 0) {
    ctx.addIssue({ code: 'custom', path: ['discountValue'], message: 'Clear the discount when no discount type is selected' })
  }
  if (data.discountType === 'PERCENT' && (discount <= 0 || discount > 100)) {
    ctx.addIssue({ code: 'custom', path: ['discountValue'], message: 'Percent discount must be greater than 0 and at most 100' })
  }
  if (data.discountType === 'AMOUNT' && discount <= 0) {
    ctx.addIssue({ code: 'custom', path: ['discountValue'], message: 'Amount discount must be greater than 0' })
  }
})

export const dealerPriceInput = z.object({
  price: moneyAmount,
})

export type DiscountInput = z.infer<typeof discountInput>

export interface DealerPricingInput {
  catalogPrice: Prisma.Decimal
  productDiscountType: DiscountType
  productDiscountValue: Prisma.Decimal
  dealerPrice: Prisma.Decimal | null
  dealerDiscountType: DiscountType
  dealerDiscountValue: Prisma.Decimal
}

export function resolveDealerPricing(input: DealerPricingInput) {
  const listPrice = input.dealerPrice ?? input.catalogPrice
  const afterProductDiscount = new Prisma.Decimal(
    computeFinalPrice(listPrice, input.productDiscountType, input.productDiscountValue),
  )
  const unitPrice = new Prisma.Decimal(
    computeFinalPrice(afterProductDiscount, input.dealerDiscountType, input.dealerDiscountValue),
  )

  return {
    catalogPrice: input.catalogPrice,
    listPrice,
    hasDealerPrice: input.dealerPrice !== null,
    discountType: input.productDiscountType,
    discountValue: input.productDiscountValue,
    dealerDiscountType: input.dealerDiscountType,
    dealerDiscountValue: input.dealerDiscountValue,
    unitPrice,
    finalPrice: unitPrice.toFixed(2),
  }
}

export function discountWriteData(input: DiscountInput) {
  return {
    discountType: input.discountType,
    discountValue: new Prisma.Decimal(input.discountType === 'NONE' ? '0' : input.discountValue),
  }
}
