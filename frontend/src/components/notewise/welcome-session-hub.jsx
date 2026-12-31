import { useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  FileText,
  Library,
  Trash2,
  Type,
  Upload,
} from 'lucide-react'
import { MAX_UPLOAD_SIZE_BYTES } from '@/lib/defaults'
import { formatDocumentSize } from '@/lib/documents-api'
import {
  clearPendingSessionDraft,
  createSessionWithPendingUploads,
  loadPendingSessionDraft,
  reconcilePendingSessionDraft,
  savePendingSessionDraft,
  STUDY_SESSION_DESCRIPTION_MAX_LENGTH,
  STUDY_SESSION_TITLE_MAX_LENGTH,
} from '@/lib/study-sessions-api'
import { useAppState } from './app-state'
import { useAuth } from './auth-context'
import { useDocuments } from './documents-context'
import { useStudySessions } from './study-sessions-context'

/**
 * Validate a selected PDF file in the UI before uploading to the backend.
 * Checks extension, non-empty size, 20 MB cap, and duplicates inside the selection queue.
 */
export function validatePdfSelectionUi(file, existingKeys = new Set()) {
  if (!file) return { ok: false, error: 'No file selected.' }
  const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
  if (ext !== 'pdf') {
    return {
      ok: false,
      error: `"${file.name}" is not a PDF. Only .pdf selection is supported in this step.`,
    }
  }
  if (file.size === 0) {
    return { ok: false, error: `"${file.name}" is empty.` }
  }
  if (file.size > MAX_UPLOAD_SIZE_BYTES) {
    return { ok: false, error: `"${file.name}" exceeds the 20 MB limit.` }
  }
  const key = `${file.name.toLowerCase()}::${file.size}`
  if (existingKeys.has(key)) {
    return { ok: false, error: `"${file.name}" is already selected.` }
  }
  return { ok: true, key }
}

/**
 * Guided Create New Study Session flow.
 *
 * Persists study sessions (including optional nullable `description` and
 * selected PDF IDs) to PostgreSQL via `/api/study-sessions`, while allowing
 * users to upload new PDFs, attach existing PDFs from their Library, or paste
 * local study notes.
 */
