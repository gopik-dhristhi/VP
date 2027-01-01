export interface Principal {
  role: 'manufacturer' | 'dealer'
  tenantId: string
  manufacturerId: string
  manufacturerName: string | null
  dealerId: string | null
  dealerName: string | null
  dealerCode: string | null
  dealerActive: boolean | null
}

export interface AccountProfile {
  username: string
  firstName: string
  lastName: string
  nickname: string
  email: string
  pictureDataUrl: string | null
}

export type DiscountType = 'NONE' | 'PERCENT' | 'AMOUNT'

export interface CatalogProduct {
  id: string
  sku: string
  name: string
  description: string
  unit: string
  minOrderQty: number
  gstPercent: string
  price: string
  currency: string
  discountType: DiscountType
  discountValue: string
  dealerDiscountType?: DiscountType
  dealerDiscountValue?: string
  finalPrice: string
  imageDataUrl: string | null
}

export interface Product extends CatalogProduct {
  shortSummary: string
  category: string
  unit: string
  minOrderQty: number
  hsnCode: string
  gstPercent: string
  discountType: DiscountType
  discountValue: string
  finalPrice: string
  active: boolean
  updatedAt: string
  hasImage: boolean
}

export interface ProductDraft {
  sku: string
  name: string
  description: string
  shortSummary: string
  category: string
  unit: string
  minOrderQty: string
  hsnCode: string
  gstPercent: string
  price: string
  currency: string
  discountType: DiscountType
  discountValue: string
}

export const emptyProductDraft = (): ProductDraft => ({
  sku: '',
  name: '',
  description: '',
  shortSummary: '',
  category: '',
  unit: '',
  minOrderQty: '1',
  hsnCode: '',
  gstPercent: '0',
  price: '',
  currency: 'INR',
  discountType: 'NONE',
  discountValue: '0',
})

export function productToDraft(product: Product): ProductDraft {
  return {
    sku: product.sku,
    name: product.name,
    description: product.description,
    shortSummary: product.shortSummary,
    category: product.category,
    unit: product.unit,
    minOrderQty: String(product.minOrderQty),
    hsnCode: product.hsnCode,
    gstPercent: product.gstPercent,
    price: product.price,
    currency: product.currency,
    discountType: product.discountType,
    discountValue: product.discountValue,
  }
}

export function draftFinalPrice(draft: Pick<ProductDraft, 'price' | 'discountType' | 'discountValue'>): string | null {
  const price = Number(draft.price)
  const discount = Number(draft.discountValue)
  if (!Number.isFinite(price) || price < 0) return null
  if (draft.discountType === 'PERCENT' && Number.isFinite(discount)) {
    return Math.max(0, price - (price * discount) / 100).toFixed(2)
  }
  if (draft.discountType === 'AMOUNT' && Number.isFinite(discount)) {
    return Math.max(0, price - discount).toFixed(2)
  }
  return price.toFixed(2)
}

export interface Dealer {
  id: string
  code: string
  name: string
  active: boolean
}

export interface DealerAssignedProduct {
  assignedAt: string
  id: string
  sku: string
  name: string
  category: string
  catalogPrice: string
  dealerPrice: string | null
  price: string
  currency: string
  discountType: DiscountType
  discountValue: string
  dealerDiscountType: DiscountType
  dealerDiscountValue: string
  finalPrice: string
  imageDataUrl: string | null
  active: boolean
}

export interface DealerDetails {
  shipToName: string
  contactPerson: string
  contactPhone: string
  alternatePhone: string
  contactEmail: string
  gstin: string
  addressLine1: string
  addressLine2: string
  city: string
  state: string
  postalCode: string
  country: string
  billingAddress: string
  deliveryInstructions: string
}

export interface DealerDetail extends Dealer {
  discountType: DiscountType
  discountValue: string
  profile: DealerDetails | null
  createdAt: string
  assignedProducts: DealerAssignedProduct[]
}

