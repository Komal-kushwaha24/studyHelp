import { Link } from 'react-router-dom'
import { useState } from 'react'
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
import { calculateLearningOverview } from '@/lib/analytics-engine'
import { useAppState } from './app-state'
import { useDocuments } from './documents-context'
import { PageHeader } from './shared'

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
  const { courses, documentSessions, hydrated, flashcardDecks } = state
  const { documents: uploadedDocuments } = useDocuments()
  const overview = calculateLearningOverview(state)
  const [loadError, setLoadError] = useState('')
  const hasAnySession = courses.length > 0 || uploadedDocuments.length > 0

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
        description="Organize your study sessions and switch between your uploaded documents, notes, and MissT AI."
        action={
          <Link to="/sessions/new" className="button">
            <Plus size={16} /> Create New Study Session
          </Link>
        }
      />

      {!hasAnySession ? (
        <EmptyState
          icon={<BookOpen size={24} />}
          title="No study sessions yet"
          description="Create a study session or upload a PDF in Documents to open Original Document, AI Notes, and MissT Tutor."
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
                <span className="muted small">PDF Sessions</span>
                <span className="stat-icon">
                  <FileText size={17} />
                </span>
              </div>
              <strong>{uploadedDocuments.length}</strong>
              <span className="tiny muted">Synced in sidebar Recents</span>
            </div>
            <div className="card stat-card">
              <div className="between">
                <span className="muted small">Study Sessions</span>
                <span className="stat-icon">
                  <BookOpen size={17} />
                </span>
              </div>
              <strong>{overview.totalCoursesCount}</strong>
              <span className="tiny muted">Saved locally</span>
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

          {uploadedDocuments.length > 0 && (
            <div className="card panel stack" style={{ gap: 16 }}>
              <div className="between" style={{ flexWrap: 'wrap', gap: 10 }}>
                <div>
                  <h2 className="section-title">PDF Study Sessions</h2>
                  <p className="small muted">
                    Click any PDF to resume its Original Document, AI Notes, and MissT Tutor session.
                  </p>
                </div>
                <Link to="/documents" className="button secondary small-button">
                  Manage PDFs <ArrowRight size={14} />
                </Link>
              </div>
              <div className="grid grid-3">
                {uploadedDocuments.map((doc) => {
                  const session = documentSessions?.[doc.id]
                  const msgCount = session?.messages?.length ?? 0
                  const hasNotes = session?.notesStatus === 'generated'
                  return (
                    <Link
                      key={doc.id}
                      to={`/documents/${encodeURIComponent(doc.id)}`}
                      className="card course-card"
                    >
                      <div className="between">
                        <div className="course-icon">
                          <FileText size={20} />
                        </div>
                        <span className="pill">{hasNotes ? 'Notes ready' : 'PDF session'}</span>
                      </div>
                      <div>
                        <h3 className="truncate">{doc.title}</h3>
                        <p className="truncate" style={{ marginTop: 5 }}>
                          {doc.original_filename}
                        </p>
                      </div>
                      <div className="row muted small" style={{ flexWrap: 'wrap' }}>
                        <span>{msgCount} MissT chat{msgCount === 1 ? '' : 's'}</span>
                        <span>·</span>
                        <span>{hasNotes ? 'AI Notes saved' : 'No notes yet'}</span>
                      </div>
                      <div
                        className="between small"
                        style={{ color: 'var(--primary)', fontWeight: 700, marginTop: 'auto' }}
                      >
                        Resume session <ArrowRight size={15} />
                      </div>
                    </Link>
                  )
                })}
              </div>
            </div>
          )}

          {courses.length > 0 && (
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
                {courses.map((course) => (
                  <CourseCard key={course.id} course={course} />
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  )
}
