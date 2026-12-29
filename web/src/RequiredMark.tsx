export function RequiredMark() {
  return (
    <span className="required-mark" aria-hidden="true" title="Required">*</span>
  )
}

export function FieldLabel({ children, required = false }: { children: string; required?: boolean }) {
  return (
    <span className="field-label">
      {children}
      {required ? <RequiredMark /> : null}
    </span>
  )
}

export function RequiredLegend() {
  return (
    <p className="required-legend">
      <RequiredMark /> Required
    </p>
  )
}
