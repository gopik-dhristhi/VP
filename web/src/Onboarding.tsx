import { useEffect, useState, type FormEvent } from 'react'
import { publicApi, type DealerDetails } from './api'
import { DealerDetailsFields } from './DealerDetailsForm'
import { detailsValid, emptyDealerDetails } from './dealerDetails'
import { FieldLabel, RequiredLegend } from './RequiredMark'
import { applyTheme, getPreferredTheme, persistTheme, type Theme } from './theme'
import { BrandMark, Icon } from './ui'

export type OnboardingRoute =
  | { kind: 'apply' }
  | { kind: 'manufacturer' }
  | { kind: 'verify'; token: string }
  | { kind: 'activate'; token: string }

type ManufacturerOption = { id: string; name: string; manufacturerId: string }

export function parseOnboardingLocation(pathname: string, search: string): OnboardingRoute | null {
  const params = new URLSearchParams(search)
  if (pathname === '/register' || pathname === '/register/') return { kind: 'manufacturer' }
  if (pathname === '/join' || pathname === '/join/' || /^\/join\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(pathname)) {
    return { kind: 'apply' }
  }
  if (pathname === '/join/verify') return { kind: 'verify', token: params.get('token') ?? '' }
  if (pathname === '/join/activate') return { kind: 'activate', token: params.get('token') ?? '' }
  return null
}

export function OnboardingApp({ route }: { route: OnboardingRoute }) {
  const [theme, setTheme] = useState<Theme>(() => getPreferredTheme())

  useEffect(() => {
    applyTheme(theme)
  }, [theme])

  const toggleTheme = () => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark'
    persistTheme(nextTheme)
    setTheme(nextTheme)
  }

  return (
    <main className="login-page join-page">
      <section className="login-showcase">
        <div className="brand"><BrandMark /><span>Dealer Catalog</span></div>
        <div className="login-showcase-copy">
          {route.kind === 'manufacturer' ? (
            <>
              <h2>Create a manufacturer account and start your catalog.</h2>
              <ul className="login-points">
                <li><span><Icon name="products" /></span><div><strong>Register your company</strong><p>Choose a manufacturer ID that dealers will use when they apply.</p></div></li>
                <li><span><Icon name="shield" /></span><div><strong>Sign in immediately</strong><p>No review is required for a new manufacturer right now.</p></div></li>
                <li><span><Icon name="assignments" /></span><div><strong>Add products and dealers</strong><p>After sign-in you can build the catalog and approve dealer requests.</p></div></li>
              </ul>
            </>
          ) : (
            <>
              <h2>Apply once. The manufacturer reviews access before you see prices.</h2>
              <ul className="login-points">
                <li><span><Icon name="dealers" /></span><div><strong>Choose a manufacturer ID</strong><p>Select the manufacturer you want to register under.</p></div></li>
                <li><span><Icon name="shield" /></span><div><strong>Wait for approval</strong><p>The manufacturer reviews each request before the dealer can sign in.</p></div></li>
                <li><span><Icon name="assignments" /></span><div><strong>Sign in after approval</strong><p>Use the email and password from your registration.</p></div></li>
              </ul>
            </>
          )}
        </div>
        <p className="login-showcase-foot"><Icon name="shield" size={16} />{route.kind === 'manufacturer' ? 'New manufacturers can sign in as soon as registration is complete' : 'Dealer applications stay pending until the manufacturer approves them'}</p>
      </section>
      <section className="login-panel">
        <div className="login-theme">
          <button className="icon-button" type="button" onClick={toggleTheme} aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}>
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
          </button>
        </div>
        <div className="login-card join-card">
          <div className="brand login-mobile-brand"><BrandMark /><span>Dealer Catalog</span></div>
          {route.kind === 'apply' && <ApplyForm />}
          {route.kind === 'manufacturer' && <ManufacturerRegisterForm />}
          {route.kind === 'verify' && <VerifyEmail token={route.token} />}
          {route.kind === 'activate' && <ActivateAccount token={route.token} />}
          <p className="login-footnote"><a href="/">Back to sign in</a></p>
        </div>
      </section>
    </main>
  )
}

