import { Link, useNavigate } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion, useScroll, useTransform } from 'framer-motion';
import { ArrowDown, ArrowRight, ArrowUpRight, BookOpen, Check, CheckCircle2, ChevronDown, Compass, FileText, GraduationCap, Layers3, LayoutDashboard, LogOut, Menu, MessageCircle, Play, Plus, Sparkles, Target, TrendingUp, UserRound, X, Zap, } from 'lucide-react';
import { Dropdown, DropdownItem, DropdownSeparator } from '@/components/ui/dropdown';
import { clearInMemoryWorkspaceCache } from './app-state';
import { useAuth } from './auth-context';
const tools = [
    { id: 'tutor', label: 'MissT Tutor', icon: MessageCircle },
    { id: 'quiz', label: 'Quizzes', icon: Target },
    { id: 'cards', label: 'Flashcards', icon: Layers3 },
    { id: 'insights', label: 'Insights', icon: TrendingUp },
];
const rise = { hidden: { opacity: 0, y: 28 }, visible: { opacity: 1, y: 0 } };
function Logo() {
    return (<Link to="/" className="nw-logo" aria-label="StudyHelp home">
      <span className="nw-logo-mark">
        <GraduationCap size={19} strokeWidth={2.1}/>
      </span>
      <span>
        study<span className="nw-logo-ai">help</span>
      </span>
    </Link>);
}
function Header() {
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
    return (<header className="nw-header">
      <div className="nw-nav">
        <Logo />
        <nav className="nw-nav-links" aria-label="Main navigation">
          <Link to="/features">Features</Link>
          <Link to="/how-it-works">How it works</Link>
          <Link to="/about">About</Link>
        </nav>
        <div className="nw-nav-actions">
          {isLoading ? (<span className="nw-auth-loading" role="status" aria-live="polite">
              Checking session...
            </span>) : isAuthenticated ? (<>
              <Link to="/dashboard" className="nw-button nw-button-light nw-nav-cta">
                Go to Dashboard <ArrowUpRight size={15}/>
              </Link>
              <div className="nw-auth-dropdown">
                <Dropdown direction="down" align="right" ariaLabel="Account menu" trigger={({ open: menuOpen, toggle }) => (<button type="button" className="nw-avatar-trigger" aria-expanded={menuOpen} aria-haspopup="menu" onClick={toggle}>
                      <span className="nw-avatar-badge">{initial}</span>
                      <span className="nw-avatar-name">{displayName}</span>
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
              </div>
            </>) : (<>
              <Link to="/login" className="nw-login">
                Log in
              </Link>
              <Link to="/signup" className="nw-button nw-button-light nw-nav-cta">
                Get started <ArrowUpRight size={15}/>
              </Link>
            </>)}
          <button type="button" className="nw-menu-toggle" aria-expanded={open} aria-label={open ? 'Close navigation' : 'Open navigation'} onClick={() => setOpen(!open)}>
            {open ? <X size={22}/> : <Menu size={22}/>}
          </button>
        </div>
      </div>
      {open && (<nav className="nw-mobile-nav" aria-label="Mobile navigation">
          <Link to="/features" onClick={() => setOpen(false)}>
            Features
          </Link>
          <Link to="/how-it-works" onClick={() => setOpen(false)}>
            How it works
          </Link>
          <Link to="/about" onClick={() => setOpen(false)}>
            About
          </Link>
          {isLoading ? (<span className="nw-mobile-status" role="status" aria-live="polite">
              Checking session...
            </span>) : isAuthenticated ? (<>
              <Link to="/dashboard" onClick={() => setOpen(false)}>
                Go to Dashboard <ArrowRight size={15}/>
              </Link>
              <Link to="/settings/profile" onClick={() => setOpen(false)}>
                Profile Settings <ArrowRight size={15}/>
              </Link>
              <button type="button" onClick={handleLogout}>
                <span>Log out</span>
                <LogOut size={15}/>
              </button>
            </>) : (<>
              <Link to="/login" onClick={() => setOpen(false)}>
                Log in
              </Link>
              <Link to="/signup" onClick={() => setOpen(false)}>
                Get started <ArrowRight size={15}/>
              </Link>
            </>)}
        </nav>)}
    </header>);
}
function TutorPreview() {
    return (<div className="nw-tutor">
      <div className="nw-chat-user">
        Explain neural networks simply <span>↗</span>
      </div>
      <div className="nw-chat-answer">
        <span className="nw-spark">
          <Sparkles size={15}/>
        </span>
        <div>
          <div className="nw-answer-label">
            MISST TUTOR <span>·</span> DOCUMENT-GROUNDED ASSISTANT
          </div>
          <p>Think of a neural network like a team of tiny decision-makers.</p>
          <p>
            Each layer finds patterns and passes what it learns to the next, grounded in your
            lecture notes.
          </p>
          <div className="nw-source">
            <BookOpen size={13}/> Based on your notes · p. 14 <ArrowUpRight size={12}/>
          </div>
        </div>
      </div>
      <div className="nw-chat-input">
        Ask MissT Tutor a follow-up question...{' '}
        <span>
          <ArrowUpRight size={14}/>
        </span>
      </div>
    </div>);
}
function QuizPreview() {
    const [answer, setAnswer] = useState(null);
    return (<div className="nw-quiz">
      <div className="nw-mini-label">
        QUICK CHECK <span>QUESTION 01 / 05</span>
      </div>
      <h3>What is the main role of a neural network layer?</h3>
      <div className="nw-options">
        {[
            'Store every piece of data',
            'Find and pass on patterns',
            'Replace the input data',
        ].map((option, i) => (<button key={option} type="button" className={answer === option ? 'selected' : ''} onClick={() => setAnswer(option)}>
            <span>{String.fromCharCode(65 + i)}</span>
            {option}
            {answer === option && <Check size={15}/>}
          </button>))}
      </div>
      <div className="nw-answer-feedback" aria-live="polite">
        {answer
            ? answer === 'Find and pass on patterns'
                ? 'Exactly right. Sample feedback shown.'
                : 'Not quite. Try another option.'
            : 'Choose an answer to preview feedback.'}
      </div>
    </div>);
}
function CardsPreview() {
    const [flipped, setFlipped] = useState(false);
    return (<div className="nw-flash">
      <div className="nw-mini-label">
        ACTIVE RECALL <span>CARD 01 / 12</span>
      </div>
      <button type="button" onClick={() => setFlipped(!flipped)} className="nw-flash-card" aria-label="Flip flashcard">
        <span>{flipped ? 'THE ANSWER' : 'THE QUESTION'}</span>
        <strong>
          {flipped
            ? 'A model inspired by the brain that learns patterns from data.'
            : 'What is a neural network?'}
        </strong>
        <small>Click to {flipped ? 'see question' : 'reveal answer'} ↗</small>
      </button>
      <div className="nw-flash-foot">
        <span>← Previous</span>
        <span>Next card →</span>
      </div>
    </div>);
}
function InsightsPreview() {
    return (<div className="nw-insights">
      <div className="nw-mini-label">
        SAMPLE MOMENTUM{' '}
        <span>
          ILLUSTRATIVE <ChevronDown size={12}/>
        </span>
      </div>
      <div className="nw-insights-top">
        <div>
          <span>Illustrative study log</span>
          <strong>
            8.5 <small>hours</small>
          </strong>
        </div>
        <span className="nw-insights-badge">
          <TrendingUp size={13}/> Review queued
        </span>
      </div>
      <div className="nw-chart">
        {[38, 60, 48, 77, 57, 92, 70].map((height, i) => (<div className="nw-chart-col" key={i}>
            <motion.span initial={{ scaleY: 0 }} animate={{ scaleY: 1 }} transition={{ duration: 0.8, delay: i * 0.07 }} style={{ height: `${height}%` }}/>
            <small>{['M', 'T', 'W', 'T', 'F', 'S', 'S'][i]}</small>
          </div>))}
      </div>
    </div>);
}
function ProductWindow() {
    const [active, setActive] = useState('tutor');
    return (<div className="nw-product-window">
      <div className="nw-product-top">
        <div className="nw-window-dots">
          <i />
          <i />
          <i />
        </div>
        <span>STUDYHELP WORKSPACE</span>
        <span className="nw-live">
          <i /> UI PREVIEW
        </span>
      </div>
      <div className="nw-product-body">
        <aside className="nw-product-side">
          <div className="nw-side-title">
            <span className="nw-side-logo">
              <GraduationCap size={15}/>
            </span>{' '}
            study<span>help</span>
          </div>
          <div className="nw-side-caption">YOUR WORKSPACE</div>
          {tools.map(({ id, label, icon: Icon }) => (<button key={id} type="button" className={active === id ? 'active' : ''} onClick={() => setActive(id)}>
              <Icon size={15}/>
              {label}
            </button>))}
          <div className="nw-side-bottom">
            <span>A</span>
            <div>
              <strong>Student Preview</strong>
              <small>Illustrative UI</small>
            </div>
          </div>
        </aside>
        <div className="nw-product-main">
          <div className="nw-product-heading">
            <div>
              <div className="nw-breadcrumb">
                STUDYHELP <span>/</span> {tools.find((t) => t.id === active)?.label.toUpperCase()}
              </div>
              <h3>
                {active === 'tutor'
            ? 'Meet MissT Tutor'
            : active === 'quiz'
                ? 'Practice makes progress'
                : active === 'cards'
                    ? 'Make it stick'
                    : 'Evaluate & improve'}
              </h3>
              <p>
                {active === 'tutor'
            ? 'Document-grounded explanations from your notes.'
            : active === 'quiz'
                ? 'Focused practice checks mapped to course topics.'
                : active === 'cards'
                    ? 'Active recall decks built for steady retention.'
                    : 'Illustrative topic mastery and quiz trends.'}
              </p>
            </div>
            <span className="nw-product-avatar">A</span>
          </div>
          <div className="nw-product-content">
            <AnimatePresence mode="wait">
              <motion.div key={active} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.22 }}>
                {active === 'tutor' ? (<TutorPreview />) : active === 'quiz' ? (<QuizPreview />) : active === 'cards' ? (<CardsPreview />) : (<InsightsPreview />)}
              </motion.div>
            </AnimatePresence>
          </div>
          <div className="nw-product-tabs" aria-label="Product previews">
            {tools.map(({ id, label }) => (<button key={id} type="button" onClick={() => setActive(id)} aria-pressed={active === id} className={active === id ? 'active' : ''}>
                {label}
              </button>))}
          </div>
        </div>
      </div>
    </div>);
}
function Hero() {
    const { status } = useAuth();
    const ref = useRef(null);
    const reduce = useReducedMotion();
    const { scrollYProgress } = useScroll({ target: ref, offset: ['start start', 'end start'] });
    const y = useTransform(scrollYProgress, [0, 1], [0, reduce ? 0 : 90]);
    return (<section className="nw-hero" ref={ref}>
      <div className="nw-hero-grid"/>
      <div className="nw-container nw-hero-inner">
        <motion.div className="nw-hero-copy" initial="hidden" animate="visible" variants={{ visible: { transition: { staggerChildren: 0.11 } } }}>
          <motion.div variants={rise} className="nw-kicker">
            <span>
              <Sparkles size={13}/>
            </span>{' '}
            YOUR STUDY MATERIAL, GUIDED BY MISST TUTOR <ArrowUpRight size={13}/>
          </motion.div>
          <motion.h1 variants={rise}>
            Your notes.
            <br />
            <span>Real</span> <em>understanding.</em>
          </motion.h1>
          <motion.p variants={rise}>
            Upload your notes and PDFs, organize course materials, practice with quizzes and
            flashcards, and spot weak topics early.
          </motion.p>
          <motion.div variants={rise} className="nw-hero-actions">
            {status === 'loading' ? (<span className="nw-button nw-button-primary" style={{ opacity: 0.78, cursor: 'default' }} role="status" aria-live="polite">
                Checking session...
              </span>) : status === 'authenticated' ? (<Link to="/dashboard" className="nw-button nw-button-primary">
                Go to Dashboard <ArrowUpRight size={17}/>
              </Link>) : (<Link to="/signup" className="nw-button nw-button-primary">
                Get started <ArrowUpRight size={17}/>
              </Link>)}
            <a href="#how-it-works" className="nw-play-link">
              <span>
                <Play size={13} fill="currentColor"/>
              </span>{' '}
              Explore how it works
            </a>
          </motion.div>
          <motion.div variants={rise} className="nw-hero-caption">
            <span className="nw-caption-line"/> UPLOAD · UNDERSTAND · PRACTICE · EVALUATE · IMPROVE
          </motion.div>
        </motion.div>

        <motion.div className="nw-hero-art" style={{ y }} initial={{ opacity: 0, x: 35 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.9, delay: 0.25, ease: 'easeOut' }}>
          <div className="nw-art-orbit nw-orbit-one"/>
          <div className="nw-art-orbit nw-orbit-two"/>
          <motion.div className="nw-floating-tag nw-floating-top" animate={reduce ? {} : { y: [0, -8, 0] }} transition={{ duration: 5, repeat: Infinity, ease: 'easeInOut' }}>
            <span>
              <Sparkles size={17}/>
            </span>
            <div>
              <strong>Ask MissT Tutor</strong>
              <small>grounded in your course pages</small>
            </div>
            <ArrowUpRight size={14}/>
          </motion.div>
          <ProductWindow />
          <motion.div className="nw-floating-tag nw-floating-bottom" animate={reduce ? {} : { y: [0, 8, 0] }} transition={{ duration: 5.5, repeat: Infinity, ease: 'easeInOut' }}>
            <span>
              <Zap size={17}/>
            </span>
            <div>
              <strong>Weak topic insights</strong>
              <small>gaps surfaced clearly</small>
            </div>
            <span className="nw-mini-bars">
              <i />
              <i />
              <i />
              <i />
            </span>
          </motion.div>
          <div className="nw-art-cross">✳</div>
        </motion.div>
      </div>
      <div className="nw-hero-bottom nw-container">
        <span>TURN YOUR STUDY MATERIAL INTO YOUR PERSONAL LEARNING JOURNEY</span>
        <a href="#toolkit">
          SCROLL TO EXPLORE <ArrowDown size={14}/>
        </a>
        <span>01 — 05</span>
      </div>
    </section>);
}
function SectionIntro({ eyebrow, title, children, }) {
    return (<motion.div className="nw-section-intro" initial="hidden" whileInView="visible" viewport={{ once: true, amount: 0.3 }} variants={rise} transition={{ duration: 0.7 }}>
      <span className="nw-eyebrow">
        <span /> {eyebrow}
      </span>
      <div className="nw-intro-row">
        <h2>{title}</h2>
        <p>{children}</p>
      </div>
    </motion.div>);
}
function Toolkit() {
    return (<section className="nw-toolkit nw-section" id="toolkit">
      <div className="nw-container">
        <SectionIntro eyebrow="THE STUDYHELP TOOLKIT" title={<>
              Stop juggling tabs.
              <br />
              <em>Connect</em> your study flow.
            </>}>
          Instead of scattered PDFs, random search tabs, manual summaries, and guesswork, StudyHelp
          brings your library, MissT Tutor document Q&A, practice, and progress together.
        </SectionIntro>

        <div className="nw-feature-grid">
          <motion.article className="nw-feature nw-feature-tutor" initial={{ opacity: 0, y: 35 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.2 }} transition={{ duration: 0.7 }}>
            <div className="nw-feature-copy">
              <span className="nw-feature-icon">
                <Sparkles size={19}/>
              </span>
              <span className="nw-feature-index">01 / MISST TUTOR DOCUMENT ASSISTANT</span>
              <h3>
                Curiosity, meet
                <br />
                MissT Tutor.
              </h3>
              <p>
                Explore clear explanations anchored in your selected documents with source
                citations and page references.
              </p>
              <Link to="/tutor">
                Meet MissT Tutor <ArrowUpRight size={16}/>
              </Link>
            </div>
            <div className="nw-feature-visual">
              <div className="nw-feature-chat">
                <div className="nw-chat-question">
                  Can you make this simpler? <span>↗</span>
                </div>
                <div className="nw-chat-response">
                  <span>
                    <Sparkles size={14}/>
                  </span>
                  <p>Of course. Let&apos;s break down Lecture 04 (p. 12) together.</p>
                </div>
                <div className="nw-typing">
                  <i />
                  <i />
                  <i />
                </div>
              </div>
              <span className="nw-feature-star">✳</span>
            </div>
          </motion.article>

          <motion.article className="nw-feature nw-feature-quiz" initial={{ opacity: 0, y: 35 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.2 }} transition={{ duration: 0.7, delay: 0.1 }}>
            <div className="nw-feature-copy">
              <span className="nw-feature-icon">
                <Target size={19}/>
              </span>
              <span className="nw-feature-index">02 / PRACTICE QUIZZES</span>
              <h3>
                Know what
                <br />
                you know.
              </h3>
              <p>
                Put concepts to the test with structured quizzes, question progress, and clear
                post-attempt answer reviews.
              </p>
              <Link to="/quizzes">
                Try practice quizzes <ArrowUpRight size={16}/>
              </Link>
            </div>
            <div className="nw-quiz-art">
              <span>QUICK CHECK</span>
              <strong>
                Ready for your
                <br />
                next concept check?
              </strong>
              <div>
                <CheckCircle2 size={16}/> Review missed concepts
              </div>
              <div>
                <span className="nw-empty-circle"/> Explain why it works
              </div>
            </div>
          </motion.article>

          <motion.article className="nw-feature nw-feature-flash" initial={{ opacity: 0, y: 35 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.2 }} transition={{ duration: 0.7 }}>
            <div className="nw-feature-copy">
              <span className="nw-feature-icon">
                <Layers3 size={19}/>
              </span>
              <span className="nw-feature-index">03 / SMART FLASHCARDS</span>
              <h3>
                Little cards.
                <br />
                Big recall.
              </h3>
              <p>
                Reinforce key definitions, formulas, and arguments directly alongside your course
                documents.
              </p>
              <Link to="/flashcards">
                Flip through flashcards <ArrowUpRight size={16}/>
              </Link>
            </div>
            <div className="nw-card-stack">
              <div className="nw-stack-back"/>
              <div className="nw-stack-front">
                <span>CONCEPT 01</span>
                <strong>
                  What makes
                  <br />
                  an idea stick?
                </strong>
                <small>ACTIVE RECALL ↗</small>
              </div>
            </div>
          </motion.article>

          <motion.article className="nw-feature nw-feature-analytics" initial={{ opacity: 0, y: 35 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.2 }} transition={{ duration: 0.7, delay: 0.1 }}>
            <div className="nw-feature-copy">
              <span className="nw-feature-icon">
                <TrendingUp size={19}/>
              </span>
              <span className="nw-feature-index">04 / DASHBOARD &amp; STUDY HUB</span>
              <h3>
                Everything saved
                <br />
                in one hub.
              </h3>
              <p>
                Track active study sessions, uploaded PDFs, generated quizzes, and flashcard decks
                from one clean dashboard.
              </p>
              <Link to="/dashboard">
                Open your dashboard <ArrowUpRight size={16}/>
              </Link>
            </div>
            <div className="nw-analytics-art">
              <div>
                <span>STUDY OVERVIEW</span>
                <TrendingUp size={17}/>
              </div>
              <strong>
                Sessions ready<span> ↗</span>
              </strong>
              <div className="nw-analytics-bars">
                {[30, 48, 39, 65, 56, 83, 72, 100].map((n, i) => (<motion.i key={i} initial={{ scaleY: 0 }} whileInView={{ scaleY: 1 }} viewport={{ once: true }} transition={{ duration: 0.7, delay: i * 0.08 }} style={{ height: `${n}%` }}/>))}
              </div>
              <small>ILLUSTRATIVE TOPIC SIGNALS</small>
            </div>
          </motion.article>

          <motion.article className="nw-feature nw-feature-tutor" initial={{ opacity: 0, y: 35 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.2 }} transition={{ duration: 0.7 }}>
            <div className="nw-feature-copy">
              <span className="nw-feature-icon">
                <FileText size={19}/>
              </span>
              <span className="nw-feature-index">05 / LIBRARY &amp; SUMMARIES</span>
              <h3>
                Reading, cleanly
                <br />
                organized.
              </h3>
              <p>
                Keep course PDFs inside one Document Library and read section-by-section Smart
                Summaries with page anchors.
              </p>
              <Link to="/documents">
                Open document library <ArrowUpRight size={16}/>
              </Link>
            </div>
            <div className="nw-feature-visual">
              <div className="nw-feature-chat">
                <div className="nw-chat-question">
                  Summary · Chapter 4 Overview <span>p. 12</span>
                </div>
                <div className="nw-chat-response">
                  <span>
                    <BookOpen size={14}/>
                  </span>
                  <p>Key points, sections, and citations organized for rapid review.</p>
                </div>
                <div className="nw-typing">
                  <i />
                  <i />
                  <i />
                </div>
              </div>
              <span className="nw-feature-star">✳</span>
            </div>
          </motion.article>
        </div>
      </div>
    </section>);
}
const workflowSteps = [
    {
        n: '01',
        icon: Plus,
        title: 'Upload',
        text: 'Bring your own study material cleanly into dedicated course folders.',
    },
    {
        n: '02',
        icon: Sparkles,
        title: 'Understand',
        text: 'Explore structured summaries and document-grounded answers with MissT Tutor.',
    },
    {
        n: '03',
        icon: Layers3,
        title: 'Practice',
        text: 'Learn actively through course quizzes, answer reviews, and flashcards.',
    },
    {
        n: '04',
        icon: Compass,
        title: 'Evaluate',
        text: 'Understand your learning performance and spot weak topics early.',
    },
    {
        n: '05',
        icon: TrendingUp,
        title: 'Improve',
        text: 'Turn weak concepts into strengths through focused quizzes and flashcards.',
    },
];
function HowItWorks() {
    return (<section className="nw-process nw-section" id="how-it-works">
      <div className="nw-container">
        <SectionIntro eyebrow="UPLOAD → UNDERSTAND → PRACTICE → EVALUATE → IMPROVE" title={<>
              Five connected steps.
              <br />
              <em>One clear study loop.</em>
            </>}>
          Your best study session isn&apos;t about re-reading everything from page one. Each stage
          feeds naturally into what you should focus on next.
        </SectionIntro>
        <div className="nw-process-grid nw-process-grid--five">
          {workflowSteps.map(({ n, icon: Icon, title, text }, i) => (<motion.div className="nw-step" key={n} initial={{ opacity: 0, y: 25 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ duration: 0.6, delay: i * 0.08 }}>
              <div className="nw-step-top">
                <span>{n}</span>
                <Icon size={21}/>
              </div>
              <h3>{title}</h3>
              <p>{text}</p>
            </motion.div>))}
        </div>
      </div>
    </section>);
}
function Closing() {
    return (<section className="nw-closing" id="experience">
      <div className="nw-closing-grid"/>
      <div className="nw-container nw-closing-inner">
        <motion.div initial={{ opacity: 0, y: 30 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ duration: 0.7 }}>
          <span className="nw-eyebrow">
            <span /> READY FOR STUDYHELP
          </span>
          <h2>
            Good things happen
            <br />
            when you <em>get it.</em>
          </h2>
          <p>
            Open StudyHelp to organize uploaded PDFs, chat with MissT Tutor, generate notes, and
            practice with quizzes and flashcards.
          </p>
          <Link to="/dashboard" className="nw-button nw-button-light">
            Explore the demo <ArrowUpRight size={17}/>
          </Link>
        </motion.div>
        <div className="nw-closing-mark" aria-hidden="true">
          ✳
        </div>
      </div>
    </section>);
}
function Footer() {
    const { status } = useAuth();
    const isAuthenticated = status === 'authenticated';
    return (<footer className="nw-footer">
      <div className="nw-container">
        <div className="nw-footer-top">
          <div>
            <Logo />
            <p>
              Upload → Understand → Practice →
              <br />
              Evaluate → Improve.
            </p>
          </div>
          <div className="nw-footer-links">
            <div>
              <span>EXPLORE</span>
              <a href="#toolkit">The toolkit</a>
              <a href="#how-it-works">How it works</a>
              <Link to="/dashboard">
                {isAuthenticated ? 'Go to Dashboard' : 'Open workspace demo'}
              </Link>
            </div>
            <div>
              <span>STUDYHELP</span>
              <Link to="/features">Features</Link>
              <Link to="/how-it-works">5-Step Flow</Link>
              <Link to="/about">About</Link>
              {status === 'loading' ? null : isAuthenticated ? (<Link to="/settings/profile">Profile Settings</Link>) : (<Link to="/login">Log in</Link>)}
            </div>
          </div>
        </div>
        <div className="nw-footer-bottom">
          <span>© 2026 STUDYHELP</span>
          <span>WITH MISST TUTOR · DOCUMENT-GROUNDED LEARNING PLATFORM</span>
          <span>FRONTEND PREVIEW</span>
        </div>
      </div>
    </footer>);
}
export function PremiumLanding() {
    return (<div className="nw-premium">
      <Header />
      <main>
        <Hero />
        <div className="nw-marquee" aria-hidden="true">
          <div>
            {Array.from({ length: 2 }, (_, i) => (<span key={i}>
                UPLOAD YOUR MATERIAL <i>✳</i> UNDERSTAND WITH MISST TUTOR <i>✳</i> PRACTICE ACTIVELY{' '}
                <i>✳</i> EVALUATE WEAK TOPICS <i>✳</i> IMPROVE EVERY SESSION <i>✳</i>
              </span>))}
          </div>
        </div>
        <Toolkit />
        <HowItWorks />
        <Closing />
      </main>
      <Footer />
    </div>);
}
