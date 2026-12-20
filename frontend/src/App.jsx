import { Component, useEffect } from 'react'
import {
  BrowserRouter,
  Link,
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
  useParams,
} from 'react-router-dom'
import { AnalyticsPage } from '@/components/notewise/analytics-page'
import { AppStateProvider } from '@/components/notewise/app-state'
import { AuthPage } from '@/components/notewise/auth'
import { AuthProvider, GuestRoute, ProtectedRoute } from '@/components/notewise/auth-context'
import {
  CourseShell,
  OriginalContentTab,
  StandaloneMissTAIPage,
} from '@/components/notewise/course-pages'
import { DocumentLibrary, DocumentReader } from '@/components/notewise/documents-pages'
import {
  CourseFlashcardsTab,
  FlashcardStudyRoute,
  FlashcardsPage,
} from '@/components/notewise/flashcards-page'
import { MarketingPage } from '@/components/notewise/landing'
import { NotesTab } from '@/components/notewise/notes-tab'
import { PremiumLanding } from '@/components/notewise/premium-landing'
import {
  CourseQuizzesTab,
  QuizRunnerRoute,
  QuizzesPage,
} from '@/components/notewise/quizzes-page'
import { SettingsPage } from '@/components/notewise/settings-page'
import { NotFoundCard, Workspace } from '@/components/notewise/shared'
import { SummaryTab } from '@/components/notewise/summary-tab'
import { CreateStudySessionFlow } from '@/components/notewise/welcome-session-hub'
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
  '/start': 'Create Study Session — StudyHelp',
  '/sessions/new': 'Create Study Session — StudyHelp',
  '/dashboard': 'My Study Sessions — StudyHelp',
  '/courses': 'My Study Sessions — StudyHelp',
  '/documents': 'Documents — StudyHelp',
  '/misst-ai': 'MissT AI — StudyHelp',
  '/quizzes': 'AI Quizzes — StudyHelp',
  '/flashcards': 'AI Flashcards — StudyHelp',
  '/analytics': 'Progress — StudyHelp',
  '/settings': 'Settings — StudyHelp',
}

function getRouteTitle(pathname) {
  if (ROUTE_TITLES[pathname]) return ROUTE_TITLES[pathname]
  if (/^\/documents\/[^/]+$/.test(pathname)) return 'Document Viewer — StudyHelp'
  if (/^\/courses\/[^/]+/.test(pathname)) return 'Study Workspace — StudyHelp'
  if (/^\/quizzes\/[^/]+/.test(pathname)) return 'AI Quizzes — StudyHelp'
  if (/^\/flashcards\/[^/]+/.test(pathname)) return 'AI Flashcards — StudyHelp'
  if (/^\/settings\//.test(pathname)) return 'Settings — StudyHelp'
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

function CourseFlashcardsRoute() {
  const { courseId = '' } = useParams()
  return <CourseFlashcardsTab courseId={decodeURIComponent(courseId)} />
}

function CourseQuizzesRoute() {
  const { courseId = '' } = useParams()
  return <CourseQuizzesTab courseId={decodeURIComponent(courseId)} />
}

function CourseIndexRedirect() {
  const { courseId = '' } = useParams()
  return <Navigate to={`/courses/${encodeURIComponent(courseId)}/original`} replace />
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
              {/* Public Marketing */}
              <Route path="/" element={<PremiumLanding />} />
              <Route path="/features" element={<MarketingPage page="features" />} />
              <Route path="/how-it-works" element={<MarketingPage page="how-it-works" />} />
              <Route path="/about" element={<MarketingPage page="about" />} />

              {/* Auth Flows (preserves existing GuestRoute guards) */}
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

              {/* Pre-login Mindgrasp-inspired entry screen */}
              <Route element={<WorkspaceLayout />}>
                <Route path="/start" element={<CreateStudySessionFlow />} />
              </Route>

              {/* Protected Authenticated Workspace (preserves existing ProtectedRoute guard) */}
              <Route
                element={
                  <ProtectedRoute>
                    <WorkspaceLayout />
                  </ProtectedRoute>
                }
              >
                <Route path="/dashboard" element={<Dashboard />} />
                <Route path="/sessions/new" element={<CreateStudySessionFlow />} />
                <Route path="/courses" element={<Courses />} />
                <Route path="/documents" element={<DocumentLibrary />} />
                <Route path="/documents/:docId" element={<DocumentReaderRoute />} />
                <Route path="/courses/:courseId" element={<CourseLayout />}>
                  <Route index element={<CourseIndexRedirect />} />
                  <Route path="original" element={<OriginalContentTab />} />
                  <Route path="documents" element={<CourseIndexRedirect />} />
                  <Route path="notes" element={<NotesTab />} />
                  <Route path="summary" element={<SummaryTab />} />
                  <Route path="flashcards" element={<CourseFlashcardsRoute />} />
                  <Route path="quizzes" element={<CourseQuizzesRoute />} />
                  <Route path="misst-ai" element={<CourseIndexRedirect />} />
                  <Route path="tutor" element={<CourseIndexRedirect />} />
                  <Route path="*" element={<CourseIndexRedirect />} />
                </Route>
                <Route path="/misst-ai" element={<StandaloneMissTAIPage />} />
                <Route path="/tutor/*" element={<Navigate to="/misst-ai" replace />} />
                <Route path="/quizzes" element={<QuizzesPage />} />
                <Route path="/quizzes/:quizId" element={<QuizRunnerRoute />} />
                <Route path="/flashcards" element={<FlashcardsPage />} />
                <Route path="/flashcards/:deckId" element={<FlashcardStudyRoute />} />
                <Route path="/analytics/*" element={<AnalyticsPage />} />
                <Route path="/settings/*" element={<SettingsPage />} />
              </Route>

              <Route path="*" element={<NotFoundView />} />
            </Routes>
          </AuthProvider>
        </AppStateProvider>
      </AppErrorBoundary>
    </BrowserRouter>
  )
}
