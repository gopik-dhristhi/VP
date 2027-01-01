import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api, formatPrice, type CatalogProduct, type DealerDetails, type OrderDetail } from './api'
import { DealerDetailsFields } from './DealerDetailsForm'
import { detailsValid, emptyDealerDetails, todayIso } from './dealerDetails'
import { clampQuantity, formatQuantity, MAX_ORDER_QUANTITY, minQuantity, newRequestKey, type CartSummary } from './cart'
import { OrderTotals } from './Orders'
import { FieldLabel, RequiredLegend } from './RequiredMark'
import { EmptyState, ProductThumb } from './ui'

export function QuantityInput({
  product,
  value,
  onChange,
  disabled = false,
}: {
  product: CatalogProduct
  value: number
  onChange: (quantity: number) => void
  disabled?: boolean
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const min = minQuantity(product)

  const commit = () => {
    if (draft === null) return
    onChange(clampQuantity(product, draft.trim() === '' ? value : Number(draft)))
    setDraft(null)
  }

  return (
    <div className="quantity-input">
      <button type="button" aria-label={`Decrease quantity of ${product.name}`} disabled={disabled || value <= min} onClick={() => onChange(clampQuantity(product, value - 1))}>−</button>
      <input
        type="number"
        inputMode="numeric"
        min={min}
        max={MAX_ORDER_QUANTITY}
        step={1}
        aria-label={`Quantity of ${product.name}`}
        value={draft ?? String(value)}
        disabled={disabled}
        onChange={(event) => {
          const next = event.target.value
          setDraft(next)
          const parsed = Number(next)
          if (next !== '' && Number.isInteger(parsed) && parsed >= min && parsed <= MAX_ORDER_QUANTITY) onChange(parsed)
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            commit()
          }
        }}
      />
      <button type="button" aria-label={`Increase quantity of ${product.name}`} disabled={disabled || value >= MAX_ORDER_QUANTITY} onClick={() => onChange(clampQuantity(product, value + 1))}>+</button>
    </div>
  )
}

export function ProductOrderControls({
  product,
  inCart,
  blockedReason,
  onAdd,
  onViewCart,
}: {
  product: CatalogProduct
  inCart: number | undefined
  blockedReason: string
  onAdd: (quantity: number) => void
  onViewCart: () => void
}) {
  const [quantity, setQuantity] = useState(() => minQuantity(product))
  const current = clampQuantity(product, quantity)
  const min = minQuantity(product)
  const details = [
    product.unit ? `Unit: ${product.unit}` : '',
    min > 1 ? `Min. order ${formatQuantity(min, product.unit)}` : '',
    Number(product.gstPercent) > 0 ? `+ ${Number(product.gstPercent)}% GST` : '',
  ].filter(Boolean)

  return (
    <div className="product-order-controls">
      <span className="product-order-meta">{details.join(' · ') || `Min. order ${min}`}</span>
      {inCart !== undefined ? (
        <div className="product-order-row">
          <span className="in-cart-label">{formatQuantity(inCart, product.unit)} in cart</span>
          <button className="button quiet" type="button" onClick={onViewCart}>View cart</button>
        </div>
      ) : (
        <div className="product-order-row">
          <QuantityInput product={product} value={current} onChange={setQuantity} disabled={Boolean(blockedReason)} />
          <button className="button primary" type="button" disabled={Boolean(blockedReason)} onClick={() => onAdd(current)}>Add to cart</button>
        </div>
      )}
      {blockedReason && inCart === undefined && <span className="product-order-meta">{blockedReason}</span>}
    </div>
  )
}