function ManufacturerRegisterForm() {
  const [companyName, setCompanyName] = useState('')
  const [manufacturerId, setManufacturerId] = useState('')
  const [contactName, setContactName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState<{ message: string; manufacturerId: string; username: string } | null>(null)

  const ready = companyName.trim() !== ''
    && contactName.trim() !== ''
    && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
    && password.length >= 8
    && password === confirm
    && (manufacturerId.trim() === '' || /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(manufacturerId.trim()))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!ready) return
    setBusy(true)
    setError('')
    try {
      const result = await publicApi<{ message: string; manufacturerId: string; username: string }>('/api/onboard/manufacturers', {
        method: 'POST',
        body: JSON.stringify({
          companyName,
          manufacturerId: manufacturerId.trim(),
          contactName,
          email,
          password,
        }),
      })
      setCreated(result)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The manufacturer account could not be created')
    } finally {
      setBusy(false)
    }
  }

  if (created) {
    return (
      <>
        <h1>Manufacturer account ready</h1>
        <p className="muted">{created.message}</p>
        <p>Manufacturer ID: <strong>{created.manufacturerId}</strong></p>
        <p>Username: <strong>{created.username}</strong></p>
        <p className="muted">Share this manufacturer ID with dealers so they can register under your company.</p>
        <a className="button primary large full-width" href="/">Sign in</a>
      </>
    )
  }

  return (
    <>
      <h1>Register as a manufacturer</h1>
      <p className="muted">Create your manufacturer account and choose a password. You can sign in as soon as registration is complete.</p>
      {error && <div className="alert error" role="alert">{error}</div>}
      <RequiredLegend />
      <form className="stack-form" onSubmit={(event) => void submit(event)}>
        <div className="form-grid">
          <label className="span-2"><FieldLabel required>Manufacturer name</FieldLabel><input value={companyName} onChange={(event) => setCompanyName(event.target.value)} maxLength={200} required /></label>
          <label className="span-2"><FieldLabel>Manufacturer ID</FieldLabel><input value={manufacturerId} onChange={(event) => setManufacturerId(event.target.value.toLowerCase())} maxLength={80} placeholder="apex-pumps" /><span className="muted">Leave blank to create an ID from the manufacturer name. Dealers will select this ID when they register.</span></label>
          <label className="span-2"><FieldLabel required>Your name</FieldLabel><input value={contactName} onChange={(event) => setContactName(event.target.value)} maxLength={200} required /></label>
          <label className="span-2"><FieldLabel required>Login email</FieldLabel><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} maxLength={255} required /></label>
          <label><FieldLabel required>Password</FieldLabel><input type="password" value={password} onChange={(event) => setPassword(event.target.value)} minLength={8} maxLength={72} required /></label>
          <label><FieldLabel required>Confirm password</FieldLabel><input type="password" value={confirm} onChange={(event) => setConfirm(event.target.value)} minLength={8} maxLength={72} required /></label>
        </div>
        <button className="button primary large full-width" disabled={busy || !ready}>{busy ? 'Creating account…' : 'Create manufacturer account'}</button>
      </form>
    </>
  )
}

function ApplyForm() {
  const [manufacturers, setManufacturers] = useState<ManufacturerOption[] | null>(null)
  const [tenantId, setTenantId] = useState('')
  const [loadError, setLoadError] = useState('')
  const [dealerName, setDealerName] = useState('')
  const [requestedCode, setRequestedCode] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [note, setNote] = useState('')
  const [details, setDetails] = useState<DealerDetails>({ ...emptyDealerDetails })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [submitted, setSubmitted] = useState('')

  useEffect(() => {
    let active = true
    void publicApi<{ manufacturers: ManufacturerOption[] }>('/api/onboard')
      .then((result) => {
        if (!active) return
        setManufacturers(result.manufacturers)
        setTenantId('')
      })
      .catch((reason: unknown) => {
        if (active) setLoadError(reason instanceof Error ? reason.message : 'Dealer applications are closed right now')
      })
    return () => {
      active = false
    }
  }, [])

  const manufacturer = manufacturers?.find((item) => item.id === tenantId || item.manufacturerId === tenantId)
  const ready = dealerName.trim() !== ''
    && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
    && password.length >= 8
    && password === confirm
    && Boolean(manufacturer)
    && detailsValid({
      ...details,
      contactEmail: details.contactEmail.trim() || email.trim(),
      shipToName: details.shipToName.trim() || dealerName.trim(),
    })

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!ready) return
    setBusy(true)
    setError('')
    try {
      const result = await publicApi<{ message: string }>('/api/onboard/applications', {
        method: 'POST',
        body: JSON.stringify({
          dealerName,
          requestedCode,
          email,
          password,
          tenantId: manufacturer?.manufacturerId ?? manufacturer?.id,
          note,
          ...details,
          shipToName: details.shipToName.trim() || dealerName.trim(),
          contactEmail: details.contactEmail.trim() || email.trim(),
        }),
      })
      setSubmitted(result.message)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The application could not be submitted')
    } finally {
      setBusy(false)
    }
  }

  if (loadError) {
    return (
      <>
        <h1>Dealer registration</h1>
        <div className="alert error" role="alert">{loadError}</div>
      </>
    )
  }

  if (!manufacturers) return <p className="muted">Loading registration</p>

  if (submitted) {
    return (
      <>
        <h1>Request sent</h1>
        <p className="muted">{submitted}</p>
      </>
    )
  }

  return (
    <>
      <h1>{manufacturer ? `Register with ${manufacturer.name}` : 'Register as a dealer'}</h1>
      <p className="muted">Choose the manufacturer ID you want to register under, then submit your dealer details and password. The manufacturer will review the request before you can sign in.</p>
      {error && <div className="alert error" role="alert">{error}</div>}
      <RequiredLegend />
      <form className="stack-form" onSubmit={(event) => void submit(event)}>
        <label>
          <FieldLabel required>Manufacturer ID</FieldLabel>
          <select value={tenantId} onChange={(event) => setTenantId(event.target.value)} required>
            <option value="">Select a manufacturer ID</option>
            {manufacturers.map((item) => (
              <option key={item.id} value={item.manufacturerId}>{item.manufacturerId} — {item.name}</option>
            ))}
          </select>
        </label>
        <div className="form-grid">
          <label className="span-2"><FieldLabel required>Dealer name</FieldLabel><input value={dealerName} onChange={(event) => setDealerName(event.target.value)} maxLength={200} required /></label>
          <label><FieldLabel>Preferred dealer code</FieldLabel><input value={requestedCode} onChange={(event) => setRequestedCode(event.target.value)} maxLength={80} placeholder="DLR-010" /></label>
          <label><FieldLabel required>Login email</FieldLabel><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} maxLength={255} required /></label>
          <label><FieldLabel required>Password</FieldLabel><input type="password" value={password} onChange={(event) => setPassword(event.target.value)} minLength={8} maxLength={72} required /></label>
          <label><FieldLabel required>Confirm password</FieldLabel><input type="password" value={confirm} onChange={(event) => setConfirm(event.target.value)} minLength={8} maxLength={72} required /></label>
        </div>
        <DealerDetailsFields details={details} onChange={setDetails} disabled={busy} />
        <label><FieldLabel>Note to manufacturer</FieldLabel><textarea value={note} onChange={(event) => setNote(event.target.value)} rows={3} maxLength={1000} /></label>
        <button className="button primary large full-width" disabled={busy || !ready}>{busy ? 'Submitting…' : 'Submit request'}</button>
      </form>
    </>
  )
}

