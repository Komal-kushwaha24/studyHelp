import { ApiError } from './auth-api.js'

const QUIZZES_API_BASE = '/api/quizzes'
const DOCUMENTS_API_BASE = '/api/documents'

export const QUIZ_QUESTION_COUNTS = [10, 15, 20, 25, 30]
export const DEFAULT_QUIZ_QUESTION_COUNT = 10
export const QUIZ_QUESTION_TYPES = ['mcq', 'true_false']
export const DEFAULT_QUIZ_DIFFICULTY = 'medium'

export const QUIZ_DIFFICULTY_OPTIONS = [
  {
    value: 'easy',
    label: 'Easy',
    description: 'Recall definitions, core facts, and foundational terms from the PDF.',
  },
  {
    value: 'medium',
    label: 'Medium',
    description: 'Conceptual understanding, comparisons, and why mechanisms work.',
  },
  {
    value: 'hard',
    label: 'Hard',
    description: 'Multi-concept analysis, consequences, and document-grounded scenarios.',
  },
]

/**
 * Translate backend HTTP errors (401, 404, 409, 422, 429, 5xx) into clear,
 * user-safe UI messages while reusing backend messages when appropriate.
 *
 * @param {unknown} error
 * @param {string} [fallback]
 * @returns {string}
 */
export function formatQuizApiError(error, fallback = 'Something went wrong with your quiz request.') {
  const status = error instanceof ApiError ? error.status : error?.status
  const backendMessage = typeof error?.message === 'string' ? error.message.trim() : ''

  if (status === 401) {
    return 'Your session expired. Please sign in again to continue.'
  }
  if (status === 404) {
    return backendMessage || 'The requested document, quiz, or attempt was not found.'
  }
  if (status === 409) {
    return backendMessage || 'This PDF is still processing. Wait until its status is ready before generating a quiz.'
  }
  if (status === 422) {
    return backendMessage || 'This PDF does not have enough readable text chunks to generate a grounded quiz.'
  }
  if (status === 429) {
    return backendMessage || 'Too many requests right now. Please wait a minute and try again.'
  }
  if (status === 503 || status === 504 || status === 502) {
    return backendMessage || 'The AI quiz generator is temporarily unavailable. Please try again shortly.'
  }

  return backendMessage || fallback
}

/**
 * Format an ISO timestamp safely for quiz history and attempt summaries.
 *
 * @param {string | null | undefined} value
 * @returns {string}
 */
export function formatQuizDate(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(date)
  } catch {
    return date.toLocaleString()
  }
}

/**
 * Format difficulty enum into a display label.
 *
 * @param {string | null | undefined} difficulty
 * @returns {string}
 */
export function formatDifficultyLabel(difficulty) {
  if (difficulty === 'easy') return 'Easy'
  if (difficulty === 'hard') return 'Hard'
  return 'Medium'
}

/**
 * Generate a document-grounded quiz using selected question types (`mcq`,
 * `true_false`, or both). When one checkbox is selected, 100% of questions
 * use that type; when both are selected, the backend balances both types.
 *
 * @param {Function} authFetch
 * @param {{
 *   documentId: string,
 *   totalQuestions: number,
 *   questionTypes?: Array<'mcq' | 'true_false'>,
 *   difficulty?: 'easy' | 'medium' | 'hard',
 * }} input
 */
export async function generateQuiz(
  authFetch,
  {
    documentId,
    studySessionId,
    totalQuestions = DEFAULT_QUIZ_QUESTION_COUNT,
    questionTypes = QUIZ_QUESTION_TYPES,
    difficulty = DEFAULT_QUIZ_DIFFICULTY,
  },
) {
  const validTypes = Array.isArray(questionTypes)
    ? Array.from(new Set(questionTypes)).filter((t) => QUIZ_QUESTION_TYPES.includes(t))
    : []

  const payload = {
    documentId,
    totalQuestions: Number(totalQuestions),
    questionTypes: validTypes.length > 0 ? validTypes : QUIZ_QUESTION_TYPES,
    difficulty,
  }
  if (typeof studySessionId === 'string' && studySessionId.trim() !== '') {
    payload.studySessionId = studySessionId.trim()
  }

  return authFetch(`${QUIZZES_API_BASE}/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
}

/**
 * Fetch an owned quiz and its ordered questions (without correctAnswer or explanation).
 *
 * @param {Function} authFetch
 * @param {string} quizId
 */
export async function getQuiz(authFetch, quizId) {
  const data = await authFetch(`${QUIZZES_API_BASE}/${encodeURIComponent(quizId)}`, {
    method: 'GET',
  })
  return data?.quiz ?? null
}

/**
 * Submit selected answers for backend deterministic scoring. Each submission
 * creates an independent completed attempt row without overwriting prior attempts.
 *
 * @param {Function} authFetch
 * @param {string} quizId
 * @param {Record<string, string>} answers
 */
export async function submitQuiz(authFetch, quizId, answers = {}) {
  return authFetch(`${QUIZZES_API_BASE}/${encodeURIComponent(quizId)}/submit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ answers }),
  })
}

/**
 * Fetch completed attempt score, counts, percentage, and question review
 * (including correctAnswer and explanation) from the backend.
 *
 * @param {Function} authFetch
 * @param {string} quizId
 * @param {string} [attemptId]
 */
export async function getQuizResult(authFetch, quizId, attemptId) {
  const query = attemptId ? `?attemptId=${encodeURIComponent(attemptId)}` : ''
  return authFetch(`${QUIZZES_API_BASE}/${encodeURIComponent(quizId)}/result${query}`, {
    method: 'GET',
  })
}

/**
 * Fetch quiz generation and completed attempt history for an owned document.
 *
 * @param {Function} authFetch
 * @param {string} documentId
 */
export async function getDocumentQuizHistory(authFetch, documentId, studySessionId) {
  const qs =
    typeof studySessionId === 'string' && studySessionId.trim() !== ''
      ? `?studySessionId=${encodeURIComponent(studySessionId.trim())}`
      : ''
  return authFetch(`${DOCUMENTS_API_BASE}/${encodeURIComponent(documentId)}/quiz-history${qs}`, {
    method: 'GET',
  })
}