export function CartPanel({
  summary,
  token,
  dealerName,
  onQuantity,
  onRemove,
  onClearUnavailable,
  onBrowse,
  onRefreshCatalog,
  onPlaced,
}: {
  summary: CartSummary
  token: string
  dealerName: string
  onQuantity: (productId: string, quantity: number) => void
  onRemove: (productId: string) => void
  onClearUnavailable: () => void
  onBrowse: () => void
  onRefreshCatalog: () => Promise<void>
  onPlaced: (order: OrderDetail) => void
}) {
  const [saved, setSaved] = useState<DealerDetails | null>(null)
  const [edited, setEdited] = useState<DealerDetails | null>(null)
  const [requestedDeliveryDate, setRequestedDeliveryDate] = useState('')
  const [purchaseOrderNo, setPurchaseOrderNo] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submitting = useRef(false)
  const requestKey = useRef<{ signature: string; key: string } | null>(null)

  useEffect(() => {
    let active = true
    void api<DealerDetails>('/api/orders/last-delivery', token)
      .then((loaded) => { if (active) setSaved(loaded) })
      .catch(() => {
        if (active) setSaved(emptyDealerDetails)
      })
    return () => { active = false }
  }, [token])

  const base = saved ?? emptyDealerDetails
  const details = edited ?? {
    ...base,
    shipToName: base.shipToName || dealerName,
    country: base.country || emptyDealerDetails.country,
  }
  const dateValid = !requestedDeliveryDate || requestedDeliveryDate >= todayIso()
  const ready = summary.lines.length > 0 && !summary.mixedCurrency && detailsValid(details) && dateValid

  const placeOrder = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!ready || submitting.current) return
    submitting.current = true
    setBusy(true)
    setError('')

    const items = summary.lines.map((line) => ({ productId: line.product.id, quantity: line.quantity }))
    const payload = { ...details, items, expectedTotal: summary.total, requestedDeliveryDate, purchaseOrderNo, note }
    const signature = JSON.stringify(payload)
    if (requestKey.current?.signature !== signature) requestKey.current = { signature, key: newRequestKey() }

    try {
      const order = await api<OrderDetail>('/api/orders', token, {
        method: 'POST',
        body: JSON.stringify({ ...payload, requestKey: requestKey.current.key }),
      })
      onPlaced(order)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to place the order')
      try {
        await onRefreshCatalog()
      } catch {
        // Keep the order error visible.
      }
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }

  const unavailableNotice = summary.unavailable > 0 && (
    <div className="alert error cart-alert" role="alert">
      <span>{summary.unavailable} product{summary.unavailable === 1 ? ' is' : 's are'} no longer available and will not be ordered.</span>
      <button className="button quiet" type="button" onClick={onClearUnavailable}>Remove</button>
    </div>
  )

  if (summary.lines.length === 0) {
    return (
      <div className="orders-panel">
        {error && <div className="alert error" role="alert">{error}</div>}
        {unavailableNotice}
        <EmptyState
          icon="cart"
          title="Your cart is empty"
          detail="Add products from your catalog to place an order."
          action={<button className="button primary" type="button" onClick={onBrowse}>Browse products</button>}
        />
      </div>
    )
  }

  return (
    <div className="orders-panel">
      {error && <div className="alert error" role="alert">{error}</div>}
      {unavailableNotice}
      {summary.mixedCurrency && <div className="alert error" role="alert">All products in an order must use the same currency. Remove products with a different currency.</div>}
      <div className="order-detail-layout checkout-layout">
        <div className="card order-card">
          <div className="list-title"><h2>Cart items</h2><span className="count-badge">{summary.lines.length}</span></div>
          {summary.lines.map(({ product, quantity, lineTotal, taxAmount }) => (
            <article className="cart-item" key={product.id}>
              <ProductThumb name={product.name} imageDataUrl={product.imageDataUrl} />
              <div className="product-info">
                <strong>{product.name}</strong>
                <span>
                  <span className="sku">{product.sku}</span> · {formatPrice(product.finalPrice, product.currency)}{product.unit ? ` / ${product.unit}` : ''}
                  {minQuantity(product) > 1 ? ` · Min. ${minQuantity(product)}` : ''}
                </span>
                <span>GST {Number(product.gstPercent)}% ({formatPrice(taxAmount, product.currency)})</span>
              </div>
              <strong className="price cart-line-total">{formatPrice(lineTotal, product.currency)}</strong>
              <div className="cart-item-actions">
                <QuantityInput product={product} value={quantity} disabled={busy} onChange={(next) => onQuantity(product.id, next)} />
                <button className="button danger-quiet small" type="button" disabled={busy} aria-label={`Remove ${product.name} from cart`} onClick={() => onRemove(product.id)}>Remove</button>
              </div>
            </article>
          ))}
          {!summary.mixedCurrency && <OrderTotals {...summary} />}
          <p className="muted cart-tax-note">GST is added after product and dealer discounts. Your manufacturer confirms the order after you place it.</p>
        </div>

        <form className="card order-card checkout-form" onSubmit={(event) => void placeOrder(event)}>
          <h2>Delivery details</h2>
          <RequiredLegend />
          <div className="stack-form">
            <DealerDetailsFields details={details} onChange={setEdited} disabled={busy || saved === null} />
            <fieldset className="form-section details-section" disabled={busy}>
              <legend>Order information</legend>
              <div className="form-grid">
                <label><FieldLabel>Purchase order number</FieldLabel>
                  <input value={purchaseOrderNo} onChange={(event) => setPurchaseOrderNo(event.target.value)} maxLength={80} />
                </label>
                <label><FieldLabel>Requested delivery date</FieldLabel>
                  <input type="date" value={requestedDeliveryDate} min={todayIso()} onChange={(event) => setRequestedDeliveryDate(event.target.value)} />
                  {!dateValid && <span className="field-error">Choose today or a later date.</span>}
                </label>
                <label className="span-2"><FieldLabel>Note</FieldLabel>
                  <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} maxLength={1000} />
                </label>
              </div>
            </fieldset>
            <button className="button primary full-width" disabled={busy || !ready}>{busy ? 'Placing order...' : 'Place order'}</button>
          </div>
        </form>
      </div>
    </div>
  )
}
