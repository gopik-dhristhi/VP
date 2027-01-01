import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react'
import type { User } from 'oidc-client-ts'
import { api, discountLabel, formatPrice, hasPriceDiscount, type AccountProfile, type Assignment, type CatalogProduct, type Dealer, type DealerApplication, type DealerDetail, type OnboardingSettings, type Principal, type Product } from './api'
import { authManager } from './auth'
import { DealerApplicationsPanel } from './DealerApplications'
import { OnboardingApp, parseOnboardingLocation } from './Onboarding'
import { CartPanel, ProductOrderControls } from './DealerCart'
import { MAX_ORDER_LINES, readCart, summarizeCart, writeCart, type Cart, type CartSummary } from './cart'
import { OrdersPanel } from './Orders'
import { useOrders } from './useOrders'
import { ManufacturerProductPanel, ProductDetailWorkspace } from './ManufacturerProducts'
import { DealerDiscountForm, DealerProductPriceEditor } from './DealerPricing'
import { FieldLabel, RequiredLegend } from './RequiredMark'
import { applyTheme, getPreferredTheme, persistTheme, type Theme } from './theme'
import { BrandMark, Drawer, EmptyState, Icon, LoadingState, PageHeader, Price, ProductThumb, SearchBox, Segmented, StatusPill, type IconName } from './ui'
import './App.css'

const PROFILE_PICTURE_MAX_BYTES = 1_000_000
const PROFILE_PICTURE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp'])

type AdminData = {
  products: Product[]
  dealers: Dealer[]
  assignments: Assignment[]
  applications: DealerApplication[]
  onboarding: OnboardingSettings | null
}

type Section = 'products' | 'dealers' | 'applications' | 'assignments' | 'orders'
type DealerSection = 'products' | 'cart' | 'orders'
type NavItem = { id: string; label: string; icon: IconName; count: number | string; highlight?: boolean; active: boolean; onSelect: () => void }

