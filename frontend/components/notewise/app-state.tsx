'use client'

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import {
  createEmptyCourseContent,
  defaultPreferences,
  defaultProfile,
  emptyWorkspaceState,
  getLocalIsoDate,
} from '@/lib/defaults'
import type {
  AppDemoState,
  Course,
  CourseContent,
  CourseDocument,
  Flashcard,
  FlashcardDeckDefinition,
  FlashcardRating,
  FlashcardStudySessionSummary,
  QuizAttempt,
  QuizDefinition,
  QuizQuestion,
  ThemeMode,
  TutorConversation,
  TutorMessage,
  UserPreferences,
  UserProfile,
} from '@/lib/types'

const STORAGE_KEY = 'studyhelp-workspace-v2'

interface AppStateContextValue extends AppDemoState {
  hydrated: boolean
  searchSyncSeq: number
  bumpSearchSync: () => void
  getCourseContent: (courseId: string) => CourseContent | undefined
  createCourse: (input: { name: string; description: string }) => Course
  addDocument: (courseId: string, doc: Omit<CourseDocument, 'id'>) => void
  renameDocument: (courseId: string, docId: string, newName: string) => void
  markDocumentOpened: (courseId: string, docId: string) => void
  removeDocument: (courseId: string, docId: string) => void
  markLessonComplete: (courseId: string, lessonIndex: number) => void
  createQuiz: (quiz: Omit<QuizDefinition, 'id' | 'createdAt'>) => QuizDefinition
  submitQuizAttempt: (input: {
    quizId: string
    courseId: string
    title: string
    answers: Record<string, number>
    questions: QuizQuestion[]
    timeTakenSeconds: number
  }) => QuizAttempt
  createFlashcardDeck: (
    deck: Omit<FlashcardDeckDefinition, 'id' | 'createdAt'>,
  ) => FlashcardDeckDefinition
  updateFlashcardDeck: (
    deckId: string,
    patch: { title?: string; description?: string; topic?: string; documentId?: string },
  ) => void
  deleteFlashcardDeck: (deckId: string) => void
  addFlashcardCard: (
    deckId: string,
    card: { q: string; a: string; explanation?: string; topic?: string; documentId?: string },
  ) => void
  updateFlashcardCard: (
    deckId: string,
    cardId: string,
    patch: { q?: string; a?: string; explanation?: string; topic?: string },
  ) => void
  deleteFlashcardCard: (deckId: string, cardId: string) => void
  rateFlashcardCard: (
    deckId: string,
    cardId: string,
    rating: FlashcardRating,
  ) => Flashcard | undefined
  recordFlashcardSession: (
    summary: Omit<FlashcardStudySessionSummary, 'id' | 'studiedAt'>,
  ) => FlashcardStudySessionSummary
  selectTutorConversation: (scopeCourseId: string, conversationId: string) => void
  createTutorConversation: (
    scopeCourseId: string,
    options?: { documentId?: string; title?: string },
  ) => string
  renameTutorConversation: (
    scopeCourseId: string,
    conversationId: string,
    newTitle: string,
  ) => void
  deleteTutorConversation: (scopeCourseId: string, conversationId: string) => void
  setTutorConversationContext: (
    scopeCourseId: string,
    conversationId: string,
    documentId?: string,
  ) => void
  appendTutorMessage: (
    scopeCourseId: string,
    conversationId: string,
    message: Omit<TutorMessage, 'id'>,
  ) => void
  updateProfile: (input: Pick<UserProfile, 'name' | 'email'>) => void
  updatePreferences: (input: Partial<UserPreferences>) => void
  setTheme: (theme: ThemeMode) => void
  toggleTheme: () => void
}

const AppStateContext = createContext<AppStateContextValue | null>(null)

