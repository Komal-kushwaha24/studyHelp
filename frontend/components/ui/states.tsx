import type { ReactNode } from 'react'
import { AlertTriangle, Inbox } from 'lucide-react'
import { cn } from '@/lib/cn'

/** Empty-state panel for zero-item lists, missing search matches, and unstarted modules. */
export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: ReactNode
  title: string
  description?: string
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('sh-card sh-state', className)}>
      <div className="sh-state-icon" aria-hidden="true">
        {icon ?? <Inbox size={20} />}
      </div>
      <div className="stack gap-1.5">
        <strong className="text-[var(--foreground)]">{title}</strong>
        {description ? <p className="small muted max-w-md">{description}</p> : null}
      </div>
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  )
}

/** Animated shimmer placeholder block for loading skeletons. */
export function Skeleton({
  className,
  width,
  height,
}: {
  className?: string
  width?: string | number
  height?: string | number
}) {
  return (
    <span
      aria-hidden="true"
      className={cn('sh-skeleton', className)}
      style={{ width, height }}
    />
  )
}

/** Accessible loading panel with optional skeleton lines or custom status message. */
export function LoadingState({
  label = 'Loading...',
  rows = 3,
  className,
}: {
  label?: string
  rows?: number
  className?: string
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn('sh-card p-5 stack', className)}
    >
      <div className="row">
        <span className="sh-badge">Loading</span>
        <span className="small muted">{label}</span>
      </div>
      <div className="stack gap-2.5">
        {Array.from({ length: rows }).map((_, idx) => (
          <Skeleton
            key={idx}
            height={14}
            width={idx === rows - 1 ? '62%' : '100%'}
          />
        ))}
      </div>
    </div>
  )
}

/** Consistent error presentation block with optional retry and secondary navigation actions. */
export function ErrorState({
  title = 'Something went wrong',
  description = 'An unexpected issue occurred while loading this view.',
  badge = 'Error',
  action,
  className,
}: {
  title?: string
  description?: string
  badge?: string
  action?: ReactNode
  className?: string
}) {
  return (
    <div role="alert" className={cn('sh-card sh-state', className)}>
      <div className="sh-state-icon sh-state-icon--danger" aria-hidden="true">
        <AlertTriangle size={20} />
      </div>
      <span className="sh-badge sh-badge--danger">{badge}</span>
      <div className="stack gap-1.5">
        <h2 className="section-title text-[var(--foreground)]">{title}</h2>
        <p className="small muted max-w-md">{description}</p>
      </div>
      {action ? <div className="row mt-1 flex-wrap justify-center">{action}</div> : null}
    </div>
  )
}
