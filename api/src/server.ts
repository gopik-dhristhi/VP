import 'dotenv/config'
import Fastify from 'fastify'
import cors from '@fastify/cors'
import multipart from '@fastify/multipart'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { Prisma, PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { authenticate, requireRole } from './auth.js'
import { dealerCatalogScope } from './access.js'
import { registerOrderRoutes } from './order-routes.js'
import { backfillTenantSlugs, isPublicOnboardingPath, registerOnboardingRoutes } from './onboarding-routes.js'
import { getKeycloakAccount, KeycloakAdminError, updateKeycloakAccount } from './keycloak-admin.js'
import {
  detectProfilePictureMime,
  PROFILE_PICTURE_MAX_BYTES,
  profileUpdateInput,
  toPictureDataUrl,
} from './profile.js'
import {
  PRODUCT_IMAGE_MAX_BYTES,
  productInput,
  productListSelect,
  productWriteData,
  toAdminProduct,
} from './product.js'
import {
  dealerPriceInput,
  discountInput,
  discountWriteData,
  resolveDealerPricing,
} from './pricing.js'
import {
  importSku,
  importSummary,
  parseProductImport,
  planProductImport,
  ProductImportError,
  productImportRequest,
  productImportSelect,
  type ImportRow,
} from './product-import.js'

const app = Fastify({ logger: true, bodyLimit: 2_000_000 })
const prisma = new PrismaClient()
const port = Number(process.env.API_PORT ?? 3000)
const webOrigin = process.env.WEB_ORIGIN ?? 'http://localhost:5173'

await app.register(cors, { origin: webOrigin, methods: ['GET', 'POST', 'PUT', 'DELETE'] })
await app.register(multipart, { limits: { fileSize: PROFILE_PICTURE_MAX_BYTES, files: 1 } })

app.decorateRequest('principal', null)

app.get('/health', async () => ({ status: 'ok' }))

app.addHook('preHandler', async (request, reply) => {
  if (isPublicOnboardingPath(request.url)) return
  await authenticate(request, reply)
})

const dealerInput = z.object({
  code: z.string().trim().min(1).max(80),
  name: z.string().trim().min(1).max(200),
})

const assignmentInput = z.object({
  dealerId: z.string().min(1),
  productId: z.string().min(1),
})

const assignmentSetInput = z.object({
  dealerId: z.string().min(1),
  productIds: z.array(z.string().min(1)).max(500),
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
      select: { name: true, code: true, active: true },
    })
    : null
  const tenant = await prisma.tenant.findUnique({
    where: { id: request.principal.tenantId },
    select: { id: true, name: true, slug: true },
  })
  return {
    role: request.principal.role,
    tenantId: request.principal.tenantId,
    manufacturerId: tenant?.slug || tenant?.id || request.principal.tenantId,
    manufacturerName: tenant?.name ?? null,
    dealerId: request.principal.dealerId ?? null,
    dealerName: dealer?.name ?? null,
    dealerCode: dealer?.code ?? null,
    dealerActive: dealer?.active ?? null,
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
    select: { active: true, discountType: true, discountValue: true },
  })
  if (!dealer?.active) return reply.code(403).send({ error: 'Dealer account is inactive or not configured' })
  const dealerPrincipal = {
    sub: principal.sub,
    role: 'dealer' as const,
    tenantId: principal.tenantId,
    dealerId: principal.dealerId,
  }

  const [assignments, dealerPrices] = await Promise.all([
    prisma.productAssignment.findMany({
      where: dealerCatalogScope(dealerPrincipal),
      include: { product: true },
      orderBy: { product: { name: 'asc' } },
    }),
    prisma.dealerProductPrice.findMany({
      where: { tenantId: principal.tenantId, dealerId: principal.dealerId },
      select: { productId: true, price: true },
    }),
  ])
  const dealerPriceByProduct = new Map(dealerPrices.map((row) => [row.productId, row.price]))

  return assignments.map(({ product }) => {
    const pricing = resolveDealerPricing({
      catalogPrice: product.price,
      productDiscountType: product.discountType,
      productDiscountValue: product.discountValue,
      dealerPrice: dealerPriceByProduct.get(product.id) ?? null,
      dealerDiscountType: dealer.discountType,
      dealerDiscountValue: dealer.discountValue,
    })
    return {
      id: product.id,
      sku: product.sku,
      name: product.name,
      description: product.description,
      unit: product.unit,
      minOrderQty: product.minOrderQty,
      gstPercent: product.gstPercent.toFixed(2),
      price: pricing.listPrice.toFixed(2),
      currency: product.currency,
      discountType: pricing.discountType,
      discountValue: pricing.discountValue.toFixed(2),
      dealerDiscountType: pricing.dealerDiscountType,
      dealerDiscountValue: pricing.dealerDiscountValue.toFixed(2),
      finalPrice: pricing.finalPrice,
      imageDataUrl: toPictureDataUrl(product.image, product.imageMime),
    }
  })
})

