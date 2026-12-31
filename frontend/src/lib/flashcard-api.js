import { ApiError } from './auth-api.js'

const FLASHCARDS_API_BASE = '/api/flashcards'

export const FLASHCARD_COUNTS = [10, 15, 20, 30]
export const DEFAULT_FLASHCARD_COUNT = 10

/**
 * Translate backend HTTP errors into clean, user-safe UI messages while
 * preserving backend messages when helpful.
 *
 * @param {unknown} error
 * @param {string} [fallback]
 * @returns {string}
 */
export function formatFlashcardApiError(
  error,
  fallback = 'Something went wrong with your flashcard request.',
) {
  const status = error instanceof ApiError ? error.status : error?.status
  const backendMessage = typeof error?.message === 'string' ? error.message.trim() : ''

  if (status === 401) {
    return 'Your session expired. Please sign in again to continue.'
  }
  if (status === 404) {
    return backendMessage || 'The requested document, deck, or flashcard was not found.'
  }
  if (status === 409) {
    return backendMessage || 'This PDF is still processing. Wait until status is ready.'
  }
  if (status === 422) {
    return backendMessage || 'This PDF does not have enough readable text for flashcards.'
  }
  if (status === 429) {
    return backendMessage || 'Too many requests right now. Please wait a minute and try again.'
  }
  if (status === 502 || status === 503 || status === 504) {
    return backendMessage || 'The AI flashcard service is temporarily unavailable. Please try again.'
  }

  return backendMessage || fallback
}

/**
 * Format an ISO timestamp safely for deck library cards.
 *
 * @param {string | null | undefined} value
 * @returns {string}
 */
export function formatFlashcardDate(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(date)
  } catch {
    return date.toLocaleDateString()
  }
}

/**
 * Return a Fisher-Yates shuffled copy of cards without mutating input or DB order.
 *
 * @template T
 * @param {T[]} cards
 * @param {() => number} [randomFn]
 * @returns {T[]}
 */
export function shuffleCards(cards, randomFn = Math.random) {
  const copy = Array.isArray(cards) ? [...cards] : []
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(randomFn() * (i + 1))
    const tmp = copy[i]
    copy[i] = copy[j]
    copy[j] = tmp
  }
  return copy
}

/**
 * Generate and persist a new flashcard deck from a ready PDF.
 */
export async function generateFlashcards(
  authFetch,
  { documentId, studySessionId, totalCards = DEFAULT_FLASHCARD_COUNT },
) {
  const payload = {
    documentId,
    totalCards: Number(totalCards),
  }
  if (typeof studySessionId === 'string' && studySessionId.trim() !== '') {
    payload.studySessionId = studySessionId.trim()
  }
  return authFetch(`${FLASHCARDS_API_BASE}/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
}

/**
 * List all saved flashcard decks owned by the signed-in user (optionally
 * filtered strictly to one study session).
 */
export async function listFlashcardDecks(authFetch, studySessionId) {
  const qs =
    typeof studySessionId === 'string' && studySessionId.trim() !== ''
      ? `?studySessionId=${encodeURIComponent(studySessionId.trim())}`
      : ''
  const data = await authFetch(`${FLASHCARDS_API_BASE}${qs}`, { method: 'GET' })
  return Array.isArray(data?.decks) ? data.decks : []
}

/**
 * Fetch one owned deck and all its ordered flashcards.
 */
export async function getFlashcardDeck(authFetch, deckId) {
  return authFetch(`${FLASHCARDS_API_BASE}/${encodeURIComponent(deckId)}`, {
    method: 'GET',
  })
}

/**
 * Rename an owned flashcard deck.
 */
export async function renameFlashcardDeck(authFetch, deckId, title) {
  return authFetch(`${FLASHCARDS_API_BASE}/${encodeURIComponent(deckId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
  })
}

/**
 * Edit an individual flashcard's front and back text.
 */
export async function updateFlashcard(authFetch, cardId, { front, back }) {
  return authFetch(`${FLASHCARDS_API_BASE}/cards/${encodeURIComponent(cardId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ front, back }),
  })
}

/**
 * Delete one individual flashcard from its parent deck.
 */
export async function deleteFlashcard(authFetch, cardId) {
  return authFetch(`${FLASHCARDS_API_BASE}/cards/${encodeURIComponent(cardId)}`, {
    method: 'DELETE',
  })
}

/**
 * Delete an entire flashcard deck and cascade-delete all its cards.
 */
export async function deleteFlashcardDeck(authFetch, deckId) {
  return authFetch(`${FLASHCARDS_API_BASE}/${encodeURIComponent(deckId)}`, {
    method: 'DELETE',
  })
}
