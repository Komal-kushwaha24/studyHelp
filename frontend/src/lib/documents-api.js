const DOCUMENTS_API_BASE = '/api/documents'

/**
 * Format a byte count into a human-readable file size string.
 *
 * @param {number} bytes
 * @returns {string}
 */
export function formatDocumentSize(bytes) {
  if (typeof bytes !== 'number' || Number.isNaN(bytes) || bytes <= 0) {
    return '0 KB'
  }
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`
  }
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/**
 * Normalize a backend document record into the shape used inside local Study Sessions.
 *
 * @param {{
 *   id: string,
 *   title: string,
 *   original_filename: string,
 *   file_size: number,
 *   mime_type: string,
 *   status: string,
 *   created_at?: string,
 * }} doc
 */
export function toSessionDocumentEntry(doc) {
  if (!doc || typeof doc !== 'object') return null
  return {
    id: doc.id,
    backendDocumentId: doc.id,
    name: doc.title,
    originalFilename: doc.original_filename,
    type: 'PDF',
    sourceType: 'pdf',
    size: formatDocumentSize(doc.file_size),
    sizeBytes: doc.file_size,
    date: typeof doc.created_at === 'string' ? doc.created_at.slice(0, 10) : '',
    lastOpened: 'Not opened yet',
    status: doc.status ?? 'uploaded',
    uploadPending: false,
    rawText: '',
  }
}

/**
 * List all uploaded documents belonging to the signed-in user across all sessions.
 */
export async function listDocuments(authFetch) {
  const data = await authFetch(DOCUMENTS_API_BASE, { method: 'GET' })
  return Array.isArray(data?.documents) ? data.documents : []
}

/**
 * Upload one PDF file using multipart/form-data. Do not set Content-Type manually
 * so the browser includes the multipart boundary automatically.
 */
export async function uploadDocument(authFetch, { file, title } = {}) {
  const formData = new FormData()
  formData.append('file', file)
  if (typeof title === 'string' && title.trim() !== '') {
    formData.append('title', title.trim())
  }

  const data = await authFetch(DOCUMENTS_API_BASE, {
    method: 'POST',
    body: formData,
  })
  return data?.document ?? null
}

/**
 * Fetch metadata for one owned document.
 */
export async function getDocument(authFetch, documentId) {
  const data = await authFetch(`${DOCUMENTS_API_BASE}/${encodeURIComponent(documentId)}`, {
    method: 'GET',
  })
  return data?.document ?? null
}

/**
 * Request a short-lived Supabase Storage signed URL for viewing or downloading
 * an owned PDF document.
 */
export async function getDocumentSignedUrl(
  authFetch,
  documentId,
  { download = false } = {},
) {
  const suffix = download ? '?download=1' : ''
  return authFetch(
    `${DOCUMENTS_API_BASE}/${encodeURIComponent(documentId)}/file${suffix}`,
    { method: 'GET' },
  )
}

/**
 * Rename an owned document's title in PostgreSQL.
 */
export async function renameDocument(authFetch, documentId, title) {
  const data = await authFetch(`${DOCUMENTS_API_BASE}/${encodeURIComponent(documentId)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title }),
  })
  return data?.document ?? null
}

/**
 * Delete an owned document from PostgreSQL and Supabase Storage.
 */
export function deleteDocument(authFetch, documentId) {
  return authFetch(`${DOCUMENTS_API_BASE}/${encodeURIComponent(documentId)}`, {
    method: 'DELETE',
  })
}
