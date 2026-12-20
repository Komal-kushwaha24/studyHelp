import { useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  FileText,
  Trash2,
  Type,
  Upload,
} from 'lucide-react'
import { MAX_UPLOAD_SIZE_BYTES } from '@/lib/defaults'
import { formatDocumentSize, toSessionDocumentEntry } from '@/lib/documents-api'
import { useAppState } from './app-state'
import { useAuth } from './auth-context'
import { useDocuments } from './documents-context'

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
 * Guided Create New Study Session flow (Course === Study Session).
 *
 * Strictly FRONTEND ONLY:
 * - Approved inputs ONLY: `Upload PDF` (metadata UI state only) & `Paste Text` (with char count).
 * - Zero YouTube, website import, audio recording, or browser extension options.
 * - Zero Supabase Storage, upload API, PDF extraction, or AI calls.
 * - Uses existing `createCourse` & `addDocument` state actions so the user can complete the
 *   full navigable journey into the 5-tab Study Workspace without fake processing.
 */
export function CreateStudySessionFlow() {
  const navigate = useNavigate()
  const { createCourse, addDocument } = useAppState()
  const { status } = useAuth()
  const { uploadPdf } = useDocuments()
  const isAuthenticated = status === 'authenticated'
  const fileInputRef = useRef(null)

  const [sessionTitle, setSessionTitle] = useState('')
  const [description, setDescription] = useState('')
  const [mode, setMode] = useState('pdf') // 'pdf' | 'text'
  const [selectedMaterials, setSelectedMaterials] = useState([])
  const [textTitle, setTextTitle] = useState('')
  const [pastedText, setPastedText] = useState('')
  const [error, setError] = useState('')
  const [dragging, setDragging] = useState(false)
  const [submitting, setSubmitting] = useState(false)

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
      nextItems.push({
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
    const label = textTitle.trim() || `Pasted text (${selectedMaterials.length + 1})`
    setSelectedMaterials((prev) => [
      ...prev,
      {
        id: `text-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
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

  async function handleContinueToWorkspace(e) {
    e.preventDefault()
    if (submitting) return
    setError('')

    const title = sessionTitle.trim()
    if (!title) {
      setError('Please enter a study-session title.')
      return
    }

    if (!isAuthenticated) {
      navigate('/signup', { state: { from: { pathname: '/sessions/new' } } })
      return
    }

    const pdfItems = selectedMaterials.filter((item) => item.sourceType === 'pdf')
    const textItems = selectedMaterials.filter((item) => item.sourceType === 'text')

    setSubmitting(true)
    try {
      const uploadedDocs = []
      for (const item of pdfItems) {
        const uploaded = await uploadPdf({ file: item.rawFile })
        if (uploaded) {
          uploadedDocs.push(uploaded)
        }
      }

      const createdSession = createCourse({
        name: title,
        description: description.trim() || 'Study session workspace.',
      })

      for (const doc of uploadedDocs) {
        addDocument(createdSession.id, toSessionDocumentEntry(doc))
      }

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
    } catch (err) {
      setError(err?.message || 'Failed to upload PDF. Please try again.')
    } finally {
      setSubmitting(false)
    }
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
          Name your session, choose a PDF (selection only) or paste study text, then enter your
          workspace.
        </p>
      </div>

      <form className="card welcome-hub-card stack" style={{ gap: 20 }} onSubmit={handleContinueToWorkspace}>
        {/* Step 1: Session Title */}
        <div className="stack" style={{ gap: 12 }}>
          <label className="label">
            Study-session title
            <input
              className="field"
              placeholder="e.g. Computer Networks"
              maxLength={120}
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
              maxLength={240}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>
        </div>

        {/* Step 2: Material Choice (ONLY Upload PDF + Paste Text) */}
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
          ) : (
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
          <div className="inline-alert inline-alert--error" role="alert">
            <AlertCircle size={15} />
            <span>{error}</span>
          </div>
        )}

        {/* Step 3: Review selected materials */}
        {selectedMaterials.length > 0 && (
          <div className="stack" style={{ gap: 8 }}>
            <strong className="small">Selected material ({selectedMaterials.length})</strong>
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
                      {item.sourceType === 'pdf' ? 'Ready to upload' : 'Added text'}
                    </span>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Remove ${item.name}`}
                      onClick={() =>
                        setSelectedMaterials((prev) => prev.filter((s) => s.id !== item.id))
                      }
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
              ? 'Uploading PDF(s)...'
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