const productIdParams = z.object({ id: z.string().min(1) })
const dealerIdParams = z.object({ id: z.string().min(1) })
const dealerProductParams = z.object({ id: z.string().min(1), productId: z.string().min(1) })
const dealerSelect = { id: true, code: true, name: true, active: true } as const

async function setDealerActive(
  request: FastifyRequest,
  reply: FastifyReply,
  active: boolean,
) {
  const params = dealerIdParams.safeParse(request.params)
  if (!params.success) return reply.code(400).send({ error: 'Invalid dealer identifier' })
  const tenant = tenantId(request)
  const existing = await prisma.dealer.findUnique({
    where: { tenantId_id: { tenantId: tenant, id: params.data.id } },
    select: dealerSelect,
  })
  if (!existing) return reply.code(404).send({ error: 'Dealer not found' })
  if (existing.active === active) return existing

  return prisma.$transaction(async (tx) => {
    const updated = await tx.dealer.update({
      where: { tenantId_id: { tenantId: tenant, id: existing.id } },
      data: { active },
      select: dealerSelect,
    })
    await tx.auditEvent.create({
      data: {
        tenantId: tenant,
        actorSub: actorSub(request),
        action: active ? 'dealer.enabled' : 'dealer.disabled',
        entityType: 'dealer',
        entityId: updated.id,
      },
    })
    return updated
  })
}

async function loadTenantProduct(tenant: string, id: string) {
  return prisma.product.findUnique({
    where: { tenantId_id: { tenantId: tenant, id } },
  })
}

async function readProductImage(request: FastifyRequest, reply: FastifyReply) {
  const file = await request.file()
  if (!file) {
    await reply.code(400).send({ error: 'Choose a product image to upload' })
    return null
  }

  let bytes: Buffer
  try {
    bytes = await file.toBuffer()
  } catch (error) {
    const tooLarge = typeof error === 'object' && error !== null && 'code' in error && error.code === 'FST_REQ_FILE_TOO_LARGE'
    await reply.code(400).send({
      error: tooLarge ? 'Product images must be 1 MB or smaller' : 'The product image could not be read',
    })
    return null
  }

  if (bytes.length === 0) {
    await reply.code(400).send({ error: 'Choose a product image to upload' })
    return null
  }
  if (bytes.length > PRODUCT_IMAGE_MAX_BYTES) {
    await reply.code(400).send({ error: 'Product images must be 1 MB or smaller' })
    return null
  }

  const mime = detectProfilePictureMime(bytes)
  if (!mime) {
    await reply.code(400).send({ error: 'Use a PNG, JPEG, or WebP image' })
    return null
  }
  return { bytes, mime }
}

app.get('/api/admin/products', { preHandler: manufacturerOnly }, async (request) => {
  const products = await prisma.product.findMany({
    where: { tenantId: tenantId(request) },
    select: productListSelect,
    orderBy: [{ active: 'desc' }, { name: 'asc' }],
  })
  return products.map((product) => toAdminProduct(product, true))
})

app.get('/api/admin/products/:id', { preHandler: manufacturerOnly }, async (request, reply) => {
  const params = productIdParams.safeParse(request.params)
  if (!params.success) return reply.code(400).send({ error: 'Invalid product identifier' })
  const product = await loadTenantProduct(tenantId(request), params.data.id)
  if (!product) return reply.code(404).send({ error: 'Product not found' })
  return toAdminProduct(product, true)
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
          ...productWriteData(parsed.data),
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
    return reply.code(201).send(toAdminProduct(product, true))
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return reply.code(409).send({ error: 'A product with this SKU already exists' })
    }
    throw error
  }
})

