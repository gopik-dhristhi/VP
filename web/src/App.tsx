import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import type { User } from 'oidc-client-ts'
import { api, formatPrice, type AccountProfile, type Assignment, type CatalogProduct, type Dealer, type DealerDetail, type Principal, type Product } from './api'
import { authManager } from './auth'
import { CartPanel, ProductOrderControls } from './DealerCart'
import { MAX_ORDER_LINES, readCart, summarizeCart, writeCart, type Cart } from './cart'
import { OrdersPanel } from './Orders'
import { useOrders } from './useOrders'
import { ManufacturerProductPanel, ProductDetailWorkspace } from './ManufacturerProducts'
import { FieldLabel, RequiredLegend } from './RequiredMark'
import { applyTheme, getPreferredTheme, persistTheme, type Theme } from './theme'
import './App.css'

const PROFILE_PICTURE_MAX_BYTES = 1_000_000
const PROFILE_PICTURE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])

type AdminData = {
  products: Product[]
  dealers: Dealer[]
  assignments: Assignment[]
}

function App() {
  const [user, setUser] = useState<User | null>(null)
  const [principal, setPrincipal] = useState<Principal | null>(null)
  const [profile, setProfile] = useState<AccountProfile | null>(null)
  const [data, setData] = useState<AdminData>({ products: [], dealers: [], assignments: [] })
  const [dealerProducts, setDealerProducts] = useState<CatalogProduct[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [query, setQuery] = useState('')
  const [view, setView] = useState<'catalog' | 'profile' | 'product' | 'dealer'>('catalog')
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null)
  const [selectedDealerId, setSelectedDealerId] = useState<string | null>(null)
  const initializationRef = useRef<Promise<User | null> | null>(null)
  const accountMenuRef = useRef<HTMLDetailsElement>(null)
  const [theme, setTheme] = useState<Theme>(() => getPreferredTheme())

  useEffect(() => {
    applyTheme(theme)
  }, [theme])

  const toggleTheme = () => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark'
    persistTheme(nextTheme)
    setTheme(nextTheme)
  }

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
    const [currentPrincipal, currentProfile] = await Promise.all([
      api<Principal>('/api/me', currentUser.access_token),
      api<AccountProfile>('/api/me/profile', currentUser.access_token),
    ])
    setPrincipal(currentPrincipal)
    setProfile(currentProfile)
    if (currentPrincipal.role === 'manufacturer') {
      const [products, dealers, assignments] = await Promise.all([
        api<Product[]>('/api/admin/products', currentUser.access_token),
        api<Dealer[]>('/api/admin/dealers', currentUser.access_token),
        api<Assignment[]>('/api/admin/assignments', currentUser.access_token),
      ])
      setData({ products, dealers, assignments })
    } else if (currentPrincipal.dealerActive === false) {
      setDealerProducts([])
    } else {
      setDealerProducts(await api<CatalogProduct[]>('/api/catalog', currentUser.access_token))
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
    return (
      <main className="center-state">
        <div className="center-theme"><ThemeToggle theme={theme} onToggle={toggleTheme} /></div>
        <span className="spinner" />
        Loading Dealer Catalog
      </main>
    )
  }

  if (!user) {
    return (
      <main className="login-page">
        <div className="login-theme"><ThemeToggle theme={theme} onToggle={toggleTheme} /></div>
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
    return (
      <main className="center-state">
        <div className="center-theme"><ThemeToggle theme={theme} onToggle={toggleTheme} /></div>
        <div className="alert error">{error || 'Account access is not configured.'}</div>
      </main>
    )
  }

  const username = profile?.username.trim()
    || user.profile.preferred_username?.trim()
    || user.profile.email?.split('@')[0]
    || 'Account'
  const welcomeName = profile?.nickname.trim() || username
  const firstName = profile?.firstName.trim()
    || user.profile.given_name?.trim()
    || user.profile.name?.trim().split(/\s+/)[0]
    || welcomeName
  const initials = (welcomeName || firstName).charAt(0).toLocaleUpperCase()
  const closeAccountMenu = () => accountMenuRef.current?.removeAttribute('open')
  return (
    <div className="app-shell">
      <header className="topbar">
        <a
          className="brand"
          href="/"
          aria-label="Dealer Catalog home"
          onClick={(event) => {
            event.preventDefault()
            setView('catalog')
            setSelectedProductId(null)
            setSelectedDealerId(null)
            setError('')
            setNotice('')
          }}
        >
          <span className="brand-mark small">DC</span>
          <span className="brand-copy">
            <span>Dealer Catalog</span>
            <span className="brand-welcome">Welcome {welcomeName}</span>
          </span>
        </a>
        <div className="topbar-actions">
        <ThemeToggle theme={theme} onToggle={toggleTheme} />
        <details className="account-menu" ref={accountMenuRef}>
          <summary
            className="account-menu-trigger"
            aria-label={`Open ${welcomeName}'s account menu`}
          >
            <ProfileAvatar pictureDataUrl={profile?.pictureDataUrl ?? null} initials={initials} />
            <span className="visually-hidden">{welcomeName}</span>
            <span className="account-menu-chevron" aria-hidden="true">⌄</span>
          </summary>
          <div className="account-menu-panel">
            <div className="account-menu-row">
              <span>Signed in as</span>
              <strong>{welcomeName}</strong>
            </div>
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
              <button
                className="account-menu-option"
                onClick={() => {
                  closeAccountMenu()
                  setView('profile')
                  setError('')
                  setNotice('')
                }}
              >
                My Profile
              </button>
              <button className="account-menu-option" disabled>Help &amp; Support</button>
            </div>
            <button className="button quiet account-menu-signout" onClick={() => void authManager.signoutRedirect()}>
              Sign Out
            </button>
          </div>
        </details>
        </div>
      </header>

      <main className="workspace">
        {view === 'profile' ? (
          <ProfileWorkspace
            key={`${profile?.username ?? ''}:${profile?.firstName ?? ''}:${profile?.lastName ?? ''}:${profile?.nickname ?? ''}:${profile?.email ?? ''}:${profile?.pictureDataUrl ?? ''}`}
            profile={profile}
            busy={busy}
            error={error}
            notice={notice}
            token={user.access_token}
            runAction={runAction}
            onSaved={(nextProfile, message) => {
              setProfile(nextProfile)
              setNotice(message)
              window.setTimeout(() => setNotice(''), 3000)
            }}
            onBack={() => {
              setView('catalog')
              setError('')
              setNotice('')
            }}
          />
        ) : view === 'dealer' && selectedDealerId && principal.role === 'manufacturer' ? (
          <DealerDetailWorkspace
            key={selectedDealerId}
            dealerId={selectedDealerId}
            busy={busy}
            error={error}
            notice={notice}
            token={user.access_token}
            runAction={runAction}
            onChanged={(message) => {
              void loadData(user).catch((reason: unknown) => {
                setError(reason instanceof Error ? reason.message : 'Unable to load catalog data')
              })
              setNotice(message)
              window.setTimeout(() => setNotice(''), 3000)
            }}
            onBack={() => {
              setView('catalog')
              setSelectedDealerId(null)
              setError('')
              setNotice('')
            }}
          />
        ) : view === 'product' && selectedProductId && principal.role === 'manufacturer' ? (
          <ProductDetailWorkspace
            key={selectedProductId}
            productId={selectedProductId}
            busy={busy}
            error={error}
            notice={notice}
            token={user.access_token}
            runAction={runAction}
            onChanged={(_product, message) => {
              void loadData(user).catch((reason: unknown) => {
                setError(reason instanceof Error ? reason.message : 'Unable to load catalog data')
              })
              setNotice(message)
              window.setTimeout(() => setNotice(''), 3000)
            }}
            onBack={() => {
              setView('catalog')
              setSelectedProductId(null)
              setError('')
              setNotice('')
            }}
          />
        ) : (
          <>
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
                onOpenProduct={(productId) => {
                  setSelectedProductId(productId)
                  setView('product')
                  setError('')
                  setNotice('')
                }}
                onOpenDealer={(dealerId) => {
                  setSelectedDealerId(dealerId)
                  setView('dealer')
                  setError('')
                  setNotice('')
                }}
              />
            ) : principal.dealerActive === false ? (
              <section className="panel">
                <EmptyState title="Dealer account disabled" detail="Your manufacturer has disabled this dealer account. Contact them to restore catalog access." />
              </section>
            ) : (
              <DealerWorkspace
                products={dealerProducts}
                query={query}
                setQuery={setQuery}
                token={user.access_token}
                cartKey={`dealer-cart:${principal.tenantId}:${principal.dealerId ?? ''}`}
                dealerName={principal.dealerName ?? ''}
                onRefreshCatalog={async () => {
                  setDealerProducts(await api<CatalogProduct[]>('/api/catalog', user.access_token))
                }}
              />
            )}
          </>
        )}
      </main>
      <footer className="footer">Catalog data is provided by your manufacturer. Orders are subject to manufacturer confirmation.</footer>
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
  onOpenProduct,
  onOpenDealer,
}: {
  data: AdminData
  query: string
  busy: boolean
  setQuery: (value: string) => void
  runAction: (action: () => Promise<void>) => Promise<void>
  refresh: () => Promise<void>
  token: string
  onOpenProduct: (productId: string) => void
  onOpenDealer: (dealerId: string) => void
}) {
  const [section, setSection] = useState<'products' | 'dealers' | 'assignments' | 'orders'>('products')
  const { orders, loadError: ordersError, reload: reloadOrders } = useOrders('/api/admin/orders', token)
  const newOrderCount = orders?.filter((order) => order.status === 'SUBMITTED').length ?? 0
  const [dealerFilter, setDealerFilter] = useState<'active' | 'disabled'>('active')
  const [assignmentDealerId, setAssignmentDealerId] = useState('')
  const [dealerName, setDealerName] = useState('')
  const [dealerCode, setDealerCode] = useState('')
  const [draftProductIds, setDraftProductIds] = useState<string[] | null>(null)
  const [productMenuOpen, setProductMenuOpen] = useState(false)
  const [productSearch, setProductSearch] = useState('')
  const productMenuRef = useRef<HTMLDivElement>(null)
  const activeProducts = useMemo(() => data.products.filter((product) => product.active), [data.products])
  const activeDealers = useMemo(() => data.dealers.filter((dealer) => dealer.active), [data.dealers])
  const visibleDealers = useMemo(
    () => data.dealers.filter((dealer) => {
      const matchesFilter = dealerFilter === 'active' ? dealer.active : !dealer.active
      if (!matchesFilter) return false
      return `${dealer.name} ${dealer.code}`.toLowerCase().includes(query.toLowerCase())
    }),
    [data.dealers, dealerFilter, query],
  )
  const selectedDealerId = activeDealers.some((dealer) => dealer.id === assignmentDealerId)
    ? assignmentDealerId
    : (activeDealers[0]?.id ?? '')
  const assignedProductIds = useMemo(
    () => data.assignments.filter((assignment) => assignment.dealerId === selectedDealerId).map((assignment) => assignment.productId),
    [data.assignments, selectedDealerId],
  )
  const selectedProductIds = draftProductIds ?? assignedProductIds
  const assignmentProducts = useMemo(() => {
    const assigned = new Set(assignedProductIds)
    const normalized = productSearch.trim().toLowerCase()
    return data.products.filter((product) => {
      if (!product.active && !assigned.has(product.id)) return false
      if (!normalized) return true
      return `${product.name} ${product.sku} ${product.category}`.toLowerCase().includes(normalized)
    })
  }, [assignedProductIds, data.products, productSearch])
  const visibleAssignmentIds = useMemo(() => assignmentProducts.map((product) => product.id), [assignmentProducts])
  const selectedProductIdSet = useMemo(() => new Set(selectedProductIds), [selectedProductIds])
  const assignmentsDirty = useMemo(() => {
    if (selectedProductIds.length !== assignedProductIds.length) return true
    const assigned = new Set(assignedProductIds)
    return selectedProductIds.some((productId) => !assigned.has(productId))
  }, [assignedProductIds, selectedProductIds])
  const selectedDealer = activeDealers.find((dealer) => dealer.id === selectedDealerId) ?? null
  const assignedDealerProducts = useMemo(() => {
    const assigned = new Set(assignedProductIds)
    const normalized = query.trim().toLowerCase()
    return data.products.filter((product) => {
      if (!assigned.has(product.id)) return false
      if (!normalized) return true
      return `${product.name} ${product.sku} ${product.category}`.toLowerCase().includes(normalized)
    })
  }, [assignedProductIds, data.products, query])

  useEffect(() => {
    if (!productMenuOpen) return
    const closeMenu = (event: MouseEvent) => {
      if (!productMenuRef.current?.contains(event.target as Node)) setProductMenuOpen(false)
    }
    document.addEventListener('mousedown', closeMenu)
    return () => document.removeEventListener('mousedown', closeMenu)
  }, [productMenuOpen])

  const dealerCreateReady = dealerName.trim() !== '' && dealerCode.trim() !== ''
  const allVisibleProductsSelected = visibleAssignmentIds.length > 0
    && visibleAssignmentIds.every((productId) => selectedProductIdSet.has(productId))

  const createDealer = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!dealerCreateReady) return
    await runAction(async () => {
      await api('/api/admin/dealers', token, {
        method: 'POST',
        body: JSON.stringify({ code: dealerCode, name: dealerName }),
      })
      setDealerName('')
      setDealerCode('')
      setDealerFilter('active')
      await refresh()
    })
  }

  const setDealerEnabled = (dealerId: string, enabled: boolean) => {
    void runAction(async () => {
      await api(`/api/admin/dealers/${encodeURIComponent(dealerId)}/${enabled ? 'enable' : 'disable'}`, token, {
        method: 'POST',
      })
      await refresh()
    })
  }

  const toggleProduct = (productId: string) => {
    setDraftProductIds((current) => {
      const selected = current ?? assignedProductIds
      return selected.includes(productId) ? selected.filter((id) => id !== productId) : [...selected, productId]
    })
  }

  const selectVisibleProducts = () => {
    setDraftProductIds((current) => [...new Set([...(current ?? assignedProductIds), ...visibleAssignmentIds])])
  }

  const saveAssignments = async () => {
    if (!selectedDealerId) return
    await runAction(async () => {
      await api('/api/admin/assignments', token, {
        method: 'PUT',
        body: JSON.stringify({ dealerId: selectedDealerId, productIds: selectedProductIds }),
      })
      setDraftProductIds(null)
      await refresh()
    })
  }

  return (
    <>
      <section className="stat-grid" aria-label="Catalog summary">
        <StatCard label="Active products" value={activeProducts.length} icon="P" />
        <StatCard label="Dealer accounts" value={activeDealers.length} icon="D" />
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
          <TabButton
            active={section === 'orders'}
            onClick={() => {
              setSection('orders')
              reloadOrders()
            }}
          >
            {newOrderCount > 0 ? `Orders (${newOrderCount} new)` : 'Orders'}
          </TabButton>
        </div>

        {section === 'orders' && (
          <OrdersPanel role="manufacturer" token={token} orders={orders} loadError={ordersError} onReload={reloadOrders} query={query} dealers={data.dealers} />
        )}

        {section === 'products' && (
          <ManufacturerProductPanel
            products={data.products}
            query={query}
            busy={busy}
            token={token}
            runAction={runAction}
            onChanged={async () => {
              await refresh()
            }}
            onOpen={onOpenProduct}
          />
        )}

        {section === 'dealers' && (
          <div className="management-layout">
            <div className="form-card">
              <h3>Create a dealer account</h3>
              <p className="muted small-text">Create the dealer record, then provision its login in Keycloak.</p>
              <RequiredLegend />
              <form className="stack-form" onSubmit={(event) => void createDealer(event)}>
                <label><FieldLabel required>Dealer name</FieldLabel><input value={dealerName} onChange={(event) => setDealerName(event.target.value)} required maxLength={200} placeholder="Example: Northside Distributors" /></label>
                <label><FieldLabel required>Dealer code</FieldLabel><input value={dealerCode} onChange={(event) => setDealerCode(event.target.value)} required maxLength={80} placeholder="DLR-001" /></label>
                <button className="button primary" disabled={busy || !dealerCreateReady}>Create dealer</button>
              </form>
            </div>
            <div className="list-card">
              <div className="list-title"><h3>Dealers</h3><span className="count-badge">{visibleDealers.length}</span></div>
              <div className="product-status-tabs" role="tablist" aria-label="Dealer status">
                <button type="button" className={`tab-button${dealerFilter === 'active' ? ' active' : ''}`} onClick={() => setDealerFilter('active')}>Active</button>
                <button type="button" className={`tab-button${dealerFilter === 'disabled' ? ' active' : ''}`} onClick={() => setDealerFilter('disabled')}>Disabled</button>
              </div>
              {visibleDealers.length === 0 ? (
                <EmptyState
                  title={dealerFilter === 'disabled' ? 'No disabled dealers' : 'No dealers yet'}
                  detail={dealerFilter === 'disabled' ? 'Disabled dealer accounts can be enabled from this list.' : 'New dealer accounts will appear here.'}
                />
              ) : (
                <div className="dealer-list">
                  {visibleDealers.map((dealer) => (
                    <article className="dealer-row" key={dealer.id}>
                      <button className="dealer-row-button" type="button" onClick={() => onOpenDealer(dealer.id)}>
                        <div className="avatar">{dealer.name.slice(0, 1).toUpperCase()}</div>
                        <div className="product-info"><strong>{dealer.name}</strong><span>{dealer.code}</span><span className="dealer-id">Keycloak dealer_id: {dealer.id}</span></div>
                      </button>
                      <div className="dealer-row-actions">
                        <span className={`status-pill${dealer.active ? '' : ' archived'}`}>{dealer.active ? 'Active' : 'Disabled'}</span>
                        {dealer.active ? (
                          <button className="button danger-quiet" type="button" disabled={busy} onClick={() => setDealerEnabled(dealer.id, false)}>Disable</button>
                        ) : (
                          <button className="button primary" type="button" disabled={busy} onClick={() => setDealerEnabled(dealer.id, true)}>Enable</button>
                        )}
                      </div>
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
              <h3>Assign products</h3>
              <p className="muted small-text">Choose a dealer, then open the product dropdown. Search to find a product, tick it to add, or use Select all, then save.</p>
              {activeDealers.length === 0 || activeProducts.length === 0 ? (
                <EmptyState title="Add an enabled dealer and product first" detail="Assignments require both an enabled dealer and an active product." />
              ) : (
                <div className="stack-form">
                  <RequiredLegend />
                  <label><FieldLabel required>Dealer</FieldLabel>
                    <select
                      value={selectedDealerId}
                      onChange={(event) => {
                        setAssignmentDealerId(event.target.value)
                        setDraftProductIds(null)
                        setProductMenuOpen(false)
                        setProductSearch('')
                      }}
                    >
                      {activeDealers.map((dealer) => <option key={dealer.id} value={dealer.id}>{dealer.name} ({dealer.code})</option>)}
                    </select>
                  </label>
                  <div className="product-multiselect" ref={productMenuRef}>
                    <span className="product-multiselect-label">Product</span>
                    <button
                      className="product-multiselect-trigger"
                      type="button"
                      disabled={busy}
                      aria-expanded={productMenuOpen}
                      aria-haspopup="listbox"
                      onClick={() => setProductMenuOpen((open) => !open)}
                    >
                      <span>{selectedProductIds.length === 0 ? 'Select products' : `${selectedProductIds.length} product${selectedProductIds.length === 1 ? '' : 's'} selected`}</span>
                      <span aria-hidden="true">⌄</span>
                    </button>
                    {productMenuOpen && (
                      <div className="product-multiselect-menu" role="listbox" aria-multiselectable="true" aria-label="Products">
                        <label className="product-search-field">
                          <span className="visually-hidden">Search products</span>
                          <input
                            value={productSearch}
                            onChange={(event) => setProductSearch(event.target.value)}
                            placeholder="Search products to add..."
                            disabled={busy}
                          />
                        </label>
                        <div className="assignment-actions">
                          <button className="button quiet" type="button" disabled={busy || visibleAssignmentIds.length === 0 || allVisibleProductsSelected} onClick={selectVisibleProducts}>Select all</button>
                        </div>
                        {assignmentProducts.length === 0 ? (
                          <p className="muted small-text">No matching products.</p>
                        ) : (
                          assignmentProducts.map((product) => {
                            const checked = selectedProductIdSet.has(product.id)
                            return (
                              <label className={`assignment-product-row${checked ? ' selected' : ''}`} key={product.id} role="option" aria-selected={checked}>
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={busy}
                                  onChange={() => toggleProduct(product.id)}
                                  aria-label={`Assign ${product.name} to the selected dealer`}
                                />
                                <div className="product-info">
                                  <strong>{product.name}</strong>
                                  <span>{product.sku}{product.category ? ` · ${product.category}` : ''}</span>
                                </div>
                                {!product.active && <span className="status-pill archived">Archived</span>}
                              </label>
                            )
                          })
                        )}
                      </div>
                    )}
                  </div>
                  <button className="button primary" type="button" disabled={busy || !assignmentsDirty} onClick={() => void saveAssignments()}>Save assignments</button>
                </div>
              )}
            </div>
            <div className="list-card">
              <div className="list-title">
                <h3>Assigned products</h3>
                <span className="count-badge">{assignedDealerProducts.length}</span>
              </div>
              <p className="muted small-text">{selectedDealer ? `Products assigned to ${selectedDealer.name}.` : 'Select a dealer to see assigned products.'}</p>
              {assignedProductIds.length === 0 ? (
                <EmptyState title="No products assigned" detail="Tick products in the dropdown and save to give this dealer access." />
              ) : assignedDealerProducts.length === 0 ? (
                <EmptyState title="No matching products" detail="Try another product name or code." />
              ) : (
                <div className="assignment-list">
                  {assignedDealerProducts.map((product) => (
                    <article className="assignment-row" key={product.id}>
                      <div className="product-icon">
                        {product.imageDataUrl ? <img src={product.imageDataUrl} alt="" /> : product.name.slice(0, 1).toUpperCase()}
                      </div>
                      <div className="product-info">
                        <strong>{product.name}</strong>
                        <span>{product.sku}{product.category ? ` · ${product.category}` : ''}</span>
                      </div>
                      <strong className="price">{formatPrice(product.finalPrice, product.currency)}</strong>
                      {!product.active && <span className="status-pill archived">Archived</span>}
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
  token,
  cartKey,
  dealerName,
  onRefreshCatalog,
}: {
  products: CatalogProduct[]
  query: string
  setQuery: (value: string) => void
  token: string
  cartKey: string
  dealerName: string
  onRefreshCatalog: () => Promise<void>
}) {
  type DealerSection = 'products' | 'cart' | 'orders'
  const visibleProducts = useMemo(() => filterProducts(products, query), [products, query])
  const [section, setSection] = useState<DealerSection>('products')
  const [cart, setCart] = useState<Cart>(() => readCart(cartKey))
  const [placedOrderId, setPlacedOrderId] = useState<string | null>(null)
  const [orderQuery, setOrderQuery] = useState('')
  const { orders, loadError: ordersError, reload: reloadOrders } = useOrders('/api/orders', token)
  const summary = useMemo(() => summarizeCart(cart, products), [cart, products])
  const cartQuantities = useMemo(() => new Map(summary.lines.map((line) => [line.product.id, line.quantity])), [summary])

  useEffect(() => {
    writeCart(cartKey, cart)
  }, [cartKey, cart])

  const setQuantity = (productId: string, quantity: number) => {
    setCart((current) => ({ ...current, [productId]: quantity }))
  }

  const removeFromCart = (productId: string) => {
    setCart((current) => {
      const next = { ...current }
      delete next[productId]
      return next
    })
  }

  const openSection = (next: DealerSection) => {
    setPlacedOrderId(null)
    setSection(next)
    if (next === 'orders') reloadOrders()
    if (next === 'cart') void onRefreshCatalog().catch(() => undefined)
  }

  const blockedReason = (product: CatalogProduct) => {
    if (summary.lines.length >= MAX_ORDER_LINES) return `An order can contain at most ${MAX_ORDER_LINES} products.`
    if (summary.lines.length > 0 && product.currency !== summary.currency) return `Your cart uses ${summary.currency}. Order this product separately.`
    return ''
  }

  const heading = {
    products: ['Your assigned products', 'Prices are set by your manufacturer.'],
    cart: ['Your cart', 'Review quantities and delivery details before placing your order.'],
    orders: ['My orders', 'Track the orders you have placed with your manufacturer.'],
  }[section]

  return (
    <>
      <section className="stat-grid dealer-stats">
        <StatCard label="Products available" value={products.length} icon="P" />
        <StatCard label="Access" value="Assigned" icon="✓" />
      </section>
      <section className="panel">
        <div className="panel-heading dealer-panel-heading">
          <div><h2>{heading[0]}</h2><p className="muted">{heading[1]}</p></div>
          {section === 'products' && (
            <label className="search-box"><span className="visually-hidden">Search products</span><span aria-hidden="true">⌕</span><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search products..." /></label>
          )}
          {section === 'orders' && (
            <label className="search-box"><span className="visually-hidden">Search orders</span><span aria-hidden="true">⌕</span><input value={orderQuery} onChange={(event) => setOrderQuery(event.target.value)} placeholder="Search orders..." /></label>
          )}
        </div>
        <div className="tabs" role="tablist" aria-label="Dealer workspace">
          <TabButton active={section === 'products'} onClick={() => openSection('products')}>Products</TabButton>
          <TabButton active={section === 'cart'} onClick={() => openSection('cart')}>
            {summary.lines.length > 0 ? `Cart (${summary.lines.length})` : 'Cart'}
          </TabButton>
          <TabButton active={section === 'orders'} onClick={() => openSection('orders')}>My Orders</TabButton>
        </div>

        {section === 'cart' && (
          <CartPanel
            summary={summary}
            token={token}
            dealerName={dealerName}
            onQuantity={setQuantity}
            onRemove={removeFromCart}
            onClearUnavailable={() => setCart(Object.fromEntries(summary.lines.map((line) => [line.product.id, line.quantity])))}
            onBrowse={() => openSection('products')}
            onRefreshCatalog={onRefreshCatalog}
            onPlaced={(order) => {
              setCart({})
              reloadOrders()
              setPlacedOrderId(order.id)
              setSection('orders')
              window.scrollTo({ top: 0 })
            }}
          />
        )}

        {section === 'orders' && (
          <OrdersPanel
            key={placedOrderId ?? 'list'}
            role="dealer"
            token={token}
            orders={orders}
            loadError={ordersError}
            onReload={reloadOrders}
            query={orderQuery}
            placedOrderId={placedOrderId}
          />
        )}

        {section !== 'products' ? null : visibleProducts.length === 0 ? (
          <EmptyState title={products.length ? 'No matching products' : 'Your catalog is empty'} detail={products.length ? 'Try another product name or code.' : 'Your manufacturer has not assigned products to your dealer account yet.'} />
        ) : (
          <div className="dealer-product-grid dealer-order-grid">
            {visibleProducts.map((product) => (
              <article className="dealer-product-card" key={product.id}>
                <div className="catalog-placeholder">
                  {product.imageDataUrl ? <img src={product.imageDataUrl} alt="" /> : 'PRODUCT'}
                </div>
                <div className="dealer-product-body">
                  <span className="sku-label">{product.sku}</span>
                  <h3>{product.name}</h3>
                  <p>{product.description || 'Product details are available from your manufacturer.'}</p>
                  <div className="dealer-price-row">
                    <span>{product.discountType === 'NONE' ? 'Catalog price' : 'Price'}</span>
                    <div className="dealer-price-values">
                      {product.discountType !== 'NONE' && (
                        <span className="dealer-original-price">{formatPrice(product.price, product.currency)}</span>
                      )}
                      <strong>{formatPrice(product.finalPrice, product.currency)}</strong>
                    </div>
                  </div>
                  <ProductOrderControls
                    product={product}
                    inCart={cartQuantities.get(product.id)}
                    blockedReason={blockedReason(product)}
                    onAdd={(quantity) => setQuantity(product.id, quantity)}
                    onViewCart={() => openSection('cart')}
                  />
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </>
  )
}

function filterProducts(products: CatalogProduct[], query: string) {
  const normalized = query.trim().toLowerCase()
  if (!normalized) return products
  return products.filter((product) => `${product.name} ${product.sku} ${product.description}`.toLowerCase().includes(normalized))
}

function ProfileAvatar({ pictureDataUrl, initials, large = false }: { pictureDataUrl: string | null; initials: string; large?: boolean }) {
  return (
    <span className={`account-menu-avatar${large ? ' profile-avatar-large' : ''}`} aria-hidden="true">
      {pictureDataUrl ? <img src={pictureDataUrl} alt="" /> : initials}
    </span>
  )
}

function ProfileWorkspace({
  profile,
  busy,
  error,
  notice,
  token,
  runAction,
  onSaved,
  onBack,
}: {
  profile: AccountProfile | null
  busy: boolean
  error: string
  notice: string
  token: string
  runAction: (action: () => Promise<void>) => Promise<void>
  onSaved: (profile: AccountProfile, message: string) => void
  onBack: () => void
}) {
  const [firstName, setFirstName] = useState(profile?.firstName ?? '')
  const [lastName, setLastName] = useState(profile?.lastName ?? '')
  const [nickname, setNickname] = useState(profile?.nickname ?? '')
  const [email, setEmail] = useState(profile?.email ?? '')
  const [pictureFile, setPictureFile] = useState<File | null>(null)
  const [removePicture, setRemovePicture] = useState(false)
  const [formError, setFormError] = useState('')
  const selectedPictureUrl = useMemo(
    () => (pictureFile ? URL.createObjectURL(pictureFile) : null),
    [pictureFile],
  )

  useEffect(() => {
    return () => {
      if (selectedPictureUrl) URL.revokeObjectURL(selectedPictureUrl)
    }
  }, [selectedPictureUrl])

  const picturePreview = selectedPictureUrl ?? (removePicture ? null : profile?.pictureDataUrl ?? null)
  const profileDirty = Boolean(
    profile
    && (
      firstName !== profile.firstName
      || lastName !== profile.lastName
      || nickname !== profile.nickname
      || email !== profile.email
      || pictureFile !== null
      || (removePicture && Boolean(profile.pictureDataUrl))
    ),
  )
  const profileReady = firstName.trim() !== '' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())

  const selectPicture = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!PROFILE_PICTURE_TYPES.has(file.type)) {
      setFormError('Use a PNG, JPEG, or WebP image.')
      return
    }
    if (file.size > PROFILE_PICTURE_MAX_BYTES) {
      setFormError('Profile pictures must be 1 MB or smaller.')
      return
    }
    setFormError('')
    setRemovePicture(false)
    setPictureFile(file)
  }

  const saveProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!profileDirty || !profileReady) return
    setFormError('')
    await runAction(async () => {
      let nextProfile = await api<AccountProfile>('/api/me/profile', token, {
        method: 'PUT',
        body: JSON.stringify({ firstName, lastName, nickname, email }),
      })
      if (pictureFile) {
        const body = new FormData()
        body.append('picture', pictureFile)
        nextProfile = await api<AccountProfile>('/api/me/profile/picture', token, {
          method: 'POST',
          body,
        })
      } else if (removePicture && profile?.pictureDataUrl) {
        nextProfile = await api<AccountProfile>('/api/me/profile/picture', token, {
          method: 'DELETE',
        })
      }
      onSaved(nextProfile, 'Profile saved.')
    })
  }

  const initials = (nickname.trim() || profile?.username || firstName.trim() || 'A').charAt(0).toLocaleUpperCase()

  return (
    <>
      <section className="welcome-row">
        <div>
          <p className="eyebrow">ACCOUNT</p>
          <h1>My Profile</h1>
          <p className="muted">Update your name, nickname, email, and profile picture. Username cannot be changed.</p>
        </div>
        <button className="button quiet" type="button" onClick={onBack}>Back to catalog</button>
      </section>

      {error && <div className="alert error" role="alert">{error}</div>}
      {formError && <div className="alert error" role="alert">{formError}</div>}
      {notice && <div className="alert success" role="status">{notice}</div>}

      <section className="panel profile-panel">
        <form className="profile-layout" onSubmit={(event) => void saveProfile(event)}>
          <div className="profile-picture-card">
            <ProfileAvatar pictureDataUrl={picturePreview} initials={initials} large />
            <div>
              <h2>Profile picture</h2>
              <p className="muted small-text">PNG, JPEG, or WebP up to 1 MB.</p>
              <div className="profile-picture-actions">
                <label className="button quiet profile-upload-button">
                  Upload picture
                  <input className="visually-hidden" type="file" accept="image/png,image/jpeg,image/webp" onChange={selectPicture} />
                </label>
                {picturePreview && (
                  <button
                    className="button danger-quiet"
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setPictureFile(null)
                      setRemovePicture(true)
                      setFormError('')
                    }}
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="form-card">
            <h3>Account details</h3>
            <p className="muted small-text">Username is locked. Nickname is optional and appears in the welcome message after login.</p>
            <RequiredLegend />
            <div className="stack-form">
              <label><FieldLabel>Username</FieldLabel><input value={profile?.username ?? ''} readOnly disabled /></label>
              <label><FieldLabel>Nickname</FieldLabel><input value={nickname} onChange={(event) => setNickname(event.target.value)} maxLength={80} placeholder="Shown after login if set" /></label>
              <label><FieldLabel required>First name</FieldLabel><input value={firstName} onChange={(event) => setFirstName(event.target.value)} required maxLength={255} /></label>
              <label><FieldLabel>Last name</FieldLabel><input value={lastName} onChange={(event) => setLastName(event.target.value)} maxLength={255} /></label>
              <label><FieldLabel required>Email</FieldLabel><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required maxLength={255} /></label>
              <button className="button primary" disabled={busy || !profileDirty || !profileReady}>Save profile</button>
            </div>
          </div>
        </form>
      </section>
    </>
  )
}

function ThemeToggle({ theme, onToggle }: { theme: Theme; onToggle: () => void }) {
  const nextTheme = theme === 'dark' ? 'light' : 'dark'
  return (
    <button
      className="theme-toggle"
      type="button"
      onClick={onToggle}
      aria-label={`Switch to ${nextTheme} mode`}
      title={`Switch to ${nextTheme} mode`}
    >
      {theme === 'dark' ? <SunIcon /> : <MoonIcon />}
    </button>
  )
}

function MoonIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <path fill="currentColor" d="M16.4 13.3A7.1 7.1 0 0 1 10.6 4a7.6 7.6 0 1 0 9.4 10.2 7.1 7.1 0 0 1-3.6-.9Z" />
    </svg>
  )
}

function SunIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <path fill="currentColor" d="M12 8.2a3.8 3.8 0 1 1 0 7.6 3.8 3.8 0 0 1 0-7.6Zm0-5.4c.5 0 .9.4.9.9v1.4a.9.9 0 1 1-1.8 0V3.7c0-.5.4-.9.9-.9Zm0 16.3c.5 0 .9.4.9.9v1.4a.9.9 0 1 1-1.8 0v-1.4c0-.5.4-.9.9-.9ZM3.7 11.1h1.4a.9.9 0 1 1 0 1.8H3.7a.9.9 0 1 1 0-1.8Zm16.3 0h1.4a.9.9 0 1 1 0 1.8H20a.9.9 0 1 1 0-1.8ZM6.1 5.2l1 1a.9.9 0 0 1-1.3 1.3l-1-1A.9.9 0 0 1 6.1 5.2Zm12.9 12.8 1 1a.9.9 0 1 1-1.3 1.3l-1-1a.9.9 0 0 1 1.3-1.3ZM5.2 17.9l1-1a.9.9 0 1 1 1.3 1.3l-1 1a.9.9 0 1 1-1.3-1.3Zm12.8-12.9 1-1A.9.9 0 0 1 20.3 5.3l-1 1a.9.9 0 1 1-1.3-1.3Z" />
    </svg>
  )
}

function formatDealerDate(value: string) {
  return new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
}

function DealerDetailWorkspace({
  dealerId,
  busy,
  error,
  notice,
  token,
  runAction,
  onChanged,
  onBack,
}: {
  dealerId: string
  busy: boolean
  error: string
  notice: string
  token: string
  runAction: (action: () => Promise<void>) => Promise<void>
  onChanged: (message: string) => void
  onBack: () => void
}) {
  const [dealer, setDealer] = useState<DealerDetail | null>(null)
  const [loadError, setLoadError] = useState('')
  const { orders, loadError: ordersError, reload: reloadOrders } = useOrders(`/api/admin/orders?dealerId=${encodeURIComponent(dealerId)}`, token)

  useEffect(() => {
    let active = true
    void api<DealerDetail>(`/api/admin/dealers/${encodeURIComponent(dealerId)}`, token)
      .then((loaded) => {
        if (!active) return
        setDealer(loaded)
        setLoadError('')
      })
      .catch((reason: unknown) => {
        if (active) setLoadError(reason instanceof Error ? reason.message : 'Unable to load dealer')
      })
    return () => {
      active = false
    }
  }, [dealerId, token])

  const setEnabled = (enabled: boolean) => {
    void runAction(async () => {
      await api(`/api/admin/dealers/${encodeURIComponent(dealerId)}/${enabled ? 'enable' : 'disable'}`, token, {
        method: 'POST',
      })
      const nextDealer = await api<DealerDetail>(`/api/admin/dealers/${encodeURIComponent(dealerId)}`, token)
      setDealer(nextDealer)
      onChanged(enabled ? 'Dealer enabled.' : 'Dealer disabled.')
    })
  }

  if (loadError) {
    return (
      <>
        <section className="welcome-row">
          <div>
            <p className="eyebrow">DEALER</p>
            <h1>Dealer details</h1>
          </div>
          <button className="button quiet" type="button" onClick={onBack}>Back to catalog</button>
        </section>
        <div className="alert error" role="alert">{loadError}</div>
      </>
    )
  }

  if (!dealer) {
    return <div className="center-state"><span className="spinner" />Loading dealer</div>
  }

  return (
    <>
      <section className="welcome-row">
        <div>
          <p className="eyebrow">DEALER</p>
          <h1>{dealer.name}</h1>
          <p className="muted">{dealer.active ? 'Review dealer details and assigned products.' : 'This dealer is disabled and cannot view the catalog.'}</p>
        </div>
        <button className="button quiet" type="button" onClick={onBack}>Back to catalog</button>
      </section>

      {error && <div className="alert error" role="alert">{error}</div>}
      {notice && <div className="alert success" role="status">{notice}</div>}

      <section className="panel profile-panel">
        <div className="product-detail-toolbar">
          <span className={`status-pill${dealer.active ? '' : ' archived'}`}>{dealer.active ? 'Active' : 'Disabled'}</span>
          {dealer.active ? (
            <button className="button danger-quiet" type="button" disabled={busy} onClick={() => setEnabled(false)}>Disable dealer</button>
          ) : (
            <button className="button primary" type="button" disabled={busy} onClick={() => setEnabled(true)}>Enable dealer</button>
          )}
        </div>
        <div className="dealer-detail-grid">
          <div className="dealer-detail-field"><span>Dealer name</span><strong>{dealer.name}</strong></div>
          <div className="dealer-detail-field"><span>Dealer code</span><strong>{dealer.code}</strong></div>
          <div className="dealer-detail-field"><span>Status</span><strong>{dealer.active ? 'Active' : 'Disabled'}</strong></div>
          <div className="dealer-detail-field"><span>Created</span><strong>{formatDealerDate(dealer.createdAt)}</strong></div>
          <div className="dealer-detail-field dealer-detail-wide"><span>Keycloak dealer_id</span><strong className="dealer-id">{dealer.id}</strong></div>
          <div className="dealer-detail-field"><span>Assigned products</span><strong>{dealer.assignedProducts.length}</strong></div>
        </div>
      </section>

      <section className="panel dealer-detail-products">
        <div className="list-title">
          <h3>Assigned products</h3>
          <span className="count-badge">{dealer.assignedProducts.length}</span>
        </div>
        {dealer.assignedProducts.length === 0 ? (
          <EmptyState title="No products assigned" detail="Assign products from the Assignments tab to give this dealer catalog access." />
        ) : (
          <div className="assignment-list">
            {dealer.assignedProducts.map((product) => (
              <article className="assignment-row" key={product.id}>
                <div className="product-icon">
                  {product.imageDataUrl ? <img src={product.imageDataUrl} alt="" /> : product.name.slice(0, 1).toUpperCase()}
                </div>
                <div className="product-info">
                  <strong>{product.name}</strong>
                  <span>{product.sku}{product.category ? ` · ${product.category}` : ''}</span>
                  <span>Assigned {formatDealerDate(product.assignedAt)}</span>
                </div>
                <strong className="price">{formatPrice(product.finalPrice, product.currency)}</strong>
                {!product.active && <span className="status-pill archived">Archived</span>}
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="panel dealer-detail-products dealer-order-history">
        <div className="list-title">
          <h3>Order history</h3>
          <span className="count-badge">{orders?.length ?? 0}</span>
        </div>
        <OrdersPanel role="manufacturer" token={token} orders={orders} loadError={ordersError} onReload={reloadOrders} />
      </section>
    </>
  )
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
