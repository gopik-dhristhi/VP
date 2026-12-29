import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react'
import {
  api,
  draftFinalPrice,
  emptyProductDraft,
  formatPrice,
  productToDraft,
  type DiscountType,
  type Product,
  type ProductDraft,
} from './api'
import { FieldLabel, RequiredLegend } from './RequiredMark'

const PRODUCT_IMAGE_MAX_BYTES = 1_000_000
const PRODUCT_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])

type ProductFilter = 'active' | 'archived'

function discountLabel(product: Product) {
  if (product.discountType === 'PERCENT') return `${product.discountValue}% off`
  if (product.discountType === 'AMOUNT') return `${formatPrice(product.discountValue, product.currency)} off`
  return 'No discount'
}

const numericDraftFields = new Set<keyof ProductDraft>(['minOrderQty', 'gstPercent', 'price', 'discountValue'])

function sameDraftNumber(left: string, right: string) {
  const leftNumber = Number(left)
  const rightNumber = Number(right)
  return Number.isFinite(leftNumber) && Number.isFinite(rightNumber) && leftNumber === rightNumber
}

function productDraftChanged(draft: ProductDraft, product: Product) {
  const original = productToDraft(product)
  return (Object.keys(original) as (keyof ProductDraft)[]).some((field) => {
    if (numericDraftFields.has(field)) return !sameDraftNumber(draft[field], original[field])
    return draft[field] !== original[field]
  })
}

const moneyAmount = /^\d{1,10}(\.\d{1,2})?$/
const percentAmount = /^\d{1,3}(\.\d{1,2})?$/

function productDraftReady(draft: ProductDraft) {
  if (!draft.name.trim() || !draft.sku.trim()) return false
  const minOrderQty = Number(draft.minOrderQty)
  if (!Number.isInteger(minOrderQty) || minOrderQty < 1) return false
  if (!percentAmount.test(draft.gstPercent.trim()) || Number(draft.gstPercent) > 100) return false
  if (!moneyAmount.test(draft.price.trim())) return false
  if (draft.discountType === 'NONE') return true
  if (!moneyAmount.test(draft.discountValue.trim())) return false
  const discount = Number(draft.discountValue)
  const price = Number(draft.price)
  if (draft.discountType === 'PERCENT') return discount > 0 && discount <= 100
  return discount > 0 && discount <= price
}

