import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useMemo, useState } from 'react'
import {
  ArrowRight,
  BookOpen,
  Database,
  FileText,
  Layers3,
  Network,
  Plus,
  Search,
  Target,
  X,
} from 'lucide-react'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui'
import { calculateLearningOverview } from '@/lib/analytics-engine'
import { useAppState } from './app-state'
import { Modal, PageHeader } from './shared'

const icons = {
  network: Network,
  database: Database,
  layers: Layers3,
}

export function CourseCard({ course }) {
  const Icon = icons[course.icon] || BookOpen
  return (
    <Link to={`/courses/${encodeURIComponent(course.id)}/original`} className="card course-card">
      <div className="between">
        <div className="course-icon">
          <Icon size={20} />
        </div>
        <span className="pill">{course.category || 'Study Session'}</span>
      </div>
      <div>
        <h3>{course.name}</h3>
        <p style={{ marginTop: 5 }}>{course.description || 'Study session workspace.'}</p>
      </div>
      <div className="row muted small" style={{ flexWrap: 'wrap' }}>
        <FileText size={14} /> {course.documents} item{course.documents === 1 ? '' : 's'}{' '}
        <span>·</span> {course.last}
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
 * In StudyHelp, a Course and a Study Session are the exact same entity (`courses`).
 * Uses existing app-state.jsx without inventing backend APIs or separate session models.
 */
export function Dashboard() {
  const state = useAppState()
  const { courses, hydrated, flashcardDecks } = state
  const overview = calculateLearningOverview(state)
  // TODO(backend): Wire API load failure message here once GET /api/courses is connected.
  const [loadError, setLoadError] = useState('')

  if (!hydrated) {
    return <LoadingState label="Loading your study sessions..." rows={4} />
  }

  if (loadError) {
    return (
      <ErrorState
        title="Unable to load study sessions"
        description={loadError}
        action={
          <button type="button" className="button small-button" onClick={() => setLoadError('')}>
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
        description="Each study session is a course workspace uniting your materials, AI tools, and MissT AI."
        action={
          <Link to="/sessions/new" className="button">
            <Plus size={16} /> Create New Study Session
          </Link>
        }
      />

      {courses.length === 0 ? (
        <EmptyState
          icon={<BookOpen size={24} />}
          title="No study sessions yet"
          description="Create your first study session to attach PDF metadata or pasted notes and explore the 5-tab workspace."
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
              <strong>{overview.totalCoursesCount}</strong>
              <span className="tiny muted">Saved in frontend state</span>
            </div>
            <div className="card stat-card">
              <div className="between">
                <span className="muted small">Study Material</span>
                <span className="stat-icon">
                  <FileText size={17} />
                </span>
              </div>
              <strong>{overview.totalDocumentsCount}</strong>
              <span className="tiny muted">PDF metadata &amp; pasted text</span>
            </div>
            <div className="card stat-card">
              <div className="between">
                <span className="muted small">Quizzes</span>
                <span className="stat-icon">
                  <Target size={17} />
                </span>
              </div>
              <strong>{overview.totalQuizzesAttempted}</strong>
              <span className="tiny muted">Backend pending</span>
            </div>
            <div className="card stat-card">
              <div className="between">
                <span className="muted small">Flashcard Decks</span>
                <span className="stat-icon">
                  <Layers3 size={17} />
                </span>
              </div>
              <strong>{flashcardDecks.length}</strong>
              <span className="tiny muted">Backend pending</span>
            </div>
          </div>

          <div className="card panel stack" style={{ gap: 16 }}>
            <div className="between" style={{ flexWrap: 'wrap', gap: 10 }}>
              <div>
                <h2 className="section-title">Active sessions</h2>
                <p className="small muted">Select any session to open its 5-tab workspace.</p>
              </div>
              <Link to="/courses" className="button secondary small-button">
                Manage all <ArrowRight size={14} />
              </Link>
            </div>
            <div className="grid grid-3">
              {courses.map((course) => (
                <CourseCard key={course.id} course={course} />
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  )
}

export function Courses() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const urlQuery = searchParams.get('q') ?? ''
  const { courses, hydrated, createCourse, searchSyncSeq, bumpSearchSync } = useAppState()
  const [draft, setDraft] = useState(null)
  const [sort, setSort] = useState('recent')
  const [modal, setModal] = useState(false)
  const query =
    draft && draft.url === urlQuery && draft.seq === searchSyncSeq ? draft.text : urlQuery

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = q
      ? courses.filter((c) => `${c.name} ${c.description}`.toLowerCase().includes(q))
      : courses
    return sort === 'name' ? [...list].sort((a, b) => a.name.localeCompare(b.name)) : list
  }, [courses, query, sort])

  function clearSearch() {
    bumpSearchSync()
    setDraft({ url: urlQuery, seq: searchSyncSeq, text: '' })
    if (urlQuery) navigate('/courses', { replace: true })
  }

  if (!hydrated) {
    return <LoadingState label="Loading courses..." rows={3} />
  }

  return (
    <>
      <PageHeader
        title="My Study Sessions"
        description="Courses and Study Sessions represent the same workspace entity in StudyHelp."
        action={
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="button secondary small-button" onClick={() => setModal(true)}>
              Quick create
            </button>
            <Link to="/sessions/new" className="button">
              <Plus size={16} /> Create New Study Session
            </Link>
          </div>
        }
      />

      <div className="card panel between" style={{ marginBottom: 20, flexWrap: 'wrap' }}>
        <div>
          <strong>All sessions</strong>
          <p className="small muted">
            {courses.length} session{courses.length === 1 ? '' : 's'} (local frontend state)
          </p>
        </div>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <div className="top-search">
            <Search size={16} />
            <input
              aria-label="Search study sessions"
              placeholder="Search sessions..."
              value={query}
              onChange={(e) => {
                const next = e.target.value
                setDraft({ url: urlQuery, seq: searchSyncSeq, text: next })
                if (!next && urlQuery) {
                  bumpSearchSync()
                  navigate('/courses', { replace: true })
                }
              }}
            />
            {query && (
              <button
                type="button"
                className="search-clear"
                aria-label="Clear search"
                onClick={clearSearch}
              >
                <X size={14} />
              </button>
            )}
          </div>
          <select
            aria-label="Sort sessions"
            className="field"
            style={{ width: 150 }}
            value={sort}
            onChange={(e) => setSort(e.target.value)}
          >
            <option value="recent">Recently created</option>
            <option value="name">Name A–Z</option>
          </select>
        </div>
      </div>

      {filtered.length ? (
        <div className="grid grid-3">
          {filtered.map((course) => (
            <CourseCard key={course.id} course={course} />
          ))}
        </div>
      ) : (
        <EmptyState
          icon={<Search size={22} />}
          title={courses.length === 0 ? 'No study sessions yet' : 'No sessions match your search'}
          description={
            courses.length === 0
              ? 'Start the guided flow to name a session and add PDF metadata or pasted text.'
              : 'Try another search keyword or clear the filter.'
          }
          action={
            <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'center' }}>
              {query && (
                <button type="button" className="button secondary small-button" onClick={clearSearch}>
                  Clear search
                </button>
              )}
              <Link to="/sessions/new" className="button small-button">
                <Plus size={14} /> Create New Study Session
              </Link>
            </div>
          }
        />
      )}

      {modal && (
        <Modal title="Quick create session" onClose={() => setModal(false)}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              const data = new FormData(e.currentTarget)
              const name = String(data.get('name') ?? '').trim()
              const description = String(data.get('description') ?? '').trim()
              if (!name) return
              const created = createCourse({ name, description })
              if (query.trim() || urlQuery) clearSearch()
              setModal(false)
              navigate(`/courses/${encodeURIComponent(created.id)}/original`)
            }}
          >
            <label className="label">
              Study session title
              <input className="field" name="name" required placeholder="e.g. Operating Systems" />
            </label>
            <label className="label">
              Description (optional)
              <textarea
                className="field"
                name="description"
                placeholder="What subject or topics will you study here?"
              />
            </label>
            <button type="submit" className="button">
              Continue to workspace <ArrowRight size={15} />
            </button>
          </form>
        </Modal>
      )}
    </>
  )
}
