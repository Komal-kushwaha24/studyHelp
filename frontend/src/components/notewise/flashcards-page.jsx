import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  AlertCircle,
  ArrowRight,
  FileText,
  Layers3,
  Play,
  Sparkles,
  Target,
  Trash2,
} from 'lucide-react'
import { Badge, EmptyState, ErrorState, LoadingState, Modal } from '@/components/ui'
import {
  DEFAULT_FLASHCARD_COUNT,
  FLASHCARD_COUNTS,
  deleteFlashcardDeck,
  formatFlashcardApiError,
  formatFlashcardDate,
  generateFlashcards,
  listFlashcardDecks,
} from '@/lib/flashcard-api'
import { useAuth } from './auth-context'
import { useDocuments } from './documents-context'
import { FlashcardStudy } from './flashcard-study'
import { PageHeader } from './shared'
import { useStudySessions } from './study-sessions-context'

/**
 * Clean two-column Flashcards Library & Deck Generator backed by `/api/flashcards`.
 */
function FlashcardsHub({ lockedCourseId }) {
  const { authFetch } = useAuth()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const {
    documents: libraryDocuments,
    isLoading: docsLoading,
    error: docsError,
    refreshDocuments,
  } = useDocuments()
  const { studySessions } = useStudySessions()

  const candidateDocuments = useMemo(() => {
    const safeLib = Array.isArray(libraryDocuments) ? libraryDocuments.filter(Boolean) : []
    if (!lockedCourseId) return safeLib
    const session = (studySessions ?? []).find((s) => s?.id === lockedCourseId)
    if (!session || !Array.isArray(session.documents)) return safeLib
    const sessionDocIds = new Set(session.documents.map((d) => d?.id).filter(Boolean))
    return safeLib.filter((d) => sessionDocIds.has(d.id))
  }, [libraryDocuments, lockedCourseId, studySessions])

  const readyDocuments = useMemo(
    () => candidateDocuments.filter((d) => d.status === 'ready'),
    [candidateDocuments],
  )

  const requestedDocParam = searchParams.get('documentId') || ''
  const [manualDocId, setManualDocId] = useState('')
  const [totalCards, setTotalCards] = useState(DEFAULT_FLASHCARD_COUNT)
  const [generating, setGenerating] = useState(false)
  const [generateError, setGenerateError] = useState('')
  const generateLockRef = useRef(false)

  const selectedReadyDocId = useMemo(() => {
    if (manualDocId && readyDocuments.some((d) => d.id === manualDocId)) {
      return manualDocId
    }
    if (requestedDocParam && readyDocuments.some((d) => d.id === requestedDocParam)) {
      return requestedDocParam
    }
    return readyDocuments[0]?.id ?? ''
  }, [manualDocId, requestedDocParam, readyDocuments])

  const [deckReloadNonce, setDeckReloadNonce] = useState(0)
  const [deckState, setDeckState] = useState({
    status: 'loading',
    decks: [],
    error: '',
  })

  const [deckToDelete, setDeckToDelete] = useState(null)
  const [deletingDeck, setDeletingDeck] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  useEffect(() => {
    let active = true

    listFlashcardDecks(authFetch, lockedCourseId || undefined)
      .then((decks) => {
        if (!active) return
        setDeckState({ status: 'ready', decks, error: '' })
      })
      .catch((err) => {
        if (!active) return
        setDeckState({
          status: 'error',
          decks: [],
          error: formatFlashcardApiError(err, 'Unable to load flashcard decks.'),
        })
      })

    return () => {
      active = false
    }
  }, [authFetch, deckReloadNonce, lockedCourseId])

  const retryDecks = useCallback(() => {
    setDeckState({ status: 'loading', decks: [], error: '' })
    setDeckReloadNonce((n) => n + 1)
  }, [])

  const visibleDecks = deckState.decks ?? []

  async function handleGenerateSubmit(e) {
    e.preventDefault()
    if (generateLockRef.current || !selectedReadyDocId) return

    generateLockRef.current = true
    setGenerating(true)
    setGenerateError('')

    try {
      const response = await generateFlashcards(authFetch, {
        documentId: selectedReadyDocId,
        studySessionId: lockedCourseId || undefined,
        totalCards,
      })
      const createdDeckId = response?.deckId || response?.deck?.id
      if (!createdDeckId) {
        throw new Error('Deck generation succeeded, but no deck ID was returned.')
      }
      const sessionQuery = lockedCourseId
        ? `?session=${encodeURIComponent(lockedCourseId)}`
        : ''
      navigate(`/flashcards/${encodeURIComponent(createdDeckId)}${sessionQuery}`)
    } catch (err) {
      setGenerateError(formatFlashcardApiError(err, 'Failed to generate flashcards.'))
    } finally {
      generateLockRef.current = false
      setGenerating(false)
    }
  }

  async function handleConfirmDeleteDeck() {
    if (!deckToDelete) return
    setDeletingDeck(true)
    setDeleteError('')
    try {
      await deleteFlashcardDeck(authFetch, deckToDelete.id)
      setDeckState((prev) => ({
        ...prev,
        decks: prev.decks.filter((d) => d.id !== deckToDelete.id),
      }))
      setDeckToDelete(null)
    } catch (err) {
      setDeleteError(formatFlashcardApiError(err, 'Unable to delete deck.'))
    } finally {
      setDeletingDeck(false)
    }
  }

  if (docsLoading && candidateDocuments.length === 0) {
    return <LoadingState label="Loading your uploaded PDFs..." rows={4} />
  }

  if (docsError && candidateDocuments.length === 0) {
    return (
      <ErrorState
        title="Unable to load documents"
        description={docsError}
        action={
          <button type="button" className="button small-button" onClick={refreshDocuments}>
            Retry
          </button>
        }
      />
    )
  }

  return (
    <div className="reveal stack gap-6">
      {!lockedCourseId ? (
        <PageHeader
          title="Flashcards"
          action={
            <Link to="/documents" className="button secondary small-button">
              <FileText size={14} /> Manage PDFs
            </Link>
          }
        />
      ) : (
        <div className="between flex-wrap gap-3">
          <h2 className="section-title">Session Flashcards</h2>
          <Link to="/flashcards" className="button secondary small-button">
            All Decks
          </Link>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Generate Deck */}
        <div className="lg:col-span-5">
          {readyDocuments.length === 0 ? (
            <EmptyState
              icon={<Target size={24} />}
              title={
                candidateDocuments.length === 0
                  ? 'No uploaded PDFs yet'
                  : 'No ready PDFs available'
              }
              action={
                <Link to="/documents" className="button small-button">
                  <FileText size={14} /> Go to Documents
                </Link>
              }
            />
          ) : (
            <div className="sh-card p-6 stack gap-5">
              <div className="row gap-3">
                <span
                  className="shrink-0 grid place-items-center"
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 10,
                    background: 'var(--lavender)',
                    color: 'var(--primary)',
                  }}
                >
                  <Sparkles size={16} />
                </span>
                <h2 className="section-title">Create Deck</h2>
              </div>

              <form className="stack gap-5" onSubmit={handleGenerateSubmit}>
                <label className="label">
                  Source PDF
                  <select
                    className="field"
                    aria-label="Select processed PDF"
                    disabled={generating}
                    value={selectedReadyDocId}
                    onChange={(e) => {
                      setManualDocId(e.target.value)
                      setGenerateError('')
                    }}
                  >
                    {readyDocuments.map((doc) => (
                      <option key={doc.id} value={doc.id}>
                        {doc.title || doc.original_filename}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="stack gap-2">
                  <span className="small font-bold">Number of Cards</span>
                  <div
                    className="grid grid-cols-4 gap-2"
                    role="radiogroup"
                    aria-label="Number of flashcards"
                  >
                    {FLASHCARD_COUNTS.map((n) => {
                      const active = totalCards === n
                      return (
                        <button
                          key={n}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          disabled={generating}
                          onClick={() => setTotalCards(n)}
                          style={{
                            padding: '10px 6px',
                            borderRadius: 10,
                            border: active
                              ? '1.5px solid var(--primary)'
                              : '1px solid var(--border)',
                            background: active ? 'var(--lavender)' : 'var(--bg-soft)',
                            color: active ? 'var(--primary)' : 'var(--foreground)',
                            fontWeight: 700,
                            fontSize: 13,
                            transition: 'all 0.18s ease',
                          }}
                        >
                          {n}
                        </button>
                      )
                    })}
                  </div>
                </div>

                {generateError && (
                  <div className="inline-alert inline-alert--error" role="alert">
                    <AlertCircle size={15} className="shrink-0" />
                    <span>{generateError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  className="button w-full"
                  disabled={generating || !selectedReadyDocId}
                >
                  <Sparkles size={15} />
                  <span>{generating ? 'Generating...' : `Generate ${totalCards} Cards`}</span>
                  {!generating && <ArrowRight size={15} />}
                </button>
              </form>
            </div>
          )}
        </div>

        {/* Right: Saved Decks Library */}
        <div className="lg:col-span-7">
          <div className="sh-card p-6 stack gap-4">
            <div className="between">
              <div className="row gap-3">
                <span
                  className="shrink-0 grid place-items-center"
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 10,
                    background: 'var(--bg-soft)',
                    border: '1px solid var(--border)',
                    color: 'var(--primary)',
                  }}
                >
                  <Layers3 size={16} />
                </span>
                <h2 className="section-title">Saved Decks</h2>
              </div>
              {deckState.status === 'ready' && (
                <Badge variant="secondary">{visibleDecks.length}</Badge>
              )}
            </div>

            {deckState.status === 'loading' ? (
              <LoadingState label="Loading decks..." rows={3} />
            ) : deckState.status === 'error' ? (
              <ErrorState
                title="Unable to load decks"
                description={deckState.error}
                action={
                  <button type="button" className="button secondary small-button" onClick={retryDecks}>
                    Retry
                  </button>
                }
              />
            ) : visibleDecks.length === 0 ? (
              <EmptyState
                icon={<Layers3 size={22} />}
                title="No flashcard decks yet"
              />
            ) : (
              <div className="stack gap-3">
                {visibleDecks.map((deck) => (
                  <div
                    key={deck.id}
                    className="between flex-wrap gap-3 p-4 rounded-xl transition-all"
                    style={{
                      border: '1px solid var(--border)',
                      background: 'var(--bg-soft)',
                    }}
                  >
                    <div className="min-w-0 flex-1 stack gap-1">
                      <div className="row gap-2 flex-wrap">
                        <strong className="small truncate">{deck.title}</strong>
                        <Badge variant="outline">
                          {deck.cardCount} card{deck.cardCount === 1 ? '' : 's'}
                        </Badge>
                        {deck.isStale && (
                          <Badge variant="warning">Source updated</Badge>
                        )}
                      </div>
                      <span className="tiny muted truncate">
                        {deck.documentTitle || 'PDF'} · {formatFlashcardDate(deck.createdAt)}
                      </span>
                    </div>

                    <div className="row gap-2 shrink-0">
                      <Link
                        to={`/flashcards/${encodeURIComponent(deck.id)}${lockedCourseId ? `?session=${encodeURIComponent(lockedCourseId)}` : ''}`}
                        className="button small-button"
                      >
                        <Play size={12} /> Study
                      </Link>
                      <button
                        type="button"
                        className="icon-button"
                        aria-label={`Delete ${deck.title}`}
                        onClick={() => {
                          setDeleteError('')
                          setDeckToDelete(deck)
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Delete Deck Confirmation Modal */}
      {deckToDelete && (
        <Modal
          title="Delete this deck?"
          description={`"${deckToDelete.title}" and all its flashcards will be permanently deleted.`}
          onClose={deletingDeck ? undefined : () => setDeckToDelete(null)}
          footer={
            <div className="between w-full gap-2">
              <button
                type="button"
                className="button secondary"
                disabled={deletingDeck}
                onClick={() => setDeckToDelete(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="sh-btn sh-btn--destructive"
                disabled={deletingDeck}
                onClick={handleConfirmDeleteDeck}
              >
                {deletingDeck ? 'Deleting...' : 'Delete Deck'}
              </button>
            </div>
          }
        >
          {deleteError && (
            <div className="inline-alert inline-alert--error" role="alert">
              <AlertCircle size={15} />
              <span>{deleteError}</span>
            </div>
          )}
        </Modal>
      )}
    </div>
  )
}

export function CourseFlashcardsTab({ courseId }) {
  return <FlashcardsHub lockedCourseId={courseId} />
}

export function FlashcardsPage() {
  return <FlashcardsHub />
}

export function FlashcardStudyRoute() {
  const { deckId = '' } = useParams()
  const decodedId = (() => {
    try {
      return decodeURIComponent(deckId)
    } catch {
      return deckId
    }
  })()
  return <FlashcardStudy key={decodedId} deckId={decodedId} />
}
