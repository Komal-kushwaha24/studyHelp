import { Link, useLocation } from 'react-router-dom';
import { ArrowLeft, ChevronRight, FileText, Layers3, MessageCircle, Target, Upload, } from 'lucide-react';
import { useAppState } from './app-state';
import { DocumentLibrary } from './documents-pages';
import { CourseTabs, NotFoundCard, PageHeader } from './shared';
function docStatusClass(status) {
    if (status === 'Ready')
        return 'green';
    if (status === 'Failed')
        return 'red';
    if (status === 'Processing')
        return 'yellow';
    return '';
}
function getActiveSection(pathname, courseId) {
    const base = `/courses/${courseId}`;
    if (pathname === base)
        return '';
    const rest = pathname.slice(base.length + 1);
    return rest.split('/')[0] ?? '';
}
function CourseTop({ course, active }) {
    return (<>
      <Link to="/courses" className="row small muted" style={{ marginBottom: 18 }}>
        <ArrowLeft size={14}/> My Courses
      </Link>
      <PageHeader title={course.name} description={course.description || 'Your study materials and practice tools in one place.'} action={<Link className="button secondary small-button" to={`/courses/${course.id}/documents`}>
            <Upload size={15}/> Add documents
          </Link>}/>
      <CourseTabs id={course.id} active={active}/>
    </>);
}
export function CourseShell({ courseId, children, }) {
    const { pathname } = useLocation();
    const { courses, hydrated } = useAppState();
    const course = courses.find((item) => item.id === courseId);
    if (!hydrated && !course) {
        return (<div className="card panel stack">
        <span className="small muted">Loading course...</span>
      </div>);
    }
    if (!course) {
        return (<NotFoundCard title="Course not found" description="We couldn't find that course in your workspace." ctaHref="/courses" ctaLabel="Back to My Courses"/>);
    }
    const active = getActiveSection(pathname, courseId);
    return (<>
      <CourseTop course={course} active={active}/>
      {children}
    </>);
}
export function CourseOverview({ courseId }) {
    const { courses, quizzes, quizAttempts, flashcardDecks, getCourseContent } = useAppState();
    const course = courses.find((item) => item.id === courseId);
    const content = getCourseContent(courseId);
    if (!course || !content)
        return null;
    const courseQuizzesCount = quizzes.filter((q) => q.courseId === courseId).length;
    const courseAttempts = quizAttempts.filter((a) => a.courseId === courseId);
    const courseDecksCount = flashcardDecks.filter((d) => d.courseId === courseId).length;
    const latestAttempt = courseAttempts[0];
    return (<>
      <div className="grid grid-4">
        {[
            ['Documents', String(content.documents.length)],
            ['Quizzes', String(courseQuizzesCount)],
            ['Flashcard decks', String(courseDecksCount)],
            ['Latest quiz score', latestAttempt ? `${latestAttempt.score}%` : 'Not attempted'],
        ].map(([label, value]) => (<div className="card stat-card" key={label}>
            <span className="small muted">{label}</span>
            <strong>{value}</strong>
          </div>))}
      </div>

      <div className="grid grid-2" style={{ marginTop: 20 }}>
        <div className="card panel">
          <h2 className="section-title">Your course toolkit</h2>
          <p className="small muted">Choose how you want to study today.</p>
          {[
            [FileText, 'Document Library', 'documents'],
            [MessageCircle, 'Ask MissTea', 'tutor'],
            [Target, 'Quizzes', 'quizzes'],
            [Layers3, 'Flashcards', 'flashcards'],
        ].map(([Icon, label, slug]) => (<Link to={`/courses/${courseId}/${slug}`} className="between list-row" key={slug}>
              <span className="row">
                <span className="stat-icon">
                  <Icon size={17}/>
                </span>
                <strong className="small">{label}</strong>
              </span>
              <ChevronRight size={16} className="muted"/>
            </Link>))}
        </div>

        <div className="card panel">
          <div className="between">
            <div>
              <h2 className="section-title">Recent documents</h2>
              <p className="small muted">Your course files</p>
            </div>
            <Link to={`/courses/${courseId}/documents`} className="small" style={{ color: 'var(--primary)' }}>
              View all →
            </Link>
          </div>

          {content.documents.length > 0 ? (content.documents.slice(0, 4).map((doc) => (<Link to={`/courses/${courseId}/documents/${encodeURIComponent(doc.id)}`} className="between list-row" key={doc.id}>
                <span className="row" style={{ minWidth: 0 }}>
                  <span className="stat-icon">
                    <FileText size={16}/>
                  </span>
                  <span style={{ minWidth: 0 }}>
                    <strong className="small" style={{ overflowWrap: 'anywhere' }}>
                      {doc.name}
                    </strong>
                    <span className="tiny muted" style={{ display: 'block' }}>
                      {doc.type} · {doc.size}
                    </span>
                  </span>
                </span>
                <span className={`pill ${docStatusClass(doc.status)}`}>{doc.status}</span>
              </Link>))) : (<div className="empty" style={{ padding: '26px 12px' }}>
              <strong>No documents added yet</strong>
              <p className="small muted" style={{ marginTop: 6 }}>
                Add files inside the course Document Library.
              </p>
            </div>)}
        </div>
      </div>
    </>);
}
export function Documents({ courseId }) {
    return <DocumentLibrary lockedCourseId={courseId}/>;
}
