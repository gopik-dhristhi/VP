import { Prisma, type DiscountType, type OrderStatus, type Product } from '@prisma/client'
import { z } from 'zod'
import { pickDealerDetails, shippingDetailsShape } from './dealer-details.js'
import { computeFinalPrice } from './product.js'

export const MAX_ORDER_QUANTITY = 1_000_000
export const MAX_ORDER_LINES = 100
const MAX_ORDER_CENTS = 10n ** 17n

export const orderInput = z.object({
  requestKey: z.string().trim().min(8, 'A request key is required').max(100),
  items: z.array(z.object({
    productId: z.string().min(1),
    quantity: z.number().int('Quantity must be a whole number').min(1, 'Quantity must be at least 1').max(MAX_ORDER_QUANTITY, 'Quantity is too large'),
  })).min(1, 'Add at least one product to the order').max(MAX_ORDER_LINES, `An order can contain at most ${MAX_ORDER_LINES} products`),
  expectedTotal: z.string().trim().regex(/^\d{1,20}(\.\d{1,2})?$/, 'Invalid expected total'),
  ...shippingDetailsShape,
  requestedDeliveryDate: z.union([z.literal(''), z.iso.date('Enter a valid requested delivery date')]).default(''),
  purchaseOrderNo: z.string().trim().max(80).default(''),
  note: z.string().trim().max(1000).default(''),
}).superRefine((data, ctx) => {
  // Allow one day of slack for dealers in time zones behind UTC.
  const earliest = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10)
  if (data.requestedDeliveryDate && data.requestedDeliveryDate < earliest) {
    ctx.addIssue({ code: 'custom', path: ['requestedDeliveryDate'], message: 'Requested delivery date cannot be in the past' })
  }
  const ids = new Set(data.items.map((item) => item.productId))
  if (ids.size !== data.items.length) {
    ctx.addIssue({ code: 'custom', path: ['items'], message: 'Each product can appear only once in an order' })
  }
})

export const orderStatusInput = z.object({
  status: z.enum(['CONFIRMED', 'DISPATCHED', 'DELIVERED', 'REJECTED']),
  reason: z.string().trim().max(500).default(''),
}).superRefine((data, ctx) => {
  if (data.status === 'REJECTED' && !data.reason) {
    ctx.addIssue({ code: 'custom', path: ['reason'], message: 'Enter a reason for rejecting this order' })
  }
})

export const orderCancelInput = z.object({
  reason: z.string().trim().max(500).default(''),
})

const manufacturerTransitions: Partial<Record<OrderStatus, OrderStatus[]>> = {
  SUBMITTED: ['CONFIRMED', 'REJECTED'],
  CONFIRMED: ['DISPATCHED'],
  DISPATCHED: ['DELIVERED'],
}

export function canTransition(role: 'manufacturer' | 'dealer', from: OrderStatus, to: OrderStatus) {
  if (role === 'dealer') return from === 'SUBMITTED' && to === 'CANCELLED'
  return manufacturerTransitions[from]?.includes(to) ?? false
}

export function formatOrderNumber(orderNumber: number) {
  return `ORD-${String(orderNumber).padStart(5, '0')}`
}

function toCents(value: Prisma.Decimal | string) {
  const fixed = typeof value === 'string' ? new Prisma.Decimal(value).toFixed(2) : value.toFixed(2)
  return BigInt(fixed.replace('.', ''))
}

function fromCents(cents: bigint) {
  const digits = cents.toString().padStart(3, '0')
  return new Prisma.Decimal(`${digits.slice(0, -2)}.${digits.slice(-2)}`)
}

export type OrderProduct = Pick<
  Product,
  'id' | 'sku' | 'name' | 'unit' | 'hsnCode' | 'minOrderQty' | 'gstPercent' | 'price' | 'currency' | 'discountType' | 'discountValue'
> & {
  dealerDiscountType: DiscountType
  dealerDiscountValue: Prisma.Decimal
}

export interface PricedOrderLine {
  productId: string
  sku: string
  name: string
  unit: string
  hsnCode: string
  quantity: number
  listPrice: Prisma.Decimal
  discountType: DiscountType
  discountValue: Prisma.Decimal
  dealerDiscountType: DiscountType
  dealerDiscountValue: Prisma.Decimal
  unitPrice: Prisma.Decimal
  gstPercent: Prisma.Decimal
  lineSubtotal: Prisma.Decimal
  taxAmount: Prisma.Decimal
  lineTotal: Prisma.Decimal
}

export type PricedOrder =
  | { ok: false; error: string }
  | {
    ok: true
    currency: string
    lines: PricedOrderLine[]
    subtotal: Prisma.Decimal
    discountTotal: Prisma.Decimal
    taxTotal: Prisma.Decimal
    total: Prisma.Decimal
  }

