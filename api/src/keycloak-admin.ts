const issuerValue = process.env.KEYCLOAK_ISSUER
const adminUsername = process.env.KEYCLOAK_ADMIN_USERNAME
const adminPassword = process.env.KEYCLOAK_ADMIN_PASSWORD

if (!issuerValue) {
  throw new Error('KEYCLOAK_ISSUER must be configured')
}

const issuerUrl = new URL(issuerValue)
const realm = issuerUrl.pathname.split('/').filter(Boolean).at(-1)
if (!realm) {
  throw new Error('KEYCLOAK_ISSUER must include the realm path')
}

const adminBase = issuerUrl.origin

export interface KeycloakAccount {
  id: string
  username: string
  firstName: string
  lastName: string
  email: string
  attributes: Record<string, string[]>
}

interface CachedAdminToken {
  accessToken: string
  expiresAt: number
}

let cachedAdminToken: CachedAdminToken | null = null

export class KeycloakAdminError extends Error {
  status: number

  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

function requireAdminCredentials() {
  if (!adminUsername || !adminPassword) {
    throw new KeycloakAdminError('Keycloak admin credentials are not configured', 503)
  }
  return { adminUsername, adminPassword }
}

async function readErrorMessage(response: Response, fallback: string) {
  try {
    const body = (await response.json()) as { errorMessage?: string; error_description?: string; error?: string }
    return body.errorMessage ?? body.error_description ?? body.error ?? fallback
  } catch {
    return fallback
  }
}

async function getAdminToken(): Promise<string> {
  if (cachedAdminToken && cachedAdminToken.expiresAt > Date.now() + 5_000) {
    return cachedAdminToken.accessToken
  }

  const credentials = requireAdminCredentials()
  const response = await fetch(`${adminBase}/realms/master/protocol/openid-connect/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: 'admin-cli',
      username: credentials.adminUsername,
      password: credentials.adminPassword,
      grant_type: 'password',
    }),
  })

  if (!response.ok) {
    throw new KeycloakAdminError(await readErrorMessage(response, 'Keycloak admin authentication failed'), 503)
  }

  const body = (await response.json()) as { access_token?: string; expires_in?: number }
  if (!body.access_token) {
    throw new KeycloakAdminError('Keycloak admin authentication failed', 503)
  }

  cachedAdminToken = {
    accessToken: body.access_token,
    expiresAt: Date.now() + Math.max((body.expires_in ?? 60) - 15, 15) * 1000,
  }
  return cachedAdminToken.accessToken
}

async function adminRequest(path: string, options: RequestInit = {}): Promise<Response> {
  const token = await getAdminToken()
  const response = await fetch(`${adminBase}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  })
  if (response.status === 401) cachedAdminToken = null
  return response
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function asAttributes(value: unknown): Record<string, string[]> {
  if (!value || typeof value !== 'object') return {}
  const attributes: Record<string, string[]> = {}
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (Array.isArray(entry)) {
      attributes[key] = entry.filter((item): item is string => typeof item === 'string')
    } else if (typeof entry === 'string') {
      attributes[key] = [entry]
    }
  }
  return attributes
}

export async function getKeycloakAccount(sub: string): Promise<KeycloakAccount> {
  const response = await adminRequest(`/admin/realms/${realm}/users/${encodeURIComponent(sub)}`)
  if (response.status === 404) {
    throw new KeycloakAdminError('The signed-in account was not found in Keycloak', 404)
  }
  if (!response.ok) {
    throw new KeycloakAdminError(await readErrorMessage(response, 'Keycloak account lookup failed'), 503)
  }

  const body = (await response.json()) as Record<string, unknown>
  return {
    id: asString(body.id) || sub,
    username: asString(body.username),
    firstName: asString(body.firstName),
    lastName: asString(body.lastName),
    email: asString(body.email),
    attributes: asAttributes(body.attributes),
  }
}

