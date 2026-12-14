import { Fragment } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/cn'

/** Semantic breadcrumb trail for nested StudyHelp workspace routes. */
export function Breadcrumbs({ items, className }) {
  if (items.length === 0) return null

  return (
    <nav className={cn('sh-breadcrumbs', className)} aria-label="Breadcrumb">
      {items.map((item, idx) => {
        const isLast = idx === items.length - 1
        return (
          <Fragment key={`${item.label}-${idx}`}>
            {idx > 0 ? <ChevronRight size={13} aria-hidden="true" /> : null}
            {item.href && !isLast ? (
              <Link to={item.href}>{item.label}</Link>
            ) : (
              <span aria-current={isLast ? 'page' : undefined}>{item.label}</span>
            )}
          </Fragment>
        )
      })}
    </nav>
  )
}
