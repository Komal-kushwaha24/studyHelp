import type { SelectHTMLAttributes } from 'react'
import { cn } from '@/lib/cn'
import { FormField } from './input'

export interface SelectOption {
  label: string
  value: string
  disabled?: boolean
}

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: string
  hint?: string
  error?: string
  options?: SelectOption[]
}

/** Styled native select input matching StudyHelp form controls. */
export function Select({
  label,
  hint,
  error,
  options,
  id,
  required,
  className,
  children,
  ...props
}: SelectProps) {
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
