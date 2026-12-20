/**
 * Backend integration boundary for StudyHelp's Course / Document / MissT AI
 * workspace features.
 *
 * This branch is FRONTEND-ONLY. Right now all workspace mutations run against
 * local browser state in `app-state.jsx`. When the backend teammate merges
 * `feature/pdf-upload` and adds the planned Course, Ingestion, RAG, and Study
 * AI routes, flip `WORKSPACE_BACKEND_ENABLED = true` and call these functions
 * using the existing `fetchWithAuth` helper from `./auth-api.js`.
 */

export const WORKSPACE_BACKEND_ENABLED = false

export const WORKSPACE_ENDPOINTS = {
  // Courses (1 Course = 1 Study Session; avoids colliding with auth `sessions`)
  courses: '/api/courses',
  course: (courseId) => `/api/courses/${encodeURIComponent(courseId)}`,

  // Documents (extends teammate's /api/documents on feature/pdf-upload)
  documents: '/api/documents',
  document: (docId) => `/api/documents/${encodeURIComponent(docId)}`,
  documentFile: (docId) => `/api/documents/${encodeURIComponent(docId)}/file`,
  documentRetry: (docId) => `/api/documents/${encodeURIComponent(docId)}/retry`,

  // Document-grounded MissT AI (RAG over pgvector chunks)
  conversations: '/api/tutor/conversations',
  conversationMessages: (conversationId) =>
    `/api/tutor/conversations/${encodeURIComponent(conversationId)}/messages`,

  // Chapter-aware AI study artifacts
  notes: (courseId) => `/api/courses/${encodeURIComponent(courseId)}/notes`,
  noteExplain: (noteId) => `/api/notes/${encodeURIComponent(noteId)}/explain`,
  summaries: (courseId) => `/api/courses/${encodeURIComponent(courseId)}/summaries`,
  quizzes: (courseId) => `/api/courses/${encodeURIComponent(courseId)}/quizzes`,
  quizAttempts: (quizId) => `/api/quizzes/${encodeURIComponent(quizId)}/attempts`,
  flashcards: (courseId) => `/api/courses/${encodeURIComponent(courseId)}/flashcards`,
  flashcardRate: (cardId) => `/api/flashcards/cards/${encodeURIComponent(cardId)}/rate`,
}
