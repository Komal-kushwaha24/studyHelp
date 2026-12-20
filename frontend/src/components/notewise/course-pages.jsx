import { useCallback, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Eye, EyeOff, FileText, PanelRightOpen, Plus } from 'lucide-react'
import { EmptyState, LoadingState } from '@/components/ui'
import { useAppState } from './app-state'
import { CourseWorkspaceProvider, useCourseWorkspace } from './course-workspace-context'
import { AddSourcesModal } from './documents-pages'
import { MissTAIPanel } from './misst-ai-panel'
import { PdfViewer } from './pdf-viewer'
import { CourseTabs, NotFoundCard, PageHeader } from './shared'

function getActiveSection(pathname, courseId) {
  const base = `/courses/${encodeURIComponent(courseId)}`
  const rawBase = `/courses/${courseId}`
  if (pathname === base || pathname === rawBase) return 'original'
  const rest = pathname.startsWith(base)
    ? pathname.slice(base.length + 1)
    : pathname.slice(rawBase.length + 1)
  const seg = rest.split('/')[0] ?? 'original'
  if (seg === 'documents' || seg === 'tutor' || seg === 'misst-ai') return 'original'
  return seg
}

/**
 * Unified 5-tab split-pane Study Session (Course) Workspace.
 * Uses ONLY real courses & material items stored in existing `app-state.jsx`.
 * Zero hardcoded fake PDFs, zero fake AI content, zero fake citations.
 */
export function CourseShell({ courseId, children }) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { courses, courseContents, hydrated, focusedReading, setFocusedReading } = useAppState()

  const decodedId = (() => {
    try {
      return decodeURIComponent(courseId)
    } catch {
      return courseId
    }
  })()

  const course = useMemo(
    () => courses.find((c) => c.id === decodedId),
    [courses, decodedId],
  )

  const docs = useMemo(
    () => (course ? courseContents[course.id]?.documents ?? [] : []),
    [course, courseContents],
  )

  const docParam = searchParams.get('doc')
  const [manualSelectedIds, setSelectedDocumentIds] = useState(null)
  const [pendingMissTPrompt, setPendingMissTPrompt] = useState(null)
  const [importOpen, setImportOpen] = useState(false)

  const selectedDocumentIds = useMemo(() => {
    const base =
      manualSelectedIds !== null
        ? manualSelectedIds
        : docParam && docs.some((d) => d.id === docParam)
          ? [docParam]
          : []
    return base.filter((id) => docs.some((d) => d.id === id))
  }, [manualSelectedIds, docParam, docs])

  const jumpToSource = useCallback(
    ({ documentId }) => {
      if (!course || !documentId) return
      setSelectedDocumentIds([documentId])
      if (!pathname.endsWith('/original')) {
        navigate(`/courses/${encodeURIComponent(course.id)}/original`)
      }
    },
    [course, navigate, pathname],
  )

  const askMissT = useCallback(
    (promptText) => {
      if (focusedReading) setFocusedReading(false)
      setPendingMissTPrompt(promptText)
    },
    [focusedReading, setFocusedReading],
  )

  const consumePendingPrompt = useCallback(() => setPendingMissTPrompt(null), [])

  const contextValue = useMemo(
    () => ({
      course,
      docs,
      selectedDocumentIds,
      setSelectedDocumentIds,
      jumpToSource,
      askMissT,
      openImportModal: () => setImportOpen(true),
    }),
    [course, docs, selectedDocumentIds, jumpToSource, askMissT],
  )

  if (!hydrated && !course) {
    return <LoadingState label="Loading study session..." rows={4} />
  }

  if (!course) {
    return (
      <NotFoundCard
        title="Study session not found"
        description="That study session (course) is not in your workspace yet."
        ctaHref="/dashboard"
        ctaLabel="Back to My Study Sessions"
      />
    )
  }

  const activeTab = getActiveSection(pathname, course.id)
  const isAllSelected = selectedDocumentIds.length === 0

  return (
    <CourseWorkspaceProvider value={contextValue}>
      <div className="reveal">
        <Link to="/dashboard" className="row small muted" style={{ marginBottom: 10 }}>
          <ArrowLeft size={14} /> My Study Sessions
        </Link>

        <div className="course-ws-header">
          <div className="row" style={{ gap: 12, flexWrap: 'wrap', minWidth: 0 }}>
            <h1 style={{ fontSize: 24 }}>{course.name}</h1>
            <span className="pill">
              {docs.length} item{docs.length === 1 ? '' : 's'}
            </span>
          </div>

          <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="focused-toggle"
              aria-pressed={focusedReading}
              onClick={() => setFocusedReading((prev) => !prev)}
            >
              {focusedReading ? <PanelRightOpen size={14} /> : <EyeOff size={14} />}
              <span>{focusedReading ? 'Show MissT AI' : 'Hide MissT AI'}</span>
            </button>
            <button
              type="button"
              className="button secondary small-button"
              onClick={() => setImportOpen(true)}
            >
              <Plus size={14} /> Add Material
            </button>
          </div>
        </div>

        <CourseTabs id={course.id} active={activeTab} />

        <div className={`course-split ${focusedReading ? 'course-split--focused' : ''}`}>
          <div className="course-split-main stack" style={{ gap: 14, minWidth: 0 }}>
            {docs.length > 0 && (
              <div className="source-pills" aria-label="Select study session materials">
                <button
                  type="button"
                  className={`source-pill ${isAllSelected ? 'active' : ''}`}
                  onClick={() => setSelectedDocumentIds([])}
                >
                  All Material ({docs.length})
                </button>
                {docs.map((doc) => {
                  const selected = selectedDocumentIds.includes(doc.id)
                  return (
                    <button
                      key={doc.id}
                      type="button"
                      className={`source-pill ${selected ? 'active' : ''}`}
                      onClick={() => setSelectedDocumentIds([doc.id])}
                    >
                      <span className="truncate" style={{ maxWidth: 180 }}>
                        {doc.name}
                      </span>
                    </button>
                  )
                })}
              </div>
            )}

            {children}
          </div>

          {!focusedReading ? (
            <MissTAIPanel
              courseName={course.name}
              selectedCount={selectedDocumentIds.length}
              totalCount={docs.length}
              onViewSource={jumpToSource}
              onCollapse={() => setFocusedReading(true)}
              pendingPrompt={pendingMissTPrompt}
              onConsumePendingPrompt={consumePendingPrompt}
            />
          ) : (
            <button
              type="button"
              className="button secondary small-button"
              style={{ position: 'fixed', right: 24, bottom: 24, zIndex: 30 }}
              onClick={() => setFocusedReading(false)}
            >
              <Eye size={14} /> Open MissT AI
            </button>
          )}
        </div>
      </div>

      {importOpen && (
        <AddSourcesModal
          courseId={course.id}
          courseName={course.name}
          onClose={() => setImportOpen(false)}
        />
      )}
    </CourseWorkspaceProvider>
  )
}

