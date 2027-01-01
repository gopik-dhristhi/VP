import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { shippingDetailsShape, type DealerDetailsInput } from './dealer-details.js'

export const EMAIL_TOKEN_TTL_MS = 24 * 60 * 60 * 1000
export const ACTIVATE_TOKEN_TTL_MS = 72 * 60 * 60 * 1000
export const APPLY_RATE_WINDOW_MS = 15 * 60 * 1000
export const APPLY_RATE_LIMIT = 10

const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export const tenantSlugInput = z.string().trim().toLowerCase().min(2).max(80).regex(slugPattern, 'Enter a valid manufacturer link')

export const applicationInput = z.object({
  dealerName: z.string().trim().min(1, 'Enter the dealer name').max(200),
  requestedCode: z.string().trim().max(80).default(''),
  email: z.string().trim().toLowerCase().max(255).regex(emailPattern, 'Enter a valid email address'),
  password: z.string().min(8, 'Use a password of at least 8 characters').max(72, 'Password is too long'),
  tenantId: z.string().trim().min(1).optional(),
  note: z.string().trim().max(1000).default(''),
  ...shippingDetailsShape,
}).superRefine((data, ctx) => {
  if (!data.contactEmail) {
    ctx.addIssue({ code: 'custom', path: ['contactEmail'], message: 'Enter a valid contact email' })
  }
})

export const manufacturerRegisterInput = z.object({
  companyName: z.string({ error: 'Enter the manufacturer name' }).trim().min(1, 'Enter the manufacturer name').max(200),
  manufacturerId: z.string().trim().toLowerCase().max(80).default(''),
  contactName: z.string({ error: 'Enter your name' }).trim().min(1, 'Enter your name').max(200),
  email: z.string({ error: 'Enter a valid email address' }).trim().toLowerCase().max(255).regex(emailPattern, 'Enter a valid email address'),
  password: z.string({ error: 'Use a password of at least 8 characters' }).min(8, 'Use a password of at least 8 characters').max(72, 'Password is too long'),
}).superRefine((data, ctx) => {
  if (data.manufacturerId && !slugPattern.test(data.manufacturerId)) {
    ctx.addIssue({ code: 'custom', path: ['manufacturerId'], message: 'Use lowercase letters, numbers, and hyphens for the manufacturer ID' })
  }
})

export const verifyEmailInput = z.object({
  token: z.string().trim().min(16).max(200),
})

export const activateAccountInput = z.object({
  token: z.string().trim().min(16).max(200),
  password: z.string().min(8, 'Use a password of at least 8 characters').max(72, 'Password is too long'),
})

export const applicationReviewQuery = z.object({
  status: z.enum(['PENDING_EMAIL', 'PENDING_REVIEW', 'APPROVED', 'REJECTED']).optional(),
})

export const approveApplicationInput = z.object({
  code: z.string().trim().min(1, 'Enter a dealer code').max(80),
})

export const rejectApplicationInput = z.object({
  reason: z.string().trim().min(1, 'Enter a reason for rejecting this application').max(500),
})

export const onboardingSettingsInput = z.object({
  onboardingEnabled: z.boolean(),
})

export type ApplicationInput = z.infer<typeof applicationInput>
export type ManufacturerRegisterInput = z.infer<typeof manufacturerRegisterInput>

export function hashToken(token: string) {
  return createHash('sha256').update(token).digest('hex')
}

export function createToken() {
  return randomBytes(32).toString('hex')
}

function passwordKey() {
  return scryptSync(process.env.ONBOARDING_SECRET?.trim() || process.env.KEYCLOAK_ADMIN_PASSWORD || 'local-dev-only', 'dealer-onboarding', 32)
}

export function sealPassword(password: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', passwordKey(), iv)
  const encrypted = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()])
  return `${iv.toString('hex')}.${cipher.getAuthTag().toString('hex')}.${encrypted.toString('hex')}`
}

export function openPassword(sealed: string) {
  const [ivHex, tagHex, dataHex] = sealed.split('.')
  if (!ivHex || !tagHex || !dataHex) throw new Error('The saved application password is not valid')
  const decipher = createDecipheriv('aes-256-gcm', passwordKey(), Buffer.from(ivHex, 'hex'))
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'))
  return Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]).toString('utf8')
}

export function tokensMatch(token: string, hash: string | null | undefined) {
  if (!hash) return false
  const actual = Buffer.from(hashToken(token), 'hex')
  const expected = Buffer.from(hash, 'hex')
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

export function slugFromTenantId(id: string) {
  const slug = id.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  return slugPattern.test(slug) ? slug : `tenant-${id.slice(-8).toLowerCase()}`
}

export function manufacturerIdFromName(name: string) {
  const slug = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80)
  return slugPattern.test(slug) ? slug : 'manufacturer'
}

export function joinUrl(webOrigin: string, slug: string) {
  return `${webOrigin.replace(/\/$/, '')}/join/${slug}`
}

export function verifyUrl(webOrigin: string, token: string) {
  return `${webOrigin.replace(/\/$/, '')}/join/verify?token=${encodeURIComponent(token)}`
}

export function activateUrl(webOrigin: string, token: string) {
  return `${webOrigin.replace(/\/$/, '')}/join/activate?token=${encodeURIComponent(token)}`
}

export function exposeDevLinks() {
  return process.env.ONBOARDING_DEV_LINKS === 'true'
}

export function contactFromApplication(input: ApplicationInput): DealerDetailsInput {
  return {
    shipToName: input.shipToName,
    contactPerson: input.contactPerson,
    contactPhone: input.contactPhone,
    alternatePhone: input.alternatePhone,
    contactEmail: input.contactEmail,
    gstin: input.gstin,
    addressLine1: input.addressLine1,
    addressLine2: input.addressLine2,
    city: input.city,
    state: input.state,
    postalCode: input.postalCode,
    country: input.country,
    billingAddress: input.billingAddress,
    deliveryInstructions: input.deliveryInstructions,
  }
}

export function splitContactName(contactPerson: string, fallbackFirst = 'Dealer', fallbackLast = 'User') {
  const parts = contactPerson.trim().split(/\s+/).filter(Boolean)
  return {
    firstName: parts[0] ?? fallbackFirst,
    lastName: parts.slice(1).join(' ') || fallbackLast,
  }
}

export function suggestedDealerCode(name: string, requestedCode: string) {
  const source = requestedCode.trim() || name
  const code = source.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80)
  return code || 'DEALER'
}

const applyHits = new Map<string, number[]>()

export function allowPublicAttempt(key: string, now = Date.now()) {
  const recent = (applyHits.get(key) ?? []).filter((stamp) => now - stamp < APPLY_RATE_WINDOW_MS)
  if (recent.length >= APPLY_RATE_LIMIT) {
    applyHits.set(key, recent)
    return false
  }
  recent.push(now)
  applyHits.set(key, recent)
  return true
}
