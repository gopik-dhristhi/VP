import assert from 'node:assert/strict'
import test from 'node:test'
import { dealerCatalogScope } from './access.js'

test('dealer catalog reads are scoped to the authenticated tenant, dealer, and active products', () => {
  assert.deepEqual(
    dealerCatalogScope({
      sub: 'dealer-user-sub',
      role: 'dealer',
      tenantId: 'manufacturer-one',
      dealerId: 'dealer-one',
    }),
    {
      tenantId: 'manufacturer-one',
      dealerId: 'dealer-one',
      product: { active: true },
    },
  )
})