export function OriginalContentTab() {
  const { docs, selectedDocumentIds, setSelectedDocumentIds, openImportModal } =
    useCourseWorkspace()

  if (docs.length === 0) {
    return (
      <EmptyState
        icon={<FileText size={24} />}
        title="No study material added yet"
        description="Attach PDF metadata (UI only) or paste study text to view it inside this study session."
        action={
          <button type="button" className="button small-button" onClick={openImportModal}>
            <Plus size={14} /> Add study material
          </button>
        }
      />
    )
  }

  const activeDoc =
    selectedDocumentIds.length === 1
      ? docs.find((d) => d.id === selectedDocumentIds[0])
      : null

  if (activeDoc) {
    return <PdfViewer doc={activeDoc} />
  }

  return (
    <div className="source-grid">
      {docs.map((doc) => (
        <div key={doc.id} className="card source-card stack" style={{ gap: 12 }}>
          <div className="between">
            <span className="stat-icon">
              <FileText size={18} />
            </span>
            <span className="pill">
              {doc.sourceType === 'text' ? 'Pasted text' : 'Pending upload'}
            </span>
          </div>

          <div className="stack" style={{ gap: 4 }}>
            <strong className="small">{doc.name}</strong>
            <span className="tiny muted">
              {doc.type} · {doc.size}
            </span>
          </div>

          <button
            type="button"
            className="button secondary small-button"
            style={{ marginTop: 'auto', alignSelf: 'start' }}
            onClick={() => setSelectedDocumentIds([doc.id])}
          >
            Open
          </button>
        </div>
      ))}

      <button type="button" className="source-card-import" onClick={openImportModal}>
        <Plus size={22} style={{ color: 'var(--primary)' }} />
        <strong className="small">Add study material</strong>
        <span className="tiny muted">Upload PDF (UI) or Paste Text</span>
      </button>
    </div>
  )
}

export function StandaloneMissTAIPage() {
  const { courses, courseContents } = useAppState()
  const [selectedCourseId, setSelectedCourseId] = useState(courses[0]?.id ?? '')
  const selectedCourse = courses.find((c) => c.id === selectedCourseId)
  const docs = selectedCourseId ? courseContents[selectedCourseId]?.documents ?? [] : []

  return (
    <div className="reveal stack" style={{ gap: 18 }}>
      <PageHeader
        title="MissT AI"
        description="Document-grounded assistant UI scoped to your selected study session. Backend RAG connects later."
      />
      {courses.length > 0 && (
        <div className="card panel row" style={{ flexWrap: 'wrap', gap: 10 }}>
          <strong className="small">Study session:</strong>
          <select
            className="field"
            style={{ width: 'auto', minWidth: 220 }}
            value={selectedCourseId}
            onChange={(e) => setSelectedCourseId(e.target.value)}
          >
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      )}
      <MissTAIPanel
        courseName={selectedCourse?.name ?? ''}
        selectedCount={docs.length}
        totalCount={docs.length}
      />
    </div>
  )
}
