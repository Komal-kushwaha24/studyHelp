import { useState } from 'react'
import { Info, Layers3, RotateCw, Sparkles } from 'lucide-react'
import { EmptyState } from '@/components/ui'
import { Modal, PageHeader } from './shared'

/**
 * Pure Frontend UI — AI Flashcards tab & standalone page.
 * Includes a structural card flip interaction toggle with zero fake AI flashcards.
 * TODO(backend): Connect GET/POST /api/courses/:courseId/flashcards and rating API.
 */
function FlashcardsUi({ lockedCourseId }) {
  const [showFlipDemo, setShowFlipDemo] = useState(false)
  const [flipped, setFlipped] = useState(false)
  const [createOpen, setCreateOpen] = useState(false)
  const [cardCount, setCardCount] = useState(10)
  const [notice, setNotice] = useState('')

  return (
    <div className="stack" style={{ gap: 16 }}>
      {!lockedCourseId ? (
        <PageHeader
          title="Flashcards"
          description="Active recall decks scoped to your study session materials."
          action={
            <button type="button" className="button" onClick={() => setCreateOpen(true)}>
              <Sparkles size={15} /> Create Deck UI
            </button>
          }
        />
      ) : (
        <div className="between" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h2 className="section-title">AI Flashcards</h2>
            <p className="tiny muted">Flashcard study interface ready for backend cards.</p>
          </div>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="button secondary small-button"
              onClick={() => {
                setShowFlipDemo((prev) => !prev)
                setFlipped(false)
              }}
            >
              <RotateCw size={13} /> {showFlipDemo ? 'Hide flip frame' : 'Preview flip UI'}
            </button>
            <button type="button" className="button small-button" onClick={() => setCreateOpen(true)}>
              <Sparkles size={14} /> Generate Deck
            </button>
          </div>
        </div>
      )}

      {notice && (
        <div className="inline-alert inline-alert--info" role="status">
          <Info size={14} />
          <span>{notice}</span>
        </div>
      )}

      {showFlipDemo ? (
        <div className="card panel stack" style={{ gap: 14 }}>
          <div className="between" style={{ flexWrap: 'wrap', gap: 8 }}>
            <strong className="small">Card Flip Interaction Frame (No AI Content)</strong>
            <span className="pill">Placeholder</span>
          </div>
          <button
            type="button"
            className={`flip-card ${flipped ? 'flipped' : ''}`}
            onClick={() => setFlipped((prev) => !prev)}
          >
            <span
              className="tiny muted"
              style={{ fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em' }}
            >
              {flipped ? 'Back (Answer slot)' : 'Front (Question slot)'} · Click to flip
            </span>
            <strong style={{ fontSize: 16, marginTop: 12, maxWidth: 460 }}>
              {flipped
                ? 'Backend-generated answer and source reference display here.'
                : 'Backend-generated question displays here.'}
            </strong>
          </button>
        </div>
      ) : (
        <EmptyState
          icon={<Layers3 size={24} />}
          title="No flashcards generated yet"
          description="AI flashcard decks will appear here once backend generation (POST /api/courses/:courseId/flashcards) is connected."
          action={
            <button
              type="button"
              className="button secondary small-button"
              onClick={() => {
                setShowFlipDemo(true)
                setFlipped(false)
              }}
            >
              <RotateCw size={14} /> Preview flip interaction
            </button>
          }
        />
      )}

      {createOpen && (
        <Modal title="Generate AI Flashcards" onClose={() => setCreateOpen(false)}>
          <form
            className="stack"
            style={{ gap: 14 }}
            onSubmit={(e) => {
              e.preventDefault()
              setCreateOpen(false)
              setNotice(
                'Frontend UI only — connect POST /api/courses/:courseId/flashcards to generate real cards.',
              )
            }}
          >
            <label className="label">
              Number of cards
              <select
                className="field"
                value={cardCount}
                onChange={(e) => setCardCount(Number(e.target.value))}
              >
                {[5, 10, 15, 20].map((n) => (
                  <option key={n} value={n}>{n} cards</option>
                ))}
              </select>
            </label>
            <button type="submit" className="button">
              <Sparkles size={15} /> Generate Flashcards
            </button>
          </form>
        </Modal>
      )}
    </div>
  )
}

export function CourseFlashcardsTab({ courseId }) {
  return <FlashcardsUi lockedCourseId={courseId} />
}

export function FlashcardsPage() {
  return <FlashcardsUi />
}

export function FlashcardStudyRoute() {
  return <FlashcardsUi />
}