export interface Assignment {
  dealerId: string
  productId: string
  dealer: Pick<Dealer, 'id' | 'code' | 'name'>
  product: Pick<CatalogProduct, 'id' | 'sku' | 'name' | 'price' | 'currency'>
}

export type OrderStatus = 'SUBMITTED' | 'CONFIRMED' | 'DISPATCHED' | 'DELIVERED' | 'REJECTED' | 'CANCELLED'

export interface OrderSummary {
  id: string
  orderNumber: string
  status: OrderStatus
  currency: string
  total: string
  purchaseOrderNo: string
  itemCount: number
  dealer: Pick<Dealer, 'id' | 'code' | 'name'>
  createdAt: string
  updatedAt: string
}

export interface OrderItem {
  productId: string
  sku: string
  name: string
  unit: string
  hsnCode: string
  quantity: number
  listPrice: string
  discountType: DiscountType
  discountValue: string
  dealerDiscountType: DiscountType
  dealerDiscountValue: string
  unitPrice: string
  gstPercent: string
  lineSubtotal: string
  taxAmount: string
  lineTotal: string
}

export interface OrderDetail extends Omit<OrderSummary, 'itemCount'>, DealerDetails {
  subtotal: string
  discountTotal: string
  taxTotal: string
  deliveryAddress: string
  requestedDeliveryDate: string
  note: string
  items: OrderItem[]
  statusHistory: { status: OrderStatus; actorRole: string; reason: string; createdAt: string }[]
}

const apiUrl = import.meta.env.VITE_API_URL ?? 'http://localhost:3000'

export type DealerApplicationStatus = 'PENDING_EMAIL' | 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED'

export interface DealerApplication {
  id: string
  status: DealerApplicationStatus
  dealerName: string
  requestedCode: string
  email: string
  contact: DealerDetails
  note: string
  dealerId: string | null
  rejectReason: string
  createdAt: string
  updatedAt: string
  suggestedCode?: string
  username?: string
  activateUrl?: string
}

export interface OnboardingSettings {
  slug: string
  onboardingEnabled: boolean
  joinUrl: string
}

async function readApiError(response: Response) {
  let message = `Request failed (${response.status})`
  try {
    const body = (await response.json()) as { error?: string }
    if (body.error) message = body.error
  } catch {
    // Keep the HTTP status message when the server response is not JSON.
  }
  return message
}

export async function publicApi<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`${apiUrl}${path}`, {
    ...options,
    headers: {
      ...(options.body && !(options.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  })
  if (!response.ok) throw new Error(await readApiError(response))
  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

export async function api<T>(
  path: string,
  token: string,
  options: RequestInit = {},
): Promise<T> {
  const response = await fetch(`${apiUrl}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body && !(options.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  })

  if (!response.ok) throw new Error(await readApiError(response))

  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

export function discountLabel(product: Pick<CatalogProduct, 'discountType' | 'discountValue' | 'dealerDiscountType' | 'dealerDiscountValue' | 'currency'>): string {
  const labels: string[] = []
  if (product.discountType === 'PERCENT') labels.push(`${Number(product.discountValue)}% off`)
  if (product.discountType === 'AMOUNT') labels.push(`${formatPrice(product.discountValue, product.currency)} off`)
  if (product.dealerDiscountType === 'PERCENT') labels.push(`Dealer ${Number(product.dealerDiscountValue)}% off`)
  if (product.dealerDiscountType === 'AMOUNT' && product.dealerDiscountValue) {
    labels.push(`Dealer ${formatPrice(product.dealerDiscountValue, product.currency)} off`)
  }
  return labels.join(' · ')
}

export function hasPriceDiscount(product: Pick<CatalogProduct, 'price' | 'finalPrice'>) {
  return product.finalPrice !== product.price
}

export function formatPrice(price: string, currency: string): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
  }).format(Number(price))
}
