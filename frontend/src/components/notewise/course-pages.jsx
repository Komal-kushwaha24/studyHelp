import { useCallback, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import {
  AlertCircle,
  ArrowLeft,
  Eye,
  EyeOff,
  FileText,
  PanelRightOpen,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui'
import { toSessionDocumentEntry } from '@/lib/documents-api'
import {
  normalizeSessionDescription,
  STUDY_SESSION_DESCRIPTION_MAX_LENGTH,
  STUDY_SESSION_TITLE_MAX_LENGTH,
} from '@/lib/study-sessions-api'
import { useAppState } from './app-state'
import { CourseWorkspaceProvider, useCourseWorkspace } from './course-workspace-context'
import { useDocuments } from './documents-context'
import { AddSourcesModal, PdfStudySessionWorkspace } from './documents-pages'
import { MissTAIPanel } from './misst-ai-panel'
import { NotesTab } from './notes-tab'
import { PdfViewer } from './pdf-viewer'
import { CourseTabs, Modal, NotFoundCard } from './shared'
import { useStudySessions } from './study-sessions-context'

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
 * Unified 5-tab split-pane Study Session Workspace.
 * Reads the persisted Study Session and its ordered PDFs from PostgreSQL
 * (`/api/study-sessions`) while merging any locally attached pasted-text items.
 */
export function CourseShell({ courseId, children }) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const { courseContents, focusedReading, setFocusedReading } = useAppState()
  const { documents: libraryDocuments, refreshDocuments } = useDocuments()
  const {
    studySessions,
    isLoading: sessionsLoading,
    error: sessionsError,
    refreshStudySessions,
    updateStudySession,
    deleteStudySession,
  } = useStudySessions()

  const decodedId = (() => {
    try {
      return decodeURIComponent(courseId)
    } catch {
      return courseId
    }
  })()

  const course = useMemo(
    () => studySessions.find((s) => s?.id === decodedId) || null,
    [studySessions, decodedId],
  )

  const docs = useMemo(() => {
    if (!course) return []
    const backendDocs = Array.isArray(course.documents)
      ? course.documents
          .filter(Boolean)
          .map((doc) => {
            const entry = toSessionDocumentEntry(doc)
            if (!entry) return null
            const liveDoc = libraryDocuments.find((d) => d.id === entry.backendDocumentId)
            return liveDoc
              ? {
                  ...entry,
                  status: liveDoc.status ?? entry.status,
                  isReprocessing: Boolean(
                    liveDoc.isReprocessing ??
                      (liveDoc.status === 'ready' && liveDoc.processing_attempt_id),
                  ),
                  error_message: liveDoc.error_message ?? entry.error_message ?? null,
                  last_processing_error:
                    liveDoc.last_processing_error ?? entry.last_processing_error ?? null,
                  page_count: liveDoc.page_count ?? entry.page_count ?? null,
                  chunk_count: liveDoc.chunk_count ?? entry.chunk_count ?? null,
                }
              : entry
          })
          .filter(Boolean)
      : []
    const pastedDocs = (courseContents[course.id]?.documents ?? []).filter(
      (item) => item && item.sourceType === 'text',
    )
    return [...backendDocs, ...pastedDocs]
  }, [course, courseContents, libraryDocuments])

  const docParam = searchParams.get('doc')
  const [manualSelectedIds, setSelectedDocumentIds] = useState(null)
  const [pendingMissTPrompt, setPendingMissTPrompt] = useState(null)
  const [pageJump, setPageJump] = useState({ page: null, nonce: 0 })
  const [importOpen, setImportOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [editTitle, setEditTitle] = useState('')
  const [editDescription, setEditDescription] = useState('')
  const [editError, setEditError] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')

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
    (source) => {
      const targetDocId = source?.documentId
      if (!course || !targetDocId) return
      const page = Number.isInteger(source?.pageStart)
        ? source.pageStart
        : Number.isInteger(source?.pageNumber)
          ? source.pageNumber
          : null
      setSelectedDocumentIds([targetDocId])
      if (page) {
        setPageJump((prev) => ({ page, nonce: prev.nonce + 1 }))
      }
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
      pageJump,
      jumpToSource,
      askMissT,
      openImportModal: () => setImportOpen(true),
    }),
    [course, docs, selectedDocumentIds, pageJump, jumpToSource, askMissT],
  )

  if (sessionsLoading && !course) {
    return <LoadingState label="Loading study session..." rows={4} />
  }

  if (sessionsError && !course) {
    return (
      <ErrorState
        title="Unable to load study session"
        description={sessionsError}
        action={
          <button type="button" className="button small-button" onClick={refreshStudySessions}>
            Retry
          </button>
        }
      />
    )
  }

  if (!course) {
    return (
      <NotFoundCard
        title="Study session not found"
        description="That study session is not in your account yet."
        ctaHref="/dashboard"
        ctaLabel="Back to My Study Sessions"
      />
    )
  }

  function openEditModal() {
    setEditTitle(course.title || '')
    setEditDescription(course.description || '')
    setEditError('')
    setEditOpen(true)
  }

  async function handleSaveEdit(e) {
    e.preventDefault()
    if (savingEdit) return
    const trimmedTitle = editTitle.trim()
    if (!trimmedTitle) {
      setEditError('Study session title cannot be empty.')
      return
    }
    setSavingEdit(true)
    setEditError('')
    try {
      await updateStudySession(course.id, {
        title: trimmedTitle,
        description: normalizeSessionDescription(editDescription),
      })
      setEditOpen(false)
    } catch (err) {
      setEditError(err?.message || 'Unable to update study session.')
    } finally {
      setSavingEdit(false)
    }
  }

  async function handleConfirmDelete() {
    if (deleting) return
    setDeleting(true)
    setDeleteError('')
    try {
      const result = await deleteStudySession(course.id)
      if (result?.deletedOrphanDocumentCount > 0) {
        await refreshDocuments?.()
      }
      navigate('/dashboard', { replace: true })
    } catch (err) {
      setDeleteError(err?.message || 'Unable to delete study session.')
      setDeleting(false)
    }
  }

  const activeTab = getActiveSection(pathname, course.id)
  const isAllSelected = selectedDocumentIds.length === 0
  const activeDoc =
    (selectedDocumentIds.length === 1
      ? docs.find((d) => d.id === selectedDocumentIds[0])
      : docs[0]) || null
  const activeSessionKey = activeDoc ? activeDoc.backendDocumentId || activeDoc.id : course.id
  const subtitle = typeof course.description === 'string' ? course.description.trim() : ''
  const isFullWidthTab = activeTab === 'quizzes' || activeTab === 'flashcards'

  return (
    <CourseWorkspaceProvider value={contextValue}>
      <div className="reveal">
        {isFullWidthTab ? (
          <div className="stack" style={{ gap: 16, minWidth: 0 }}>
            {children}
          </div>
        ) : (
          <>
            <Link to="/dashboard" className="row small muted" style={{ marginBottom: 10 }}>
              <ArrowLeft size={14} /> My Study Sessions
            </Link>

            <div className="course-ws-header">
              <div style={{ minWidth: 0 }}>
                <div className="row" style={{ gap: 12, flexWrap: 'wrap', minWidth: 0 }}>
                  <h1 style={{ fontSize: 24 }}>{course.title}</h1>
                  <span className="pill">
                    {docs.length} item{docs.length === 1 ? '' : 's'}
                  </span>
                </div>
                {subtitle && (
                  <p className="small muted" style={{ marginTop: 4, maxWidth: 720 }}>
                    {subtitle}
                  </p>
                )}
              </div>

              <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="focused-toggle"
                  aria-pressed={focusedReading}
                  onClick={() => setFocusedReading((prev) => !prev)}
                >
                  {focusedReading ? <PanelRightOpen size={14} /> : <EyeOff size={14} />}
                  <span>{focusedReading ? 'Show MissT Tutor' : 'Hide MissT Tutor'}</span>
                </button>
                <button
                  type="button"
                  className="button secondary small-button"
                  onClick={openEditModal}
                  aria-label="Edit study session"
                >
                  <Pencil size={14} /> Edit
                </button>
                <button
                  type="button"
                  className="button secondary small-button"
                  onClick={() => {
                    setDeleteError('')
                    setDeleteOpen(true)
                  }}
                  aria-label="Delete study session"
                >
                  <Trash2 size={14} />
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
              <div className="source-pills" aria-label="Select study session materials">
                <button
                  type="button"
                  className="source-pill source-pill--icon"
                  title="Add study material"
                  aria-label="Add study material"
                  onClick={() => setImportOpen(true)}
                >
                  <Plus size={14} />
                </button>
                {docs.length > 1 && (
                  <button
                    type="button"
                    className={`source-pill ${isAllSelected ? 'active' : ''}`}
                    onClick={() => setSelectedDocumentIds([])}
                  >
                    All Material ({docs.length})
                  </button>
                )}
                {docs.map((doc) => {
                  const selected =
                    selectedDocumentIds.includes(doc.id) || (docs.length === 1 && isAllSelected)
                  return (
                    <button
                      key={doc.id}
                      type="button"
                      className={`source-pill ${selected ? 'active' : ''}`}
                      onClick={() => setSelectedDocumentIds([doc.id])}
                    >
                      <FileText size={13} />
                      <span className="truncate" style={{ maxWidth: 180 }}>
                        {doc.name}
                      </span>
                    </button>
                  )
                })}
              </div>

              {children}
            </div>

            {!focusedReading ? (
              <MissTAIPanel
                key={activeSessionKey}
                sessionKey={activeSessionKey}
                documentId={activeDoc?.backendDocumentId || null}
                documentStatus={activeDoc?.status || ''}
                isReprocessing={Boolean(activeDoc?.isReprocessing)}
                courseName={course.title}
                activeDocName={activeDoc?.name || ''}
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
                <Eye size={14} /> Open MissT Tutor
              </button>
            )}
          </div>
          </>
        )}
      </div>

      {importOpen && (
        <AddSourcesModal
          courseId={course.id}
          courseName={course.title}
          onClose={() => setImportOpen(false)}
        />
      )}

      {editOpen && (
        <Modal
          title="Edit study session"
          onClose={savingEdit ? undefined : () => setEditOpen(false)}
        >
          <form className="stack" style={{ gap: 14 }} onSubmit={handleSaveEdit}>
            <label className="label">
              Study-session title
              <input
                className="field"
                value={editTitle}
                maxLength={STUDY_SESSION_TITLE_MAX_LENGTH}
                onChange={(e) => setEditTitle(e.target.value)}
                required
              />
            </label>
            <label className="label">
              Description (optional)
              <input
                className="field"
                placeholder="Short topic summary or exam goal"
                value={editDescription}
                maxLength={STUDY_SESSION_DESCRIPTION_MAX_LENGTH}
                onChange={(e) => setEditDescription(e.target.value)}
              />
              <span className="field-hint">Leave blank to hide the subtitle.</span>
            </label>
            {editError && (
              <div className="inline-alert inline-alert--error" role="alert">
                <AlertCircle size={15} />
                <span>{editError}</span>
              </div>
            )}
            <div className="between">
              <button
                type="button"
                className="button secondary"
                disabled={savingEdit}
                onClick={() => setEditOpen(false)}
              >
                Cancel
              </button>
              <button type="submit" className="button" disabled={savingEdit}>
                {savingEdit ? 'Saving...' : 'Save changes'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {deleteOpen && (
        <Modal
          title="Delete study session"
          onClose={deleting ? undefined : () => setDeleteOpen(false)}
        >
          <div className="stack" style={{ gap: 14 }}>
            <p className="small muted">
              Delete <strong>{course.title}</strong>? All session-specific quizzes, flashcard decks,
              and unshared PDFs used only in this session will be permanently deleted. PDFs shared
              with another study session will be preserved.
            </p>
            {deleteError && (
              <div className="inline-alert inline-alert--error" role="alert">
                <AlertCircle size={15} />
                <span>{deleteError}</span>
              </div>
            )}
            <div className="between">
              <button
                type="button"
                className="button secondary"
                disabled={deleting}
                onClick={() => setDeleteOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
              >
                {deleting ? 'Deleting...' : 'Delete session'}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </CourseWorkspaceProvider>
  )
}

export function OriginalContentTab() {
  const { docs, selectedDocumentIds, setSelectedDocumentIds, pageJump, openImportModal } =
    useCourseWorkspace()

  if (docs.length === 0) {
    return (
      <EmptyState
        icon={<FileText size={24} />}
        title="No study material added yet"
        description="Upload a PDF, attach an existing document from your library, or paste study text to view it inside this study session."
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
      : docs.length === 1
        ? docs[0]
        : null

  if (activeDoc) {
    return (
      <PdfViewer
        doc={activeDoc}
        targetPage={pageJump?.page ?? null}
        pageJumpNonce={pageJump?.nonce ?? 0}
      />
    )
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
              {doc.sourceType === 'text'
                ? 'Pasted text'
                : doc.uploadPending && !doc.backendDocumentId
                  ? 'Not uploaded'
                  : doc.status || 'uploaded'}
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
        <span className="tiny muted">Upload PDF, Reuse Library, or Paste Text</span>
      </button>
    </div>
  )
}

export function CourseNotesTab() {
  const { course, docs, selectedDocumentIds, jumpToSource, askMissT } = useCourseWorkspace()
  const activeDoc =
    (selectedDocumentIds.length === 1
      ? docs.find((d) => d.id === selectedDocumentIds[0])
      : docs[0]) || null
  const sessionKey = activeDoc ? activeDoc.backendDocumentId || activeDoc.id : course.id

  return (
    <NotesTab
      key={sessionKey}
      sessionKey={sessionKey}
      documentId={activeDoc?.backendDocumentId || null}
      documentStatus={activeDoc?.status || ''}
      isReprocessing={Boolean(activeDoc?.isReprocessing)}
      docName={activeDoc?.name || course.title}
      onViewSource={jumpToSource}
      onAskMissT={askMissT}
    />
  )
}

export function StandaloneMissTAIPage() {
  const { documents, isLoading } = useDocuments()
  const { activeDocumentId, setActiveDocumentId } = useAppState()

  const resolvedDoc =
    documents.find((d) => d.id === activeDocumentId) || documents[0] || null

  if (isLoading && !resolvedDoc) {
    return <LoadingState label="Loading study session..." rows={4} />
  }

  return (
    <PdfStudySessionWorkspace
      activeDoc={resolvedDoc ? toSessionDocumentEntry(resolvedDoc) : null}
      pillDocuments={documents}
      linkMode="callback"
      onSelectDocId={(id) => setActiveDocumentId?.(id)}
    />
  )
}
