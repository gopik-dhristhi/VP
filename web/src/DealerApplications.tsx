import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { api, type DealerApplication, type DealerApplicationStatus } from './api'
import { FieldLabel } from './RequiredMark'
import { Drawer, EmptyState, PageHeader, SearchBox, Segmented } from './ui'

const statusLabels: Record<DealerApplicationStatus, string> = {
  PENDING_EMAIL: 'Ready for review',
  PENDING_REVIEW: 'Ready for review',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
}

export function DealerApplicationsPanel({
  token,
  query,
  setQuery,
  busy,
  alerts,
  runAction,
  refresh,
  onOpenDealer,
}: {
  token: string
  query: string
  setQuery: (value: string) => void
  busy: boolean
  alerts: ReactNode
  runAction: (action: () => Promise<void>) => Promise<void>
  refresh: (message?: string) => Promise<void>
  onOpenDealer: (dealerId: string) => void
}) {
  const [applications, setApplications] = useState<DealerApplication[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [filter, setFilter] = useState<'review' | 'all'>('review')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selected, setSelected] = useState<DealerApplication | null>(null)
  const [code, setCode] = useState('')
  const [reason, setReason] = useState('')
  const [activateUrl, setActivateUrl] = useState('')

  const reload = async () => {
    const loaded = await api<DealerApplication[]>('/api/admin/dealer-applications', token)
    setApplications(loaded)
    setLoadError('')
  }

  useEffect(() => {
    let active = true
    void api<DealerApplication[]>('/api/admin/dealer-applications', token)
      .then((loaded) => {
        if (!active) return
        setApplications(loaded)
        setLoadError('')
      })
      .catch((reason: unknown) => {
        if (active) setLoadError(reason instanceof Error ? reason.message : 'Unable to load dealer applications')
      })
    return () => {
      active = false
    }
  }, [token])

  useEffect(() => {
    if (!selectedId) {
      setSelected(null)
      return
    }
    let active = true
    void api<DealerApplication>(`/api/admin/dealer-applications/${encodeURIComponent(selectedId)}`, token)
      .then((application) => {
        if (!active) return
        setSelected(application)
        setCode(application.suggestedCode || application.requestedCode)
        setReason('')
        setActivateUrl(application.activateUrl ?? '')
      })
      .catch((reason: unknown) => {
        if (active) setLoadError(reason instanceof Error ? reason.message : 'Unable to load this application')
      })
    return () => {
      active = false
    }
  }, [selectedId, token])

  const visible = useMemo(() => {
    const normalized = query.trim().toLowerCase()
    return (applications ?? []).filter((application) => {
      if (filter === 'review' && application.status !== 'PENDING_REVIEW' && application.status !== 'PENDING_EMAIL') return false
      if (!normalized) return true
      return `${application.dealerName} ${application.email} ${application.requestedCode}`.toLowerCase().includes(normalized)
    })
  }, [applications, filter, query])

  const reviewCount = applications?.filter((application) => application.status === 'PENDING_REVIEW' || application.status === 'PENDING_EMAIL').length ?? 0

  const approve = async (event: FormEvent) => {
    event.preventDefault()
    if (!selected) return
    await runAction(async () => {
      const approved = await api<DealerApplication>(`/api/admin/dealer-applications/${encodeURIComponent(selected.id)}/approve`, token, {
        method: 'POST',
        body: JSON.stringify({ code }),
      })
      setActivateUrl(approved.activateUrl ?? '')
      setSelected(approved)
      await reload()
      await refresh('Dealer application approved.')
    })
  }

  const reject = async (event: FormEvent) => {
    event.preventDefault()
    if (!selected) return
    await runAction(async () => {
      await api(`/api/admin/dealer-applications/${encodeURIComponent(selected.id)}/reject`, token, {
        method: 'POST',
        body: JSON.stringify({ reason }),
      })
      setSelectedId(null)
      await reload()
      await refresh('Dealer application rejected.')
    })
  }

  const resend = async () => {
    if (!selected) return
    await runAction(async () => {
      const result = await api<{ activateUrl?: string }>(`/api/admin/dealer-applications/${encodeURIComponent(selected.id)}/resend-activation`, token, {
        method: 'POST',
      })
      setActivateUrl(result.activateUrl ?? '')
      await refresh('Activation link sent.')
    })
  }

  return (
    <>
      <PageHeader
        title="Dealer applications"
        description="Review dealer registration requests. Approved dealers still need product assignments before they can order."
      />
      {alerts}
      {loadError && <div className="alert error" role="alert">{loadError}</div>}
      <div className="toolbar">
        <Segmented
          label="Application status"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'review', label: 'Open', count: applications?.filter((application) => application.status === 'PENDING_REVIEW' || application.status === 'PENDING_EMAIL').length },
            { value: 'all', label: 'All', count: applications?.length },
          ]}
        />
        <SearchBox value={query} onChange={setQuery} label="Search applications" placeholder="Search by dealer, email, or code" />
      </div>
      {applications && visible.length === 0 ? (
        <EmptyState
          icon="dealers"
          title={filter === 'review' ? 'No open applications' : 'No applications yet'}
          detail={reviewCount === 0 ? 'New dealer registrations appear here for review.' : 'Try another search.'}
        />
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Dealer</th>
                <th scope="col">Status</th>
                <th scope="col" className="hide-sm">Email</th>
                <th scope="col" className="hide-md">Submitted</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((application) => (
                <tr key={application.id} className="clickable-row" onClick={() => setSelectedId(application.id)}>
                  <td>
                    <div className="product-info">
                      <button className="row-link" type="button" onClick={(event) => { event.stopPropagation(); setSelectedId(application.id) }}>{application.dealerName}</button>
                      <span className="sku">{application.requestedCode || 'No preferred code'}</span>
                    </div>
                  </td>
                  <td>{statusLabels[application.status]}</td>
                  <td className="hide-sm">{application.email}</td>
                  <td className="hide-md">{new Date(application.createdAt).toLocaleString('en-IN')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Drawer
        open={Boolean(selectedId)}
        title={selected?.dealerName ?? 'Application'}
        description={selected ? statusLabels[selected.status] : 'Loading application'}
        onClose={() => setSelectedId(null)}
      >
        {selected && (
          <div className="stack-form">
            <dl className="detail-grid application-detail">
              <div><dt>Login email</dt><dd>{selected.email}</dd></div>
              <div><dt>Contact</dt><dd>{selected.contact.contactPerson}</dd></div>
              <div><dt>Phone</dt><dd>{selected.contact.contactPhone}</dd></div>
              <div><dt>GSTIN</dt><dd>{selected.contact.gstin || '—'}</dd></div>
              <div className="span-2"><dt>Address</dt><dd>{[selected.contact.addressLine1, selected.contact.city, selected.contact.state, selected.contact.postalCode].filter(Boolean).join(', ')}</dd></div>
              {selected.note && <div className="span-2"><dt>Note</dt><dd>{selected.note}</dd></div>}
              {selected.rejectReason && <div className="span-2"><dt>Rejection reason</dt><dd>{selected.rejectReason}</dd></div>}
            </dl>

            {(selected.status === 'PENDING_REVIEW' || selected.status === 'PENDING_EMAIL') && (
              <>
                <form className="stack-form" onSubmit={(event) => void approve(event)}>
                  <label><FieldLabel required>Dealer code</FieldLabel><input value={code} onChange={(event) => setCode(event.target.value)} maxLength={80} required /></label>
                  <button className="button primary" disabled={busy || !code.trim()}>Approve dealer</button>
                </form>
                <form className="stack-form" onSubmit={(event) => void reject(event)}>
                  <label><FieldLabel required>Reason for rejection</FieldLabel><textarea value={reason} onChange={(event) => setReason(event.target.value)} rows={2} maxLength={500} required /></label>
                  <button className="button danger-quiet" disabled={busy || !reason.trim()}>Reject application</button>
                </form>
              </>
            )}

            {selected.status === 'APPROVED' && (
              <>
                {activateUrl && (
                  <div className="alert success" role="status">
                    Local activation link: <a href={activateUrl}>{activateUrl}</a>
                  </div>
                )}
                <div className="form-footer">
                  {selected.dealerId && <button className="button primary" type="button" onClick={() => onOpenDealer(selected.dealerId!)}>Open dealer</button>}
                  {activateUrl && <button className="button quiet" type="button" disabled={busy} onClick={() => void resend()}>Resend activation link</button>}
                </div>
              </>
            )}
          </div>
        )}
      </Drawer>
    </>
  )
}
