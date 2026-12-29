import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type FormEvent } from 'react'
import type { User } from 'oidc-client-ts'
import { api, formatPrice, type Assignment, type Dealer, type Principal, type Product } from './api'
import { authManager } from './auth'
import './App.css'

type AdminData = {
  products: Product[]
  dealers: Dealer[]
  assignments: Assignment[]
}

function App() {
  const [user, setUser] = useState<User | null>(null)
  const [principal, setPrincipal] = useState<Principal | null>(null)
  const [data, setData] = useState<AdminData>({ products: [], dealers: [], assignments: [] })
  const [dealerProducts, setDealerProducts] = useState<Product[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [query, setQuery] = useState('')
  const initializationRef = useRef<Promise<User | null> | null>(null)

  useEffect(() => {
    let active = true
    if (!initializationRef.current) {
      initializationRef.current = (async () => {
        if (window.location.search.includes('code=')) {
          await authManager.signinRedirectCallback()
          window.history.replaceState({}, document.title, window.location.pathname)
        }
        return authManager.getUser()
      })()
    }
    void initializationRef.current
      .then((currentUser) => {
        if (active) setUser(currentUser)
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : 'Sign-in could not be completed')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  const loadData = useCallback(async (currentUser: User) => {
    const currentPrincipal = await api<Principal>('/api/me', currentUser.access_token)
    setPrincipal(currentPrincipal)
    if (currentPrincipal.role === 'manufacturer') {
      const [products, dealers, assignments] = await Promise.all([
        api<Product[]>('/api/admin/products', currentUser.access_token),
        api<Dealer[]>('/api/admin/dealers', currentUser.access_token),
        api<Assignment[]>('/api/admin/assignments', currentUser.access_token),
      ])
      setData({ products, dealers, assignments })
    } else {
      setDealerProducts(await api<Product[]>('/api/catalog', currentUser.access_token))
    }
  }, [])

  const reportLoadError = useEffectEvent((reason: unknown) => {
    setError(reason instanceof Error ? reason.message : 'Unable to load catalog data')
  })

  useEffect(() => {
    if (!user) return
    let active = true
    void loadData(user).catch((reason: unknown) => {
      if (active) reportLoadError(reason)
    })
    return () => {
      active = false
    }
  }, [user, loadData])

  const refresh = async () => {
    if (!user) return
    await loadData(user)
    setNotice('Changes saved.')
    window.setTimeout(() => setNotice(''), 3000)
  }

  const runAction = async (action: () => Promise<void>) => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await action()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The requested action failed')
    } finally {
      setBusy(false)
    }
  }

  const signIn = () => {
    setError('')
    return authManager.signinRedirect()
  }

  if (loading) {
    return <main className="center-state"><span className="spinner" />Loading Dealer Catalog</main>
  }

  if (!user) {
    return (
      <main className="login-page">
        <div className="login-card">
          <div className="brand-mark">DC</div>
          <p className="eyebrow">DEALER CATALOG</p>
          <h1>Product information, in one place.</h1>
          <p className="muted">Sign in to manage your catalog or view products assigned to your dealer account.</p>
          {error && <div className="alert error">{error}</div>}
          <button className="button primary full-width" onClick={() => void signIn()}>Continue with Keycloak</button>
          <p className="login-footnote">Secure sign-in powered by Keycloak</p>
        </div>
      </main>
    )
  }

  if (!principal) {
    return <main className="center-state"><div className="alert error">{error || 'Account access is not configured.'}</div></main>
  }

  const firstName = user.profile.given_name?.trim()
    || user.profile.name?.trim().split(/\s+/)[0]
    || user.profile.preferred_username?.trim().split(/[@\s]/)[0]
    || user.profile.email?.split('@')[0]
    || 'Account'
  const initials = firstName.charAt(0).toLocaleUpperCase()
  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Dealer Catalog home">
          <span className="brand-mark small">DC</span>
          <span>Dealer Catalog</span>
        </a>
        <details className="account-menu">
          <summary
            className="account-menu-trigger"
            aria-label={`Open ${firstName}'s account menu`}
          >
            <span className="account-menu-avatar" aria-hidden="true">{initials}</span>
            <span className="visually-hidden">{firstName}</span>
            <span className="account-menu-chevron" aria-hidden="true">⌄</span>
          </summary>
          <div className="account-menu-panel">
            <div className="account-menu-row">
              <span>Role</span>
              <strong>{principal.role === 'manufacturer' ? 'Manufacturer' : 'Dealer'}</strong>
            </div>
            {principal.role === 'dealer' && (
              <>
                <div className="account-menu-row">
                  <span>Dealer</span>
                  <strong>{principal.dealerName ?? 'Dealer name unavailable'}</strong>
                </div>
                <div className="account-menu-row">
                  <span>Dealer ID</span>
                  <strong>{principal.dealerCode ?? 'Dealer ID unavailable'}</strong>
                </div>
              </>
            )}
            <div className="account-menu-options" aria-label="Account options">
              <button className="account-menu-option" disabled>My Profile</button>
              <button className="account-menu-option" disabled>Help &amp; Support</button>
            </div>
            <button className="button quiet account-menu-signout" onClick={() => void authManager.signoutRedirect()}>
              Sign Out
            </button>
          </div>
        </details>
      </header>

      <main className="workspace">
        <section className="welcome-row">
          <div>
            <p className="eyebrow">{principal.role === 'manufacturer' ? 'MANUFACTURER WORKSPACE' : 'YOUR CATALOG'}</p>
            <h1>{principal.role === 'manufacturer' ? 'Catalog overview' : 'Products for your business'}</h1>
            <p className="muted">
              {principal.role === 'manufacturer'
                ? 'Manage products, dealer accounts, and product access.'
                : 'Browse products and prices assigned to your dealer account.'}
            </p>
          </div>
          <span className="online-indicator"><i /> Online catalog</span>
        </section>

        {error && <div className="alert error" role="alert">{error}</div>}
        {notice && <div className="alert success" role="status">{notice}</div>}

        {principal.role === 'manufacturer' ? (
          <ManufacturerWorkspace
            data={data}
            query={query}
            busy={busy}
            setQuery={setQuery}
            runAction={runAction}
            refresh={refresh}
            token={user.access_token}
          />
        ) : (
          <DealerWorkspace products={dealerProducts} query={query} setQuery={setQuery} />
        )}
      </main>
      <footer className="footer">Catalog data is provided by your manufacturer. Prices shown are informational.</footer>
    </div>
  )
}

function ManufacturerWorkspace({
  data,
  query,
  busy,
  setQuery,
  runAction,
  refresh,
  token,
}: {
  data: AdminData
  query: string
  busy: boolean
  setQuery: (value: string) => void
  runAction: (action: () => Promise<void>) => Promise<void>
  refresh: () => Promise<void>
  token: string
}) {
  const [section, setSection] = useState<'products' | 'dealers' | 'assignments'>('products')
  const visibleProducts = useMemo(() => filterProducts(data.products, query), [data.products, query])
  const visibleDealers = useMemo(
    () => data.dealers.filter((dealer) => `${dealer.name} ${dealer.code}`.toLowerCase().includes(query.toLowerCase())),
    [data.dealers, query],
  )

  const createProduct = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const formData = new FormData(form)
    await runAction(async () => {
      await api('/api/admin/products', token, {
        method: 'POST',
        body: JSON.stringify({
          sku: formData.get('sku'),
          name: formData.get('name'),
          description: formData.get('description'),
          price: formData.get('price'),
          currency: 'INR',
        }),
      })
      form.reset()
      await refresh()
    })
  }

  const createDealer = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const formData = new FormData(form)
    await runAction(async () => {
      await api('/api/admin/dealers', token, {
        method: 'POST',
        body: JSON.stringify({ code: formData.get('code'), name: formData.get('name') }),
      })
      form.reset()
      await refresh()
    })
  }

  const assignProduct = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const formData = new FormData(form)
    await runAction(async () => {
      await api('/api/admin/assignments', token, {
        method: 'POST',
        body: JSON.stringify({ dealerId: formData.get('dealerId'), productId: formData.get('productId') }),
      })
      await refresh()
    })
  }

  const removeAssignment = (dealerId: string, productId: string) => {
    void runAction(async () => {
      await api(`/api/admin/assignments/${encodeURIComponent(dealerId)}/${encodeURIComponent(productId)}`, token, {
        method: 'DELETE',
      })
      await refresh()
    })
  }

  return (
    <>
      <section className="stat-grid" aria-label="Catalog summary">
        <StatCard label="Active products" value={data.products.length} icon="P" />
        <StatCard label="Dealer accounts" value={data.dealers.length} icon="D" />
        <StatCard label="Product assignments" value={data.assignments.length} icon="A" />
      </section>

      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Manage your catalog</h2>
            <p className="muted">Changes apply only to your manufacturer workspace.</p>
          </div>
          <label className="search-box">
            <span className="visually-hidden">Search current section</span>
            <span aria-hidden="true">⌕</span>
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search..." />
          </label>
        </div>

        <div className="tabs" role="tablist" aria-label="Catalog management">
          <TabButton active={section === 'products'} onClick={() => setSection('products')}>Products</TabButton>
          <TabButton active={section === 'dealers'} onClick={() => setSection('dealers')}>Dealers</TabButton>
          <TabButton active={section === 'assignments'} onClick={() => setSection('assignments')}>Assignments</TabButton>
        </div>

        {section === 'products' && (
          <div className="management-layout">
            <div className="form-card">
              <h3>Add a product</h3>
              <p className="muted small-text">The product price is shared by all dealers assigned to it.</p>
              <form className="stack-form" onSubmit={(event) => void createProduct(event)}>
                <label>Product name<input name="name" required maxLength={200} placeholder="Example: Industrial pump" /></label>
                <label>SKU / product code<input name="sku" required maxLength={80} placeholder="PMP-100" /></label>
                <label>Price (INR)<input name="price" required inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" placeholder="12500.00" /></label>
                <label>Description<textarea name="description" rows={3} maxLength={5000} placeholder="Product details for dealers" /></label>
                <button className="button primary" disabled={busy}>Add product</button>
              </form>
            </div>
            <div className="list-card">
              <div className="list-title"><h3>Products</h3><span className="count-badge">{visibleProducts.length}</span></div>
              {visibleProducts.length === 0 ? <EmptyState title="No products yet" detail="Add your first product using the form." /> : (
                <div className="product-list">
                  {visibleProducts.map((product) => (
                    <article className="product-row" key={product.id}>
                      <div className="product-icon">P</div>
                      <div className="product-info"><strong>{product.name}</strong><span>{product.sku}</span>{product.description && <p>{product.description}</p>}</div>
                      <strong className="price">{formatPrice(product.price, product.currency)}</strong>
                    </article>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {section === 'dealers' && (
          <div className="management-layout">
            <div className="form-card">
              <h3>Create a dealer account</h3>
              <p className="muted small-text">Create the dealer record, then provision its login in Keycloak.</p>
              <form className="stack-form" onSubmit={(event) => void createDealer(event)}>
                <label>Dealer name<input name="name" required maxLength={200} placeholder="Example: Northside Distributors" /></label>
                <label>Dealer code<input name="code" required maxLength={80} placeholder="DLR-001" /></label>
                <button className="button primary" disabled={busy}>Create dealer</button>
              </form>
            </div>
            <div className="list-card">
              <div className="list-title"><h3>Dealers</h3><span className="count-badge">{visibleDealers.length}</span></div>
              {visibleDealers.length === 0 ? <EmptyState title="No dealers yet" detail="New dealer accounts will appear here." /> : (
                <div className="dealer-list">
                  {visibleDealers.map((dealer) => (
                    <article className="dealer-row" key={dealer.id}>
                      <div className="avatar">{dealer.name.slice(0, 1).toUpperCase()}</div>
                      <div className="product-info"><strong>{dealer.name}</strong><span>{dealer.code}</span><span className="dealer-id">Keycloak dealer_id: {dealer.id}</span></div>
                      <span className="status-pill">Active</span>
                    </article>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {section === 'assignments' && (
          <div className="assignment-layout">
            <div className="form-card assignment-form">
              <h3>Assign a product</h3>
              <p className="muted small-text">Only assigned products and their shared price appear in a dealer catalog.</p>
              {data.dealers.length === 0 || data.products.length === 0 ? (
                <EmptyState title="Add a dealer and product first" detail="Assignments require both records." />
              ) : (
                <form className="stack-form" onSubmit={(event) => void assignProduct(event)}>
                  <label>Dealer<select name="dealerId" required defaultValue=""><option value="" disabled>Select dealer</option>{data.dealers.map((dealer) => <option key={dealer.id} value={dealer.id}>{dealer.name} ({dealer.code})</option>)}</select></label>
                  <label>Product<select name="productId" required defaultValue=""><option value="" disabled>Select product</option>{data.products.map((product) => <option key={product.id} value={product.id}>{product.name} - {formatPrice(product.price, product.currency)}</option>)}</select></label>
                  <button className="button primary" disabled={busy}>Assign product</button>
                </form>
              )}
            </div>
            <div className="list-card">
              <div className="list-title"><h3>Current assignments</h3><span className="count-badge">{data.assignments.length}</span></div>
              {data.assignments.length === 0 ? <EmptyState title="No assignments yet" detail="Assign products to give dealers access to them." /> : (
                <div className="assignment-list">
                  {data.assignments.map((assignment) => (
                    <article className="assignment-row" key={`${assignment.dealerId}:${assignment.productId}`}>
                      <div className="product-info"><strong>{assignment.product.name}</strong><span>{assignment.product.sku} · {assignment.dealer.name}</span></div>
                      <strong className="price">{formatPrice(assignment.product.price, assignment.product.currency)}</strong>
                      <button className="button danger-quiet" onClick={() => removeAssignment(assignment.dealerId, assignment.productId)} disabled={busy} aria-label={`Remove ${assignment.product.name} from ${assignment.dealer.name}`}>Remove</button>
                    </article>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </section>
    </>
  )
}

function DealerWorkspace({
  products,
  query,
  setQuery,
}: {
  products: Product[]
  query: string
  setQuery: (value: string) => void
}) {
  const visibleProducts = useMemo(() => filterProducts(products, query), [products, query])
  return (
    <>
      <section className="stat-grid dealer-stats">
        <StatCard label="Products available" value={products.length} icon="P" />
        <StatCard label="Access" value="Assigned" icon="✓" />
      </section>
      <section className="panel">
        <div className="panel-heading dealer-panel-heading">
          <div><h2>Your assigned products</h2><p className="muted">Prices are set by your manufacturer.</p></div>
          <label className="search-box"><span className="visually-hidden">Search products</span><span aria-hidden="true">⌕</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search products..." /></label>
        </div>
        {visibleProducts.length === 0 ? (
          <EmptyState title={products.length ? 'No matching products' : 'Your catalog is empty'} detail={products.length ? 'Try another product name or code.' : 'Your manufacturer has not assigned products to your dealer account yet.'} />
        ) : (
          <div className="dealer-product-grid">
            {visibleProducts.map((product) => (
              <article className="dealer-product-card" key={product.id}>
                <div className="catalog-placeholder">PRODUCT</div>
                <div className="dealer-product-body">
                  <span className="sku-label">{product.sku}</span>
                  <h3>{product.name}</h3>
                  <p>{product.description || 'Product details are available from your manufacturer.'}</p>
                  <div className="dealer-price-row"><span>Catalog price</span><strong>{formatPrice(product.price, product.currency)}</strong></div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </>
  )
}

function filterProducts(products: Product[], query: string) {
  const normalized = query.trim().toLowerCase()
  if (!normalized) return products
  return products.filter((product) => `${product.name} ${product.sku} ${product.description}`.toLowerCase().includes(normalized))
}

function StatCard({ label, value, icon }: { label: string; value: string | number; icon: string }) {
  return <article className="stat-card"><span className="stat-icon">{icon}</span><div><span className="stat-label">{label}</span><strong>{value}</strong></div></article>
}

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: string }) {
  return <button className={`tab-button${active ? ' active' : ''}`} role="tab" aria-selected={active} onClick={onClick}>{children}</button>
}

function EmptyState({ title, detail }: { title: string; detail: string }) {
  return <div className="empty-state"><div className="empty-icon">-</div><strong>{title}</strong><p>{detail}</p></div>
}

export default App
