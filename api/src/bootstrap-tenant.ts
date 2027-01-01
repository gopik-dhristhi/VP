import 'dotenv/config'
import { PrismaClient } from '@prisma/client'

const id = process.env.BOOTSTRAP_TENANT_ID
const name = process.env.BOOTSTRAP_TENANT_NAME
const manufacturerSub = process.env.BOOTSTRAP_MANUFACTURER_SUB

if (!id || !name || !manufacturerSub) {
  throw new Error(
    'Set BOOTSTRAP_TENANT_ID, BOOTSTRAP_TENANT_NAME, and BOOTSTRAP_MANUFACTURER_SUB before bootstrapping',
  )
}

const prisma = new PrismaClient()

try {
  const existing = await prisma.tenant.findUnique({ where: { id } })
  if (existing) {
    if (existing.manufacturerSub !== manufacturerSub) {
      throw new Error('Tenant already exists with a different manufacturer identity; refusing to reassign it')
    }
    console.log(`Tenant "${existing.name}" already exists.`)
  } else {
    await prisma.tenant.create({ data: { id, name, manufacturerSub, slug: id, onboardingEnabled: true } })
    console.log(`Created tenant "${name}" (${id}).`)
  }
} finally {
  await prisma.$disconnect()
}
