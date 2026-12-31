import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  BookOpen,
  Database,
  FileText,
  Layers3,
  Network,
  Plus,
  Target,
} from 'lucide-react'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui'
import { formatStudySessionDate, getDashboardStats } from '@/lib/study-sessions-api'
import { useAuth } from './auth-context'
import { useDocuments } from './documents-context'
import { useStudySessions } from './study-sessions-context'
import { PageHeader } from './shared'

const icons = {
  network: Network,
  database: Database,
  layers: Layers3,
}

export function CourseCard({ course }) {
  if (!course) return null
  const Icon = icons[course.icon] || BookOpen
  const sessionTitle = course.title || course.name || 'Untitled Session'
  const docCount = Number.isFinite(course.document_count)
    ? course.document_count
    : Array.isArray(course.documents)
      ? course.documents.length
      : Number(course.documents ?? 0)
  const updatedLabel = course.updated_at
    ? `Updated ${formatStudySessionDate(course.updated_at)}`
    : course.last || 'Recently updated'
  const description = typeof course.description === 'string' ? course.description.trim() : ''

  return (
    <Link to={`/courses/${encodeURIComponent(course.id)}/original`} className="card course-card">
      <div className="between">
        <div className="course-icon">
          <Icon size={20} />
        </div>
        <span className="pill">{course.category || 'Study Session'}</span>
      </div>
      <div>
        <h3>{sessionTitle}</h3>
        {description && (
          <p
            style={{
              marginTop: 6,
              display: '-webkit-box',
              WebkitLineClamp: 2,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
            }}
          >
            {description}
          </p>
        )}
      </div>
      <div className="row muted small" style={{ flexWrap: 'wrap' }}>
        <FileText size={14} /> {docCount} PDF{docCount === 1 ? '' : 's'}{' '}
        <span>·</span> {updatedLabel}
      </div>
      <div
        className="between small"
        style={{ color: 'var(--primary)', fontWeight: 700, marginTop: 'auto' }}
      >
        Open workspace <ArrowRight size={15} />
      </div>
    </Link>
  )
}

/**
 * Dashboard / My Study Sessions.
 * Hydrated from PostgreSQL `/api/study-sessions` and `/api/documents` so each
 * authenticated user sees their exact saved study sessions on any device or browser.
 */
export function Dashboard() {
  const { authFetch } = useAuth()
  const { documents: uploadedDocuments } = useDocuments()
  const {
    studySessions,
    isLoading: sessionsLoading,
    error: sessionsError,
    refreshStudySessions,
  } = useStudySessions()
  const [liveStats, setLiveStats] = useState({
    quizCount: 0,
    flashcardDeckCount: 0,
    loaded: false,
  })

  useEffect(() => {
    let active = true

    getDashboardStats(authFetch)
      .then((stats) => {
        if (!active) return
        setLiveStats({
          quizCount: stats.quizCount,
          flashcardDeckCount: stats.flashcardDeckCount,
          loaded: true,
        })
      })
      .catch(() => {
        if (!active) return
        setLiveStats((prev) => ({ ...prev, loaded: true }))
      })

    return () => {
      active = false
    }
  }, [authFetch])

  if (sessionsLoading && studySessions.length === 0) {
    return <LoadingState label="Loading your study sessions..." rows={4} />
  }

  if (sessionsError && studySessions.length === 0) {
    return (
      <ErrorState
        title="Unable to load study sessions"
        description={sessionsError}
        action={
          <button type="button" className="button small-button" onClick={refreshStudySessions}>
            Retry
          </button>
        }
      />
    )
  }

  return (
    <div className="reveal stack" style={{ gap: 22 }}>
      <PageHeader
        title="My Study Sessions"
        description="Organize your study sessions and switch between your uploaded documents, notes, and MissT Tutor."
        action={
          <Link to="/sessions/new" className="button">
            <Plus size={16} /> Create New Study Session
          </Link>
        }
      />

      {studySessions.length === 0 ? (
        <EmptyState
          icon={<BookOpen size={24} />}
          title="No study sessions yet"
          description="Create a study session to open Original Document, AI Notes, and MissT Tutor."
          action={
            <Link to="/sessions/new" className="button">
              <Plus size={15} /> Create New Study Session
            </Link>
          }
        />
      ) : (
        <>
          <div className="grid grid-4">
            <div className="card stat-card">
              <div className="between">
                <span className="muted small">Study Sessions</span>
                <span className="stat-icon">
                  <BookOpen size={17} />
                </span>
              </div>
              <strong>{studySessions.length}</strong>
              <span className="tiny muted">Saved in account</span>
            </div>
            <div className="card stat-card">
              <div className="between">
                <span className="muted small">Uploaded PDFs</span>
                <span className="stat-icon">
                  <FileText size={17} />
                </span>
              </div>
              <strong>{uploadedDocuments.length}</strong>
              <span className="tiny muted">Saved in Documents</span>
            </div>
            <Link to="/quizzes" className="card stat-card">
              <div className="between">
                <span className="muted small">Quizzes</span>
                <span className="stat-icon">
                  <Target size={17} />
                </span>
              </div>
              <strong>{liveStats.loaded ? liveStats.quizCount : '—'}</strong>
              <span className="tiny muted">
                {liveStats.loaded ? 'Generated quizzes' : 'Loading...'}
              </span>
            </Link>
            <Link to="/flashcards" className="card stat-card">
              <div className="between">
                <span className="muted small">Flashcard Decks</span>
                <span className="stat-icon">
                  <Layers3 size={17} />
                </span>
              </div>
              <strong>{liveStats.loaded ? liveStats.flashcardDeckCount : '—'}</strong>
              <span className="tiny muted">
                {liveStats.loaded ? 'Generated decks' : 'Loading...'}
              </span>
            </Link>
          </div>

          <div className="card panel stack" style={{ gap: 16 }}>
            <div className="between" style={{ flexWrap: 'wrap', gap: 10 }}>
              <div>
                <h2 className="section-title">Active study sessions</h2>
                <p className="small muted">Select any session to open Original Document, AI Notes, and MissT Tutor.</p>
              </div>
              <Link to="/documents" className="button secondary small-button">
                All documents <ArrowRight size={14} />
              </Link>
            </div>
            <div className="grid grid-3">
              {studySessions.map((session) => (
                <CourseCard key={session.id} course={session} />
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
