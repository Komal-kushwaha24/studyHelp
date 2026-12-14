'use client'

import Link from 'next/link'
import { useState } from 'react'
import { ArrowLeft, ArrowRight, Eye, EyeOff, Sparkles } from 'lucide-react'
import { Brand } from './shared'

export function AuthPage({ page }: { page: string }) {
  const [show, setShow] = useState(false)
  const [confirmShow, setConfirmShow] = useState(false)
  const [previewState, setPreviewState] = useState<'none' | 'login' | 'signup' | 'forgot'>('none')
  const [submittedEmail, setSubmittedEmail] = useState('')
  const [error, setError] = useState('')

  const signup = page === 'signup'
  const forgot = page === 'forgot-password'

  return (
    <div className="auth-page">
      <aside className="auth-aside">
        <Link href="/">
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
            A calm study workspace uniting your notes, MissTea tutoring, practice quizzes,
            flashcards, and learning analytics.
          </p>
        </div>
        <div className="small muted">
          StudyHelp — Your study material, guided with clarity.
        </div>
      </aside>

      <main className="auth-form">
        <div className="auth-box">
          <Link href="/" className="row muted small" style={{ marginBottom: 35 }}>
            <ArrowLeft size={15} /> Back to home
          </Link>

          {previewState !== 'none' ? (
            <div className="stack" role="status">
              <span className="pill" style={{ alignSelf: 'start' }}>
                Frontend UI preview
              </span>
              <h1>
                {previewState === 'forgot'
                  ? 'Password recovery preview'
                  : previewState === 'signup'
                    ? 'Signup flow preview'
                    : 'Sign in preview'}
              </h1>
              <p className="muted">
                {previewState === 'forgot'
                  ? `This is the visual confirmation UI for ${submittedEmail || 'your email'}. No email was sent and no password was changed.`
                  : previewState === 'signup'
                    ? 'Frontend UI preview only. No account was created and no user details were saved.'
                    : 'Frontend UI preview only. Backend authentication is not active in this phase.'}
              </p>
              <div className="row" style={{ flexWrap: 'wrap' }}>
                {previewState === 'forgot' ? (
                  <>
                    <button
                      type="button"
                      className="button secondary"
                      onClick={() => setPreviewState('none')}
                    >
                      Try another email
                    </button>
                    <Link className="button" href="/login">
                      Back to log in
                    </Link>
                  </>
                ) : (
                  <>
                    <Link className="button" href="/dashboard">
                      Open workspace preview <ArrowRight size={16} />
                    </Link>
                    <button
                      type="button"
                      className="button secondary"
                      onClick={() => setPreviewState('none')}
                    >
                      Edit form
                    </button>
                  </>
                )}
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

              <form
                className="stack"
                onSubmit={(e) => {
                  e.preventDefault()
                  setError('')
                  const data = new FormData(e.currentTarget)
                  const emailVal = String(data.get('email') ?? '').trim()
                  if (!emailVal || !emailVal.includes('@')) {
                    setError('Please enter a valid email address.')
                    return
                  }
                  if (signup && data.get('password') !== data.get('confirm')) {
                    setError('Passwords do not match.')
                    return
                  }
                  setSubmittedEmail(emailVal)
                  setPreviewState(forgot ? 'forgot' : signup ? 'signup' : 'login')
                }}
              >
                {signup && (
                  <label className="label">
                    Full name
                    <input className="field" name="name" placeholder="Enter your name" required />
                  </label>
                )}

                <label className="label">
                  Email address
                  <input
                    className="field"
                    type="email"
                    name="email"
                    placeholder="you@example.com"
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
                          minLength={8}
                          placeholder="At least 8 characters"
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
                            minLength={8}
                            placeholder="Re-enter password"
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
                        <input required type="checkbox" /> I accept the StudyHelp UI preview terms.
                      </label>
                    ) : (
                      <div className="between small">
                        <label className="row">
                          <input type="checkbox" /> Remember me
                        </label>
                        <Link href="/forgot-password" style={{ color: 'var(--primary)' }}>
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

                <button className="button" type="submit">
                  {signup
                    ? 'Preview sign up'
                    : forgot
                      ? 'Preview reset state'
                      : 'Sign in'}
                  <ArrowRight size={16} />
                </button>
                <p className="small muted">
                  Frontend UI only. No account is created and no information is sent.
                </p>
              </form>

              <p className="muted small" style={{ marginTop: 22, textAlign: 'center' }}>
                {signup ? 'Already have an account?' : 'New to StudyHelp?'}{' '}
                <Link
                  href={signup ? '/login' : '/signup'}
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
