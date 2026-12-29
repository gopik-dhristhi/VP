export interface Principal {
  role: 'manufacturer' | 'dealer'
  tenantId: string
  dealerId: string | null
  dealerName: string | null
  dealerCode: string | null
}

export interface AccountProfile {
  username: string
  firstName: string
  lastName: string
  nickname: string
  email: string
  pictureDataUrl: string | null
}

export interface Product {
  id: string
  sku: string
  name: string
  description: string
  price: string
  currency: string
}

export interface Dealer {
  id: string
  code: string
  name: string
  active: boolean
}

export interface Assignment {
  dealerId: string
  productId: string
  dealer: Pick<Dealer, 'id' | 'code' | 'name'>
  product: Pick<Product, 'id' | 'sku' | 'name' | 'price' | 'currency'>
}

const apiUrl = import.meta.env.VITE_API_URL ?? 'http://localhost:3000'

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

  if (!response.ok) {
    let message = `Request failed (${response.status})`
    try {
      const body = (await response.json()) as { error?: string }
      if (body.error) message = body.error
    } catch {
      // Keep the HTTP status message when the server response is not JSON.
    }
    throw new Error(message)
  }

  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

export function formatPrice(price: string, currency: string): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    maximumFractionDigits: 2,
  }).format(Number(price))
}
