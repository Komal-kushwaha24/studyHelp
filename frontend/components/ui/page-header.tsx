import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { Breadcrumbs, type BreadcrumbItem } from './breadcrumbs'

export interface PageHeaderProps {
  title: string
  description?: string
  eyebrow?: string
  breadcrumbs?: BreadcrumbItem[]
  action?: ReactNode
  className?: string
}

/** Consistent top-of-page heading block with optional breadcrumbs, eyebrow, and action slot. */
export function PageHeader({
  title,
  description,
  eyebrow,
  breadcrumbs,
  action,
  className,
}: PageHeaderProps) {
  return (
    <div className={cn('mb-6', className)}>
      {breadcrumbs && breadcrumbs.length > 0 ? <Breadcrumbs items={breadcrumbs} /> : null}
      <div className="page-heading mb-0">
        <div>
          {eyebrow ? <span className="eyebrow mb-1.5 block">{eyebrow}</span> : null}
          <h1>{title}</h1>
          {description ? <p>{description}</p> : null}
        </div>
        {action}
      </div>
    </div>
  )
}
