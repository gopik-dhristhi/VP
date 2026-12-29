import { z } from 'zod'

const phonePattern = /^\+?[0-9][0-9 ()-]{6,19}$/
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const gstinPattern = /^[0-9]{2}[A-Z0-9]{13}$/
const postalPattern = /^[A-Za-z0-9][A-Za-z0-9 -]{1,9}$/

function text(max: number, label: string, required = false) {
  const base = z.string().trim().max(max, `${label} is too long`)
  return required ? base.min(1, `Enter ${label.toLowerCase()}`) : base.default('')
}

function formatted(pattern: RegExp, message: string, max: number, required = false, upper = false) {
  const base = z.string().trim().max(max, message)
    .transform((value) => (upper ? value.toUpperCase() : value))
    .refine((value) => (value === '' ? !required : pattern.test(value)), message)
  return required ? base : base.default('')
}

function detailShape() {
  const required = true
  return {
    shipToName: text(200, 'Ship-to name', required),
    contactPerson: text(120, 'Contact person', required),
    contactPhone: formatted(phonePattern, 'Enter a valid contact phone number', 21, required),
    alternatePhone: formatted(phonePattern, 'Enter a valid alternate phone number', 21),
    contactEmail: formatted(emailPattern, 'Enter a valid contact email', 255),
    gstin: formatted(gstinPattern, 'Enter a valid 15-character GSTIN', 15, false, true),
    addressLine1: text(200, 'Address line 1', required),
    addressLine2: text(200, 'Address line 2'),
    city: text(100, 'City', required),
    state: text(100, 'State', required),
    postalCode: formatted(postalPattern, 'Enter a valid PIN / postal code', 10, required, true),
    country: text(80, 'Country', required),
    billingAddress: text(500, 'Billing address'),
    deliveryInstructions: text(500, 'Delivery instructions'),
  }
}

export const shippingDetailsShape = detailShape()

export type DealerDetailsInput = z.infer<z.ZodObject<typeof shippingDetailsShape>>

export const emptyDealerDetails: DealerDetailsInput = {
  shipToName: '',
  contactPerson: '',
  contactPhone: '',
  alternatePhone: '',
  contactEmail: '',
  gstin: '',
  addressLine1: '',
  addressLine2: '',
  city: '',
  state: '',
  postalCode: '',
  country: 'India',
  billingAddress: '',
  deliveryInstructions: '',
}

export function pickDealerDetails(source: DealerDetailsInput): DealerDetailsInput {
  const result = { ...emptyDealerDetails }
  for (const key of Object.keys(emptyDealerDetails) as (keyof DealerDetailsInput)[]) {
    result[key] = source[key]
  }
  return result
}

export function formatShippingAddress(details: DealerDetailsInput) {
  return [
    details.addressLine1,
    details.addressLine2,
    [details.city, details.state, details.postalCode].filter(Boolean).join(', '),
    details.country,
  ].filter(Boolean).join('\n')
}
