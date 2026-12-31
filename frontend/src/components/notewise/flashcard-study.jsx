import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  FileText,
  Layers3,
  Pencil,
  RotateCcw,
  Shuffle,
  Trash2,
} from 'lucide-react'
import {
  Badge,
  EmptyState,
  ErrorState,
  LoadingState,
  Modal,
  Progress,
} from '@/components/ui'
import {
  deleteFlashcard,
  deleteFlashcardDeck,
  formatFlashcardApiError,
  getFlashcardDeck,
  renameFlashcardDeck,
  shuffleCards,
  updateFlashcard,
} from '@/lib/flashcard-api'
import { useAuth } from './auth-context'

function formatPageRange(start, end) {
  if (!Number.isInteger(start)) return ''
  if (Number.isInteger(end) && end !== start) return `Pages ${start}–${end}`
  return `Page ${start}`
}

/**
 * Interactive single-card flashcard study screen backed by `/api/flashcards/:deckId`.
 * Supports flipping, Previous/Next navigation, client-side Shuffle, deck rename,
 * card editing, destructive delete confirmations, empty decks, and completion replay.
 */
export function FlashcardStudy({ deckId }) {
  const { authFetch } = useAuth()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const [reloadNonce, setReloadNonce] = useState(0)
  const [loadState, setLoadState] = useState({
    status: 'loading',
    deck: null,
    cards: [],
    error: '',
  })
  const resolvedSessionId =
    loadState.deck?.studySessionId || searchParams.get('session') || ''
  const backToLibraryHref = resolvedSessionId
    ? `/courses/${encodeURIComponent(resolvedSessionId)}/flashcards`
    : '/flashcards'
  const [currentIndex, setCurrentIndex] = useState(0)
  const [flipped, setFlipped] = useState(false)
  const [completed, setCompleted] = useState(false)

  // Deck rename modal state
  const [renameOpen, setRenameOpen] = useState(false)
  const [renameDraft, setRenameDraft] = useState('')
  const [renameError, setRenameError] = useState('')
  const [savingRename, setSavingRename] = useState(false)

  // Card edit modal state
  const [editCardOpen, setEditCardOpen] = useState(false)
  const [frontDraft, setFrontDraft] = useState('')
  const [backDraft, setBackDraft] = useState('')
  const [editCardError, setEditCardError] = useState('')
  const [savingCard, setSavingCard] = useState(false)

  // Destructive delete modals
  const [deleteCardOpen, setDeleteCardOpen] = useState(false)
  const [deletingCard, setDeletingCard] = useState(false)
  const [deleteCardError, setDeleteCardError] = useState('')

  const [deleteDeckOpen, setDeleteDeckOpen] = useState(false)
  const [deletingDeck, setDeletingDeck] = useState(false)
  const [deleteDeckError, setDeleteDeckError] = useState('')

  useEffect(() => {
    if (!deckId) return undefined
    let active = true

    getFlashcardDeck(authFetch, deckId)
      .then((data) => {
        if (!active) return
        if (!data?.deck) {
          setLoadState({ status: 'error', deck: null, cards: [], error: 'Flashcard deck not found.' })
          return
        }
        setLoadState({
          status: 'ready',
          deck: data.deck,
          cards: Array.isArray(data.flashcards) ? data.flashcards : [],
          error: '',
        })
      })
      .catch((err) => {
        if (!active) return
        setLoadState({
          status: 'error',
          deck: null,
          cards: [],
          error: formatFlashcardApiError(err, 'Unable to load this flashcard deck.'),
        })
      })

    return () => {
      active = false
    }
  }, [authFetch, deckId, reloadNonce])

  const retryLoad = useCallback(() => {
    setLoadState({ status: 'loading', deck: null, cards: [], error: '' })
    setReloadNonce((n) => n + 1)
  }, [])

  if (loadState.status === 'loading') {
    return <LoadingState label="Loading flashcard deck..." rows={4} />
  }

  if (loadState.status === 'error') {
    return (
      <ErrorState
        title="Unable to load deck"
        description={loadState.error}
        action={
          <>
            <button type="button" className="button small-button" onClick={retryLoad}>
              Retry
            </button>
            <Link to={backToLibraryHref} className="button secondary small-button">
              Back to Flashcards
            </Link>
          </>
        }
      />
    )
  }

  const { deck, cards } = loadState
  const safeIndex = cards.length > 0 ? Math.min(Math.max(0, currentIndex), cards.length - 1) : 0
  const currentCard = cards[safeIndex] ?? null
  const progressPercent =
    cards.length > 0 ? Math.round(((safeIndex + 1) / cards.length) * 100) : 0

  function goToIndex(nextIndex) {
    setFlipped(false)
    setCompleted(false)
    setCurrentIndex(nextIndex)
  }

  function handleShuffle() {
    if (cards.length < 2) return
    setLoadState((prev) => ({
      ...prev,
      cards: shuffleCards(prev.cards),
    }))
    setCurrentIndex(0)
    setFlipped(false)
    setCompleted(false)
  }

  function handleStudyAgain() {
    setCurrentIndex(0)
    setFlipped(false)
    setCompleted(false)
  }

  function openRenameModal() {
    setRenameDraft(deck?.title || '')
    setRenameError('')
    setRenameOpen(true)
  }

  async function handleRenameSubmit(e) {
    e.preventDefault()
    const trimmed = renameDraft.trim()
    if (!trimmed) {
      setRenameError('Deck title is required.')
      return
    }
    setSavingRename(true)
    setRenameError('')
    try {
      const res = await renameFlashcardDeck(authFetch, deck.id, trimmed)
      setLoadState((prev) => ({
        ...prev,
        deck: res?.deck ? { ...prev.deck, ...res.deck } : { ...prev.deck, title: trimmed },
      }))
      setRenameOpen(false)
    } catch (err) {
      setRenameError(formatFlashcardApiError(err, 'Unable to rename deck.'))
    } finally {
      setSavingRename(false)
    }
  }

  function openEditCardModal() {
    if (!currentCard) return
    setFrontDraft(currentCard.front)
    setBackDraft(currentCard.back)
    setEditCardError('')
    setEditCardOpen(true)
  }

  async function handleEditCardSubmit(e) {
    e.preventDefault()
    if (!currentCard) return
    const nextFront = frontDraft.trim()
    const nextBack = backDraft.trim()
    if (!nextFront || !nextBack) {
      setEditCardError('Both front and back text are required.')
      return
    }
    setSavingCard(true)
    setEditCardError('')
    try {
      const res = await updateFlashcard(authFetch, currentCard.id, {
        front: nextFront,
        back: nextBack,
      })
      const updated = res?.card
      setLoadState((prev) => ({
        ...prev,
        cards: prev.cards.map((c) =>
          c.id === currentCard.id
            ? { ...c, ...(updated ?? {}), front: nextFront, back: nextBack }
            : c,
        ),
      }))
      setEditCardOpen(false)
    } catch (err) {
      setEditCardError(formatFlashcardApiError(err, 'Unable to update flashcard.'))
    } finally {
      setSavingCard(false)
    }
  }

  async function handleConfirmDeleteCard() {
    if (!currentCard) return
    setDeletingCard(true)
    setDeleteCardError('')
    try {
      const res = await deleteFlashcard(authFetch, currentCard.id)
      setLoadState((prev) => {
        const remaining = prev.cards.filter((c) => c.id !== currentCard.id)
        return {
          ...prev,
          cards: remaining,
          deck: {
            ...prev.deck,
            cardCount: typeof res?.cardCount === 'number' ? res.cardCount : remaining.length,
          },
        }
      })
      setCurrentIndex((prev) => Math.max(0, Math.min(prev, cards.length - 2)))
      setFlipped(false)
      setCompleted(false)
      setDeleteCardOpen(false)
    } catch (err) {
      setDeleteCardError(formatFlashcardApiError(err, 'Unable to delete flashcard.'))
    } finally {
      setDeletingCard(false)
    }
  }

  async function handleConfirmDeleteDeck() {
    setDeletingDeck(true)
    setDeleteDeckError('')
    try {
      await deleteFlashcardDeck(authFetch, deck.id)
      setDeleteDeckOpen(false)
      navigate(backToLibraryHref, { replace: true })
    } catch (err) {
      setDeleteDeckError(formatFlashcardApiError(err, 'Unable to delete deck.'))
    } finally {
      setDeletingDeck(false)
    }
  }

  const pageLabel = currentCard
    ? formatPageRange(currentCard.sourcePageStart, currentCard.sourcePageEnd)
    : ''

  return (
    <div className="reveal max-w-3xl mx-auto stack gap-5">
      {/* Compact top navigation bar */}
      <div className="between flex-wrap gap-3">
        <div className="row gap-3 min-w-0">
          <Link to={backToLibraryHref} className="icon-button shrink-0" aria-label="Back to Flashcards">
            <ArrowLeft size={16} />
          </Link>
          <div className="min-w-0">
            <h1 className="section-title truncate">{deck.title}</h1>
            {deck.documentTitle && (
              <p className="tiny muted truncate">{deck.documentTitle}</p>
            )}
          </div>
        </div>

        <div className="row gap-2 shrink-0">
          <Badge variant="outline">
            {cards.length} card{cards.length === 1 ? '' : 's'}
          </Badge>
          <button
            type="button"
            className="icon-button"
            aria-label="Rename deck"
            onClick={openRenameModal}
          >
            <Pencil size={15} />
          </button>
          <button
            type="button"
            className="icon-button"
            aria-label="Delete deck"
            onClick={() => {
              setDeleteDeckError('')
              setDeleteDeckOpen(true)
            }}
          >
            <Trash2 size={15} />
          </button>
        </div>
      </div>

      {deck.isStale && (
        <div className="inline-alert inline-alert--warning" role="status">
          <AlertTriangle size={15} style={{ flexShrink: 0 }} />
          <span>
            The source PDF was reprocessed after this deck was generated. Your saved cards are kept;
            generate a new deck for the latest content.
          </span>
        </div>
      )}

      {/* Empty Deck State */}
      {cards.length === 0 ? (
        <EmptyState
          icon={<Layers3 size={24} />}
          title="No cards in this deck"
          action={
            <div className="row gap-2 flex-wrap justify-center">
              <Link to={backToLibraryHref} className="button small-button">
                Back to Library
              </Link>
              <button
                type="button"
                className="button secondary small-button"
                onClick={() => {
                  setDeleteDeckError('')
                  setDeleteDeckOpen(true)
                }}
              >
                Delete Deck
              </button>
            </div>
          }
        />
      ) : completed ? (
        /* Completion Screen */
        <div className="sh-card p-8 stack items-center text-center gap-4">
          <span
            className="grid place-items-center"
            style={{
              width: 52,
              height: 52,
              borderRadius: '50%',
              background: 'var(--green-bg)',
              color: 'var(--green)',
            }}
          >
            <CheckCircle2 size={26} />
          </span>
          <h2 className="section-title">Deck complete</h2>
          <p className="small muted">
            Reviewed {cards.length} card{cards.length === 1 ? '' : 's'}.
          </p>
          <div className="row gap-3 flex-wrap justify-center pt-1">
            <button type="button" className="button" onClick={handleStudyAgain}>
              <RotateCcw size={15} /> Study Again
            </button>
            <Link to={backToLibraryHref} className="button secondary">
              Back to Library
            </Link>
          </div>
        </div>
      ) : (
        /* Active Study Card */
        <div className="sh-card p-6 sm:p-7 stack gap-5">
          <div className="stack gap-2.5">
            <div className="between flex-wrap gap-2">
              <span
                className="tiny muted font-bold"
                style={{ textTransform: 'uppercase', letterSpacing: '0.06em' }}
              >
                Card {safeIndex + 1} of {cards.length}
              </span>
              {pageLabel && (
                <span className="tiny muted row gap-1">
                  <FileText size={12} /> {pageLabel}
                </span>
              )}
            </div>
            <Progress value={progressPercent} />
          </div>

          <button
            type="button"
            className={`flip-card ${flipped ? 'flipped' : ''}`}
            aria-label={flipped ? 'Show card front' : 'Reveal card back'}
            onClick={() => setFlipped((prev) => !prev)}
            style={{ minHeight: 260, padding: '36px 28px' }}
          >
            <span
              className="tiny font-bold"
              style={{
                textTransform: 'uppercase',
                letterSpacing: '0.08em',
                color: flipped ? 'var(--primary)' : 'var(--subtle)',
              }}
            >
              {flipped ? 'Back' : 'Front'}
            </span>
            <span
              style={{
                marginTop: 14,
                fontSize: flipped ? 17 : 20,
                fontWeight: flipped ? 500 : 650,
                lineHeight: 1.55,
                maxWidth: 560,
              }}
            >
              {flipped ? currentCard.back : currentCard.front}
            </span>
          </button>

          <hr className="divider" />

          <div className="between flex-wrap gap-3">
            <button
              type="button"
              className="button secondary"
              disabled={safeIndex === 0}
              onClick={() => goToIndex(Math.max(0, safeIndex - 1))}
            >
              <ArrowLeft size={15} /> Previous
            </button>

            <div className="row gap-2">
              <button
                type="button"
                className="icon-button"
                aria-label="Shuffle cards"
                title="Shuffle"
                disabled={cards.length < 2}
                onClick={handleShuffle}
              >
                <Shuffle size={15} />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label="Edit card"
                title="Edit card"
                onClick={openEditCardModal}
              >
                <Pencil size={15} />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label="Delete card"
                title="Delete card"
                onClick={() => {
                  setDeleteCardError('')
                  setDeleteCardOpen(true)
                }}
              >
                <Trash2 size={15} />
              </button>
            </div>

            {safeIndex < cards.length - 1 ? (
              <button
                type="button"
                className="button"
                onClick={() => goToIndex(Math.min(cards.length - 1, safeIndex + 1))}
              >
                Next <ArrowRight size={15} />
              </button>
            ) : (
              <button type="button" className="button" onClick={() => setCompleted(true)}>
                Finish <CheckCircle2 size={15} />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Rename Deck Modal */}
      {renameOpen && (
        <Modal
          title="Rename deck"
          onClose={savingRename ? undefined : () => setRenameOpen(false)}
        >
          <form className="stack gap-4" onSubmit={handleRenameSubmit}>
            <label className="label">
              Deck Title
              <input
                className="field"
                value={renameDraft}
                maxLength={120}
                disabled={savingRename}
                onChange={(e) => setRenameDraft(e.target.value)}
                required
              />
            </label>
            {renameError && (
              <div className="inline-alert inline-alert--error" role="alert">
                <AlertCircle size={15} />
                <span>{renameError}</span>
              </div>
            )}
            <div className="between">
              <button
                type="button"
                className="button secondary"
                disabled={savingRename}
                onClick={() => setRenameOpen(false)}
              >
                Cancel
              </button>
              <button type="submit" className="button" disabled={savingRename}>
                {savingRename ? 'Saving...' : 'Save'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Edit Card Modal */}
      {editCardOpen && (
        <Modal
          title="Edit flashcard"
          onClose={savingCard ? undefined : () => setEditCardOpen(false)}
        >
          <form className="stack gap-4" onSubmit={handleEditCardSubmit}>
            <label className="label">
              Front
              <textarea
                className="field"
                rows={3}
                maxLength={1000}
                disabled={savingCard}
                value={frontDraft}
                onChange={(e) => setFrontDraft(e.target.value)}
                required
              />
            </label>
            <label className="label">
              Back
              <textarea
                className="field"
                rows={4}
                maxLength={2000}
                disabled={savingCard}
                value={backDraft}
                onChange={(e) => setBackDraft(e.target.value)}
                required
              />
            </label>
            {editCardError && (
              <div className="inline-alert inline-alert--error" role="alert">
                <AlertCircle size={15} />
                <span>{editCardError}</span>
              </div>
            )}
            <div className="between">
              <button
                type="button"
                className="button secondary"
                disabled={savingCard}
                onClick={() => setEditCardOpen(false)}
              >
                Cancel
              </button>
              <button type="submit" className="button" disabled={savingCard}>
                {savingCard ? 'Saving...' : 'Save'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Delete Card Confirmation Modal */}
      {deleteCardOpen && (
        <Modal
          title="Delete this flashcard?"
          description="This action cannot be undone."
          onClose={deletingCard ? undefined : () => setDeleteCardOpen(false)}
          footer={
            <div className="between w-full gap-2">
              <button
                type="button"
                className="button secondary"
                disabled={deletingCard}
                onClick={() => setDeleteCardOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="sh-btn sh-btn--destructive"
                disabled={deletingCard}
                onClick={handleConfirmDeleteCard}
              >
                {deletingCard ? 'Deleting...' : 'Delete Card'}
              </button>
            </div>
          }
        >
          {deleteCardError && (
            <div className="inline-alert inline-alert--error" role="alert">
              <AlertCircle size={15} />
              <span>{deleteCardError}</span>
            </div>
          )}
        </Modal>
      )}

      {/* Delete Deck Confirmation Modal */}
      {deleteDeckOpen && (
        <Modal
          title="Delete this deck?"
          description="All flashcards inside this deck will be permanently deleted."
          onClose={deletingDeck ? undefined : () => setDeleteDeckOpen(false)}
          footer={
            <div className="between w-full gap-2">
              <button
                type="button"
                className="button secondary"
                disabled={deletingDeck}
                onClick={() => setDeleteDeckOpen(false)}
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
          {deleteDeckError && (
            <div className="inline-alert inline-alert--error" role="alert">
              <AlertCircle size={15} />
              <span>{deleteDeckError}</span>
            </div>
          )}
        </Modal>
      )}
    </div>
  )
}
