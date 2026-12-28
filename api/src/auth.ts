import { createRemoteJWKSet, errors as joseErrors, jwtVerify, type JWTPayload } from 'jose'
import type { FastifyReply, FastifyRequest } from 'fastify'

const issuerValue = process.env.KEYCLOAK_ISSUER
const audienceValue = process.env.KEYCLOAK_AUDIENCE

if (!issuerValue || !audienceValue) {
  throw new Error('KEYCLOAK_ISSUER and KEYCLOAK_AUDIENCE must be configured')
}

const issuer = issuerValue
const audience = audienceValue

const jwks = createRemoteJWKSet(
  new URL(`${issuer.replace(/\/$/, '')}/protocol/openid-connect/certs`),
)

export type AppRole = 'manufacturer' | 'dealer'

export interface Principal {
  sub: string
  role: AppRole
  tenantId: string
  dealerId?: string
}

interface KeycloakPayload extends JWTPayload {
  realm_access?: { roles?: string[] }
  tenant_id?: string
  dealer_id?: string
}

declare module 'fastify' {
  interface FastifyRequest {
    principal: Principal | null
  }
}

export async function authenticate(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const authorization = request.headers.authorization
  if (!authorization?.startsWith('Bearer ')) {
    await reply.code(401).send({ error: 'Authentication required' })
    return
  }

  try {
    const { payload } = await jwtVerify(
      authorization.slice('Bearer '.length),
      jwks,
      { issuer, audience },
    )
    const claims = payload as KeycloakPayload
    const roles = claims.realm_access?.roles ?? []
    const role = roles.includes('manufacturer')
      ? 'manufacturer'
      : roles.includes('dealer')
        ? 'dealer'
        : null

    if (!claims.sub || !claims.tenant_id || !role) {
      const missingClaims = [
        ...(!claims.sub ? ['sub'] : []),
        ...(!claims.tenant_id ? ['tenant_id'] : []),
        ...(!role ? ['realm_access.roles (manufacturer or dealer)'] : []),
      ]
      await reply.code(403).send({
        error: `Required catalog access claims are missing: ${missingClaims.join(', ')}`,
      })
      return
    }

    if (role === 'dealer' && !claims.dealer_id) {
      await reply.code(403).send({ error: 'Dealer account is not linked to a dealer record' })
      return
    }

    request.principal = {
      sub: claims.sub,
      role,
      tenantId: claims.tenant_id,
      ...(claims.dealer_id ? { dealerId: claims.dealer_id } : {}),
    }
  } catch (error) {
    if (error instanceof joseErrors.JOSEError) {
      await reply.code(401).send({ error: 'Invalid or expired access token' })
      return
    }
    request.log.error({ err: error }, 'Keycloak token verification could not be completed')
    await reply.code(503).send({ error: 'Authentication service is temporarily unavailable' })
  }
}

export function requireRole(role: AppRole) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (!request.principal) {
      await reply.code(401).send({ error: 'Authentication required' })
      return
    }
    if (request.principal.role !== role) {
      await reply.code(403).send({ error: 'Insufficient permissions' })
    }
  }
}
