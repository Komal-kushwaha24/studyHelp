import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import {
  attachDocumentToStudySessionRequest,
  createStudySessionRequest,
  deleteStudySessionRequest,
  detachDocumentFromStudySessionRequest,
  listStudySessions,
  updateStudySessionRequest,
} from '@/lib/study-sessions-api'
import { useAuth } from './auth-context'

const StudySessionsContext = createContext(null)

/**
 * User-scoped study session store hydrated from PostgreSQL via `/api/study-sessions`.
 *
 * Binds stored sessions strictly to `user.id` so switching accounts or browsers
 * never leaks another user's cached sessions, and matches React Compiler lint rules
 * by avoiding synchronous setState inside effects.
 */
export function StudySessionsProvider({ children }) {
  const { authFetch, status, user } = useAuth()
  const [sessionState, setSessionState] = useState({
    userId: null,
    sessions: [],
    error: '',
  })
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [refreshTick, setRefreshTick] = useState(0)

  const currentUserId = status === 'authenticated' && user?.id ? user.id : null
  const isForCurrentUser = Boolean(currentUserId) && sessionState.userId === currentUserId

  useEffect(() => {
    // Only fetch when an authenticated user is active; clear via derived flags otherwise.
    if (!currentUserId) {
      return undefined
    }

    let cancelled = false

    listStudySessions(authFetch)
      .then((sessions) => {
        if (cancelled) return
        setSessionState({
          userId: currentUserId,
          sessions,
          error: '',
        })
        setIsRefreshing(false)
      })
      .catch((err) => {
        if (cancelled) return
        setSessionState((prev) => ({
          userId: currentUserId,
          sessions: prev.userId === currentUserId ? prev.sessions : [],
          error: err?.message || 'Unable to load study sessions.',
        }))
        setIsRefreshing(false)
      })

    return () => {
      cancelled = true
    }
  }, [authFetch, currentUserId, refreshTick])

  const refreshStudySessions = useCallback(() => {
    if (!currentUserId) return
    setIsRefreshing(true)
    setRefreshTick((prev) => prev + 1)
  }, [currentUserId])

  const upsertLocalSession = useCallback(
    (updatedSession) => {
      if (!updatedSession || !currentUserId) return
      setSessionState((prev) => {
        const existing = prev.userId === currentUserId ? prev.sessions : []
        const exists = existing.some((item) => item.id === updatedSession.id)
        const nextSessions = exists
          ? existing.map((item) => (item.id === updatedSession.id ? updatedSession : item))
          : [updatedSession, ...existing]

        return {
          userId: currentUserId,
          sessions: nextSessions,
          error: '',
        }
      })
    },
    [currentUserId],
  )

  const createStudySession = useCallback(
    async ({ title, description = null, documentIds = [], clientRequestId = null }) => {
      const created = await createStudySessionRequest(authFetch, {
        title,
        description,
        documentIds,
        clientRequestId,
      })
      if (created) {
        upsertLocalSession(created)
      }
      return created
    },
    [authFetch, upsertLocalSession],
  )

  const updateStudySession = useCallback(
    async (sessionId, updates) => {
      const updated = await updateStudySessionRequest(authFetch, sessionId, updates)
      if (updated) {
        upsertLocalSession(updated)
      }
      return updated
    },
    [authFetch, upsertLocalSession],
  )

  const deleteStudySession = useCallback(
    async (sessionId) => {
      const response = await deleteStudySessionRequest(authFetch, sessionId)
      if (!currentUserId) return response
      setSessionState((prev) => ({
        userId: currentUserId,
        sessions:
          prev.userId === currentUserId
            ? prev.sessions.filter((item) => item.id !== sessionId)
            : [],
        error: '',
      }))
      return response
    },
    [authFetch, currentUserId],
  )

  const attachDocumentToSession = useCallback(
    async (sessionId, documentId) => {
      const updated = await attachDocumentToStudySessionRequest(authFetch, sessionId, documentId)
      if (updated) {
        upsertLocalSession(updated)
      }
      return updated
    },
    [authFetch, upsertLocalSession],
  )

  const detachDocumentFromSession = useCallback(
    async (sessionId, documentId) => {
      const updated = await detachDocumentFromStudySessionRequest(authFetch, sessionId, documentId)
      if (updated) {
        upsertLocalSession(updated)
      }
      return updated
    },
    [authFetch, upsertLocalSession],
  )

  const removeDocumentFromLocalSessions = useCallback(
    (documentId) => {
      if (!currentUserId || !documentId) return
      setSessionState((prev) => {
        if (prev.userId !== currentUserId) return prev
        return {
          ...prev,
          sessions: prev.sessions.map((session) => {
            const docs = Array.isArray(session.documents) ? session.documents : []
            const filtered = docs.filter((doc) => doc.id !== documentId)
            if (filtered.length === docs.length) return session
            return {
              ...session,
              documents: filtered,
              document_count: filtered.length,
            }
          }),
        }
      })
    },
    [currentUserId],
  )

  const studySessions = useMemo(
    () => (isForCurrentUser ? sessionState.sessions : []),
    [isForCurrentUser, sessionState.sessions],
  )

  const error = isForCurrentUser ? sessionState.error : ''
  const isLoading = Boolean(currentUserId) && (!isForCurrentUser || isRefreshing)

  const value = useMemo(
    () => ({
      studySessions,
      isLoading,
      error,
      refreshStudySessions,
      createStudySession,
      updateStudySession,
      deleteStudySession,
      attachDocumentToSession,
      detachDocumentFromSession,
      removeDocumentFromLocalSessions,
    }),
    [
      attachDocumentToSession,
      createStudySession,
      deleteStudySession,
      detachDocumentFromSession,
      error,
      isLoading,
      refreshStudySessions,
      removeDocumentFromLocalSessions,
      studySessions,
      updateStudySession,
    ],
  )

  return <StudySessionsContext.Provider value={value}>{children}</StudySessionsContext.Provider>
}

export function useStudySessions() {
  const context = useContext(StudySessionsContext)
  if (!context) {
    throw new Error('useStudySessions must be used inside StudySessionsProvider.')
  }
  return context
}
