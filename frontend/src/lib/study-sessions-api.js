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
export async function createStudySessionRequest(
  authFetch,
  { title, description, documentIds, clientRequestId },
) {
  const payload = {
    title: typeof title === 'string' ? title.trim() : '',
    description: normalizeSessionDescription(description),
  }

  if (typeof clientRequestId === 'string' && clientRequestId.trim() !== '') {
    payload.clientRequestId = clientRequestId.trim()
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

export function getPendingSessionDraftKey(userId) {
  return userId ? `studyhelp-pending-session:${userId}` : ''
}

export function loadPendingSessionDraft(userId, storage = globalThis?.localStorage) {
  const key = getPendingSessionDraftKey(userId)
  if (!key || !storage) return null
  try {
    const raw = storage.getItem(key)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object') return null
    return parsed
  } catch {
    return null
  }
}

export function savePendingSessionDraft(userId, draft, storage = globalThis?.localStorage) {
  const key = getPendingSessionDraftKey(userId)
  if (!key || !storage || !draft) return
  try {
    storage.setItem(key, JSON.stringify({ ...draft, updatedAt: new Date().toISOString() }))
  } catch {
    // Ignore storage quota/access errors.
  }
}

export function clearPendingSessionDraft(userId, storage = globalThis?.localStorage) {
  const key = getPendingSessionDraftKey(userId)
  if (!key || !storage) return
  try {
    storage.removeItem(key)
  } catch {
    // Ignore storage access errors.
  }
}

/**
 * Reconcile a persisted Create New Study Session draft against live backend
 * `documents` and `studySessions` arrays. Never treats unreferenced global
 * documents as pending session uploads.
 *
 * Returns one of:
 * - { status: 'none' }
 * - { status: 'completed', session, expectedDocumentIds }
 * - { status: 'association_incomplete', session, missingDocumentIds, confirmedDocumentIds }
 * - { status: 'uploaded_pending_session', confirmedDocumentIds, confirmedDocuments, pendingFileNames }
 * - { status: 'uploading', confirmedDocumentIds, pendingFileNames }
 */
export function reconcilePendingSessionDraft({
  draft,
  documents = [],
  studySessions = [],
}) {
  if (!draft || typeof draft !== 'object') {
    return { status: 'none' }
  }

  const uploadedIds = Object.values(draft.uploadedByKey || {}).filter(Boolean)
  const libraryIds = Array.isArray(draft.selectedLibraryIds)
    ? draft.selectedLibraryIds.filter(Boolean)
    : []
  const expectedDocumentIds = Array.from(new Set([...uploadedIds, ...libraryIds]))
  const pendingFileNames = Array.isArray(draft.pendingFileNames)
    ? draft.pendingFileNames.filter(Boolean)
    : []

  const matchedSession = studySessions.find(
    (session) =>
      (draft.clientRequestId && session?.client_request_id === draft.clientRequestId) ||
      (draft.createdSessionId && session?.id === draft.createdSessionId),
  )

  if (matchedSession) {
    const linkedIds = new Set(
      (Array.isArray(matchedSession.documents) ? matchedSession.documents : [])
        .map((doc) => doc?.id)
        .filter(Boolean),
    )
    const missingDocumentIds = expectedDocumentIds.filter((id) => !linkedIds.has(id))

    if (missingDocumentIds.length === 0) {
      return {
        status: 'completed',
        session: matchedSession,
        expectedDocumentIds,
      }
    }

    return {
      status: 'association_incomplete',
      session: matchedSession,
      missingDocumentIds,
      confirmedDocumentIds: expectedDocumentIds.filter((id) =>
        documents.some((doc) => doc?.id === id),
      ),
    }
  }

  const confirmedDocuments = documents.filter((doc) =>
    expectedDocumentIds.includes(doc?.id),
  )
  const confirmedDocumentIds = confirmedDocuments.map((doc) => doc.id)

  if (confirmedDocumentIds.length > 0) {
    return {
      status: 'uploaded_pending_session',
      confirmedDocumentIds,
      confirmedDocuments,
      pendingFileNames,
    }
  }

  if (draft.stage === 'uploading' || pendingFileNames.length > 0) {
    return {
      status: 'uploading',
      confirmedDocumentIds: [],
      pendingFileNames,
    }
  }

  return { status: 'none' }
}

/**
 * Upload any not-yet-uploaded PDFs, remember each successful document ID, and
 * create the Study Session with deduplicated document IDs and an optional
 * idempotency `clientRequestId`.
 *
 * Calls `onDraftChange` after every stage transition so a browser refresh can
 * recover saved document IDs without re-uploading any PDF.
 */
export async function createSessionWithPendingUploads({
  pdfItems = [],
  existingUploadedByKey = {},
  selectedLibraryIds = [],
  title,
  description = null,
  clientRequestId = null,
  uploadPdf,
  createStudySession,
  onDraftChange = null,
}) {
  const uploadedByKey = { ...(existingUploadedByKey || {}) }
  const normalizedLibraryIds = Array.isArray(selectedLibraryIds)
    ? selectedLibraryIds.filter(Boolean)
    : []

  const emitDraft = (stage, remainingNames = [], extra = {}) => {
    if (typeof onDraftChange === 'function') {
      onDraftChange({
        stage,
        title,
        description: normalizeSessionDescription(description),
        clientRequestId,
        uploadedByKey: { ...uploadedByKey },
        selectedLibraryIds: normalizedLibraryIds,
        pendingFileNames: remainingNames,
        ...extra,
      })
    }
  }

  const pendingItems = pdfItems.filter((item) => item?.key && !uploadedByKey[item.key])
  for (let i = 0; i < pendingItems.length; i += 1) {
    const item = pendingItems[i]
    const remainingNames = pendingItems
      .slice(i)
      .map((entry) => entry?.name)
      .filter(Boolean)
    emitDraft('uploading', remainingNames)

    try {
      const uploaded = await uploadPdf({ file: item.rawFile })
      if (!uploaded?.id) {
        emitDraft('uploaded_pending_session', remainingNames)
        return {
          ok: false,
          stage: 'upload',
          uploadedByKey,
          error: `PDF "${item.name || 'document'}" uploaded, but no document ID was returned.`,
        }
      }
      uploadedByKey[item.key] = uploaded.id
      const nextRemaining = pendingItems
        .slice(i + 1)
        .map((entry) => entry?.name)
        .filter(Boolean)
      emitDraft('uploaded_pending_session', nextRemaining)
    } catch (err) {
      emitDraft('uploaded_pending_session', remainingNames)
      return {
        ok: false,
        stage: 'upload',
        uploadedByKey,
        error: err?.message || `Failed to upload "${item.name || 'PDF'}". Please try again.`,
      }
    }
  }

  const uploadedIds = Object.values(uploadedByKey).filter(Boolean)
  const documentIds = Array.from(new Set([...uploadedIds, ...normalizedLibraryIds]))
  emitDraft('creating_session', [])

  let createdSession = null
  try {
    createdSession = await createStudySession({
      title,
      description: normalizeSessionDescription(description),
      documentIds,
      clientRequestId,
    })
  } catch (err) {
    emitDraft('uploaded_pending_session', [])
    return {
      ok: false,
      stage: 'session',
      uploadedByKey,
      uploadedDocumentIds: uploadedIds,
      error: err?.message || 'Study session creation failed.',
    }
  }

  if (!createdSession?.id) {
    emitDraft('uploaded_pending_session', [])
    return {
      ok: false,
      stage: 'session',
      uploadedByKey,
      uploadedDocumentIds: uploadedIds,
      error: 'Study session could not be created.',
    }
  }

  if (documentIds.length > 0 && Array.isArray(createdSession.documents)) {
    const linkedIds = new Set(createdSession.documents.map((doc) => doc?.id).filter(Boolean))
    const missing = documentIds.filter((id) => !linkedIds.has(id))
    if (missing.length > 0) {
      emitDraft('association_incomplete', [], { createdSessionId: createdSession.id })
      return {
        ok: false,
        stage: 'session',
        uploadedByKey,
        uploadedDocumentIds: uploadedIds,
        createdSessionId: createdSession.id,
        error:
          'Study session was created, but not all selected PDFs were linked. Please check your session and retry.',
      }
    }
  }

  return {
    ok: true,
    session: createdSession,
    uploadedByKey,
    documentIds,
  }
}
