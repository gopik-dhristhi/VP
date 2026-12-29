import type { DealerDetails } from './api'
import { detailFieldError, detailSections } from './dealerDetails'
import { FieldLabel } from './RequiredMark'

export function DealerDetailsFields({
  details,
  onChange,
  disabled,
}: {
  details: DealerDetails
  onChange: (details: DealerDetails) => void
  disabled: boolean
}) {
  return (
    <>
      {detailSections.map((section) => (
        <fieldset className="form-section details-section" key={section.title} disabled={disabled}>
          <legend>{section.title}</legend>
          <div className="form-grid">
            {section.fields.map((field) => {
              const value = details[field.key]
              const required = Boolean(field.required)
              const error = detailFieldError(field.key, value)
              const update = (next: string) => onChange({ ...details, [field.key]: next })
              return (
                <label key={field.key} className={field.wide ? 'span-2' : undefined}>
                  <FieldLabel required={required}>{field.label}</FieldLabel>
                  {field.multiline ? (
                    <textarea value={value} onChange={(event) => update(event.target.value)} rows={2} maxLength={field.max} placeholder={field.placeholder} required={required} />
                  ) : (
                    <input
                      type={field.type ?? 'text'}
                      value={value}
                      onChange={(event) => update(field.key === 'gstin' ? event.target.value.toUpperCase() : event.target.value)}
                      maxLength={field.max}
                      placeholder={field.placeholder}
                      required={required}
                      aria-invalid={error ? true : undefined}
                    />
                  )}
                  {error && <span className="field-error">{error}</span>}
                </label>
              )
            })}
          </div>
        </fieldset>
      ))}
    </>
  )
}
