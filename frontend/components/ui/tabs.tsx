'use client'

import Link from 'next/link'
import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'

export interface TabItem {
  id: string
  label: string
  href?: string
  icon?: ReactNode
  badge?: string | number
}

export interface TabsProps {
  items: TabItem[]
  activeId: string
  onSelect?: (id: string) => void
  ariaLabel?: string
  className?: string
}

/** Navigation or stateful tab strip supporting route links and button tabs. */
export function Tabs({
  items,
  activeId,
  onSelect,
  ariaLabel = 'Tabs',
  className,
}: TabsProps) {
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
                href={item.href}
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
