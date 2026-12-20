export const defaultProfile = {
  name: '',
  email: '',
  plan: 'Frontend UI',
}

export const defaultPreferences = {
  studyGoal: 'Build a consistent habit',
  dailyTarget: '1 hour',
  notifications: {
    'Study reminders': false,
    'Weekly progress summary': false,
    'Product updates': false,
  },
}

// Mirrors PostgreSQL public.documents CHECK constraint values for teammate integration.
export const DOCUMENT_STATUSES = ['uploaded', 'processing', 'ready', 'failed']
export const SUPPORTED_UPLOAD_EXTENSIONS = ['pdf', 'docx', 'txt', 'md']
export const MAX_UPLOAD_SIZE_BYTES = 20 * 1024 * 1024

export function getLocalIsoDate(timestampMs = Date.now()) {
  const d = new Date(timestampMs)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function normalizeDocumentStatus(status) {
  const s = String(status ?? '').toLowerCase()
  if (s === 'ready') return 'ready'
  if (s === 'failed') return 'failed'
  if (s === 'processing') return 'processing'
  return 'uploaded'
}

export function formatDocumentStatusLabel(status) {
  const normalized = normalizeDocumentStatus(status)
  if (normalized === 'ready') return 'Ready'
  if (normalized === 'failed') return 'Failed'
  if (normalized === 'processing') return 'Processing'
  return 'Uploaded'
}

export function createEmptyCourseContent() {
  return {
    documents: [],
    lessons: [],
    completedLessonIndices: [],
    tutorConversations: [],
    activeConversationId: '',
  }
}

export function createEmptyDocumentSession() {
  return {
    activeTab: 'original',
    notesStatus: 'idle',
    messages: [],
    lastActivity: '',
  }
}

export const emptyWorkspaceState = {
  courses: [],
  courseContents: {},
  documentSessions: {},
  activeDocumentId: '',
  quizzes: [],
  quizAttempts: [],
  flashcardDecks: [],
  flashcardSessions: [],
  generalConversations: [],
  activeGeneralConversationId: '',
  profile: defaultProfile,
  preferences: defaultPreferences,
  theme: 'light',
  focusedReading: false,
  notesFontSize: 14,
}

export function isFlashcardDue(card) {
  return card.masteryStatus !== 'Mastered'
}

export function countDeckStats(deck) {
  const totalCards = deck.cards.length
  const masteredCount = deck.cards.filter((c) => c.masteryStatus === 'Mastered').length
  const needsReviewCount = deck.cards.filter((c) => c.masteryStatus === 'Needs Review').length
  const dueCount = deck.cards.filter((c) => isFlashcardDue(c)).length
  const progressPercent =
    totalCards > 0 ? Math.round((masteredCount / totalCards) * 100) : 0

  return {
    totalCards,
    masteredCount,
    needsReviewCount,
    dueCount,
    progressPercent,
  }
}
