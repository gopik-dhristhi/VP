import { Prisma, type DiscountType, type Product } from '@prisma/client'
import { z } from 'zod'
import { toPictureDataUrl } from './profile.js'

export const PRODUCT_IMAGE_MAX_BYTES = 1_000_000

const moneyAmount = z.string().trim().regex(/^\d{1,10}(\.\d{1,2})?$/, 'Enter an amount with up to 2 decimal places')
const percentAmount = z.string().trim().regex(/^\d{1,3}(\.\d{1,2})?$/, 'Enter a percent with up to 2 decimal places')

function emptyToDefault(defaultValue: string) {
  return (value: unknown) => (value === '' || value === null || value === undefined ? defaultValue : value)
}

export const productInput = z.object({
  sku: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(5000).default(''),
  shortSummary: z.string().trim().max(300).default(''),
  category: z.string().trim().max(120).default(''),
  unit: z.string().trim().max(40).default(''),
  minOrderQty: z.coerce.number().int().min(1, 'Minimum order quantity must be at least 1').max(1_000_000).default(1),
  hsnCode: z.string().trim().max(16).regex(/^$|^[A-Za-z0-9]+$/, 'HSN code can contain only letters and numbers').default(''),
  gstPercent: z.preprocess(emptyToDefault('0'), percentAmount),
  price: moneyAmount,
  currency: z.string().trim().regex(/^[A-Za-z]{3}$/).default('INR'),
  discountType: z.enum(['NONE', 'PERCENT', 'AMOUNT']).default('NONE'),
  discountValue: z.preprocess(emptyToDefault('0'), moneyAmount),
}).superRefine((data, ctx) => {
  const gst = Number(data.gstPercent)
  if (gst > 100) {
    ctx.addIssue({ code: 'custom', path: ['gstPercent'], message: 'GST cannot exceed 100%' })
  }

  const price = Number(data.price)
  const discount = Number(data.discountValue)
  if (data.discountType === 'NONE' && discount !== 0) {
    ctx.addIssue({ code: 'custom', path: ['discountValue'], message: 'Clear the discount when no discount type is selected' })
  }
  if (data.discountType === 'PERCENT' && (discount <= 0 || discount > 100)) {
    ctx.addIssue({ code: 'custom', path: ['discountValue'], message: 'Percent discount must be greater than 0 and at most 100' })
  }
  if (data.discountType === 'AMOUNT' && (discount <= 0 || discount > price)) {
    ctx.addIssue({ code: 'custom', path: ['discountValue'], message: 'Amount discount must be greater than 0 and not exceed the price' })
  }
})

export type ProductInput = z.infer<typeof productInput>

export const productListSelect = {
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
  image: true,
  imageMime: true,
  active: true,
  updatedAt: true,
} as const

type ProductRecord = Pick<
  Product,
  | 'id'
  | 'sku'
  | 'name'
  | 'description'
  | 'shortSummary'
  | 'category'
  | 'unit'
  | 'minOrderQty'
  | 'hsnCode'
  | 'gstPercent'
  | 'price'
  | 'currency'
  | 'discountType'
  | 'discountValue'
  | 'imageMime'
  | 'active'
  | 'updatedAt'
> & {
  image?: Uint8Array | null
}

export function productWriteData(input: ProductInput) {
  return {
    sku: input.sku,
    name: input.name,
    description: input.description,
    shortSummary: input.shortSummary,
    category: input.category,
    unit: input.unit,
    minOrderQty: input.minOrderQty,
    hsnCode: input.hsnCode.toUpperCase(),
    gstPercent: new Prisma.Decimal(input.gstPercent),
    price: new Prisma.Decimal(input.price),
    currency: input.currency.toUpperCase(),
    discountType: input.discountType,
    discountValue: new Prisma.Decimal(input.discountType === 'NONE' ? '0' : input.discountValue),
  }
}

export function computeFinalPrice(price: Prisma.Decimal, discountType: DiscountType, discountValue: Prisma.Decimal): string {
  if (discountType === 'PERCENT') {
    return Prisma.Decimal.max(price.minus(price.mul(discountValue).div(100)), 0).toFixed(2)
  }
  if (discountType === 'AMOUNT') {
    return Prisma.Decimal.max(price.minus(discountValue), 0).toFixed(2)
  }
  return price.toFixed(2)
}

export function toAdminProduct(product: ProductRecord, includeImage = false) {
  return {
    id: product.id,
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
    finalPrice: computeFinalPrice(product.price, product.discountType, product.discountValue),
    active: product.active,
    updatedAt: product.updatedAt.toISOString(),
    hasImage: Boolean(product.imageMime),
    ...(includeImage ? { imageDataUrl: toPictureDataUrl(product.image, product.imageMime) } : {}),
  }
}
