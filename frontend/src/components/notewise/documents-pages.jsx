import { useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  FileText,
  Pencil,
  Plus,
  Search,
  Trash2,
  Type,
  Upload,
  X,
} from 'lucide-react'
import { EmptyState } from '@/components/ui'
import { getLocalIsoDate } from '@/lib/defaults'
import { useAppState } from './app-state'
import { PdfViewer } from './pdf-viewer'
import { Modal, NotFoundCard, PageHeader } from './shared'
import { validatePdfSelectionUi } from './welcome-session-hub'

function formatFileSize(bytes) {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`
  }
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/**
 * Add Study Material Modal — STRICTLY Upload PDF (UI metadata only) + Paste Text.
 * Zero Supabase Storage calls, zero upload endpoints, zero Blob preview URLs.
 * TODO(backend): Connect teammate's POST /api/documents upload endpoint here.
 */
export function AddSourcesModal({ courseId, courseName, onClose }) {
  const { courses, courseContents, addDocument } = useAppState()
  const [targetCourseId, setTargetCourseId] = useState(() => courseId ?? courses[0]?.id ?? '')
  const [mode, setMode] = useState('pdf')
  const [selected, setSelected] = useState([])
  const [textTitle, setTextTitle] = useState('')
  const [pastedText, setPastedText] = useState('')
  const [error, setError] = useState('')
  const [dragging, setDragging] = useState(false)
  const fileInputRef = useRef(null)

  const existingDocs = targetCourseId ? courseContents[targetCourseId]?.documents ?? [] : []

  function handleSelectPdfFiles(fileList) {
    setError('')
    const incoming = Array.from(fileList ?? [])
    if (!incoming.length) return

    const existingKeys = new Set([
      ...existingDocs.map((d) => `${d.name.toLowerCase()}::${d.sizeBytes ?? 0}`),
      ...selected.map((s) => s.key),
    ])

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
        size: formatFileSize(file.size),
        sizeBytes: file.size,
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
    const title = textTitle.trim() || `Pasted text (${existingDocs.length + selected.length + 1})`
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

  function handleConfirm() {
    if (!targetCourseId || selected.length === 0) {
      setError('Select at least one PDF or pasted text entry.')
      return
    }
    for (const item of selected) {
      addDocument(targetCourseId, {
        name: item.name,
        type: item.type,
        sourceType: item.sourceType,
        size: item.size,
        sizeBytes: item.sizeBytes,
        date: getLocalIsoDate(),
        lastOpened: 'Not opened yet',
        status: 'uploaded',
        uploadPending: item.sourceType === 'pdf',
        rawText: item.sourceType === 'text' ? item.rawText : '',
      })
    }
    onClose?.()
  }

  return (
    <Modal title="Add study material" onClose={onClose} size="lg">
      <div className="stack" style={{ gap: 16 }}>
        <p className="small muted">
          Add PDF metadata (UI selection only — no server upload) or paste text into{' '}
          <strong>
            {courseName || courses.find((c) => c.id === targetCourseId)?.name || 'this session'}
          </strong>
          .
        </p>

        {!courseId && courses.length > 0 && (
          <label className="label">
            Study session
            <select
              className="field"
              value={targetCourseId}
              onChange={(e) => setTargetCourseId(e.target.value)}
            >
              {courses.map((course) => (
                <option key={course.id} value={course.id}>
                  {course.name}
                </option>
              ))}
            </select>
          </label>
        )}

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
              <Upload size={20} />
            </span>
            <strong>Upload PDF</strong>
            <span className="tiny muted">File selection UI only</span>
          </button>
          <button
            type="button"
            className={`option-tile ${mode === 'text' ? 'active' : ''}`}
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
        </div>

        {mode === 'pdf' ? (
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
              UI selection only (max 20 MB) — backend upload pipeline connects later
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
        ) : (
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
            <strong className="small">Selected ({selected.length})</strong>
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
                  <span className="pill">
                    {item.sourceType === 'pdf' ? 'Pending upload' : 'Text'}
                  </span>
                  <button
                    type="button"
                    className="icon-button"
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
          <button type="button" className="button secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="button"
            disabled={!targetCourseId || selected.length === 0}
            onClick={handleConfirm}
          >
            Save to Session <ArrowRight size={15} />
          </button>
        </div>
      </div>
    </Modal>
  )
}

export function DocumentLibrary({ lockedCourseId }) {
  const { courses, courseContents, renameDocument, removeDocument } = useAppState()
  const [search, setSearch] = useState('')
  const [uploadOpen, setUploadOpen] = useState(false)
  const [renameTarget, setRenameTarget] = useState(null)
  const [renameVal, setRenameVal] = useState('')

  const entries = useMemo(() => {
    const out = []
    for (const course of courses) {
      if (lockedCourseId && course.id !== lockedCourseId) continue
      for (const doc of courseContents[course.id]?.documents ?? []) {
        out.push({ doc, course })
      }
    }
    const q = search.trim().toLowerCase()
    if (!q) return out
    return out.filter(
      ({ doc, course }) =>
        doc.name.toLowerCase().includes(q) || course.name.toLowerCase().includes(q),
    )
  }, [courses, courseContents, lockedCourseId, search])

  return (
    <div className="reveal stack" style={{ gap: 18 }}>
      {!lockedCourseId && (
        <PageHeader
          title="Documents"
          description="Selected PDF metadata and pasted notes saved in your study sessions. Backend upload connects later."
          action={
            <button
              type="button"
              className="button"
              disabled={courses.length === 0}
              onClick={() => setUploadOpen(true)}
            >
              <Upload size={16} /> Add material
            </button>
          }
        />
      )}

      {courses.length === 0 ? (
        <EmptyState
          icon={<FileText size={24} />}
          title="Create a study session first"
          description="Study materials belong to a study session (course). Create one to attach PDF metadata or pasted text."
          action={
            <Link to="/sessions/new" className="button small-button">
              Create New Study Session <ArrowRight size={14} />
            </Link>
          }
        />
      ) : (
        <>
          <div className="card panel between" style={{ flexWrap: 'wrap', gap: 12 }}>
            <div className="top-search" style={{ flex: '1 1 240px', width: 'auto' }}>
              <Search size={16} />
              <input
                aria-label="Search materials"
                placeholder="Search by file name or session..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {search && (
                <button
                  type="button"
                  className="search-clear"
                  aria-label="Clear search"
                  onClick={() => setSearch('')}
                >
                  <X size={14} />
                </button>
              )}
            </div>
            <span className="small muted">{entries.length} item(s)</span>
          </div>

          {entries.length === 0 ? (
            <EmptyState
              icon={<FileText size={22} />}
              title="No materials yet"
              description="Add PDF metadata (UI only) or paste text into any study session."
              action={
                <button type="button" className="button small-button" onClick={() => setUploadOpen(true)}>
                  <Upload size={14} /> Add material
                </button>
              }
            />
          ) : (
            <div className="card panel">
              {entries.map(({ doc, course }) => (
                <div key={doc.id} className="between list-row">
                  <div className="row" style={{ minWidth: 0, gap: 10 }}>
                    <span className="stat-icon">
                      <FileText size={16} />
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <Link
                        to={`/courses/${encodeURIComponent(course.id)}/original?doc=${encodeURIComponent(doc.id)}`}
                        className="small"
                        style={{ fontWeight: 700, display: 'inline-block' }}
                      >
                        {doc.name}
                      </Link>
                      <div className="tiny muted">
                        {course.name} · {doc.type} · {doc.size}
                      </div>
                    </div>
                  </div>
                  <div className="row" style={{ gap: 8 }}>
                    <span className="pill">
                      {doc.sourceType === 'pdf' ? 'Pending upload' : 'Pasted text'}
                    </span>
                    <Link
                      to={`/courses/${encodeURIComponent(course.id)}/original?doc=${encodeURIComponent(doc.id)}`}
                      className="button secondary small-button"
                    >
                      Open
                    </Link>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Rename ${doc.name}`}
                      onClick={() => {
                        setRenameTarget({ doc, course })
                        setRenameVal(doc.name)
                      }}
                    >
                      <Pencil size={14} />
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Delete ${doc.name}`}
                      onClick={() => removeDocument(course.id, doc.id)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {uploadOpen && <AddSourcesModal courseId={lockedCourseId} onClose={() => setUploadOpen(false)} />}

      {renameTarget && (
        <Modal title="Rename item" onClose={() => setRenameTarget(null)}>
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault()
              if (!renameVal.trim()) return
              renameDocument(renameTarget.course.id, renameTarget.doc.id, renameVal)
              setRenameTarget(null)
            }}
          >
            <label className="label">
              Name
              <input
                className="field"
                value={renameVal}
                onChange={(e) => setRenameVal(e.target.value)}
                autoFocus
              />
            </label>
            <div className="between">
              <button type="button" className="button secondary" onClick={() => setRenameTarget(null)}>
                Cancel
              </button>
              <button type="submit" className="button">
                Save
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}

export function DocumentReader({ docId, courseId }) {
  const { courses, courseContents, hydrated } = useAppState()
  const decodedId = (() => {
    try {
      return decodeURIComponent(docId)
    } catch {
      return docId
    }
  })()

  let resolved = null
  for (const course of courses) {
    if (courseId && course.id !== courseId) continue
    const doc = courseContents[course.id]?.documents.find((d) => d.id === decodedId)
    if (doc) {
      resolved = { course, doc }
      break
    }
  }

  if (!hydrated && !resolved) {
    return <div className="card panel"><span className="small muted">Loading...</span></div>
  }

  if (!resolved) {
    return (
      <NotFoundCard
        title="Material not found"
        description="That item is not in your study sessions."
        ctaHref="/documents"
        ctaLabel="Back to Documents"
      />
    )
  }

  const { course, doc } = resolved
  return (
    <div className="reveal stack" style={{ gap: 16 }}>
      <Link to="/documents" className="row small muted">
        <ArrowLeft size={14} /> Back to Documents
      </Link>
      <PageHeader
        title={doc.name}
        description={`${course.name} · ${doc.type} · ${doc.size}`}
        action={
          <Link
            to={`/courses/${encodeURIComponent(course.id)}/original?doc=${encodeURIComponent(doc.id)}`}
            className="button small-button"
          >
            Open in Workspace <ArrowRight size={14} />
          </Link>
        }
      />
      <PdfViewer doc={doc} />
    </div>
  )
}
