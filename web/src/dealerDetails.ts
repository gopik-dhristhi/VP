import type { DealerDetails } from './api'

export const emptyDealerDetails: DealerDetails = {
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

type Field = keyof DealerDetails

export interface DetailField {
  key: Field
  label: string
  max: number
  required?: boolean
  type?: 'tel' | 'email'
  placeholder?: string
  wide?: boolean
  multiline?: boolean
}

export const detailSections: { title: string; fields: DetailField[] }[] = [
  {
    title: 'Recipient and contact',
    fields: [
      { key: 'shipToName', label: 'Ship-to name', max: 200, required: true, wide: true, placeholder: 'Business or warehouse receiving the goods' },
      { key: 'contactPerson', label: 'Contact person', max: 120, required: true },
      { key: 'contactPhone', label: 'Contact phone', max: 21, required: true, type: 'tel', placeholder: '+91 98765 43210' },
      { key: 'alternatePhone', label: 'Alternate phone', max: 21, type: 'tel' },
      { key: 'contactEmail', label: 'Contact email', max: 255, type: 'email' },
    ],
  },
  {
    title: 'Shipping address',
    fields: [
      { key: 'addressLine1', label: 'Address line 1', max: 200, required: true, wide: true, placeholder: 'Building, street' },
      { key: 'addressLine2', label: 'Address line 2', max: 200, wide: true, placeholder: 'Area, landmark' },
      { key: 'city', label: 'City', max: 100, required: true },
      { key: 'state', label: 'State', max: 100, required: true },
      { key: 'postalCode', label: 'PIN / postal code', max: 10, required: true },
      { key: 'country', label: 'Country', max: 80, required: true },
      { key: 'deliveryInstructions', label: 'Delivery instructions', max: 500, wide: true, multiline: true, placeholder: 'Receiving hours, gate number' },
    ],
  },
  {
    title: 'Billing',
    fields: [
      { key: 'gstin', label: 'GSTIN', max: 15, wide: true, placeholder: '27ABCDE1234F1Z5' },
      { key: 'billingAddress', label: 'Billing address', max: 500, wide: true, multiline: true, placeholder: 'Leave blank to use the shipping address' },
    ],
  },
]

const formats: Partial<Record<Field, [RegExp, string]>> = {
  contactPhone: [/^\+?[0-9][0-9 ()-]{6,19}$/, 'Enter a valid phone number.'],
  alternatePhone: [/^\+?[0-9][0-9 ()-]{6,19}$/, 'Enter a valid phone number.'],
  contactEmail: [/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Enter a valid email address.'],
  gstin: [/^[0-9]{2}[A-Za-z0-9]{13}$/, 'Enter a 15-character GSTIN.'],
  postalCode: [/^[A-Za-z0-9][A-Za-z0-9 -]{1,9}$/, 'Enter a valid PIN / postal code.'],
}

export function detailFieldError(key: Field, value: string) {
  const trimmed = value.trim()
  const format = formats[key]
  return trimmed && format && !format[0].test(trimmed) ? format[1] : ''
}

export function detailsValid(details: DealerDetails) {
  return detailSections.every((section) => section.fields.every((field) => {
    const value = details[field.key]
    if (field.required && !value.trim()) return false
    return !detailFieldError(field.key, value)
  }))
}

export function formatDay(value: string) {
  return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`))
}

export function todayIso() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}
