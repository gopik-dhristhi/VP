import type { Principal } from './auth.js'

export function dealerCatalogScope(principal: Principal & { role: 'dealer'; dealerId: string }) {
  return {
    tenantId: principal.tenantId,
    dealerId: principal.dealerId,
    product: { active: true },
  }
}
