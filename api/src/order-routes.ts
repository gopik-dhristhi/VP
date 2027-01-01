import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { Prisma, type OrderStatus, type PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { dealerCatalogScope } from './access.js'
import { requireRole } from './auth.js'
import { emptyDealerDetails, formatShippingAddress, pickDealerDetails } from './dealer-details.js'
import {
  canTransition,
  orderCancelInput,
  orderDetailInclude,
  orderInput,
  orderStatusInput,
  orderSummarySelect,
  priceOrder,
  toOrderDetail,
  toOrderSummary,
} from './order.js'

const orderIdParams = z.object({ id: z.string().min(1) })
const adminOrderQuery = z.object({ dealerId: z.string().min(1).optional() })

class OrderError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

export function registerOrderRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  manufacturerOnly: ((request: FastifyRequest, reply: FastifyReply) => Promise<void>)[],
) {
  const dealerOnly = requireRole('dealer')

  async function activeDealer(request: FastifyRequest, reply: FastifyReply) {
    const principal = request.principal
    if (!principal?.dealerId) throw new Error('Dealer identity is missing')
    const dealer = await prisma.dealer.findUnique({
      where: { tenantId_id: { tenantId: principal.tenantId, id: principal.dealerId } },
      select: { active: true },
    })
    if (!dealer?.active) {
      await reply.code(403).send({ error: 'Dealer account is inactive or not configured' })
      return null
    }
    return { sub: principal.sub, role: 'dealer' as const, tenantId: principal.tenantId, dealerId: principal.dealerId }
  }

  function loadDetail(where: Prisma.OrderWhereInput, client: Prisma.TransactionClient = prisma) {
    return client.order.findFirst({ where, include: orderDetailInclude })
  }

  async function changeStatus(
    reply: FastifyReply,
    scope: { tenantId: string; id: string; dealerId?: string },
    actor: { sub: string; role: 'manufacturer' | 'dealer' },
    status: OrderStatus,
    reason: string,
  ) {
    try {
      const order = await prisma.$transaction(async (tx) => {
        const current = await tx.order.findFirst({ where: scope, select: { status: true } })
        if (!current) throw new OrderError(404, 'Order not found')
        if (!canTransition(actor.role, current.status, status)) {
          throw new OrderError(409, actor.role === 'dealer'
            ? 'Only orders waiting for approval can be cancelled'
            : 'This order can no longer be moved to that status')
        }
        const updated = await tx.order.updateMany({
          where: { ...scope, status: current.status },
          data: { status },
        })
        if (updated.count === 0) throw new OrderError(409, 'This order was updated by someone else. Reload and try again.')
        await tx.orderStatusEvent.create({
          data: { tenantId: scope.tenantId, orderId: scope.id, status, actorSub: actor.sub, actorRole: actor.role, reason },
        })
        await tx.auditEvent.create({
          data: {
            tenantId: scope.tenantId,
            actorSub: actor.sub,
            action: `order.${status.toLowerCase()}`,
            entityType: 'order',
            entityId: scope.id,
          },
        })
        return loadDetail(scope, tx)
      })
      return toOrderDetail(order!)
    } catch (error) {
      if (error instanceof OrderError) return reply.code(error.status).send({ error: error.message })
      throw error
    }
  }

  app.get('/api/orders', { preHandler: dealerOnly }, async (request, reply) => {
    const dealer = await activeDealer(request, reply)
    if (!dealer) return
    const orders = await prisma.order.findMany({
      where: { tenantId: dealer.tenantId, dealerId: dealer.dealerId },
      select: orderSummarySelect,
      orderBy: { createdAt: 'desc' },
    })
    return orders.map(toOrderSummary)
  })

  app.get('/api/orders/last-delivery', { preHandler: dealerOnly }, async (request, reply) => {
    const dealer = await activeDealer(request, reply)
    if (!dealer) return
    const last = await prisma.order.findFirst({
      where: { tenantId: dealer.tenantId, dealerId: dealer.dealerId },
      orderBy: { createdAt: 'desc' },
    })
    if (last) return pickDealerDetails(last)
    const account = await prisma.dealer.findUnique({
      where: { tenantId_id: { tenantId: dealer.tenantId, id: dealer.dealerId } },
      select: { profile: true },
    })
    if (account?.profile && typeof account.profile === 'object' && !Array.isArray(account.profile)) {
      return pickDealerDetails({ ...emptyDealerDetails, ...(account.profile as Record<string, string>) })
    }
    return { ...emptyDealerDetails }
  })

  app.get('/api/orders/:id', { preHandler: dealerOnly }, async (request, reply) => {
    const dealer = await activeDealer(request, reply)
    if (!dealer) return
    const params = orderIdParams.safeParse(request.params)
    if (!params.success) return reply.code(400).send({ error: 'Invalid order identifier' })
    const order = await loadDetail({ tenantId: dealer.tenantId, dealerId: dealer.dealerId, id: params.data.id })
    if (!order) return reply.code(404).send({ error: 'Order not found' })
    return toOrderDetail(order)
  })

  app.post('/api/orders', { preHandler: dealerOnly }, async (request, reply) => {
    const dealer = await activeDealer(request, reply)
    if (!dealer) return
    const parsed = orderInput.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid order data' })
    const input = parsed.data
    const { tenantId, dealerId } = dealer

    try {
      const result = await prisma.$transaction(async (tx) => {
        // Serializes order numbering per tenant and makes duplicate request keys visible.
        await tx.$queryRaw`SELECT id FROM "Tenant" WHERE id = ${tenantId} FOR UPDATE`

        const existing = await loadDetail({ tenantId, dealerId, requestKey: input.requestKey }, tx)
        if (existing) return { order: existing, created: false }

        const account = await tx.dealer.findUnique({
          where: { tenantId_id: { tenantId, id: dealerId } },
          select: { active: true, discountType: true, discountValue: true },
        })
        if (!account?.active) throw new OrderError(403, 'Dealer account is inactive or not configured')

        const productIds = input.items.map((item) => item.productId)
        const [assignments, dealerPrices] = await Promise.all([
          tx.productAssignment.findMany({
            where: { ...dealerCatalogScope(dealer), productId: { in: productIds } },
            select: {
              product: {
                select: {
                  id: true,
                  sku: true,
                  name: true,
                  unit: true,
                  hsnCode: true,
                  minOrderQty: true,
                  gstPercent: true,
                  price: true,
                  currency: true,
                  discountType: true,
                  discountValue: true,
                },
              },
            },
          }),
          tx.dealerProductPrice.findMany({
            where: { tenantId, dealerId, productId: { in: productIds } },
            select: { productId: true, price: true },
          }),
        ])
        const dealerPriceByProduct = new Map(dealerPrices.map((row) => [row.productId, row.price]))
        const priced = priceOrder(input.items, assignments.map(({ product }) => ({
          ...product,
          price: dealerPriceByProduct.get(product.id) ?? product.price,
          dealerDiscountType: account.discountType,
          dealerDiscountValue: account.discountValue,
        })))
        if (!priced.ok) throw new OrderError(409, priced.error)
        if (!priced.total.equals(new Prisma.Decimal(input.expectedTotal))) {
          throw new OrderError(409, 'Prices have changed. Review the updated total and place the order again.')
        }

        const shipping = pickDealerDetails(input)
        const latest = await tx.order.aggregate({ where: { tenantId }, _max: { orderNumber: true } })
        const created = await tx.order.create({
          data: {
            tenantId,
            dealerId,
            orderNumber: (latest._max.orderNumber ?? 0) + 1,
            requestKey: input.requestKey,
            currency: priced.currency,
            subtotal: priced.subtotal,
            discountTotal: priced.discountTotal,
            taxTotal: priced.taxTotal,
            total: priced.total,
            ...shipping,
            deliveryAddress: formatShippingAddress(shipping),
            requestedDeliveryDate: input.requestedDeliveryDate ? new Date(`${input.requestedDeliveryDate}T00:00:00Z`) : null,
            purchaseOrderNo: input.purchaseOrderNo,
            note: input.note,
            createdBySub: dealer.sub,
          },
          select: { id: true },
        })
        await tx.orderItem.createMany({
          data: priced.lines.map((line) => ({ ...line, tenantId, orderId: created.id })),
        })
        await tx.orderStatusEvent.create({
          data: { tenantId, orderId: created.id, status: 'SUBMITTED', actorSub: dealer.sub, actorRole: 'dealer' },
        })
        await tx.auditEvent.create({
          data: { tenantId, actorSub: dealer.sub, action: 'order.submitted', entityType: 'order', entityId: created.id },
        })
        const order = await loadDetail({ tenantId, id: created.id }, tx)
        return { order: order!, created: true }
      })
      return reply.code(result.created ? 201 : 200).send(toOrderDetail(result.order))
    } catch (error) {
      if (error instanceof OrderError) return reply.code(error.status).send({ error: error.message })
      throw error
    }
  })

  app.post('/api/orders/:id/cancel', { preHandler: dealerOnly }, async (request, reply) => {
    const dealer = await activeDealer(request, reply)
    if (!dealer) return
    const params = orderIdParams.safeParse(request.params)
    if (!params.success) return reply.code(400).send({ error: 'Invalid order identifier' })
    const parsed = orderCancelInput.safeParse(request.body ?? {})
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid cancellation' })
    return changeStatus(
      reply,
      { tenantId: dealer.tenantId, dealerId: dealer.dealerId, id: params.data.id },
      dealer,
      'CANCELLED',
      parsed.data.reason,
    )
  })

  app.get('/api/admin/orders', { preHandler: manufacturerOnly }, async (request, reply) => {
    const query = adminOrderQuery.safeParse(request.query)
    if (!query.success) return reply.code(400).send({ error: 'Invalid order filter' })
    const orders = await prisma.order.findMany({
      where: {
        tenantId: request.principal!.tenantId,
        ...(query.data.dealerId ? { dealerId: query.data.dealerId } : {}),
      },
      select: orderSummarySelect,
      orderBy: { createdAt: 'desc' },
    })
    return orders.map(toOrderSummary)
  })

  app.get('/api/admin/orders/:id', { preHandler: manufacturerOnly }, async (request, reply) => {
    const params = orderIdParams.safeParse(request.params)
    if (!params.success) return reply.code(400).send({ error: 'Invalid order identifier' })
    const order = await loadDetail({ tenantId: request.principal!.tenantId, id: params.data.id })
    if (!order) return reply.code(404).send({ error: 'Order not found' })
    return toOrderDetail(order)
  })

  app.post('/api/admin/orders/:id/status', { preHandler: manufacturerOnly }, async (request, reply) => {
    const params = orderIdParams.safeParse(request.params)
    if (!params.success) return reply.code(400).send({ error: 'Invalid order identifier' })
    const parsed = orderStatusInput.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.issues[0]?.message ?? 'Invalid order status' })
    const principal = request.principal!
    return changeStatus(
      reply,
      { tenantId: principal.tenantId, id: params.data.id },
      { sub: principal.sub, role: 'manufacturer' },
      parsed.data.status,
      parsed.data.status === 'REJECTED' ? parsed.data.reason : '',
    )
  })
}