function VerifyEmail({ token }: { token: string }) {
  const [message, setMessage] = useState('')
  const [error, setError] = useState(token ? '' : 'This verification link is not valid')

  useEffect(() => {
    if (!token) return
    let active = true
    void publicApi<{ message: string }>('/api/onboard/verify-email', {
      method: 'POST',
      body: JSON.stringify({ token }),
    })
      .then((result) => {
        if (!active) return
        setError('')
        setMessage(result.message)
      })
      .catch((reason: unknown) => {
        if (!active) return
        setMessage('')
        setError(reason instanceof Error ? reason.message : 'This verification link is not valid')
      })
    return () => {
      active = false
    }
  }, [token])

  return (
    <>
      <h1>Email verification</h1>
      {error && <div className="alert error" role="alert">{error}</div>}
      {message && <div className="alert success" role="status">{message}</div>}
      {!error && !message && <p className="muted">Confirming your email…</p>}
    </>
  )
}

function ActivateAccount({ token }: { token: string }) {
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState<{ message: string; username: string } | null>(null)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (password !== confirm) {
      setError('Passwords do not match')
      return
    }
    setBusy(true)
    setError('')
    try {
      const result = await publicApi<{ message: string; username: string }>('/api/onboard/activate', {
        method: 'POST',
        body: JSON.stringify({ token, password }),
      })
      setDone(result)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The password could not be saved')
    } finally {
      setBusy(false)
    }
  }

  if (!token) {
    return (
      <>
        <h1>Set your password</h1>
        <div className="alert error" role="alert">This activation link is not valid</div>
      </>
    )
  }

  if (done) {
    return (
      <>
        <h1>Account ready</h1>
        <p className="muted">{done.message}</p>
        <p>Username: <strong>{done.username}</strong></p>
        <a className="button primary large full-width" href="/">Sign in</a>
      </>
    )
  }

  return (
    <>
      <h1>Set your password</h1>
      <p className="muted">Choose a password for your dealer catalog login.</p>
      {error && <div className="alert error" role="alert">{error}</div>}
      <form className="stack-form" onSubmit={(event) => void submit(event)}>
        <label><FieldLabel required>Password</FieldLabel><input type="password" value={password} onChange={(event) => setPassword(event.target.value)} minLength={8} maxLength={72} required /></label>
        <label><FieldLabel required>Confirm password</FieldLabel><input type="password" value={confirm} onChange={(event) => setConfirm(event.target.value)} minLength={8} maxLength={72} required /></label>
        <button className="button primary large full-width" disabled={busy || password.length < 8}>{busy ? 'Saving…' : 'Save password'}</button>
      </form>
    </>
  )
}
