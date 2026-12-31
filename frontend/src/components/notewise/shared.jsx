import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { Suspense, useEffect, useMemo, useState } from 'react'
import {
  ChartNoAxesCombined,
  CircleHelp,
  Compass,
  FileText,
  GraduationCap,
  Layers3,
  LayoutDashboard,
  LogOut,
  Moon,
  Plus,
  Search,
  Sparkles,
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
import { clearInMemoryWorkspaceCache, useAppState } from './app-state'
import { useAuth } from './auth-context'
import { useDocuments } from './documents-context'
import { useStudySessions } from './study-sessions-context'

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

export function Progress({ value }) {
  return <UIProgress value={value} />
}

export function PageHeader({ title, description, action }) {
  return <UIPageHeader title={title} description={description} action={action} />
}

export function ProgressRing({ value = 0, size = 38, stroke = 3.5, label }) {
  const clamped = Math.min(100, Math.max(0, Math.round(value)))
  const radius = (size - stroke) / 2
  const circumference = 2 * Math.PI * radius
  const dashOffset = circumference - (clamped / 100) * circumference

  return (
    <div
      className="progress-ring"
      style={{ width: size, height: size }}
      aria-label={label ?? `${clamped}% progress`}
      title={label ?? `${clamped}% mastery`}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--border)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--primary)"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          style={{ transition: 'stroke-dashoffset 0.35s ease' }}
        />
      </svg>
      <span className="progress-ring-text">{clamped}%</span>
    </div>
  )
}

/**
 * Two-tab PDF / Study Session Workspace navigation matching the split-pane
 * Original Document + AI Notes layout.
 */
export function CourseTabs({ id, active }) {
  const base = `/courses/${encodeURIComponent(id)}`
  const items = [
    { id: 'original', label: 'Original Document', href: `${base}/original` },
    { id: 'notes', label: 'AI Notes', href: `${base}/notes` },
  ]
  return <Tabs items={items} activeId={active} ariaLabel="Study workspace tabs" />
}

export function Modal({ title, description, footer, children, onClose, size }) {
  return (
    <UIModal title={title} description={description} footer={footer} onClose={onClose} size={size}>
      {children}
    </UIModal>
  )
}

