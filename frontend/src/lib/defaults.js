export const defaultProfile = {
  name: '',
  email: '',
  plan: 'Frontend workspace',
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

export function getLocalIsoDate(timestampMs = Date.now()) {
  const d = new Date(timestampMs)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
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

export const emptyWorkspaceState = {
  courses: [],
  courseContents: {},
  quizzes: [],
  quizAttempts: [],
  flashcardDecks: [],
  flashcardSessions: [],
  generalConversations: [],
  activeGeneralConversationId: '',
  profile: defaultProfile,
  preferences: defaultPreferences,
  theme: 'light',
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
