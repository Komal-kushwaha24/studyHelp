import { Component, useEffect, useState } from 'react'
import { BrowserRouter, Link, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { AppStateProvider } from '@/components/notewise/app-state'
import { AuthPage } from '@/components/notewise/auth'
import { AuthProvider, GuestRoute, ProtectedRoute, useAuth } from '@/components/notewise/auth-context'
import { MarketingPage } from '@/components/notewise/landing'
import { PremiumLanding } from '@/components/notewise/premium-landing'
import { NotFoundCard, PageHeader, Workspace } from '@/components/notewise/shared'
import { Button, Card, ErrorState, buttonVariants } from '@/components/ui'

const ROUTE_TITLES = {
  '/': 'StudyHelp — Turn Your Study Material Into Your Personal Learning Journey',
  '/features': 'Features — StudyHelp',
  '/how-it-works': 'How It Works — StudyHelp',
  '/about': 'About — StudyHelp',
  '/login': 'Log in — StudyHelp',
  '/signup': 'Sign up — StudyHelp',
  '/forgot-password': 'Forgot password — StudyHelp',
  '/reset-password': 'Reset password — StudyHelp',
  '/dashboard': 'Dashboard — StudyHelp',
}

function RouteEffects() {
  const { pathname, hash } = useLocation()

  useEffect(() => {
    document.title = ROUTE_TITLES[pathname] ?? 'Page not found — StudyHelp'
  }, [pathname])

  useEffect(() => {
    if (hash) {
      const target = document.getElementById(hash.slice(1))
      if (target) {
        target.scrollIntoView()
        return
      }
    }
    window.scrollTo(0, 0)
  }, [pathname, hash])

  return null
}

class AppErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error) {
    console.error(error)
  }

  render() {
    if (this.state.error) {
      return (
        <div className="grid min-h-[70vh] place-items-center p-6">
          <div className="w-full max-w-md">
            <ErrorState
              title="Something went wrong"
              description="An unexpected error occurred while rendering this page."
              action={
                <>
                  <Button onClick={() => this.setState({ error: null })}>Try again</Button>
                  <Link
                    className={buttonVariants({ variant: 'secondary' })}
                    to="/"
                    onClick={() => this.setState({ error: null })}
                  >
                    Back to home
                  </Link>
                </>
              }
            />
          </div>
        </div>
      )
    }
    return this.props.children
  }
}

function NotFoundView() {
  return (
    <div style={{ minHeight: '70vh', display: 'grid', placeItems: 'center', padding: 24 }}>
      <div style={{ width: 'min(100%, 480px)' }}>
        <NotFoundCard
          title="Page not found"
          description="The page you requested does not exist."
          ctaHref="/"
          ctaLabel="Return home"
        />
      </div>
    </div>
  )
}

function DashboardView() {
  const navigate = useNavigate()
  const { user, logout, refreshProfile } = useAuth()
  const [refreshing, setRefreshing] = useState(false)
  const [profileError, setProfileError] = useState('')

  async function handleRefreshProfile() {
    setProfileError('')
    setRefreshing(true)
    try {
      await refreshProfile()
    } catch (err) {
      setProfileError(err?.message || 'Unable to refresh profile.')
    } finally {
      setRefreshing(false)
    }
  }

  async function handleSignOut() {
    await logout()
    navigate('/login', { replace: true })
  }

  return (
    <Workspace>
      <div className="stack" style={{ gap: 24 }}>
        <PageHeader
          title={`Welcome, ${user?.name || 'Student'}`}
          description="Your StudyHelp workspace session is active."
          action={
            <div className="row" style={{ gap: 10 }}>
              <Button variant="secondary" onClick={handleRefreshProfile} disabled={refreshing}>
                {refreshing ? 'Refreshing...' : 'Refresh profile'}
              </Button>
              <Button onClick={handleSignOut}>Sign out</Button>
            </div>
          }
        />

        {profileError && (
          <p role="alert" style={{ color: '#c94747' }}>
            {profileError}
          </p>
        )}

        <Card className="p-5 stack" style={{ gap: 12 }}>
          <h2 className="section-title">Authenticated account</h2>
          <p className="small muted">Name: {user?.name}</p>
          <p className="small muted">Email: {user?.email}</p>
          <p className="small muted">User ID: {user?.id}</p>
        </Card>
      </div>
    </Workspace>
  )
}

export default function App() {
  return (
    <BrowserRouter>
      <AppErrorBoundary>
        <AppStateProvider>
          <AuthProvider>
            <RouteEffects />
            <Routes>
              <Route path="/" element={<PremiumLanding />} />
              <Route path="/features" element={<MarketingPage page="features" />} />
              <Route path="/how-it-works" element={<MarketingPage page="how-it-works" />} />
              <Route path="/about" element={<MarketingPage page="about" />} />
              <Route
                path="/login"
                element={
                  <GuestRoute>
                    <AuthPage page="login" />
                  </GuestRoute>
                }
              />
              <Route
                path="/signup"
                element={
                  <GuestRoute>
                    <AuthPage page="signup" />
                  </GuestRoute>
                }
              />
              <Route path="/forgot-password" element={<AuthPage page="forgot-password" />} />
              <Route path="/reset-password" element={<AuthPage page="reset-password" />} />
              <Route
                path="/dashboard"
                element={
                  <ProtectedRoute>
                    <DashboardView />
                  </ProtectedRoute>
                }
              />
              <Route path="*" element={<NotFoundView />} />
            </Routes>
          </AuthProvider>
        </AppStateProvider>
      </AppErrorBoundary>
    </BrowserRouter>
  )
}
