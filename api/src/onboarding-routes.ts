import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { Prisma, type DealerApplication, type PrismaClient } from '@prisma/client'
import { z } from 'zod'
import {
  createDealerLogin,
  createManufacturerLogin,
  deleteKeycloakUser,
  findKeycloakUserByEmail,
  setKeycloakPassword,
} from './keycloak-admin.js'
import { emptyDealerDetails, pickDealerDetails, type DealerDetailsInput } from './dealer-details.js'
import { sendMail } from './mail.js'
import {
  ACTIVATE_TOKEN_TTL_MS,
  activateAccountInput,
  activateUrl,
  allowPublicAttempt,
  applicationInput,
  applicationReviewQuery,
  approveApplicationInput,
  contactFromApplication,
  createToken,
  exposeDevLinks,
  hashToken,
  joinUrl,
  manufacturerIdFromName,
  manufacturerRegisterInput,
  onboardingSettingsInput,
  openPassword,
  rejectApplicationInput,
  sealPassword,
  slugFromTenantId,
  splitContactName,
  suggestedDealerCode,
  tenantSlugInput,
  tokensMatch,
  verifyEmailInput,
} from './onboarding.js'

const applicationIdParams = z.object({ id: z.string().min(1) })
const REQUEST_SENT_MESSAGE = 'Your request was sent to the manufacturer for review. You can sign in after it is approved.'

function requestPath(url: string) {
  return url.split('?')[0] ?? url
}

export function isPublicOnboardingPath(url: string) {
  const path = requestPath(url)
  return path === '/health' || path.startsWith('/api/onboard')
}

function clientKey(request: FastifyRequest) {
  return request.ip || 'unknown'
}

function webOrigin() {
  return process.env.WEB_ORIGIN ?? 'http://localhost:5173'
}

function asContact(value: Prisma.JsonValue): DealerDetailsInput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...emptyDealerDetails }
  return pickDealerDetails({ ...emptyDealerDetails, ...(value as Partial<DealerDetailsInput>) })
}

function toApplication(application: DealerApplication) {
  return {
    id: application.id,
    status: application.status,
    dealerName: application.dealerName,
    requestedCode: application.requestedCode,
    email: application.email,
    contact: asContact(application.contact),
    note: application.note,
    dealerId: application.dealerId,
    rejectReason: application.rejectReason,
    createdAt: application.createdAt.toISOString(),
    updatedAt: application.updatedAt.toISOString(),
  }
}

async function ensureTenantSlug(prisma: PrismaClient, tenantId: string) {
  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { id: true, name: true, slug: true, onboardingEnabled: true },
  })
  if (!tenant) return null
  if (tenant.slug) return tenant
  const slug = slugFromTenantId(tenant.id)
  try {
    return await prisma.tenant.update({
      where: { id: tenant.id },
      data: { slug },
      select: { id: true, name: true, slug: true, onboardingEnabled: true },
    })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return prisma.tenant.update({
        where: { id: tenant.id },
        data: { slug: `${slug}-${tenant.id.slice(-6)}` },
        select: { id: true, name: true, slug: true, onboardingEnabled: true },
      })
    }
    throw error
  }
}

export async function backfillTenantSlugs(prisma: PrismaClient) {
  const tenants = await prisma.tenant.findMany({
    where: { slug: null },
    select: { id: true },
  })
  for (const tenant of tenants) {
    await ensureTenantSlug(prisma, tenant.id)
  }
  await prisma.dealerApplication.updateMany({
    where: { status: 'PENDING_EMAIL' },
    data: { status: 'PENDING_REVIEW' },
  })
}

