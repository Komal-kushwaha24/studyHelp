import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { LoadingState } from '@/components/ui'
import {
  fetchWithAuth,
  getCurrentUser,
  loginUser,
  logoutUser,
  refreshSession,
  registerUser,
} from '@/lib/auth-api'

export const AuthContext = createContext(null)

/**
 * Store authentication state (accessToken, user, status) strictly in React
 * memory. Persistent session recovery across page reloads uses the backend's
 * HttpOnly refreshToken cookie via POST /api/auth/refresh -> GET /api/auth/me.
 */
export function AuthProvider({ children }) {
  const [accessToken, setAccessTokenState] = useState(null)
  const accessTokenRef = useRef(null)
  const [user, setUser] = useState(null)
  const [status, setStatus] = useState('loading')

  const updateAccessToken = useCallback((nextToken) => {
    accessTokenRef.current = nextToken
    setAccessTokenState(nextToken)
  }, [])

  const clearAuthState = useCallback(() => {
    accessTokenRef.current = null
    setAccessTokenState(null)
    setUser(null)
    setStatus('unauthenticated')
  }, [])

  useEffect(() => {
    let active = true

    async function initializeSession() {
      try {
        // Uses single-flight refreshSession() so StrictMode double-mounts share
        // one refresh request instead of triggering backend token reuse detection.
        const refreshData = await refreshSession()
        const nextToken = refreshData?.accessToken

        if (!nextToken) {
          throw new Error('Access token missing from refresh response.')
        }

        const profileData = await getCurrentUser(nextToken)
        if (!active) return

        accessTokenRef.current = nextToken
        setAccessTokenState(nextToken)
        setUser(profileData?.user ?? null)
        setStatus('authenticated')
      } catch {
        if (!active) return
        accessTokenRef.current = null
        setAccessTokenState(null)
        setUser(null)
        setStatus('unauthenticated')
      }
    }

    initializeSession()

    return () => {
      active = false
    }
  }, [])

  const login = useCallback(
    async ({ email, password }) => {
      const data = await loginUser({ email, password })
      const nextToken = data?.accessToken ?? null

      updateAccessToken(nextToken)
      setUser(data?.user ?? null)
      setStatus('authenticated')
      return data
    },
    [updateAccessToken],
  )

  const register = useCallback(
    async ({ name, email, password }) => {
      await registerUser({ name, email, password })
      // Registration creates the account; log in immediately to establish the
      // HttpOnly refresh cookie and in-memory access token.
      return login({ email, password })
    },
    [login],
  )

  const logout = useCallback(async () => {
    try {
      await logoutUser()
    } finally {
      clearAuthState()
    }
  }, [clearAuthState])

  const authFetch = useCallback(
    (url, options = {}) =>
      fetchWithAuth(url, options, {
        getAccessToken: () => accessTokenRef.current,
        setAccessToken: updateAccessToken,
        onAuthFailure: clearAuthState,
      }),
    [clearAuthState, updateAccessToken],
  )

  const refreshProfile = useCallback(async () => {
    const data = await authFetch('/api/auth/me', { method: 'GET' })
    setUser(data?.user ?? null)
    return data?.user ?? null
  }, [authFetch])

  const updateProfileName = useCallback(
    async ({ name }) => {
      const data = await authFetch('/api/auth/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name }),
      })
      if (data?.user) {
        setUser(data.user)
      }
      return data?.user ?? null
    },
    [authFetch],
  )

  const deleteAccount = useCallback(
    async ({ password }) => {
      const data = await authFetch('/api/auth/account', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      })
      clearAuthState()
      return data
    },
    [authFetch, clearAuthState],
  )

  const value = useMemo(
    () => ({
      accessToken,
      user,
      status,
      isLoading: status === 'loading',
      isAuthenticated: status === 'authenticated',
      login,
      register,
      logout,
      deleteAccount,
      clearSession: clearAuthState,
      authFetch,
      refreshProfile,
      updateProfileName,
    }),
    [
      accessToken,
      authFetch,
      clearAuthState,
      deleteAccount,
      login,
      logout,
      refreshProfile,
      register,
      status,
      updateProfileName,
      user,
    ],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error('useAuth must be used inside AuthProvider.')
  }
  return context
}

/**
 * Guard protected routes until session initialization finishes, redirecting
 * unauthenticated visitors to /login.
 */
export function ProtectedRoute({ children }) {
  const { status } = useAuth()
  const location = useLocation()

  if (status === 'loading') {
    return (
      <div className="grid min-h-screen place-items-center p-6">
        <div className="w-full max-w-md">
          <LoadingState label="Restoring your session..." rows={3} />
        </div>
      </div>
    )
  }

  if (status !== 'authenticated') {
    return <Navigate to="/login" replace state={{ from: location }} />
  }

  return children
}

/**
 * Redirect already-authenticated users away from login/signup forms.
 */
export function GuestRoute({ children }) {
  const { status } = useAuth()
  const location = useLocation()

  if (status === 'loading') {
    return (
      <div className="grid min-h-screen place-items-center p-6">
        <div className="w-full max-w-md">
          <LoadingState label="Checking your session..." rows={3} />
        </div>
      </div>
    )
  }

  if (status === 'authenticated') {
    const requestedPath = location.state?.from?.pathname
    const target =
      requestedPath &&
      requestedPath !== '/login' &&
      requestedPath !== '/signup'
        ? `${requestedPath}${location.state?.from?.search || ''}`
        : '/dashboard'
    return <Navigate to={target} replace />
  }

  return children
}