app.post('/api/admin/products/import', { preHandler: manufacturerOnly, bodyLimit: 6_000_000 }, async (request, reply) => {
  const parsed = productImportRequest.safeParse(request.body)
  if (!parsed.success) return reply.code(400).send({ error: 'Choose a JSON or CSV file of up to 2 MB' })

  let rows: ImportRow[]
  try {
    rows = parseProductImport(parsed.data.format, parsed.data.content)
  } catch (error) {
    if (error instanceof ProductImportError) return reply.code(400).send({ error: error.message })
    throw error
  }

  const tenant = tenantId(request)
  const skus = [...new Set(rows.map(importSku).filter((sku) => sku && sku.length <= 80 && !sku.includes('\u0000')))]
  const loadExisting = (client: Prisma.TransactionClient) => client.product.findMany({
    where: { tenantId: tenant, sku: { in: skus } },
    select: productImportSelect,
  })

  if (parsed.data.dryRun) return importSummary(planProductImport(rows, await loadExisting(prisma)), false)

  try {
    return await prisma.$transaction(async (tx) => {
      const plan = planProductImport(rows, await loadExisting(tx))
      if (plan.errors.length > 0) return importSummary(plan, false)

      const actor = actorSub(request)
      const audits: Prisma.AuditEventCreateManyInput[] = []
      const audit = (action: string, entityId: string) => {
        audits.push({ tenantId: tenant, actorSub: actor, action, entityType: 'product', entityId })
      }

      // Keep the file's row order when the list is sorted by most recent change.
      const importedAt = Date.now()
      for (const [index, change] of plan.changes.entries()) {
        const data = { ...productWriteData(change.input), active: change.active, updatedAt: new Date(importedAt + plan.changes.length - index) }
        if (change.kind === 'create') {
          const created = await tx.product.create({ data: { tenantId: tenant, ...data }, select: { id: true } })
          audit('product.created', created.id)
        } else {
          await tx.product.update({
            where: { tenantId_id: { tenantId: tenant, id: change.id } },
            data,
            select: { id: true },
          })
          audit('product.updated', change.id)
          if (change.active !== change.previousActive) {
            audit(change.active ? 'product.unarchived' : 'product.archived', change.id)
          }
        }
      }
      if (audits.length > 0) await tx.auditEvent.createMany({ data: audits })
      return importSummary(plan, true)
    }, { timeout: 30_000 })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === 'P2002' || error.code === 'P2025')) {
      return reply.code(409).send({ error: 'Products changed during the import. Try again.' })
    }
    throw error
  }
})

app.put('/api/admin/products/:id', { preHandler: manufacturerOnly }, async (request, reply) => {
  const params = productIdParams.safeParse(request.params)
  if (!params.success) return reply.code(400).send({ error: 'Invalid product identifier' })
  const parsed = productInput.safeParse(request.body)
  if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid product data' })

  const tenant = tenantId(request)
  const existing = await loadTenantProduct(tenant, params.data.id)
  if (!existing) return reply.code(404).send({ error: 'Product not found' })

  try {
    const product = await prisma.$transaction(async (tx) => {
      const updated = await tx.product.update({
        where: { tenantId_id: { tenantId: tenant, id: existing.id } },
        data: productWriteData(parsed.data),
      })
      await tx.auditEvent.create({
        data: {
          tenantId: tenant,
          actorSub: actorSub(request),
          action: 'product.updated',
          entityType: 'product',
          entityId: updated.id,
        },
      })
      return updated
    })
    return toAdminProduct(product, true)
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return reply.code(409).send({ error: 'A product with this SKU already exists' })
    }
    throw error
  }
})

app.post('/api/admin/products/:id/image', { preHandler: manufacturerOnly }, async (request, reply) => {
  const params = productIdParams.safeParse(request.params)
  if (!params.success) return reply.code(400).send({ error: 'Invalid product identifier' })
  const tenant = tenantId(request)
  const existing = await loadTenantProduct(tenant, params.data.id)
  if (!existing) return reply.code(404).send({ error: 'Product not found' })

  const image = await readProductImage(request, reply)
  if (!image) return

  const product = await prisma.product.update({
    where: { tenantId_id: { tenantId: tenant, id: existing.id } },
    data: {
      image: Uint8Array.from(image.bytes),
      imageMime: image.mime,
    },
  })
  await prisma.auditEvent.create({
    data: {
      tenantId: tenant,
      actorSub: actorSub(request),
      action: 'product.image.updated',
      entityType: 'product',
      entityId: product.id,
    },
  })
  return toAdminProduct(product, true)
})

