import { Link } from 'react-router-dom'
import { cn } from '@/lib/cn'

/** Navigation or stateful tab strip supporting route links and button tabs. */
export function Tabs({ items, activeId, onSelect, ariaLabel = 'Tabs', className }) {
  const isNavMode = items.some((item) => Boolean(item.href))

  if (isNavMode) {
    return (
      <nav className={cn('sh-tabs', className)} aria-label={ariaLabel}>
        {items.map((item) => {
          const active = item.id === activeId
          if (item.href) {
            return (
              <Link
                key={item.id}
                to={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn('sh-tab', active && 'active')}
              >
                {item.icon}
                <span>{item.label}</span>
                {item.badge !== undefined ? <span className="sh-badge">{item.badge}</span> : null}
              </Link>
            )
          }
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelect?.(item.id)}
              className={cn('sh-tab', active && 'active')}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          )
        })}
      </nav>
    )
  }

  return (
    <div className={cn('sh-tabs', className)} role="tablist" aria-label={ariaLabel}>
      {items.map((item) => {
        const active = item.id === activeId
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onSelect?.(item.id)}
            className={cn('sh-tab', active && 'active')}
          >
            {item.icon}
            <span>{item.label}</span>
            {item.badge !== undefined ? <span className="sh-badge">{item.badge}</span> : null}
          </button>
        )
      })}
    </div>
  )
}
