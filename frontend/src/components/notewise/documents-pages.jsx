import { useCallback, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Download,
  Eye,
  EyeOff,
  FileText,
  Library,
  PanelRightOpen,
  Pencil,
  Plus,
  Search,
  Trash2,
  Type,
  Upload,
  X,
} from 'lucide-react'
import { EmptyState, ErrorState, LoadingState, Tabs } from '@/components/ui'
import { getLocalIsoDate } from '@/lib/defaults'
import { formatDocumentSize, toSessionDocumentEntry } from '@/lib/documents-api'
import { useAppState } from './app-state'
import { useDocuments } from './documents-context'
import { useStudySessions } from './study-sessions-context'
import { MissTAIPanel } from './misst-ai-panel'
import { NotesTab } from './notes-tab'
import { PdfViewer } from './pdf-viewer'
import { Modal, NotFoundCard, PageHeader } from './shared'
import { validatePdfSelectionUi } from './welcome-session-hub'

/**
 * Add Study Material Modal.
 * - Upload PDF sends real multipart/form-data to POST /api/documents and stores
 *   the document in the shared library across all sessions (and attaches it to
 *   a Study Session if targeted).
 * - From Library lets a Study Session attach any already-uploaded PDF.
 * - Paste Text attaches local text notes when a Study Session is selected.
 */
