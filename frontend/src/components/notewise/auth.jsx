import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { useState } from 'react'
import { ArrowLeft, ArrowRight, Eye, EyeOff, Sparkles } from 'lucide-react'
import { requestPasswordReset, resetPassword } from '@/lib/auth-api'
import { useAuth } from './auth-context'
import { Brand } from './shared'

const BCRYPT_MAX_BYTES = 72
const PASSWORD_MIN_LENGTH = 8

function getUtf8ByteLength(value) {
  return new TextEncoder().encode(value).length
}

export function AuthPage({ page }) {
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  const { login, register, clearSession } = useAuth()

  const [show, setShow] = useState(false)
  const [confirmShow, setConfirmShow] = useState(false)
  const [resultState, setResultState] = useState('none')
  const [submittedEmail, setSubmittedEmail] = useState('')
  const [statusMessage, setStatusMessage] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const signup = page === 'signup'
  const forgot = page === 'forgot-password'
  const reset = page === 'reset-password'
  const resetToken = reset ? (searchParams.get('token')?.trim() ?? '') : ''
  const redirectTarget = location.state?.from?.pathname || '/dashboard'
  const routeNotice =
    typeof location.state?.notice === 'string' ? location.state.notice : ''

  async function handleSubmit(e) {
    e.preventDefault()
    setError('')

    const data = new FormData(e.currentTarget)

    if (forgot) {
      const emailVal = String(data.get('email') ?? '').trim()
      if (!emailVal || !emailVal.includes('@')) {
        setError('Please enter a valid email address.')
        return
      }

      setSubmitting(true)
      try {
        const response = await requestPasswordReset({ email: emailVal })
        setSubmittedEmail(emailVal)
        setStatusMessage(
          response?.message ||
            'If an account with that email exists, a password reset link has been sent.',
        )
        setResultState('forgot-sent')
      } catch (err) {
        setError(err?.message || 'Unable to process password reset request.')
      } finally {
        setSubmitting(false)
      }
      return
    }

    if (reset) {
      if (!resetToken) {
        setError('Password reset token is missing. Please request a new link.')
        return
      }

      const passwordVal = String(data.get('password') ?? '')
      if (!passwordVal) {
        setError('New password is required.')
        return
      }
      if (passwordVal.length < PASSWORD_MIN_LENGTH) {
        setError(`Password must be at least ${PASSWORD_MIN_LENGTH} characters.`)
        return
      }
      if (getUtf8ByteLength(passwordVal) > BCRYPT_MAX_BYTES) {
        setError('Password must not exceed 72 UTF-8 bytes.')
        return
      }
      if (passwordVal !== String(data.get('confirm') ?? '')) {
        setError('Passwords do not match.')
        return
      }

      setSubmitting(true)
      try {
        const response = await resetPassword({
          token: resetToken,
          password: passwordVal,
        })
        // Backend revokes all sessions on reset; clear any in-memory session here too.
        clearSession()
        setStatusMessage(
          response?.message ||
            'Password reset successful. Please log in with your new password.',
        )
        setResultState('reset-done')
      } catch (err) {
        setError(err?.message || 'Invalid or expired password reset token.')
      } finally {
        setSubmitting(false)
      }
      return
    }

    const emailVal = String(data.get('email') ?? '').trim()
    if (!emailVal || !emailVal.includes('@')) {
      setError('Please enter a valid email address.')
      return
    }

    const passwordVal = String(data.get('password') ?? '')
    if (!passwordVal) {
      setError('Password is required.')
      return
    }

    if (getUtf8ByteLength(passwordVal) > BCRYPT_MAX_BYTES) {
      setError('Password must not exceed 72 UTF-8 bytes.')
      return
    }

    if (signup) {
      const nameVal = String(data.get('name') ?? '').trim()
      if (!nameVal) {
        setError('Full name is required.')
        return
      }
      if (passwordVal.length < PASSWORD_MIN_LENGTH) {
        setError(`Password must be at least ${PASSWORD_MIN_LENGTH} characters.`)
        return
      }
      if (passwordVal !== String(data.get('confirm') ?? '')) {
        setError('Passwords do not match.')
        return
      }

      setSubmitting(true)
      try {
        // Send only strict registration schema fields (name, email, password).
        await register({
          name: nameVal,
          email: emailVal,
          password: passwordVal,
        })
        navigate(redirectTarget, { replace: true })
      } catch (err) {
        setError(err?.message || 'Unable to create account.')
      } finally {
        setSubmitting(false)
      }
      return
    }

    setSubmitting(true)
    try {
      // Send only strict login schema fields (email, password).
      await login({
        email: emailVal,
        password: passwordVal,
      })
      navigate(redirectTarget, { replace: true })
    } catch (err) {
      setError(err?.message || 'Invalid email or password.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="auth-page">
      <aside className="auth-aside">
        <Link to="/">
          <Brand />
        </Link>
        <div>
          <span className="pill">
            <Sparkles size={13} /> Upload · Understand · Practice · Evaluate · Improve
          </span>
          <h2 style={{ fontSize: 45, maxWidth: 470, margin: '20px 0' }}>
            Make space for your next big idea.
          </h2>
          <p className="muted" style={{ maxWidth: 400 }}>
            A calm study workspace uniting your notes, MissT Tutor document assistant, practice quizzes,
            flashcards, and learning analytics.
          </p>
        </div>
        <div className="small muted">
          StudyHelp — Your study material, guided with clarity.
        </div>
      </aside>

      <main className="auth-form">
        <div className="auth-box">
          <Link to="/" className="row muted small" style={{ marginBottom: 35 }}>
            <ArrowLeft size={15} /> Back to home
          </Link>

          {resultState === 'forgot-sent' ? (
            <div className="stack" role="status">
              <span className="pill" style={{ alignSelf: 'start' }}>
                Check your email
              </span>
              <h1>Reset link requested</h1>
              <p className="muted">
                {statusMessage} ({submittedEmail})
              </p>
              <div className="row" style={{ flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => {
                    setResultState('none')
                    setError('')
                  }}
                >
                  Try another email
                </button>
                <Link className="button" to="/login">
                  Back to log in
                </Link>
              </div>
            </div>
          ) : resultState === 'reset-done' ? (
            <div className="stack" role="status">
              <span className="pill" style={{ alignSelf: 'start' }}>
                Password updated
              </span>
              <h1>You are ready to sign in</h1>
              <p className="muted">{statusMessage}</p>
              <div className="row" style={{ flexWrap: 'wrap' }}>
                <Link className="button" to="/login">
                  Continue to log in <ArrowRight size={16} />
                </Link>
              </div>
            </div>
          ) : reset && !resetToken ? (
            <div className="stack" role="alert">
              <span className="pill" style={{ alignSelf: 'start' }}>
                Invalid link
              </span>
              <h1>Reset token missing</h1>
              <p className="muted">
                This password reset link is incomplete or invalid. Request a new link to continue.
              </p>
              <div className="row" style={{ flexWrap: 'wrap' }}>
                <Link className="button" to="/forgot-password">
                  Request a new link <ArrowRight size={16} />
                </Link>
                <Link className="button secondary" to="/login">
                  Back to log in
                </Link>
              </div>
            </div>
          ) : (
            <>
              <div className="stack" style={{ gap: 8, marginBottom: 30 }}>
                <span className="eyebrow">Welcome to StudyHelp</span>
                <h1 style={{ fontSize: 30 }}>
                  {signup
                    ? 'Create your account'
                    : forgot
                      ? 'Forgot your password?'
                      : reset
                        ? 'Choose a new password'
                        : 'Welcome back.'}
                </h1>
                <p className="muted">
                  {signup
                    ? 'Start exploring StudyHelp with a little more clarity.'
                    : forgot
                      ? 'Enter your email address and we will send a 15-minute reset link.'
                      : reset
                        ? 'Enter a strong new password (8-72 characters) for your account.'
                        : 'Ready to pick up where you left off?'}
                </p>
              </div>

              {routeNotice && !error && (
                <div className="inline-alert inline-alert--info" role="status" style={{ marginBottom: 16 }}>
                  <span>{routeNotice}</span>
                </div>
              )}

              <form className="stack" onSubmit={handleSubmit}>
                {signup && (
                  <label className="label">
                    Full name
                    <input
                      className="field"
                      name="name"
                      maxLength={100}
                      placeholder="Enter your name"
                      autoComplete="name"
                      required
                    />
                  </label>
                )}

                {!reset && (
                  <label className="label">
                    Email address
                    <input
                      className="field"
                      type="email"
                      name="email"
                      maxLength={254}
                      placeholder="you@example.com"
                      autoComplete="email"
                      required
                    />
                  </label>
                )}

                {!forgot && (
                  <>
                    <div className="label">
                      <label htmlFor="auth-password">
                        {reset ? 'New password' : 'Password'}
                      </label>
                      <div className="row" style={{ position: 'relative' }}>
                        <input
                          id="auth-password"
                          className="field"
                          name="password"
                          type={show ? 'text' : 'password'}
                          minLength={signup || reset ? PASSWORD_MIN_LENGTH : undefined}
                          maxLength={72}
                          placeholder={
                            signup || reset ? 'At least 8 characters' : 'Enter your password'
                          }
                          autoComplete={signup || reset ? 'new-password' : 'current-password'}
                          required
                        />
                        <button
                          type="button"
                          className="icon-button"
                          aria-label={show ? 'Hide password' : 'Show password'}
                          onClick={() => setShow(!show)}
                        >
                          {show ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                      </div>
                    </div>

                    {(signup || reset) && (
                      <div className="label">
                        <label htmlFor="auth-confirm-password">
                          {reset ? 'Confirm new password' : 'Confirm password'}
                        </label>
                        <div className="row" style={{ position: 'relative' }}>
                          <input
                            id="auth-confirm-password"
                            className="field"
                            name="confirm"
                            type={confirmShow ? 'text' : 'password'}
                            minLength={PASSWORD_MIN_LENGTH}
                            maxLength={72}
                            placeholder="Re-enter password"
                            autoComplete="new-password"
                            required
                          />
                          <button
                            type="button"
                            className="icon-button"
                            aria-label={
                              confirmShow ? 'Hide confirm password' : 'Show confirm password'
                            }
                            onClick={() => setConfirmShow(!confirmShow)}
                          >
                            {confirmShow ? <EyeOff size={16} /> : <Eye size={16} />}
                          </button>
                        </div>
                      </div>
                    )}

                    {signup ? (
                      <label className="row small">
                        <input required type="checkbox" /> I agree to create a StudyHelp account.
                      </label>
                    ) : !reset ? (
                      <div className="between small">
                        <label className="row">
                          <input type="checkbox" /> Remember me
                        </label>
                        <Link to="/forgot-password" style={{ color: 'var(--primary)' }}>
                          Forgot password?
                        </Link>
                      </div>
                    ) : null}
                  </>
                )}

                {error && (
                  <p role="alert" style={{ color: '#c94747' }}>
                    {error}
                  </p>
                )}

                <button className="button" type="submit" disabled={submitting}>
                  {submitting
                    ? signup
                      ? 'Creating account...'
                      : forgot
                        ? 'Sending reset link...'
                        : reset
                          ? 'Resetting password...'
                          : 'Signing in...'
                    : signup
                      ? 'Create account'
                      : forgot
                        ? 'Send reset link'
                        : reset
                          ? 'Reset password'
                          : 'Sign in'}
                  <ArrowRight size={16} />
                </button>
              </form>

              <p className="muted small" style={{ marginTop: 22, textAlign: 'center' }}>
                {signup || forgot || reset ? 'Remembered your password?' : 'New to StudyHelp?'}{' '}
                <Link
                  to={signup || forgot || reset ? '/login' : '/signup'}
                  onClick={() => setError('')}
                  style={{ color: 'var(--primary)', fontWeight: 700 }}
                >
                  {signup || forgot || reset ? 'Log in' : 'Sign up'}
                </Link>
              </p>
            </>
          )}
        </div>
      </main>
    </div>
  )
}
