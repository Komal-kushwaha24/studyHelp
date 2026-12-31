import { Component, Suspense, lazy, useEffect } from 'react'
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
import { AppStateProvider } from '@/components/notewise/app-state'
import { AuthProvider, GuestRoute, ProtectedRoute } from '@/components/notewise/auth-context'
import { DocumentsProvider } from '@/components/notewise/documents-context'
import { StudySessionsProvider } from '@/components/notewise/study-sessions-context'
import { NotFoundCard, Workspace } from '@/components/notewise/shared'
import { Button, ErrorState, LoadingState, buttonVariants } from '@/components/ui'

// Route-level code splitting so the initial bundle stays small and fast.
const PremiumLanding = lazy(() =>
  import('@/components/notewise/premium-landing').then((m) => ({ default: m.PremiumLanding })),
)
const MarketingPage = lazy(() =>
  import('@/components/notewise/landing').then((m) => ({ default: m.MarketingPage })),
)
const AuthPage = lazy(() =>
  import('@/components/notewise/auth').then((m) => ({ default: m.AuthPage })),
)
const Dashboard = lazy(() =>
  import('@/components/notewise/workspace-pages').then((m) => ({ default: m.Dashboard })),
)
const CreateStudySessionFlow = lazy(() =>
  import('@/components/notewise/welcome-session-hub').then((m) => ({
    default: m.CreateStudySessionFlow,
  })),
)
const DocumentLibrary = lazy(() =>
  import('@/components/notewise/documents-pages').then((m) => ({ default: m.DocumentLibrary })),
)
const DocumentReader = lazy(() =>
  import('@/components/notewise/documents-pages').then((m) => ({ default: m.DocumentReader })),
)
const CourseShell = lazy(() =>
  import('@/components/notewise/course-pages').then((m) => ({ default: m.CourseShell })),
)
const OriginalContentTab = lazy(() =>
  import('@/components/notewise/course-pages').then((m) => ({ default: m.OriginalContentTab })),
)
const CourseNotesTab = lazy(() =>
  import('@/components/notewise/course-pages').then((m) => ({ default: m.CourseNotesTab })),
)
const StandaloneMissTAIPage = lazy(() =>
  import('@/components/notewise/course-pages').then((m) => ({ default: m.StandaloneMissTAIPage })),
)
const SummaryTab = lazy(() =>
  import('@/components/notewise/summary-tab').then((m) => ({ default: m.SummaryTab })),
)
const CourseFlashcardsTab = lazy(() =>
  import('@/components/notewise/flashcards-page').then((m) => ({
    default: m.CourseFlashcardsTab,
  })),
)
const FlashcardStudyRoute = lazy(() =>
  import('@/components/notewise/flashcards-page').then((m) => ({
    default: m.FlashcardStudyRoute,
  })),
)
const FlashcardsPage = lazy(() =>
  import('@/components/notewise/flashcards-page').then((m) => ({ default: m.FlashcardsPage })),
)
const CourseQuizzesTab = lazy(() =>
  import('@/components/notewise/quizzes-page').then((m) => ({ default: m.CourseQuizzesTab })),
)
const QuizRunnerRoute = lazy(() =>
  import('@/components/notewise/quizzes-page').then((m) => ({ default: m.QuizRunnerRoute })),
)
const QuizzesPage = lazy(() =>
  import('@/components/notewise/quizzes-page').then((m) => ({ default: m.QuizzesPage })),
)
const SettingsPage = lazy(() =>
  import('@/components/notewise/settings-page').then((m) => ({ default: m.SettingsPage })),
)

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
  '/documents': 'Documents — StudyHelp',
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
              description={
                import.meta.env.DEV && this.state.error?.message
                  ? this.state.error.message
                  : 'An unexpected error occurred while rendering this page.'
              }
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
      <Suspense fallback={<LoadingState label="Loading page..." rows={4} />}>
        <Outlet />
      </Suspense>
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
        <AuthProvider>
          <AppStateProvider>
            <DocumentsProvider>
              <StudySessionsProvider>
                <RouteEffects />
                <Suspense
                  fallback={
                    <div className="grid min-h-[60vh] place-items-center p-6">
                      <LoadingState label="Loading StudyHelp..." rows={3} />
                    </div>
                  }
                >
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
              <Route path="/reset-password" element={<AuthPage page="reset-password" />} />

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
                <Route path="/courses" element={<Navigate to="/documents" replace />} />
                <Route path="/documents" element={<DocumentLibrary />} />
                <Route path="/documents/:docId" element={<DocumentReaderRoute />} />
                <Route path="/courses/:courseId" element={<CourseLayout />}>
                  <Route index element={<CourseIndexRedirect />} />
                  <Route path="original" element={<OriginalContentTab />} />
                  <Route path="documents" element={<CourseIndexRedirect />} />
                  <Route path="notes" element={<CourseNotesTab />} />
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
                <Route path="/analytics/*" element={<Navigate to="/dashboard" replace />} />
                <Route path="/settings/*" element={<SettingsPage />} />
              </Route>

              <Route path="*" element={<NotFoundView />} />
                  </Routes>
                </Suspense>
              </StudySessionsProvider>
            </DocumentsProvider>
          </AppStateProvider>
        </AuthProvider>
      </AppErrorBoundary>
    </BrowserRouter>
  )
}