function mergeSavedState(raw: unknown): AppDemoState {
  if (!raw || typeof raw !== 'object') return emptyWorkspaceState
  const parsed = raw as Partial<AppDemoState>

  const courses = Array.isArray(parsed.courses) ? parsed.courses : []
  const rawContents =
    parsed.courseContents && typeof parsed.courseContents === 'object'
      ? parsed.courseContents
      : {}

  const courseContents: Record<string, CourseContent> = {}
  for (const course of courses) {
    const existing = rawContents[course.id]
    courseContents[course.id] = existing
      ? {
          documents: Array.isArray(existing.documents) ? existing.documents : [],
          lessons: Array.isArray(existing.lessons) ? existing.lessons : [],
          completedLessonIndices: Array.isArray(existing.completedLessonIndices)
            ? existing.completedLessonIndices
            : [],
          tutorConversations: Array.isArray(existing.tutorConversations)
            ? existing.tutorConversations
            : [],
          activeConversationId:
            typeof existing.activeConversationId === 'string'
              ? existing.activeConversationId
              : '',
        }
      : createEmptyCourseContent()
  }

  return {
    courses,
    courseContents,
    quizzes: Array.isArray(parsed.quizzes) ? parsed.quizzes : [],
    quizAttempts: Array.isArray(parsed.quizAttempts) ? parsed.quizAttempts : [],
    flashcardDecks: Array.isArray(parsed.flashcardDecks) ? parsed.flashcardDecks : [],
    flashcardSessions: Array.isArray(parsed.flashcardSessions) ? parsed.flashcardSessions : [],
    generalConversations: Array.isArray(parsed.generalConversations)
      ? parsed.generalConversations
      : [],
    activeGeneralConversationId:
      typeof parsed.activeGeneralConversationId === 'string'
        ? parsed.activeGeneralConversationId
        : '',
    profile:
      parsed.profile && typeof parsed.profile === 'object'
        ? { ...defaultProfile, ...parsed.profile }
        : defaultProfile,
    preferences:
      parsed.preferences && typeof parsed.preferences === 'object'
        ? {
            ...defaultPreferences,
            ...parsed.preferences,
            notifications: {
              ...defaultPreferences.notifications,
              ...(parsed.preferences.notifications ?? {}),
            },
          }
        : defaultPreferences,
    theme: parsed.theme === 'dark' ? 'dark' : 'light',
  }
}

let clientInitialized = false
let clientState: AppDemoState = emptyWorkspaceState
const listeners = new Set<() => void>()
let themeTransitionTimer: number | undefined

function triggerSmoothThemeTransition() {
  if (typeof window === 'undefined') return
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const root = document.documentElement
  root.classList.add('theme-transitioning')
  if (themeTransitionTimer !== undefined) {
    window.clearTimeout(themeTransitionTimer)
  }
  themeTransitionTimer = window.setTimeout(() => {
    root.classList.remove('theme-transitioning')
    themeTransitionTimer = undefined
  }, 360)
}

function getSnapshot(): AppDemoState {
  if (typeof window === 'undefined') return emptyWorkspaceState
  if (!clientInitialized) {
    clientInitialized = true
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY)
      if (saved) {
        clientState = mergeSavedState(JSON.parse(saved))
      }
    } catch {
      clientState = emptyWorkspaceState
    }
  }
  return clientState
}

function getServerSnapshot(): AppDemoState {
  return emptyWorkspaceState
}

function writeStore(updater: (prev: AppDemoState) => AppDemoState) {
  const prev = getSnapshot()
  const next = updater(prev)
  if (next === prev) return
  clientState = next
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Ignore storage quota / privacy mode failures
  }
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (typeof window === 'undefined') {
    return () => {
      listeners.delete(listener)
    }
  }

  function onStorage(event: StorageEvent) {
    if (event.key !== STORAGE_KEY) return
    try {
      clientState = event.newValue ? mergeSavedState(JSON.parse(event.newValue)) : emptyWorkspaceState
    } catch {
      clientState = emptyWorkspaceState
    }
    listener()
  }

  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

function subscribeHydrated() {
  return () => {}
}

function makeUniqueSlug(name: string, existingIds: Set<string>): string {
  const base =
    name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'course'
  let slug = base
  let counter = 2
  while (existingIds.has(slug)) {
    slug = `${base}-${counter}`
    counter += 1
  }
  return slug
}

