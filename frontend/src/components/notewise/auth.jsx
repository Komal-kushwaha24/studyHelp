import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useState } from 'react'
import { ArrowLeft, ArrowRight, Eye, EyeOff, Sparkles } from 'lucide-react'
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
  const { login, register } = useAuth()

  const [show, setShow] = useState(false)
  const [confirmShow, setConfirmShow] = useState(false)
  const [previewState, setPreviewState] = useState('none')
  const [submittedEmail, setSubmittedEmail] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const signup = page === 'signup'
  const forgot = page === 'forgot-password'
  const redirectTarget = location.state?.from?.pathname || '/dashboard'

  async function handleSubmit(e) {
    e.preventDefault()
    setError('')

    const data = new FormData(e.currentTarget)
    const emailVal = String(data.get('email') ?? '').trim()

    if (!emailVal || !emailVal.includes('@')) {
      setError('Please enter a valid email address.')
      return
    }

    if (forgot) {
      setSubmittedEmail(emailVal)
      setPreviewState('forgot')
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
            A calm study workspace uniting your notes, MissT AI document assistant, practice quizzes,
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

          {previewState === 'forgot' ? (
            <div className="stack" role="status">
              <span className="pill" style={{ alignSelf: 'start' }}>
                Frontend UI preview
              </span>
              <h1>Password recovery preview</h1>
              <p className="muted">
                {`This is the visual confirmation UI for ${submittedEmail || 'your email'}. Password recovery is not implemented yet.`}
              </p>
              <div className="row" style={{ flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="button secondary"
                  onClick={() => setPreviewState('none')}
                >
                  Try another email
                </button>
                <Link className="button" to="/login">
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
                      : 'Welcome back.'}
                </h1>
                <p className="muted">
                  {signup
                    ? 'Start exploring StudyHelp with a little more clarity.'
                    : forgot
                      ? 'Enter your email to view the frontend recovery confirmation UI.'
                      : 'Ready to pick up where you left off?'}
                </p>
              </div>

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

                {!forgot && (
                  <>
                    <div className="label">
                      <label htmlFor="auth-password">Password</label>
                      <div className="row" style={{ position: 'relative' }}>
                        <input
                          id="auth-password"
                          className="field"
                          name="password"
                          type={show ? 'text' : 'password'}
                          minLength={signup ? PASSWORD_MIN_LENGTH : undefined}
                          maxLength={72}
                          placeholder={signup ? 'At least 8 characters' : 'Enter your password'}
                          autoComplete={signup ? 'new-password' : 'current-password'}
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

                    {signup && (
                      <div className="label">
                        <label htmlFor="auth-confirm-password">Confirm password</label>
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
                    ) : (
                      <div className="between small">
                        <label className="row">
                          <input type="checkbox" /> Remember me
                        </label>
                        <Link to="/forgot-password" style={{ color: 'var(--primary)' }}>
                          Forgot password?
                        </Link>
                      </div>
                    )}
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
                      : 'Signing in...'
                    : signup
                      ? 'Create account'
                      : forgot
                        ? 'Preview reset state'
                        : 'Sign in'}
                  <ArrowRight size={16} />
                </button>

                {forgot && (
                  <p className="small muted">
                    Frontend UI only. Password recovery is not connected to the backend yet.
                  </p>
                )}
              </form>

              <p className="muted small" style={{ marginTop: 22, textAlign: 'center' }}>
                {signup ? 'Already have an account?' : 'New to StudyHelp?'}{' '}
                <Link
                  to={signup ? '/login' : '/signup'}
                  onClick={() => setError('')}
                  style={{ color: 'var(--primary)', fontWeight: 700 }}
                >
                  {signup ? 'Log in' : 'Sign up'}
                </Link>
              </p>
            </>
          )}
        </div>
      </main>
    </div>
  )
}
