import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react'
import {
  deleteDocument as deleteDocumentApi,
  getDocumentSignedUrl as getDocumentSignedUrlApi,
  getDocumentStatus as getDocumentStatusApi,
  listDocuments as listDocumentsApi,
  processDocument as processDocumentApi,
  renameDocument as renameDocumentApi,
  reprocessDocument as reprocessDocumentApi,
  retryDocument as retryDocumentApi,
  uploadDocument as uploadDocumentApi,
} from '@/lib/documents-api'
import { useAppState } from './app-state'
import { useAuth } from './auth-context'

const DocumentsContext = createContext(null)

/**
 * Merge a slimmer public status DTO into the cached document list without
 * dropping full metadata fields like `file_size` or `original_filename`.
 */
function mergeDocumentStatus(prev, targetUserId, updatedDoc) {
  if (!updatedDoc?.id) return prev
  const baseDocs = prev.userId === targetUserId ? prev.docs : []
  const exists = baseDocs.some((d) => d.id === updatedDoc.id)
  if (!exists) return prev
  return {
    userId: targetUserId,
    docs: baseDocs.map((d) => (d.id === updatedDoc.id ? { ...d, ...updatedDoc } : d)),
    error: '',
  }
}

/**
 * Global authenticated documents store shared across /documents, Study Sessions,
 * and DocumentReader. Strictly binds cached documents to the active `user.id`
 * so switching accounts in the same browser never leaks another user's PDFs.
 */