app.delete('/api/admin/products/:id/image', { preHandler: manufacturerOnly }, async (request, reply) => {
  const params = productIdParams.safeParse(request.params)
  if (!params.success) return reply.code(400).send({ error: 'Invalid product identifier' })
  const tenant = tenantId(request)
  const existing = await loadTenantProduct(tenant, params.data.id)
  if (!existing) return reply.code(404).send({ error: 'Product not found' })
  if (!existing.image) return reply.code(404).send({ error: 'No product image is saved' })

  const product = await prisma.product.update({
    where: { tenantId_id: { tenantId: tenant, id: existing.id } },
    data: { image: null, imageMime: null },
  })
  await prisma.auditEvent.create({
    data: {
      tenantId: tenant,
      actorSub: actorSub(request),
      action: 'product.image.removed',
      entityType: 'product',
      entityId: product.id,
    },
  })
  return toAdminProduct(product, true)
})

app.post('/api/admin/products/:id/archive', { preHandler: manufacturerOnly }, async (request, reply) => {
  const params = productIdParams.safeParse(request.params)
  if (!params.success) return reply.code(400).send({ error: 'Invalid product identifier' })
  const tenant = tenantId(request)
  const existing = await loadTenantProduct(tenant, params.data.id)
  if (!existing) return reply.code(404).send({ error: 'Product not found' })

  const product = existing.active
    ? await prisma.$transaction(async (tx) => {
      const archived = await tx.product.update({
        where: { tenantId_id: { tenantId: tenant, id: existing.id } },
        data: { active: false },
      })
      await tx.auditEvent.create({
        data: {
          tenantId: tenant,
          actorSub: actorSub(request),
          action: 'product.archived',
          entityType: 'product',
          entityId: archived.id,
        },
      })
      return archived
    })
    : existing
  return toAdminProduct(product, true)
})

app.post('/api/admin/products/:id/unarchive', { preHandler: manufacturerOnly }, async (request, reply) => {
  const params = productIdParams.safeParse(request.params)
  if (!params.success) return reply.code(400).send({ error: 'Invalid product identifier' })
  const tenant = tenantId(request)
  const existing = await loadTenantProduct(tenant, params.data.id)
  if (!existing) return reply.code(404).send({ error: 'Product not found' })

  const product = existing.active
    ? existing
    : await prisma.$transaction(async (tx) => {
      const restored = await tx.product.update({
        where: { tenantId_id: { tenantId: tenant, id: existing.id } },
        data: { active: true },
      })
      await tx.auditEvent.create({
        data: {
          tenantId: tenant,
          actorSub: actorSub(request),
          action: 'product.unarchived',
          entityType: 'product',
          entityId: restored.id,
        },
      })
      return restored
    })
  return toAdminProduct(product, true)
})

app.get('/api/admin/dealers', { preHandler: manufacturerOnly }, async (request) => {
  return prisma.dealer.findMany({
    where: { tenantId: tenantId(request) },
    orderBy: { name: 'asc' },
    select: dealerSelect,
  })
})

app.get('/api/admin/dealers/:id', { preHandler: manufacturerOnly }, async (request, reply) => {
  const params = dealerIdParams.safeParse(request.params)
  if (!params.success) return reply.code(400).send({ error: 'Invalid dealer identifier' })
  const dealer = await prisma.dealer.findUnique({
    where: { tenantId_id: { tenantId: tenantId(request), id: params.data.id } },
    select: {
      ...dealerSelect,
      discountType: true,
      discountValue: true,
      profile: true,
      createdAt: true,
      assignments: {
        orderBy: { product: { name: 'asc' } },
        select: {
          assignedAt: true,
          product: {
            select: {
              id: true,
              sku: true,
              name: true,
              category: true,
              price: true,
              currency: true,
              discountType: true,
              discountValue: true,
              image: true,
              imageMime: true,
              active: true,
            },
          },
        },
      },
    },
  })
  if (!dealer) return reply.code(404).send({ error: 'Dealer not found' })
  const dealerPrices = await prisma.dealerProductPrice.findMany({
    where: { tenantId: tenantId(request), dealerId: dealer.id },
    select: { productId: true, price: true },
  })
  const dealerPriceByProduct = new Map(dealerPrices.map((row) => [row.productId, row.price]))
  return {
    id: dealer.id,
    code: dealer.code,
    name: dealer.name,
    active: dealer.active,
    discountType: dealer.discountType,
    discountValue: dealer.discountValue.toFixed(2),
    profile: dealer.profile,
    createdAt: dealer.createdAt.toISOString(),
    assignedProducts: dealer.assignments.map(({ assignedAt, product }) => {
      const dealerPrice = dealerPriceByProduct.get(product.id) ?? null
      const pricing = resolveDealerPricing({
        catalogPrice: product.price,
        productDiscountType: product.discountType,
        productDiscountValue: product.discountValue,
        dealerPrice,
        dealerDiscountType: dealer.discountType,
        dealerDiscountValue: dealer.discountValue,
      })
      return {
        assignedAt: assignedAt.toISOString(),
        id: product.id,
        sku: product.sku,
        name: product.name,
        category: product.category,
        catalogPrice: product.price.toFixed(2),
        dealerPrice: dealerPrice?.toFixed(2) ?? null,
        price: pricing.listPrice.toFixed(2),
        currency: product.currency,
        discountType: pricing.discountType,
        discountValue: pricing.discountValue.toFixed(2),
        dealerDiscountType: pricing.dealerDiscountType,
        dealerDiscountValue: pricing.dealerDiscountValue.toFixed(2),
        finalPrice: pricing.finalPrice,
        imageDataUrl: toPictureDataUrl(product.image, product.imageMime),
        active: product.active,
      }
    }),
  }
})

