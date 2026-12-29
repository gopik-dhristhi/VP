import 'dotenv/config'
import Fastify from 'fastify'
import cors from '@fastify/cors'
import multipart from '@fastify/multipart'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { Prisma, PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { authenticate, requireRole } from './auth.js'
import { dealerCatalogScope } from './access.js'
import { getKeycloakAccount, KeycloakAdminError, updateKeycloakAccount } from './keycloak-admin.js'
import {
  detectProfilePictureMime,
  PROFILE_PICTURE_MAX_BYTES,
  profileUpdateInput,
  toPictureDataUrl,
} from './profile.js'

const app = Fastify({ logger: true, bodyLimit: 2_000_000 })
const prisma = new PrismaClient()
const port = Number(process.env.API_PORT ?? 3000)
const webOrigin = process.env.WEB_ORIGIN ?? 'http://localhost:5173'

await app.register(cors, { origin: webOrigin, methods: ['GET', 'POST', 'PUT', 'DELETE'] })
await app.register(multipart, { limits: { fileSize: PROFILE_PICTURE_MAX_BYTES, files: 1 } })

app.decorateRequest('principal', null)

app.get('/health', async () => ({ status: 'ok' }))

app.addHook('preHandler', async (request, reply) => {
  if (request.url === '/health') return
  await authenticate(request, reply)
})

const productInput = z.object({
  sku: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(5000).default(''),
  price: z.string().regex(/^\d{1,10}(\.\d{1,2})?$/, 'Enter a price with up to 2 decimal places'),
  currency: z.string().regex(/^[A-Za-z]{3}$/).default('INR'),
})

const dealerInput = z.object({
  code: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(200),
})

const assignmentInput = z.object({
  dealerId: z.string().min(1),
  productId: z.string().min(1),
})

function tenantId(request: FastifyRequest) {
  if (!request.principal) throw new Error('Missing authenticated principal')
  return request.principal.tenantId
}

function actorSub(request: FastifyRequest) {
  if (!request.principal) throw new Error('Missing authenticated principal')
  return request.principal.sub
}

async function requireManufacturerTenant(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const principal = request.principal
  if (!principal || principal.role !== 'manufacturer') {
    await reply.code(403).send({ error: 'Manufacturer access required' })
    return
  }
  const tenant = await prisma.tenant.findUnique({
    where: { id: principal.tenantId },
    select: { manufacturerSub: true },
  })
  if (!tenant || tenant.manufacturerSub !== principal.sub) {
    await reply.code(403).send({ error: 'Account is not the registered manufacturer for this tenant' })
  }
}

const manufacturerOnly = [requireRole('manufacturer'), requireManufacturerTenant]

function requirePrincipal(request: FastifyRequest) {
  if (!request.principal) throw new Error('Missing authenticated principal')
  return request.principal
}

async function sendKeycloakError(reply: FastifyReply, error: unknown) {
  if (error instanceof KeycloakAdminError) {
    return reply.code(error.status).send({ error: error.message })
  }
  throw error
}

async function loadAccountProfile(principal: { sub: string; tenantId: string }) {
  const stored = await prisma.userProfile.findUnique({
    where: { sub: principal.sub },
  })

  let username = ''
  let firstName = stored?.firstName ?? ''
  let lastName = stored?.lastName ?? ''
  let email = stored?.email ?? ''

  try {
    const account = await getKeycloakAccount(principal.sub)
    username = account.username
    firstName = account.firstName
    lastName = account.lastName
    email = account.email
    await prisma.userProfile.upsert({
      where: { sub: principal.sub },
      create: {
        sub: principal.sub,
        tenantId: principal.tenantId,
        firstName,
        lastName,
        email,
      },
      update: { firstName, lastName, email, tenantId: principal.tenantId },
    })
  } catch (error) {
    if (!(error instanceof KeycloakAdminError) || !stored) throw error
  }

  const latest = await prisma.userProfile.findUnique({ where: { sub: principal.sub } })
  return {
    username,
    firstName,
    lastName,
    nickname: latest?.nickname ?? '',
    email,
    pictureDataUrl: toPictureDataUrl(latest?.picture, latest?.pictureMime),
  }
}

app.get('/api/me', async (request, reply) => {
  if (!request.principal) return reply.code(401).send({ error: 'Authentication required' })
  const dealer = request.principal.role === 'dealer' && request.principal.dealerId
    ? await prisma.dealer.findUnique({
      where: {
        tenantId_id: {
          tenantId: request.principal.tenantId,
          id: request.principal.dealerId,
        },
      },
      select: { name: true, code: true },
    })
    : null
  return {
    role: request.principal.role,
    tenantId: request.principal.tenantId,
    dealerId: request.principal.dealerId ?? null,
    dealerName: dealer?.name ?? null,
    dealerCode: dealer?.code ?? null,
  }
})

app.get('/api/me/profile', async (request, reply) => {
  try {
    return await loadAccountProfile(requirePrincipal(request))
  } catch (error) {
    return sendKeycloakError(reply, error)
  }
})

app.put('/api/me/profile', async (request, reply) => {
  const parsed = profileUpdateInput.safeParse(request.body)
  if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid profile data' })

  const principal = requirePrincipal(request)
  try {
    const account = await updateKeycloakAccount(principal.sub, parsed.data)
    const profile = await prisma.userProfile.upsert({
      where: { sub: principal.sub },
      create: {
        sub: principal.sub,
        tenantId: principal.tenantId,
        firstName: account.firstName,
        lastName: account.lastName,
        nickname: parsed.data.nickname,
        email: account.email,
      },
      update: {
        tenantId: principal.tenantId,
        firstName: account.firstName,
        lastName: account.lastName,
        nickname: parsed.data.nickname,
        email: account.email,
      },
    })
    await prisma.auditEvent.create({
      data: {
        tenantId: principal.tenantId,
        actorSub: principal.sub,
        action: 'profile.updated',
        entityType: 'user_profile',
        entityId: principal.sub,
      },
    })
    return {
      username: account.username,
      firstName: account.firstName,
      lastName: account.lastName,
      nickname: profile.nickname,
      email: account.email,
      pictureDataUrl: toPictureDataUrl(profile.picture, profile.pictureMime),
    }
  } catch (error) {
    return sendKeycloakError(reply, error)
  }
})

app.post('/api/me/profile/picture', async (request, reply) => {
  const principal = requirePrincipal(request)
  const file = await request.file()
  if (!file) return reply.code(400).send({ error: 'Choose a profile picture to upload' })

  let bytes: Buffer
  try {
    bytes = await file.toBuffer()
  } catch (error) {
    const tooLarge = typeof error === 'object' && error !== null && 'code' in error && error.code === 'FST_REQ_FILE_TOO_LARGE'
    return reply.code(400).send({
      error: tooLarge ? 'Profile pictures must be 1 MB or smaller' : 'The profile picture could not be read',
    })
  }

  if (bytes.length === 0) return reply.code(400).send({ error: 'Choose a profile picture to upload' })
  if (bytes.length > PROFILE_PICTURE_MAX_BYTES) {
    return reply.code(400).send({ error: 'Profile pictures must be 1 MB or smaller' })
  }

  const mime = detectProfilePictureMime(bytes)
  if (!mime) return reply.code(400).send({ error: 'Use a PNG, JPEG, or WebP image' })
  const picture = Uint8Array.from(bytes)

  const existing = await prisma.userProfile.findUnique({ where: { sub: principal.sub } })
  let firstName = existing?.firstName ?? ''
  let lastName = existing?.lastName ?? ''
  let email = existing?.email ?? ''
  let username = ''
  try {
    const account = await getKeycloakAccount(principal.sub)
    firstName = account.firstName
    lastName = account.lastName
    email = account.email
    username = account.username
  } catch (error) {
    if (!(error instanceof KeycloakAdminError) || !existing) return sendKeycloakError(reply, error)
  }

  const profile = await prisma.userProfile.upsert({
    where: { sub: principal.sub },
    create: {
      sub: principal.sub,
      tenantId: principal.tenantId,
      firstName,
      lastName,
      email,
      picture,
      pictureMime: mime,
    },
    update: {
      tenantId: principal.tenantId,
      firstName,
      lastName,
      email,
      picture,
      pictureMime: mime,
    },
  })
  await prisma.auditEvent.create({
    data: {
      tenantId: principal.tenantId,
      actorSub: principal.sub,
      action: 'profile.picture.updated',
      entityType: 'user_profile',
      entityId: principal.sub,
    },
  })
  return {
    username,
    firstName: profile.firstName,
    lastName: profile.lastName,
    nickname: profile.nickname,
    email: profile.email,
    pictureDataUrl: toPictureDataUrl(profile.picture, profile.pictureMime),
  }
})

app.delete('/api/me/profile/picture', async (request, reply) => {
  const principal = requirePrincipal(request)
  const existing = await prisma.userProfile.findUnique({ where: { sub: principal.sub } })
  if (!existing?.picture) return reply.code(404).send({ error: 'No profile picture is saved' })

  const profile = await prisma.userProfile.update({
    where: { sub: principal.sub },
    data: { picture: null, pictureMime: null },
  })
  await prisma.auditEvent.create({
    data: {
      tenantId: principal.tenantId,
      actorSub: principal.sub,
      action: 'profile.picture.removed',
      entityType: 'user_profile',
      entityId: principal.sub,
    },
  })

  let username = ''
  try {
    username = (await getKeycloakAccount(principal.sub)).username
  } catch (error) {
    if (!(error instanceof KeycloakAdminError)) throw error
  }

  return {
    username,
    firstName: profile.firstName,
    lastName: profile.lastName,
    nickname: profile.nickname,
    email: profile.email,
    pictureDataUrl: null,
  }
})

app.get('/api/catalog', { preHandler: requireRole('dealer') }, async (request, reply) => {
  const principal = request.principal
  if (!principal?.dealerId) throw new Error('Dealer identity is missing')
  const dealer = await prisma.dealer.findUnique({
    where: { tenantId_id: { tenantId: principal.tenantId, id: principal.dealerId } },
    select: { active: true },
  })
  if (!dealer?.active) return reply.code(403).send({ error: 'Dealer account is inactive or not configured' })
  const dealerPrincipal = {
    sub: principal.sub,
    role: 'dealer' as const,
    tenantId: principal.tenantId,
    dealerId: principal.dealerId,
  }

  const assignments = await prisma.productAssignment.findMany({
    where: dealerCatalogScope(dealerPrincipal),
    include: { product: true },
    orderBy: { product: { name: 'asc' } },
  })

  return assignments.map(({ product }) => ({
    id: product.id,
    sku: product.sku,
    name: product.name,
    description: product.description,
    price: product.price.toFixed(2),
    currency: product.currency,
  }))
})

app.get('/api/admin/products', { preHandler: manufacturerOnly }, async (request) => {
  const products = await prisma.product.findMany({
    where: { tenantId: tenantId(request), active: true },
    orderBy: { name: 'asc' },
  })
  return products.map((product) => ({ ...product, price: product.price.toFixed(2) }))
})

app.post('/api/admin/products', { preHandler: manufacturerOnly }, async (request, reply) => {
  const parsed = productInput.safeParse(request.body)
  if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid product data' })

  const tenant = tenantId(request)
  try {
    const product = await prisma.$transaction(async (tx) => {
      const created = await tx.product.create({
        data: {
          tenantId: tenant,
          ...parsed.data,
          price: new Prisma.Decimal(parsed.data.price),
          currency: parsed.data.currency.toUpperCase(),
        },
      })
      await tx.auditEvent.create({
        data: {
          tenantId: tenant,
          actorSub: actorSub(request),
          action: 'product.created',
          entityType: 'product',
          entityId: created.id,
        },
      })
      return created
    })
    return reply.code(201).send({ ...product, price: product.price.toFixed(2) })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return reply.code(409).send({ error: 'A product with this SKU already exists' })
    }
    throw error
  }
})

