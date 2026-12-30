import test from 'node:test'
import assert from 'node:assert/strict'

import { ApiError } from '../src/lib/auth-api.js'
import {
  DEFAULT_FLASHCARD_COUNT,
  FLASHCARD_COUNTS,
  deleteFlashcard,
  deleteFlashcardDeck,
  formatFlashcardApiError,
  generateFlashcards,
  getFlashcardDeck,
  listFlashcardDecks,
  renameFlashcardDeck,
  shuffleCards,
  updateFlashcard,
} from '../src/lib/flashcard-api.js'

test('flashcard-api constants enforce 10, 15, 20, 30 counts and shuffleCards returns a non-mutating copy', () => {
  assert.deepEqual(FLASHCARD_COUNTS, [10, 15, 20, 30])
  assert.equal(DEFAULT_FLASHCARD_COUNT, 10)
  assert.equal(FLASHCARD_COUNTS.includes(5), false)
  assert.equal(FLASHCARD_COUNTS.includes(25), false)

  const original = [{ id: 1 }, { id: 2 }, { id: 3 }, { id: 4 }]
  const shuffled = shuffleCards(original, () => 0)
  assert.deepEqual(original.map((c) => c.id), [1, 2, 3, 4])
  assert.equal(shuffled.length, 4)
  assert.deepEqual(
    shuffled.map((c) => c.id).sort((a, b) => a - b),
    [1, 2, 3, 4],
  )
})

test('formatFlashcardApiError maps 401, 404, 409, 422, 429, and 503 cleanly', () => {
  assert.match(formatFlashcardApiError(new ApiError('', { status: 401 })), /session expired/i)
  assert.match(formatFlashcardApiError(new ApiError('', { status: 404 })), /not found/i)
  assert.match(formatFlashcardApiError(new ApiError('', { status: 409 })), /still processing/i)
  assert.match(formatFlashcardApiError(new ApiError('', { status: 422 })), /enough readable text/i)
  assert.match(formatFlashcardApiError(new ApiError('', { status: 429 })), /too many requests/i)
  assert.match(formatFlashcardApiError(new ApiError('', { status: 503 })), /temporarily unavailable/i)
})

test('flashcard-api client hits all 7 Phase 4 endpoints accurately via authFetch', async () => {
  const calls = []
  const mockAuthFetch = async (url, options) => {
    calls.push({ url, options })
    if (options.method === 'GET' && url === '/api/flashcards') {
      return { success: true, decks: [{ id: 'deck-1', cardCount: 10 }] }
    }
    return { success: true }
  }

  await generateFlashcards(mockAuthFetch, { documentId: 'doc-1', totalCards: 20 })
  assert.equal(calls[0].url, '/api/flashcards/generate')
  assert.equal(calls[0].options.method, 'POST')
  assert.deepEqual(JSON.parse(calls[0].options.body), { documentId: 'doc-1', totalCards: 20 })

  const decks = await listFlashcardDecks(mockAuthFetch)
  assert.equal(calls[1].url, '/api/flashcards')
  assert.equal(calls[1].options.method, 'GET')
  assert.equal(decks.length, 1)

  await getFlashcardDeck(mockAuthFetch, 'deck/1')
  assert.equal(calls[2].url, '/api/flashcards/deck%2F1')
  assert.equal(calls[2].options.method, 'GET')

  await renameFlashcardDeck(mockAuthFetch, 'deck-1', 'New Title')
  assert.equal(calls[3].url, '/api/flashcards/deck-1')
  assert.equal(calls[3].options.method, 'PATCH')
  assert.deepEqual(JSON.parse(calls[3].options.body), { title: 'New Title' })

  await updateFlashcard(mockAuthFetch, 'card-1', { front: 'F', back: 'B' })
  assert.equal(calls[4].url, '/api/flashcards/cards/card-1')
  assert.equal(calls[4].options.method, 'PATCH')
  assert.deepEqual(JSON.parse(calls[4].options.body), { front: 'F', back: 'B' })

  await deleteFlashcard(mockAuthFetch, 'card-1')
  assert.equal(calls[5].url, '/api/flashcards/cards/card-1')
  assert.equal(calls[5].options.method, 'DELETE')

  await deleteFlashcardDeck(mockAuthFetch, 'deck-1')
  assert.equal(calls[6].url, '/api/flashcards/deck-1')
  assert.equal(calls[6].options.method, 'DELETE')
})
