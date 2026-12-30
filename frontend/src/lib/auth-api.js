const AUTH_API_BASE = '/api/auth'

/**
 * Structured error returned from StudyHelp backend API requests.
 */
export class ApiError extends Error {
  constructor(message, { status = 500, errors = [], code = null, data = null } = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.errors = errors
    this.code = code
    this.data = data
  }
}

// Single-flight promise shared across concurrent 401 responses so parallel
// requests trigger only one refresh-token rotation call instead of racing.
let activeRefreshPromise = null

async function parseJsonSafe(response) {
  try {
    return await response.json()
  } catch {
    return null
  }
}

function buildApiError(status, payload, fallbackMessage) {
  const fieldErrors = Array.isArray(payload?.errors) ? payload.errors : []
  const firstFieldMessage =
    fieldErrors.length > 0 && typeof fieldErrors[0]?.message === 'string'
      ? fieldErrors[0].message
      : null

  let nonJsonFallback = fallbackMessage
  if (!payload) {
    if (status === 404) {
      nonJsonFallback =
        'API endpoint not found (HTTP 404). Restart the backend server so the latest routes are loaded.'
    } else if (status >= 500) {
      nonJsonFallback =
        'Unable to reach the StudyHelp backend server. Make sure the backend server is running.'
    } else if (status) {
      nonJsonFallback = `${fallbackMessage} (HTTP ${status})`
    }
  }

  const message =
    firstFieldMessage ||
    (typeof payload?.message === 'string' && payload.message.trim() !== ''
      ? payload.message
      : nonJsonFallback)

  return new ApiError(message, {
    status,
    errors: fieldErrors,
    code: typeof payload?.code === 'string' ? payload.code : null,
    data: payload && typeof payload === 'object' ? payload : null,
  })
}

async function requestJson(url, options = {}, fallbackMessage = 'Request failed.') {
  const response = await fetch(url, options)
  const payload = await parseJsonSafe(response)

  if (!response.ok) {
    throw buildApiError(response.status, payload, fallbackMessage)
  }

  return payload
}

/**
 * Register a new StudyHelp account with strict server-accepted fields only.
 *
 * @param {{name: string, email: string, password: string}} input
 */
export function registerUser({ name, email, password }) {
  return requestJson(
    `${AUTH_API_BASE}/register`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email, password }),
    },
    'Registration failed.',
  )
}

/**
 * Authenticate a user, receiving an access token in JSON and an HttpOnly
 * refreshToken cookie from the backend.
 *
 * @param {{email: string, password: string}} input
 */
export function loginUser({ email, password }) {
  return requestJson(
    `${AUTH_API_BASE}/login`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ email, password }),
    },
    'Login failed.',
  )
}

/**
 * Rotate the HttpOnly refreshToken cookie for a fresh 15-minute access token.
 * Uses a single-flight lock to prevent concurrent refresh-token rotation races.
 */
export function refreshSession() {
  if (activeRefreshPromise) {
    return activeRefreshPromise
  }

  activeRefreshPromise = requestJson(
    `${AUTH_API_BASE}/refresh`,
    {
      method: 'POST',
      credentials: 'include',
    },
    'Session expired. Please log in again.',
  ).finally(() => {
    activeRefreshPromise = null
  })

  return activeRefreshPromise
}

/**
 * Revoke the active session on the backend and clear the HttpOnly cookie.
 */
export function logoutUser() {
  return requestJson(
    `${AUTH_API_BASE}/logout`,
    {
      method: 'POST',
      credentials: 'include',
    },
    'Logout failed.',
  )
}

/**
 * Fetch the currently authenticated user's public profile using a Bearer JWT.
 *
 * @param {string} accessToken
 */
export function getCurrentUser(accessToken) {
  return requestJson(
    `${AUTH_API_BASE}/me`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
    'Unable to load user profile.',
  )
}

/**
 * Request a password reset email for an account. Backend returns a generic
 * 200 confirmation regardless of whether the email exists.
 *
 * @param {{email: string}} input
 */
export function requestPasswordReset({ email }) {
  return requestJson(
    `${AUTH_API_BASE}/forgot-password`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    },
    'Unable to send password reset request.',
  )
}

/**
 * Complete a password reset using the opaque token from the email link.
 *
 * @param {{token: string, password: string}} input
 */
export function resetPassword({ token, password }) {
  return requestJson(
    `${AUTH_API_BASE}/reset-password`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, password }),
    },
    'Unable to reset password.',
  )
}

// Purely client-side expiry check to avoid noisy 401 console errors on idle tabs.
// Server JWT verification remains the sole security authority.
function isJwtExpiringSoon(token, skewSeconds = 10) {
  if (typeof token !== 'string') return true
  const parts = token.split('.')
  if (parts.length !== 3) return false
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=')
    const payload = JSON.parse(atob(padded))
    if (typeof payload?.exp !== 'number') return false
    return payload.exp * 1000 <= Date.now() + skewSeconds * 1000
  } catch {
    return false
  }
}

/**
 * Execute an authenticated API request using the in-memory access token.
 * Proactively refreshes an expired/expiring token via single-flight refresh,
 * and still retries once if the server responds with HTTP 401.
 *
 * @param {string} url
 * @param {RequestInit} [options]
 * @param {{
 *   getAccessToken: () => string | null,
 *   setAccessToken: (token: string | null) => void,
 *   onAuthFailure?: () => void,
 * }} authHandlers
 */
export async function fetchWithAuth(
  url,
  options = {},
  { getAccessToken, setAccessToken, onAuthFailure },
) {
  const execute = (token) => {
    const headers = new Headers(options.headers ?? {})
    if (token) {
      headers.set('Authorization', `Bearer ${token}`)
    }

    return fetch(url, {
      ...options,
      credentials: options.credentials ?? 'include',
      headers,
    })
  }

  let token = getAccessToken()
  if (isJwtExpiringSoon(token)) {
    let refreshed
    try {
      refreshed = await refreshSession()
    } catch (error) {
      setAccessToken(null)
      onAuthFailure?.()
      throw error
    }

    token = refreshed?.accessToken ?? null
    if (!token) {
      setAccessToken(null)
      onAuthFailure?.()
      throw new ApiError('Session expired. Please log in again.', { status: 401 })
    }
    setAccessToken(token)
  }

  let response = await execute(token)

  if (response.status === 401) {
    let refreshed
    try {
      refreshed = await refreshSession()
    } catch (error) {
      setAccessToken(null)
      onAuthFailure?.()
      throw error
    }

    const nextToken = refreshed?.accessToken ?? null
    if (!nextToken) {
      setAccessToken(null)
      onAuthFailure?.()
      throw new ApiError('Session expired. Please log in again.', { status: 401 })
    }

    setAccessToken(nextToken)
    // Retry the original request once with the refreshed access token.
    response = await execute(nextToken)

    if (response.status === 401) {
      const payload = await parseJsonSafe(response)
      setAccessToken(null)
      onAuthFailure?.()
      throw buildApiError(401, payload, 'Authentication failed.')
    }
  }

  const payload = await parseJsonSafe(response)
  if (!response.ok) {
    throw buildApiError(response.status, payload, 'Request failed.')
  }

  return payload
}