export function DocumentsProvider({ children }) {
  const { user, status, authFetch } = useAuth()
  const { syncBackendDocumentTitle, removeBackendDocumentLinks } = useAppState()
  const [docState, setDocState] = useState({
    userId: null,
    docs: [],
    error: '',
  })
  const [isRefreshing, setIsRefreshing] = useState(false)

  const currentUserId = status === 'authenticated' && user?.id ? user.id : null

  const refreshDocuments = useCallback(async () => {
    if (!currentUserId) {
      return []
    }

    setIsRefreshing(true)
    try {
      const nextDocs = await listDocumentsApi(authFetch)
      setDocState({ userId: currentUserId, docs: nextDocs, error: '' })
      return nextDocs
    } catch (err) {
      setDocState((prev) => ({
        userId: currentUserId,
        docs: prev.userId === currentUserId ? prev.docs : [],
        error: err?.message || 'Unable to load uploaded documents.',
      }))
      return []
    } finally {
      setIsRefreshing(false)
    }
  }, [authFetch, currentUserId])

  useEffect(() => {
    if (!currentUserId) {
      return undefined
    }

    let active = true
    const targetUserId = currentUserId

    listDocumentsApi(authFetch)
      .then((nextDocs) => {
        if (!active) return
        setDocState({ userId: targetUserId, docs: nextDocs, error: '' })
      })
      .catch((err) => {
        if (!active) return
        setDocState((prev) => ({
          userId: targetUserId,
          docs: prev.userId === targetUserId ? prev.docs : [],
          error: err?.message || 'Unable to load uploaded documents.',
        }))
      })

    return () => {
      active = false
    }
  }, [authFetch, currentUserId])

  // Only expose documents whose owner matches the currently signed-in user ID.
  const isForCurrentUser = Boolean(currentUserId) && docState.userId === currentUserId
  const documents = useMemo(
    () => (isForCurrentUser ? docState.docs : []),
    [docState.docs, isForCurrentUser],
  )
  const isLoading = Boolean(currentUserId) && (!isForCurrentUser || isRefreshing)
  const error = isForCurrentUser ? docState.error : ''

  const uploadPdf = useCallback(
    async ({ file, title, autoProcess = true }) => {
      if (!currentUserId) {
        throw new Error('Authentication required.')
      }
      const targetUserId = currentUserId
      const created = await uploadDocumentApi(authFetch, { file, title })
      if (created) {
        setDocState((prev) => {
          const baseDocs = prev.userId === targetUserId ? prev.docs : []
          return {
            userId: targetUserId,
            docs: [created, ...baseDocs.filter((d) => d.id !== created.id)],
            error: '',
          }
        })

        // Automatically start RAG ingestion after upload so students do not have
        // to click a separate "Process PDF" button. Failures leave status at
        // 'uploaded' cleanly so manual triggering still works.
        if (autoProcess && created.status === 'uploaded') {
          processDocumentApi(authFetch, created.id)
            .then((processingDoc) => {
              if (!processingDoc) return
              setDocState((prev) => mergeDocumentStatus(prev, targetUserId, processingDoc))
            })
            .catch(() => {
              // Keep 'uploaded' state intact for manual retry/process trigger.
            })
        }
      }
      return created
    },
    [authFetch, currentUserId],
  )

  const renameUploadedDocument = useCallback(
    async (documentId, title) => {
      if (!currentUserId) {
        throw new Error('Authentication required.')
      }
      const targetUserId = currentUserId
      const updated = await renameDocumentApi(authFetch, documentId, title)
      if (updated) {
        setDocState((prev) => {
          const baseDocs = prev.userId === targetUserId ? prev.docs : []
          return {
            userId: targetUserId,
            docs: baseDocs.map((d) => (d.id === documentId ? updated : d)),
            error: '',
          }
        })
        syncBackendDocumentTitle(documentId, updated.title)
      }
      return updated
    },
    [authFetch, currentUserId, syncBackendDocumentTitle],
  )

  const deleteUploadedDocument = useCallback(
    async (documentId) => {
      if (!currentUserId) {
        throw new Error('Authentication required.')
      }
      const targetUserId = currentUserId
      await deleteDocumentApi(authFetch, documentId)
      setDocState((prev) => {
        const baseDocs = prev.userId === targetUserId ? prev.docs : []
        return {
          userId: targetUserId,
          docs: baseDocs.filter((d) => d.id !== documentId),
          error: '',
        }
      })
      removeBackendDocumentLinks(documentId)
    },
    [authFetch, currentUserId, removeBackendDocumentLinks],
  )

  const getSignedFileUrl = useCallback(
    (documentId, options) => getDocumentSignedUrlApi(authFetch, documentId, options),
    [authFetch],
  )

  const refreshDocumentStatus = useCallback(
    async (documentId) => {
      if (!currentUserId || !documentId) return null
      const targetUserId = currentUserId
      const updated = await getDocumentStatusApi(authFetch, documentId)
      if (updated) {
        setDocState((prev) => mergeDocumentStatus(prev, targetUserId, updated))
      }
      return updated
    },
    [authFetch, currentUserId],
  )

  const processUploadedDocument = useCallback(
    async (documentId) => {
      if (!currentUserId) throw new Error('Authentication required.')
      const targetUserId = currentUserId
      const updated = await processDocumentApi(authFetch, documentId)
      if (updated) {
        setDocState((prev) => mergeDocumentStatus(prev, targetUserId, updated))
      }
      return updated
    },
    [authFetch, currentUserId],
  )

  const retryUploadedDocument = useCallback(
    async (documentId) => {
      if (!currentUserId) throw new Error('Authentication required.')
      const targetUserId = currentUserId
      const updated = await retryDocumentApi(authFetch, documentId)
      if (updated) {
        setDocState((prev) => mergeDocumentStatus(prev, targetUserId, updated))
      }
      return updated
    },
    [authFetch, currentUserId],
  )

  const reprocessUploadedDocument = useCallback(
    async (documentId) => {
      if (!currentUserId) throw new Error('Authentication required.')
      const targetUserId = currentUserId
      const updated = await reprocessDocumentApi(authFetch, documentId)
      if (updated) {
        setDocState((prev) => mergeDocumentStatus(prev, targetUserId, updated))
      }
      return updated
    },
    [authFetch, currentUserId],
  )

  const value = useMemo(
    () => ({
      documents,
      isLoading,
      error,
      refreshDocuments,
      uploadPdf,
      renameUploadedDocument,
      deleteUploadedDocument,
      getSignedFileUrl,
      refreshDocumentStatus,
      processUploadedDocument,
      retryUploadedDocument,
      reprocessUploadedDocument,
    }),
    [
      deleteUploadedDocument,
      documents,
      error,
      getSignedFileUrl,
      isLoading,
      processUploadedDocument,
      refreshDocumentStatus,
      refreshDocuments,
      renameUploadedDocument,
      reprocessUploadedDocument,
      retryUploadedDocument,
      uploadPdf,
    ],
  )

  return <DocumentsContext.Provider value={value}>{children}</DocumentsContext.Provider>
}

export function useDocuments() {
  const ctx = useContext(DocumentsContext)
  if (!ctx) {
    throw new Error('useDocuments must be used inside DocumentsProvider.')
  }
  return ctx
}
