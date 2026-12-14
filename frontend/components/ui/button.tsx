import type { ButtonHTMLAttributes } from 'react'
import { cn } from '@/lib/cn'

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'destructive'
export type ButtonSize = 'sm' | 'md' | 'lg' | 'icon'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  fullWidth?: boolean
}

const variantClasses: Record<ButtonVariant, string> = {
  primary: '',
  secondary: 'sh-btn--secondary',
  outline: 'sh-btn--outline',
  ghost: 'sh-btn--ghost',
  destructive: 'sh-btn--destructive',
}

const sizeClasses: Record<ButtonSize, string> = {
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
}: {
  variant?: ButtonVariant
  size?: ButtonSize
  fullWidth?: boolean
  className?: string
} = {}): string {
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
}: ButtonProps) {
  return (
    <button
      type={type}
      className={buttonVariants({ variant, size, fullWidth, className })}
      {...props}
    />
  )
}
