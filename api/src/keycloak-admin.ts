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
