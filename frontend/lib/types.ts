export type CourseIcon = 'network' | 'database' | 'layers'

export interface Course {
  id: string
  name: string
  description: string
  documents: number
  last: string
  category: string
  icon: CourseIcon
}

export type CourseDocumentStatus = 'Local only' | 'Ready' | 'Processing' | 'Failed'

export interface CourseDocument {
  id: string
  name: string
  type: string
  size: string
  pages?: number
  date: string
  lastOpened?: string
  status: CourseDocumentStatus
}

export type LessonStatus = 'Completed' | 'In progress' | 'Not started'

export interface CourseLesson {
  id: string
  title: string
  duration: string
  status: LessonStatus
  summary: string
  whatYouWillLearn: string
  keyIdea: string
  whyItMatters: string
}

export type QuizDifficulty = 'Easy' | 'Medium' | 'Hard'
export type QuizQuestionType = 'multiple-choice' | 'true-false'

export interface QuizQuestion {
  id: string
  q: string
  options: string[]
  answer: number
  explain?: string
  type?: QuizQuestionType
  topic?: string
  documentId?: string
}

export interface QuizDefinition {
  id: string
  courseId: string
  title: string
  description: string
  topic: string
  documentId?: string
  difficulty: QuizDifficulty
  questionTypes: QuizQuestionType[]
  durationMinutes: number
  durationLabel: string
  createdAt: string
  questions: QuizQuestion[]
}

export interface QuizAttempt {
  id: string
  quizId: string
  courseId: string
  title: string
  date: string
  score: number
  correctCount: number
  incorrectCount: number
  unansweredCount: number
  totalQuestions: number
  timeTakenSeconds: number
  attemptNumber: number
  answers: Record<string, number>
}

export type FlashcardRating = 'needs-review' | 'mastered'
export type FlashcardMasteryStatus = 'New' | 'Needs Review' | 'Mastered'

export interface Flashcard {
  id: string
  q: string
  a: string
  explanation?: string
  topic?: string
  documentId?: string
  lastReviewedLabel?: string
  reviewCount?: number
  lastRating?: FlashcardRating
  masteryStatus?: FlashcardMasteryStatus
}

export interface FlashcardDeckDefinition {
  id: string
  courseId: string
  title: string
  description: string
  topic: string
  documentId?: string
  createdAt: string
  lastStudiedAt?: string
  cards: Flashcard[]
}

export interface FlashcardStudySessionSummary {
  id: string
  deckId: string
  courseId: string
  deckTitle: string
  studiedAt: string
  totalStudied: number
  needsReviewCount: number
  masteredCount: number
  needsReviewCardIds: string[]
}

export interface TutorMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  timestamp?: string
  isSystemNotice?: boolean
}

export interface TutorConversation {
  id: string
  title: string
  courseId?: string
  documentId?: string
  lastActivity?: string
  messages: TutorMessage[]
}

export interface CourseContent {
  documents: CourseDocument[]
  lessons: CourseLesson[]
  completedLessonIndices: number[]
  tutorConversations: TutorConversation[]
  activeConversationId: string
}

export interface UserProfile {
  name: string
  email: string
  plan: string
}

export interface UserPreferences {
  studyGoal: string
  dailyTarget: string
  notifications: Record<string, boolean>
}

export type ThemeMode = 'light' | 'dark'
export type AuthMode = 'login' | 'signup' | 'forgot-password'
export type MarketingPageMode = 'features' | 'how-it-works' | 'about'
export type SettingsSection = 'profile' | 'preferences' | 'notifications' | 'billing'

export interface AppDemoState {
  courses: Course[]
  courseContents: Record<string, CourseContent>
  quizzes: QuizDefinition[]
  quizAttempts: QuizAttempt[]
  flashcardDecks: FlashcardDeckDefinition[]
  flashcardSessions: FlashcardStudySessionSummary[]
  generalConversations: TutorConversation[]
  activeGeneralConversationId?: string
  profile: UserProfile
  preferences: UserPreferences
  theme: ThemeMode
}
