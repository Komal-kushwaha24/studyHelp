'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { usePathname } from 'next/navigation'
import {
  ArrowRight,
  BookOpen,
  BrainCircuit,
  ChartNoAxesCombined,
  Check,
  ChevronRight,
  Compass,
  FileText,
  Layers3,
  Menu,
  MessageCircle,
  Search,
  Sparkles,
  Target,
  X,
  Zap,
} from 'lucide-react'
import { Brand } from './shared'
import { HeroBook } from './hero-book'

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
    title: 'Explore summaries & MissTea tutoring',
    desc: 'Read structured section summaries and ask MissTea questions grounded directly in your selected course documents.',
  },
  {
    icon: Layers3,
    step: 'Step 03 · Practice',
    title: 'Learn using quizzes & flashcards',
    desc: 'Move from passive reading to active recall with course quizzes, answer reviews, and focused flashcard decks.',
  },
  {
    icon: ChartNoAxesCombined,
    step: 'Step 04 · Evaluate',
    title: 'Understand your learning performance',
    desc: 'See course progress and topic-level comprehension clearly so fragile concepts stand out early.',
  },
  {
    icon: Sparkles,
    step: 'Step 05 · Improve',
    title: 'Strengthen weak concepts',
    desc: 'Focus extra practice quizzes and flashcards on weaker topics highlighted by your analytics.',
  },
]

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
        title: 'MissTea AI Tutor',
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
  {
    heading: 'Learning analytics',
    items: [
      {
        icon: ChartNoAxesCombined,
        eyebrow: 'Learning analytics',
        title: 'Topic Mastery & Weak Topics',
        desc: 'Track quiz performance trends and identify weaker topics across courses using transparent accuracy rules.',
      },
    ],
  },
]

const aboutPrinciples = [
  {
    icon: BrainCircuit,
    eyebrow: 'Course-grounded clarity',
    title: 'Anchored in what you study',
    desc: 'Students prepare for real syllabi and exams. StudyHelp keeps summaries, quizzes, and MissTea anchored inside your uploaded material.',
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
]

export function PreviewWindow() {
  return (
    <div className="hero-art">
      <div className="preview-window">
        <div className="preview-top">
          <span className="dot" />
          <span className="dot" />
          <span className="dot" />
          <span className="tiny muted" style={{ marginLeft: 12 }}>
            app.studyhelp.ai / dashboard
          </span>
        </div>
        <div className="preview-content">
          <div className="preview-sidebar">
            <Brand />
            <div style={{ marginTop: 20 }} className="tiny muted">
              WORKSPACE
            </div>
            <div className="preview-side-item active">▦ &nbsp; Overview</div>
            <div className="preview-side-item">▤ &nbsp; My Courses</div>
            <div className="preview-side-item">✧ &nbsp; MissTea</div>
            <div className="preview-side-item">✦ &nbsp; Flashcards</div>
            <div className="preview-side-item">▥ &nbsp; Analytics</div>
          </div>
          <div className="preview-main">
            <div className="between">
              <div>
                <div className="tiny muted">YOUR LEARNING SPACE</div>
                <strong style={{ fontSize: 15 }}>
                  Welcome to StudyHelp <span style={{ color: 'var(--primary)' }}>✦</span>
                </strong>
              </div>
              <span className="avatar" style={{ width: 25, height: 25, fontSize: 8 }}>
                S
              </span>
            </div>
            <div
              style={{
                background: 'var(--lavender)',
                padding: 12,
                borderRadius: 6,
                marginTop: 12,
              }}
            >
              <strong style={{ fontSize: 10 }}>
                Upload → Understand → Practice → Evaluate → Improve
              </strong>
              <div className="tiny muted">
                Illustrative frontend workspace preview using sample data.
              </div>
            </div>
            <div className="preview-stats">
              {[
                ['Library', 'Documents'],
                ['MissTea', 'Tutoring'],
                ['Analytics', 'Weak topics'],
              ].map(([n, l]) => (
                <div className="preview-stat" key={l}>
                  <div className="tiny muted">{l}</div>
                  <strong style={{ fontSize: 14 }}>{n}</strong>
                </div>
              ))}
            </div>
            <div className="grid grid-2" style={{ gap: 8 }}>
              <div className="preview-stat">
                <strong style={{ fontSize: 9 }}>Study activity</strong>
                <div className="preview-bars">
                  {[40, 66, 48, 75, 100, 65, 86].map((n, i) => (
                    <span key={i} style={{ height: `${n}%` }} />
                  ))}
                </div>
              </div>
              <div className="preview-stat">
                <strong style={{ fontSize: 9 }}>Active course</strong>
                <div className="row" style={{ marginTop: 14, gap: 7 }}>
                  <div className="course-icon" style={{ width: 25, height: 25 }}>
                    <Layers3 size={13} />
                  </div>
                  <div>
                    <strong style={{ fontSize: 9 }}>Your Course Library</strong>
                    <div className="tiny muted">Notes &amp; practice</div>
                  </div>
                </div>
                <div className="progress" style={{ marginTop: 14, height: 4 }}>
                  <span style={{ width: '68%' }} />
                </div>
                <div className="tiny muted" style={{ marginTop: 5 }}>
                  Illustrative workspace preview
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div className="floating-note">
        <div className="stat-icon">
          <Sparkles size={16} />
        </div>
        <div>
          <strong style={{ fontSize: 11 }}>Ask MissTea</strong>
          <div className="tiny muted">Grounded in your notes</div>
        </div>
      </div>
    </div>
  )
}

export function MarketingNav() {
  const path = usePathname()
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open])

  return (
    <header className="marketing-nav">
      <div className="nav-inner">
        <Link href="/" onClick={() => setOpen(false)}>
          <Brand />
        </Link>
        <nav className="nav-links" aria-label="Main navigation">
          <Link href="/features" className={path === '/features' ? 'active' : ''}>
            Features
          </Link>
          <Link href="/how-it-works" className={path === '/how-it-works' ? 'active' : ''}>
            How it works
          </Link>
          <Link href="/about" className={path === '/about' ? 'active' : ''}>
            About
          </Link>
        </nav>
        <div className="row">
          <div className="row marketing-desktop-actions">
            <Link className="button ghost small-button" href="/login">
              Log in
            </Link>
            <Link className="button small-button" href="/signup">
              Get started <ArrowRight size={14} />
            </Link>
          </div>
          <button
            type="button"
            className="icon-button mobile-only"
            aria-expanded={open}
            aria-label={open ? 'Close navigation menu' : 'Open navigation menu'}
            onClick={() => setOpen((prev) => !prev)}
          >
            {open ? <X size={18} /> : <Menu size={18} />}
          </button>
        </div>
      </div>
      {open && (
        <nav className="marketing-mobile-nav open" aria-label="Mobile navigation">
          <Link href="/features" onClick={() => setOpen(false)}>
            Features
          </Link>
          <Link href="/how-it-works" onClick={() => setOpen(false)}>
            How it works
          </Link>
          <Link href="/about" onClick={() => setOpen(false)}>
            About
          </Link>
          <Link href="/login" onClick={() => setOpen(false)}>
            Log in
          </Link>
          <Link href="/signup" onClick={() => setOpen(false)}>
            Get started
          </Link>
        </nav>
      )}
    </header>
  )
}