export function CreateStudySessionFlow() {
  const navigate = useNavigate()
  const { addDocument } = useAppState()
  const { status, user } = useAuth()
  const { documents: libraryDocs, isLoading: docsLoading, uploadPdf } = useDocuments()
  const {
    studySessions,
    isLoading: sessionsLoading,
    createStudySession,
  } = useStudySessions()
  const currentUserId = status === 'authenticated' ? user?.id || '' : ''
  const isAuthenticated = status === 'authenticated'
  const fileInputRef = useRef(null)
  const localItemIdRef = useRef(1)
  const submittingRef = useRef(false)
  const clientRequestIdRef = useRef(null)

  const [sessionTitle, setSessionTitle] = useState('')
  const [description, setDescription] = useState('')
  const [mode, setMode] = useState('pdf') // 'pdf' | 'library' | 'text'
  const [selectedMaterials, setSelectedMaterials] = useState([])
  const [selectedLibraryIds, setSelectedLibraryIds] = useState([])
  const [uploadedByKey, setUploadedByKey] = useState({})
  const [sessionCreationFailed, setSessionCreationFailed] = useState(false)
  const [draftVersion, setDraftVersion] = useState(0)
  const [textTitle, setTextTitle] = useState('')
  const [pastedText, setPastedText] = useState('')
  const [error, setError] = useState('')
  const [dragging, setDragging] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  // Reconcile any persisted incomplete draft against live PostgreSQL data.
  // Never treats unreferenced global documents as pending session uploads.
  const persistedDraft = useMemo(() => {
    void draftVersion
    if (!currentUserId) return null
    return loadPendingSessionDraft(currentUserId)
  }, [currentUserId, draftVersion])

  const recovery = useMemo(() => {
    if (!persistedDraft || docsLoading || sessionsLoading) {
      return { status: 'none' }
    }
    return reconcilePendingSessionDraft({
      draft: persistedDraft,
      documents: libraryDocs,
      studySessions,
    })
  }, [persistedDraft, docsLoading, sessionsLoading, libraryDocs, studySessions])

  function dismissRecoveryDraft() {
    if (currentUserId) {
      clearPendingSessionDraft(currentUserId)
    }
    setSessionCreationFailed(false)
    setDraftVersion((v) => v + 1)
  }

  function getOrCreateClientRequestId(overrideId = null) {
    if (overrideId) {
      clientRequestIdRef.current = overrideId
      return overrideId
    }
    if (!clientRequestIdRef.current) {
      clientRequestIdRef.current =
        globalThis?.crypto?.randomUUID?.() || null
    }
    return clientRequestIdRef.current
  }

  function toggleLibraryDoc(docId) {
    setError('')
    setSelectedLibraryIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId],
    )
  }

  function handleSelectPdfFiles(fileList) {
    setError('')
    const incoming = Array.from(fileList ?? [])
    if (!incoming.length) return

    const existingKeys = new Set(selectedMaterials.map((item) => item.key))
    const nextItems = []
    const errors = []

    for (const file of incoming) {
      const check = validatePdfSelectionUi(file, existingKeys)
      if (!check.ok) {
        errors.push(check.error)
        continue
      }
      existingKeys.add(check.key)
      const seq = localItemIdRef.current++
      nextItems.push({
        id: `pdf-${seq}`,
        key: check.key,
        sourceType: 'pdf',
        name: file.name,
        type: 'PDF',
        size: formatDocumentSize(file.size),
        sizeBytes: file.size,
        rawFile: file,
      })
    }

    if (errors.length > 0) setError(errors.join(' '))
    if (nextItems.length > 0) {
      setSelectedMaterials((prev) => [...prev, ...nextItems])
    }
  }

  function handleAddPastedText() {
    setError('')
    const trimmed = pastedText.trim()
    if (!trimmed) {
      setError('Enter some study text before adding it to the session.')
      return
    }
    const seq = localItemIdRef.current++
    const label = textTitle.trim() || `Pasted text (${selectedMaterials.length + 1})`
    setSelectedMaterials((prev) => [
      ...prev,
      {
        id: `text-${seq}`,
        key: `text::${label.toLowerCase()}::${trimmed.length}`,
        sourceType: 'text',
        name: label,
        type: 'TEXT',
        size: `${trimmed.length} chars`,
        sizeBytes: trimmed.length,
        rawText: trimmed,
      },
    ])
    setTextTitle('')
    setPastedText('')
  }

  async function runCreateOrRetry(draftOverride = null) {
    if (submittingRef.current || submitting) return
    setError('')

    const title = (draftOverride?.title ?? sessionTitle).trim()
    if (!title) {
      setError('Please enter a study-session title.')
      return
    }

    if (!isAuthenticated) {
      navigate('/signup', { state: { from: { pathname: '/sessions/new' } } })
      return
    }

    const activePdfItems = draftOverride
      ? []
      : selectedMaterials.filter((item) => item.sourceType === 'pdf')
    const activeUploadedByKey = draftOverride?.uploadedByKey ?? uploadedByKey
    const activeLibraryIds = draftOverride?.selectedLibraryIds ?? selectedLibraryIds
    const activeDescription = draftOverride?.description ?? description
    const activeClientRequestId = getOrCreateClientRequestId(
      draftOverride?.clientRequestId ?? null,
    )
    const textItems = draftOverride
      ? []
      : selectedMaterials.filter((item) => item.sourceType === 'text')

    submittingRef.current = true
    setSubmitting(true)
    try {
      const outcome = await createSessionWithPendingUploads({
        pdfItems: activePdfItems,
        existingUploadedByKey: activeUploadedByKey,
        selectedLibraryIds: activeLibraryIds,
        title,
        description: activeDescription,
        clientRequestId: activeClientRequestId,
        uploadPdf,
        createStudySession,
        onDraftChange: (nextDraft) => {
          if (currentUserId) {
            savePendingSessionDraft(currentUserId, nextDraft)
          }
        },
      })

      setUploadedByKey(outcome.uploadedByKey || {})

      if (!outcome.ok) {
        setDraftVersion((v) => v + 1)
        if (outcome.stage === 'session') {
          setSessionCreationFailed(true)
          const savedCount = outcome.uploadedDocumentIds?.length || 0
          const savedPrefix =
            savedCount > 0
              ? `${savedCount === 1 ? 'Your PDF is' : `All ${savedCount} PDFs are`} saved in Documents, but Study Session creation failed: `
              : 'Study Session creation failed: '
          setError(
            `${savedPrefix}${outcome.error} Click Retry Session Creation to finish without re-uploading.`,
          )
        } else {
          setSessionCreationFailed(false)
          setError(outcome.error || 'Failed to upload PDF. Please try again.')
        }
        return
      }

      if (currentUserId) {
        clearPendingSessionDraft(currentUserId)
      }
      clientRequestIdRef.current = null
      setSessionCreationFailed(false)
      setDraftVersion((v) => v + 1)
      const createdSession = outcome.session

      for (const item of textItems) {
        addDocument(createdSession.id, {
          name: item.name,
          type: item.type,
          sourceType: 'text',
          size: item.size,
          sizeBytes: item.sizeBytes,
          date: new Date().toISOString().slice(0, 10),
          lastOpened: 'Not opened yet',
          status: 'uploaded',
          rawText: item.rawText,
        })
      }

      navigate(`/courses/${encodeURIComponent(createdSession.id)}/original`)
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  async function handleContinueToWorkspace(e) {
    e.preventDefault()
    await runCreateOrRetry()
  }

  async function handleResumePendingDraft() {
    if (!persistedDraft) return
    await runCreateOrRetry(persistedDraft)
  }

  return (
    <div className="welcome-hub reveal">
      <div className="welcome-hub-head">
        {isAuthenticated && (
          <Link to="/dashboard" className="row small muted" style={{ marginBottom: 4 }}>
            <ArrowLeft size={14} /> Back to My Study Sessions
          </Link>
        )}
        <span className="pill">Create New Study Session</span>
        <h1>Start a new study session</h1>
        <p className="muted">
          Name your session, upload a PDF, attach an existing document from your library, or paste
          study text, then enter your workspace.
        </p>
      </div>

      <form className="card welcome-hub-card stack" style={{ gap: 20 }} onSubmit={handleContinueToWorkspace}>
        {recovery.status !== 'none' && !sessionCreationFailed && (
          <div
            className="inline-alert inline-alert--warning between"
            role="status"
            style={{ flexWrap: 'wrap', gap: 10 }}
          >
            <span className="row" style={{ gap: 8, minWidth: 0 }}>
              <AlertCircle size={15} style={{ flexShrink: 0 }} />
              <span className="small">
                {recovery.status === 'completed' && (
                  <>
                    Previous session <strong>{recovery.session.title}</strong> was created and all
                    PDFs are linked.
                  </>
                )}
                {recovery.status === 'association_incomplete' && (
                  <>
                    Session <strong>{recovery.session.title}</strong> was created, but{' '}
                    {recovery.missingDocumentIds.length} PDF(s) still need to be linked.
                  </>
                )}
                {recovery.status === 'uploaded_pending_session' && (
                  <>
                    Incomplete session found for <strong>{persistedDraft?.title || 'Untitled Session'}</strong>:{' '}
                    {recovery.confirmedDocumentIds.length} PDF(s) are already saved in Documents.
                    Resume to finish without re-uploading.
                  </>
                )}
                {recovery.status === 'uploading' && (
                  <>
                    A previous PDF upload (
                    {recovery.pendingFileNames.join(', ') || 'PDF'}) was interrupted.
                    Please re-select it or check your Documents folder.
                  </>
                )}
              </span>
            </span>
            <div className="row" style={{ gap: 8 }}>
              {recovery.status === 'completed' && (
                <button
                  type="button"
                  className="button small-button"
                  onClick={() => {
                    const targetId = recovery.session.id
                    dismissRecoveryDraft()
                    navigate(`/courses/${encodeURIComponent(targetId)}/original`)
                  }}
                >
                  Open Study Session
                </button>
              )}
              {(recovery.status === 'uploaded_pending_session' ||
                recovery.status === 'association_incomplete') && (
                <button
                  type="button"
                  className="button small-button"
                  disabled={submitting}
                  onClick={handleResumePendingDraft}
                >
                  {submitting ? 'Resuming...' : 'Resume Session Creation'}
                </button>
              )}
              <button
                type="button"
                className="button secondary small-button"
                disabled={submitting}
                onClick={dismissRecoveryDraft}
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* Step 1: Session Title */}
        <div className="stack" style={{ gap: 12 }}>
          <label className="label">
            Study-session title
            <input
              className="field"
              placeholder="e.g. Computer Networks"
              maxLength={STUDY_SESSION_TITLE_MAX_LENGTH}
              value={sessionTitle}
              onChange={(e) => {
                setSessionTitle(e.target.value)
                if (error) setError('')
              }}
              required
            />
          </label>
          <label className="label">
            Description (optional)
            <input
              className="field"
              placeholder="Short topic summary or exam goal"
              maxLength={STUDY_SESSION_DESCRIPTION_MAX_LENGTH}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>
        </div>

        {/* Step 2: Material Choice (Upload PDF, From Library, Paste Text) */}
        <div className="stack" style={{ gap: 12 }}>
          <span className="small" style={{ fontWeight: 700 }}>
            Add study material (optional)
          </span>
          <div className="welcome-option-grid">
            <button
              type="button"
              className={`option-tile ${mode === 'pdf' ? 'active' : ''}`}
              onClick={() => {
                setMode('pdf')
                setError('')
              }}
            >
              <span className="option-tile-icon">
                <Upload size={22} />
              </span>
              <strong>Upload PDF</strong>
              <span className="tiny muted">Max 20 MB per file</span>
            </button>

            {isAuthenticated && libraryDocs.length > 0 && (
              <button
                type="button"
                className={`option-tile ${mode === 'library' ? 'active' : ''}`}
                onClick={() => {
                  setMode('library')
                  setError('')
                }}
              >
                <span className="option-tile-icon">
                  <Library size={22} />
                </span>
                <strong>From Library</strong>
                <span className="tiny muted">
                  Attach uploaded PDF{libraryDocs.length === 1 ? '' : 's'} ({libraryDocs.length})
                </span>
              </button>
            )}

            <button
              type="button"
              className={`option-tile ${mode === 'text' ? 'active' : ''}`}
              onClick={() => {
                setMode('text')
                setError('')
              }}
            >
              <span className="option-tile-icon">
                <Type size={22} />
              </span>
              <strong>Paste Text</strong>
              <span className="tiny muted">Type or paste notes</span>
            </button>
          </div>

          {mode === 'pdf' && (
            <div
              className={`import-dropzone ${dragging ? 'dragging' : ''}`}
              onDragOver={(e) => {
                e.preventDefault()
                setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault()
                setDragging(false)
                handleSelectPdfFiles(e.dataTransfer.files)
              }}
              onClick={() => fileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault()
                  fileInputRef.current?.click()
                }
              }}
            >
              <Upload size={22} style={{ color: 'var(--primary)', margin: '0 auto 8px' }} />
              <strong>Choose PDF file(s)</strong>
              <p className="tiny muted" style={{ marginTop: 4 }}>
                Uploaded to your Documents library (max 20 MB per PDF)
              </p>
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,application/pdf"
                multiple
                hidden
                onChange={(e) => {
                  handleSelectPdfFiles(e.target.files)
                  e.target.value = ''
                }}
              />
            </div>
          )}

          {mode === 'library' && isAuthenticated && (
            <div className="stack" style={{ gap: 8, maxHeight: 220, overflowY: 'auto' }}>
              {libraryDocs.map((doc) => {
                const picked = selectedLibraryIds.includes(doc.id)
                return (
                  <button
                    key={doc.id}
                    type="button"
                    className={`staged-row between ${picked ? 'active' : ''}`}
                    style={
                      picked
                        ? { borderColor: 'var(--primary)', background: 'var(--lavender)' }
                        : undefined
                    }
                    onClick={() => toggleLibraryDoc(doc.id)}
                  >
                    <div className="row" style={{ minWidth: 0, gap: 8 }}>
                      <FileText size={15} style={{ color: 'var(--primary)' }} />
                      <div style={{ minWidth: 0, textAlign: 'left' }}>
                        <strong className="small truncate" style={{ display: 'block' }}>
                          {doc.title}
                        </strong>
                        <span className="tiny muted">
                          {doc.original_filename} · {formatDocumentSize(doc.file_size)}
                        </span>
                      </div>
                    </div>
                    <span className="pill">{picked ? 'Selected' : 'Attach'}</span>
                  </button>
                )
              })}
            </div>
          )}

          {mode === 'text' && (
            <div className="stack" style={{ gap: 10 }}>
              <label className="label">
                Text title (optional)
                <input
                  className="field"
                  placeholder="e.g. Unit 1 Notes"
                  value={textTitle}
                  onChange={(e) => setTextTitle(e.target.value)}
                />
              </label>
              <label className="label">
                Study text
                <textarea
                  className="field"
                  rows={5}
                  placeholder="Paste lecture notes or textbook excerpts here..."
                  value={pastedText}
                  onChange={(e) => setPastedText(e.target.value)}
                />
                <span className="field-hint">{pastedText.length} characters</span>
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="button secondary small-button"
                  onClick={handleAddPastedText}
                >
                  Add pasted text
                </button>
              </div>
            </div>
          )}
        </div>

        {error && (
          <div
            className="inline-alert inline-alert--error between"
            role="alert"
            style={{ flexWrap: 'wrap', gap: 10 }}
          >
            <span className="row" style={{ gap: 8, minWidth: 0 }}>
              <AlertCircle size={15} style={{ flexShrink: 0 }} />
              <span>{error}</span>
            </span>
            {sessionCreationFailed && (
              <button
                type="button"
                className="button small-button"
                disabled={submitting}
                onClick={runCreateOrRetry}
              >
                {submitting ? 'Retrying...' : 'Retry Session Creation'}
              </button>
            )}
          </div>
        )}

        {/* Step 3: Review selected materials */}
        {(selectedMaterials.length > 0 || selectedLibraryIds.length > 0) && (
          <div className="stack" style={{ gap: 8 }}>
            <strong className="small">
              Selected material ({selectedMaterials.length + selectedLibraryIds.length})
            </strong>
            {selectedLibraryIds.map((docId) => {
              const libDoc = libraryDocs.find((d) => d.id === docId)
              if (!libDoc) return null
              return (
                <div key={`lib-${docId}`} className="staged-row between">
                  <div className="row" style={{ minWidth: 0, gap: 10 }}>
                    <FileText size={16} style={{ color: 'var(--primary)' }} />
                    <div style={{ minWidth: 0 }}>
                      <strong className="small truncate" style={{ display: 'block' }}>
                        {libDoc.title}
                      </strong>
                      <span className="tiny muted">
                        PDF · {formatDocumentSize(libDoc.file_size)}
                      </span>
                    </div>
                  </div>
                  <div className="row" style={{ gap: 8 }}>
                    <span className="pill">From library</span>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Remove ${libDoc.title}`}
                      onClick={() => toggleLibraryDoc(docId)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              )
            })}
            {selectedMaterials.map((item) => (
              <div key={item.id} className="staged-row stack" style={{ gap: 6 }}>
                <div className="between">
                  <div className="row" style={{ minWidth: 0, gap: 10 }}>
                    <FileText size={16} style={{ color: 'var(--primary)' }} />
                    <div style={{ minWidth: 0 }}>
                      <strong className="small truncate" style={{ display: 'block' }}>
                        {item.name}
                      </strong>
                      <span className="tiny muted">
                        {item.type} · {item.size}
                      </span>
                    </div>
                  </div>
                  <div className="row" style={{ gap: 8 }}>
                    <span className="pill">
                      {item.sourceType === 'pdf'
                        ? uploadedByKey[item.key]
                          ? 'Saved in Documents'
                          : 'Ready to upload'
                        : 'Added text'}
                    </span>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Remove ${item.name}`}
                      disabled={submitting}
                      onClick={() => {
                        setSelectedMaterials((prev) => prev.filter((s) => s.id !== item.id))
                        if (item.sourceType === 'pdf' && uploadedByKey[item.key]) {
                          setUploadedByKey((prev) => {
                            const next = { ...prev }
                            delete next[item.key]
                            return next
                          })
                        }
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
                {item.sourceType === 'text' && (
                  <p className="tiny muted truncate">
                    {item.rawText.slice(0, 140)}
                    {item.rawText.length > 140 ? '…' : ''}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Step 4: Continue */}
        <div className="between" style={{ borderTop: '1px solid var(--border)', paddingTop: 14, flexWrap: 'wrap', gap: 10 }}>
          {isAuthenticated ? (
            <Link to="/dashboard" className="button secondary">
              Cancel
            </Link>
          ) : (
            <Link to="/login" className="small" style={{ color: 'var(--primary)', fontWeight: 600 }}>
              Already have an account? Log in
            </Link>
          )}
          <button type="submit" className="button" disabled={submitting}>
            {submitting
              ? selectedMaterials.some(
                  (item) => item.sourceType === 'pdf' && !uploadedByKey[item.key],
                )
                ? 'Uploading PDF(s)...'
                : 'Creating session...'
              : sessionCreationFailed
                ? 'Retry Session Creation'
                : isAuthenticated
                  ? 'Continue to Study Workspace'
                  : 'Sign up to continue'}{' '}
            <ArrowRight size={15} />
          </button>
        </div>
      </form>
    </div>
  )
}

export function WelcomeSessionHub() {
  return <CreateStudySessionFlow />
}
