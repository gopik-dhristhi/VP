import type { CatalogProduct, OrderStatus } from './api'

export const MAX_ORDER_QUANTITY = 1_000_000
export const MAX_ORDER_LINES = 100

export type Cart = Record<string, number>

export interface CartLine {
  product: CatalogProduct
  quantity: number
  lineSubtotal: string
  taxAmount: string
  lineTotal: string
}

export function minQuantity(product: CatalogProduct) {
  return Math.max(1, product.minOrderQty || 1)
}

export function clampQuantity(product: CatalogProduct, quantity: number) {
  if (!Number.isFinite(quantity)) return minQuantity(product)
  return Math.min(MAX_ORDER_QUANTITY, Math.max(minQuantity(product), Math.trunc(quantity)))
}

export function readCart(key: string): Cart {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(key) ?? '{}')
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const cart: Cart = {}
    for (const [id, quantity] of Object.entries(parsed)) {
      if (typeof quantity === 'number' && Number.isInteger(quantity) && quantity > 0) cart[id] = quantity
    }
    return cart
  } catch {
    return {}
  }
}

export function writeCart(key: string, cart: Cart) {
  try {
    if (Object.keys(cart).length === 0) window.localStorage.removeItem(key)
    else window.localStorage.setItem(key, JSON.stringify(cart))
  } catch {
    // The cart still works for this session when storage is unavailable.
  }
}

function toCents(value: string) {
  const [whole = '0', fraction = ''] = (value || '0').split('.')
  return BigInt(whole + fraction.padEnd(2, '0').slice(0, 2))
}

function fromCents(cents: bigint) {
  const digits = cents.toString().padStart(3, '0')
  return `${digits.slice(0, -2)}.${digits.slice(-2)}`
}

export function summarizeCart(cart: Cart, products: CatalogProduct[]) {
  const byId = new Map(products.map((product) => [product.id, product]))
  const lines: CartLine[] = []
  let unavailable = 0
  let subtotal = 0n
  let discountTotal = 0n
  let taxTotal = 0n

  for (const [id, stored] of Object.entries(cart)) {
    const product = byId.get(id)
    if (!product) {
      unavailable += 1
      continue
    }
    const quantity = clampQuantity(product, stored)
    const count = BigInt(quantity)
    const listCents = toCents(product.price)
    const unitCents = toCents(product.finalPrice)
    const lineSubtotal = unitCents * count
    const tax = (lineSubtotal * toCents(product.gstPercent) + 5_000n) / 10_000n
    subtotal += listCents * count
    discountTotal += (listCents - unitCents) * count
    taxTotal += tax
    lines.push({
      product,
      quantity,
      lineSubtotal: fromCents(lineSubtotal),
      taxAmount: fromCents(tax),
      lineTotal: fromCents(lineSubtotal + tax),
    })
  }

  return {
    lines,
    unavailable,
    currency: lines[0]?.product.currency ?? 'INR',
    mixedCurrency: new Set(lines.map((line) => line.product.currency)).size > 1,
    subtotal: fromCents(subtotal),
    discountTotal: fromCents(discountTotal),
    taxTotal: fromCents(taxTotal),
    total: fromCents(subtotal - discountTotal + taxTotal),
  }
}

export type CartSummary = ReturnType<typeof summarizeCart>

export function newRequestKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export const orderStatuses: OrderStatus[] = ['SUBMITTED', 'CONFIRMED', 'DISPATCHED', 'DELIVERED', 'REJECTED', 'CANCELLED']

export const orderStatusLabels: Record<OrderStatus, string> = {
  SUBMITTED: 'Submitted',
  CONFIRMED: 'Confirmed',
  DISPATCHED: 'Dispatched',
  DELIVERED: 'Delivered',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
}

export const orderProgress: OrderStatus[] = ['SUBMITTED', 'CONFIRMED', 'DISPATCHED', 'DELIVERED']

export const orderStatusHints: Record<OrderStatus, { dealer: string; manufacturer: string }> = {
  SUBMITTED: { dealer: 'Waiting for your manufacturer to accept this order.', manufacturer: 'Accept or reject this order.' },
  CONFIRMED: { dealer: 'Your order is confirmed and will be dispatched next.', manufacturer: 'Mark this order as dispatched once it ships.' },
  DISPATCHED: { dealer: 'Your order is on the way.', manufacturer: 'Mark this order as delivered once the dealer receives it.' },
  DELIVERED: { dealer: 'Your order has been delivered.', manufacturer: 'This order has been delivered.' },
  REJECTED: { dealer: 'Your manufacturer rejected this order.', manufacturer: 'This order was rejected.' },
  CANCELLED: { dealer: 'This order was cancelled.', manufacturer: 'The dealer cancelled this order.' },
}

export function formatOrderDate(value: string) {
  return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
}

export function formatQuantity(quantity: number, unit: string) {
  return unit ? `${quantity} ${unit}` : String(quantity)
}
