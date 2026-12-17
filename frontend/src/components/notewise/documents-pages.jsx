import { Link } from 'react-router-dom';
import { useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, FileText, FolderOpen, Layers3, MessageCircle, Pencil, Search, Target, Trash2, Upload, X, } from 'lucide-react';
import { getLocalIsoDate } from '@/lib/defaults';
import { useAppState } from './app-state';
import { Modal, NotFoundCard, PageHeader } from './shared';
function docStatusClass(status) {
    if (status === 'Ready')
        return 'green';
    if (status === 'Failed')
        return 'red';
    if (status === 'Processing')
        return 'yellow';
    return '';
}
function formatFileSize(bytes) {
    if (bytes < 1024 * 1024) {
        return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    }
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
function DocumentRow({ entry, readerHref, showCourse, onRename, onDelete, }) {
    const { doc, course } = entry;
    return (<div className="between list-row">
      <div className="row" style={{ minWidth: 0 }}>
        <span className="stat-icon">
          <FileText size={16}/>
        </span>
        <div style={{ minWidth: 0 }}>
          <Link to={readerHref} className="small" style={{ fontWeight: 700, overflowWrap: 'anywhere', display: 'inline-block' }}>
            {doc.name}
          </Link>
          <div className="tiny muted" style={{ marginTop: 2 }}>
            {showCourse ? `${course.name} · ` : ''}
            {doc.type} · {doc.size} · Added {doc.date}
          </div>
        </div>
      </div>

      <div className="row" style={{ flexWrap: 'wrap' }}>
        <span className={`pill ${docStatusClass(doc.status)}`}>{doc.status}</span>
        <Link to={readerHref} className="button secondary small-button">
          Open
        </Link>
        <button type="button" className="icon-button" aria-label={`Rename ${doc.name}`} title="Rename document" onClick={onRename}>
          <Pencil size={15}/>
        </button>
        <button type="button" className="icon-button" aria-label={`Delete ${doc.name}`} title="Delete document" onClick={onDelete}>
          <Trash2 size={15}/>
        </button>
      </div>
    </div>);
}
export function DocumentLibrary({ lockedCourseId }) {
    const { courses, courseContents, addDocument, renameDocument, removeDocument } = useAppState();
    const [search, setSearch] = useState('');
    const [courseFilter, setCourseFilter] = useState('all');
    const [typeFilter, setTypeFilter] = useState('all');
    const [sortBy, setSortBy] = useState('recent');
    const [groupByCourse, setGroupByCourse] = useState(!lockedCourseId);
    const [uploadOpen, setUploadOpen] = useState(false);
    const [uploadCourseId, setUploadCourseId] = useState(() => lockedCourseId ?? courses[0]?.id ?? '');
    const [renameTarget, setRenameTarget] = useState(null);
    const [renameValue, setRenameValue] = useState('');
    const [renameError, setRenameError] = useState('');
    const [deleteTarget, setDeleteTarget] = useState(null);
    const [localNotice, setLocalNotice] = useState('');
    const fileInputRef = useRef(null);
    const effectiveCourseFilter = lockedCourseId ?? courseFilter;
    const scopedEntries = useMemo(() => {
        const entries = [];
        let idx = 0;
        for (const course of courses) {
            if (lockedCourseId && course.id !== lockedCourseId)
                continue;
            const docs = courseContents[course.id]?.documents ?? [];
            for (const doc of docs) {
                entries.push({ doc, course, orderIndex: idx });
                idx += 1;
            }
        }
        return entries;
    }, [courses, courseContents, lockedCourseId]);
    const fileTypes = useMemo(() => {
        const set = new Set(scopedEntries.map((entry) => entry.doc.type));
        return Array.from(set).sort();
    }, [scopedEntries]);
    const filteredEntries = useMemo(() => {
        const q = search.trim().toLowerCase();
        const list = scopedEntries.filter(({ doc, course }) => {
            if (effectiveCourseFilter !== 'all' && course.id !== effectiveCourseFilter)
                return false;
            if (typeFilter !== 'all' && doc.type !== typeFilter)
                return false;
            if (q && !`${doc.name} ${course.name} ${doc.type}`.toLowerCase().includes(q)) {
                return false;
            }
            return true;
        });
        return list.slice().sort((a, b) => {
            if (sortBy === 'name') {
                return a.doc.name.localeCompare(b.doc.name);
            }
            return a.orderIndex - b.orderIndex;
        });
    }, [scopedEntries, effectiveCourseFilter, typeFilter, search, sortBy]);
    const groupedByCourse = useMemo(() => {
        const map = new Map();
        for (const entry of filteredEntries) {
            const existing = map.get(entry.course.id);
            if (existing) {
                existing.items.push(entry);
            }
            else {
                map.set(entry.course.id, { course: entry.course, items: [entry] });
            }
        }
        return Array.from(map.values());
    }, [filteredEntries]);
    const hasFilters = Boolean(search.trim()) ||
        (!lockedCourseId && courseFilter !== 'all') ||
        typeFilter !== 'all';
    function resetFilters() {
        setSearch('');
        setCourseFilter('all');
        setTypeFilter('all');
    }
    function handleOpenAddModal(preferredCourseId) {
        setUploadCourseId(preferredCourseId ?? lockedCourseId ?? courses[0]?.id ?? '');
        setUploadOpen(true);
    }
    function getReaderHref(entry) {
        const encoded = encodeURIComponent(entry.doc.id);
        if (lockedCourseId) {
            return `/courses/${lockedCourseId}/documents/${encoded}`;
        }
        return `/documents/${encoded}`;
    }
    return (<div className="reveal">
      {!lockedCourseId && (<PageHeader title="Document Library" description="Organize your study files per course before backend file storage and PDF processing are connected." action={<button type="button" className="button" onClick={() => handleOpenAddModal()} disabled={courses.length === 0}>
              <Upload size={16}/> Add file
            </button>}/>)}

      {lockedCourseId && (<div className="between" style={{ marginBottom: 18, flexWrap: 'wrap' }}>
          <div>
            <h2 className="section-title">Course documents</h2>
            <p className="small muted">
              {scopedEntries.length} {scopedEntries.length === 1 ? 'document' : 'documents'} in this
              course
            </p>
          </div>
          <button type="button" className="button small-button" onClick={() => handleOpenAddModal(lockedCourseId)}>
            <Upload size={15}/> Add file
          </button>
        </div>)}

      {/* Search & Filter Toolbar */}
      <div className="card panel stack" style={{ marginBottom: 20, gap: 14 }}>
        <div className="between" style={{ flexWrap: 'wrap', gap: 12 }}>
          <div className="top-search" style={{ flex: '1 1 240px', width: 'auto', minWidth: 200 }}>
            <Search size={16}/>
            <input aria-label="Search documents" placeholder="Search documents by file name..." value={search} onChange={(e) => setSearch(e.target.value)}/>
            {search && (<button type="button" className="icon-button" aria-label="Clear document search" onClick={() => setSearch('')}>
                <X size={14}/>
              </button>)}
          </div>

          <div className="row" style={{ flexWrap: 'wrap' }}>
            {!lockedCourseId && (<select aria-label="Filter by course" className="field" style={{ width: 'auto', minWidth: 165 }} value={courseFilter} onChange={(e) => setCourseFilter(e.target.value)}>
                <option value="all">All courses</option>
                {courses.map((course) => (<option key={course.id} value={course.id}>
                    {course.name}
                  </option>))}
              </select>)}

            <select aria-label="Filter by file type" className="field" style={{ width: 'auto', minWidth: 120 }} value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
              <option value="all">All types</option>
              {fileTypes.map((type) => (<option key={type} value={type}>
                  {type}
                </option>))}
            </select>

            <select aria-label="Sort documents" className="field" style={{ width: 'auto', minWidth: 155 }} value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
              <option value="recent">Sort: Recently added</option>
              <option value="name">Sort: Name (A–Z)</option>
            </select>
          </div>
        </div>

        <div className="between small muted" style={{ flexWrap: 'wrap' }}>
          <span>
            Showing {filteredEntries.length} of {scopedEntries.length}{' '}
            {scopedEntries.length === 1 ? 'document' : 'documents'}
          </span>

          <div className="row" style={{ flexWrap: 'wrap' }}>
            {hasFilters && (<button type="button" className="button ghost small-button" onClick={resetFilters}>
                Clear filters
              </button>)}
            {!lockedCourseId && (<button type="button" className="button secondary small-button" onClick={() => setGroupByCourse((prev) => !prev)}>
                <FolderOpen size={14}/>{' '}
                {groupByCourse ? 'Flat list view' : 'Group by course'}
              </button>)}
          </div>
        </div>
      </div>

      {localNotice && (<div role="status" className="between pill" style={{ width: '100%', padding: '10px 14px', marginBottom: 16 }}>
          <span>{localNotice}</span>
          <button type="button" className="icon-button" style={{ width: 24, height: 24 }} aria-label="Dismiss notice" onClick={() => setLocalNotice('')}>
            <X size={13}/>
          </button>
        </div>)}

      {/* Document Listing or Empty State */}
      {courses.length === 0 ? (<div className="card empty stack" style={{ alignItems: 'center' }}>
          <FileText size={28} style={{ color: 'var(--primary)' }}/>
          <strong>Create a course first</strong>
          <p className="small muted" style={{ maxWidth: 440 }}>
            Documents are organized inside courses. Create your first course before adding study
            materials.
          </p>
          <Link to="/courses" className="button small-button">
            Go to My Courses <ArrowRight size={14}/>
          </Link>
        </div>) : filteredEntries.length === 0 ? (<div className="card empty stack" style={{ alignItems: 'center' }}>
          <FileText size={28} style={{ color: 'var(--primary)' }}/>
          <strong>
            {hasFilters ? 'No matching documents found' : 'No documents in this library yet'}
          </strong>
          <p className="small muted" style={{ maxWidth: 440 }}>
            {hasFilters
                ? 'Try clearing filters or adjusting your search terms.'
                : 'Select a local study file to track its metadata here. Cloud upload and text extraction are not connected yet.'}
          </p>
          <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'center' }}>
            {hasFilters && (<button type="button" className="button secondary small-button" onClick={resetFilters}>
                Clear filters
              </button>)}
            <button type="button" className="button small-button" onClick={() => handleOpenAddModal()}>
              <Upload size={14}/> Add file
            </button>
          </div>
        </div>) : groupByCourse && !lockedCourseId ? (<div className="stack">
          {groupedByCourse.map(({ course, items }) => (<div className="card panel" key={course.id}>
              <div className="between" style={{ marginBottom: 8, flexWrap: 'wrap' }}>
                <div className="row">
                  <Link to={`/courses/${course.id}`} className="section-title">
                    {course.name}
                  </Link>
                  <span className="pill">
                    {items.length} {items.length === 1 ? 'document' : 'documents'}
                  </span>
                </div>
                <div className="row">
                  <button type="button" className="button secondary small-button" onClick={() => handleOpenAddModal(course.id)}>
                    <Upload size={13}/> Add to course
                  </button>
                  <Link to={`/courses/${course.id}/documents`} className="small" style={{ color: 'var(--primary)' }}>
                    Course view →
                  </Link>
                </div>
              </div>

              {items.map((entry) => (<DocumentRow key={entry.doc.id} entry={entry} readerHref={getReaderHref(entry)} showCourse={false} onRename={() => {
                        setRenameTarget(entry);
                        setRenameValue(entry.doc.name);
                        setRenameError('');
                    }} onDelete={() => setDeleteTarget(entry)}/>))}
            </div>))}
        </div>) : (<div className="card panel">
          {filteredEntries.map((entry) => (<DocumentRow key={entry.doc.id} entry={entry} readerHref={getReaderHref(entry)} showCourse={!lockedCourseId} onRename={() => {
                    setRenameTarget(entry);
                    setRenameValue(entry.doc.name);
                    setRenameError('');
                }} onDelete={() => setDeleteTarget(entry)}/>))}
        </div>)}

      {/* Add Local File Metadata Modal */}
      {uploadOpen && (<Modal title="Add document (Local only)" onClose={() => setUploadOpen(false)}>
          <p className="small muted">
            Select a file from your device to store its local metadata entry. Backend upload, cloud
            storage, and PDF parsing are not connected yet.
          </p>

          <div className="stack">
            {!lockedCourseId && (<label className="label">
                Target course
                <select className="field" value={uploadCourseId} onChange={(e) => setUploadCourseId(e.target.value)}>
                  {courses.map((course) => (<option key={course.id} value={course.id}>
                      {course.name}
                    </option>))}
                </select>
              </label>)}

            <button type="button" className="card empty" style={{ padding: 24 }} onClick={() => fileInputRef.current?.click()}>
              <Upload size={22} style={{ margin: '0 auto 10px', color: 'var(--primary)' }}/>
              <strong>Choose a local file</strong>
              <p className="small muted">PDF, DOCX, TXT, or Markdown — metadata tracked locally</p>
            </button>

            <input ref={fileInputRef} type="file" accept=".pdf,.docx,.txt,.md" hidden onChange={(e) => {
                const file = e.target.files?.[0];
                if (file && uploadCourseId) {
                    addDocument(uploadCourseId, {
                        name: file.name,
                        type: file.name.split('.').pop()?.toUpperCase() || 'FILE',
                        size: formatFileSize(file.size),
                        date: getLocalIsoDate(),
                        lastOpened: 'Not opened yet',
                        status: 'Local only',
                    });
                    e.target.value = '';
                    setUploadOpen(false);
                    setLocalNotice(`Recorded "${file.name}" locally. Server upload and parsing are not connected yet.`);
                }
            }}/>

            <div className="between">
              <button type="button" className="button secondary" onClick={() => setUploadOpen(false)}>
                Cancel
              </button>
            </div>
          </div>
        </Modal>)}

      {/* Rename Document Modal */}
      {renameTarget && (<Modal title="Rename document" onClose={() => setRenameTarget(null)}>
          <form className="stack" onSubmit={(e) => {
                e.preventDefault();
                const trimmed = renameValue.trim();
                if (!trimmed) {
                    setRenameError('Please enter a document name.');
                    return;
                }
                renameDocument(renameTarget.course.id, renameTarget.doc.id, trimmed);
                setRenameTarget(null);
                setLocalNotice(`Renamed document to "${trimmed}".`);
            }}>
            <label className="label">
              Document title
              <input className="field" value={renameValue} onChange={(e) => {
                setRenameValue(e.target.value);
                if (renameError)
                    setRenameError('');
            }} autoFocus/>
            </label>
            {renameError && (<p role="alert" className="field-error">
                {renameError}
              </p>)}
            <div className="between">
              <button type="button" className="button secondary" onClick={() => setRenameTarget(null)}>
                Cancel
              </button>
              <button type="submit" className="button">
                Save title
              </button>
            </div>
          </form>
        </Modal>)}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (<Modal title="Delete document?" onClose={() => setDeleteTarget(null)}>
          <p className="small muted">
            Remove <strong>{deleteTarget.doc.name}</strong> from{' '}
            <strong>{deleteTarget.course.name}</strong>?
          </p>
          <div className="between" style={{ marginTop: 8 }}>
            <button type="button" className="button secondary" onClick={() => setDeleteTarget(null)}>
              Cancel
            </button>
            <button type="button" className="button" style={{ background: 'var(--red)' }} onClick={() => {
                const deletedName = deleteTarget.doc.name;
                removeDocument(deleteTarget.course.id, deleteTarget.doc.id);
                setDeleteTarget(null);
                setLocalNotice(`Removed "${deletedName}" from local library.`);
            }}>
              <Trash2 size={15}/> Delete document
            </button>
          </div>
        </Modal>)}
    </div>);
}
export function DocumentReader({ docId, courseId, }) {
    const { courses, courseContents, hydrated } = useAppState();
    let decodedId = docId;
    try {
        decodedId = decodeURIComponent(docId);
    }
    catch {
        decodedId = docId;
    }
    let resolved = null;
    if (courseId) {
        const course = courses.find((c) => c.id === courseId);
        const doc = courseContents[courseId]?.documents.find((d) => d.id === decodedId);
        if (course && doc)
            resolved = { course, doc };
    }
    else {
        for (const course of courses) {
            const doc = courseContents[course.id]?.documents.find((d) => d.id === decodedId);
            if (doc) {
                resolved = { course, doc };
                break;
            }
        }
    }
    if (!resolved) {
        if (!hydrated) {
            return (<div className="card panel">
          <span className="small muted">Loading document...</span>
        </div>);
        }
        return (<NotFoundCard title="Document not found" description="That document is not in your local library." ctaHref={courseId ? `/courses/${courseId}/documents` : '/documents'} ctaLabel="Back to Document Library"/>);
    }
    const { course, doc } = resolved;
    const backHref = courseId ? `/courses/${course.id}/documents` : '/documents';
    const tutorHref = `/courses/${course.id}/tutor?doc=${encodeURIComponent(doc.id)}`;
    return (<div className="reveal">
      {!courseId && (<Link to={backHref} className="row small muted" style={{ marginBottom: 14 }}>
          <ArrowLeft size={14}/> Back to Document Library
        </Link>)}

      <PageHeader title={doc.name} description={`${course.name} · ${doc.type} · ${doc.size} · Added ${doc.date}`} action={<div className="row" style={{ flexWrap: 'wrap' }}>
            <span className={`pill ${docStatusClass(doc.status)}`}>{doc.status}</span>
            <Link to={backHref} className="button secondary small-button">
              <ArrowLeft size={14}/> Library
            </Link>
          </div>}/>

      <div className="card chat-layout" style={{ minHeight: 360 }}>
        {/* Study Actions Sidebar */}
        <aside className="chat-side stack" style={{ justifyContent: 'flex-start', gap: 18 }}>
          <div>
            <div className="nav-label" style={{ paddingLeft: 0 }}>
              Document info
            </div>
            <p className="tiny muted">Course: {course.name}</p>
            <p className="tiny muted">Type: {doc.type}</p>
            <p className="tiny muted">Size: {doc.size}</p>
          </div>

          <div>
            <div className="nav-label" style={{ paddingLeft: 0 }}>
              Study actions
            </div>
            <Link to={tutorHref} className="side-link">
              <MessageCircle size={15}/> Ask MissTea about note
            </Link>
            <Link to={`/courses/${course.id}/quizzes?create=1&doc=${encodeURIComponent(doc.id)}`} className="side-link">
              <Target size={15}/> Create quiz
            </Link>
            <Link to={`/courses/${course.id}/flashcards?create=1&doc=${encodeURIComponent(doc.id)}`} className="side-link">
              <Layers3 size={15}/> Create flashcards
            </Link>
          </div>
        </aside>

        {/* Honest Unconnected Reader Area */}
        <div className="chat-main" style={{ justifyContent: 'center' }}>
          <div className="empty stack" style={{ alignItems: 'center', margin: 'auto' }}>
            <FileText size={32} style={{ color: 'var(--primary)' }}/>
            <strong>Document viewer &amp; summary not connected yet</strong>
            <p className="small muted" style={{ maxWidth: 460 }}>
              File upload, PDF text extraction, and AI summary generation require a connected
              backend service. Your local file metadata for &ldquo;{doc.name}&rdquo; is saved, and
              you can launch quizzes, flashcards, or MissTea workspace directly.
            </p>
            <div className="row" style={{ flexWrap: 'wrap', justifyContent: 'center' }}>
              <Link to={tutorHref} className="button small-button">
                Open MissTea <ArrowRight size={14}/>
              </Link>
              <Link to={`/courses/${course.id}/quizzes?create=1&doc=${encodeURIComponent(doc.id)}`} className="button secondary small-button">
                Create manual quiz
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>);
}
