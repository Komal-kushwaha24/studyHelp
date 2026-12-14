import type { HTMLAttributes } from 'react'
import { cn } from '@/lib/cn'

export type BadgeVariant =
  | 'primary'
  | 'secondary'
  | 'outline'
  | 'success'
  | 'warning'
  | 'danger'

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant
}

const variantClasses: Record<BadgeVariant, string> = {
  primary: '',
  secondary: 'sh-badge--secondary',
  outline: 'sh-badge--outline',
  success: 'sh-badge--success',
  warning: 'sh-badge--warning',
  danger: 'sh-badge--danger',
}

/** Compact status pill or label badge using semantic StudyHelp color tokens. */
export function Badge({ variant = 'primary', className, ...props }: BadgeProps) {
  return <span className={cn('sh-badge', variantClasses[variant], className)} {...props} />
}