export function Footer() {
  return (
    <footer className="footer">
      <div
        className="marketing-inner between"
        style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}
      >
        <div className="stack" style={{ gap: 10 }}>
          <Brand />
          <span className="muted small">Upload → Understand → Practice → Evaluate → Improve.</span>
        </div>
        <div className="row muted small" style={{ gap: 25, flexWrap: 'wrap' }}>
          <Link href="/features">Features</Link>
          <Link href="/how-it-works">How it works</Link>
          <Link href="/about">About</Link>
          <Link href="/login">Log in</Link>
          <span>© 2026 StudyHelp</span>
        </div>
      </div>
    </footer>
  )
}

export function Landing() {
  return (
    <div className="landing-page">
      <MarketingNav />
      <main>
        <section className="hero">
          <div className="reveal">
            <span className="pill">
              <Sparkles size={13} /> Turn your study material into your personal learning journey
            </span>
            <h1>
              Stop just reading.
              <br />
              <em>Start actually</em>
              <br />
              learning.
            </h1>
            <p>
              Upload your notes and PDFs, organize course materials, practice with quizzes and
              flashcards, and spot weaker topics clearly.
            </p>
            <div className="hero-actions">
              <Link href="/signup" className="button">
                Get started <ArrowRight size={16} />
              </Link>
              <a href="#features" className="button secondary">
                Explore how it works <ChevronRight size={16} />
              </a>
            </div>
            <div className="hero-note">
              <Check size={15} color="var(--primary)" /> Upload → Understand → Practice → Evaluate →
              Improve <span>·</span> Frontend UI preview
            </div>
          </div>
          <div className="hero-visual">
            <HeroBook />
            <PreviewWindow />
          </div>
        </section>

        <section className="marketing-section" style={{ background: 'var(--card)' }} id="features">
          <div className="marketing-inner">
            <div className="between" style={{ alignItems: 'end', flexWrap: 'wrap' }}>
              <div className="section-heading">
                <span className="eyebrow">Connected study tools</span>
                <h2>From notes to lasting mastery.</h2>
                <p>
                  Read cleanly, ask MissTea inside your course documents, test recall, and spot weak
                  topics early.
                </p>
              </div>
              <Link className="button secondary" href="/features">
                Explore all features <ArrowRight size={15} />
              </Link>
            </div>
            <div className="grid grid-3" style={{ marginTop: 35 }}>
              {workflowSteps.map(({ icon: Icon, step, title, desc }) => (
                <article
                  className="card feature-card"
                  style={{ background: 'var(--background)' }}
                  key={step}
                >
                  <div className="feature-icon">
                    <Icon size={20} />
                  </div>
                  <span className="eyebrow">{step}</span>
                  <h3 style={{ marginTop: 10 }}>{title}</h3>
                  <p>{desc}</p>
                </article>
              ))}
            </div>
          </div>
        </section>
      </main>
      <Footer />
    </div>
  )
}

