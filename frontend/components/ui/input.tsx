import type { InputHTMLAttributes, ReactNode, TextareaHTMLAttributes } from 'react'
import { cn } from '@/lib/cn'

export interface FormFieldProps {
  label?: string
  htmlFor?: string
  hint?: string
  error?: string
  required?: boolean
  className?: string
  children: ReactNode
}

/** Wraps form controls with an accessible label, helper hint, and error text. */
export function FormField({
  label,
  htmlFor,
  hint,
  error,
  required,
  className,
  children,
}: FormFieldProps) {
  return (
    <label htmlFor={htmlFor} className={cn('label', className)}>
      {label && (
        <span>
          {label}
          {required ? <span className="ml-1 text-[var(--red)]">*</span> : null}
        </span>
      )}
      {children}
      {error ? (
        <span role="alert" className="field-error">
          {error}
        </span>
      ) : hint ? (
        <span className="field-hint">{hint}</span>
      ) : null}
    </label>
  )
}

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string
  hint?: string
  error?: string
}

/** Styled text input supporting optional label, hint, and accessible error state. */
export function Input({
  label,
  hint,
  error,
  id,
  required,
  className,
  ...props
}: InputProps) {
  const control = (
    <input
      id={id}
      required={required}
      aria-invalid={error ? true : undefined}
      className={cn('field', className)}
      {...props}
    />
  )

  if (!label && !hint && !error) return control

  return (
    <FormField label={label} htmlFor={id} hint={hint} error={error} required={required}>
      {control}
    </FormField>
  )
}

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string
  hint?: string
  error?: string
}

/** Styled multi-line textarea supporting optional label, hint, and error state. */
export function Textarea({
  label,
  hint,
  error,
  id,
  required,
  className,
  rows = 3,
  ...props
}: TextareaProps) {
  const control = (
    <textarea
      id={id}
      rows={rows}
      required={required}
      aria-invalid={error ? true : undefined}
      className={cn('field resize-y', className)}
      {...props}
    />
  )

  if (!label && !hint && !error) return control

  return (
    <FormField label={label} htmlFor={id} hint={hint} error={error} required={required}>
      {control}
    </FormField>
  )
}
