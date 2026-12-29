import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { api, type Product } from './api'
import {
  PRODUCT_IMPORT_MAX_BYTES,
  detectTransferFormat,
  downloadProductTemplate,
  downloadProducts,
  productTransferFields,
  type ProductImportResult,
  type TransferFormat,
} from './productFile'
import { Drawer, Icon } from './ui'

export function ProductExportMenu({ products }: { products: Product[] }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent) {
        if (event.key === 'Escape') setOpen(false)
      } else if (!ref.current?.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', close)
    }
  }, [open])

  const exportAs = (format: TransferFormat) => {
    setOpen(false)
    downloadProducts(products, format)
  }

  return (
    <div className="export-menu" ref={ref}>
      <button
        className="button quiet"
        type="button"
        disabled={products.length === 0}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <Icon name="download" size={16} />Export<Icon name="chevron" size={14} />
      </button>
      {open && (
        <div className="export-menu-panel" role="menu" aria-label="Export products">
          <p className="muted small-text">All {products.length} products, including archived</p>
          <button className="account-menu-option" type="button" role="menuitem" onClick={() => exportAs('json')}>Download JSON</button>
          <button className="account-menu-option" type="button" role="menuitem" onClick={() => exportAs('csv')}>Download CSV</button>
        </div>
      )}
    </div>
  )
}

type ImportFile = { name: string; format: TransferFormat; content: string }

export function ProductImportDrawer({
  open,
  busy,
  error,
  token,
  runAction,
  onClose,
  onImported,
}: {
  open: boolean
  busy: boolean
  error: string
  token: string
  runAction: (action: () => Promise<void>) => Promise<void>
  onClose: () => void
  onImported: (message: string) => Promise<void>
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const requestRef = useRef(0)
  const [file, setFile] = useState<ImportFile | null>(null)
  const [result, setResult] = useState<ProductImportResult | null>(null)
  const [checking, setChecking] = useState(false)
  const [fileError, setFileError] = useState('')
  const [submitted, setSubmitted] = useState(false)

  const send = (target: ImportFile, dryRun: boolean) => api<ProductImportResult>('/api/admin/products/import', token, {
    method: 'POST',
    body: JSON.stringify({ format: target.format, content: target.content, dryRun }),
  })

  const close = () => {
    requestRef.current += 1
    setFile(null)
    setResult(null)
    setChecking(false)
    setFileError('')
    setSubmitted(false)
    onClose()
  }

  const selectFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files?.[0]
    event.target.value = ''
    if (!selected) return

    const request = ++requestRef.current
    setFile(null)
    setResult(null)
    setFileError('')
    setSubmitted(false)
    setChecking(false)

    const format = detectTransferFormat(selected.name)
    if (!format) {
      setFileError('Choose a .json or .csv file.')
      return
    }
    if (selected.size === 0) {
      setFileError('The file is empty.')
      return
    }
    if (selected.size > PRODUCT_IMPORT_MAX_BYTES) {
      setFileError('Import files must be 2 MB or smaller.')
      return
    }

    setChecking(true)
    try {
      const target = { name: selected.name, format, content: await selected.text() }
      if (request !== requestRef.current) return
      setFile(target)
      const preview = await send(target, true)
      if (request === requestRef.current) setResult(preview)
    } catch (reason) {
      if (request === requestRef.current) setFileError(reason instanceof Error ? reason.message : 'Unable to read this file')
    } finally {
      if (request === requestRef.current) setChecking(false)
    }
  }

  const ready = Boolean(file && result && result.errorCount === 0 && result.created + result.updated > 0)

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!file || !ready) return
    setSubmitted(true)
    await runAction(async () => {
      const outcome = await send(file, false)
      if (!outcome.applied) {
        setResult(outcome)
        return
      }
      close()
      await onImported(`Products imported: ${outcome.created} added, ${outcome.updated} updated.`)
    })
  }

  return (
    <Drawer
      open={open}
      title="Import products"
      description="Upload a JSON or CSV file. Matching SKUs are updated and new SKUs are added."
      error={submitted ? error : ''}
      onClose={close}
    >
      <form className="stack-form" onSubmit={submit}>
        <div className="import-drop">
          <Icon name="upload" size={22} />
          {file ? <strong>{file.name}</strong> : <span className="muted">JSON or CSV, up to 2 MB and 1,000 products</span>}
          <input ref={inputRef} hidden type="file" accept=".json,.csv,application/json,text/csv" onChange={(event) => void selectFile(event)} />
          <button className="button quiet" type="button" disabled={busy || checking} onClick={() => inputRef.current?.click()}>
            {file ? 'Choose another file' : 'Choose file'}
          </button>
        </div>

        {fileError && <div className="alert error" role="alert">{fileError}</div>}
        {checking && <p className="muted" role="status">Checking file…</p>}

        {result && result.errorCount > 0 && (
          <div className="alert error import-errors" role="alert">
            <strong>Fix {result.errorCount === 1 ? 'this problem' : `these ${result.errorCount} problems`} before importing. Nothing was saved.</strong>
            <ul>
              {result.errors.map((issue, index) => (
                <li key={`${issue.row}-${index}`}>
                  {file?.format === 'csv' ? 'Line' : 'Item'} {issue.row}{issue.sku && ` (${issue.sku})`}: {issue.message}
                </li>
              ))}
            </ul>
            {result.errorCount > result.errors.length && <p>Showing the first {result.errors.length}.</p>}
          </div>
        )}

        {result && result.errorCount === 0 && (
          <div className="import-summary" role="status">
            <div><strong>{result.created}</strong><span>New</span></div>
            <div><strong>{result.updated}</strong><span>Updated</span></div>
            <div><strong>{result.unchanged}</strong><span>Unchanged</span></div>
          </div>
        )}
        {result && result.errorCount === 0 && !ready && <p className="muted">Every product in this file already matches the catalog.</p>}

        <div className="import-help">
          <h3>File format</h3>
          <p className="muted small-text">Each product needs a <code>sku</code>. New products also need <code>name</code> and <code>price</code>. Fields left out of the file keep their current values on existing products. Images and dealer assignments stay as they are.</p>
          <p className="import-fields">{productTransferFields.join(', ')}</p>
          <div className="profile-picture-actions">
            <button className="button quiet small" type="button" onClick={() => downloadProductTemplate('json')}>JSON template</button>
            <button className="button quiet small" type="button" onClick={() => downloadProductTemplate('csv')}>CSV template</button>
          </div>
        </div>

        <div className="form-footer">
          <button className="button quiet" type="button" disabled={busy} onClick={close}>Cancel</button>
          <button className="button primary" disabled={busy || checking || !ready}>Import products</button>
        </div>
      </form>
    </Drawer>
  )
}
