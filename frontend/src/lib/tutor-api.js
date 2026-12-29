const TUTOR_API_BASE = '/api/tutor/conversations'

/**
 * List persisted MissT Tutor conversations belonging to the signed-in user for
 * one document.
 */
export async function listTutorConversations(authFetch, documentId) {
  const qs = `?documentId=${encodeURIComponent(documentId)}`
  const data = await authFetch(`${TUTOR_API_BASE}${qs}`, { method: 'GET' })
  return Array.isArray(data?.conversations) ? data.conversations : []
}

/**
 * Create a new persisted MissT Tutor conversation scoped to a ready document.
 */
export async function createTutorConversation(authFetch, { documentId, title } = {}) {
  const payload = { documentId }
  if (typeof title === 'string' && title.trim() !== '') {
    payload.title = title.trim()
  }
  const data = await authFetch(TUTOR_API_BASE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return data?.conversation ?? null
}

/**
 * Load all persisted messages and metadata for one owned conversation.
 */
export async function getTutorMessages(authFetch, conversationId) {
  const data = await authFetch(
    `${TUTOR_API_BASE}/${encodeURIComponent(conversationId)}/messages`,
    { method: 'GET' },
  )
  return {
    conversation: data?.conversation ?? null,
    messages: Array.isArray(data?.messages) ? data.messages : [],
  }
}

/**
 * Send one question to MissT Tutor and receive the persisted user/assistant
 * message pair along with verified provenance citations.
 */
export async function sendTutorMessage(authFetch, conversationId, question) {
  return authFetch(
    `${TUTOR_API_BASE}/${encodeURIComponent(conversationId)}/messages`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question }),
    },
  )
}

/**
 * Delete one owned conversation and cascade-delete its messages.
 */
export function deleteTutorConversation(authFetch, conversationId) {
  return authFetch(`${TUTOR_API_BASE}/${encodeURIComponent(conversationId)}`, {
    method: 'DELETE',
  })
}