export function registerOnboardingRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  manufacturerOnly: ((request: FastifyRequest, reply: FastifyReply) => Promise<void>)[],
) {
  async function loadOpenTenants() {
    const tenants = await prisma.tenant.findMany({
      where: { onboardingEnabled: true },
      select: { id: true, name: true, slug: true },
      orderBy: { name: 'asc' },
    })
    return tenants.map((tenant) => ({
      id: tenant.id,
      name: tenant.name,
      manufacturerId: tenant.slug || tenant.id,
    }))
  }

  async function manufacturerIdTaken(manufacturerId: string) {
    const existing = await prisma.tenant.findFirst({
      where: { OR: [{ id: manufacturerId }, { slug: manufacturerId }] },
      select: { id: true },
    })
    return Boolean(existing)
  }

  async function allocateManufacturerId(requestedId: string, companyName: string) {
    const preferred = requestedId || manufacturerIdFromName(companyName)
    if (!(await manufacturerIdTaken(preferred))) return preferred
    if (requestedId) return null
    for (let suffix = 2; suffix <= 50; suffix += 1) {
      const candidate = `${preferred.slice(0, 76)}-${suffix}`
      if (!(await manufacturerIdTaken(candidate))) return candidate
    }
    return null
  }

  async function loadOpenTenant(slug: string, reply: FastifyReply) {
    const parsed = tenantSlugInput.safeParse(slug)
    if (!parsed.success) {
      await reply.code(404).send({ error: 'This manufacturer link is not valid' })
      return null
    }
    const tenant = await prisma.tenant.findUnique({
      where: { slug: parsed.data },
      select: { id: true, name: true, slug: true, onboardingEnabled: true },
    })
    if (!tenant?.slug) {
      await reply.code(404).send({ error: 'This manufacturer link is not valid' })
      return null
    }
    if (!tenant.onboardingEnabled) {
      await reply.code(403).send({ error: 'This manufacturer is not accepting dealer applications' })
      return null
    }
    return tenant
  }

  async function resolveApplicationTenant(tenantId: string | undefined, reply: FastifyReply) {
    const tenants = await loadOpenTenants()
    if (tenants.length === 0) {
      await reply.code(403).send({ error: 'Dealer applications are closed right now' })
      return null
    }
    if (!tenantId) {
      await reply.code(400).send({ error: 'Choose the manufacturer ID you want to register under' })
      return null
    }
    const selected = tenants.find((tenant) => tenant.id === tenantId || tenant.manufacturerId === tenantId)
    if (!selected) {
      await reply.code(403).send({ error: 'This manufacturer is not accepting dealer applications' })
      return null
    }
    return selected
  }

  async function submitApplication(request: FastifyRequest, reply: FastifyReply, tenant: { id: string; name: string }) {
    const parsed = applicationInput.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid application data' })

    const existingLogin = await findKeycloakUserByEmail(parsed.data.email)
    if (existingLogin) {
      return reply.code(409).send({ error: 'That email address already has a catalog login. Sign in instead.' })
    }

    const pending = await prisma.dealerApplication.findFirst({
      where: {
        tenantId: tenant.id,
        email: parsed.data.email,
        status: { in: ['PENDING_EMAIL', 'PENDING_REVIEW'] },
      },
      orderBy: { createdAt: 'desc' },
    })

    const contact = contactFromApplication(parsed.data)
    const data = {
      dealerName: parsed.data.dealerName,
      requestedCode: parsed.data.requestedCode,
      email: parsed.data.email,
      contact,
      note: parsed.data.note,
      status: 'PENDING_REVIEW' as const,
      pendingPassword: sealPassword(parsed.data.password),
      emailTokenHash: null,
      emailTokenExpiresAt: null,
    }
    const application = pending
      ? await prisma.dealerApplication.update({ where: { id: pending.id }, data })
      : await prisma.dealerApplication.create({ data: { tenantId: tenant.id, ...data } })

    await prisma.auditEvent.create({
      data: {
        tenantId: tenant.id,
        actorSub: application.email,
        action: pending ? 'dealer.application.resent' : 'dealer.application.submitted',
        entityType: 'dealer_application',
        entityId: application.id,
      },
    })

    return { message: REQUEST_SENT_MESSAGE }
  }

  app.get('/api/onboard', async (_request, reply) => {
    const manufacturers = await loadOpenTenants()
    if (manufacturers.length === 0) {
      return reply.code(403).send({ error: 'Dealer applications are closed right now' })
    }
    return { manufacturers }
  })

  app.post('/api/onboard/manufacturers', async (request, reply) => {
    if (!allowPublicAttempt(`manufacturer:${clientKey(request)}`)) {
      return reply.code(429).send({ error: 'Too many manufacturer registrations. Try again later.' })
    }
    const parsed = manufacturerRegisterInput.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid manufacturer registration' })

    const existingLogin = await findKeycloakUserByEmail(parsed.data.email)
    if (existingLogin) {
      return reply.code(409).send({ error: 'That email address already has a catalog login. Sign in instead.' })
    }

    const manufacturerId = await allocateManufacturerId(parsed.data.manufacturerId, parsed.data.companyName)
    if (!manufacturerId) {
      return reply.code(409).send({ error: 'That manufacturer ID is already in use. Choose another ID.' })
    }

    const names = splitContactName(parsed.data.contactName, 'Manufacturer', 'Admin')
    let keycloakSub = ''
    try {
      const login = await createManufacturerLogin({
        username: parsed.data.email,
        email: parsed.data.email,
        firstName: names.firstName,
        lastName: names.lastName,
        tenantId: manufacturerId,
      })
      keycloakSub = login.id
      await setKeycloakPassword(keycloakSub, parsed.data.password)
      await prisma.$transaction(async (tx) => {
        await tx.tenant.create({
          data: {
            id: manufacturerId,
            name: parsed.data.companyName,
            manufacturerSub: keycloakSub,
            slug: manufacturerId,
            onboardingEnabled: true,
          },
        })
        await tx.auditEvent.create({
          data: {
            tenantId: manufacturerId,
            actorSub: keycloakSub,
            action: 'manufacturer.registered',
            entityType: 'tenant',
            entityId: manufacturerId,
          },
        })
      })
    } catch (error) {
      if (keycloakSub) await deleteKeycloakUser(keycloakSub)
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return reply.code(409).send({ error: 'That manufacturer ID is already in use. Choose another ID.' })
      }
      throw error
    }

    return {
      message: 'Your manufacturer account is ready. Sign in with your email and password.',
      manufacturerId,
      username: parsed.data.email,
    }
  })

  app.post('/api/onboard/applications', async (request, reply) => {
    if (!allowPublicAttempt(`apply:${clientKey(request)}`)) {
      return reply.code(429).send({ error: 'Too many applications. Try again later.' })
    }
    const tenantId = typeof request.body === 'object' && request.body && 'tenantId' in request.body
      ? String((request.body as { tenantId?: unknown }).tenantId ?? '')
      : ''
    const tenant = await resolveApplicationTenant(tenantId || undefined, reply)
    if (!tenant) return
    return submitApplication(request, reply, tenant)
  })

  app.get('/api/onboard/:slug', async (request, reply) => {
    const params = z.object({ slug: z.string().min(1) }).safeParse(request.params)
    if (!params.success) return reply.code(404).send({ error: 'This manufacturer link is not valid' })
    const tenant = await loadOpenTenant(params.data.slug, reply)
    if (!tenant) return
    return { name: tenant.name, slug: tenant.slug }
  })

  app.post('/api/onboard/:slug/applications', async (request, reply) => {
    if (!allowPublicAttempt(`apply:${clientKey(request)}`)) {
      return reply.code(429).send({ error: 'Too many applications. Try again later.' })
    }
    const params = z.object({ slug: z.string().min(1) }).safeParse(request.params)
    if (!params.success) return reply.code(404).send({ error: 'This manufacturer link is not valid' })
    const tenant = await loadOpenTenant(params.data.slug, reply)
    if (!tenant) return
    return submitApplication(request, reply, tenant)
  })

  app.post('/api/onboard/verify-email', async (request, reply) => {
    if (!allowPublicAttempt(`verify:${clientKey(request)}`)) {
      return reply.code(429).send({ error: 'Too many verification attempts. Try again later.' })
    }
    const parsed = verifyEmailInput.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: 'This verification link is not valid' })

    const application = await prisma.dealerApplication.findFirst({
      where: { emailTokenHash: hashToken(parsed.data.token) },
    })
    if (!application || !tokensMatch(parsed.data.token, application.emailTokenHash)) {
      return reply.code(400).send({ error: 'This verification link is not valid' })
    }
    if (application.status === 'PENDING_REVIEW' || application.status === 'APPROVED') {
      return { message: 'Your email is already verified. The manufacturer will review the application.' }
    }
    if (application.status !== 'PENDING_EMAIL' || !application.emailTokenExpiresAt || application.emailTokenExpiresAt.getTime() < Date.now()) {
      return reply.code(400).send({ error: 'This verification link has expired. Submit the application again.' })
    }

    await prisma.$transaction(async (tx) => {
      await tx.dealerApplication.update({
        where: { id: application.id },
        data: { status: 'PENDING_REVIEW' },
      })
      await tx.auditEvent.create({
        data: {
          tenantId: application.tenantId,
          actorSub: application.email,
          action: 'dealer.application.verified',
          entityType: 'dealer_application',
          entityId: application.id,
        },
      })
    })

    return { message: 'Your email is verified. The manufacturer will review the application.' }
  })

  app.post('/api/onboard/activate', async (request, reply) => {
    if (!allowPublicAttempt(`activate:${clientKey(request)}`)) {
      return reply.code(429).send({ error: 'Too many password attempts. Try again later.' })
    }
    const parsed = activateAccountInput.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid activation data' })

    const application = await prisma.dealerApplication.findFirst({
      where: { activateTokenHash: hashToken(parsed.data.token) },
    })
    if (!application || !tokensMatch(parsed.data.token, application.activateTokenHash) || application.status !== 'APPROVED' || !application.keycloakSub) {
      return reply.code(400).send({ error: 'This activation link is not valid' })
    }
    if (!application.activateTokenExpiresAt || application.activateTokenExpiresAt.getTime() < Date.now()) {
      return reply.code(400).send({ error: 'This activation link has expired. Ask the manufacturer to send a new one.' })
    }

    await setKeycloakPassword(application.keycloakSub, parsed.data.password)
    await prisma.dealerApplication.update({
      where: { id: application.id },
      data: { activateTokenHash: null, activateTokenExpiresAt: null },
    })
    return { message: 'Your password is saved. You can sign in to the dealer catalog.', username: application.email }
  })

  app.get('/api/admin/onboarding', { preHandler: manufacturerOnly }, async (request) => {
    const tenant = await ensureTenantSlug(prisma, request.principal!.tenantId)
    if (!tenant?.slug) throw new Error('Tenant slug could not be created')
    return {
      slug: tenant.slug,
      onboardingEnabled: tenant.onboardingEnabled,
      joinUrl: joinUrl(webOrigin(), tenant.slug),
    }
  })

  app.put('/api/admin/onboarding', { preHandler: manufacturerOnly }, async (request, reply) => {
    const parsed = onboardingSettingsInput.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: 'Choose whether dealer applications are open' })
    const tenant = await ensureTenantSlug(prisma, request.principal!.tenantId)
    if (!tenant?.slug) throw new Error('Tenant slug could not be created')
    const updated = await prisma.tenant.update({
      where: { id: tenant.id },
      data: { onboardingEnabled: parsed.data.onboardingEnabled },
      select: { slug: true, onboardingEnabled: true },
    })
    await prisma.auditEvent.create({
      data: {
        tenantId: tenant.id,
        actorSub: request.principal!.sub,
        action: parsed.data.onboardingEnabled ? 'dealer.onboarding.enabled' : 'dealer.onboarding.disabled',
        entityType: 'tenant',
        entityId: tenant.id,
      },
    })
    return {
      slug: updated.slug,
      onboardingEnabled: updated.onboardingEnabled,
      joinUrl: joinUrl(webOrigin(), updated.slug ?? tenant.slug),
    }
  })

  app.get('/api/admin/dealer-applications', { preHandler: manufacturerOnly }, async (request, reply) => {
    const query = applicationReviewQuery.safeParse(request.query)
    if (!query.success) return reply.code(400).send({ error: 'Invalid application filter' })
    const applications = await prisma.dealerApplication.findMany({
      where: {
        tenantId: request.principal!.tenantId,
        ...(query.data.status ? { status: query.data.status } : {}),
      },
      orderBy: { createdAt: 'desc' },
    })
    return applications.map(toApplication)
  })

  app.get('/api/admin/dealer-applications/:id', { preHandler: manufacturerOnly }, async (request, reply) => {
    const params = applicationIdParams.safeParse(request.params)
    if (!params.success) return reply.code(400).send({ error: 'Invalid application identifier' })
    const application = await prisma.dealerApplication.findFirst({
      where: { id: params.data.id, tenantId: request.principal!.tenantId },
    })
    if (!application) return reply.code(404).send({ error: 'Application not found' })
    return {
      ...toApplication(application),
      suggestedCode: suggestedDealerCode(application.dealerName, application.requestedCode),
    }
  })

  app.post('/api/admin/dealer-applications/:id/approve', { preHandler: manufacturerOnly }, async (request, reply) => {
    const params = applicationIdParams.safeParse(request.params)
    if (!params.success) return reply.code(400).send({ error: 'Invalid application identifier' })
    const parsed = approveApplicationInput.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid dealer code' })

    const tenantId = request.principal!.tenantId
    const application = await prisma.dealerApplication.findFirst({
      where: { id: params.data.id, tenantId },
    })
    if (!application) return reply.code(404).send({ error: 'Application not found' })
    if (application.status !== 'PENDING_REVIEW' && application.status !== 'PENDING_EMAIL') {
      return reply.code(409).send({ error: 'Only applications waiting for review can be approved' })
    }

    const existingLogin = await findKeycloakUserByEmail(application.email)
    if (existingLogin) return reply.code(409).send({ error: 'That email address already has a catalog login' })

    const contact = asContact(application.contact)
    const names = splitContactName(contact.contactPerson)
    let dealerId = ''
    let keycloakSub = ''

    try {
      const dealer = await prisma.dealer.create({
        data: {
          tenantId,
          code: parsed.data.code,
          name: application.dealerName,
          profile: contact,
        },
        select: { id: true },
      })
      dealerId = dealer.id

      const login = await createDealerLogin({
        username: application.email,
        email: application.email,
        firstName: names.firstName,
        lastName: names.lastName,
        tenantId,
        dealerId,
      })
      keycloakSub = login.id

      const password = application.pendingPassword ? openPassword(application.pendingPassword) : ''
      const token = password ? '' : createToken()
      const activateLink = token ? activateUrl(webOrigin(), token) : ''
      if (password) await setKeycloakPassword(keycloakSub, password)
      const updated = await prisma.$transaction(async (tx) => {
        const next = await tx.dealerApplication.update({
          where: { id: application.id },
          data: {
            status: 'APPROVED',
            dealerId,
            keycloakSub,
            reviewedBySub: request.principal!.sub,
            pendingPassword: null,
            activateTokenHash: token ? hashToken(token) : null,
            activateTokenExpiresAt: token ? new Date(Date.now() + ACTIVATE_TOKEN_TTL_MS) : null,
          },
        })
        await tx.auditEvent.create({
          data: {
            tenantId,
            actorSub: request.principal!.sub,
            action: 'dealer.application.approved',
            entityType: 'dealer_application',
            entityId: application.id,
          },
        })
        await tx.auditEvent.create({
          data: {
            tenantId,
            actorSub: request.principal!.sub,
            action: 'dealer.created',
            entityType: 'dealer',
            entityId: dealerId,
          },
        })
        return next
      })

      if (activateLink) {
        await sendMail({
          to: application.email,
          subject: 'Your dealer catalog account is ready',
          text: `Your dealer application was approved. Set your password and sign in:\n\n${activateLink}\n\nUsername: ${application.email}\nThis link expires in 72 hours.`,
        }, request.log)
      }

      return {
        ...toApplication(updated),
        username: application.email,
        ...(exposeDevLinks() && activateLink ? { activateUrl: activateLink } : {}),
      }
    } catch (error) {
      if (keycloakSub) await deleteKeycloakUser(keycloakSub).catch(() => undefined)
      if (dealerId) {
        await prisma.dealer.deleteMany({ where: { tenantId, id: dealerId } }).catch(() => undefined)
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return reply.code(409).send({ error: 'A dealer with this code already exists' })
      }
      throw error
    }
  })

  app.post('/api/admin/dealer-applications/:id/reject', { preHandler: manufacturerOnly }, async (request, reply) => {
    const params = applicationIdParams.safeParse(request.params)
    if (!params.success) return reply.code(400).send({ error: 'Invalid application identifier' })
    const parsed = rejectApplicationInput.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Enter a reason for rejecting this application' })

    const application = await prisma.dealerApplication.findFirst({
      where: { id: params.data.id, tenantId: request.principal!.tenantId },
    })
    if (!application) return reply.code(404).send({ error: 'Application not found' })
    if (application.status !== 'PENDING_REVIEW' && application.status !== 'PENDING_EMAIL') {
      return reply.code(409).send({ error: 'This application can no longer be rejected' })
    }

    const updated = await prisma.$transaction(async (tx) => {
      const next = await tx.dealerApplication.update({
        where: { id: application.id },
        data: {
          status: 'REJECTED',
          reviewedBySub: request.principal!.sub,
          rejectReason: parsed.data.reason,
          emailTokenHash: null,
          emailTokenExpiresAt: null,
          pendingPassword: null,
        },
      })
      await tx.auditEvent.create({
        data: {
          tenantId: application.tenantId,
          actorSub: request.principal!.sub,
          action: 'dealer.application.rejected',
          entityType: 'dealer_application',
          entityId: application.id,
        },
      })
      return next
    })
    return toApplication(updated)
  })

  app.post('/api/admin/dealer-applications/:id/resend-activation', { preHandler: manufacturerOnly }, async (request, reply) => {
    const params = applicationIdParams.safeParse(request.params)
    if (!params.success) return reply.code(400).send({ error: 'Invalid application identifier' })
    const application = await prisma.dealerApplication.findFirst({
      where: { id: params.data.id, tenantId: request.principal!.tenantId },
    })
    if (!application) return reply.code(404).send({ error: 'Application not found' })
    if (application.status !== 'APPROVED' || !application.keycloakSub) {
      return reply.code(409).send({ error: 'Only approved dealers waiting to set a password can receive a new activation link' })
    }

    const token = createToken()
    const activateLink = activateUrl(webOrigin(), token)
    await prisma.dealerApplication.update({
      where: { id: application.id },
      data: {
        activateTokenHash: hashToken(token),
        activateTokenExpiresAt: new Date(Date.now() + ACTIVATE_TOKEN_TTL_MS),
      },
    })
    await sendMail({
      to: application.email,
      subject: 'Set your dealer catalog password',
      text: `Set your password and sign in:\n\n${activateLink}\n\nUsername: ${application.email}\nThis link expires in 72 hours.`,
    }, request.log)

    return {
      message: 'A new activation link was sent.',
      ...(exposeDevLinks() ? { activateUrl: activateLink } : {}),
    }
  })
}
