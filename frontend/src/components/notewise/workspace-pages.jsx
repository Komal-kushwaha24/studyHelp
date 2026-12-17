import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMemo, useState } from 'react';
import { ArrowRight, BookOpen, CircleAlert, Database, FileText, Layers3, MessageCircle, Network, Plus, Search, Target, X, } from 'lucide-react';
import { calculateLearningOverview, calculateTopicMastery } from '@/lib/analytics-engine';
import { useAppState } from './app-state';
import { useAuth } from './auth-context';
import { Modal, PageHeader } from './shared';
const icons = {
    network: Network,
    database: Database,
    layers: Layers3,
};
function docStatusClass(status) {
    if (status === 'Ready')
        return 'green';
    if (status === 'Failed')
        return 'red';
    return 'yellow';
}
export function CourseCard({ course }) {
    const Icon = icons[course.icon] || BookOpen;
    return (<Link to={`/courses/${encodeURIComponent(course.id)}`} className="card course-card">
      <div className="between">
        <div className="course-icon">
          <Icon size={20}/>
        </div>
        <span className="pill">{course.category || 'Course'}</span>
      </div>
      <div>
        <h3>{course.name}</h3>
        <p style={{ marginTop: 5 }}>
          {course.description || 'No description added yet.'}
        </p>
      </div>
      <div className="row muted small" style={{ flexWrap: 'wrap' }}>
        <FileText size={14}/> {course.documents} document{course.documents === 1 ? '' : 's'}{' '}
        <span>·</span> {course.last}
      </div>
      <div className="between small" style={{ color: 'var(--primary)', fontWeight: 700, marginTop: 'auto' }}>
        Open course <ArrowRight size={15}/>
      </div>
    </Link>);
}
export function Dashboard() {
    const state = useAppState();
    const { user } = useAuth();
    const { courses, courseContents, flashcardDecks, profile, } = state;
    const overview = calculateLearningOverview(state);
    const weakTopics = calculateTopicMastery(state)
        .filter((t) => t.confidenceStatus === 'Needs Attention')
        .slice(0, 4);
    const recentDocs = useMemo(() => {
        const rows = [];
        for (const course of courses) {
            const docs = courseContents[course.id]?.documents ?? [];
            for (const doc of docs) {
                rows.push({
                    id: doc.id,
                    name: doc.name,
                    type: doc.type,
                    status: doc.status,
                    date: doc.lastOpened ?? doc.date,
                    courseId: course.id,
                    courseName: course.name,
                });
            }
        }
        return rows.slice(0, 5);
    }, [courses, courseContents]);
    const displayName = (user?.name || profile.name).trim();
    const greeting = displayName
        ? `Welcome back, ${displayName.split(/\s+/)[0]}`
        : 'Welcome to StudyHelp';
    const primaryCourse = courses[0];
    return (<div className="reveal stack" style={{ gap: 22 }}>
      {/* Welcome Banner */}
      <div className="card hero-banner">
        <div className="between" style={{ flexWrap: 'wrap', gap: 16 }}>
          <div style={{ maxWidth: 620 }}>
            <span className="eyebrow">Study Workspace</span>
            <h1 style={{ fontSize: 28, marginTop: 6 }}>{greeting}</h1>
            <p className="muted" style={{ marginTop: 8 }}>
              {courses.length === 0
            ? 'Start by creating a course and organizing your notes, custom quizzes, and flashcard decks.'
            : `You have ${courses.length} course${courses.length === 1 ? '' : 's'}, ${overview.totalDocumentsCount} saved document${overview.totalDocumentsCount === 1 ? '' : 's'}, and ${overview.totalQuizzesAttempted} logged quiz attempt${overview.totalQuizzesAttempted === 1 ? '' : 's'}.`}
            </p>
          </div>
          <div className="row" style={{ flexWrap: 'wrap', gap: 10 }}>
            <Link to={primaryCourse ? `/courses/${encodeURIComponent(primaryCourse.id)}` : '/courses'} className="button">
              {primaryCourse ? `Open ${primaryCourse.name}` : 'Create your first course'}{' '}
              <ArrowRight size={15}/>
            </Link>
            <Link to={primaryCourse
            ? `/courses/${encodeURIComponent(primaryCourse.id)}/tutor`
            : '/tutor'} className="button secondary">
              <MessageCircle size={15}/> Open MissTea
            </Link>
          </div>
        </div>
      </div>

      {/* Overview Stats Grid */}
      <div className="grid grid-4">
        <div className="card stat-card">
          <div className="between">
            <span className="muted small">Courses</span>
            <span className="stat-icon">
              <BookOpen size={17}/>
            </span>
          </div>
          <strong>{overview.totalCoursesCount}</strong>
          <span className="small muted">
            {overview.totalCoursesCount > 0 ? 'Saved locally' : 'No courses created yet'}
          </span>
        </div>

        <div className="card stat-card">
          <div className="between">
            <span className="muted small">Documents</span>
            <span className="stat-icon">
              <FileText size={17}/>
            </span>
          </div>
          <strong>{overview.totalDocumentsCount}</strong>
          <span className="small muted">
            {overview.totalDocumentsCount > 0
            ? 'Local metadata entries'
            : 'No files attached yet'}
          </span>
        </div>

        <div className="card stat-card">
          <div className="between">
            <span className="muted small">Quizzes attempted</span>
            <span className="stat-icon">
              <Target size={17}/>
            </span>
          </div>
          <strong>{overview.totalQuizzesAttempted}</strong>
          <span className="small muted">
            {overview.averageQuizAccuracy !== null
            ? `Average accuracy: ${overview.averageQuizAccuracy}%`
            : 'No quiz attempts yet'}
          </span>
        </div>

        <div className="card stat-card">
          <div className="between">
            <span className="muted small">Flashcard decks</span>
            <span className="stat-icon">
              <Layers3 size={17}/>
            </span>
          </div>
          <strong>{flashcardDecks.length}</strong>
          <span className="small muted">
            {overview.totalFlashcardsCount > 0
            ? `${overview.masteredFlashcardsCount}/${overview.totalFlashcardsCount} cards mastered`
            : 'No flashcard decks yet'}
          </span>
        </div>
      </div>

      {/* Courses Section */}
      <div className="card panel">
        <div className="between" style={{ marginBottom: 16, flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h2 className="section-title">Your courses</h2>
            <p className="small muted">Organize notes, quizzes, and flashcards by subject.</p>
          </div>
          <Link to="/courses" className="button secondary small-button">
            {courses.length > 0 ? 'View all courses' : 'Create course'} <ArrowRight size={14}/>
          </Link>
        </div>

        {courses.length === 0 ? (<div className="empty" style={{ padding: '32px 16px' }}>
            <strong>No courses created yet</strong>
            <p className="small muted" style={{ margin: '6px auto 14px', maxWidth: 420 }}>
              Create your first course workspace to attach study files, build quizzes, and create
              flashcard decks.
            </p>
            <Link to="/courses" className="button small-button">
              <Plus size={14}/> Create a course
            </Link>
          </div>) : (<div className="grid grid-3">
            {courses.slice(0, 3).map((course) => (<CourseCard key={course.id} course={course}/>))}
          </div>)}
      </div>

      {/* Recent Documents & Topics Needing Attention */}
      <div className={weakTopics.length > 0 ? 'grid grid-2' : 'stack'} style={{ alignItems: 'start' }}>
        <div className="card panel">
          <div className="between" style={{ marginBottom: 14, flexWrap: 'wrap', gap: 8 }}>
            <div>
              <h2 className="section-title">Recent documents</h2>
              <p className="small muted">Latest study files saved in your workspace</p>
            </div>
            <Link to="/documents" className="button ghost small-button">
              Library
            </Link>
          </div>

          {recentDocs.length === 0 ? (<div className="empty" style={{ padding: '28px 16px' }}>
              <strong>No documents added yet</strong>
              <p className="small muted" style={{ margin: '6px auto 14px', maxWidth: 340 }}>
                Select local files in Document Library once you have a course.
              </p>
              <Link to="/documents" className="button secondary small-button">
                Go to documents
              </Link>
            </div>) : (<div className="stack" style={{ gap: 0 }}>
              {recentDocs.map((doc) => (<div key={`${doc.courseId}-${doc.id}`} className="list-row between" style={{ flexWrap: 'wrap', gap: 10 }}>
                  <div className="row" style={{ minWidth: 0, gap: 10 }}>
                    <span className="stat-icon">
                      <FileText size={15}/>
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <strong className="small">{doc.name}</strong>
                      <div className="tiny muted">
                        {doc.courseName} · {doc.type} · {doc.date}
                      </div>
                    </div>
                  </div>
                  <div className="row" style={{ gap: 8 }}>
                    <span className={`pill ${docStatusClass(doc.status)}`}>{doc.status}</span>
                    <Link to={`/courses/${encodeURIComponent(doc.courseId)}/documents/${encodeURIComponent(doc.id)}`} className="button secondary small-button">
                      Open
                    </Link>
                  </div>
                </div>))}
            </div>)}
        </div>

        {weakTopics.length > 0 && (<div className="card panel">
            <div className="between" style={{ marginBottom: 12, flexWrap: 'wrap', gap: 8 }}>
              <div>
                <h2 className="section-title">Topics needing attention</h2>
                <p className="small muted">Based on your recorded quiz accuracy (&lt; 60%)</p>
              </div>
              <Link to="/analytics" className="button ghost small-button">
                Analytics
              </Link>
            </div>

            <div className="stack" style={{ gap: 0 }}>
              {weakTopics.map((topic) => (<div key={topic.topicId} className="list-row between" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <div>
                    <strong className="small">{topic.topicName}</strong>
                    <div className="tiny muted">
                      {topic.courseName} · {topic.accuracyPercent}% accuracy
                    </div>
                  </div>
                  <Link to={`/analytics/topics/${encodeURIComponent(topic.topicId)}`} className="button secondary small-button">
                    <CircleAlert size={13}/> Inspect
                  </Link>
                </div>))}
            </div>
          </div>)}
      </div>
    </div>);
}
export function Courses() {
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const urlQuery = searchParams.get('q') ?? '';
    const { courses, createCourse, searchSyncSeq, bumpSearchSync } = useAppState();
    const [draft, setDraft] = useState(null);
    const [sort, setSort] = useState('recent');
    const [modal, setModal] = useState(false);
    const [notice, setNotice] = useState('');
    const query = draft && draft.url === urlQuery && draft.seq === searchSyncSeq ? draft.text : urlQuery;
    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        const list = q
            ? courses.filter((c) => `${c.name} ${c.description}`.toLowerCase().includes(q))
            : courses;
        return sort === 'name' ? [...list].sort((a, b) => a.name.localeCompare(b.name)) : list;
    }, [courses, query, sort]);
    function clearSearch() {
        bumpSearchSync();
        setDraft({ url: urlQuery, seq: searchSyncSeq, text: '' });
        if (urlQuery) {
            navigate('/courses', { replace: true });
        }
    }
    return (<>
      <PageHeader title="My Courses" description="Organize your subjects, documents, quizzes, and flashcards." action={<button type="button" className="button" onClick={() => setModal(true)}>
            <Plus size={16}/> Create course
          </button>}/>

      <div className="card panel between" style={{ marginBottom: 20, flexWrap: 'wrap' }}>
        <div>
          <strong>Your course library</strong>
          <p className="small muted">
            {courses.length} course{courses.length === 1 ? '' : 's'} stored locally
          </p>
        </div>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <div className="top-search">
            <Search size={16}/>
            <input aria-label="Search courses" placeholder="Search courses..." value={query} onChange={(e) => {
            const next = e.target.value;
            setDraft({ url: urlQuery, seq: searchSyncSeq, text: next });
            if (!next && urlQuery) {
                bumpSearchSync();
                navigate('/courses', { replace: true });
            }
        }}/>
            {query && (<button type="button" className="search-clear" aria-label="Clear course search" onClick={clearSearch}>
                <X size={14}/>
              </button>)}
          </div>
          <select aria-label="Sort courses" className="field" style={{ width: 150 }} value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="recent">Recently created</option>
            <option value="name">Name A–Z</option>
          </select>
        </div>
      </div>

      {notice && (<p className="pill green" role="status" style={{ marginBottom: 16 }}>
          {notice}
        </p>)}

      {filtered.length ? (<div className="grid grid-3">
          {filtered.map((course) => (<CourseCard key={course.id} course={course}/>))}
        </div>) : (<div className="card empty stack" style={{ alignItems: 'center' }}>
          <Search size={26}/>
          <strong>{courses.length === 0 ? 'No courses yet' : 'No courses match your search'}</strong>
          <p className="small muted">
            {courses.length === 0
                ? 'Create your first course to begin adding study materials.'
                : 'Try another search keyword or clear the filter.'}
          </p>
          <div className="row">
            {query && (<button type="button" className="button secondary small-button" onClick={clearSearch}>
                Clear search
              </button>)}
            <button type="button" className="button small-button" onClick={() => setModal(true)}>
              <Plus size={14}/> Create course
            </button>
          </div>
        </div>)}

      {modal && (<Modal title="Create a course" onClose={() => setModal(false)}>
          <p className="muted small">
            Create a workspace for a subject. Courses persist locally in browser storage.
          </p>
          <form className="stack" onSubmit={(e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget);
                const name = String(data.get('name') ?? '');
                const description = String(data.get('description') ?? '');
                if (!name.trim())
                    return;
                createCourse({ name, description });
                if (query.trim() || urlQuery) {
                    clearSearch();
                }
                setModal(false);
                setNotice('Course added to local workspace.');
            }}>
            <label className="label">
              Course name
              <input className="field" name="name" required placeholder="e.g. Introduction to Psychology"/>
            </label>
            <label className="label">
              Description
              <textarea className="field" name="description" placeholder="What subject or topics will you study here?"/>
            </label>
            <button type="submit" className="button">
              Create course <ArrowRight size={15}/>
            </button>
          </form>
        </Modal>)}
    </>);
}
