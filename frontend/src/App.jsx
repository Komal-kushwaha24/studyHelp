import { Component, useEffect } from 'react'
import { BrowserRouter, Link, Outlet, Route, Routes, useLocation, useParams } from 'react-router-dom'
import { AppStateProvider } from '@/components/notewise/app-state'
import { AuthPage } from '@/components/notewise/auth'
import { AuthProvider, GuestRoute, ProtectedRoute } from '@/components/notewise/auth-context'
import { CourseOverview, CourseShell, Documents } from '@/components/notewise/course-pages'
import { DocumentLibrary, DocumentReader } from '@/components/notewise/documents-pages'
import { MarketingPage } from '@/components/notewise/landing'
import { PremiumLanding } from '@/components/notewise/premium-landing'
import { NotFoundCard, Workspace } from '@/components/notewise/shared'
import { Courses, Dashboard } from '@/components/notewise/workspace-pages'
import { Button, ErrorState, buttonVariants } from '@/components/ui'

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
  '/courses': 'My Courses — StudyHelp',
  '/documents': 'Document Library — StudyHelp',
}

function getRouteTitle(pathname) {
  if (ROUTE_TITLES[pathname]) return ROUTE_TITLES[pathname]
  if (/^\/documents\/[^/]+$/.test(pathname)) return 'Document Reader — StudyHelp'
  if (/^\/courses\/[^/]+\/documents\/[^/]+$/.test(pathname)) return 'Document Reader — StudyHelp'
  if (/^\/courses\/[^/]+\/documents$/.test(pathname)) return 'Course Documents — StudyHelp'
  if (/^\/courses\/[^/]+$/.test(pathname)) return 'Course Overview — StudyHelp'
  if (/^\/(tutor|quizzes|flashcards|analytics|settings)/.test(pathname)) return 'StudyHelp'
  return 'Page not found — StudyHelp'
}

function RouteEffects() {
  const { pathname, hash } = useLocation()

  useEffect(() => {
    document.title = getRouteTitle(pathname)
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

function WorkspaceLayout() {
  return (
    <Workspace>
      <Outlet />
    </Workspace>
  )
}

function CourseLayout() {
  const { courseId = '' } = useParams()
  return (
    <CourseShell courseId={courseId}>
      <Outlet />
    </CourseShell>
  )
}

function CourseOverviewRoute() {
  const { courseId = '' } = useParams()
  return <CourseOverview courseId={courseId} />
}

function CourseDocumentsRoute() {
  const { courseId = '' } = useParams()
  return <Documents key={courseId} courseId={courseId} />
}

function CourseDocumentReaderRoute() {
  const { courseId = '', docId = '' } = useParams()
  return <DocumentReader key={`${courseId}-${docId}`} courseId={courseId} docId={docId} />
}

function DocumentReaderRoute() {
  const { docId = '' } = useParams()
  return <DocumentReader key={docId} docId={docId} />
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
                element={
                  <ProtectedRoute>
                    <WorkspaceLayout />
                  </ProtectedRoute>
                }
              >
                <Route path="/dashboard" element={<Dashboard />} />
                <Route path="/courses" element={<Courses />} />
                <Route path="/documents" element={<DocumentLibrary />} />
                <Route path="/documents/:docId" element={<DocumentReaderRoute />} />
                <Route path="/courses/:courseId" element={<CourseLayout />}>
                  <Route index element={<CourseOverviewRoute />} />
                  <Route path="documents" element={<CourseDocumentsRoute />} />
                  <Route path="documents/:docId" element={<CourseDocumentReaderRoute />} />
                  <Route
                    path="*"
                    element={
                      <NotFoundCard
                        title="Section not available yet"
                        description="This course section has not been added yet."
                        ctaHref="/courses"
                        ctaLabel="Back to My Courses"
                      />
                    }
                  />
                </Route>
                <Route
                  path="/tutor/*"
                  element={
                    <NotFoundCard
                      title="MissTea coming soon"
                      description="The MissTea AI tutor view has not been added yet."
                      ctaHref="/documents"
                      ctaLabel="Open Document Library"
                    />
                  }
                />
                <Route
                  path="/quizzes/*"
                  element={
                    <NotFoundCard
                      title="Quizzes coming soon"
                      description="The Quizzes section has not been added yet."
                      ctaHref="/documents"
                      ctaLabel="Open Document Library"
                    />
                  }
                />
                <Route
                  path="/flashcards/*"
                  element={
                    <NotFoundCard
                      title="Flashcards coming soon"
                      description="The Flashcards section has not been added yet."
                      ctaHref="/documents"
                      ctaLabel="Open Document Library"
                    />
                  }
                />
                <Route
                  path="/analytics/*"
                  element={
                    <NotFoundCard
                      title="Analytics coming soon"
                      description="The Analytics section has not been added yet."
                      ctaHref="/dashboard"
                      ctaLabel="Back to Dashboard"
                    />
                  }
                />
                <Route
                  path="/settings/*"
                  element={
                    <NotFoundCard
                      title="Settings coming soon"
                      description="The Settings section has not been added yet."
                      ctaHref="/dashboard"
                      ctaLabel="Back to Dashboard"
                    />
                  }
                />
              </Route>

              <Route path="*" element={<NotFoundView />} />
            </Routes>
          </AuthProvider>
        </AppStateProvider>
      </AppErrorBoundary>
    </BrowserRouter>
  )
}