export function priceOrder(items: { productId: string; quantity: number }[], products: OrderProduct[]): PricedOrder {
  const byId = new Map(products.map((product) => [product.id, product]))
  const lines: PricedOrderLine[] = []
  let currency = ''
  let subtotal = 0n
  let discountTotal = 0n
  let taxTotal = 0n

  for (const item of items) {
    const product = byId.get(item.productId)
    if (!product) return { ok: false, error: 'One or more products are no longer available in your catalog' }
    if (item.quantity < product.minOrderQty) {
      return { ok: false, error: `${product.name} requires a minimum order quantity of ${product.minOrderQty}` }
    }
    if (currency && currency !== product.currency) {
      return { ok: false, error: 'All products in an order must use the same currency' }
    }
    currency = product.currency

    const quantity = BigInt(item.quantity)
    const listCents = toCents(product.price)
    const afterProductDiscount = computeFinalPrice(product.price, product.discountType, product.discountValue)
    const unitCents = toCents(computeFinalPrice(
      new Prisma.Decimal(afterProductDiscount),
      product.dealerDiscountType,
      product.dealerDiscountValue,
    ))
    const lineSubtotal = unitCents * quantity
    // gstPercent is stored with 2 decimals, so cents of a percent is basis points.
    const tax = (lineSubtotal * toCents(product.gstPercent) + 5_000n) / 10_000n

    subtotal += listCents * quantity
    discountTotal += (listCents - unitCents) * quantity
    taxTotal += tax

    lines.push({
      productId: product.id,
      sku: product.sku,
      name: product.name,
      unit: product.unit,
      hsnCode: product.hsnCode,
      quantity: item.quantity,
      listPrice: product.price,
      discountType: product.discountType,
      discountValue: product.discountValue,
      dealerDiscountType: product.dealerDiscountType,
      dealerDiscountValue: product.dealerDiscountValue,
      unitPrice: fromCents(unitCents),
      gstPercent: product.gstPercent,
      lineSubtotal: fromCents(lineSubtotal),
      taxAmount: fromCents(tax),
      lineTotal: fromCents(lineSubtotal + tax),
    })
  }

  const total = subtotal - discountTotal + taxTotal
  if (subtotal >= MAX_ORDER_CENTS || total >= MAX_ORDER_CENTS) {
    return { ok: false, error: 'The order total is too large' }
  }

  return {
    ok: true,
    currency,
    lines,
    subtotal: fromCents(subtotal),
    discountTotal: fromCents(discountTotal),
    taxTotal: fromCents(taxTotal),
    total: fromCents(total),
  }
}

export const orderSummarySelect = {
  id: true,
  orderNumber: true,
  status: true,
  currency: true,
  total: true,
  purchaseOrderNo: true,
  createdAt: true,
  updatedAt: true,
  dealer: { select: { id: true, code: true, name: true } },
  _count: { select: { items: true } },
} as const

export const orderDetailInclude = {
  dealer: { select: { id: true, code: true, name: true } },
  items: { orderBy: { name: 'asc' } },
  statusEvents: { orderBy: { createdAt: 'asc' } },
} satisfies Prisma.OrderInclude

type OrderSummaryRecord = Prisma.OrderGetPayload<{ select: typeof orderSummarySelect }>
type OrderDetailRecord = Prisma.OrderGetPayload<{ include: typeof orderDetailInclude }>

export function toOrderSummary(order: OrderSummaryRecord) {
  return {
    id: order.id,
    orderNumber: formatOrderNumber(order.orderNumber),
    status: order.status,
    currency: order.currency,
    total: order.total.toFixed(2),
    purchaseOrderNo: order.purchaseOrderNo,
    itemCount: order._count.items,
    dealer: order.dealer,
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
  }
}

export function toOrderDetail(order: OrderDetailRecord) {
  return {
    id: order.id,
    orderNumber: formatOrderNumber(order.orderNumber),
    status: order.status,
    currency: order.currency,
    subtotal: order.subtotal.toFixed(2),
    discountTotal: order.discountTotal.toFixed(2),
    taxTotal: order.taxTotal.toFixed(2),
    total: order.total.toFixed(2),
    ...pickDealerDetails(order),
    deliveryAddress: order.deliveryAddress,
    requestedDeliveryDate: order.requestedDeliveryDate?.toISOString().slice(0, 10) ?? '',
    purchaseOrderNo: order.purchaseOrderNo,
    note: order.note,
    dealer: order.dealer,
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
    items: order.items.map((item) => ({
      productId: item.productId,
      sku: item.sku,
      name: item.name,
      unit: item.unit,
      hsnCode: item.hsnCode,
      quantity: item.quantity,
      listPrice: item.listPrice.toFixed(2),
      discountType: item.discountType,
      discountValue: item.discountValue.toFixed(2),
      dealerDiscountType: item.dealerDiscountType,
      dealerDiscountValue: item.dealerDiscountValue.toFixed(2),
      unitPrice: item.unitPrice.toFixed(2),
      gstPercent: item.gstPercent.toFixed(2),
      lineSubtotal: item.lineSubtotal.toFixed(2),
      taxAmount: item.taxAmount.toFixed(2),
      lineTotal: item.lineTotal.toFixed(2),
    })),
    statusHistory: order.statusEvents.map((event) => ({
      status: event.status,
      actorRole: event.actorRole,
      reason: event.reason,
      createdAt: event.createdAt.toISOString(),
    })),
  }
}