function TopbarSearch({ onOpenPalette }) {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [searchParams] = useSearchParams()
  const { searchSyncSeq, bumpSearchSync } = useAppState()
  const urlQuery = pathname === '/documents' ? searchParams.get('q') ?? '' : ''
  const routeKey = `${pathname}?${urlQuery}:${searchSyncSeq}`
  const [draft, setDraft] = useState(null)
  const value =
    draft && draft.routeKey === routeKey
      ? draft.text
      : pathname === '/documents'
        ? urlQuery
        : ''

  function submitSearch(nextQuery) {
    const trimmed = nextQuery.trim()
    bumpSearchSync()
    navigate(trimmed ? `/documents?q=${encodeURIComponent(trimmed)}` : '/documents')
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
        aria-label="Search uploaded documents"
        placeholder="Search uploaded documents..."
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
            if (pathname === '/documents' && urlQuery) {
              navigate('/documents')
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

export function Workspace({ children }) {
  const { pathname: path } = useLocation()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const {
    documentSessions,
    setActiveDocumentId,
    quizzes,
    flashcardDecks,
    profile,
    theme,
    toggleTheme,
  } = useAppState()
  const { user, status, logout } = useAuth()
  const { documents: uploadedDocuments } = useDocuments()
  const { studySessions } = useStudySessions()
  const isAuthenticated = status === 'authenticated'
  const [open, setOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [paletteQuery, setPaletteQuery] = useState('')

  const isDocumentsPath = path === '/documents' || path.startsWith('/documents/')
  const isMissTPath =
    path === '/misst-ai' ||
    path.startsWith('/misst-ai/') ||
    path === '/tutor' ||
    path.startsWith('/tutor/')
  const isQuizzesPath =
    path === '/quizzes' ||
    path.startsWith('/quizzes/') ||
    /^\/courses\/[^/]+\/quizzes(?:\/|$)/.test(path)
  const isFlashcardsPath =
    path === '/flashcards' ||
    path.startsWith('/flashcards/') ||
    /^\/courses\/[^/]+\/flashcards(?:\/|$)/.test(path)

  const safeStudySessions = useMemo(
    () => (Array.isArray(studySessions) ? studySessions.filter(Boolean) : []),
    [studySessions],
  )
  const safeUploadedDocuments = useMemo(
    () => (Array.isArray(uploadedDocuments) ? uploadedDocuments.filter(Boolean) : []),
    [uploadedDocuments],
  )

  const courseMatch = path.match(/^\/courses\/([^/]+)/)
  const querySessionId = searchParams.get('session') || ''
  const sessionStorageKey = user?.id ? `studyhelp-active-session:${user.id}` : ''
  const explicitCourseId = courseMatch?.[1]
    ? decodeURIComponent(courseMatch[1])
    : (isQuizzesPath || isFlashcardsPath) && querySessionId
      ? querySessionId
      : undefined
  const [rememberedSession, setRememberedSession] = useState({ key: '', id: '' })

  // Persist the most recently opened study session per user so Recents keeps
  // highlighting it in pale green even on /dashboard.
  useEffect(() => {
    if (!sessionStorageKey || !explicitCourseId) return
    try {
      window.localStorage.setItem(sessionStorageKey, explicitCourseId)
    } catch {
      // Ignore storage access errors
    }
  }, [sessionStorageKey, explicitCourseId])

  const storedCourseId = (() => {
    if (explicitCourseId) return explicitCourseId
    if (rememberedSession.key === sessionStorageKey && rememberedSession.id) {
      return rememberedSession.id
    }
    if (!sessionStorageKey) return undefined
    try {
      return window.localStorage.getItem(sessionStorageKey) || undefined
    } catch {
      return undefined
    }
  })()

  const activeCourseId = safeStudySessions.some((s) => s.id === storedCourseId)
    ? storedCourseId
    : undefined

  const nav = [
    { key: 'dashboard', href: isAuthenticated ? '/dashboard' : '/start', label: 'Dashboard', icon: LayoutDashboard },
    { key: 'documents', href: '/documents', label: 'Documents', icon: FileText },
    {
      key: 'misst-ai',
      href: '/misst-ai',
      label: 'Study Session',
      icon: Sparkles,
    },
    {
      key: 'quizzes',
      href: activeCourseId ? `/courses/${encodeURIComponent(activeCourseId)}/quizzes` : '/quizzes',
      label: 'Quizzes',
      icon: Target,
    },
    {
      key: 'flashcards',
      href: activeCourseId ? `/courses/${encodeURIComponent(activeCourseId)}/flashcards` : '/flashcards',
      label: 'Flashcards',
      icon: Layers3,
    },
    { key: 'analytics', href: '/analytics', label: 'Progress', icon: ChartNoAxesCombined },
  ]

  useEffect(() => {
    function onKeyDown(e) {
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
      {
        label: 'Create New Study Session',
        meta: 'Upload PDF or Paste Text',
        href: '/sessions/new',
      },
      { label: 'My Study Sessions', meta: 'Dashboard', href: '/dashboard' },
      { label: 'Documents', meta: 'All uploaded PDFs', href: '/documents' },
      {
        label: 'Study Session',
        meta: 'Original Document, AI Notes & MissT Tutor',
        href: '/misst-ai',
      },
      { label: 'Quizzes', meta: 'MCQ & True/False', href: '/quizzes' },
      { label: 'Flashcards', meta: 'Recall decks', href: '/flashcards' },
      { label: 'Progress', meta: 'Basic learning progress', href: '/analytics' },
      { label: 'Settings', meta: 'Profile & theme', href: '/settings' },
      { label: 'Help & Support', meta: 'About', href: '/about' },
    ]
    const sessionItems = safeStudySessions.map((session) => {
      const count = Number(session.document_count ?? session.documents?.length ?? 0)
      return {
        label: session.title || 'Untitled Session',
        meta: `${count} PDF${count === 1 ? '' : 's'} · Study Session`,
        href: `/courses/${encodeURIComponent(session.id)}/original`,
      }
    })
    const docItems = safeUploadedDocuments.map((doc) => ({
      label: doc.title || doc.original_filename || 'Untitled PDF',
      meta: `${doc.original_filename || 'PDF'} · Uploaded PDF`,
      href: `/documents/${encodeURIComponent(doc.id)}`,
    }))
    const quizItems = (quizzes ?? []).map((quiz) => ({
      label: quiz.title,
      meta: `${quiz.difficulty} · ${(quiz.questions ?? []).length} Qs · Quiz`,
      href: `/quizzes/${encodeURIComponent(quiz.id)}`,
    }))
    const deckItems = (flashcardDecks ?? []).map((deck) => ({
      label: deck.title,
      meta: `${(deck.cards ?? []).length} cards · Flashcard deck`,
      href: `/flashcards/${encodeURIComponent(deck.id)}`,
    }))
    const all = [...baseItems, ...docItems, ...sessionItems, ...quizItems, ...deckItems]
    const q = paletteQuery.trim().toLowerCase()
    if (!q) return all
    return all.filter(
      (item) =>
        String(item.label ?? '').toLowerCase().includes(q) ||
        String(item.meta ?? '').toLowerCase().includes(q),
    )
  }, [safeStudySessions, safeUploadedDocuments, quizzes, flashcardDecks, paletteQuery])

  const displayName = user?.name?.trim?.() || profile?.name?.trim?.() || 'Student'
  const displaySubtitle = user?.email || profile?.plan || ''
  const initial = displayName[0]?.toUpperCase() || 'S'

  const sidebar = (
    <SidebarNav
      brand={
        <Link to="/" onClick={() => setOpen(false)}>
          <Brand />
        </Link>
      }
      open={open}
      onClose={() => setOpen(false)}
      footer={
        <>
          <SidebarNavGroup title="General" ariaLabel="General navigation">
            <SidebarNavItem
              href="/about"
              label="Help & Support"
              icon={<CircleHelp size={17} />}
              onNavigate={() => setOpen(false)}
            />
          </SidebarNavGroup>

          {isAuthenticated ? (
            <ProfileMenu
              name={displayName}
              subtitle={displaySubtitle}
              actions={[
                {
                  label: 'Profile settings',
                  href: '/settings/profile',
                  icon: <UserRound size={14} />,
                  onClick: () => setOpen(false),
                },
                {
                  label: 'Sign out',
                  icon: <LogOut size={14} />,
                  onClick: async () => {
                    const currentUserId = user?.id
                    setOpen(false)
                    await logout()
                    clearInMemoryWorkspaceCache(currentUserId)
                    navigate('/', { replace: true })
                  },
                  separatorBefore: true,
                },
              ]}
            />
          ) : (
            <div className="side-profile-wrap">
              <Link
                to="/signup"
                className="side-link"
                onClick={() => setOpen(false)}
                style={{ color: 'var(--primary)', background: 'var(--lavender)' }}
              >
                <UserRound size={16} />
                <span>Sign up</span>
              </Link>
            </div>
          )}
        </>
      }
    >
      <Link
        to="/sessions/new"
        className="button small-button"
        style={{ width: '100%', justifyContent: 'center', marginBottom: 22 }}
        onClick={() => setOpen(false)}
      >
        <Plus size={15} /> Create Study Session
      </Link>

      <SidebarNavGroup title="Workspace" ariaLabel="Workspace navigation">
        {nav.map(({ key, href, label, icon: Icon }) => {
          const isActive =
            key === 'documents'
              ? isDocumentsPath
              : key === 'misst-ai'
                ? isMissTPath
                : key === 'quizzes'
                  ? isQuizzesPath
                  : key === 'flashcards'
                    ? isFlashcardsPath
                    : key === 'analytics'
                      ? path === '/analytics' || path.startsWith('/analytics/')
                      : path === href || (key === 'dashboard' && path === '/start')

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

      {isAuthenticated && (
        <div style={{ marginTop: 22 }}>
          <div className="between" style={{ paddingRight: 6 }}>
            <div className="nav-label" style={{ margin: 0 }}>
              Recents
            </div>
            {safeStudySessions.length > 0 && (
              <Link
                to="/dashboard"
                className="tiny muted"
                style={{ fontWeight: 600 }}
                onClick={() => setOpen(false)}
              >
                All ({safeStudySessions.length})
              </Link>
            )}
          </div>
          <div style={{ marginTop: 6, maxHeight: 220, overflowY: 'auto', overflowX: 'hidden' }}>
            {safeStudySessions.length > 0 ? (
              safeStudySessions.map((sessionItem) => {
                const sessionDocs = Array.isArray(sessionItem.documents)
                  ? sessionItem.documents.filter(Boolean)
                  : []
                const primaryDoc = sessionDocs[0]
                const sessionTitle = sessionItem.title || 'Untitled Session'
                const sessionKey = primaryDoc ? primaryDoc.id : sessionItem.id
                const docActivity = documentSessions?.[sessionKey]
                const msgCount = Array.isArray(docActivity?.messages)
                  ? docActivity.messages.length
                  : 0
                const hasNotes = docActivity?.notesStatus === 'generated'
                const activityCount = msgCount + (hasNotes ? 1 : 0)

                const isCurrentSession = activeCourseId === sessionItem.id

                return (
                  <Link
                    key={sessionItem.id}
                    to={`/courses/${encodeURIComponent(sessionItem.id)}/original`}
                    className={`side-link between ${isCurrentSession ? 'active' : ''}`}
                    aria-current={isCurrentSession ? 'page' : undefined}
                    style={
                      isCurrentSession
                        ? {
                            background: 'var(--green-bg)',
                            color: 'var(--green)',
                            fontWeight: 700,
                            borderLeft: '3px solid var(--green)',
                            paddingLeft: 9,
                          }
                        : undefined
                    }
                    onClick={() => {
                      if (sessionStorageKey) {
                        setRememberedSession({ key: sessionStorageKey, id: sessionItem.id })
                      }
                      if (primaryDoc) {
                        setActiveDocumentId?.(primaryDoc.id)
                      }
                      setOpen(false)
                    }}
                    title={
                      sessionItem.description
                        ? `${sessionTitle} — ${sessionItem.description}`
                        : sessionTitle
                    }
                  >
                    <span className="row" style={{ minWidth: 0, flex: 1, gap: 8 }}>
                      <FileText size={14} style={{ flexShrink: 0 }} />
                      <span className="truncate">{sessionTitle}</span>
                    </span>
                    {isCurrentSession ? (
                      <span
                        aria-hidden="true"
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: '50%',
                          background: 'var(--green)',
                          flexShrink: 0,
                        }}
                      />
                    ) : (
                      activityCount > 0 && (
                        <span className="tiny muted" style={{ fontSize: 10, flexShrink: 0 }}>
                          {hasNotes && msgCount > 0
                            ? `Notes · ${msgCount}`
                            : hasNotes
                              ? 'Notes'
                              : `${msgCount} chat`}
                        </span>
                      )
                    )}
                  </Link>
                )
              })
            ) : (
              <Link
                to="/sessions/new"
                className="side-link muted"
                onClick={() => setOpen(false)}
              >
                <Plus size={14} />
                <span className="truncate">New study session...</span>
              </Link>
            )}
          </div>
        </div>
      )}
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
                  aria-label="Search uploaded documents"
                  placeholder="Search uploaded documents..."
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
          {isAuthenticated ? (
            <Link to="/settings/profile" className="avatar" aria-label="Profile settings">
              {initial}
            </Link>
          ) : (
            <Link to="/login" className="button secondary small-button">
              Log in
            </Link>
          )}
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
                navigate(first.href)
              }
            }}
          >
            <input
              className="field"
              aria-label="Jump to page, session, or document"
              placeholder="Type a page, study session, or document..."
              value={paletteQuery}
              onChange={(e) => setPaletteQuery(e.target.value)}
              autoFocus
            />
            <div className="palette-list">
              {paletteItems.length > 0 ? (
                paletteItems.map((item, idx) => (
                  <button
                    key={`${item.href}-${idx}`}
                    type="button"
                    className="side-link between"
                    onClick={() => {
                      setPaletteOpen(false)
                      setPaletteQuery('')
                      navigate(item.href)
                    }}
                  >
                    <span>{item.label}</span>
                    <span className="tiny muted">{item.meta}</span>
                  </button>
                ))
              ) : (
                <p className="small muted" style={{ padding: '12px 6px' }}>
                  No matching pages, sessions, or documents.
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
}) {
  return (
    <EmptyState
      icon={<Compass size={20} />}
      title={title}
      description={description}
      action={
        <Link className={buttonVariants({ variant: 'primary' })} to={ctaHref}>
          {ctaLabel}
        </Link>
      }
    />
  )
}
