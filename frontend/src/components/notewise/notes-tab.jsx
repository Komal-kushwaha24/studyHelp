import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  Bold,
  Code,
  Download,
  Heading2,
  Info,
  Italic,
  List,
  ListOrdered,
  Pencil,
  Redo2,
  RefreshCw,
  RotateCcw,
  Save,
  Sparkles,
  Square,
  Undo2,
  Volume2,
  X,
} from 'lucide-react'
import { EmptyState, ErrorState, LoadingState } from '@/components/ui'
import {
  generateChapterNotes,
  getDocumentNotes,
  saveChapterNotesEdit,
} from '@/lib/notes-api'
import { useAppState } from './app-state'
import { useAuth } from './auth-context'
import { MarkdownMessage } from './markdown-message'
import { Modal } from './shared'

// Per-user in-memory cache so switching tabs doesn't flash loading spinners.
const notesPayloadCache = new Map()
const MAX_UNDO_HISTORY = 60

function formatPagesShort(pageStart, pageEnd) {
  if (!pageStart) return ''
  return pageStart === pageEnd ? `p. ${pageStart}` : `p. ${pageStart}–${pageEnd}`
}

function formatFilenameSlug(raw) {
  return (
    String(raw || 'study-notes')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'study-notes'
  )
}

function getChapterBadge(note, isGeneratingHere) {
  if (isGeneratingHere || note?.status === 'generating') {
    return { label: 'Generating', className: 'pill yellow' }
  }
  if (!note) return { label: 'New', className: 'pill' }
  if (note.status === 'failed') return { label: 'Failed', className: 'pill red' }
  if (note.isStale) return { label: 'Stale', className: 'pill yellow' }
  if (note.truncated) return { label: 'Partial', className: 'pill yellow' }
  if (note.isUserEdited) return { label: 'Edited', className: 'pill lavender' }
  return { label: 'Ready', className: 'pill green' }
}

/**
 * Chapter-wise, persistent, page-cited AI Notes workspace with:
 * - Independent per-chapter generation & status lifecycle
 * - Provenance-verified clickable `Page: X` jump badges
 * - `Explain More` + text-selection floating pill (`Elaborate`, `Ask AI`)
 * - Lightweight Markdown editor with Undo/Redo & overwrite confirmation
 * - Real browser TTS (`Listen`) and `.md` export
 */
