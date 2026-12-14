'use client'

import Link from 'next/link'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/lib/cn'

export interface DropdownProps {
  trigger: (props: { open: boolean; toggle: () => void }) => ReactNode
  children: (close: () => void) => ReactNode
  align?: 'left' | 'right'
  direction?: 'down' | 'up'
  ariaLabel?: string
  className?: string
  menuClassName?: string
}

/** Accessible dropdown menu supporting upward/downward placement, Escape, and outside clicks. */
export function Dropdown({
  trigger,
  children,
  align = 'right',
  direction = 'down',
  ariaLabel = 'Menu',
  className,
  menuClassName,
}: DropdownProps) {
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpen(false)
      }
    }

    function onMouseDown(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('mousedown', onMouseDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('mousedown', onMouseDown)
    }
  }, [open])

  const placementClass =
    direction === 'up'
      ? 'sh-dropdown-menu--up'
      : align === 'left'
        ? 'sh-dropdown-menu--down-left'
        : 'sh-dropdown-menu--down-right'

  return (
    <div ref={containerRef} className={cn('sh-dropdown', className)}>
      {trigger({ open, toggle: () => setOpen((prev) => !prev) })}
      {open ? (
        <div
          role="menu"
          aria-label={ariaLabel}
          className={cn('sh-dropdown-menu', placementClass, menuClassName)}
        >
          {children(() => setOpen(false))}
        </div>
      ) : null}
    </div>
  )
}

export function DropdownItem({
  href,
  icon,
  children,
  onClick,
  className,
}: {
  href?: string
  icon?: ReactNode
  children: ReactNode
  onClick?: () => void
  className?: string
}) {
  if (href) {
    return (
      <Link
        href={href}
        role="menuitem"
        className={cn('profile-menu-item', className)}
        onClick={onClick}
      >
        {icon}
        <span>{children}</span>
      </Link>
    )
  }

  return (
    <button
      type="button"
      role="menuitem"
      className={cn('profile-menu-item', className)}
      onClick={onClick}
    >
      {icon}
      <span>{children}</span>
    </button>
  )
}

export function DropdownSeparator() {
  return <hr className="divider my-1" />
}
