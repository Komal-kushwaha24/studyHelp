import { Component, useEffect } from 'react'
import { BrowserRouter, Link, Route, Routes, useLocation } from 'react-router-dom'
import { AppStateProvider } from '@/components/notewise/app-state'
import { AuthPage } from '@/components/notewise/auth'
import { MarketingPage } from '@/components/notewise/landing'
import { PremiumLanding } from '@/components/notewise/premium-landing'
import { NotFoundCard } from '@/components/notewise/shared'
import { Button, ErrorState, buttonVariants } from '@/components/ui'

const ROUTE_TITLES = {
  '/': 'StudyHelp — Turn Your Study Material Into Your Personal Learning Journey',
  '/features': 'Features — StudyHelp',
  '/how-it-works': 'How It Works — StudyHelp',
  '/about': 'About — StudyHelp',
  '/login': 'Log in — StudyHelp',
  '/signup': 'Sign up — StudyHelp',
  '/forgot-password': 'Forgot password — StudyHelp',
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

export default function App() {
  return (
    <BrowserRouter>
      <AppErrorBoundary>
        <AppStateProvider>
          <RouteEffects />
          <Routes>
            <Route path="/" element={<PremiumLanding />} />
            <Route path="/features" element={<MarketingPage page="features" />} />
            <Route path="/how-it-works" element={<MarketingPage page="how-it-works" />} />
            <Route path="/about" element={<MarketingPage page="about" />} />
            <Route path="/login" element={<AuthPage page="login" />} />
            <Route path="/signup" element={<AuthPage page="signup" />} />
            <Route path="/forgot-password" element={<AuthPage page="forgot-password" />} />
            <Route path="*" element={<NotFoundView />} />
          </Routes>
        </AppStateProvider>
      </AppErrorBoundary>
    </BrowserRouter>
  )
}