app.get('/api/admin/dealers', { preHandler: manufacturerOnly }, async (request) => {
  return prisma.dealer.findMany({
    where: { tenantId: tenantId(request), active: true },
    orderBy: { name: 'asc' },
    select: { id: true, code: true, name: true, active: true },
  })
})

app.get('/api/admin/assignments', { preHandler: manufacturerOnly }, async (request) => {
  return prisma.productAssignment.findMany({
    where: { tenantId: tenantId(request) },
    include: {
      dealer: { select: { id: true, code: true, name: true } },
      product: { select: { id: true, sku: true, name: true, price: true, currency: true } },
    },
    orderBy: [{ dealer: { name: 'asc' } }, { product: { name: 'asc' } }],
  })
})

app.post('/api/admin/dealers', { preHandler: manufacturerOnly }, async (request, reply) => {
  const parsed = dealerInput.safeParse(request.body)
  if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid dealer data' })

  const tenant = tenantId(request)
  try {
    const dealer = await prisma.$transaction(async (tx) => {
      const created = await tx.dealer.create({
        data: {
          tenantId: tenant,
          code: parsed.data.code,
          name: parsed.data.name,
        },
        select: { id: true, code: true, name: true, active: true },
      })
      await tx.auditEvent.create({
        data: {
          tenantId: tenant,
          actorSub: actorSub(request),
          action: 'dealer.created',
          entityType: 'dealer',
          entityId: created.id,
        },
      })
      return created
    })
    return reply.code(201).send(dealer)
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return reply.code(409).send({ error: 'A dealer with this code already exists' })
    }
    throw error
  }
})

