import { cn } from '@/lib/cn'

const variantClasses = {
  primary: '',
  secondary: 'sh-badge--secondary',
  outline: 'sh-badge--outline',
  success: 'sh-badge--success',
  warning: 'sh-badge--warning',
  danger: 'sh-badge--danger',
}

/** Compact status pill or label badge using semantic StudyHelp color tokens. */
export function Badge({ variant = 'primary', className, ...props }) {
  return <span className={cn('sh-badge', variantClasses[variant], className)} {...props} />
}