app.put('/api/admin/dealers/:id/discount', { preHandler: manufacturerOnly }, async (request, reply) => {
  const params = dealerIdParams.safeParse(request.params)
  if (!params.success) return reply.code(400).send({ error: 'Invalid dealer identifier' })
  const parsed = discountInput.safeParse(request.body)
  if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid dealer discount' })
  const tenant = tenantId(request)
  const existing = await prisma.dealer.findUnique({
    where: { tenantId_id: { tenantId: tenant, id: params.data.id } },
    select: { id: true },
  })
  if (!existing) return reply.code(404).send({ error: 'Dealer not found' })

  const updated = await prisma.$transaction(async (tx) => {
    const dealer = await tx.dealer.update({
      where: { tenantId_id: { tenantId: tenant, id: existing.id } },
      data: discountWriteData(parsed.data),
      select: { id: true, discountType: true, discountValue: true },
    })
    await tx.auditEvent.create({
      data: {
        tenantId: tenant,
        actorSub: actorSub(request),
        action: 'dealer.discount_updated',
        entityType: 'dealer',
        entityId: dealer.id,
      },
    })
    return dealer
  })

  return {
    id: updated.id,
    discountType: updated.discountType,
    discountValue: updated.discountValue.toFixed(2),
  }
})

app.put('/api/admin/dealers/:id/products/:productId/price', { preHandler: manufacturerOnly }, async (request, reply) => {
  const params = dealerProductParams.safeParse(request.params)
  if (!params.success) return reply.code(400).send({ error: 'Invalid dealer or product identifier' })
  const parsed = dealerPriceInput.safeParse(request.body)
  if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid dealer price' })
  const tenant = tenantId(request)
  const assignment = await prisma.productAssignment.findUnique({
    where: {
      tenantId_dealerId_productId: {
        tenantId: tenant,
        dealerId: params.data.id,
        productId: params.data.productId,
      },
    },
    select: { productId: true },
  })
  if (!assignment) return reply.code(404).send({ error: 'Assigned product was not found for this dealer' })

  const saved = await prisma.$transaction(async (tx) => {
    const row = await tx.dealerProductPrice.upsert({
      where: {
        tenantId_dealerId_productId: {
          tenantId: tenant,
          dealerId: params.data.id,
          productId: params.data.productId,
        },
      },
      create: {
        tenantId: tenant,
        dealerId: params.data.id,
        productId: params.data.productId,
        price: new Prisma.Decimal(parsed.data.price),
      },
      update: { price: new Prisma.Decimal(parsed.data.price) },
    })
    await tx.auditEvent.create({
      data: {
        tenantId: tenant,
        actorSub: actorSub(request),
        action: 'dealer.price_updated',
        entityType: 'dealer_product_price',
        entityId: `${params.data.id}:${params.data.productId}`,
      },
    })
    return row
  })

  return { productId: saved.productId, price: saved.price.toFixed(2) }
})

