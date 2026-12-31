import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { ArrowRight, BookOpen, BrainCircuit, Compass, ChevronDown, FileText, Layers3, LayoutDashboard, LogOut, Menu, MessageCircle, Search, Sparkles, Target, UserRound, X, Zap, } from 'lucide-react';
import { Dropdown, DropdownItem, DropdownSeparator } from '@/components/ui/dropdown';
import { clearInMemoryWorkspaceCache } from './app-state';
import { useAuth } from './auth-context';
import { Brand } from './shared';
const workflowSteps = [
    {
        icon: FileText,
        step: 'Step 01 · Upload',
        title: 'Bring your own study material',
        desc: 'Organize lecture PDFs, slides, and personal notes inside structured course libraries instead of scattered folders.',
    },
    {
        icon: MessageCircle,
        step: 'Step 02 · Understand',
        title: 'Explore summaries & MissT Tutor answers',
        desc: 'Read structured section summaries and ask MissT Tutor questions grounded directly in your selected course documents.',
    },
    {
        icon: Layers3,
        step: 'Step 03 · Practice',
        title: 'Learn using quizzes & flashcards',
        desc: 'Move from passive reading to active recall with course quizzes, answer reviews, and focused flashcard decks.',
    },
    {
        icon: LayoutDashboard,
        step: 'Step 04 · Review',
        title: 'Track sessions from your dashboard',
        desc: 'See all saved study sessions, uploaded PDFs, quizzes, and flashcard decks in one clean overview.',
    },
    {
        icon: Sparkles,
        step: 'Step 05 · Improve',
        title: 'Strengthen weak concepts',
        desc: 'Revisit quiz explanations and flip through flashcards until difficult concepts stick.',
    },
];
const featureCategories = [
    {
        heading: 'Document understanding',
        items: [
            {
                icon: FileText,
                eyebrow: 'Material organization',
                title: 'Course Document Library & Reader',
                desc: 'Group notes and PDFs per course with clean status tracking and distraction-free reading layouts.',
            },
            {
                icon: BookOpen,
                eyebrow: 'Comprehension',
                title: 'Smart Summaries',
                desc: 'Scan structured chapter overviews, topic sections, key concepts, and source page anchors.',
            },
        ],
    },
    {
        heading: 'AI tutoring',
        items: [
            {
                icon: MessageCircle,
                eyebrow: 'Grounded explanations',
                title: 'MissT Tutor Document Assistant',
                desc: 'Ask questions within selected course files and inspect source citation cards and page references.',
            },
            {
                icon: Sparkles,
                eyebrow: 'Guided clarity',
                title: 'Starter Prompts & Context Scope',
                desc: 'Explore concepts step by step with explicit source-missing fallback states when material is absent.',
            },
        ],
    },
    {
        heading: 'Assessment and practice',
        items: [
            {
                icon: Target,
                eyebrow: 'Self-testing',
                title: 'Quizzes & Answer Review',
                desc: 'Take topic quizzes with question progress indicators and detailed post-attempt explanations.',
            },
            {
                icon: Layers3,
                eyebrow: 'Active recall',
                title: 'Smart Flashcards',
                desc: 'Reinforce definitions, key formulas, and exam arguments across course-specific flashcard decks.',
            },
        ],
    },
];
const aboutPrinciples = [
    {
        icon: BrainCircuit,
        eyebrow: 'Course-grounded clarity',
        title: 'Anchored in what you study',
        desc: 'Students prepare for real syllabi and exams. StudyHelp keeps summaries, quizzes, and MissT Tutor anchored inside your uploaded material.',
    },
    {
        icon: Compass,
        eyebrow: 'One connected loop',
        title: 'Upload → Understand → Practice → Evaluate → Improve',
        desc: 'Reading, asking questions, practising recall, and checking weak spots belong in one continuous workspace.',
    },
    {
        icon: Zap,
        eyebrow: 'Transparent guidance',
        title: 'Evidence over guesswork',
        desc: 'Weak-topic indicators highlight concrete quiz accuracy and flashcard mastery signals rather than guesswork.',
    },
];
export function MarketingNav() {
    const { pathname: path } = useLocation();
    const navigate = useNavigate();
    const { status, user, logout } = useAuth();
    const [open, setOpen] = useState(false);

    const isLoading = status === 'loading';
    const isAuthenticated = status === 'authenticated';
    const displayName = user?.name?.trim?.() || 'Account';
    const initial = displayName[0]?.toUpperCase() || 'S';

    async function handleLogout() {
        const currentUserId = user?.id;
        setOpen(false);
        await logout();
        clearInMemoryWorkspaceCache(currentUserId);
        navigate('/', { replace: true });
    }

    useEffect(() => {
        if (!open)
            return;
        function onKeyDown(e) {
            if (e.key === 'Escape')
                setOpen(false);
        }
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [open]);
    return (<header className="marketing-nav">
      <div className="nav-inner">
        <Link to="/" onClick={() => setOpen(false)}>
          <Brand />
        </Link>
        <nav className="nav-links" aria-label="Main navigation">
          <Link to="/features" className={path === '/features' ? 'active' : ''}>
            Features
          </Link>
          <Link to="/how-it-works" className={path === '/how-it-works' ? 'active' : ''}>
            How it works
          </Link>
          <Link to="/about" className={path === '/about' ? 'active' : ''}>
            About
          </Link>
        </nav>
        <div className="row">
          <div className="row marketing-desktop-actions">
            {isLoading ? (<span className="pill" role="status" aria-live="polite">
                Checking session...
              </span>) : isAuthenticated ? (<>
                <Link className="button small-button" to="/dashboard">
                  Go to Dashboard <ArrowRight size={14}/>
                </Link>
                <Dropdown direction="down" align="right" ariaLabel="Account menu" trigger={({ open: menuOpen, toggle }) => (<button type="button" className="button secondary small-button" aria-expanded={menuOpen} aria-haspopup="menu" onClick={toggle}>
                      <span className="avatar" style={{ width: 22, height: 22, fontSize: 11 }}>
                        {initial}
                      </span>
                      <span>{displayName}</span>
                      <ChevronDown size={14}/>
                    </button>)}>
                  {(close) => (<>
                      <DropdownItem href="/dashboard" icon={<LayoutDashboard size={14}/>} onClick={close}>
                        Dashboard
                      </DropdownItem>
                      <DropdownItem href="/settings/profile" icon={<UserRound size={14}/>} onClick={close}>
                        Profile Settings
                      </DropdownItem>
                      <DropdownSeparator />
                      <DropdownItem icon={<LogOut size={14}/>} onClick={() => {
                    close();
                    handleLogout();
                }}>
                        Log out
                      </DropdownItem>
                    </>)}
                </Dropdown>
              </>) : (<>
                <Link className="button ghost small-button" to="/login">
                  Log in
                </Link>
                <Link className="button small-button" to="/signup">
                  Get started <ArrowRight size={14}/>
                </Link>
              </>)}
          </div>
          <button type="button" className="icon-button mobile-only" aria-expanded={open} aria-label={open ? 'Close navigation menu' : 'Open navigation menu'} onClick={() => setOpen((prev) => !prev)}>
            {open ? <X size={18}/> : <Menu size={18}/>}
          </button>
        </div>
      </div>
      {open && (<nav className="marketing-mobile-nav open" aria-label="Mobile navigation">
          <Link to="/features" onClick={() => setOpen(false)}>
            Features
          </Link>
          <Link to="/how-it-works" onClick={() => setOpen(false)}>
            How it works
          </Link>
          <Link to="/about" onClick={() => setOpen(false)}>
            About
          </Link>
          {isLoading ? (<span className="small muted" style={{ padding: '10px 8px' }} role="status" aria-live="polite">
              Checking session...
            </span>) : isAuthenticated ? (<>
              <Link to="/dashboard" onClick={() => setOpen(false)}>
                Go to Dashboard
              </Link>
              <Link to="/settings/profile" onClick={() => setOpen(false)}>
                Profile Settings
              </Link>
              <button type="button" onClick={handleLogout}>
                Log out
              </button>
            </>) : (<>
              <Link to="/login" onClick={() => setOpen(false)}>
                Log in
              </Link>
              <Link to="/signup" onClick={() => setOpen(false)}>
                Get started
              </Link>
            </>)}
        </nav>)}
    </header>);
}
export function Footer() {
    const { status } = useAuth();
    const isAuthenticated = status === 'authenticated';
    return (<footer className="footer">
      <div className="marketing-inner between" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div className="stack" style={{ gap: 10 }}>
          <Brand />
          <span className="muted small">Upload → Understand → Practice → Evaluate → Improve.</span>
        </div>
        <div className="row muted small" style={{ gap: 25, flexWrap: 'wrap' }}>
          <Link to="/features">Features</Link>
          <Link to="/how-it-works">How it works</Link>
          <Link to="/about">About</Link>
          {status === 'loading' ? null : isAuthenticated ? (<Link to="/dashboard">Dashboard</Link>) : (<Link to="/login">Log in</Link>)}
          <span>© 2026 StudyHelp</span>
        </div>
      </div>
    </footer>);
}
export function MarketingPage({ page }) {
    const isFeatures = page === 'features';
    const isHow = page === 'how-it-works';
    const isAbout = page === 'about';
    return (<>
      <MarketingNav />
      <main>
        <section className="marketing-section">
          <div className="marketing-inner">
            <div className="section-heading">
              <span className="eyebrow">
                {isHow
            ? 'Upload → Understand → Practice → Evaluate → Improve'
            : isAbout
                ? 'Our purpose & mission'
                : 'The StudyHelp toolkit'}
              </span>
              <h2>
                {isHow
            ? 'Five connected stages from uploaded notes to deeper understanding.'
            : isAbout
                ? 'Designed around genuine comprehension, not scattered guesswork.'
                : 'Everything you need across understanding, practice, and evaluation.'}
              </h2>
              <p>
                {isAbout
            ? 'StudyHelp brings your study documents, MissT Tutor workspace, quizzes, flashcards, and learning progress into one cohesive academic flow.'
            : isHow
                ? 'Walk through how each stage of StudyHelp builds directly on your own course materials and learning evidence.'
                : 'Explore StudyHelp capabilities grouped across document organization, MissT Tutor document Q&A, active assessment, and progress.'}
              </p>
              <Link to="/dashboard" className="button" style={{ marginTop: 24 }}>
                Explore the demo <ArrowRight size={15}/>
              </Link>
            </div>

            {isFeatures && (<div className="stack" style={{ gap: 48, marginTop: 55 }}>
                {featureCategories.map((category) => (<div key={category.heading}>
                    <div className="between" style={{ marginBottom: 18 }}>
                      <h3 style={{ fontSize: 22 }}>{category.heading}</h3>
                    </div>
                    <div className="grid grid-2">
                      {category.items.map(({ icon: Icon, eyebrow, title, desc }) => (<article className="card feature-card" key={title}>
                          <div className="feature-icon">
                            <Icon size={20}/>
                          </div>
                          <span className="eyebrow">{eyebrow}</span>
                          <h3 style={{ marginTop: 10 }}>{title}</h3>
                          <p>{desc}</p>
                        </article>))}
                    </div>
                  </div>))}
              </div>)}

            {isHow && (<div className="grid grid-3" style={{ marginTop: 50 }}>
                {workflowSteps.map(({ icon: Icon, step, title, desc }) => (<article className="card feature-card" key={step}>
                    <div className="feature-icon">
                      <Icon size={20}/>
                    </div>
                    <span className="pill">{step}</span>
                    <h3 style={{ marginTop: 16 }}>{title}</h3>
                    <p>{desc}</p>
                  </article>))}
              </div>)}

            {isAbout && (<>
                <div className="grid grid-3" style={{ marginTop: 50 }}>
                  {aboutPrinciples.map(({ icon: Icon, eyebrow, title, desc }) => (<article className="card feature-card" key={title}>
                      <div className="feature-icon">
                        <Icon size={20}/>
                      </div>
                      <span className="eyebrow">{eyebrow}</span>
                      <h3 style={{ marginTop: 10 }}>{title}</h3>
                      <p>{desc}</p>
                    </article>))}
                </div>

                <div className="card panel between" style={{ marginTop: 42, flexWrap: 'wrap', gap: 20 }}>
                  <div className="stack" style={{ gap: 6, maxWidth: 640 }}>
                    <span className="eyebrow">Document-Grounded Learning</span>
                    <h3 style={{ fontSize: 19 }}>About MissT Tutor &amp; Your Uploaded Material</h3>
                    <p className="muted small">
                      StudyHelp indexes your uploaded PDFs so MissT Tutor answers, AI Notes,
                      quizzes, and flashcards stay anchored to your own study documents with page
                      citations wherever evidence is found.
                    </p>
                  </div>
                  <div className="row" style={{ flexWrap: 'wrap' }}>
                    <Link to="/features" className="button secondary">
                      <Search size={15}/> View Features
                    </Link>
                    <Link to="/how-it-works" className="button">
                      How It Works <ArrowRight size={15}/>
                    </Link>
                  </div>
                </div>
              </>)}
          </div>
        </section>
      </main>
      <Footer />
    </>);
}