app.post('/api/admin/assignments', { preHandler: manufacturerOnly }, async (request, reply) => {
  const parsed = assignmentInput.safeParse(request.body)
  if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid assignment' })
  const tenant = tenantId(request)

  const [dealer, product] = await Promise.all([
    prisma.dealer.findFirst({ where: { id: parsed.data.dealerId, tenantId: tenant, active: true } }),
    prisma.product.findFirst({ where: { id: parsed.data.productId, tenantId: tenant, active: true } }),
  ])
  if (!dealer || !product) {
    return reply.code(404).send({ error: 'Active dealer or product was not found in your tenant' })
  }

  await prisma.$transaction(async (tx) => {
    const inserted = await tx.productAssignment.createMany({
      data: [{ tenantId: tenant, dealerId: dealer.id, productId: product.id }],
      skipDuplicates: true,
    })
    if (inserted.count > 0) {
      await tx.auditEvent.create({
        data: {
          tenantId: tenant,
          actorSub: actorSub(request),
          action: 'product.assigned',
          entityType: 'product_assignment',
          entityId: `${dealer.id}:${product.id}`,
        },
      })
    }
  })
  return reply.code(204).send()
})

app.delete('/api/admin/assignments/:dealerId/:productId', { preHandler: manufacturerOnly }, async (request, reply) => {
  const params = z.object({ dealerId: z.string().min(1), productId: z.string().min(1) }).safeParse(request.params)
  if (!params.success) return reply.code(400).send({ error: 'Invalid assignment identifiers' })
  const tenant = tenantId(request)

  const removed = await prisma.$transaction(async (tx) => {
    const result = await tx.productAssignment.deleteMany({
      where: {
        tenantId: tenant,
        dealerId: params.data.dealerId,
        productId: params.data.productId,
      },
    })
    if (result.count > 0) {
      await tx.auditEvent.create({
        data: {
          tenantId: tenant,
          actorSub: actorSub(request),
          action: 'product.unassigned',
          entityType: 'product_assignment',
          entityId: `${params.data.dealerId}:${params.data.productId}`,
        },
      })
    }
    return result
  })
  if (removed.count === 0) return reply.code(404).send({ error: 'Assignment not found' })

  return reply.code(204).send()
})

app.setErrorHandler((error, request, reply) => {
  if (error instanceof KeycloakAdminError) {
    return reply.code(error.status).send({ error: error.message })
  }
  request.log.error(error)
  return reply.code(500).send({ error: 'An unexpected server error occurred' })
})

app.addHook('onClose', async () => prisma.$disconnect())

try {
  await app.listen({ port, host: '0.0.0.0' })
} catch (error) {
  app.log.error(error)
  await prisma.$disconnect()
  process.exitCode = 1
}