export function MarketingPage({ page }: { page: string }) {
  const isFeatures = page === 'features'
  const isHow = page === 'how-it-works'
  const isAbout = page === 'about'

  return (
    <>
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
                  ? 'StudyHelp brings your study documents, MissTea workspace, quizzes, flashcards, and weak topic insights into one cohesive academic flow.'
                  : isHow
                    ? 'Walk through how each stage of StudyHelp builds directly on your own course materials and learning evidence.'
                    : 'Explore StudyHelp capabilities grouped across document organization, MissTea tutoring, active assessment, and analytics.'}
              </p>
              <Link href="/dashboard" className="button" style={{ marginTop: 24 }}>
                Explore the demo <ArrowRight size={15} />
              </Link>
            </div>

            {isFeatures && (
              <div className="stack" style={{ gap: 48, marginTop: 55 }}>
                {featureCategories.map((category) => (
                  <div key={category.heading}>
                    <div className="between" style={{ marginBottom: 18 }}>
                      <h3 style={{ fontSize: 22 }}>{category.heading}</h3>
                    </div>
                    <div className="grid grid-2">
                      {category.items.map(({ icon: Icon, eyebrow, title, desc }) => (
                        <article className="card feature-card" key={title}>
                          <div className="feature-icon">
                            <Icon size={20} />
                          </div>
                          <span className="eyebrow">{eyebrow}</span>
                          <h3 style={{ marginTop: 10 }}>{title}</h3>
                          <p>{desc}</p>
                        </article>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {isHow && (
              <div className="grid grid-3" style={{ marginTop: 50 }}>
                {workflowSteps.map(({ icon: Icon, step, title, desc }) => (
                  <article className="card feature-card" key={step}>
                    <div className="feature-icon">
                      <Icon size={20} />
                    </div>
                    <span className="pill">{step}</span>
                    <h3 style={{ marginTop: 16 }}>{title}</h3>
                    <p>{desc}</p>
                  </article>
                ))}
              </div>
            )}

            {isAbout && (
              <>
                <div className="grid grid-3" style={{ marginTop: 50 }}>
                  {aboutPrinciples.map(({ icon: Icon, eyebrow, title, desc }) => (
                    <article className="card feature-card" key={title}>
                      <div className="feature-icon">
                        <Icon size={20} />
                      </div>
                      <span className="eyebrow">{eyebrow}</span>
                      <h3 style={{ marginTop: 10 }}>{title}</h3>
                      <p>{desc}</p>
                    </article>
                  ))}
                </div>

                <div
                  className="card panel between"
                  style={{ marginTop: 42, flexWrap: 'wrap', gap: 20 }}
                >
                  <div className="stack" style={{ gap: 6, maxWidth: 640 }}>
                    <span className="eyebrow">Frontend Preview Scope</span>
                    <h3 style={{ fontSize: 19 }}>About MissTea &amp; Illustrative Workspace Data</h3>
                    <p className="muted small">
                      This frontend showcases StudyHelp’s design, navigation, and planned workflows
                      using clearly labeled illustrative data. Live file indexing, authentication,
                      database persistence, and real LLM responses belong to upcoming backend phases.
                    </p>
                  </div>
                  <div className="row" style={{ flexWrap: 'wrap' }}>
                    <Link href="/features" className="button secondary">
                      <Search size={15} /> View Features
                    </Link>
                    <Link href="/how-it-works" className="button">
                      How It Works <ArrowRight size={15} />
                    </Link>
                  </div>
                </div>
              </>
            )}
          </div>
        </section>
      </main>
      <Footer />
    </>
  )
}
