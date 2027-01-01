import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, formatPrice, type Dealer, type OrderDetail, type OrderStatus, type OrderSummary } from './api'
import { formatOrderDate, formatQuantity, orderProgress, orderStatusHints, orderStatusLabels, orderStatuses } from './cart'
import { formatDay } from './dealerDetails'
import { FieldLabel } from './RequiredMark'
import { EmptyState, Icon, LoadingState } from './ui'

function message(reason: unknown, fallback: string) {
  return reason instanceof Error ? reason.message : fallback
}

function OrderStatusPill({ status }: { status: OrderStatus }) {
  return <span className={`status-pill order-status order-status-${status.toLowerCase()}`}>{orderStatusLabels[status]}</span>
}

export function OrderTotals({
  currency,
  subtotal,
  discountTotal,
  taxTotal,
  total,
}: {
  currency: string
  subtotal: string
  discountTotal: string
  taxTotal: string
  total: string
}) {
  return (
    <dl className="order-totals">
      <div><dt>Subtotal</dt><dd>{formatPrice(subtotal, currency)}</dd></div>
      {Number(discountTotal) > 0 && <div><dt>Discount</dt><dd>−{formatPrice(discountTotal, currency)}</dd></div>}
      <div><dt>GST</dt><dd>{formatPrice(taxTotal, currency)}</dd></div>
      <div className="order-grand-total"><dt>Total</dt><dd>{formatPrice(total, currency)}</dd></div>
    </dl>
  )
}