function App() {
  const [user, setUser] = useState<User | null>(null)
  const [principal, setPrincipal] = useState<Principal | null>(null)
  const [profile, setProfile] = useState<AccountProfile | null>(null)
  const [data, setData] = useState<AdminData>({ products: [], dealers: [], assignments: [], applications: [], onboarding: null })
  const [dealerProducts, setDealerProducts] = useState<CatalogProduct[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [query, setQuery] = useState('')
  const [view, setView] = useState<'catalog' | 'profile' | 'product' | 'dealer'>('catalog')
  const [section, setSection] = useState<Section>('products')
  const [navOpen, setNavOpen] = useState(false)
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null)
  const [selectedDealerId, setSelectedDealerId] = useState<string | null>(null)
  const onboardingRoute = parseOnboardingLocation(window.location.pathname, window.location.search)
  const initializationRef = useRef<Promise<User | null> | null>(null)
  const accountMenuRef = useRef<HTMLDetailsElement>(null)
  const [theme, setTheme] = useState<Theme>(() => getPreferredTheme())
  const adminOrders = useOrders('/api/admin/orders', user && principal?.role === 'manufacturer' ? user.access_token : null)
  const dealerEnabled = principal !== null && principal.role !== 'manufacturer' && principal.dealerActive !== false
  const dealerOrders = useOrders('/api/orders', user && dealerEnabled ? user.access_token : null)
  const [dealerSection, setDealerSection] = useState<DealerSection>('products')
  const [placedOrderId, setPlacedOrderId] = useState<string | null>(null)
  const [storedCart, setStoredCart] = useState<{ key: string; cart: Cart } | null>(null)
  const cartSummary = useMemo(() => summarizeCart(storedCart?.cart ?? {}, dealerProducts), [storedCart, dealerProducts])

  useEffect(() => {
    if (storedCart) writeCart(storedCart.key, storedCart.cart)
  }, [storedCart])

  const setCart = (update: Cart | ((current: Cart) => Cart)) => {
    setStoredCart((current) => current && { key: current.key, cart: typeof update === 'function' ? update(current.cart) : update })
  }

  useEffect(() => {
    applyTheme(theme)
  }, [theme])

  const toggleTheme = () => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark'
    persistTheme(nextTheme)
    setTheme(nextTheme)
  }

  useEffect(() => {
    const closeMenus = (event: Event) => {
      const menu = accountMenuRef.current
      if (event instanceof KeyboardEvent) {
        if (event.key !== 'Escape') return
        menu?.removeAttribute('open')
        setNavOpen(false)
      } else if (menu && !menu.contains(event.target as Node)) {
        menu.removeAttribute('open')
      }
    }
    document.addEventListener('mousedown', closeMenus)
    document.addEventListener('keydown', closeMenus)
    return () => {
      document.removeEventListener('mousedown', closeMenus)
      document.removeEventListener('keydown', closeMenus)
    }
  }, [])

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
      const [products, dealers, assignments, applications, onboarding] = await Promise.all([
        api<Product[]>('/api/admin/products', currentUser.access_token),
        api<Dealer[]>('/api/admin/dealers', currentUser.access_token),
        api<Assignment[]>('/api/admin/assignments', currentUser.access_token),
        api<DealerApplication[]>('/api/admin/dealer-applications', currentUser.access_token),
        api<OnboardingSettings>('/api/admin/onboarding', currentUser.access_token),
      ])
      setData({ products, dealers, assignments, applications, onboarding })
    } else if (currentPrincipal.dealerActive === false) {
      setDealerProducts([])
    } else {
      const cartKey = `dealer-cart:${currentPrincipal.tenantId}:${currentPrincipal.dealerId ?? ''}`
      setStoredCart((current) => (current?.key === cartKey ? current : { key: cartKey, cart: readCart(cartKey) }))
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

  const refresh = async (message = 'Changes saved.') => {
    if (!user) return
    await loadData(user)
    setNotice(message)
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

  if (onboardingRoute) {
    return <OnboardingApp route={onboardingRoute} />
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
        <section className="login-showcase">
          <div className="brand"><BrandMark /><span>Dealer Catalog</span></div>
          <div className="login-showcase-copy">
            <h2>One catalog for every dealer you work with.</h2>
            <ul className="login-points">
              <li><span><Icon name="products" /></span><div><strong>Manage products</strong><p>Keep product details, images, and prices up to date.</p></div></li>
              <li><span><Icon name="assignments" /></span><div><strong>Control dealer access</strong><p>Choose exactly which products each dealer can see.</p></div></li>
              <li><span><Icon name="tag" /></span><div><strong>Share current pricing</strong><p>Dealers always see the latest price and discount.</p></div></li>
            </ul>
          </div>
          <p className="login-showcase-foot"><Icon name="shield" size={16} />Secure access for manufacturers and dealers</p>
        </section>
        <section className="login-panel">
          <div className="login-theme"><ThemeToggle theme={theme} onToggle={toggleTheme} /></div>
          <div className="login-card">
            <div className="brand login-mobile-brand"><BrandMark /><span>Dealer Catalog</span></div>
            <h1>Welcome to your catalog</h1>
            <p className="muted">Sign in if you already have an account, or register as a manufacturer or dealer.</p>
            {error && <div className="alert error" role="alert">{error}</div>}
            <div className="login-actions">
              <button className="button primary large full-width" onClick={() => void signIn()}>Sign in</button>
              <a className="button quiet large full-width" href="/register">Register as a manufacturer</a>
              <a className="button quiet large full-width" href="/join">Register as a dealer</a>
            </div>
            <p className="login-footnote">Secure sign-in powered by Keycloak</p>
          </div>
        </section>
      </main>
    )
  }

  if (!principal) {
    return (
      <main className="center-state">
        <div className="center-theme"><ThemeToggle theme={theme} onToggle={toggleTheme} /></div>
        {error ? <div className="alert error" role="alert">{error}</div> : <><span className="spinner" />Loading your workspace</>}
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
  const isManufacturer = principal.role === 'manufacturer'

  const goToCatalog = (nextSection: Section = section) => {
    if (nextSection !== section) setQuery('')
    if (nextSection === 'orders' || view === 'dealer') adminOrders.reload()
    setSection(nextSection)
    setView('catalog')
    setSelectedProductId(null)
    setSelectedDealerId(null)
    setNavOpen(false)
    setError('')
    setNotice('')
    window.scrollTo(0, 0)
  }

  const refreshDealerCatalog = async () => {
    setDealerProducts(await api<CatalogProduct[]>('/api/catalog', user.access_token))
  }

  const goToDealerSection = (next: DealerSection = dealerSection) => {
    setPlacedOrderId(null)
    setDealerSection(next)
    if (next === 'orders') dealerOrders.reload()
    if (next === 'cart' && dealerEnabled) void refreshDealerCatalog().catch(() => undefined)
    setView('catalog')
    setNavOpen(false)
    setError('')
    setNotice('')
    window.scrollTo(0, 0)
  }

  const brand = (
    <a className="brand" href="/" aria-label="Dealer Catalog home" onClick={(event) => { event.preventDefault(); if (isManufacturer) goToCatalog('products'); else goToDealerSection('products') }}>
      <BrandMark />
      <span className="brand-copy">
        <span>Dealer Catalog</span>
        <span className="brand-welcome">Welcome {welcomeName}</span>
      </span>
    </a>
  )

  const accountMenu = (
    <details className="account-menu" ref={accountMenuRef}>
      <summary className="account-menu-trigger" aria-label={`Open ${welcomeName}'s account menu`}>
        <ProfileAvatar pictureDataUrl={profile?.pictureDataUrl ?? null} initials={initials} />
        <span className="account-menu-name">
          <strong>{isManufacturer ? welcomeName : principal.dealerName ?? welcomeName}</strong>
          <span>{isManufacturer ? 'Manufacturer' : principal.dealerCode ?? 'Dealer'}</span>
        </span>
        <span className="account-menu-chevron"><Icon name="chevron" size={16} /></span>
      </summary>
      <div className="account-menu-panel">
        <div className="account-menu-row">
          <span>Signed in as</span>
          <strong>{welcomeName}</strong>
        </div>
        <div className="account-menu-row">
          <span>Role</span>
          <strong>{isManufacturer ? 'Manufacturer' : 'Dealer'}</strong>
        </div>
        <div className="account-menu-row">
          <span>Manufacturer ID</span>
          <strong>{principal.manufacturerId}</strong>
        </div>
        {!isManufacturer && (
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
              setNavOpen(false)
              setView('profile')
              setError('')
              setNotice('')
              window.scrollTo(0, 0)
            }}
          >
            <Icon name="user" size={16} />My Profile
          </button>
          <button className="account-menu-option" disabled><Icon name="help" size={16} />Help &amp; Support</button>
          <button className="account-menu-option" onClick={() => void authManager.signoutRedirect()}>
            <Icon name="logout" size={16} />Sign Out
          </button>
        </div>
      </div>
    </details>
  )

  const alerts = (
    <>
      {error && <div className="alert error" role="alert">{error}</div>}
      {notice && <div className="alert success" role="status">{notice}</div>}
    </>
  )

  const newOrderCount = adminOrders.orders?.filter((order) => order.status === 'SUBMITTED').length ?? 0
  const pendingApplicationCount = data.applications.filter((application) => application.status === 'PENDING_REVIEW').length
  const manufacturerNav: { id: Section; label: string; icon: IconName; count: number | string; highlight?: boolean }[] = [
    { id: 'products', label: 'Products', icon: 'products', count: data.products.filter((product) => product.active).length },
    { id: 'dealers', label: 'Dealers', icon: 'dealers', count: data.dealers.filter((dealer) => dealer.active).length },
    { id: 'applications', label: 'Applications', icon: 'dealers', count: pendingApplicationCount > 0 ? `${pendingApplicationCount} new` : data.applications.length, highlight: pendingApplicationCount > 0 },
    { id: 'assignments', label: 'Assignments', icon: 'assignments', count: data.assignments.length },
    { id: 'orders', label: 'Orders', icon: 'orders', count: newOrderCount > 0 ? `${newOrderCount} new` : adminOrders.orders?.length ?? 0, highlight: newOrderCount > 0 },
  ]
  const cartCount = cartSummary.lines.length
  const dealerNav: { id: DealerSection; label: string; icon: IconName; count: number | string; highlight?: boolean }[] = [
    { id: 'products', label: 'Products', icon: 'products', count: dealerProducts.length },
    { id: 'cart', label: 'Cart', icon: 'cart', count: cartCount, highlight: cartCount > 0 },
    { id: 'orders', label: 'My Orders', icon: 'orders', count: dealerOrders.orders?.length ?? 0 },
  ]
  const navItems: NavItem[] = isManufacturer
    ? manufacturerNav.map((item) => ({ ...item, active: view !== 'profile' && section === item.id, onSelect: () => goToCatalog(item.id) }))
    : dealerEnabled
      ? dealerNav.map((item) => ({ ...item, active: view !== 'profile' && dealerSection === item.id, onSelect: () => goToDealerSection(item.id) }))
      : []

  const content = view === 'profile' ? (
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
      onBack={() => (isManufacturer ? goToCatalog() : goToDealerSection())}
    />
  ) : view === 'dealer' && selectedDealerId && isManufacturer ? (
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
      onBack={() => goToCatalog('dealers')}
    />
  ) : view === 'product' && selectedProductId && isManufacturer ? (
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
      onBack={() => goToCatalog('products')}
    />
  ) : isManufacturer ? (
    <ManufacturerWorkspace
      data={data}
      adminOrders={adminOrders}
      section={section}
      query={query}
      busy={busy}
      error={error}
      alerts={alerts}
      setQuery={setQuery}
      runAction={runAction}
      refresh={refresh}
      token={user.access_token}
      onOpenProduct={(productId) => {
        setSelectedProductId(productId)
        setView('product')
        setError('')
        setNotice('')
        window.scrollTo(0, 0)
      }}
      onOpenDealer={(dealerId) => {
        setSelectedDealerId(dealerId)
        setView('dealer')
        setError('')
        setNotice('')
        window.scrollTo(0, 0)
      }}
    />
  ) : principal.dealerActive === false ? (
    <>
      <PageHeader title="Your catalog" />
      {alerts}
      <EmptyState icon="shield" title="Dealer account disabled" detail="Your manufacturer has disabled this dealer account. Contact them to restore catalog access." />
    </>
  ) : (
    <DealerWorkspace
      products={dealerProducts}
      query={query}
      setQuery={setQuery}
      alerts={alerts}
      token={user.access_token}
      section={dealerSection}
      onOpenSection={goToDealerSection}
      summary={cartSummary}
      setCart={setCart}
      dealerOrders={dealerOrders}
      placedOrderId={placedOrderId}
      onOrderPlaced={(orderId) => {
        setCart({})
        dealerOrders.reload()
        setPlacedOrderId(orderId)
        setDealerSection('orders')
        window.scrollTo({ top: 0 })
      }}
      dealerName={principal.dealerName ?? ''}
      onRefreshCatalog={refreshDealerCatalog}
    />
  )

  return (
    <div className="app-shell admin-shell">
      <div className="mobile-bar">
        <button className="icon-button" type="button" aria-label="Open navigation" aria-expanded={navOpen} aria-controls="sidebar" onClick={() => setNavOpen(true)}>
          <Icon name="menu" />
        </button>
        {brand}
      </div>
      {navOpen && <button className="nav-backdrop" type="button" aria-label="Close navigation" onClick={() => setNavOpen(false)} />}
      <aside id="sidebar" className={`sidebar${navOpen ? ' open' : ''}`}>
        <div className="sidebar-head">
          {brand}
          <button className="icon-button sidebar-close" type="button" aria-label="Close navigation" onClick={() => setNavOpen(false)}><Icon name="close" /></button>
        </div>
        {navItems.length > 0 && (
          <nav className="sidebar-nav" aria-label={isManufacturer ? 'Catalog management' : 'Dealer workspace'}>
            <p className="sidebar-label">Catalog</p>
            {navItems.map((item) => (
              <button key={item.id} type="button" className={`nav-item${item.active ? ' active' : ''}`} aria-current={item.active ? 'page' : undefined} onClick={item.onSelect}>
                <Icon name={item.icon} />
                <span>{item.label}</span>
                <span className={`nav-count${item.highlight ? ' highlight' : ''}`}>{item.count}</span>
              </button>
            ))}
          </nav>
        )}
        <div className="sidebar-foot">
          <ThemeToggle theme={theme} onToggle={toggleTheme} withLabel />
          {accountMenu}
        </div>
      </aside>
      <div className="admin-main">
        <main className="workspace">{content}</main>
        <footer className="footer">Catalog data is provided by your manufacturer. Orders are subject to manufacturer confirmation.</footer>
      </div>
    </div>
  )
}

function ManufacturerWorkspace({
  data,
  adminOrders,
  section,
  query,
  busy,
  error,
  alerts,
  setQuery,
  runAction,
  refresh,
  token,
  onOpenProduct,
  onOpenDealer,
}: {
  data: AdminData
  adminOrders: ReturnType<typeof useOrders>
  section: Section
  query: string
  busy: boolean
  error: string
  alerts: ReactNode
  setQuery: (value: string) => void
  runAction: (action: () => Promise<void>) => Promise<void>
  refresh: (message?: string) => Promise<void>
  token: string
  onOpenProduct: (productId: string) => void
  onOpenDealer: (dealerId: string) => void
}) {
  const [creatingDealer, setCreatingDealer] = useState(false)
  const [dealerSubmitted, setDealerSubmitted] = useState(false)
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
    setDealerSubmitted(true)
    await runAction(async () => {
      await api('/api/admin/dealers', token, {
        method: 'POST',
        body: JSON.stringify({ code: dealerCode, name: dealerName }),
      })
      setDealerName('')
      setDealerCode('')
      setDealerFilter('active')
      setCreatingDealer(false)
      setDealerSubmitted(false)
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

  const dealerCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const assignment of data.assignments) counts.set(assignment.productId, (counts.get(assignment.productId) ?? 0) + 1)
    return counts
  }, [data.assignments])
  const productCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const assignment of data.assignments) counts.set(assignment.dealerId, (counts.get(assignment.dealerId) ?? 0) + 1)
    return counts
  }, [data.assignments])

  const openCreateDealer = () => {
    setDealerSubmitted(false)
    setCreatingDealer(true)
  }

  if (section === 'products') {
    return (
      <ManufacturerProductPanel
        products={data.products}
        dealerCounts={dealerCounts}
        query={query}
        setQuery={setQuery}
        busy={busy}
        error={error}
        alerts={alerts}
        token={token}
        runAction={runAction}
        onChanged={async () => {
          await refresh()
        }}
        onImported={async (message) => {
          await refresh(message)
        }}
        onOpen={onOpenProduct}
      />
    )
  }

  if (section === 'applications') {
    return (
      <DealerApplicationsPanel
        token={token}
        query={query}
        setQuery={setQuery}
        busy={busy}
        alerts={alerts}
        runAction={runAction}
        refresh={refresh}
        onOpenDealer={onOpenDealer}
      />
    )
  }

  if (section === 'dealers') {
    return (
      <>
        <PageHeader
          title="Dealers"
          description="Create dealer accounts, review registrations, and manage catalog access."
          actions={<button className="button primary" type="button" onClick={openCreateDealer}><Icon name="plus" size={16} />Add dealer</button>}
        />
        {!creatingDealer && alerts}
        {data.onboarding && (
          <section className="card onboarding-settings">
            <div>
              <h2>Dealer registration</h2>
              <p className="muted">Dealers can register from the sign-in page. You approve each request before they can sign in.</p>
              <p>Manufacturer ID: <strong>{data.onboarding.slug}</strong></p>
            </div>
            <div className="onboarding-settings-actions">
              <button
                className={data.onboarding.onboardingEnabled ? 'button danger-quiet' : 'button primary'}
                type="button"
                disabled={busy}
                onClick={() => {
                  void runAction(async () => {
                    const next = await api<OnboardingSettings>('/api/admin/onboarding', token, {
                      method: 'PUT',
                      body: JSON.stringify({ onboardingEnabled: !data.onboarding?.onboardingEnabled }),
                    })
                    await refresh(next.onboardingEnabled ? 'Dealer applications are open.' : 'Dealer applications are closed.')
                  })
                }}
              >
                {data.onboarding.onboardingEnabled ? 'Close applications' : 'Open applications'}
              </button>
            </div>
          </section>
        )}
        <div className="toolbar">
          <Segmented
            label="Dealer status"
            value={dealerFilter}
            onChange={setDealerFilter}
            options={[
              { value: 'active', label: 'Active', count: activeDealers.length },
              { value: 'disabled', label: 'Disabled', count: data.dealers.length - activeDealers.length },
            ]}
          />
          <SearchBox value={query} onChange={setQuery} label="Search dealers" placeholder="Search by dealer name or code" />
        </div>
        {visibleDealers.length === 0 ? (
          query.trim() ? (
            <EmptyState icon="search" title="No matching dealers" detail="Try another dealer name or code." />
          ) : (
            <EmptyState
              icon="dealers"
              title={dealerFilter === 'disabled' ? 'No disabled dealers' : 'No dealers yet'}
              detail={dealerFilter === 'disabled' ? 'Disabled dealer accounts can be enabled from this list.' : 'New dealer accounts will appear here.'}
            />
          )
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Dealer</th>
                  <th scope="col" className="hide-md">Keycloak dealer_id</th>
                  <th scope="col" className="hide-sm">Products</th>
                  <th scope="col" className="num"><span className="visually-hidden">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {visibleDealers.map((dealer) => (
                  <tr key={dealer.id} className="clickable-row" onClick={() => onOpenDealer(dealer.id)}>
                    <td>
                      <div className="entity">
                        <span className="avatar" aria-hidden="true">{dealer.name.slice(0, 1).toUpperCase()}</span>
                        <div className="product-info">
                          <button className="row-link" type="button" onClick={(event) => { event.stopPropagation(); onOpenDealer(dealer.id) }}>{dealer.name}</button>
                          <span className="sku">{dealer.code}</span>
                        </div>
                      </div>
                    </td>
                    <td className="hide-md"><span className="dealer-id" onClick={(event) => event.stopPropagation()}>{dealer.id}</span></td>
                    <td className="hide-sm">{productCounts.get(dealer.id) ?? 0}</td>
                    <td className="num">
                      {dealer.active ? (
                        <button className="button danger-quiet small" type="button" disabled={busy} onClick={(event) => { event.stopPropagation(); setDealerEnabled(dealer.id, false) }}>Disable</button>
                      ) : (
                        <button className="button primary small" type="button" disabled={busy} onClick={(event) => { event.stopPropagation(); setDealerEnabled(dealer.id, true) }}>Enable</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <Drawer
          open={creatingDealer}
          title="Create a dealer account"
          description="Create the dealer record, then provision its login in Keycloak. Dealers can also register from the sign-in page."
          error={dealerSubmitted ? error : ''}
          onClose={() => setCreatingDealer(false)}
        >
          <RequiredLegend />
          <form className="stack-form" onSubmit={(event) => void createDealer(event)}>
            <label><FieldLabel required>Dealer name</FieldLabel><input value={dealerName} onChange={(event) => setDealerName(event.target.value)} required maxLength={200} placeholder="Northside Distributors" /></label>
            <label><FieldLabel required>Dealer code</FieldLabel><input value={dealerCode} onChange={(event) => setDealerCode(event.target.value)} required maxLength={80} placeholder="DLR-001" /></label>
            <div className="form-footer">
              <button className="button primary" disabled={busy || !dealerCreateReady}>Create dealer</button>
            </div>
          </form>
        </Drawer>
      </>
    )
  }

  if (section === 'orders') {
    return (
      <>
        <PageHeader
          title="Orders"
          description="Accept, reject, and track dealer orders."
        />
        {alerts}
        <OrdersPanel
          role="manufacturer"
          token={token}
          orders={adminOrders.orders}
          loadError={adminOrders.loadError}
          onReload={adminOrders.reload}
          query={query}
          toolbar={<SearchBox value={query} onChange={setQuery} label="Search orders" placeholder="Search by order, PO, or dealer" />}
          dealers={data.dealers}
        />
      </>
    )
  }

  return (
    <>
      <PageHeader title="Assignments" description="Choose which products each dealer can see in their catalog." />
      {alerts}
      {activeDealers.length === 0 || activeProducts.length === 0 ? (
        <EmptyState icon="assignments" title="Add an enabled dealer and product first" detail="Assignments require both an enabled dealer and an active product." />
      ) : (
        <div className="assignment-layout">
          <section className="card assignment-form">
            <h2>Assign products</h2>
            <p className="muted">Choose a dealer, then open the product dropdown. Search to find a product, tick it to add, or use Select all, then save.</p>
            <RequiredLegend />
            <div className="stack-form">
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
                  <Icon name="chevron" size={16} />
                </button>
                {productMenuOpen && (
                  <div className="product-multiselect-menu" role="listbox" aria-multiselectable="true" aria-label="Products">
                    <label className="product-search-field">
                      <span className="visually-hidden">Search products</span>
                      <input
                        value={productSearch}
                        onChange={(event) => setProductSearch(event.target.value)}
                        placeholder="Search products to add"
                        disabled={busy}
                      />
                    </label>
                    <div className="assignment-actions">
                      <button className="button quiet small" type="button" disabled={busy || visibleAssignmentIds.length === 0 || allVisibleProductsSelected} onClick={selectVisibleProducts}>Select all</button>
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
                              <span><span className="sku">{product.sku}</span>{product.category ? ` · ${product.category}` : ''}</span>
                            </div>
                            {!product.active && <StatusPill active={false} inactiveLabel="Archived" />}
                          </label>
                        )
                      })
                    )}
                  </div>
                )}
              </div>
              {assignmentsDirty && <p className="dirty-note">You have unsaved changes.</p>}
              <button className="button primary full-width" type="button" disabled={busy || !assignmentsDirty} onClick={() => void saveAssignments()}>Save assignments</button>
            </div>
          </section>

          <section className="assignment-results">
            <div className="section-head">
              <div>
                <div className="list-title">
                  <h2>Assigned products</h2>
                  <span className="count-badge">{assignedDealerProducts.length}</span>
                </div>
                <p className="muted">{selectedDealer ? `Products assigned to ${selectedDealer.name}.` : 'Select a dealer to see assigned products.'}</p>
              </div>
              <SearchBox value={query} onChange={setQuery} label="Search assigned products" placeholder="Search assigned products" />
            </div>
            {assignedProductIds.length === 0 ? (
              <EmptyState icon="assignments" title="No products assigned" detail="Tick products in the dropdown and save to give this dealer access." />
            ) : assignedDealerProducts.length === 0 ? (
              <EmptyState icon="search" title="No matching products" detail="Try another product name or code." />
            ) : (
              <div className="card list-card">
                {assignedDealerProducts.map((product) => (
                  <article className="assignment-row" key={product.id}>
                    <ProductThumb name={product.name} imageDataUrl={product.imageDataUrl} />
                    <div className="product-info">
                      <strong>{product.name}</strong>
                      <span><span className="sku">{product.sku}</span>{product.category ? ` · ${product.category}` : ''}</span>
                    </div>
                    {!product.active && <StatusPill active={false} inactiveLabel="Archived" />}
                    <Price product={product} />
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </>
  )
}

function DealerWorkspace({
  products,
  query,
  setQuery,
  alerts,
  token,
  section,
  onOpenSection,
  summary,
  setCart,
  dealerOrders,
  placedOrderId,
  onOrderPlaced,
  dealerName,
  onRefreshCatalog,
}: {
  products: CatalogProduct[]
  query: string
  setQuery: (value: string) => void
  alerts: ReactNode
  token: string
  section: DealerSection
  onOpenSection: (next: DealerSection) => void
  summary: CartSummary
  setCart: (update: Cart | ((current: Cart) => Cart)) => void
  dealerOrders: ReturnType<typeof useOrders>
  placedOrderId: string | null
  onOrderPlaced: (orderId: string) => void
  dealerName: string
  onRefreshCatalog: () => Promise<void>
}) {
  const [layout, setLayout] = useState<'grid' | 'list'>('grid')
  const visibleProducts = useMemo(() => filterProducts(products, query), [products, query])
  const [orderQuery, setOrderQuery] = useState('')
  const cartQuantities = useMemo(() => new Map(summary.lines.map((line) => [line.product.id, line.quantity])), [summary])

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

  const blockedReason = (product: CatalogProduct) => {
    if (summary.lines.length >= MAX_ORDER_LINES) return `An order can contain at most ${MAX_ORDER_LINES} products.`
    if (summary.lines.length > 0 && product.currency !== summary.currency) return `Your cart uses ${summary.currency}. Order this product separately.`
    return ''
  }

  const heading = {
    products: ['Your catalog', `${products.length} product${products.length === 1 ? '' : 's'} assigned to your account. Prices and discounts are set by your manufacturer for your dealer account.`],
    cart: ['Your cart', 'Review quantities and delivery details before placing your order.'],
    orders: ['My orders', 'Track the orders you have placed with your manufacturer.'],
  }[section]

  return (
    <>
      <PageHeader title={heading[0]} description={heading[1]} />
      {alerts}

      {section === 'cart' && (
        <CartPanel
          summary={summary}
          token={token}
          dealerName={dealerName}
          onQuantity={setQuantity}
          onRemove={removeFromCart}
          onClearUnavailable={() => setCart(Object.fromEntries(summary.lines.map((line) => [line.product.id, line.quantity])))}
          onBrowse={() => onOpenSection('products')}
          onRefreshCatalog={onRefreshCatalog}
          onPlaced={(order) => onOrderPlaced(order.id)}
        />
      )}

      {section === 'orders' && (
        <OrdersPanel
          key={placedOrderId ?? 'list'}
          role="dealer"
          token={token}
          orders={dealerOrders.orders}
          loadError={dealerOrders.loadError}
          onReload={dealerOrders.reload}
          query={orderQuery}
          toolbar={<SearchBox value={orderQuery} onChange={setOrderQuery} label="Search orders" placeholder="Search by order or PO number" />}
          placedOrderId={placedOrderId}
        />
      )}

      {section === 'products' && (
        <div className="toolbar dealer-toolbar">
          <SearchBox value={query} onChange={setQuery} label="Search products" placeholder="Search by name or SKU" />
          <Segmented
            label="Catalog layout"
            value={layout}
            onChange={setLayout}
            options={[
              { value: 'grid', label: 'Grid view', icon: 'grid' },
              { value: 'list', label: 'List view', icon: 'list' },
            ]}
          />
        </div>
      )}
      {section !== 'products' ? null : visibleProducts.length === 0 ? (
        <EmptyState icon={products.length ? 'search' : 'products'} title={products.length ? 'No matching products' : 'Your catalog is empty'} detail={products.length ? 'Try another product name or code.' : 'Your manufacturer has not assigned products to your dealer account yet.'} />
      ) : (
        <div className={`dealer-products dealer-products-${layout}`}>
          {visibleProducts.map((product) => {
            const discount = discountLabel(product)
            const discounted = hasPriceDiscount(product)
            return (
              <article className="dealer-product-card" key={product.id}>
                <div className={`catalog-placeholder${product.imageDataUrl ? ' has-image' : ''}`}>
                  {product.imageDataUrl ? <img src={product.imageDataUrl} alt="" /> : <span><Icon name="image" size={28} />No image</span>}
                  {discount && layout === 'grid' && <span className="discount-pill image-badge">{discount}</span>}
                </div>
                <div className="dealer-product-body">
                  <span className="sku">{product.sku}</span>
                  <h3>{product.name}</h3>
                  <p>{product.description || 'Product details are available from your manufacturer.'}</p>
                  <div className="dealer-price-row">
                    <strong>{formatPrice(product.finalPrice, product.currency)}</strong>
                    {discounted && <s className="original-price">{formatPrice(product.price, product.currency)}</s>}
                    {discount && layout === 'list' && <span className="discount-pill">{discount}</span>}
                  </div>
                  <ProductOrderControls
                    product={product}
                    inCart={cartQuantities.get(product.id)}
                    blockedReason={blockedReason(product)}
                    onAdd={(quantity) => setQuantity(product.id, quantity)}
                    onViewCart={() => onOpenSection('cart')}
                  />
                </div>
              </article>
            )
          })}
        </div>
      )}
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
      <PageHeader
        title="My Profile"
        back={{ label: 'Back to catalog', onClick: onBack }}
        description="Update your name, nickname, email, and profile picture. Username cannot be changed."
      />

      {error && <div className="alert error" role="alert">{error}</div>}
      {formError && <div className="alert error" role="alert">{formError}</div>}
      {notice && <div className="alert success" role="status">{notice}</div>}

      <form className="settings" onSubmit={(event) => void saveProfile(event)}>
        <section className="settings-row">
          <div className="settings-copy">
            <h2>Profile picture</h2>
            <p className="muted">PNG, JPEG, or WebP up to 1 MB.</p>
          </div>
          <div className="profile-picture-card">
            <ProfileAvatar pictureDataUrl={picturePreview} initials={initials} large />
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
        </section>

        <section className="settings-row">
          <div className="settings-copy">
            <h2>Account details</h2>
            <p className="muted">Username is locked. Nickname is optional and appears in the welcome message after login.</p>
            <RequiredLegend />
          </div>
          <div className="stack-form">
            <div className="form-grid">
              <label><FieldLabel>Username</FieldLabel><input value={profile?.username ?? ''} readOnly disabled /></label>
              <label><FieldLabel>Nickname</FieldLabel><input value={nickname} onChange={(event) => setNickname(event.target.value)} maxLength={80} placeholder="Shown after login if set" /></label>
              <label><FieldLabel required>First name</FieldLabel><input value={firstName} onChange={(event) => setFirstName(event.target.value)} required maxLength={255} /></label>
              <label><FieldLabel>Last name</FieldLabel><input value={lastName} onChange={(event) => setLastName(event.target.value)} maxLength={255} /></label>
              <label className="span-2"><FieldLabel required>Email</FieldLabel><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required maxLength={255} /></label>
            </div>
            <div className="form-footer">
              <button className="button primary" disabled={busy || !profileDirty || !profileReady}>Save profile</button>
            </div>
          </div>
        </section>
      </form>
    </>
  )
}

function ThemeToggle({ theme, onToggle, withLabel = false }: { theme: Theme; onToggle: () => void; withLabel?: boolean }) {
  const nextTheme = theme === 'dark' ? 'light' : 'dark'
  return (
    <button
      className={withLabel ? 'nav-item theme-row' : 'icon-button theme-toggle'}
      type="button"
      onClick={onToggle}
      aria-label={`Switch to ${nextTheme} mode`}
      title={`Switch to ${nextTheme} mode`}
    >
      <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
      {withLabel && <span>{nextTheme === 'dark' ? 'Dark mode' : 'Light mode'}</span>}
    </button>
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

  const back = { label: 'Dealers', onClick: onBack }

  if (loadError) {
    return (
      <>
        <PageHeader title="Dealer details" back={back} />
        <div className="alert error" role="alert">{loadError}</div>
      </>
    )
  }

  if (!dealer) return <LoadingState label="Loading dealer" />

  return (
    <>
      <PageHeader
        title={dealer.name}
        back={back}
        badge={<StatusPill active={dealer.active} inactiveLabel="Disabled" />}
        description={dealer.active ? 'Review dealer details, dealer-only prices, and assigned products.' : 'This dealer is disabled and cannot view the catalog.'}
        actions={dealer.active ? (
          <button className="button danger-quiet" type="button" disabled={busy} onClick={() => setEnabled(false)}>Disable dealer</button>
        ) : (
          <button className="button primary" type="button" disabled={busy} onClick={() => setEnabled(true)}>Enable dealer</button>
        )}
      />

      {error && <div className="alert error" role="alert">{error}</div>}
      {notice && <div className="alert success" role="status">{notice}</div>}

      <dl className="card detail-grid">
        <div><dt>Dealer name</dt><dd>{dealer.name}</dd></div>
        <div><dt>Dealer code</dt><dd className="sku">{dealer.code}</dd></div>
        <div><dt>Status</dt><dd>{dealer.active ? 'Active' : 'Disabled'}</dd></div>
        <div><dt>Created</dt><dd>{formatDealerDate(dealer.createdAt)}</dd></div>
        <div><dt>Keycloak dealer_id</dt><dd className="dealer-id">{dealer.id}</dd></div>
        <div><dt>Assigned products</dt><dd>{dealer.assignedProducts.length}</dd></div>
        {dealer.profile?.contactEmail && <div><dt>Contact email</dt><dd>{dealer.profile.contactEmail}</dd></div>}
        {dealer.profile?.contactPhone && <div><dt>Contact phone</dt><dd>{dealer.profile.contactPhone}</dd></div>}
        {dealer.profile?.gstin && <div><dt>GSTIN</dt><dd>{dealer.profile.gstin}</dd></div>}
      </dl>

      <section className="detail-section">
        <DealerDiscountForm
          key={`${dealer.discountType}:${dealer.discountValue}`}
          dealer={dealer}
          busy={busy}
          token={token}
          runAction={runAction}
          onSaved={(nextDealer, message) => {
            setDealer(nextDealer)
            onChanged(message)
          }}
        />
      </section>

      <section className="detail-section">
        <div className="list-title">
          <h2>Assigned products</h2>
          <span className="count-badge">{dealer.assignedProducts.length}</span>
        </div>
        <p className="muted">Set a dealer price for this dealer only. Product and dealer discounts are applied on top of that price in the catalog and cart.</p>
        {dealer.assignedProducts.length === 0 ? (
          <EmptyState icon="assignments" title="No products assigned" detail="Assign products from Assignments to give this dealer catalog access." />
        ) : (
          <div className="card list-card">
            {dealer.assignedProducts.map((product) => (
              <article className="assignment-row dealer-priced-row" key={product.id}>
                <ProductThumb name={product.name} imageDataUrl={product.imageDataUrl} />
                <div className="product-info">
                  <strong>{product.name}</strong>
                  <span><span className="sku">{product.sku}</span>{product.category ? ` · ${product.category}` : ''}</span>
                  <span>Assigned {formatDealerDate(product.assignedAt)}</span>
                </div>
                {!product.active && <StatusPill active={false} inactiveLabel="Archived" />}
                <Price product={product} />
                <DealerProductPriceEditor
                  key={`${product.id}:${product.dealerPrice ?? 'catalog'}:${product.catalogPrice}`}
                  dealerId={dealer.id}
                  product={product}
                  busy={busy}
                  token={token}
                  runAction={runAction}
                  onSaved={(nextDealer, message) => {
                    setDealer(nextDealer)
                    onChanged(message)
                  }}
                />
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="detail-section">
        <div className="list-title">
          <h2>Order history</h2>
          <span className="count-badge">{orders?.length ?? 0}</span>
        </div>
        <OrdersPanel role="manufacturer" token={token} orders={orders} loadError={ordersError} onReload={reloadOrders} />
      </section>
    </>
  )
}

export default App
