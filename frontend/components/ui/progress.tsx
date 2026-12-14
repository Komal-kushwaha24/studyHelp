import { cn } from '@/lib/cn'

export interface ProgressProps {
  value: number
  max?: number
  size?: 'sm' | 'md'
  tone?: 'primary' | 'success' | 'warning'
  label?: string
  showValue?: boolean
  className?: string
}

/** Accessible linear progress bar with optional label and semantic fill tone. */
export function Progress({
  value,
  max = 100,
  size = 'sm',
  tone = 'primary',
  label,
  showValue = false,
  className,
}: ProgressProps) {
  const safeMax = max > 0 ? max : 100
  const percent = Math.max(0, Math.min(100, Math.round((value / safeMax) * 100)))

  const fillClass =
    tone === 'success'
      ? 'progress-fill--success'
      : tone === 'warning'
        ? 'progress-fill--warning'
        : ''

  return (
    <div className={cn('w-full', className)}>
      {label || showValue ? (
        <div className="between small mb-1.5">
          <span className="muted">{label}</span>
          {showValue ? <strong>{percent}%</strong> : null}
        </div>
      ) : null}
      <div
        className={cn('progress', size === 'md' && 'progress--md')}
        role="progressbar"
        aria-label={label}
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <span className={fillClass} style={{ width: `${percent}%` }} />
      </div>
    </div>
  )
}