function localDay(value: string) {
  const date = new Date(value)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

export function OrdersPanel({
  role,
  token,
  orders,
  loadError,
  onReload,
  query = '',
  toolbar,
  dealers,
  placedOrderId = null,
}: {
  role: 'manufacturer' | 'dealer'
  token: string
  orders: OrderSummary[] | null
  loadError: string
  onReload: () => void
  query?: string
  toolbar?: ReactNode
  dealers?: Dealer[]
  placedOrderId?: string | null
}) {
  const [selectedId, setSelectedId] = useState<string | null>(placedOrderId)
  const [justPlaced, setJustPlaced] = useState(Boolean(placedOrderId))
  const [status, setStatus] = useState<OrderStatus | ''>('')
  const [dealerId, setDealerId] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')

  const visible = useMemo(() => {
    const normalized = query.trim().toLowerCase()
    return (orders ?? []).filter((order) => {
      if (status && order.status !== status) return false
      if (dealerId && order.dealer.id !== dealerId) return false
      const day = localDay(order.createdAt)
      if (from && day < from) return false
      if (to && day > to) return false
      if (!normalized) return true
      return `${order.orderNumber} ${order.purchaseOrderNo} ${order.dealer.name} ${order.dealer.code}`.toLowerCase().includes(normalized)
    })
  }, [orders, status, dealerId, from, to, query])

  if (selectedId) {
    return (
      <OrderDetailView
        key={selectedId}
        role={role}
        token={token}
        orderId={selectedId}
        initialNotice={justPlaced ? 'Your order has been placed and is waiting for manufacturer approval.' : ''}
        onChanged={onReload}
        onBack={() => {
          setSelectedId(null)
          setJustPlaced(false)
          onReload()
        }}
      />
    )
  }

  const filtered = Boolean(status || dealerId || from || to)

  return (
    <div className="orders-panel">
      {loadError && <div className="alert error" role="alert">{loadError}</div>}
      {toolbar && <div className="toolbar">{toolbar}</div>}
      <div className="order-filters stack-form">
        <label><FieldLabel>Status</FieldLabel>
          <select value={status} onChange={(event) => setStatus(event.target.value as OrderStatus | '')}>
            <option value="">All statuses</option>
            {orderStatuses.map((value) => <option key={value} value={value}>{orderStatusLabels[value]}</option>)}
          </select>
        </label>
        {dealers && (
          <label><FieldLabel>Dealer</FieldLabel>
            <select value={dealerId} onChange={(event) => setDealerId(event.target.value)}>
              <option value="">All dealers</option>
              {dealers.map((dealer) => <option key={dealer.id} value={dealer.id}>{dealer.name} ({dealer.code})</option>)}
            </select>
          </label>
        )}
        <label><FieldLabel>From</FieldLabel><input type="date" value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} /></label>
        <label><FieldLabel>To</FieldLabel><input type="date" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} /></label>
        <div className="order-filter-actions">
          {filtered && (
            <button className="button quiet" type="button" onClick={() => { setStatus(''); setDealerId(''); setFrom(''); setTo('') }}>Clear</button>
          )}
          <button className="button quiet" type="button" onClick={onReload}>Refresh</button>
        </div>
      </div>

      {orders === null ? (
        loadError ? null : <LoadingState label="Loading orders" />
      ) : visible.length === 0 ? (
        <EmptyState
          icon={orders.length ? 'search' : 'orders'}
          title={orders.length ? 'No matching orders' : 'No orders yet'}
          detail={orders.length
            ? 'Try changing the filters or search.'
            : role === 'dealer' ? 'Orders you place will appear here.' : 'Orders placed by dealers will appear here.'}
        />
      ) : (
        <div className="card list-card order-list">
          {visible.map((order) => (
            <button className="order-row" type="button" key={order.id} onClick={() => setSelectedId(order.id)}>
              <span className="product-info">
                <strong>{order.orderNumber}{role === 'manufacturer' && dealers ? ` · ${order.dealer.name}` : ''}</strong>
                <span>
                  {formatOrderDate(order.createdAt)} · {order.itemCount} product{order.itemCount === 1 ? '' : 's'}
                  {order.purchaseOrderNo ? ` · PO ${order.purchaseOrderNo}` : ''}
                </span>
              </span>
              <strong className="price">{formatPrice(order.total, order.currency)}</strong>
              <OrderStatusPill status={order.status} />
              <span className="order-row-go"><Icon name="right" size={16} /></span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function OrderProgress({ order }: { order: OrderDetail }) {
  const current = orderProgress.indexOf(order.status)
  const events = new Map(order.statusHistory.map((event) => [event.status, event]))
  const steps = current >= 0 ? orderProgress : order.statusHistory.map((event) => event.status)

  return (
    <ol className="order-progress" aria-label="Order status">
      {steps.map((step, index) => {
        const event = events.get(step)
        const state = current < 0
          ? (step === order.status ? 'stopped' : 'done')
          : index < current || order.status === 'DELIVERED' ? 'done' : index === current ? 'current' : 'upcoming'
        return (
          <li key={step} className={`order-step order-step-${state}`} aria-current={step === order.status ? 'step' : undefined}>
            <span className="order-step-dot" aria-hidden="true">{state === 'done' ? <Icon name="check" size={14} /> : state === 'stopped' ? <Icon name="close" size={14} /> : index + 1}</span>
            <div className="order-step-text">
              <strong>{orderStatusLabels[step]}</strong>
              {event ? (
                <>
                  <span>{formatOrderDate(event.createdAt)}</span>
                  <span>{event.actorRole === 'dealer' ? 'Dealer' : 'Manufacturer'}</span>
                  {event.reason && <p>{event.reason}</p>}
                </>
              ) : (
                <span>Pending</span>
              )}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

function OrderDetailView({
  role,
  token,
  orderId,
  initialNotice,
  onChanged,
  onBack,
}: {
  role: 'manufacturer' | 'dealer'
  token: string
  orderId: string
  initialNotice: string
  onChanged: () => void
  onBack: () => void
}) {
  const base = `${role === 'manufacturer' ? '/api/admin/orders' : '/api/orders'}/${encodeURIComponent(orderId)}`
  const [order, setOrder] = useState<OrderDetail | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState(initialNotice)
  const [busy, setBusy] = useState(false)
  const [prompt, setPrompt] = useState<'reject' | 'cancel' | null>(null)
  const [reason, setReason] = useState('')

  useEffect(() => {
    let active = true
    void api<OrderDetail>(base, token)
      .then((loaded) => { if (active) setOrder(loaded) })
      .catch((failure: unknown) => { if (active) setError(message(failure, 'Unable to load order')) })
    return () => { active = false }
  }, [base, token])

  const update = async (path: string, body: object, success: string) => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const next = await api<OrderDetail>(`${base}/${path}`, token, { method: 'POST', body: JSON.stringify(body) })
      setOrder(next)
      setPrompt(null)
      setReason('')
      setNotice(success)
      onChanged()
    } catch (failure) {
      setError(message(failure, 'Unable to update order'))
      setPrompt(null)
      try {
        setOrder(await api<OrderDetail>(base, token))
        onChanged()
      } catch {
        // Keep the original error visible.
      }
    } finally {
      setBusy(false)
    }
  }

  const advance = (status: OrderStatus, success: string) => void update('status', { status }, success)

  return (
    <div className="orders-panel">
      <button className="back-link order-back" type="button" onClick={onBack}><Icon name="back" size={16} />Back to orders</button>
      {error && <div className="alert error" role="alert">{error}</div>}
      {notice && <div className="alert success" role="status">{notice}</div>}
      {!order ? (
        error ? null : <LoadingState label="Loading order" />
      ) : (
        <>
          <div className="order-detail-header">
            <div>
              <div className="list-title"><h2>{order.orderNumber}</h2><OrderStatusPill status={order.status} /></div>
              <p className="muted">Placed {formatOrderDate(order.createdAt)}</p>
              <p className="order-status-hint">{orderStatusHints[order.status][role]}</p>
            </div>
            <div className="order-actions">
              {role === 'dealer' && order.status === 'SUBMITTED' && (
                <button className="button danger-quiet" type="button" disabled={busy} onClick={() => setPrompt('cancel')}>Cancel order</button>
              )}
              {role === 'manufacturer' && order.status === 'SUBMITTED' && (
                <>
                  <button className="button danger-quiet" type="button" disabled={busy} onClick={() => setPrompt('reject')}>Reject</button>
                  <button className="button primary" type="button" disabled={busy} onClick={() => advance('CONFIRMED', 'Order confirmed.')}>Accept order</button>
                </>
              )}
              {role === 'manufacturer' && order.status === 'CONFIRMED' && (
                <button className="button primary" type="button" disabled={busy} onClick={() => advance('DISPATCHED', 'Order marked as dispatched.')}>Mark dispatched</button>
              )}
              {role === 'manufacturer' && order.status === 'DISPATCHED' && (
                <button className="button primary" type="button" disabled={busy} onClick={() => advance('DELIVERED', 'Order marked as delivered.')}>Mark delivered</button>
              )}
            </div>
          </div>

          <OrderProgress order={order} />

          {prompt && (
            <form
              className="card stack-form order-card order-prompt"
              onSubmit={(event) => {
                event.preventDefault()
                if (prompt === 'reject') void update('status', { status: 'REJECTED', reason }, 'Order rejected.')
                else void update('cancel', { reason }, 'Order cancelled.')
              }}
            >
              <label>
                <FieldLabel required={prompt === 'reject'}>{prompt === 'reject' ? 'Reason for rejection' : 'Reason for cancellation (optional)'}</FieldLabel>
                <textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={2} maxLength={500} required={prompt === 'reject'} autoFocus />
              </label>
              <div className="order-actions">
                <button className="button quiet" type="button" disabled={busy} onClick={() => { setPrompt(null); setReason('') }}>Keep order</button>
                <button className="button danger-quiet" disabled={busy || (prompt === 'reject' && !reason.trim())}>
                  {prompt === 'reject' ? 'Confirm rejection' : 'Confirm cancellation'}
                </button>
              </div>
            </form>
          )}

          <div className="order-detail-layout">
            <div className="card order-card">
              <div className="list-title"><h2>Items</h2><span className="count-badge">{order.items.length}</span></div>
              {order.items.map((item) => (
                <article className="order-item" key={item.productId}>
                  <div className="product-info">
                    <strong>{item.name}</strong>
                    <span><span className="sku">{item.sku}</span>{item.hsnCode ? ` · HSN ${item.hsnCode}` : ''}</span>
                    <span>
                      {formatQuantity(item.quantity, item.unit)} × {formatPrice(item.unitPrice, order.currency)}
                      {item.unitPrice !== item.listPrice && <> <s className="original-price">{formatPrice(item.listPrice, order.currency)}</s></>}
                      {` · GST ${Number(item.gstPercent)}% (${formatPrice(item.taxAmount, order.currency)})`}
                    </span>
                  </div>
                  <strong className="price">{formatPrice(item.lineTotal, order.currency)}</strong>
                </article>
              ))}
              <OrderTotals {...order} />
            </div>

            <div className="order-side">
              <div className="card order-card order-info">
                <h2>Delivery</h2>
                <dl>
                  {role === 'manufacturer' && <div><dt>Dealer</dt><dd>{order.dealer.name} ({order.dealer.code})</dd></div>}
                  {([
                    ['Ship to', order.shipToName],
                    ['Shipping address', order.deliveryAddress],
                    ['Contact person', order.contactPerson],
                    ['Contact phone', order.contactPhone],
                    ['Alternate phone', order.alternatePhone],
                    ['Contact email', order.contactEmail],
                    ['Delivery instructions', order.deliveryInstructions],
                    ['Requested delivery date', order.requestedDeliveryDate ? formatDay(order.requestedDeliveryDate) : ''],
                    ['GSTIN', order.gstin],
                    ['Billing address', order.billingAddress || 'Same as shipping address'],
                    ['Purchase order', order.purchaseOrderNo],
                    ['Note', order.note],
                  ] as const).filter(([, value]) => value).map(([label, value]) => (
                    <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
                  ))}
                </dl>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
