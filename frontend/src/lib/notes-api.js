/**
 * Fetch detected chapters and persisted chapter-wise AI Notes for one owned PDF.
 */
export async function getDocumentNotes(authFetch, documentId) {
  return authFetch(`/api/documents/${encodeURIComponent(documentId)}/notes`, {
    method: 'GET',
  })
}

/**
 * Trigger independent AI Notes generation for one chapter of a ready PDF.
 * When user edits already exist, the backend returns HTTP 409 with
 * `code: 'USER_EDITS_EXIST'` unless `confirmOverwrite: true` is passed.
 */
export async function generateChapterNotes(
  authFetch,
  documentId,
  { chapterKey, confirmOverwrite = false },
) {
  const payload = { chapterKey }
  if (confirmOverwrite) {
    payload.confirmOverwrite = true
  }
  return authFetch(
    `/api/documents/${encodeURIComponent(documentId)}/notes/generate`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
  )
}

/**
 * Persist independent user-edited Markdown (`string`) or revert to AI-generated
 * notes (`null`) without deleting structured sections or source citations.
 */
export async function saveChapterNotesEdit(
  authFetch,
  documentId,
  chapterKey,
  editedMarkdown,
) {
  return authFetch(
    `/api/documents/${encodeURIComponent(documentId)}/notes/${encodeURIComponent(chapterKey)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ editedMarkdown }),
    },
  )
}
