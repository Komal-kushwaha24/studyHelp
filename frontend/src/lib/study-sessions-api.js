/**
 * Study Sessions API client wrapping `/api/study-sessions`.
 * All calls rely on StudyHelp's `authFetch` helper so access tokens stay in
 * memory and expired tokens trigger single-flight refresh automatically.
 */

const STUDY_SESSIONS_API_BASE = '/api/study-sessions'

export const STUDY_SESSION_TITLE_MAX_LENGTH = 120
export const STUDY_SESSION_DESCRIPTION_MAX_LENGTH = 240

/**
 * Normalize an optional study-session description before sending to the backend.
 * Blank strings become `null` so optional metadata is never stored as empty text.
 *
 * @param {string | null | undefined} value
 * @returns {string | null}
 */
export function normalizeSessionDescription(value) {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

/**
 * Format an ISO timestamp for compact display on Study Session cards.
 *
 * @param {string | null | undefined} isoDate
 * @returns {string}
 */
export function formatStudySessionDate(isoDate) {
  if (!isoDate) return 'Recently updated'
  const date = new Date(isoDate)
  if (Number.isNaN(date.getTime())) return 'Recently updated'

  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  })
}

/**
 * Fetch all study sessions belonging to the currently authenticated user.
 *
 * @param {Function} authFetch
 * @returns {Promise<Array>}
 */
export async function listStudySessions(authFetch) {
  const data = await authFetch(STUDY_SESSIONS_API_BASE, { method: 'GET' })
  return Array.isArray(data?.studySessions) ? data.studySessions : []
}

/**
 * Fetch exact PostgreSQL Dashboard counts in one round-trip.
 *
 * @param {Function} authFetch
 * @returns {Promise<{ studySessionCount: number, documentCount: number, quizCount: number, flashcardDeckCount: number }>}
 */
export async function getDashboardStats(authFetch) {
  const data = await authFetch(`${STUDY_SESSIONS_API_BASE}/stats`, { method: 'GET' })
  return {
    studySessionCount: Number(data?.stats?.studySessionCount ?? 0),
    documentCount: Number(data?.stats?.documentCount ?? 0),
    quizCount: Number(data?.stats?.quizCount ?? 0),
    flashcardDeckCount: Number(data?.stats?.flashcardDeckCount ?? 0),
  }
}

/**
 * Create a new PostgreSQL-backed study session with optional description and PDF IDs.
 *
 * @param {Function} authFetch
 * @param {{ title: string, description?: string | null, documentIds?: string[] }} input
 * @returns {Promise<Object>}
 */
export async function createStudySessionRequest(authFetch, { title, description, documentIds }) {
  const payload = {
    title: typeof title === 'string' ? title.trim() : '',
    description: normalizeSessionDescription(description),
  }

  if (Array.isArray(documentIds) && documentIds.length > 0) {
    payload.documentIds = documentIds
  }

  const data = await authFetch(STUDY_SESSIONS_API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })

  return data?.studySession ?? null
}

/**
 * Fetch one owned study session by ID along with its ordered attached PDFs.
 *
 * @param {Function} authFetch
 * @param {string} sessionId
 * @returns {Promise<Object | null>}
 */
export async function getStudySessionRequest(authFetch, sessionId) {
  const data = await authFetch(`${STUDY_SESSIONS_API_BASE}/${encodeURIComponent(sessionId)}`, {
    method: 'GET',
  })
  return data?.studySession ?? null
}

/**
 * Update a study session's title and/or optional description.
 *
 * @param {Function} authFetch
 * @param {string} sessionId
 * @param {{ title?: string, description?: string | null }} updates
 * @returns {Promise<Object | null>}
 */
export async function updateStudySessionRequest(authFetch, sessionId, updates) {
  const payload = {}
  if (typeof updates?.title === 'string') {
    payload.title = updates.title.trim()
  }
  if (updates && Object.prototype.hasOwnProperty.call(updates, 'description')) {
    payload.description = normalizeSessionDescription(updates.description)
  }

  const data = await authFetch(`${STUDY_SESSIONS_API_BASE}/${encodeURIComponent(sessionId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })

  return data?.studySession ?? null
}

/**
 * Delete a study session while keeping its uploaded PDFs inside the Document Library.
 *
 * @param {Function} authFetch
 * @param {string} sessionId
 * @returns {Promise<Object>}
 */
export async function deleteStudySessionRequest(authFetch, sessionId) {
  return authFetch(`${STUDY_SESSIONS_API_BASE}/${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
  })
}

/**
 * Attach an existing uploaded PDF to a study session.
 *
 * @param {Function} authFetch
 * @param {string} sessionId
 * @param {string} documentId
 * @returns {Promise<Object | null>}
 */
export async function attachDocumentToStudySessionRequest(authFetch, sessionId, documentId) {
  const data = await authFetch(
    `${STUDY_SESSIONS_API_BASE}/${encodeURIComponent(sessionId)}/documents`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ documentId }),
    },
  )

  return data?.studySession ?? null
}

/**
 * Detach an uploaded PDF from a study session without deleting the PDF file itself.
 *
 * @param {Function} authFetch
 * @param {string} sessionId
 * @param {string} documentId
 * @returns {Promise<Object | null>}
 */
export async function detachDocumentFromStudySessionRequest(authFetch, sessionId, documentId) {
  const data = await authFetch(
    `${STUDY_SESSIONS_API_BASE}/${encodeURIComponent(sessionId)}/documents/${encodeURIComponent(documentId)}`,
    { method: 'DELETE' },
  )

  return data?.studySession ?? null
}
