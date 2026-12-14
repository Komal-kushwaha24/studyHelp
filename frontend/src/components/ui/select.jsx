import { cn } from '@/lib/cn'
import { FormField } from './input'

/** Styled native select input matching StudyHelp form controls. */
export function Select({ label, hint, error, options, id, required, className, children, ...props }) {
  const control = (
    <select
      id={id}
      required={required}
      aria-invalid={error ? true : undefined}
      className={cn('field', className)}
      {...props}
    >
      {options
        ? options.map((opt) => (
            <option key={opt.value} value={opt.value} disabled={opt.disabled}>
              {opt.label}
            </option>
          ))
        : children}
    </select>
  )

  if (!label && !hint && !error) return control

  return (
    <FormField label={label} htmlFor={id} hint={hint} error={error} required={required}>
      {control}
    </FormField>
  )
}