export function ManufacturerProductPanel({
  products,
  query,
  busy,
  token,
  runAction,
  onChanged,
  onOpen,
}: {
  products: Product[]
  query: string
  busy: boolean
  token: string
  runAction: (action: () => Promise<void>) => Promise<void>
  onChanged: (message: string) => Promise<void>
  onOpen: (productId: string) => void
}) {
  const [filter, setFilter] = useState<ProductFilter>('active')
  const [draft, setDraft] = useState<ProductDraft>(emptyProductDraft)
  const [imageFile, setImageFile] = useState<File | null>(null)
  const [formError, setFormError] = useState('')

  const visibleProducts = useMemo(() => {
    const normalized = query.trim().toLowerCase()
    return products.filter((product) => {
      const matchesFilter = filter === 'active' ? product.active : !product.active
      if (!matchesFilter) return false
      if (!normalized) return true
      return `${product.name} ${product.sku} ${product.description} ${product.category} ${product.shortSummary}`.toLowerCase().includes(normalized)
    })
  }, [filter, products, query])

  const productCreateReady = productDraftReady(draft)

  const createProduct = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!productCreateReady) return
    setFormError('')
    await runAction(async () => {
      const created = await api<Product>('/api/admin/products', token, {
        method: 'POST',
        body: JSON.stringify({
          ...draft,
          minOrderQty: Number(draft.minOrderQty),
          discountValue: draft.discountType === 'NONE' ? '0' : draft.discountValue,
        }),
      })
      if (imageFile) {
        const body = new FormData()
        body.append('image', imageFile)
        await api(`/api/admin/products/${encodeURIComponent(created.id)}/image`, token, {
          method: 'POST',
          body,
        })
      }
      setDraft(emptyProductDraft())
      setImageFile(null)
      await onChanged('Product added.')
    })
  }

  return (
    <div className="management-layout">
      <div className="form-card">
        <h3>Add a product</h3>
        <p className="muted small-text">The product price is shared by all dealers assigned to it. Products are archived, not deleted.</p>
        <RequiredLegend />
        <ProductFields
          draft={draft}
          busy={busy}
          imagePreview={null}
          selectedImage={imageFile}
          formError={formError}
          submitLabel="Add product"
          submitDisabled={!productCreateReady}
          onDraftChange={setDraft}
          onImageSelect={(file, error) => {
            setFormError(error)
            if (!error) setImageFile(file)
          }}
          onImageRemove={() => {
            setImageFile(null)
            setFormError('')
          }}
          onSubmit={createProduct}
        />
      </div>
      <div className="list-card">
        <div className="list-title">
          <h3>Products</h3>
          <span className="count-badge">{visibleProducts.length}</span>
        </div>
        <div className="product-status-tabs" role="tablist" aria-label="Product status">
          <button type="button" className={`tab-button${filter === 'active' ? ' active' : ''}`} onClick={() => setFilter('active')}>Active</button>
          <button type="button" className={`tab-button${filter === 'archived' ? ' active' : ''}`} onClick={() => setFilter('archived')}>Archived</button>
        </div>
        {visibleProducts.length === 0 ? (
          <EmptyState
            title={filter === 'archived' ? 'No archived products' : 'No products yet'}
            detail={filter === 'archived' ? 'Archived products can be restored from this list.' : 'Add your first product using the form, then click it to edit details.'}
          />
        ) : (
          <div className="product-list">
            {visibleProducts.map((product) => (
              <button className="product-row product-row-button" type="button" key={product.id} onClick={() => onOpen(product.id)}>
                <div className="product-icon">
                  {product.imageDataUrl ? <img src={product.imageDataUrl} alt="" /> : product.name.slice(0, 1).toUpperCase()}
                </div>
                <div className="product-info">
                  <strong>{product.name}</strong>
                  <span>{product.sku}{product.category ? ` · ${product.category}` : ''}</span>
                  <p>{product.shortSummary || product.description || 'Open to add product details.'}</p>
                </div>
                <div className="product-row-meta">
                  <strong className="price">{formatPrice(product.finalPrice, product.currency)}</strong>
                  <span>{discountLabel(product)}</span>
                  <span className={`status-pill${product.active ? '' : ' archived'}`}>{product.active ? 'Active' : 'Archived'}</span>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

export function ProductDetailWorkspace({
  productId,
  busy,
  error,
  notice,
  token,
  runAction,
  onChanged,
  onBack,
}: {
  productId: string
  busy: boolean
  error: string
  notice: string
  token: string
  runAction: (action: () => Promise<void>) => Promise<void>
  onChanged: (product: Product, message: string) => void
  onBack: () => void
}) {
  const [product, setProduct] = useState<Product | null>(null)
  const [draft, setDraft] = useState<ProductDraft>(emptyProductDraft)
  const [imageFile, setImageFile] = useState<File | null>(null)
  const [removeImage, setRemoveImage] = useState(false)
  const [formError, setFormError] = useState('')
  const [loadError, setLoadError] = useState('')
  const selectedImageUrl = useMemo(() => (imageFile ? URL.createObjectURL(imageFile) : null), [imageFile])

  useEffect(() => {
    return () => {
      if (selectedImageUrl) URL.revokeObjectURL(selectedImageUrl)
    }
  }, [selectedImageUrl])

  useEffect(() => {
    let active = true
    void api<Product>(`/api/admin/products/${encodeURIComponent(productId)}`, token)
      .then((loaded) => {
        if (!active) return
        setProduct(loaded)
        setDraft(productToDraft(loaded))
        setImageFile(null)
        setRemoveImage(false)
        setLoadError('')
      })
      .catch((reason: unknown) => {
        if (active) setLoadError(reason instanceof Error ? reason.message : 'Unable to load product')
      })
    return () => {
      active = false
    }
  }, [productId, token])

  const imagePreview = selectedImageUrl ?? (removeImage ? null : product?.imageDataUrl ?? null)
  const productDirty = Boolean(
    product
    && (
      productDraftChanged(draft, product)
      || imageFile !== null
      || (removeImage && product.hasImage)
    ),
  )

  const saveProduct = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!productDirty || !productDraftReady(draft)) return
    setFormError('')
    await runAction(async () => {
      let nextProduct = await api<Product>(`/api/admin/products/${encodeURIComponent(productId)}`, token, {
        method: 'PUT',
        body: JSON.stringify({
          ...draft,
          minOrderQty: Number(draft.minOrderQty),
          discountValue: draft.discountType === 'NONE' ? '0' : draft.discountValue,
        }),
      })
      if (imageFile) {
        const body = new FormData()
        body.append('image', imageFile)
        nextProduct = await api<Product>(`/api/admin/products/${encodeURIComponent(productId)}/image`, token, {
          method: 'POST',
          body,
        })
      } else if (removeImage && product?.hasImage) {
        nextProduct = await api<Product>(`/api/admin/products/${encodeURIComponent(productId)}/image`, token, {
          method: 'DELETE',
        })
      }
      setProduct(nextProduct)
      setDraft(productToDraft(nextProduct))
      setImageFile(null)
      setRemoveImage(false)
      onChanged(nextProduct, 'Product saved.')
    })
  }

  const setArchived = (archive: boolean) => {
    void runAction(async () => {
      const nextProduct = await api<Product>(
        `/api/admin/products/${encodeURIComponent(productId)}/${archive ? 'archive' : 'unarchive'}`,
        token,
        { method: 'POST' },
      )
      setProduct(nextProduct)
      setDraft(productToDraft(nextProduct))
      onChanged(nextProduct, archive ? 'Product archived.' : 'Product restored.')
    })
  }

  if (loadError) {
    return (
      <>
        <section className="welcome-row">
          <div>
            <p className="eyebrow">PRODUCT</p>
            <h1>Product details</h1>
          </div>
          <button className="button quiet" type="button" onClick={onBack}>Back to catalog</button>
        </section>
        <div className="alert error" role="alert">{loadError}</div>
      </>
    )
  }

  if (!product) {
    return <div className="center-state"><span className="spinner" />Loading product</div>
  }

  return (
    <>
      <section className="welcome-row">
        <div>
          <p className="eyebrow">PRODUCT</p>
          <h1>{product.name}</h1>
          <p className="muted">{product.active ? 'Update product details, image, pricing, and discount.' : 'This product is archived. Restore it to show it to assigned dealers again.'}</p>
        </div>
        <button className="button quiet" type="button" onClick={onBack}>Back to catalog</button>
      </section>

      {error && <div className="alert error" role="alert">{error}</div>}
      {formError && <div className="alert error" role="alert">{formError}</div>}
      {notice && <div className="alert success" role="status">{notice}</div>}

      <section className="panel profile-panel">
        <div className="product-detail-toolbar">
          <span className={`status-pill${product.active ? '' : ' archived'}`}>{product.active ? 'Active' : 'Archived'}</span>
          {product.active ? (
            <button className="button danger-quiet" type="button" disabled={busy} onClick={() => setArchived(true)}>Archive product</button>
          ) : (
            <button className="button primary" type="button" disabled={busy} onClick={() => setArchived(false)}>Unarchive product</button>
          )}
        </div>
        <RequiredLegend />
        <ProductFields
          draft={draft}
          busy={busy}
          imagePreview={imagePreview}
          selectedImage={imageFile}
          formError=""
          submitLabel="Save product"
          submitDisabled={!productDirty || !productDraftReady(draft)}
          onDraftChange={setDraft}
          onImageSelect={(file, error) => {
            setFormError(error)
            if (!error) {
              setRemoveImage(false)
              setImageFile(file)
            }
          }}
          onImageRemove={() => {
            setImageFile(null)
            setRemoveImage(true)
            setFormError('')
          }}
          onSubmit={saveProduct}
        />
      </section>
    </>
  )
}

function ProductFields({
  draft,
  busy,
  imagePreview,
  selectedImage,
  formError,
  submitLabel,
  submitDisabled = false,
  onDraftChange,
  onImageSelect,
  onImageRemove,
  onSubmit,
}: {
  draft: ProductDraft
  busy: boolean
  imagePreview: string | null
  selectedImage: File | null
  formError: string
  submitLabel: string
  submitDisabled?: boolean
  onDraftChange: (draft: ProductDraft) => void
  onImageSelect: (file: File | null, error: string) => void
  onImageRemove: () => void
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
}) {
  const update = (field: keyof ProductDraft, value: string) => {
    onDraftChange({ ...draft, [field]: value })
  }
  const finalPrice = draftFinalPrice(draft)

  const selectImage = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!PRODUCT_IMAGE_TYPES.has(file.type)) {
      onImageSelect(null, 'Use a PNG, JPEG, or WebP image.')
      return
    }
    if (file.size > PRODUCT_IMAGE_MAX_BYTES) {
      onImageSelect(null, 'Product images must be 1 MB or smaller.')
      return
    }
    onImageSelect(file, '')
  }

  return (
    <form className="stack-form product-form" onSubmit={onSubmit}>
      {formError && <div className="alert error" role="alert">{formError}</div>}
      <div className="product-image-card">
        <div className="product-image-preview">
          {imagePreview ? <img src={imagePreview} alt="" /> : <span>No image</span>}
        </div>
        <div>
          <h3>Product image</h3>
          <p className="muted small-text">PNG, JPEG, or WebP up to 1 MB.</p>
          <div className="profile-picture-actions">
            <label className="button quiet profile-upload-button">
              {imagePreview || selectedImage ? 'Change image' : 'Upload image'}
              <input className="visually-hidden" type="file" accept="image/png,image/jpeg,image/webp" onChange={selectImage} />
            </label>
            {(imagePreview || selectedImage) && (
              <button className="button danger-quiet" type="button" disabled={busy} onClick={onImageRemove}>Remove</button>
            )}
          </div>
        </div>
      </div>
      <label><FieldLabel required>Product name</FieldLabel><input value={draft.name} onChange={(event) => update('name', event.target.value)} required maxLength={200} placeholder="Example: Industrial pump" /></label>
      <label><FieldLabel required>SKU / product code</FieldLabel><input value={draft.sku} onChange={(event) => update('sku', event.target.value)} required maxLength={80} placeholder="PMP-100" /></label>
      <label><FieldLabel>Category / product family</FieldLabel><input value={draft.category} onChange={(event) => update('category', event.target.value)} maxLength={120} placeholder="Pumps" /></label>
      <label><FieldLabel>Short summary</FieldLabel><input value={draft.shortSummary} onChange={(event) => update('shortSummary', event.target.value)} maxLength={300} placeholder="One-line summary for the catalog" /></label>
      <label><FieldLabel>Description</FieldLabel><textarea value={draft.description} onChange={(event) => update('description', event.target.value)} rows={3} maxLength={5000} placeholder="Product details for dealers" /></label>
      <div className="product-form-grid">
        <label><FieldLabel>Unit of measure</FieldLabel><input value={draft.unit} onChange={(event) => update('unit', event.target.value)} maxLength={40} placeholder="pcs" /></label>
        <label><FieldLabel required>Minimum order quantity</FieldLabel><input value={draft.minOrderQty} onChange={(event) => update('minOrderQty', event.target.value)} required inputMode="numeric" /></label>
        <label><FieldLabel>HSN code</FieldLabel><input value={draft.hsnCode} onChange={(event) => update('hsnCode', event.target.value)} maxLength={16} placeholder="84137010" /></label>
        <label><FieldLabel required>GST %</FieldLabel><input value={draft.gstPercent} onChange={(event) => update('gstPercent', event.target.value)} required inputMode="decimal" /></label>
      </div>
      <div className="product-form-grid">
        <label><FieldLabel required>Price (INR)</FieldLabel><input value={draft.price} onChange={(event) => update('price', event.target.value)} required inputMode="decimal" placeholder="12500.00" /></label>
        <label><FieldLabel>Discount type</FieldLabel>
          <select
            value={draft.discountType}
            onChange={(event) => {
              const discountType = event.target.value as DiscountType
              onDraftChange({
                ...draft,
                discountType,
                discountValue: discountType === 'NONE' ? '0' : Number(draft.discountValue) === 0 ? '' : draft.discountValue,
              })
            }}
          >
            <option value="NONE">No discount</option>
            <option value="PERCENT">Percent</option>
            <option value="AMOUNT">Amount</option>
          </select>
        </label>
        <label><FieldLabel required={draft.discountType !== 'NONE'}>Discount value</FieldLabel>
          <input
            value={draft.discountType === 'NONE' ? '0' : draft.discountValue}
            onChange={(event) => update('discountValue', event.target.value)}
            disabled={draft.discountType === 'NONE'}
            required={draft.discountType !== 'NONE'}
            inputMode="decimal"
            placeholder={draft.discountType === 'PERCENT' ? '10' : '500.00'}
          />
        </label>
        <label><FieldLabel>Final price</FieldLabel><input value={finalPrice ? formatPrice(finalPrice, draft.currency) : '—'} readOnly disabled /></label>
      </div>
      <button className="button primary" disabled={busy || submitDisabled}>{submitLabel}</button>
    </form>
  )
}

function EmptyState({ title, detail }: { title: string; detail: string }) {
  return <div className="empty-state"><div className="empty-icon">-</div><strong>{title}</strong><p>{detail}</p></div>
}
