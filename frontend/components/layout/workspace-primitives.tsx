'use client'

import Link from 'next/link'
import type { ReactNode } from 'react'
import { ChevronDown, Menu, X } from 'lucide-react'
import { cn } from '@/lib/cn'
import { Dropdown, DropdownItem, DropdownSeparator } from '@/components/ui/dropdown'

export interface SidebarNavItemProps {
  href: string
  label: string
  icon?: ReactNode
  active?: boolean
  onNavigate?: () => void
}

/** Reusable sidebar navigation link with consistent active styling. */
export function SidebarNavItem({
  href,
  label,
  icon,
  active = false,
  onNavigate,
}: SidebarNavItemProps) {
  return (
    <Link
      href={href}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={cn('side-link', active && 'active')}
    >
      {icon}
      <span>{label}</span>
    </Link>
  )
}

/** Section grouping label + nav items for the StudyHelp sidebar. */
export function SidebarNavGroup({
  title,
  ariaLabel,
  children,
}: {
  title: string
  ariaLabel?: string
  children: ReactNode
}) {
  return (
    <div>
      <div className="nav-label">{title}</div>
      <nav aria-label={ariaLabel ?? title}>{children}</nav>
    </div>
  )
}

/** Reusable sidebar container supporting responsive drawer state on mobile. */
export function SidebarNav({
  brand,
  open,
  onClose,
  children,
  footer,
}: {
  brand: ReactNode
  open: boolean
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
}) {
  return (
    <>
      {open ? (
        <div className="sidebar-backdrop" aria-hidden="true" onClick={onClose} />
      ) : null}
      <aside className={cn('sidebar', open && 'open')} aria-label="Sidebar">
        <div className="between">
          {brand}
          <button
            type="button"
            className="icon-button mobile-only"
            aria-label="Close navigation menu"
            onClick={onClose}
          >
            <X size={17} />
          </button>
        </div>
        {children}
        {footer ? <div className="side-bottom">{footer}</div> : null}
      </aside>
    </>
  )
}

/** Reusable mobile drawer trigger button for topbars. */
export function MobileNavDrawer({
  open = false,
  onOpen,
  label = 'Open navigation',
}: {
  open?: boolean
  onOpen: () => void
  label?: string
}) {
  return (
    <button
      type="button"
      className="icon-button mobile-only"
      onClick={onOpen}
      aria-label={label}
      aria-expanded={open}
    >
      <Menu size={18} />
    </button>
  )
}

/** Reusable topbar layout separating left navigation/search from right utility actions. */
export function Topbar({
  left,
  right,
  className,
}: {
  left: ReactNode
  right: ReactNode
  className?: string
}) {
  return (
    <header className={cn('topbar', className)}>
      <div className="row">{left}</div>
      <div className="row">{right}</div>
    </header>
  )
}

/** Main workspace content container adhering to StudyHelp width and spacing tokens. */
export function PageContainer({
  children,
  className,
}: {
  children: ReactNode
  className?: string
}) {
  return <main className={cn('content', className)}>{children}</main>
}

export interface ProfileMenuAction {
  label: string
  href?: string
  icon?: ReactNode
  onClick?: () => void
  separatorBefore?: boolean
}

/** Reusable sidebar profile menu button and upward dropdown built on Dropdown primitives. */
export function ProfileMenu({
  name,
  subtitle,
  actions,
}: {
  name: string
  subtitle?: string
  actions: ProfileMenuAction[]
}) {
  const initial = name.trim()[0]?.toUpperCase() || 'S'

  return (
    <div className="side-profile-wrap">
      <Dropdown
        direction="up"
        ariaLabel="Account menu"
        className="w-full"
        trigger={({ open, toggle }) => (
          <button
            type="button"
            className="side-profile row"
            aria-expanded={open}
            aria-haspopup="menu"
            onClick={toggle}
          >
            <div className="avatar">{initial}</div>
            <div className="min-w-0 flex-1">
              <strong className="small block truncate">{name}</strong>
              {subtitle ? <div className="tiny muted truncate">{subtitle}</div> : null}
            </div>
            <ChevronDown size={15} className="muted" />
          </button>
        )}
      >
        {(close) => (
          <>
            {actions.map((action, idx) => (
              <div key={`${action.label}-${idx}`}>
                {action.separatorBefore ? <DropdownSeparator /> : null}
                <DropdownItem
                  href={action.href}
                  icon={action.icon}
                  onClick={() => {
                    action.onClick?.()
                    close()
                  }}
                >
                  {action.label}
                </DropdownItem>
              </div>
            ))}
          </>
        )}
      </Dropdown>
    </div>
  )
}

/** Outer workspace structural shell combining sidebar and main column. */
export function WorkspaceShell({
  sidebar,
  topbar,
  children,
}: {
  sidebar: ReactNode
  topbar: ReactNode
  children: ReactNode
}) {
  return (
    <div className="app-shell">
      {sidebar}
      <div className="app-main">
        {topbar}
        <PageContainer>{children}</PageContainer>
      </div>
    </div>
  )
}
