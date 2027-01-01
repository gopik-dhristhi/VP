import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react'
import {
  api,
  discountLabel,
  draftFinalPrice,
  emptyProductDraft,
  formatPrice,
  productToDraft,
  type DiscountType,
  type Product,
  type ProductDraft,
} from './api'
import { ProductExportMenu, ProductImportDrawer } from './ProductImportExport'
import { FieldLabel, RequiredLegend } from './RequiredMark'
import { Drawer, EmptyState, Icon, LoadingState, PageHeader, Price, ProductThumb, SearchBox, Segmented, StatusPill } from './ui'

const PRODUCT_IMAGE_MAX_BYTES = 1_000_000
const PRODUCT_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])

type ProductFilter = 'active' | 'archived'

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
  dealerCounts,
  query,
  setQuery,
  busy,
  error,
  alerts,
  token,
  runAction,
  onChanged,
  onImported,
  onOpen,
}: {
  alerts: ReactNode
  products: Product[]
  dealerCounts: Map<string, number>
  query: string
  setQuery: (value: string) => void
  error: string
  busy: boolean
  token: string
  runAction: (action: () => Promise<void>) => Promise<void>
  onChanged: (message: string) => Promise<void>
  onImported: (message: string) => Promise<void>
  onOpen: (productId: string) => void
}) {
  const [filter, setFilter] = useState<ProductFilter>('active')
  const [importing, setImporting] = useState(false)
  const [draft, setDraft] = useState<ProductDraft>(emptyProductDraft)
  const [imageFile, setImageFile] = useState<File | null>(null)
  const [formError, setFormError] = useState('')
  const [creating, setCreating] = useState(false)
  const [submitted, setSubmitted] = useState(false)

  const activeCount = products.filter((product) => product.active).length

  const visibleProducts = useMemo(() => {
    const normalized = query.trim().toLowerCase()
    return products.filter((product) => {
      const matchesFilter = filter === 'active' ? product.active : !product.active
      if (!matchesFilter) return false
      if (!normalized) return true
      return `${product.name} ${product.sku} ${product.description} ${product.category} ${product.shortSummary}`.toLowerCase().includes(normalized)
    }).sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))
  }, [filter, products, query])

  const productCreateReady = productDraftReady(draft)

  const createProduct = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!productCreateReady) return
    setFormError('')
    setSubmitted(true)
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
      setCreating(false)
      setSubmitted(false)
      setFilter('active')
      await onChanged('Product added.')
    })
  }

  const openCreate = () => {
    setSubmitted(false)
    setCreating(true)
  }
  const searching = query.trim() !== ''

  return (
    <>
      <PageHeader
        title="Products"
        description="Manage the products, catalog prices, and discounts your dealers see."
        actions={(
          <>
            <ProductExportMenu products={products} />
            <button className="button quiet" type="button" onClick={() => setImporting(true)}><Icon name="upload" size={16} />Import</button>
            <button className="button primary" type="button" onClick={openCreate}><Icon name="plus" size={16} />Add product</button>
          </>
        )}
      />
      {!creating && !importing && alerts}
      <div className="toolbar">
        <Segmented
          label="Product status"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'active', label: 'Active', count: activeCount },
            { value: 'archived', label: 'Archived', count: products.length - activeCount },
          ]}
        />
        <SearchBox value={query} onChange={setQuery} label="Search products" placeholder="Search by name, SKU, or category" />
      </div>

      {visibleProducts.length === 0 ? (
        searching ? (
          <EmptyState icon="search" title="No matching products" detail="Try another product name, SKU, or category." />
        ) : filter === 'archived' ? (
          <EmptyState title="No archived products" detail="Archived products can be restored from this list." />
        ) : (
          <EmptyState
            title="No products yet"
            detail="Add your first product, then open it to edit its details."
            action={<button className="button primary" type="button" onClick={openCreate}><Icon name="plus" size={16} />Add product</button>}
          />
        )
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Product</th>
                <th scope="col" className="hide-md">Category</th>
                <th scope="col" className="hide-sm">Discount</th>
                <th scope="col" className="hide-md">Dealers</th>
                <th scope="col" className="num">Price</th>
                <th scope="col" className="row-go"><span className="visually-hidden">Open</span></th>
              </tr>
            </thead>
            <tbody>
              {visibleProducts.map((product) => {
                const discount = discountLabel(product)
                const summary = product.shortSummary || product.description
                return (
                  <tr key={product.id} className="clickable-row" onClick={() => onOpen(product.id)}>
                    <td>
                      <div className="entity">
                        <ProductThumb name={product.name} imageDataUrl={product.imageDataUrl} />
                        <div className="product-info">
                          <button className="row-link" type="button" onClick={(event) => { event.stopPropagation(); onOpen(product.id) }}>{product.name}</button>
                          <span><span className="sku">{product.sku}</span>{summary && <span className="row-summary"> · {summary}</span>}</span>
                        </div>
                      </div>
                    </td>
                    <td className="hide-md">{product.category ? <span className="chip">{product.category}</span> : <span className="faint">—</span>}</td>
                    <td className="hide-sm">{discount ? <span className="discount-pill">{discount}</span> : <span className="faint">None</span>}</td>
                    <td className="hide-md">{dealerCounts.get(product.id) ?? 0}</td>
                    <td className="num"><Price product={product} /></td>
                    <td className="row-go"><Icon name="right" size={16} /></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <Drawer
        open={creating}
        title="Add a product"
        description="This catalog price is the default. You can set a different price for each dealer."
        error={submitted ? error : ''}
        onClose={() => setCreating(false)}
      >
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
          onImageSelect={(file, imageError) => {
            setFormError(imageError)
            if (!imageError) setImageFile(file)
          }}
          onImageRemove={() => {
            setImageFile(null)
            setFormError('')
          }}
          onSubmit={createProduct}
        />
      </Drawer>

      <ProductImportDrawer
        open={importing}
        busy={busy}
        error={error}
        token={token}
        runAction={runAction}
        onClose={() => setImporting(false)}
        onImported={onImported}
      />
    </>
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

  const back = { label: 'Products', onClick: onBack }

  if (loadError) {
    return (
      <>
        <PageHeader title="Product details" back={back} />
        <div className="alert error" role="alert">{loadError}</div>
      </>
    )
  }

  if (!product) return <LoadingState label="Loading product" />

  return (
    <>
      <PageHeader
        title={product.name}
        back={back}
        badge={<StatusPill active={product.active} inactiveLabel="Archived" />}
        description={product.active ? 'Update product details, image, pricing, and discount.' : 'This product is archived. Restore it to show it to assigned dealers again.'}
        actions={product.active ? (
          <button className="button danger-quiet" type="button" disabled={busy} onClick={() => setArchived(true)}>Archive product</button>
        ) : (
          <button className="button primary" type="button" disabled={busy} onClick={() => setArchived(false)}>Unarchive product</button>
        )}
      />

      {error && <div className="alert error" role="alert">{error}</div>}
      {formError && <div className="alert error" role="alert">{formError}</div>}
      {notice && <div className="alert success" role="status">{notice}</div>}

      <RequiredLegend />
      <ProductFields
        layout="page"
        draft={draft}
        busy={busy}
        imagePreview={imagePreview}
        selectedImage={imageFile}
        formError=""
        submitLabel="Save product"
        submitDisabled={!productDirty || !productDraftReady(draft)}
        onDraftChange={setDraft}
        onImageSelect={(file, imageError) => {
          setFormError(imageError)
          if (!imageError) {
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
    </>
  )
}

function ProductFields({
  layout = 'drawer',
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
  layout?: 'drawer' | 'page'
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

  const selectedImageUrl = useMemo(() => (selectedImage && !imagePreview ? URL.createObjectURL(selectedImage) : null), [selectedImage, imagePreview])
  useEffect(() => () => { if (selectedImageUrl) URL.revokeObjectURL(selectedImageUrl) }, [selectedImageUrl])
  const shownImage = imagePreview ?? selectedImageUrl

  return (
    <form className={`stack-form product-form product-form-${layout}`} onSubmit={onSubmit}>
      {formError && <div className="alert error" role="alert">{formError}</div>}
      <div className="product-form-main">
        <fieldset className="form-section">
          <legend>Basic details</legend>
          <div className="form-grid">
            <label className="span-2"><FieldLabel required>Product name</FieldLabel><input value={draft.name} onChange={(event) => update('name', event.target.value)} required maxLength={200} placeholder="Industrial pump" /></label>
            <label><FieldLabel required>SKU / product code</FieldLabel><input value={draft.sku} onChange={(event) => update('sku', event.target.value)} required maxLength={80} placeholder="PMP-100" /></label>
            <label><FieldLabel>Category / product family</FieldLabel><input value={draft.category} onChange={(event) => update('category', event.target.value)} maxLength={120} placeholder="Pumps" /></label>
            <label className="span-2"><FieldLabel>Short summary</FieldLabel><input value={draft.shortSummary} onChange={(event) => update('shortSummary', event.target.value)} maxLength={300} placeholder="One-line summary for the catalog" /></label>
            <label className="span-2"><FieldLabel>Description</FieldLabel><textarea value={draft.description} onChange={(event) => update('description', event.target.value)} rows={4} maxLength={5000} placeholder="Product details for dealers" /></label>
          </div>
        </fieldset>

        <fieldset className="form-section">
          <legend>Pricing</legend>
          <div className="form-grid">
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
        </fieldset>

        <fieldset className="form-section">
          <legend>Ordering and tax</legend>
          <div className="form-grid">
            <label><FieldLabel>Unit of measure</FieldLabel><input value={draft.unit} onChange={(event) => update('unit', event.target.value)} maxLength={40} placeholder="pcs" /></label>
            <label><FieldLabel required>Minimum order quantity</FieldLabel><input value={draft.minOrderQty} onChange={(event) => update('minOrderQty', event.target.value)} required inputMode="numeric" /></label>
            <label><FieldLabel>HSN code</FieldLabel><input value={draft.hsnCode} onChange={(event) => update('hsnCode', event.target.value)} maxLength={16} placeholder="84137010" /></label>
            <label><FieldLabel required>GST %</FieldLabel><input value={draft.gstPercent} onChange={(event) => update('gstPercent', event.target.value)} required inputMode="decimal" /></label>
          </div>
        </fieldset>
      </div>

      <aside className="product-form-side">
        <div className="product-image-card">
          <h3>Product image</h3>
          <div className={`product-image-preview${shownImage ? ' has-image' : ''}`}>
            {shownImage ? <img src={shownImage} alt="" /> : <span><Icon name="image" size={24} />No image</span>}
          </div>
          <p className="muted small-text">PNG, JPEG, or WebP up to 1 MB.</p>
          <div className="profile-picture-actions">
            <label className="button quiet profile-upload-button">
              {shownImage ? 'Change image' : 'Upload image'}
              <input className="visually-hidden" type="file" accept="image/png,image/jpeg,image/webp" onChange={selectImage} />
            </label>
            {shownImage && (
              <button className="button danger-quiet" type="button" disabled={busy} onClick={onImageRemove}>Remove</button>
            )}
          </div>
        </div>
      </aside>

      <div className="form-footer">
        <button className="button primary" disabled={busy || submitDisabled}>{submitLabel}</button>
      </div>
    </form>
  )
}