export function AppStateProvider({ children }: { children: ReactNode }) {
  const state = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
  const hydrated = useSyncExternalStore(
    subscribeHydrated,
    () => true,
    () => false,
  )
  const [searchSyncSeq, setSearchSyncSeq] = useState(0)

  const bumpSearchSync = useCallback(() => {
    setSearchSyncSeq((prev) => prev + 1)
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = state.theme
    document.documentElement.classList.toggle('dark', state.theme === 'dark')
    document.documentElement.style.colorScheme = state.theme
  }, [state.theme])

  const getCourseContent = useCallback(
    (courseId: string): CourseContent | undefined => {
      if (!state.courses.some((course) => course.id === courseId)) return undefined
      return state.courseContents[courseId]
    },
    [state.courses, state.courseContents],
  )

  const createCourse = useCallback(
    (input: { name: string; description: string }): Course => {
      const name = input.name.trim()
      const description = input.description.trim() || 'Course study workspace.'
      const existingIds = new Set(getSnapshot().courses.map((course) => course.id))
      const id = makeUniqueSlug(name, existingIds)
      const newCourse: Course = {
        id,
        name,
        description,
        documents: 0,
        last: 'Just now',
        category: 'General',
        icon: 'layers',
      }

      writeStore((prev) => ({
        ...prev,
        courses: [...prev.courses, newCourse],
        courseContents: {
          ...prev.courseContents,
          [id]: createEmptyCourseContent(),
        },
      }))

      return newCourse
    },
    [],
  )

  const addDocument = useCallback((courseId: string, doc: Omit<CourseDocument, 'id'>) => {
    writeStore((prev) => {
      const content = prev.courseContents[courseId]
      if (!content) return prev
      const nextDocs: CourseDocument[] = [
        {
          ...doc,
          lastOpened: doc.lastOpened ?? 'Not opened yet',
          id: `${courseId}-doc-${Date.now()}`,
        },
        ...content.documents,
      ]
      return {
        ...prev,
        courses: prev.courses.map((course) =>
          course.id === courseId
            ? { ...course, documents: nextDocs.length, last: 'Just now' }
            : course,
        ),
        courseContents: {
          ...prev.courseContents,
          [courseId]: {
            ...content,
            documents: nextDocs,
          },
        },
      }
    })
  }, [])

  const renameDocument = useCallback((courseId: string, docId: string, newName: string) => {
    const trimmed = newName.trim()
    if (!trimmed) return
    writeStore((prev) => {
      const content = prev.courseContents[courseId]
      if (!content) return prev
      return {
        ...prev,
        courseContents: {
          ...prev.courseContents,
          [courseId]: {
            ...content,
            documents: content.documents.map((doc) =>
              doc.id === docId ? { ...doc, name: trimmed } : doc,
            ),
          },
        },
      }
    })
  }, [])

  const markDocumentOpened = useCallback((courseId: string, docId: string) => {
    writeStore((prev) => {
      const content = prev.courseContents[courseId]
      if (!content) return prev
      const target = content.documents.find((doc) => doc.id === docId)
      if (!target || target.lastOpened === 'Just now') return prev
      return {
        ...prev,
        courseContents: {
          ...prev.courseContents,
          [courseId]: {
            ...content,
            documents: content.documents.map((doc) =>
              doc.id === docId ? { ...doc, lastOpened: 'Just now' } : doc,
            ),
          },
        },
      }
    })
  }, [])

  const removeDocument = useCallback((courseId: string, docId: string) => {
    writeStore((prev) => {
      const content = prev.courseContents[courseId]
      if (!content) return prev
      const nextDocs = content.documents.filter((doc) => doc.id !== docId)
      return {
        ...prev,
        courses: prev.courses.map((course) =>
          course.id === courseId ? { ...course, documents: nextDocs.length } : course,
        ),
        flashcardDecks: prev.flashcardDecks.map((deck) =>
          deck.documentId === docId || deck.cards.some((card) => card.documentId === docId)
            ? {
                ...deck,
                documentId: deck.documentId === docId ? undefined : deck.documentId,
                cards: deck.cards.map((card) =>
                  card.documentId === docId ? { ...card, documentId: undefined } : card,
                ),
              }
            : deck,
        ),
        quizzes: prev.quizzes.map((quiz) =>
          quiz.documentId === docId || quiz.questions.some((q) => q.documentId === docId)
            ? {
                ...quiz,
                documentId: quiz.documentId === docId ? undefined : quiz.documentId,
                questions: quiz.questions.map((q) =>
                  q.documentId === docId ? { ...q, documentId: undefined } : q,
                ),
              }
            : quiz,
        ),
        courseContents: {
          ...prev.courseContents,
          [courseId]: {
            ...content,
            documents: nextDocs,
            tutorConversations: content.tutorConversations.map((conv) =>
              conv.documentId === docId ? { ...conv, documentId: undefined } : conv,
            ),
          },
        },
      }
    })
  }, [])

  const markLessonComplete = useCallback((courseId: string, lessonIndex: number) => {
    writeStore((prev) => {
      const content = prev.courseContents[courseId]
      if (!content || lessonIndex < 0 || lessonIndex >= content.lessons.length) return prev
      const completed = content.completedLessonIndices.includes(lessonIndex)
        ? content.completedLessonIndices
        : [...content.completedLessonIndices, lessonIndex]
      const lessons = content.lessons.map((lesson, idx) =>
        idx === lessonIndex ? { ...lesson, status: 'Completed' as const } : lesson,
      )
      return {
        ...prev,
        courses: prev.courses.map((course) =>
          course.id === courseId ? { ...course, last: 'Just now' } : course,
        ),
        courseContents: {
          ...prev.courseContents,
          [courseId]: {
            ...content,
            lessons,
            completedLessonIndices: completed,
          },
        },
      }
    })
  }, [])

  const createQuiz = useCallback(
    (input: Omit<QuizDefinition, 'id' | 'createdAt'>): QuizDefinition => {
      const nextQuiz: QuizDefinition = {
        ...input,
        id: `quiz-${input.courseId}-${Date.now()}`,
        createdAt: getLocalIsoDate(),
      }
      writeStore((prev) => ({
        ...prev,
        quizzes: [nextQuiz, ...prev.quizzes],
      }))
      return nextQuiz
    },
    [],
  )

  const submitQuizAttempt = useCallback(
    (input: {
      quizId: string
      courseId: string
      title: string
      answers: Record<string, number>
      questions: QuizQuestion[]
      timeTakenSeconds: number
    }): QuizAttempt => {
      const total = input.questions.length
      let correctCount = 0
      let incorrectCount = 0
      let unansweredCount = 0

      for (const question of input.questions) {
        const chosen = input.answers[question.id]
        if (chosen === undefined || chosen === null) {
          unansweredCount += 1
        } else if (chosen === question.answer) {
          correctCount += 1
        } else {
          incorrectCount += 1
        }
      }

      const score = total > 0 ? Math.round((correctCount / total) * 100) : 0
      const previousForQuiz = getSnapshot().quizAttempts.filter(
        (a) => a.quizId === input.quizId,
      ).length

      const nextAttempt: QuizAttempt = {
        id: `${input.quizId}-attempt-${Date.now()}`,
        quizId: input.quizId,
        courseId: input.courseId,
        title: input.title,
        date: getLocalIsoDate(),
        score,
        correctCount,
        incorrectCount,
        unansweredCount,
        totalQuestions: total,
        timeTakenSeconds: Math.max(1, input.timeTakenSeconds),
        attemptNumber: previousForQuiz + 1,
        answers: input.answers,
      }

      writeStore((prev) => ({
        ...prev,
        quizAttempts: [nextAttempt, ...prev.quizAttempts],
      }))

      return nextAttempt
    },
    [],
  )

  const createFlashcardDeck = useCallback(
    (input: Omit<FlashcardDeckDefinition, 'id' | 'createdAt'>): FlashcardDeckDefinition => {
      const ts = Date.now()
      const nextDeck: FlashcardDeckDefinition = {
        ...input,
        id: `deck-${input.courseId}-${ts}`,
        createdAt: getLocalIsoDate(ts),
      }
      writeStore((prev) => ({
        ...prev,
        flashcardDecks: [nextDeck, ...prev.flashcardDecks],
      }))
      return nextDeck
    },
    [],
  )

  const updateFlashcardDeck = useCallback(
    (
      deckId: string,
      patch: { title?: string; description?: string; topic?: string; documentId?: string },
    ) => {
      writeStore((prev) => ({
        ...prev,
        flashcardDecks: prev.flashcardDecks.map((deck) =>
          deck.id === deckId
            ? {
                ...deck,
                title: patch.title !== undefined ? patch.title.trim() || deck.title : deck.title,
                description:
                  patch.description !== undefined ? patch.description.trim() : deck.description,
                topic: patch.topic !== undefined ? patch.topic.trim() || deck.topic : deck.topic,
                documentId:
                  'documentId' in patch ? patch.documentId || undefined : deck.documentId,
              }
            : deck,
        ),
      }))
    },
    [],
  )

  const deleteFlashcardDeck = useCallback((deckId: string) => {
    writeStore((prev) => ({
      ...prev,
      flashcardDecks: prev.flashcardDecks.filter((deck) => deck.id !== deckId),
      flashcardSessions: prev.flashcardSessions.filter((session) => session.deckId !== deckId),
    }))
  }, [])

  const addFlashcardCard = useCallback(
    (
      deckId: string,
      card: { q: string; a: string; explanation?: string; topic?: string; documentId?: string },
    ) => {
      const q = card.q.trim()
      const a = card.a.trim()
      if (!q || !a) return
      writeStore((prev) => ({
        ...prev,
        flashcardDecks: prev.flashcardDecks.map((deck) => {
          if (deck.id !== deckId) return deck
          const nextCard: Flashcard = {
            id: `${deckId}-c-${Date.now()}`,
            q,
            a,
            explanation: card.explanation?.trim() || undefined,
            topic: card.topic?.trim() || deck.topic,
            documentId: card.documentId ?? deck.documentId,
            reviewCount: 0,
            masteryStatus: 'New',
          }
          return {
            ...deck,
            cards: [...deck.cards, nextCard],
          }
        }),
      }))
    },
    [],
  )

  const updateFlashcardCard = useCallback(
    (
      deckId: string,
      cardId: string,
      patch: { q?: string; a?: string; explanation?: string; topic?: string },
    ) => {
      writeStore((prev) => ({
        ...prev,
        flashcardDecks: prev.flashcardDecks.map((deck) =>
          deck.id === deckId
            ? {
                ...deck,
                cards: deck.cards.map((card) =>
                  card.id === cardId
                    ? {
                        ...card,
                        q: patch.q !== undefined ? patch.q.trim() || card.q : card.q,
                        a: patch.a !== undefined ? patch.a.trim() || card.a : card.a,
                        explanation:
                          patch.explanation !== undefined
                            ? patch.explanation.trim() || undefined
                            : card.explanation,
                        topic:
                          patch.topic !== undefined
                            ? patch.topic.trim() || card.topic
                            : card.topic,
                      }
                    : card,
                ),
              }
            : deck,
        ),
      }))
    },
    [],
  )

  const deleteFlashcardCard = useCallback((deckId: string, cardId: string) => {
    writeStore((prev) => ({
      ...prev,
      flashcardDecks: prev.flashcardDecks.map((deck) =>
        deck.id === deckId
          ? { ...deck, cards: deck.cards.filter((card) => card.id !== cardId) }
          : deck,
      ),
    }))
  }, [])

  const rateFlashcardCard = useCallback(
    (deckId: string, cardId: string, rating: FlashcardRating): Flashcard | undefined => {
      let updatedCard: Flashcard | undefined
      const todayLabel = getLocalIsoDate()
      writeStore((prev) => ({
        ...prev,
        flashcardDecks: prev.flashcardDecks.map((deck) => {
          if (deck.id !== deckId) return deck
          return {
            ...deck,
            lastStudiedAt: todayLabel,
            cards: deck.cards.map((card) => {
              if (card.id !== cardId) return card
              updatedCard = {
                ...card,
                lastReviewedLabel: todayLabel,
                reviewCount: (card.reviewCount ?? 0) + 1,
                lastRating: rating,
                masteryStatus: rating === 'mastered' ? 'Mastered' : 'Needs Review',
              }
              return updatedCard
            }),
          }
        }),
      }))
      return updatedCard
    },
    [],
  )

  const recordFlashcardSession = useCallback(
    (
      summary: Omit<FlashcardStudySessionSummary, 'id' | 'studiedAt'>,
    ): FlashcardStudySessionSummary => {
      const todayLabel = getLocalIsoDate()
      const nextSession: FlashcardStudySessionSummary = {
        ...summary,
        id: `fsess-${summary.deckId}-${Date.now()}`,
        studiedAt: todayLabel,
      }
      writeStore((prev) => ({
        ...prev,
        flashcardDecks: prev.flashcardDecks.map((deck) =>
          deck.id === summary.deckId ? { ...deck, lastStudiedAt: todayLabel } : deck,
        ),
        flashcardSessions: [nextSession, ...prev.flashcardSessions],
      }))
      return nextSession
    },
    [],
  )

  const selectTutorConversation = useCallback((scopeCourseId: string, conversationId: string) => {
    writeStore((prev) => {
      if (scopeCourseId === 'general') {
        return {
          ...prev,
          activeGeneralConversationId: conversationId,
        }
      }
      const content = prev.courseContents[scopeCourseId]
      if (!content) return prev
      return {
        ...prev,
        courseContents: {
          ...prev.courseContents,
          [scopeCourseId]: {
            ...content,
            activeConversationId: conversationId,
          },
        },
      }
    })
  }, [])

  const createTutorConversation = useCallback(
    (
      scopeCourseId: string,
      options?: { documentId?: string; title?: string },
    ): string => {
      const newId = `${scopeCourseId}-conv-${Date.now()}`
      writeStore((prev) => {
        if (scopeCourseId === 'general') {
          const newConv: TutorConversation = {
            id: newId,
            title: options?.title?.trim() || `Study conversation (${prev.generalConversations.length + 1})`,
            lastActivity: getLocalIsoDate(),
            messages: [],
          }
          return {
            ...prev,
            generalConversations: [newConv, ...prev.generalConversations],
            activeGeneralConversationId: newId,
          }
        }

        const content = prev.courseContents[scopeCourseId]
        if (!content) return prev
        const courseName =
          prev.courses.find((course) => course.id === scopeCourseId)?.name ?? 'Course'
        const targetDoc = options?.documentId
          ? content.documents.find((doc) => doc.id === options.documentId)
          : undefined
        const defaultTitle = targetDoc
          ? targetDoc.name.replace(/\.[^.]+$/, '')
          : `${courseName} chat (${content.tutorConversations.length + 1})`
        const newConv: TutorConversation = {
          id: newId,
          title: options?.title?.trim() || defaultTitle,
          courseId: scopeCourseId,
          documentId: targetDoc?.id,
          lastActivity: getLocalIsoDate(),
          messages: [],
        }
        return {
          ...prev,
          courseContents: {
            ...prev.courseContents,
            [scopeCourseId]: {
              ...content,
              activeConversationId: newId,
              tutorConversations: [newConv, ...content.tutorConversations],
            },
          },
        }
      })
      return newId
    },
    [],
  )

  const renameTutorConversation = useCallback(
    (scopeCourseId: string, conversationId: string, newTitle: string) => {
      const trimmed = newTitle.trim()
      if (!trimmed) return
      writeStore((prev) => {
        if (scopeCourseId === 'general') {
          return {
            ...prev,
            generalConversations: prev.generalConversations.map((conv) =>
              conv.id === conversationId ? { ...conv, title: trimmed } : conv,
            ),
          }
        }
        const content = prev.courseContents[scopeCourseId]
        if (!content) return prev
        return {
          ...prev,
          courseContents: {
            ...prev.courseContents,
            [scopeCourseId]: {
              ...content,
              tutorConversations: content.tutorConversations.map((conv) =>
                conv.id === conversationId ? { ...conv, title: trimmed } : conv,
              ),
            },
          },
        }
      })
    },
    [],
  )

  const deleteTutorConversation = useCallback((scopeCourseId: string, conversationId: string) => {
    writeStore((prev) => {
      if (scopeCourseId === 'general') {
        const nextList = prev.generalConversations.filter((conv) => conv.id !== conversationId)
        return {
          ...prev,
          generalConversations: nextList,
          activeGeneralConversationId:
            prev.activeGeneralConversationId === conversationId
              ? nextList[0]?.id ?? ''
              : prev.activeGeneralConversationId,
        }
      }
      const content = prev.courseContents[scopeCourseId]
      if (!content) return prev
      const nextList = content.tutorConversations.filter((conv) => conv.id !== conversationId)
      return {
        ...prev,
        courseContents: {
          ...prev.courseContents,
          [scopeCourseId]: {
            ...content,
            tutorConversations: nextList,
            activeConversationId:
              content.activeConversationId === conversationId
                ? nextList[0]?.id ?? ''
                : content.activeConversationId,
          },
        },
      }
    })
  }, [])

  const setTutorConversationContext = useCallback(
    (scopeCourseId: string, conversationId: string, documentId?: string) => {
      writeStore((prev) => {
        if (scopeCourseId === 'general') return prev
        const content = prev.courseContents[scopeCourseId]
        if (!content) return prev
        return {
          ...prev,
          courseContents: {
            ...prev.courseContents,
            [scopeCourseId]: {
              ...content,
              tutorConversations: content.tutorConversations.map((conv) =>
                conv.id === conversationId
                  ? {
                      ...conv,
                      documentId,
                    }
                  : conv,
              ),
            },
          },
        }
      })
    },
    [],
  )

  const appendTutorMessage = useCallback(
    (
      scopeCourseId: string,
      conversationId: string,
      message: Omit<TutorMessage, 'id'>,
    ) => {
      const msgId = `${conversationId}-msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      const fullMessage: TutorMessage = { ...message, id: msgId }
      writeStore((prev) => {
        const todayLabel = getLocalIsoDate()
        const updateTitleIfFresh = (conv: TutorConversation): TutorConversation => {
          const hadUserMsg = conv.messages.some((m) => m.role === 'user')
          const shouldRetitle =
            !hadUserMsg &&
            message.role === 'user' &&
            /^(Study conversation|.* chat \(\d+\))/i.test(conv.title)
          const nextTitle = shouldRetitle
            ? message.text.slice(0, 42) + (message.text.length > 42 ? '…' : '')
            : conv.title
          return {
            ...conv,
            title: nextTitle,
            lastActivity: todayLabel,
            messages: [...conv.messages, fullMessage],
          }
        }

        if (scopeCourseId === 'general') {
          return {
            ...prev,
            generalConversations: prev.generalConversations.map((conv) =>
              conv.id === conversationId ? updateTitleIfFresh(conv) : conv,
            ),
          }
        }

        const content = prev.courseContents[scopeCourseId]
        if (!content) return prev
        return {
          ...prev,
          courseContents: {
            ...prev.courseContents,
            [scopeCourseId]: {
              ...content,
              tutorConversations: content.tutorConversations.map((conv) =>
                conv.id === conversationId ? updateTitleIfFresh(conv) : conv,
              ),
            },
          },
        }
      })
    },
    [],
  )

  const updateProfile = useCallback((input: Pick<UserProfile, 'name' | 'email'>) => {
    writeStore((prev) => ({
      ...prev,
      profile: {
        ...prev.profile,
        name: input.name.trim(),
        email: input.email.trim(),
      },
    }))
  }, [])

  const updatePreferences = useCallback((input: Partial<UserPreferences>) => {
    writeStore((prev) => ({
      ...prev,
      preferences: {
        ...prev.preferences,
        ...input,
        notifications: input.notifications
          ? { ...prev.preferences.notifications, ...input.notifications }
          : prev.preferences.notifications,
      },
    }))
  }, [])

  const setTheme = useCallback((theme: ThemeMode) => {
    triggerSmoothThemeTransition()
    writeStore((prev) => ({ ...prev, theme }))
  }, [])

  const toggleTheme = useCallback(() => {
    triggerSmoothThemeTransition()
    writeStore((prev) => ({
      ...prev,
      theme: prev.theme === 'dark' ? 'light' : 'dark',
    }))
  }, [])

  const value = useMemo<AppStateContextValue>(
    () => ({
      ...state,
      hydrated,
      searchSyncSeq,
      bumpSearchSync,
      getCourseContent,
      createCourse,
      addDocument,
      renameDocument,
      markDocumentOpened,
      removeDocument,
      markLessonComplete,
      createQuiz,
      submitQuizAttempt,
      createFlashcardDeck,
      updateFlashcardDeck,
      deleteFlashcardDeck,
      addFlashcardCard,
      updateFlashcardCard,
      deleteFlashcardCard,
      rateFlashcardCard,
      recordFlashcardSession,
      selectTutorConversation,
      createTutorConversation,
      renameTutorConversation,
      deleteTutorConversation,
      setTutorConversationContext,
      appendTutorMessage,
      updateProfile,
      updatePreferences,
      setTheme,
      toggleTheme,
    }),
    [
      state,
      hydrated,
      searchSyncSeq,
      bumpSearchSync,
      getCourseContent,
      createCourse,
      addDocument,
      renameDocument,
      markDocumentOpened,
      removeDocument,
      markLessonComplete,
      createQuiz,
      submitQuizAttempt,
      createFlashcardDeck,
      updateFlashcardDeck,
      deleteFlashcardDeck,
      addFlashcardCard,
      updateFlashcardCard,
      deleteFlashcardCard,
      rateFlashcardCard,
      recordFlashcardSession,
      selectTutorConversation,
      createTutorConversation,
      renameTutorConversation,
      deleteTutorConversation,
      setTutorConversationContext,
      appendTutorMessage,
      updateProfile,
      updatePreferences,
      setTheme,
      toggleTheme,
    ],
  )

  return <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>
}

export function useAppState(): AppStateContextValue {
  const ctx = useContext(AppStateContext)
  if (!ctx) {
    throw new Error('useAppState must be used within AppStateProvider')
  }
  return ctx
}