export function NotesTab({
  sessionKey = '',
  documentId = null,
  documentStatus = '',
  isReprocessing = false,
  docName = '',
  onViewSource,
  onAskMissT,
}) {
  const { authFetch, user } = useAuth()
  const { notesFontSize, setNotesFontSize } = useAppState()

  const userId = user?.id || 'anon'
  const hasBackendDoc = Boolean(documentId)
  const isDocReady = hasBackendDoc && documentStatus === 'ready'
  const cacheKey = hasBackendDoc ? `${userId}:${documentId}` : ''

  const [payloadState, setPayloadState] = useState(() => {
    if (!cacheKey || !notesPayloadCache.has(cacheKey)) {
      return {
        docId: null,
        chapters: [],
        notes: [],
        loading: false,
        error: '',
      }
    }
    const cached = notesPayloadCache.get(cacheKey)
    return {
      docId: documentId,
      chapters: cached.chapters ?? [],
      notes: cached.notes ?? [],
      loading: false,
      error: '',
    }
  })

  const [selectedChapterKey, setSelectedChapterKey] = useState('')
  const [generatingKeys, setGeneratingKeys] = useState(() => ({}))
  const [actionError, setActionError] = useState('')
  const [toast, setToast] = useState('')
  const [confirmOverwriteChapter, setConfirmOverwriteChapter] = useState(null)
  const [showGeneratedView, setShowGeneratedView] = useState(false)

  // Lightweight Markdown editor state with Undo/Redo stack (zero new deps).
  const [editingKey, setEditingKey] = useState(null)
  const [undoStack, setUndoStack] = useState([])
  const [redoStack, setRedoStack] = useState([])
  const [draftMarkdown, setDraftMarkdown] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)
  const textareaRef = useRef(null)

  // Selection floating pill (`Elaborate`, `Ask AI`, `Close`).
  const [selectedText, setSelectedText] = useState('')
  const [speaking, setSpeaking] = useState(false)
  const toastTimerRef = useRef(null)
  const canSpeak =
    typeof window !== 'undefined' && typeof window.speechSynthesis !== 'undefined'

  function showToast(message) {
    setToast(message)
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
    toastTimerRef.current = window.setTimeout(() => setToast(''), 3500)
  }

  function stopSpeech() {
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel()
    }
    setSpeaking(false)
  }

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current)
      if (typeof window !== 'undefined' && window.speechSynthesis) {
        window.speechSynthesis.cancel()
      }
    }
  }, [])

  // Fetch chapters & persisted notes for the active ready PDF.
  useEffect(() => {
    if (!hasBackendDoc || !documentId || !isDocReady) return undefined
    let active = true
    const hasCache = cacheKey && notesPayloadCache.has(cacheKey)

    Promise.resolve().then(() => {
      if (!active || hasCache) return
      setPayloadState((prev) => ({
        ...prev,
        docId: documentId,
        loading: true,
        error: '',
      }))
    })

    getDocumentNotes(authFetch, documentId)
      .then((data) => {
        if (!active) return
        const chapters = Array.isArray(data?.chapters) ? data.chapters : []
        const notes = Array.isArray(data?.notes) ? data.notes : []
        notesPayloadCache.set(cacheKey, { chapters, notes })
        setPayloadState({
          docId: documentId,
          chapters,
          notes,
          loading: false,
          error: '',
        })
      })
      .catch((err) => {
        if (!active) return
        setPayloadState((prev) => ({
          ...prev,
          docId: documentId,
          loading: false,
          error: err?.message || 'Unable to load AI Notes for this PDF.',
        }))
      })

    return () => {
      active = false
    }
  }, [authFetch, cacheKey, documentId, hasBackendDoc, isDocReady])

  const chapters = useMemo(
    () => (payloadState.docId === documentId ? payloadState.chapters : []),
    [documentId, payloadState.chapters, payloadState.docId],
  )
  const notesByChapterKey = useMemo(() => {
    const map = new Map()
    if (payloadState.docId === documentId) {
      for (const note of payloadState.notes) {
        if (note?.chapterKey) map.set(note.chapterKey, note)
      }
    }
    return map
  }, [documentId, payloadState.docId, payloadState.notes])

  const activeChapter = useMemo(() => {
    if (chapters.length === 0) return null
    return chapters.find((ch) => ch.chapterKey === selectedChapterKey) || chapters[0]
  }, [chapters, selectedChapterKey])

  const activeNote = activeChapter
    ? notesByChapterKey.get(activeChapter.chapterKey) || null
    : null
  const isGeneratingActive = Boolean(
    activeChapter && generatingKeys[activeChapter.chapterKey],
  )
  const isEditing = Boolean(activeChapter && editingKey === activeChapter.chapterKey)
  const isLoadingList =
    isDocReady && (payloadState.docId !== documentId || payloadState.loading)

  function upsertNoteInState(updatedNote) {
    if (!updatedNote?.chapterKey) return
    setPayloadState((prev) => {
      const nextNotes = prev.notes.some((n) => n.chapterKey === updatedNote.chapterKey)
        ? prev.notes.map((n) =>
            n.chapterKey === updatedNote.chapterKey ? updatedNote : n,
          )
        : [...prev.notes, updatedNote]
      if (cacheKey) {
        notesPayloadCache.set(cacheKey, {
          chapters: prev.chapters,
          notes: nextNotes,
        })
      }
      return { ...prev, notes: nextNotes }
    })
  }

  async function triggerGeneration(chapter, confirmOverwrite = false) {
    if (!chapter || !documentId || generatingKeys[chapter.chapterKey]) return
    const existing = notesByChapterKey.get(chapter.chapterKey)
    if (existing?.isUserEdited && !confirmOverwrite) {
      setConfirmOverwriteChapter(chapter)
      return
    }

    setConfirmOverwriteChapter(null)
    setActionError('')
    setSelectedText('')
    stopSpeech()
    setGeneratingKeys((prev) => ({ ...prev, [chapter.chapterKey]: true }))

    try {
      const data = await generateChapterNotes(authFetch, documentId, {
        chapterKey: chapter.chapterKey,
        confirmOverwrite,
      })
      if (data?.note) {
        upsertNoteInState(data.note)
        setShowGeneratedView(false)
        if (editingKey === chapter.chapterKey) {
          setEditingKey(null)
        }
        showToast(
          data.note.truncated
            ? 'Notes generated partially — some text hit output limits.'
            : 'Notes generated successfully.',
        )
      }
    } catch (err) {
      if (err?.status === 409 && err?.data?.code === 'USER_EDITS_EXIST') {
        if (err?.data?.note) upsertNoteInState(err.data.note)
        setConfirmOverwriteChapter(chapter)
      } else {
        setActionError(err?.message || 'Unable to generate chapter notes.')
      }
    } finally {
      setGeneratingKeys((prev) => {
        const next = { ...prev }
        delete next[chapter.chapterKey]
        return next
      })
    }
  }

  function enterEditMode() {
    if (!activeChapter || !activeNote || isGeneratingActive) return
    stopSpeech()
    setSelectedText('')
    setActionError('')
    setEditingKey(activeChapter.chapterKey)
    setDraftMarkdown(activeNote.effectiveMarkdown || activeNote.markdown || '')
    setUndoStack([])
    setRedoStack([])
  }

  function applyDraftChange(nextValue) {
    if (nextValue === draftMarkdown) return
    setUndoStack((prev) => [...prev.slice(-(MAX_UNDO_HISTORY - 1)), draftMarkdown])
    setRedoStack([])
    setDraftMarkdown(nextValue)
  }

  function handleUndo() {
    if (undoStack.length === 0) return
    const previous = undoStack[undoStack.length - 1]
    setUndoStack((prev) => prev.slice(0, -1))
    setRedoStack((prev) => [...prev, draftMarkdown])
    setDraftMarkdown(previous)
  }

  function handleRedo() {
    if (redoStack.length === 0) return
    const next = redoStack[redoStack.length - 1]
    setRedoStack((prev) => prev.slice(0, -1))
    setUndoStack((prev) => [...prev, draftMarkdown])
    setDraftMarkdown(next)
  }

  function applyMarkdownWrap(prefix, suffix = prefix, placeholder = 'text') {
    const el = textareaRef.current
    if (!el) return
    const start = el.selectionStart ?? draftMarkdown.length
    const end = el.selectionEnd ?? draftMarkdown.length
    const selected = draftMarkdown.slice(start, end) || placeholder
    const next = `${draftMarkdown.slice(0, start)}${prefix}${selected}${suffix}${draftMarkdown.slice(end)}`
    applyDraftChange(next)
    window.requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(start + prefix.length, start + prefix.length + selected.length)
    })
  }

  function applyLinePrefix(linePrefix) {
    const el = textareaRef.current
    if (!el) return
    const start = el.selectionStart ?? 0
    const end = el.selectionEnd ?? start
    const lineStart = draftMarkdown.lastIndexOf('\n', Math.max(0, start - 1)) + 1
    const blockEndIdx = draftMarkdown.indexOf('\n', end)
    const lineEnd = blockEndIdx === -1 ? draftMarkdown.length : blockEndIdx
    const block = draftMarkdown.slice(lineStart, lineEnd)
    const transformed = block
      .split('\n')
      .map((line, idx) =>
        linePrefix === '1. ' ? `${idx + 1}. ${line.replace(/^\d+\.\s+/, '')}` : `${linePrefix}${line}`,
      )
      .join('\n')
    const next = `${draftMarkdown.slice(0, lineStart)}${transformed}${draftMarkdown.slice(lineEnd)}`
    applyDraftChange(next)
    window.requestAnimationFrame(() => el.focus())
  }

  async function handleSaveEdit() {
    if (!activeChapter || !documentId || savingEdit) return
    if (!draftMarkdown.trim()) {
      setActionError('Edited notes cannot be empty.')
      return
    }
    setSavingEdit(true)
    setActionError('')
    try {
      const data = await saveChapterNotesEdit(
        authFetch,
        documentId,
        activeChapter.chapterKey,
        draftMarkdown.trim(),
      )
      if (data?.note) {
        upsertNoteInState(data.note)
        setEditingKey(null)
        setShowGeneratedView(false)
        showToast('Notes saved.')
      }
    } catch (err) {
      setActionError(err?.message || 'Unable to save edited notes.')
    } finally {
      setSavingEdit(false)
    }
  }

  async function handleRevertToGenerated() {
    if (!activeChapter || !documentId || savingEdit) return
    setSavingEdit(true)
    setActionError('')
    try {
      const data = await saveChapterNotesEdit(
        authFetch,
        documentId,
        activeChapter.chapterKey,
        null,
      )
      if (data?.note) {
        upsertNoteInState(data.note)
        setEditingKey(null)
        setShowGeneratedView(false)
        showToast('Reverted to generated AI notes.')
      }
    } catch (err) {
      setActionError(err?.message || 'Unable to revert edits.')
    } finally {
      setSavingEdit(false)
    }
  }

  function handleExportMarkdown() {
    if (!activeNote || !activeChapter) return
    const body = activeNote.effectiveMarkdown || activeNote.markdown || ''
    if (!body.trim()) return
    const header = `# ${docName || 'StudyHelp'} — ${activeChapter.title}\n\n`
    const blob = new Blob([`${header}${body}\n`], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${formatFilenameSlug(docName)}-${formatFilenameSlug(activeChapter.chapterKey)}.md`
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    URL.revokeObjectURL(url)
  }

  function handleToggleListen() {
    if (!canSpeak || !activeNote) return
    if (speaking) {
      stopSpeech()
      return
    }
    const plainText = (activeNote.effectiveMarkdown || activeNote.markdown || '')
      .replace(/[#*_`>-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
    if (!plainText) return

    const utterance = new SpeechSynthesisUtterance(plainText)
    utterance.onend = () => setSpeaking(false)
    utterance.onerror = () => setSpeaking(false)
    window.speechSynthesis.cancel()
    window.speechSynthesis.speak(utterance)
    setSpeaking(true)
  }

  function handleReaderSelection() {
    if (isEditing || typeof window === 'undefined') return
    const raw = window.getSelection()?.toString()?.trim() || ''
    if (raw.length >= 8 && raw.length <= 600) {
      setSelectedText(raw)
    }
  }

  function handleExplainSection(section) {
    if (!onAskMissT || !section) return
    const snippet = String(section.contentMarkdown || '')
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/[#*_`>]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 480)
    const pages =
      Array.isArray(section.pageNumbers) && section.pageNumbers.length > 0
        ? ` (pages ${section.pageNumbers.join(', ')})`
        : ''
    onAskMissT(
      `Briefly explain more about "${section.title}"${pages} from my notes: ${snippet}`,
    )
  }

  function handleRetryLoad() {
    if (!hasBackendDoc || !documentId) return
    setPayloadState((prev) => ({ ...prev, docId: documentId, loading: true, error: '' }))
    getDocumentNotes(authFetch, documentId)
      .then((data) => {
        const chapters = Array.isArray(data?.chapters) ? data.chapters : []
        const notes = Array.isArray(data?.notes) ? data.notes : []
        notesPayloadCache.set(cacheKey, { chapters, notes })
        setPayloadState({ docId: documentId, chapters, notes, loading: false, error: '' })
      })
      .catch((err) => {
        setPayloadState((prev) => ({
          ...prev,
          docId: documentId,
          loading: false,
          error: err?.message || 'Unable to load AI Notes.',
        }))
      })
  }

  // Non-uploaded pasted text items cannot generate grounded chapter notes yet.
  if (!hasBackendDoc) {
    return (
      <EmptyState
        icon={<Sparkles size={22} />}
        title="Upload a PDF to generate AI Notes"
        description={`Chapter-wise AI Notes are generated from indexed PDF chunks. Select or upload a PDF instead of "${docName || sessionKey || 'local text'}".`}
      />
    )
  }

  if (!isDocReady) {
    return (
      <EmptyState
        icon={<Sparkles size={22} />}
        title={
          documentStatus === 'processing'
            ? 'Indexing PDF before generating notes...'
            : 'Process this PDF first'
        }
        description={
          documentStatus === 'processing'
            ? 'Once indexing finishes, your PDF chapters will appear here for independent note generation.'
            : `Switch to Original Document and process "${docName || 'this PDF'}" until it is ready before generating AI Notes.`
        }
      />
    )
  }

  if (isLoadingList) {
    return <LoadingState label="Loading chapters and saved notes..." rows={5} />
  }

  if (payloadState.error) {
    return (
      <ErrorState
        title="Unable to load AI Notes"
        description={payloadState.error}
        action={
          <button type="button" className="button small-button" onClick={handleRetryLoad}>
            Retry
          </button>
        }
      />
    )
  }

  if (chapters.length === 0) {
    return (
      <EmptyState
        icon={<Sparkles size={22} />}
        title="No active chapters found"
        description="This PDF has no active indexed chunks yet. Reprocess it from the Original Document tab to generate chapter notes."
      />
    )
  }

  const activeBadge = getChapterBadge(activeNote, isGeneratingActive)
  const showingEditedMarkdown = Boolean(activeNote?.isUserEdited && !showGeneratedView)

  return (
    <div className="stack" style={{ gap: 12 }}>
      <div className="notes-toolbar card panel">
        <div className="row" style={{ gap: 8, flexWrap: 'wrap', minWidth: 0 }}>
          <Sparkles size={15} style={{ color: 'var(--primary)', flexShrink: 0 }} />
          <strong className="small truncate" style={{ maxWidth: 260 }}>
            {activeChapter?.title || 'AI Notes'}
          </strong>
          <span className={activeBadge.className}>{activeBadge.label}</span>
          {activeChapter && (
            <span className="tiny muted">
              {formatPagesShort(activeChapter.pageStart, activeChapter.pageEnd)}
            </span>
          )}
        </div>

        <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
          <label className="row tiny muted" style={{ gap: 5 }}>
            <span>A</span>
            <input
              type="range"
              min={12}
              max={20}
              aria-label="Notes font size"
              value={notesFontSize}
              onChange={(e) => setNotesFontSize(e.target.value)}
              style={{ width: 64, accentColor: 'var(--primary)' }}
            />
            <span style={{ fontSize: 15, fontWeight: 700 }}>A</span>
          </label>

          {canSpeak && activeNote?.effectiveMarkdown && !isEditing && (
            <button
              type="button"
              className="icon-button"
              aria-label={speaking ? 'Stop reading notes' : 'Listen to notes'}
              title={speaking ? 'Stop listening' : 'Listen'}
              onClick={handleToggleListen}
            >
              {speaking ? <Square size={14} /> : <Volume2 size={14} />}
            </button>
          )}

          {activeNote?.effectiveMarkdown && !isEditing && (
            <button
              type="button"
              className="button secondary small-button"
              onClick={enterEditMode}
              disabled={isGeneratingActive}
              title="Edit Markdown notes"
            >
              <Pencil size={13} /> Edit
            </button>
          )}

          {activeNote && !isEditing && (
            <button
              type="button"
              className="button secondary small-button"
              disabled={isGeneratingActive}
              onClick={() => triggerGeneration(activeChapter, false)}
            >
              <RefreshCw size={13} /> Regenerate
            </button>
          )}

          <button
            type="button"
            className="button secondary small-button"
            disabled={!activeNote?.effectiveMarkdown}
            onClick={handleExportMarkdown}
          >
            <Download size={13} /> Export .md
          </button>
        </div>
      </div>

      {isReprocessing && (
        <div className="inline-alert inline-alert--info" role="status">
          <Info size={14} />
          <span>
            This PDF is currently reprocessing. Existing notes stay intact until the new version finishes.
          </span>
        </div>
      )}

      {actionError && (
        <div className="inline-alert inline-alert--error" role="alert">
          <AlertCircle size={14} />
          <span>{actionError}</span>
        </div>
      )}

      <div className="notes-shell" style={{ fontSize: `${notesFontSize}px` }}>
        <aside className="card panel stack notes-chapter-rail" style={{ gap: 6, padding: 12 }}>
          <div
            className="tiny muted"
            style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', padding: '2px 4px' }}
          >
            Chapters ({chapters.length})
          </div>
          {chapters.map((chapter) => {
            const chNote = notesByChapterKey.get(chapter.chapterKey) || null
            const chGenerating = Boolean(generatingKeys[chapter.chapterKey])
            const badge = getChapterBadge(chNote, chGenerating)
            const isSelected = activeChapter?.chapterKey === chapter.chapterKey
            return (
              <button
                key={chapter.chapterKey}
                type="button"
                className={`notes-chapter-item ${isSelected ? 'active' : ''}`}
                onClick={() => {
                  stopSpeech()
                  setSelectedText('')
                  setActionError('')
                  setShowGeneratedView(false)
                  setEditingKey(null)
                  setSelectedChapterKey(chapter.chapterKey)
                }}
              >
                <div className="between" style={{ gap: 6 }}>
                  <strong className="tiny truncate" style={{ textAlign: 'left' }}>
                    {chapter.title}
                  </strong>
                  <span className={badge.className} style={{ fontSize: 10, padding: '1px 6px' }}>
                    {badge.label}
                  </span>
                </div>
                <span className="tiny muted" style={{ display: 'block', textAlign: 'left', fontSize: 11 }}>
                  {formatPagesShort(chapter.pageStart, chapter.pageEnd)}
                  {chapter.isFallbackSection ? ' · Auto section' : ''}
                </span>
              </button>
            )
          })}
        </aside>

        <div className="stack" style={{ gap: 12, minWidth: 0 }}>
          {activeNote?.isStale && (
            <div className="inline-alert inline-alert--warning" role="status">
              <AlertTriangle size={14} />
              <span>
                This PDF was reprocessed after these notes were generated. Your saved notes (and any edits) are preserved — click <strong>Regenerate</strong> to refresh from the latest pages.
              </span>
            </div>
          )}

          {activeNote?.truncated && (
            <div className="inline-alert inline-alert--warning" role="status">
              <AlertTriangle size={14} />
              <span>
                Part of this chapter hit the model output limit even after sub-batch retry. Review carefully or regenerate this chapter.
              </span>
            </div>
          )}

          {activeNote?.errorMessage && !isGeneratingActive && (
            <div className="inline-alert inline-alert--error" role="alert">
              <AlertCircle size={14} />
              <span>Last generation attempt failed: {activeNote.errorMessage}</span>
            </div>
          )}

          {isGeneratingActive ? (
            <div className="card panel stack" style={{ gap: 10 }}>
              <LoadingState
                label={`Generating grounded notes for ${activeChapter.title} (${formatPagesShort(activeChapter.pageStart, activeChapter.pageEnd)})...`}
                rows={6}
              />
              <span className="tiny muted" style={{ textAlign: 'center' }}>
                Batching chapter chunks within token budgets and verifying chunk citations against PostgreSQL.
              </span>
            </div>
          ) : !activeNote || (activeNote.sections.length === 0 && !activeNote.editedMarkdown) ? (
            <EmptyState
              icon={<Sparkles size={22} />}
              title={`Generate notes for ${activeChapter.title}`}
              description={`Creates structured, page-cited study notes strictly from ${formatPagesShort(activeChapter.pageStart, activeChapter.pageEnd)} (${activeChapter.chunkCount} indexed chunk${activeChapter.chunkCount === 1 ? '' : 's'}).`}
              action={
                <button
                  type="button"
                  className="button small-button"
                  onClick={() => triggerGeneration(activeChapter, false)}
                >
                  <Sparkles size={14} /> Generate AI Notes
                </button>
              }
            />
          ) : isEditing ? (
            <div className="card panel stack" style={{ gap: 10 }}>
              <div className="notes-edit-toolbar">
                <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Undo"
                    title="Undo (Ctrl+Z)"
                    disabled={undoStack.length === 0}
                    onClick={handleUndo}
                  >
                    <Undo2 size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Redo"
                    title="Redo (Ctrl+Y)"
                    disabled={redoStack.length === 0}
                    onClick={handleRedo}
                  >
                    <Redo2 size={14} />
                  </button>
                  <span className="notes-toolbar-sep" aria-hidden="true" />
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Bold"
                    title="Bold"
                    onClick={() => applyMarkdownWrap('**', '**', 'bold text')}
                  >
                    <Bold size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Italic"
                    title="Italic"
                    onClick={() => applyMarkdownWrap('*', '*', 'italic text')}
                  >
                    <Italic size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Inline code"
                    title="Inline code"
                    onClick={() => applyMarkdownWrap('`', '`', 'code')}
                  >
                    <Code size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Heading"
                    title="Heading"
                    onClick={() => applyLinePrefix('## ')}
                  >
                    <Heading2 size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Bullet list"
                    title="Bullet list"
                    onClick={() => applyLinePrefix('- ')}
                  >
                    <List size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Numbered list"
                    title="Numbered list"
                    onClick={() => applyLinePrefix('1. ')}
                  >
                    <ListOrdered size={14} />
                  </button>
                </div>

                <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
                  {activeNote.isUserEdited && (
                    <button
                      type="button"
                      className="button secondary small-button"
                      disabled={savingEdit}
                      onClick={handleRevertToGenerated}
                    >
                      <RotateCcw size={13} /> Revert to AI
                    </button>
                  )}
                  <button
                    type="button"
                    className="button secondary small-button"
                    disabled={savingEdit}
                    onClick={() => {
                      setEditingKey(null)
                      setActionError('')
                    }}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="button small-button"
                    disabled={savingEdit}
                    onClick={handleSaveEdit}
                  >
                    <Save size={13} /> {savingEdit ? 'Saving...' : 'Save'}
                  </button>
                </div>
              </div>

              <textarea
                ref={textareaRef}
                className="notes-md-editor"
                aria-label="Edit chapter notes in Markdown"
                value={draftMarkdown}
                onChange={(e) => applyDraftChange(e.target.value)}
                onKeyDown={(e) => {
                  const mod = e.metaKey || e.ctrlKey
                  if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
                    e.preventDefault()
                    handleUndo()
                  } else if (
                    mod &&
                    (e.key.toLowerCase() === 'y' ||
                      (e.key.toLowerCase() === 'z' && e.shiftKey))
                  ) {
                    e.preventDefault()
                    handleRedo()
                  }
                }}
              />
              <span className="tiny muted">
                Your edits are stored separately from AI-generated sections and page citations.
              </span>
            </div>
          ) : (
            <div className="stack" style={{ gap: 12 }} onMouseUp={handleReaderSelection}>
              {selectedText && (
                <div className="notes-selection-pill" role="toolbar" aria-label="Selected note actions">
                  <span className="tiny muted truncate" style={{ maxWidth: 180 }}>
                    “{selectedText}”
                  </span>
                  <button
                    type="button"
                    className="button secondary small-button"
                    onClick={() => {
                      onAskMissT?.(`Elaborate clearly from my PDF on: "${selectedText}"`)
                      setSelectedText('')
                    }}
                  >
                    <Sparkles size={12} /> Elaborate
                  </button>
                  <button
                    type="button"
                    className="button secondary small-button"
                    onClick={() => {
                      onAskMissT?.(`Explain this excerpt from my notes: "${selectedText}"`)
                      setSelectedText('')
                    }}
                  >
                    Ask AI
                  </button>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Close selection toolbar"
                    onClick={() => setSelectedText('')}
                  >
                    <X size={13} />
                  </button>
                </div>
              )}

              {activeNote.isUserEdited && (
                <div className="inline-alert inline-alert--info between" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <span className="row" style={{ gap: 6 }}>
                    <Info size={14} />
                    <span>
                      {showingEditedMarkdown
                        ? 'Showing your edited Markdown. Generated sections and page citations remain saved.'
                        : 'Viewing AI-generated section cards. Your edited Markdown is preserved.'}
                    </span>
                  </span>
                  <button
                    type="button"
                    className="button secondary small-button"
                    onClick={() => setShowGeneratedView((prev) => !prev)}
                  >
                    {showingEditedMarkdown ? 'View AI sections' : 'View my edits'}
                  </button>
                </div>
              )}

              {showingEditedMarkdown ? (
                <article className="note-section-card stack" style={{ gap: 10 }}>
                  <MarkdownMessage text={activeNote.editedMarkdown} />
                </article>
              ) : (
                activeNote.sections.map((section) => (
                  <article key={section.id} className="note-section-card stack" style={{ gap: 10 }}>
                    <h3 className="note-section-title">{section.title}</h3>
                    <MarkdownMessage text={section.contentMarkdown} />
                    <div className="note-section-footer">
                      <button
                        type="button"
                        className="button secondary small-button"
                        onClick={() => handleExplainSection(section)}
                      >
                        <Sparkles size={13} /> Explain More
                      </button>

                      <div className="row" style={{ gap: 5, flexWrap: 'wrap' }}>
                        {Array.isArray(section.pageNumbers) && section.pageNumbers.length > 0 ? (
                          <>
                            <span className="tiny muted">Page:</span>
                            {section.pageNumbers.map((pageNum) => (
                              <button
                                key={pageNum}
                                type="button"
                                className="note-page-pill"
                                title={`Open PDF at page ${pageNum}`}
                                onClick={() =>
                                  onViewSource?.({
                                    documentId,
                                    pageStart: pageNum,
                                    pageNumber: pageNum,
                                  })
                                }
                              >
                                {pageNum}
                              </button>
                            ))}
                          </>
                        ) : (
                          <span className="pill" title="Model did not reference a verified chunk ID">
                            Unverified source
                          </span>
                        )}
                      </div>
                    </div>
                  </article>
                ))
              )}
            </div>
          )}
        </div>
      </div>

      {toast && (
        <div className="notes-toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}

      {confirmOverwriteChapter && (
        <Modal
          title="Overwrite edited notes?"
          onClose={() => setConfirmOverwriteChapter(null)}
        >
          <div className="stack" style={{ gap: 14 }}>
            <p className="small muted">
              <strong>{confirmOverwriteChapter.title}</strong> contains your saved edits.
              Regenerating will replace those edits with newly generated AI notes from the active PDF chunks.
            </p>
            <div className="between">
              <button
                type="button"
                className="button secondary"
                onClick={() => setConfirmOverwriteChapter(null)}
              >
                Keep my edits
              </button>
              <button
                type="button"
                className="button button-danger"
                onClick={() => triggerGeneration(confirmOverwriteChapter, true)}
              >
                Overwrite &amp; Regenerate
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}
