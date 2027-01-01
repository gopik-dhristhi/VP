import { useState, type FormEvent } from 'react'
import { api, formatPrice, type DealerAssignedProduct, type DealerDetail, type DiscountType } from './api'
import { FieldLabel, RequiredLegend } from './RequiredMark'

const moneyAmount = /^\d{1,10}(\.\d{1,2})?$/

function discountDraftReady(discountType: DiscountType, discountValue: string) {
  if (discountType === 'NONE') return true
  if (!moneyAmount.test(discountValue.trim())) return false
  const discount = Number(discountValue)
  if (discountType === 'PERCENT') return discount > 0 && discount <= 100
  return discount > 0
}

export function DealerDiscountForm({
  dealer,
  busy,
  token,
  runAction,
  onSaved,
}: {
  dealer: DealerDetail
  busy: boolean
  token: string
  runAction: (action: () => Promise<void>) => Promise<void>
  onSaved: (dealer: DealerDetail, message: string) => void
}) {
  const [discountType, setDiscountType] = useState<DiscountType>(dealer.discountType)
  const [discountValue, setDiscountValue] = useState(dealer.discountType === 'NONE' ? '' : dealer.discountValue)

  const dirty = discountType !== dealer.discountType
    || (discountType !== 'NONE' && Number(discountValue) !== Number(dealer.discountValue))
  const ready = discountDraftReady(discountType, discountValue)

  const save = (event: FormEvent) => {
    event.preventDefault()
    if (!ready) return
    void runAction(async () => {
      await api(`/api/admin/dealers/${encodeURIComponent(dealer.id)}/discount`, token, {
        method: 'PUT',
        body: JSON.stringify({
          discountType,
          discountValue: discountType === 'NONE' ? '0' : discountValue,
        }),
      })
      const nextDealer = await api<DealerDetail>(`/api/admin/dealers/${encodeURIComponent(dealer.id)}`, token)
      onSaved(nextDealer, 'Dealer discount saved.')
    })
  }

  return (
    <form className="card stack-form dealer-discount-card" onSubmit={save}>
      <div>
        <h2>Dealer discount</h2>
        <p className="muted">This extra discount applies after the product discount when this dealer places an order. Other dealers cannot see it.</p>
      </div>
      <RequiredLegend />
      <div className="form-grid">
        <label>
          <FieldLabel>Discount type</FieldLabel>
          <select
            value={discountType}
            disabled={busy}
            onChange={(event) => {
              const nextType = event.target.value as DiscountType
              setDiscountType(nextType)
              if (nextType === 'NONE') setDiscountValue('')
            }}
          >
            <option value="NONE">No dealer discount</option>
            <option value="PERCENT">Percent</option>
            <option value="AMOUNT">Amount</option>
          </select>
        </label>
        <label>
          <FieldLabel required={discountType !== 'NONE'}>Discount value</FieldLabel>
          <input
            value={discountType === 'NONE' ? '0' : discountValue}
            onChange={(event) => setDiscountValue(event.target.value)}
            disabled={busy || discountType === 'NONE'}
            required={discountType !== 'NONE'}
            inputMode="decimal"
            placeholder={discountType === 'PERCENT' ? '5' : '50.00'}
          />
        </label>
      </div>
      <div className="form-footer">
        <button className="button primary" type="submit" disabled={busy || !dirty || !ready}>Save dealer discount</button>
      </div>
    </form>
  )
}

export function DealerProductPriceEditor({
  dealerId,
  product,
  busy,
  token,
  runAction,
  onSaved,
}: {
  dealerId: string
  product: DealerAssignedProduct
  busy: boolean
  token: string
  runAction: (action: () => Promise<void>) => Promise<void>
  onSaved: (dealer: DealerDetail, message: string) => void
}) {
  const [price, setPrice] = useState(product.dealerPrice ?? product.catalogPrice)

  const valid = moneyAmount.test(price.trim())
  const dirty = product.dealerPrice === null
    ? Number(price) !== Number(product.catalogPrice)
    : Number(price) !== Number(product.dealerPrice)

  const reload = async (message: string) => {
    const nextDealer = await api<DealerDetail>(`/api/admin/dealers/${encodeURIComponent(dealerId)}`, token)
    onSaved(nextDealer, message)
  }

  const save = () => {
    if (!valid) return
    void runAction(async () => {
      await api(`/api/admin/dealers/${encodeURIComponent(dealerId)}/products/${encodeURIComponent(product.id)}/price`, token, {
        method: 'PUT',
        body: JSON.stringify({ price }),
      })
      await reload('Dealer price saved.')
    })
  }

  const clear = () => {
    void runAction(async () => {
      await api(`/api/admin/dealers/${encodeURIComponent(dealerId)}/products/${encodeURIComponent(product.id)}/price`, token, {
        method: 'DELETE',
      })
      await reload('Dealer price cleared. This product now uses the catalog price.')
    })
  }

  return (
    <div className="dealer-price-edit">
      <label>
        <span className="muted">Dealer price</span>
        <input
          value={price}
          onChange={(event) => setPrice(event.target.value)}
          disabled={busy}
          inputMode="decimal"
          aria-label={`Dealer price for ${product.name}`}
        />
      </label>
      <span className="muted catalog-price-note">Catalog {formatPrice(product.catalogPrice, product.currency)}</span>
      <button className="button quiet small" type="button" disabled={busy || !valid || !dirty} onClick={save}>Save price</button>
      {product.dealerPrice !== null && (
        <button className="button quiet small" type="button" disabled={busy} onClick={clear}>Use catalog price</button>
      )}
    </div>
  )
}
