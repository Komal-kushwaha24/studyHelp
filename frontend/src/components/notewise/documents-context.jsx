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
  listDocuments as listDocumentsApi,
  renameDocument as renameDocumentApi,
  uploadDocument as uploadDocumentApi,
} from '@/lib/documents-api'
import { useAppState } from './app-state'
import { useAuth } from './auth-context'

const DocumentsContext = createContext(null)

/**
 * Global authenticated documents store shared across the sidebar, /documents
 * library, and all study sessions. Automatically loads from GET /api/documents
 * when logged in and clears when signed out.
 */
export function DocumentsProvider({ children }) {
  const { status, authFetch } = useAuth()
  const { syncBackendDocumentTitle, removeBackendDocumentLinks } = useAppState()
  const [documentsState, setDocumentsState] = useState([])
  const [hasLoaded, setHasLoaded] = useState(false)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [error, setError] = useState('')

  const refreshDocuments = useCallback(async () => {
    if (status !== 'authenticated') {
      return []
    }

    setIsRefreshing(true)
    setError('')
    try {
      const nextDocs = await listDocumentsApi(authFetch)
      setDocumentsState(nextDocs)
      setHasLoaded(true)
      return nextDocs
    } catch (err) {
      setError(err?.message || 'Unable to load uploaded documents.')
      setHasLoaded(true)
      return []
    } finally {
      setIsRefreshing(false)
    }
  }, [authFetch, status])

  useEffect(() => {
    if (status !== 'authenticated') {
      return undefined
    }

    let active = true

    listDocumentsApi(authFetch)
      .then((nextDocs) => {
        if (!active) return
        setDocumentsState(nextDocs)
        setError('')
        setHasLoaded(true)
      })
      .catch((err) => {
        if (!active) return
        setError(err?.message || 'Unable to load uploaded documents.')
        setHasLoaded(true)
      })

    return () => {
      active = false
    }
  }, [authFetch, status])

  const documents = useMemo(
    () => (status === 'authenticated' ? documentsState : []),
    [documentsState, status],
  )
  const isLoading = status === 'authenticated' && (!hasLoaded || isRefreshing)

  const uploadPdf = useCallback(
    async ({ file, title }) => {
      const created = await uploadDocumentApi(authFetch, { file, title })
      if (created) {
        // Prepend newest document while avoiding duplicates if already refreshed.
        setDocumentsState((prev) => [created, ...prev.filter((d) => d.id !== created.id)])
        setHasLoaded(true)
      }
      return created
    },
    [authFetch],
  )

  const renameUploadedDocument = useCallback(
    async (documentId, title) => {
      const updated = await renameDocumentApi(authFetch, documentId, title)
      if (updated) {
        setDocumentsState((prev) => prev.map((d) => (d.id === documentId ? updated : d)))
        syncBackendDocumentTitle(documentId, updated.title)
      }
      return updated
    },
    [authFetch, syncBackendDocumentTitle],
  )

  const deleteUploadedDocument = useCallback(
    async (documentId) => {
      await deleteDocumentApi(authFetch, documentId)
      setDocumentsState((prev) => prev.filter((d) => d.id !== documentId))
      removeBackendDocumentLinks(documentId)
    },
    [authFetch, removeBackendDocumentLinks],
  )

  const getSignedFileUrl = useCallback(
    (documentId, options) => getDocumentSignedUrlApi(authFetch, documentId, options),
    [authFetch],
  )

  const value = useMemo(
    () => ({
      documents,
      isLoading,
      error: status === 'authenticated' ? error : '',
      refreshDocuments,
      uploadPdf,
      renameUploadedDocument,
      deleteUploadedDocument,
      getSignedFileUrl,
    }),
    [
      deleteUploadedDocument,
      documents,
      error,
      getSignedFileUrl,
      isLoading,
      refreshDocuments,
      renameUploadedDocument,
      status,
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
