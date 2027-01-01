import assert from 'node:assert/strict'
import test from 'node:test'
import {
  activateAccountInput,
  applicationInput,
  hashToken,
  manufacturerIdFromName,
  manufacturerRegisterInput,
  openPassword,
  sealPassword,
  slugFromTenantId,
  suggestedDealerCode,
  tokensMatch,
} from './onboarding.js'

const validApplication = {
  dealerName: 'Northside Distributors',
  requestedCode: 'DLR-010',
  email: 'northside@example.local',
  password: 'password',
  note: 'Please review our GSTIN.',
  shipToName: 'Northside Distributors',
  contactPerson: 'Asha Rao',
  contactPhone: '+91 98765 43210',
  alternatePhone: '',
  contactEmail: 'northside@example.local',
  gstin: '27ABCDE1234F1Z5',
  addressLine1: '12 Market Road',
  addressLine2: '',
  city: 'Pune',
  state: 'Maharashtra',
  postalCode: '411001',
  country: 'India',
  billingAddress: '',
  deliveryInstructions: '',
}

test('dealer applications require a company name, login email, password, and shipping contact', () => {
  assert.equal(applicationInput.safeParse(validApplication).success, true)
  assert.equal(applicationInput.safeParse({ ...validApplication, dealerName: '' }).success, false)
  assert.equal(applicationInput.safeParse({ ...validApplication, email: 'not-an-email' }).success, false)
  assert.equal(applicationInput.safeParse({ ...validApplication, password: 'short' }).success, false)
  assert.equal(applicationInput.safeParse({ ...validApplication, contactEmail: '' }).success, false)
})

test('application passwords can be sealed until the manufacturer approves the request', () => {
  const sealed = sealPassword('password')
  assert.notEqual(sealed, 'password')
  assert.equal(openPassword(sealed), 'password')
})

test('activation requires a long enough password', () => {
  assert.equal(activateAccountInput.safeParse({ token: 'a'.repeat(32), password: 'short' }).success, false)
  assert.equal(activateAccountInput.safeParse({ token: 'a'.repeat(32), password: 'long-enough' }).success, true)
})

test('onboarding tokens are stored as hashes and compared safely', () => {
  const token = 'verify-token-value'
  const hash = hashToken(token)
  assert.notEqual(hash, token)
  assert.equal(tokensMatch(token, hash), true)
  assert.equal(tokensMatch('other-token-value', hash), false)
})

test('tenant slugs and dealer codes are derived from readable values', () => {
  assert.equal(slugFromTenantId('manufacturer-demo'), 'manufacturer-demo')
  assert.equal(suggestedDealerCode('Northside Distributors', ''), 'NORTHSIDE-DISTRIBUTORS')
  assert.equal(suggestedDealerCode('Northside Distributors', 'DLR-010'), 'DLR-010')
})

test('manufacturer registration requires a company, contact, email, and password', () => {
  const valid = {
    companyName: 'Apex Pumps',
    manufacturerId: 'apex-pumps',
    contactName: 'Meera Shah',
    email: 'meera@example.local',
    password: 'password',
  }
  assert.equal(manufacturerRegisterInput.safeParse(valid).success, true)
  assert.equal(manufacturerRegisterInput.safeParse({ ...valid, companyName: '' }).success, false)
  assert.equal(manufacturerRegisterInput.safeParse({ ...valid, password: 'short' }).success, false)
  assert.equal(manufacturerRegisterInput.safeParse({ ...valid, manufacturerId: 'Apex Pumps' }).success, false)
  assert.equal(manufacturerIdFromName('Apex Pumps'), 'apex-pumps')
})
