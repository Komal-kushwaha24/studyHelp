'use client'

import Link from 'next/link'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import {
  Suspense,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import {
  BookOpen,
  ChartNoAxesCombined,
  CircleHelp,
  Compass,
  FileText,
  GraduationCap,
  Layers3,
  LayoutDashboard,
  LogOut,
  MessageCircle,
  Moon,
  Palette,
  Search,
  Settings,
  Sun,
  Target,
  UserRound,
  X,
} from 'lucide-react'
import {
  MobileNavDrawer,
  ProfileMenu,
  SidebarNav,
  SidebarNavGroup,
  SidebarNavItem,
  Topbar,
  WorkspaceShell,
} from '@/components/layout/workspace-primitives'
import {
  EmptyState,
  Modal as UIModal,
  PageHeader as UIPageHeader,
  Progress as UIProgress,
  Tabs,
  buttonVariants,
} from '@/components/ui'
import { useAppState } from './app-state'

export function Brand() {
  return (
    <span className="brand">
      <span className="brand-mark">
        <GraduationCap size={20} />
      </span>
      <span>
        Study<i>Help</i>
      </span>
    </span>
  )
}

export function Progress({ value }: { value: number }) {
  return <UIProgress value={value} />
}

export function PageHeader({
  title,
  description,
  action,
}: {
  title: string
  description?: string
  action?: ReactNode
}) {
  return <UIPageHeader title={title} description={description} action={action} />
}

export function CourseTabs({ id, active }: { id: string; active: string }) {
  const items = [
    { id: '', label: 'Overview', href: `/courses/${id}` },
    { id: 'documents', label: 'Documents', href: `/courses/${id}/documents` },
    { id: 'tutor', label: 'MissTea', href: `/courses/${id}/tutor` },
    { id: 'learn', label: 'Learn', href: `/courses/${id}/learn` },
    { id: 'quizzes', label: 'Quizzes', href: `/courses/${id}/quizzes` },
    { id: 'flashcards', label: 'Flashcards', href: `/courses/${id}/flashcards` },
  ]

  return <Tabs items={items} activeId={active} ariaLabel="Course navigation" />
}

export function Modal({
  title,
  children,
  onClose,
}: {
  title: string
  children: ReactNode
  onClose: () => void
}) {
  return (
    <UIModal title={title} onClose={onClose}>
      {children}
    </UIModal>
  )
}

function TopbarSearch({ onOpenPalette }: { onOpenPalette: () => void }) {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const { searchSyncSeq, bumpSearchSync } = useAppState()
  const urlQuery = pathname === '/courses' ? searchParams.get('q') ?? '' : ''
  const routeKey = `${pathname}?${urlQuery}:${searchSyncSeq}`
  const [draft, setDraft] = useState<{ routeKey: string; text: string } | null>(null)

  const value =
    draft && draft.routeKey === routeKey
      ? draft.text
      : pathname === '/courses'
        ? urlQuery
        : ''

  function submitSearch(nextQuery: string) {
    const trimmed = nextQuery.trim()
    bumpSearchSync()
    router.push(trimmed ? `/courses?q=${encodeURIComponent(trimmed)}` : '/courses')
  }

  return (
    <form
      className="top-search"
      role="search"
      onSubmit={(e) => {
        e.preventDefault()
        submitSearch(value)
      }}
    >
      <Search size={16} />
      <input
        aria-label="Search courses"
        placeholder="Search your courses..."
        value={value}
        onChange={(e) => setDraft({ routeKey, text: e.target.value })}
      />
      {value && (
        <button
          type="button"
          className="search-clear"
          aria-label="Clear search"
          onClick={() => {
            bumpSearchSync()
            setDraft({ routeKey, text: '' })
            if (pathname === '/courses' && urlQuery) {
              router.push('/courses')
            }
          }}
        >
          <X size={14} />
        </button>
      )}
      <button
        type="button"
        className="kbd-button"
        aria-label="Open quick navigation"
        onClick={onOpenPalette}
      >
        ⌘ K
      </button>
    </form>
  )
}

export function Workspace({ children }: { children: ReactNode }) {
  const path = usePathname()
  const router = useRouter()
  const { courses, courseContents, quizzes, flashcardDecks, profile, theme, toggleTheme } =
    useAppState()

  const [open, setOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [paletteQuery, setPaletteQuery] = useState('')

  const courseMatch = path.match(/^\/courses\/([^/]+)/)
  const matchedCourseId = courseMatch?.[1]
  const activeCourseId = courses.some((c) => c.id === matchedCourseId)
    ? matchedCourseId
    : undefined

  const isDocumentsPath =
    path === '/documents' ||
    path.startsWith('/documents/') ||
    /^\/courses\/[^/]+\/documents(\/|$)/.test(path)
  const isTutorPath =
    path === '/tutor' ||
    path.startsWith('/tutor/') ||
    /^\/courses\/[^/]+\/tutor(\/|$)/.test(path)
  const isQuizzesPath =
    path === '/quizzes' ||
    path.startsWith('/quizzes/') ||
    /^\/courses\/[^/]+\/quizzes(\/|$)/.test(path)
  const isFlashcardsPath =
    path === '/flashcards' ||
    path.startsWith('/flashcards/') ||
    /^\/courses\/[^/]+\/flashcards(\/|$)/.test(path)

  const nav = [
    { key: 'dashboard', href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { key: 'courses', href: '/courses', label: 'Courses', icon: BookOpen },
    {
      key: 'documents',
      href: '/documents',
      label: 'Documents',
      icon: FileText,
    },
    {
      key: 'misstea',
      href: activeCourseId ? `/courses/${activeCourseId}/tutor` : '/tutor',
      label: 'MissTea',
      icon: MessageCircle,
    },
    {
      key: 'quizzes',
      href: activeCourseId ? `/courses/${activeCourseId}/quizzes` : '/quizzes',
      label: 'Quizzes',
      icon: Target,
    },
    {
      key: 'flashcards',
      href: activeCourseId ? `/courses/${activeCourseId}/flashcards` : '/flashcards',
      label: 'Flashcards',
      icon: Layers3,
    },
    { key: 'analytics', href: '/analytics', label: 'Analytics', icon: ChartNoAxesCombined },
  ] as const

  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((prev) => {
          if (prev) return false
          if (document.querySelector('[role="dialog"][aria-modal="true"]')) {
            return false
          }
          return true
        })
      } else if (e.key === 'Escape') {
        setOpen(false)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [])

  const paletteItems = useMemo(() => {
    const baseItems = [
      { label: 'Dashboard', meta: 'Workspace home', href: '/dashboard' },
      { label: 'Courses', meta: 'Library', href: '/courses' },
      {
        label: 'Documents',
        meta: 'Document library',
        href: '/documents',
      },
      {
        label: 'MissTea',
        meta: 'AI study partner',
        href: activeCourseId ? `/courses/${activeCourseId}/tutor` : '/tutor',
      },
      {
        label: 'Quizzes',
        meta: 'Practice checks & history',
        href: activeCourseId ? `/courses/${activeCourseId}/quizzes` : '/quizzes',
      },
      {
        label: 'Create Quiz',
        meta: 'Quiz builder',
        href: activeCourseId ? `/courses/${activeCourseId}/quizzes?create=1` : '/quizzes?create=1',
      },
      {
        label: 'Flashcards',
        meta: 'Recall decks',
        href: activeCourseId ? `/courses/${activeCourseId}/flashcards` : '/flashcards',
      },
      {
        label: 'Create Deck',
        meta: 'Flashcard builder',
        href: activeCourseId
          ? `/courses/${activeCourseId}/flashcards?create=1`
          : '/flashcards?create=1',
      },
      { label: 'Analytics', meta: 'Insights', href: '/analytics' },
      { label: 'Profile Settings', meta: 'Settings', href: '/settings/profile' },
      { label: 'Preferences', meta: 'Settings', href: '/settings/preferences' },
      { label: 'Help & Support', meta: 'About', href: '/about' },
    ]
    const courseItems = courses.map((course) => ({
      label: course.name,
      meta: `${course.documents} docs · Course`,
      href: `/courses/${course.id}`,
    }))
    const docItems = courses.flatMap((course) =>
      (courseContents[course.id]?.documents ?? []).map((doc) => ({
        label: doc.name,
        meta: `${course.name} · ${doc.type}`,
        href: `/documents/${encodeURIComponent(doc.id)}`,
      })),
    )
    const quizItems = (quizzes ?? []).map((quiz) => ({
      label: quiz.title,
      meta: `${quiz.difficulty} · ${quiz.questions.length} Qs · Quiz`,
      href: `/quizzes/${encodeURIComponent(quiz.id)}`,
    }))
    const deckItems = (flashcardDecks ?? []).map((deck) => ({
      label: deck.title,
      meta: `${deck.cards.length} cards · Flashcard deck`,
      href: `/flashcards/${encodeURIComponent(deck.id)}`,
    }))
    const all = [...baseItems, ...courseItems, ...quizItems, ...deckItems, ...docItems]
    const q = paletteQuery.trim().toLowerCase()
    if (!q) return all
    return all.filter(
      (item) =>
        item.label.toLowerCase().includes(q) || item.meta.toLowerCase().includes(q),
    )
  }, [courses, courseContents, quizzes, flashcardDecks, paletteQuery, activeCourseId])

  const initial = profile.name.trim()[0]?.toUpperCase() || 'S'

  const sidebar = (
    <SidebarNav
      brand={
        <Link href="/" onClick={() => setOpen(false)}>
          <Brand />
        </Link>
      }
      open={open}
      onClose={() => setOpen(false)}
      footer={
        <>
          <SidebarNavGroup title="General" ariaLabel="General navigation">
            <SidebarNavItem
              href="/settings"
              label="Settings"
              icon={<Settings size={17} />}
              active={path.startsWith('/settings')}
              onNavigate={() => setOpen(false)}
            />
            <SidebarNavItem
              href="/about"
              label="Help & Support"
              icon={<CircleHelp size={17} />}
              onNavigate={() => setOpen(false)}
            />
          </SidebarNavGroup>

          <ProfileMenu
            name={profile.name.trim() || 'Student'}
            subtitle={profile.plan}
            actions={[
              {
                label: 'Profile settings',
                href: '/settings/profile',
                icon: <UserRound size={14} />,
                onClick: () => setOpen(false),
              },
              {
                label: 'Preferences',
                href: '/settings/preferences',
                icon: <Palette size={14} />,
                onClick: () => setOpen(false),
              },
              {
                label: theme === 'dark' ? 'Light theme' : 'Dark theme',
                icon: theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />,
                onClick: toggleTheme,
              },
              {
                label: 'Sign out',
                href: '/login',
                icon: <LogOut size={14} />,
                onClick: () => setOpen(false),
                separatorBefore: true,
              },
            ]}
          />
        </>
      }
    >
      <SidebarNavGroup title="Workspace" ariaLabel="Workspace navigation">
        {nav.map(({ key, href, label, icon: Icon }) => {
          const isActive =
            key === 'documents'
              ? isDocumentsPath
              : key === 'misstea'
                ? isTutorPath
                : key === 'quizzes'
                  ? isQuizzesPath
                  : key === 'flashcards'
                    ? isFlashcardsPath
                    : key === 'courses'
                      ? path === '/courses' ||
                        (path.startsWith('/courses/') &&
                          !isDocumentsPath &&
                          !isTutorPath &&
                          !isQuizzesPath &&
                          !isFlashcardsPath)
                      : key === 'analytics'
                        ? path === '/analytics' || path.startsWith('/analytics/')
                        : path === href
          return (
            <SidebarNavItem
              key={key}
              href={href}
              label={label}
              icon={<Icon size={17} />}
              active={isActive}
              onNavigate={() => setOpen(false)}
            />
          )
        })}
      </SidebarNavGroup>
    </SidebarNav>
  )

  const topbar = (
    <Topbar
      left={
        <>
          <MobileNavDrawer open={open} onOpen={() => setOpen(true)} />
          <Suspense
            fallback={
              <div className="top-search">
                <Search size={16} />
                <input
                  aria-label="Search courses"
                  placeholder="Search your courses..."
                  readOnly
                />
              </div>
            }
          >
            <TopbarSearch
              onOpenPalette={() => {
                setPaletteQuery('')
                setPaletteOpen(true)
              }}
            />
          </Suspense>
        </>
      }
      right={
        <div className="row">
          <button
            type="button"
            className="icon-button"
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            onClick={toggleTheme}
          >
            {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
          </button>
          <Link href="/settings/profile" className="avatar" aria-label="Profile settings">
            {initial}
          </Link>
        </div>
      }
    />
  )

  return (
    <>
      <WorkspaceShell sidebar={sidebar} topbar={topbar}>
        {children}
      </WorkspaceShell>

      {paletteOpen && (
        <Modal
          title="Quick jump"
          onClose={() => {
            setPaletteOpen(false)
            setPaletteQuery('')
          }}
        >
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              const first = paletteItems[0]
              if (first) {
                setPaletteOpen(false)
                setPaletteQuery('')
                router.push(first.href)
              }
            }}
          >
            <input
              className="field"
              aria-label="Jump to page or course"
              placeholder="Type a page or course name..."
              value={paletteQuery}
              onChange={(e) => setPaletteQuery(e.target.value)}
              autoFocus
            />
            <div className="palette-list">
              {paletteItems.length > 0 ? (
                paletteItems.map((item) => (
                  <button
                    key={item.href}
                    type="button"
                    className="side-link between"
                    onClick={() => {
                      setPaletteOpen(false)
                      setPaletteQuery('')
                      router.push(item.href)
                    }}
                  >
                    <span>{item.label}</span>
                    <span className="tiny muted">{item.meta}</span>
                  </button>
                ))
              ) : (
                <p className="small muted" style={{ padding: '12px 6px' }}>
                  No matching pages or courses.
                </p>
              )}
            </div>
          </form>
        </Modal>
      )}
    </>
  )
}

export function NotFoundCard({
  title = 'Page not found',
  description = "Let's get you back to your learning space.",
  ctaHref = '/dashboard',
  ctaLabel = 'Go to dashboard',
}: {
  title?: string
  description?: string
  ctaHref?: string
  ctaLabel?: string
}) {
  return (
    <EmptyState
      icon={<Compass size={20} />}
      title={title}
      description={description}
      action={
        <Link className={buttonVariants({ variant: 'primary' })} href={ctaHref}>
          {ctaLabel}
        </Link>
      }
    />
  )
}