export async function updateKeycloakAccount(
  sub: string,
  update: { firstName: string; lastName: string; email: string },
): Promise<KeycloakAccount> {
  const currentResponse = await adminRequest(`/admin/realms/${realm}/users/${encodeURIComponent(sub)}`)
  if (currentResponse.status === 404) {
    throw new KeycloakAdminError('The signed-in account was not found in Keycloak', 404)
  }
  if (!currentResponse.ok) {
    throw new KeycloakAdminError(await readErrorMessage(currentResponse, 'Keycloak account lookup failed'), 503)
  }

  const current = (await currentResponse.json()) as Record<string, unknown>
  const payload = {
    username: asString(current.username),
    enabled: current.enabled !== false,
    emailVerified: current.emailVerified === true,
    firstName: update.firstName,
    lastName: update.lastName,
    email: update.email,
    attributes: asAttributes(current.attributes),
    requiredActions: Array.isArray(current.requiredActions) ? current.requiredActions : [],
  }

  const response = await adminRequest(`/admin/realms/${realm}/users/${encodeURIComponent(sub)}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  })

  if (response.status === 409) {
    throw new KeycloakAdminError(await readErrorMessage(response, 'That email address is already in use'), 409)
  }
  if (!response.ok) {
    throw new KeycloakAdminError(
      await readErrorMessage(response, 'Keycloak rejected the profile update'),
      response.status >= 400 && response.status < 500 ? response.status : 503,
    )
  }

  return getKeycloakAccount(sub)
}

async function findUsers(query: string): Promise<Record<string, unknown>[]> {
  const response = await adminRequest(`/admin/realms/${realm}/users?${query}`)
  if (!response.ok) {
    throw new KeycloakAdminError(await readErrorMessage(response, 'Keycloak user lookup failed'), 503)
  }
  const body = (await response.json()) as unknown
  return Array.isArray(body) ? body.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object') : []
}

export async function findKeycloakUserByEmail(email: string): Promise<KeycloakAccount | null> {
  const users = await findUsers(`email=${encodeURIComponent(email)}&exact=true`)
  const match = users[0]
  if (!match) return null
  return {
    id: asString(match.id),
    username: asString(match.username),
    firstName: asString(match.firstName),
    lastName: asString(match.lastName),
    email: asString(match.email),
    attributes: asAttributes(match.attributes),
  }
}

async function realmRole(roleName: 'dealer' | 'manufacturer') {
  const response = await adminRequest(`/admin/realms/${realm}/roles/${roleName}`)
  if (!response.ok) {
    throw new KeycloakAdminError(await readErrorMessage(response, `Keycloak ${roleName} role lookup failed`), 503)
  }
  const body = (await response.json()) as Record<string, unknown>
  const id = asString(body.id)
  const name = asString(body.name) || roleName
  if (!id) throw new KeycloakAdminError(`Keycloak ${roleName} role is not configured`, 503)
  return { id, name }
}

export async function createDealerLogin(input: {
  username: string
  email: string
  firstName: string
  lastName: string
  tenantId: string
  dealerId: string
}): Promise<KeycloakAccount> {
  const existing = await findKeycloakUserByEmail(input.email)
  if (existing) {
    throw new KeycloakAdminError('That email address is already in use', 409)
  }

  const created = await adminRequest(`/admin/realms/${realm}/users`, {
    method: 'POST',
    body: JSON.stringify({
      username: input.username,
      enabled: true,
      email: input.email,
      emailVerified: true,
      firstName: input.firstName,
      lastName: input.lastName,
      requiredActions: [],
      attributes: {
        tenant_id: [input.tenantId],
        dealer_id: [input.dealerId],
      },
    }),
  })
  if (created.status === 409) {
    throw new KeycloakAdminError(await readErrorMessage(created, 'That username or email is already in use'), 409)
  }
  if (created.status !== 201) {
    throw new KeycloakAdminError(await readErrorMessage(created, 'Keycloak could not create the dealer login'), created.status >= 400 && created.status < 500 ? created.status : 503)
  }

  const location = created.headers.get('location') ?? ''
  const sub = location.split('/').filter(Boolean).at(-1)
    ?? (await findUsers(`username=${encodeURIComponent(input.username)}&exact=true`))[0]?.id
  const userId = typeof sub === 'string' ? sub : ''
  if (!userId) throw new KeycloakAdminError('Keycloak created the dealer login without an identifier', 503)

  const role = await realmRole('dealer')
  const assigned = await adminRequest(`/admin/realms/${realm}/users/${encodeURIComponent(userId)}/role-mappings/realm`, {
    method: 'POST',
    body: JSON.stringify([role]),
  })
  if (!assigned.ok) {
    throw new KeycloakAdminError(await readErrorMessage(assigned, 'Keycloak could not assign the dealer role'), 503)
  }

  return getKeycloakAccount(userId)
}

export async function createManufacturerLogin(input: {
  username: string
  email: string
  firstName: string
  lastName: string
  tenantId: string
}): Promise<KeycloakAccount> {
  const existing = await findKeycloakUserByEmail(input.email)
  if (existing) {
    throw new KeycloakAdminError('That email address is already in use', 409)
  }

  const created = await adminRequest(`/admin/realms/${realm}/users`, {
    method: 'POST',
    body: JSON.stringify({
      username: input.username,
      enabled: true,
      email: input.email,
      emailVerified: true,
      firstName: input.firstName,
      lastName: input.lastName,
      requiredActions: [],
      attributes: {
        tenant_id: [input.tenantId],
      },
    }),
  })
  if (created.status === 409) {
    throw new KeycloakAdminError(await readErrorMessage(created, 'That username or email is already in use'), 409)
  }
  if (created.status !== 201) {
    throw new KeycloakAdminError(await readErrorMessage(created, 'Keycloak could not create the manufacturer login'), created.status >= 400 && created.status < 500 ? created.status : 503)
  }

  const location = created.headers.get('location') ?? ''
  const sub = location.split('/').filter(Boolean).at(-1)
    ?? (await findUsers(`username=${encodeURIComponent(input.username)}&exact=true`))[0]?.id
  const userId = typeof sub === 'string' ? sub : ''
  if (!userId) throw new KeycloakAdminError('Keycloak created the manufacturer login without an identifier', 503)

  const role = await realmRole('manufacturer')
  const assigned = await adminRequest(`/admin/realms/${realm}/users/${encodeURIComponent(userId)}/role-mappings/realm`, {
    method: 'POST',
    body: JSON.stringify([role]),
  })
  if (!assigned.ok) {
    throw new KeycloakAdminError(await readErrorMessage(assigned, 'Keycloak could not assign the manufacturer role'), 503)
  }

  return getKeycloakAccount(userId)
}

export async function setKeycloakPassword(sub: string, password: string) {
  const response = await adminRequest(`/admin/realms/${realm}/users/${encodeURIComponent(sub)}/reset-password`, {
    method: 'PUT',
    body: JSON.stringify({ type: 'password', value: password, temporary: false }),
  })
  if (!response.ok) {
    throw new KeycloakAdminError(
      await readErrorMessage(response, 'Keycloak rejected the password'),
      response.status >= 400 && response.status < 500 ? response.status : 503,
    )
  }
}

export async function deleteKeycloakUser(sub: string) {
  const response = await adminRequest(`/admin/realms/${realm}/users/${encodeURIComponent(sub)}`, { method: 'DELETE' })
  if (response.status === 404) return
  if (!response.ok) {
    throw new KeycloakAdminError(await readErrorMessage(response, 'Keycloak could not remove the dealer login'), 503)
  }
}
