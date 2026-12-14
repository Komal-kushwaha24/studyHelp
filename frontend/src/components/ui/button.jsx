import { cn } from '@/lib/cn'

const variantClasses = {
  primary: '',
  secondary: 'sh-btn--secondary',
  outline: 'sh-btn--outline',
  ghost: 'sh-btn--ghost',
  destructive: 'sh-btn--destructive',
}

const sizeClasses = {
  sm: 'sh-btn--sm',
  md: '',
  lg: 'sh-btn--lg',
  icon: 'sh-btn--icon',
}

/** Returns consistent StudyHelp button class names for buttons or styled links. */
export function buttonVariants({
  variant = 'primary',
  size = 'md',
  fullWidth = false,
  className,
} = {}) {
  return cn(
    'sh-btn',
    variantClasses[variant],
    sizeClasses[size],
    fullWidth && 'w-full',
    className,
  )
}

/** Accessible StudyHelp button primitive with standardized variants and sizes. */
export function Button({
  variant = 'primary',
  size = 'md',
  fullWidth = false,
  type = 'button',
  className,
  ...props
}) {
  return (
    <button
      type={type}
      className={buttonVariants({ variant, size, fullWidth, className })}
      {...props}
    />
  )
}