export function AddSourcesModal({ courseId, courseName, onClose, onUploaded }) {
  const { courseContents, addDocument } = useAppState()
  const { documents: libraryDocs, uploadPdf } = useDocuments()
  const { studySessions, attachDocumentToSession } = useStudySessions()
  const [targetCourseId, setTargetCourseId] = useState(() => courseId ?? '')
  const [mode, setMode] = useState('pdf')
  const [selected, setSelected] = useState([])
  const [selectedLibraryIds, setSelectedLibraryIds] = useState([])
  const [textTitle, setTextTitle] = useState('')
  const [pastedText, setPastedText] = useState('')
  const [error, setError] = useState('')
  const [dragging, setDragging] = useState(false)
  const [uploading, setUploading] = useState(false)
  const fileInputRef = useRef(null)

  const targetSession = useMemo(
    () => studySessions.find((s) => s.id === targetCourseId) || null,
    [studySessions, targetCourseId],
  )
  const existingDocs = useMemo(
    () => targetSession?.documents ?? [],
    [targetSession],
  )
  const localPastedDocs = useMemo(
    () => (targetCourseId ? courseContents[targetCourseId]?.documents ?? [] : []),
    [courseContents, targetCourseId],
  )
  const attachedBackendIds = useMemo(
    () => new Set(existingDocs.map((d) => d.id)),
    [existingDocs],
  )
  const availableLibraryDocs = useMemo(
    () => libraryDocs.filter((doc) => !attachedBackendIds.has(doc.id)),
    [attachedBackendIds, libraryDocs],
  )

  function handleSelectPdfFiles(fileList) {
    setError('')
    const incoming = Array.from(fileList ?? [])
    if (!incoming.length) return

    const existingKeys = new Set(selected.map((s) => s.key))
    const next = []
    const errs = []

    for (const file of incoming) {
      const check = validatePdfSelectionUi(file, existingKeys)
      if (!check.ok) {
        errs.push(check.error)
        continue
      }
      existingKeys.add(check.key)
      next.push({
        id: `pdf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        key: check.key,
        sourceType: 'pdf',
        name: file.name,
        type: 'PDF',
        size: formatDocumentSize(file.size),
        sizeBytes: file.size,
        rawFile: file,
      })
    }
    if (errs.length) setError(errs.join(' '))
    if (next.length) setSelected((prev) => [...prev, ...next])
  }

  function handleAddText() {
    setError('')
    const content = pastedText.trim()
    if (!content) {
      setError('Enter text before adding.')
      return
    }
    const title =
      textTitle.trim() ||
      `Pasted text (${existingDocs.length + localPastedDocs.length + selected.length + 1})`
    setSelected((prev) => [
      ...prev,
      {
        id: `t-${Date.now()}`,
        key: `text::${title.toLowerCase()}::${content.length}`,
        sourceType: 'text',
        name: title,
        type: 'TEXT',
        size: `${content.length} chars`,
        sizeBytes: content.length,
        rawText: content,
      },
    ])
    setTextTitle('')
    setPastedText('')
  }

  function toggleLibrarySelection(docId) {
    setSelectedLibraryIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId],
    )
  }

  async function handleConfirm() {
    if (uploading) return
    setError('')

    const hasNewItems = selected.length > 0
    const hasLibraryPicks = Boolean(targetCourseId) && selectedLibraryIds.length > 0
    if (!hasNewItems && !hasLibraryPicks) {
      setError('Select at least one PDF, library item, or pasted text entry.')
      return
    }

    const pdfsToUpload = selected.filter((item) => item.sourceType === 'pdf')
    const textsToAdd = selected.filter((item) => item.sourceType === 'text')

    if (textsToAdd.length > 0 && !targetCourseId) {
      setError('Select a study session to save pasted text.')
      return
    }

    setUploading(true)
    try {
      let lastUploaded = null
      for (const item of pdfsToUpload) {
        const uploaded = await uploadPdf({ file: item.rawFile })
        if (uploaded) {
          lastUploaded = uploaded
          if (targetCourseId) {
            await attachDocumentToSession(targetCourseId, uploaded.id)
          }
        }
      }

      if (targetCourseId) {
        for (const docId of selectedLibraryIds) {
          await attachDocumentToSession(targetCourseId, docId)
        }

        for (const item of textsToAdd) {
          addDocument(targetCourseId, {
            name: item.name,
            type: item.type,
            sourceType: item.sourceType,
            size: item.size,
            sizeBytes: item.sizeBytes,
            date: getLocalIsoDate(),
            lastOpened: 'Not opened yet',
            status: 'uploaded',
            rawText: item.rawText,
          })
        }
      }

      if (lastUploaded) {
        onUploaded?.(lastUploaded)
      }
      onClose?.()
    } catch (err) {
      setError(err?.message || 'Failed to upload PDF. Please try again.')
    } finally {
      setUploading(false)
    }
  }

  const targetSessionLabel = courseName || targetSession?.title || ''

  return (
    <Modal title="Add study material" onClose={uploading ? undefined : onClose} size="lg">
      <div className="stack" style={{ gap: 16 }}>
        <p className="small muted">
          {targetSessionLabel ? (
            <>
              Upload a PDF to your library and attach it to <strong>{targetSessionLabel}</strong>,
              or paste study text.
            </>
          ) : (
            'Upload a PDF to your Documents library. It stays available across all study sessions.'
          )}
        </p>

        {!courseId && studySessions.length > 0 && (
          <label className="label">
            Attach to study session (optional)
            <select
              className="field"
              value={targetCourseId}
              disabled={uploading}
              onChange={(e) => setTargetCourseId(e.target.value)}
            >
              <option value="">Documents library only (all sessions)</option>
              {studySessions.map((session) => (
                <option key={session.id} value={session.id}>
                  {session.title}
                </option>
              ))}
            </select>
          </label>
        )}

        <div className="welcome-option-grid">
          <button
            type="button"
            className={`option-tile ${mode === 'pdf' ? 'active' : ''}`}
            disabled={uploading}
            onClick={() => {
              setMode('pdf')
              setError('')
            }}
          >
            <span className="option-tile-icon">
              <Upload size={20} />
            </span>
            <strong>Upload PDF</strong>
            <span className="tiny muted">Max 20 MB per file</span>
          </button>

          {targetCourseId && libraryDocs.length > 0 && (
            <button
              type="button"
              className={`option-tile ${mode === 'library' ? 'active' : ''}`}
              disabled={uploading}
              onClick={() => {
                setMode('library')
                setError('')
              }}
            >
              <span className="option-tile-icon">
                <Library size={20} />
              </span>
              <strong>From Library</strong>
              <span className="tiny muted">Reuse uploaded PDFs</span>
            </button>
          )}

          {targetCourseId && (
            <button
              type="button"
              className={`option-tile ${mode === 'text' ? 'active' : ''}`}
              disabled={uploading}
              onClick={() => {
                setMode('text')
                setError('')
              }}
            >
              <span className="option-tile-icon">
                <Type size={20} />
              </span>
              <strong>Paste Text</strong>
              <span className="tiny muted">Notes or excerpts</span>
            </button>
          )}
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
            onClick={() => !uploading && fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && !uploading) {
                e.preventDefault()
                fileInputRef.current?.click()
              }
            }}
          >
            <Upload size={22} style={{ color: 'var(--primary)', margin: '0 auto 8px' }} />
            <strong>Choose PDF file(s)</strong>
            <p className="tiny muted" style={{ marginTop: 4 }}>
              Stored securely in your private Documents library (max 20 MB per PDF)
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

        {mode === 'library' && targetCourseId && (
          <div className="stack" style={{ gap: 8, maxHeight: 220, overflowY: 'auto' }}>
            {availableLibraryDocs.length === 0 ? (
              <p className="small muted">
                All uploaded PDFs from your library are already attached to this study session.
              </p>
            ) : (
              availableLibraryDocs.map((doc) => {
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
                    onClick={() => toggleLibrarySelection(doc.id)}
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
              })
            )}
          </div>
        )}

        {mode === 'text' && targetCourseId && (
          <div className="stack" style={{ gap: 10 }}>
            <label className="label">
              Text title (optional)
              <input
                className="field"
                placeholder="e.g. OSI Model Summary"
                value={textTitle}
                onChange={(e) => setTextTitle(e.target.value)}
              />
            </label>
            <label className="label">
              Study text
              <textarea
                className="field"
                rows={4}
                placeholder="Paste text here..."
                value={pastedText}
                onChange={(e) => setPastedText(e.target.value)}
              />
              <span className="field-hint">{pastedText.length} characters</span>
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button type="button" className="button secondary small-button" onClick={handleAddText}>
                <Plus size={14} /> Add text
              </button>
            </div>
          </div>
        )}

        {error && (
          <div className="inline-alert inline-alert--error" role="alert">
            <AlertCircle size={15} />
            <span>{error}</span>
          </div>
        )}

        {selected.length > 0 && (
          <div className="stack" style={{ gap: 8 }}>
            <strong className="small">Ready to upload ({selected.length})</strong>
            {selected.map((item) => (
              <div key={item.id} className="staged-row between">
                <div className="row" style={{ minWidth: 0, gap: 8 }}>
                  <FileText size={15} style={{ color: 'var(--primary)' }} />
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
                  <span className="pill">{item.sourceType === 'pdf' ? 'PDF' : 'Text'}</span>
                  <button
                    type="button"
                    className="icon-button"
                    disabled={uploading}
                    aria-label={`Remove ${item.name}`}
                    onClick={() => setSelected((prev) => prev.filter((s) => s.id !== item.id))}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="between" style={{ paddingTop: 6 }}>
          <button type="button" className="button secondary" disabled={uploading} onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="button"
            disabled={uploading || (selected.length === 0 && selectedLibraryIds.length === 0)}
            onClick={handleConfirm}
          >
            {uploading ? 'Uploading...' : targetCourseId ? 'Save to Session' : 'Upload PDF'}{' '}
            <ArrowRight size={15} />
          </button>
        </div>
      </div>
    </Modal>
  )
}

export function DocumentLibrary({ lockedCourseId }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const urlQuery = lockedCourseId ? '' : searchParams.get('q') ?? ''
  const {
    documents,
    isLoading,
    error,
    refreshDocuments,
    renameUploadedDocument,
    deleteUploadedDocument,
    getSignedFileUrl,
  } = useDocuments()
  const { setActiveDocumentId } = useAppState()
  const {
    studySessions,
    refreshStudySessions,
    removeDocumentFromLocalSessions,
  } = useStudySessions()

  const [draftSearch, setDraftSearch] = useState(null)
  const search = draftSearch !== null ? draftSearch : urlQuery
  const [uploadOpen, setUploadOpen] = useState(false)
  const [renameTarget, setRenameTarget] = useState(null)
  const [renameVal, setRenameVal] = useState('')
  const [actionError, setActionError] = useState('')
  const [busyId, setBusyId] = useState(null)

  const filteredDocuments = useMemo(() => {
    let base = documents
    if (lockedCourseId) {
      const targetSession = studySessions.find((s) => s.id === lockedCourseId)
      const attachedIds = new Set((targetSession?.documents ?? []).map((d) => d.id))
      base = base.filter((doc) => attachedIds.has(doc.id))
    }

    const q = search.trim().toLowerCase()
    if (!q) return base
    return base.filter(
      (doc) =>
        doc.title.toLowerCase().includes(q) || doc.original_filename.toLowerCase().includes(q),
    )
  }, [documents, lockedCourseId, search, studySessions])

  // Map which Study Sessions reference each backend document so users see usage across sessions.
  const sessionNamesByDocId = useMemo(() => {
    const map = {}
    for (const session of studySessions) {
      for (const item of session.documents ?? []) {
        if (!map[item.id]) map[item.id] = []
        if (!map[item.id].includes(session.title)) {
          map[item.id].push(session.title)
        }
      }
    }
    return map
  }, [studySessions])

  async function handleDownload(docId) {
    setActionError('')
    setBusyId(docId)
    try {
      const res = await getSignedFileUrl(docId, { download: true })
      if (res?.url) {
        window.open(res.url, '_blank', 'noopener,noreferrer')
      }
    } catch (err) {
      setActionError(err?.message || 'Unable to generate download link.')
    } finally {
      setBusyId(null)
    }
  }

  async function handleDelete(doc) {
    setActionError('')
    setBusyId(doc.id)
    try {
      await deleteUploadedDocument(doc.id)
      removeDocumentFromLocalSessions(doc.id)
      refreshStudySessions()
    } catch (err) {
      setActionError(err?.message || 'Unable to delete document.')
    } finally {
      setBusyId(null)
    }
  }

  async function handleRenameSubmit(e) {
    e.preventDefault()
    if (!renameTarget || !renameVal.trim()) return
    setActionError('')
    setBusyId(renameTarget.id)
    try {
      await renameUploadedDocument(renameTarget.id, renameVal.trim())
      setRenameTarget(null)
    } catch (err) {
      setActionError(err?.message || 'Unable to rename document.')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="reveal stack" style={{ gap: 18 }}>
      {!lockedCourseId && (
        <PageHeader
          title="Documents"
          description="All uploaded PDFs stored across your study sessions."
          action={
            <button type="button" className="button" onClick={() => setUploadOpen(true)}>
              <Upload size={16} /> Upload PDF
            </button>
          }
        />
      )}

      <div className="card panel between" style={{ flexWrap: 'wrap', gap: 12 }}>
        <div className="top-search" style={{ flex: '1 1 240px', width: 'auto' }}>
          <Search size={16} />
          <input
            aria-label="Search uploaded documents"
            placeholder="Search by title or filename..."
            value={search}
            onChange={(e) => {
              const next = e.target.value
              setDraftSearch(next)
              if (!lockedCourseId && !next && urlQuery) {
                setSearchParams({}, { replace: true })
              }
            }}
          />
          {search && (
            <button
              type="button"
              className="search-clear"
              aria-label="Clear search"
              onClick={() => {
                setDraftSearch('')
                if (!lockedCourseId && urlQuery) {
                  setSearchParams({}, { replace: true })
                }
              }}
            >
              <X size={14} />
            </button>
          )}
        </div>
        <span className="small muted">{filteredDocuments.length} PDF(s)</span>
      </div>

      {(error || actionError) && (
        <ErrorState
          title="Document action failed"
          description={actionError || error}
          action={
            <button type="button" className="button small-button" onClick={refreshDocuments}>
              Retry
            </button>
          }
        />
      )}

      {isLoading && documents.length === 0 ? (
        <LoadingState label="Loading your uploaded documents..." rows={4} />
      ) : filteredDocuments.length === 0 ? (
        <EmptyState
          icon={<FileText size={22} />}
          title={documents.length === 0 ? 'No uploaded PDFs yet' : 'No matching documents'}
          description={
            documents.length === 0
              ? 'Upload your first PDF to store it securely and access it across every study session.'
              : 'Try a different search term or clear your filter.'
          }
          action={
            documents.length === 0 ? (
              <button type="button" className="button small-button" onClick={() => setUploadOpen(true)}>
                <Upload size={14} /> Upload PDF
              </button>
            ) : (
              <button
                type="button"
                className="button secondary small-button"
                onClick={() => {
                  setDraftSearch('')
                  if (!lockedCourseId && urlQuery) {
                    setSearchParams({}, { replace: true })
                  }
                }}
              >
                Clear search
              </button>
            )
          }
        />
      ) : (
        <div className="card panel">
          {filteredDocuments.map((doc) => {
            const linkedSessions = sessionNamesByDocId[doc.id] ?? []
            const isBusy = busyId === doc.id
            const uploadDate =
              typeof doc.created_at === 'string' ? doc.created_at.slice(0, 10) : ''

            return (
              <div key={doc.id} className="between list-row">
                <div className="row" style={{ minWidth: 0, gap: 10 }}>
                  <span className="stat-icon">
                    <FileText size={16} />
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <Link
                      to={`/documents/${encodeURIComponent(doc.id)}`}
                      className="small"
                      style={{ fontWeight: 700, display: 'inline-block' }}
                      onClick={() => setActiveDocumentId?.(doc.id)}
                    >
                      {doc.title}
                    </Link>
                    <div className="tiny muted truncate">
                      {doc.original_filename} · {formatDocumentSize(doc.file_size)}
                      {uploadDate ? ` · ${uploadDate}` : ''}
                      {linkedSessions.length > 0 ? ` · Used in: ${linkedSessions.join(', ')}` : ''}
                    </div>
                  </div>
                </div>
                <div className="row" style={{ gap: 8 }}>
                  <span className="pill">{doc.status || 'uploaded'}</span>
                  <Link
                    to={`/documents/${encodeURIComponent(doc.id)}`}
                    className="button secondary small-button"
                    onClick={() => setActiveDocumentId?.(doc.id)}
                  >
                    Open
                  </Link>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`Download ${doc.title}`}
                    title="Download PDF"
                    disabled={isBusy}
                    onClick={() => handleDownload(doc.id)}
                  >
                    <Download size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`Rename ${doc.title}`}
                    disabled={isBusy}
                    onClick={() => {
                      setRenameTarget(doc)
                      setRenameVal(doc.title)
                      setActionError('')
                    }}
                  >
                    <Pencil size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={`Delete ${doc.title}`}
                    disabled={isBusy}
                    onClick={() => handleDelete(doc)}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {uploadOpen && <AddSourcesModal courseId={lockedCourseId} onClose={() => setUploadOpen(false)} />}

      {renameTarget && (
        <Modal title="Rename document" onClose={() => setRenameTarget(null)}>
          <form className="stack" onSubmit={handleRenameSubmit}>
            <label className="label">
              Document title
              <input
                className="field"
                value={renameVal}
                maxLength={200}
                onChange={(e) => setRenameVal(e.target.value)}
                autoFocus
              />
            </label>
            <div className="between">
              <button type="button" className="button secondary" onClick={() => setRenameTarget(null)}>
                Cancel
              </button>
              <button type="submit" className="button" disabled={busyId === renameTarget.id}>
                {busyId === renameTarget.id ? 'Saving...' : 'Save'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}

/**
 * Reusable split-pane PDF Study Session workspace:
 * - Left pane: Original Document | AI Notes tabs + `+` and PDF pills + PdfViewer / NotesTab.
 * - Right pane: Persistent MissT Tutor panel scoped to the active PDF session.
 */
export function PdfStudySessionWorkspace({
  activeDoc = null,
  pillDocuments = [],
  linkMode = 'route', // 'route' | 'callback'
  onSelectDocId,
  backHref = '',
  backLabel = '',
  sessionLink = null,
}) {
  const { documents } = useDocuments()
  const { documentSessions, setDocumentSessionTab, focusedReading, setFocusedReading } =
    useAppState()
  const [uploadOpen, setUploadOpen] = useState(false)
  const [localTab, setLocalTab] = useState('original')
  const [pageJump, setPageJump] = useState({ page: null, nonce: 0 })
  const [pendingMissTPrompt, setPendingMissTPrompt] = useState(null)

  const askMissT = useCallback(
    (promptText) => {
      if (focusedReading) setFocusedReading(false)
      setPendingMissTPrompt(promptText)
    },
    [focusedReading, setFocusedReading],
  )
  const consumePendingPrompt = useCallback(() => setPendingMissTPrompt(null), [])

  const liveBackendDoc = activeDoc?.backendDocumentId
    ? documents.find((d) => d.id === activeDoc.backendDocumentId)
    : null
  const resolvedDoc = activeDoc
    ? {
        ...activeDoc,
        status: liveBackendDoc?.status ?? activeDoc.status ?? 'uploaded',
        isReprocessing: Boolean(
          liveBackendDoc?.isReprocessing ??
            (liveBackendDoc?.status === 'ready' && liveBackendDoc?.processing_attempt_id) ??
            activeDoc.isReprocessing,
        ),
        error_message: liveBackendDoc?.error_message ?? activeDoc.error_message ?? null,
        last_processing_error:
          liveBackendDoc?.last_processing_error ?? activeDoc.last_processing_error ?? null,
        page_count: liveBackendDoc?.page_count ?? activeDoc.page_count ?? null,
        chunk_count: liveBackendDoc?.chunk_count ?? activeDoc.chunk_count ?? null,
      }
    : null

  const sessionKey = resolvedDoc?.id || ''
  const activeTab = sessionKey ? documentSessions?.[sessionKey]?.activeTab || 'original' : localTab

  function handleTabChange(nextTab) {
    if (sessionKey) {
      setDocumentSessionTab(sessionKey, nextTab)
    } else {
      setLocalTab(nextTab)
    }
  }

  function handleViewSource(src) {
    const page = Number.isInteger(src?.pageStart)
      ? src.pageStart
      : Number.isInteger(src?.pageNumber)
        ? src.pageNumber
        : null
    handleTabChange('original')
    if (page) {
      setPageJump((prev) => ({ page, nonce: prev.nonce + 1 }))
    }
  }

  const headerStatusLabel = resolvedDoc
    ? resolvedDoc.isReprocessing
      ? 'reprocessing'
      : resolvedDoc.status || 'uploaded'
    : 'Ready'

  return (
    <div className="reveal">
      {backHref && (
        <Link to={backHref} className="row small muted" style={{ marginBottom: 10 }}>
          <ArrowLeft size={14} /> {backLabel || 'Back'}
        </Link>
      )}

      <div className="course-ws-header">
        <div className="row" style={{ gap: 12, flexWrap: 'wrap', minWidth: 0 }}>
          <h1 style={{ fontSize: 22 }} className="truncate">
            {resolvedDoc ? resolvedDoc.name : 'Study Session'}
          </h1>
          <span
            className={
              headerStatusLabel === 'ready'
                ? 'pill green'
                : headerStatusLabel === 'processing' || headerStatusLabel === 'reprocessing'
                  ? 'pill yellow'
                  : 'pill'
            }
          >
            {headerStatusLabel}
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
            <span>{focusedReading ? 'Show MissT Tutor' : 'Hide MissT Tutor'}</span>
          </button>
          {sessionLink && (
            <Link to={sessionLink} className="button secondary small-button">
              Study Session <ArrowRight size={14} />
            </Link>
          )}
        </div>
      </div>

      <Tabs
        items={[
          { id: 'original', label: 'Original Document' },
          { id: 'notes', label: 'AI Notes' },
        ]}
        activeId={activeTab}
        onSelect={handleTabChange}
        ariaLabel="PDF study session tabs"
      />

      <div className={`course-split ${focusedReading ? 'course-split--focused' : ''}`}>
        <div className="course-split-main stack" style={{ gap: 14, minWidth: 0 }}>
          <div className="source-pills" aria-label="Uploaded PDFs">
            <button
              type="button"
              className="source-pill source-pill--icon"
              title="Upload PDF"
              aria-label="Upload PDF"
              onClick={() => setUploadOpen(true)}
            >
              <Plus size={14} />
            </button>
            {pillDocuments.map((item) => {
              const itemId = item.id
              const itemName = item.title || item.name
              const isSelected = activeDoc && itemId === activeDoc.id
              if (linkMode === 'callback' && onSelectDocId) {
                return (
                  <button
                    key={itemId}
                    type="button"
                    className={`source-pill ${isSelected ? 'active' : ''}`}
                    onClick={() => onSelectDocId(itemId)}
                  >
                    <FileText size={13} />
                    <span className="truncate" style={{ maxWidth: 180 }}>
                      {itemName}
                    </span>
                  </button>
                )
              }
              return item.sourceType === 'text' ? (
                <span key={itemId} className={`source-pill ${isSelected ? 'active' : ''}`}>
                  <FileText size={13} />
                  <span className="truncate" style={{ maxWidth: 180 }}>
                    {itemName}
                  </span>
                </span>
              ) : (
                <Link
                  key={itemId}
                  to={`/documents/${encodeURIComponent(itemId)}`}
                  className={`source-pill ${isSelected ? 'active' : ''}`}
                >
                  <FileText size={13} />
                  <span className="truncate" style={{ maxWidth: 180 }}>
                    {itemName}
                  </span>
                </Link>
              )
            })}
          </div>

          {!resolvedDoc ? (
            <EmptyState
              icon={<FileText size={24} />}
              title="Upload a PDF to start studying"
              description="Click the + button above or Upload PDF below to open your document alongside AI Notes and MissT Tutor."
              action={
                <button type="button" className="button small-button" onClick={() => setUploadOpen(true)}>
                  <Upload size={14} /> Upload PDF
                </button>
              }
            />
          ) : activeTab === 'original' ? (
            <PdfViewer
              doc={resolvedDoc}
              targetPage={pageJump.page}
              pageJumpNonce={pageJump.nonce}
            />
          ) : (
            <NotesTab
              key={sessionKey}
              sessionKey={sessionKey}
              documentId={resolvedDoc?.backendDocumentId || null}
              documentStatus={resolvedDoc?.status || ''}
              isReprocessing={Boolean(resolvedDoc?.isReprocessing)}
              docName={resolvedDoc.name}
              onViewSource={handleViewSource}
              onAskMissT={askMissT}
            />
          )}
        </div>

        {!focusedReading ? (
          <MissTAIPanel
            key={sessionKey || 'empty'}
            sessionKey={sessionKey}
            documentId={resolvedDoc?.backendDocumentId || null}
            documentStatus={resolvedDoc?.status || ''}
            isReprocessing={Boolean(resolvedDoc?.isReprocessing)}
            courseName={resolvedDoc?.name || 'Study Session'}
            activeDocName={resolvedDoc?.name || ''}
            selectedCount={resolvedDoc ? 1 : 0}
            totalCount={pillDocuments.length}
            onViewSource={handleViewSource}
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

      {uploadOpen && (
        <AddSourcesModal
          onClose={() => setUploadOpen(false)}
          onUploaded={(created) => {
            if (created?.id) onSelectDocId?.(created.id)
          }}
        />
      )}
    </div>
  )
}

export function DocumentReader({ docId, courseId }) {
  const { documents, isLoading: docsLoading } = useDocuments()
  const { courses, courseContents, hydrated } = useAppState()

  const decodedId = (() => {
    try {
      return decodeURIComponent(docId)
    } catch {
      return docId
    }
  })()

  const backendDoc = documents.find((d) => d.id === decodedId)

  let localResolved = null
  for (const course of courses) {
    if (courseId && course.id !== courseId) continue
    const match = (courseContents[course.id]?.documents ?? []).find(
      (d) => d.id === decodedId || d.backendDocumentId === decodedId,
    )
    if (match) {
      localResolved = { course, doc: match }
      break
    }
  }

  if ((docsLoading || !hydrated) && !backendDoc && !localResolved) {
    return <LoadingState label="Loading document session..." rows={4} />
  }

  if (!backendDoc && !localResolved) {
    return (
      <NotFoundCard
        title="Study session not found"
        description="That PDF is not in your uploaded library."
        ctaHref="/documents"
        ctaLabel="Back to Documents"
      />
    )
  }

  const activeDoc = backendDoc ? toSessionDocumentEntry(backendDoc) : localResolved.doc
  // Scope the session pill bar strictly to this session's PDF so unrelated PDFs don't clutter it.
  const pillDocuments = [activeDoc]

  return (
    <PdfStudySessionWorkspace
      activeDoc={activeDoc}
      pillDocuments={pillDocuments}
      linkMode="route"
      backHref="/documents"
      backLabel="Documents"
      sessionLink={
        localResolved
          ? `/courses/${encodeURIComponent(localResolved.course.id)}/original?doc=${encodeURIComponent(localResolved.doc.id)}`
          : null
      }
    />
  )
}
