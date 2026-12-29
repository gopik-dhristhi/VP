import { useEffect, useRef, type ReactNode } from 'react'
import { formatPrice, type CatalogProduct } from './api'

const iconPaths = {
  products: 'M21 8 12 3 3 8v8l9 5 9-5V8ZM3 8l9 5 9-5M12 13v8',
  dealers: 'M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20M10 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM20 20v-1.5a3.5 3.5 0 0 0-2.5-3.35M15.5 4.2a3.5 3.5 0 0 1 0 6.6',
  assignments: 'M10 14a4 4 0 0 0 5.66 0l3-3a4 4 0 0 0-5.66-5.66l-1 1M14 10a4 4 0 0 0-5.66 0l-3 3a4 4 0 0 0 5.66 5.66l1-1',
  orders: 'M6 3h12v18l-3-2-3 2-3-2-3 2V3ZM9 8h6M9 12h6',
  cart: 'M3 4h2l2.4 11h10.2L20 7H6M9 20h.01M17 20h.01',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM20 20l-4-4',
  plus: 'M12 5v14M5 12h14',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  upload: 'M12 15V4M7 9l5-5 5 5M5 20h14',
  close: 'M6 6l12 12M18 6 6 18',
  back: 'M19 12H5M11 6l-6 6 6 6',
  chevron: 'm6 9 6 6 6-6',
  right: 'm9 6 6 6-6 6',
  menu: 'M4 6h16M4 12h16M4 18h16',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01',
  shield: 'M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6l-7-3ZM9 12l2 2 4-4',
  tag: 'M3 12V4h8l10 10-8 8L3 12ZM7.5 8h.01',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM5 20a7 7 0 0 1 14 0',
  logout: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10',
  check: 'm5 12 5 5 9-10',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5V14M12 17h.01',
} as const

export type IconName = keyof typeof iconPaths

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={iconPaths[name]} />
    </svg>
  )
}

export function BrandMark() {
  return <span className="brand-mark" aria-hidden="true">DC</span>
}

export function PageHeader({
  title,
  description,
  back,
  badge,
  actions,
}: {
  title: string
  description?: ReactNode
  back?: { label: string; onClick: () => void }
  badge?: ReactNode
  actions?: ReactNode
}) {
  return (
    <header className="page-header">
      {back && (
        <button className="back-link" type="button" onClick={back.onClick}>
          <Icon name="back" size={16} />{back.label}
        </button>
      )}
      <div className="page-header-row">
        <div className="page-header-copy">
          <div className="page-title"><h1>{title}</h1>{badge}</div>
          {description && <p className="muted">{description}</p>}
        </div>
        {actions && <div className="page-actions">{actions}</div>}
      </div>
    </header>
  )
}

export function SearchBox({ value, onChange, label, placeholder }: { value: string; onChange: (value: string) => void; label: string; placeholder: string }) {
  return (
    <label className="search-box">
      <span className="visually-hidden">{label}</span>
      <Icon name="search" size={16} />
      <input type="search" value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} />
    </label>
  )
}

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T
  options: { value: T; label: string; count?: number; icon?: IconName }[]
  onChange: (value: T) => void
}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={option.icon ? 'segmented-icon' : undefined}
          aria-pressed={value === option.value}
          aria-label={option.icon ? option.label : undefined}
          title={option.icon ? option.label : undefined}
          onClick={() => onChange(option.value)}
        >
          {option.icon ? <Icon name={option.icon} size={16} /> : option.label}
          {option.count !== undefined && <span className="segmented-count">{option.count}</span>}
        </button>
      ))}
    </div>
  )
}

export function Drawer({
  open,
  title,
  description,
  error,
  onClose,
  children,
}: {
  open: boolean
  title: string
  description?: string
  error?: string
  onClose: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])

  return (
    <dialog
      ref={ref}
      className="drawer"
      aria-label={title}
      onClose={onClose}
      onClick={(event) => { if (event.target === event.currentTarget) onClose() }}
    >
      {open && (
        <div className="drawer-body">
          <div className="drawer-header">
            <div>
              <h2>{title}</h2>
              {description && <p className="muted">{description}</p>}
            </div>
            <button className="icon-button" type="button" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
          </div>
          {error && <div className="alert error drawer-alert" role="alert">{error}</div>}
          <div className="drawer-content">
            {children}
          </div>
        </div>
      )}
    </dialog>
  )
}

export function ProductThumb({ name, imageDataUrl }: { name: string; imageDataUrl: string | null }) {
  return (
    <span className={`product-icon${imageDataUrl ? ' has-image' : ''}`} aria-hidden="true">
      {imageDataUrl ? <img src={imageDataUrl} alt="" /> : name.slice(0, 1).toUpperCase()}
    </span>
  )
}

export function StatusPill({ active, activeLabel = 'Active', inactiveLabel }: { active: boolean; activeLabel?: string; inactiveLabel: string }) {
  return <span className={`status-pill${active ? '' : ' archived'}`}>{active ? activeLabel : inactiveLabel}</span>
}

export function Price({ product }: { product: Pick<CatalogProduct, 'price' | 'finalPrice' | 'currency' | 'discountType'> }) {
  return (
    <span className="price-stack">
      <strong className="price">{formatPrice(product.finalPrice, product.currency)}</strong>
      {product.discountType !== 'NONE' && <s className="original-price">{formatPrice(product.price, product.currency)}</s>}
    </span>
  )
}

export function EmptyState({ title, detail, icon = 'products', action }: { title: string; detail: string; icon?: IconName; action?: ReactNode }) {
  return (
    <div className="empty-state">
      <div className="empty-icon"><Icon name={icon} size={20} /></div>
      <strong>{title}</strong>
      <p>{detail}</p>
      {action}
    </div>
  )
}

export function LoadingState({ label }: { label: string }) {
  return <div className="loading-state" role="status"><span className="spinner" />{label}</div>
}