app.delete('/api/admin/dealers/:id/products/:productId/price', { preHandler: manufacturerOnly }, async (request, reply) => {
  const params = dealerProductParams.safeParse(request.params)
  if (!params.success) return reply.code(400).send({ error: 'Invalid dealer or product identifier' })
  const tenant = tenantId(request)
  const dealer = await prisma.dealer.findUnique({
    where: { tenantId_id: { tenantId: tenant, id: params.data.id } },
    select: { id: true },
  })
  if (!dealer) return reply.code(404).send({ error: 'Dealer not found' })

  const removed = await prisma.$transaction(async (tx) => {
    const result = await tx.dealerProductPrice.deleteMany({
      where: { tenantId: tenant, dealerId: params.data.id, productId: params.data.productId },
    })
    if (result.count > 0) {
      await tx.auditEvent.create({
        data: {
          tenantId: tenant,
          actorSub: actorSub(request),
          action: 'dealer.price_cleared',
          entityType: 'dealer_product_price',
          entityId: `${params.data.id}:${params.data.productId}`,
        },
      })
    }
    return result
  })
  if (removed.count === 0) return reply.code(404).send({ error: 'Dealer price was not found for this product' })
  return reply.code(204).send()
})

app.post('/api/admin/dealers/:id/disable', { preHandler: manufacturerOnly }, async (request, reply) => {
  return setDealerActive(request, reply, false)
})

app.post('/api/admin/dealers/:id/enable', { preHandler: manufacturerOnly }, async (request, reply) => {
  return setDealerActive(request, reply, true)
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
        select: dealerSelect,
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

app.put('/api/admin/assignments', { preHandler: manufacturerOnly }, async (request, reply) => {
  const parsed = assignmentSetInput.safeParse(request.body)
  if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid assignment' })
  const tenant = tenantId(request)
  const productIds = [...new Set(parsed.data.productIds)]

  const dealer = await prisma.dealer.findFirst({
    where: { id: parsed.data.dealerId, tenantId: tenant, active: true },
  })
  if (!dealer) return reply.code(404).send({ error: 'Active dealer was not found in your tenant' })

  const [products, currentAssignments] = await Promise.all([
    productIds.length === 0
      ? Promise.resolve([])
      : prisma.product.findMany({
          where: { tenantId: tenant, id: { in: productIds } },
          select: { id: true, active: true },
        }),
    prisma.productAssignment.findMany({
      where: { tenantId: tenant, dealerId: dealer.id },
      select: { productId: true },
    }),
  ])

  if (products.length !== productIds.length) {
    return reply.code(404).send({ error: 'One or more products were not found in your tenant' })
  }

  const currentlyAssigned = new Set(currentAssignments.map((assignment) => assignment.productId))
  const inactiveNew = products.find((product) => !product.active && !currentlyAssigned.has(product.id))
  if (inactiveNew) {
    return reply.code(400).send({ error: 'Archived products can only stay assigned if they were already assigned' })
  }

  const nextAssigned = new Set(productIds)
  const toAssign = productIds.filter((productId) => !currentlyAssigned.has(productId))
  const toUnassign = [...currentlyAssigned].filter((productId) => !nextAssigned.has(productId))

  await prisma.$transaction(async (tx) => {
    if (toUnassign.length > 0) {
      await tx.productAssignment.deleteMany({
        where: { tenantId: tenant, dealerId: dealer.id, productId: { in: toUnassign } },
      })
      await tx.auditEvent.createMany({
        data: toUnassign.map((productId) => ({
          tenantId: tenant,
          actorSub: actorSub(request),
          action: 'product.unassigned',
          entityType: 'product_assignment',
          entityId: `${dealer.id}:${productId}`,
        })),
      })
    }
    if (toAssign.length > 0) {
      await tx.productAssignment.createMany({
        data: toAssign.map((productId) => ({ tenantId: tenant, dealerId: dealer.id, productId })),
        skipDuplicates: true,
      })
      await tx.auditEvent.createMany({
        data: toAssign.map((productId) => ({
          tenantId: tenant,
          actorSub: actorSub(request),
          action: 'product.assigned',
          entityType: 'product_assignment',
          entityId: `${dealer.id}:${productId}`,
        })),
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

registerOrderRoutes(app, prisma, manufacturerOnly)
registerOnboardingRoutes(app, prisma, manufacturerOnly)

app.setErrorHandler((error, request, reply) => {
  if (error instanceof KeycloakAdminError) {
    return reply.code(error.status).send({ error: error.message })
  }
  request.log.error(error)
  return reply.code(500).send({ error: 'An unexpected server error occurred' })
})

app.addHook('onClose', async () => prisma.$disconnect())

try {
  await backfillTenantSlugs(prisma)
  await app.listen({ port, host: '0.0.0.0' })
} catch (error) {
  app.log.error(error)
  await prisma.$disconnect()
  process.exitCode = 1
}
