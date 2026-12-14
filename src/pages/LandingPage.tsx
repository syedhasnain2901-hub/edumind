import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Modal } from '../components/shared/Modal';
import { VoltySvg } from '../components/volty/VoltySvg';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';

type InfoModalTopic = 'privacy' | 'terms' | 'contact' | null;

export function LandingPage() {
  const { user, profile } = useAuth();
  const { isRtl } = useLanguage();

  const [showLoader, setShowLoader] = useState(() => {
    if (typeof window === 'undefined') return false;
    return !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });
  const [heroInput, setHeroInput] = useState('');
  const [heroPreviewMsg, setHeroPreviewMsg] = useState('');
  const [infoModal, setInfoModal] = useState<InfoModalTopic>(null);

  useEffect(() => {
    if (!showLoader) return;
    const timer = setTimeout(() => setShowLoader(false), 700);
    return () => clearTimeout(timer);
  }, [showLoader]);

  const handleHeroSubmit = (e: FormEvent) => {
    e.preventDefault();
    const val = heroInput.trim() || 'your chapter';
    setHeroPreviewMsg(
      `Preview ready for "${val}" — scroll down to see English in, Easy Urdu out.`,
    );
  };

  const authedDestination = profile?.onboardingCompleted === false ? '/onboarding' : '/dashboard';
  const getStartedHref = user ? authedDestination : '/login?mode=signup';

  return (
    <div
      dir="ltr"
      className="min-h-screen w-full bg-surface text-on-surface font-body antialiased selection:bg-accent selection:text-on-accent"
    >
      {/* Logo Loader on First Load */}
      {showLoader && (
        <div
          id="page-loader"
          aria-hidden="true"
          className="fixed inset-0 z-50 bg-primary flex flex-col items-center justify-center gap-lg transition-opacity duration-entrance ease-out"
        >
          <div className="relative flex items-center justify-center w-36 h-24">
            <div className="loader-bubble-left loader-wiggle w-16 h-16 rounded-full rounded-br-sm bg-secondary opacity-95 -mr-3" />
            <div className="loader-bubble-right loader-wiggle w-16 h-16 rounded-full rounded-bl-sm bg-accent opacity-95 -ml-3" />
          </div>
          <div className="flex items-center gap-sm">
            <img
              src="/assets/logo.png"
              alt="EduMind AI logo"
              className="w-8 h-8 rounded-sm object-cover"
            />
            <span className="font-headline text-title-lg text-on-primary">
              EduMind <span className="text-secondary">AI</span>
            </span>
          </div>
        </div>
      )}

      {/* Main Page Shell */}
      <div className="min-h-screen w-full max-w-[1440px] mx-auto px-md sm:px-xl py-md flex flex-col gap-2xl">
        {/* 1. Thin Utility Bar */}
        <header className="w-full flex items-center justify-between px-sm text-body-sm text-on-surface-variant">
          <span className="font-label text-label-sm text-on-surface-variant">
            Pakistan Boards · Grades 6–12
          </span>
          <span className="font-label text-label-sm text-on-surface">Urdu + English</span>
        </header>

        {/* 2. Hero: One Large Deep-Indigo Rounded Card */}
        <section className="relative overflow-hidden bg-primary text-on-primary rounded-xl p-lg sm:p-2xl hero-soft-glow">
          {/* Nav Inside Hero */}
          <nav
            aria-label="Primary navigation"
            className="relative z-10 flex items-center justify-between gap-md mb-2xl"
          >
            <Link to="/" className="flex items-center gap-sm shrink-0 min-h-[44px]">
              <img
                src="/assets/logo.png"
                alt="EduMind AI"
                className="w-10 h-10 rounded-sm object-cover"
              />
              <span className="font-headline text-title-lg text-on-primary">
                EduMind <span className="text-secondary">AI</span>
              </span>
            </Link>

            <div className="hidden md:flex items-center gap-xl text-body-sm text-on-dark-muted">
              <a
                href="#features"
                className="hover:text-on-primary transition-colors duration-micro ease-micro"
              >
                Features
              </a>
              <Link
                to="/journey"
                className="hover:text-on-primary transition-colors duration-micro ease-micro"
              >
                Journey
              </Link>
              <a
                href="#how-it-works"
                className="hover:text-on-primary transition-colors duration-micro ease-micro"
              >
                How it works
              </a>
              <a
                href="#urdu-explainer"
                className="hover:text-on-primary transition-colors duration-micro ease-micro"
              >
                Urdu Explainer
              </a>
              {user ? (
                <Link
                  to={authedDestination}
                  className="hover:text-on-primary transition-colors duration-micro ease-micro"
                >
                  Dashboard
                </Link>
              ) : (
                <Link
                  to="/login?mode=login"
                  className="hover:text-on-primary transition-colors duration-micro ease-micro"
                >
                  Login
                </Link>
              )}
            </div>

            <div className="flex items-center gap-sm shrink-0">
              {!user && (
                <Link
                  to="/login?mode=login"
                  className="md:hidden min-h-[44px] inline-flex items-center justify-center whitespace-nowrap rounded-full border border-secondary/40 text-on-primary px-md py-sm font-label text-label-lg"
                >
                  Login
                </Link>
              )}
              <Link
                to={getStartedHref}
                className="min-h-[44px] inline-flex items-center justify-center whitespace-nowrap rounded-full bg-accent text-on-accent px-lg py-sm font-label text-label-lg transition-transform duration-micro ease-micro hover:-translate-y-0.5 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <span>Get started</span>
              </Link>
            </div>
          </nav>

          {/* Hero 12-Column Grid */}
          <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 items-center gap-xl py-md sm:py-lg">
            {/* Left Content (7 cols) */}
            <div className="lg:col-span-7 flex flex-col items-start gap-lg">
              <span className="inline-flex items-center rounded-full border border-secondary/40 px-md py-xs font-label text-label-sm text-secondary tracking-wider">
                AI-POWERED STUDY COMPANION
              </span>

              <h1 className="font-headline text-display-lg-mobile sm:text-display-lg text-on-primary text-balance leading-tight">
                <span className="block">
                  <span
                    className="inline-block animate-word-rise"
                    style={{ animationDelay: '60ms' }}
                  >
                    STUDY
                  </span>{' '}
                  <span
                    className="inline-block animate-word-rise"
                    style={{ animationDelay: '140ms' }}
                  >
                    SMARTER.
                  </span>
                </span>
                <span className="block mt-xs">
                  <span
                    className="inline-block headline-outline animate-word-rise"
                    style={{ animationDelay: '220ms' }}
                  >
                    UNDERSTAND
                  </span>{' '}
                  <span
                    className="inline-block headline-outline animate-word-rise"
                    style={{ animationDelay: '300ms' }}
                  >
                    IN
                  </span>{' '}
                  <span
                    className="inline-block rounded-full bg-accent text-on-accent px-lg py-xs ml-xs animate-bubble-pop"
                    style={{ animationDelay: '380ms' }}
                  >
                    URDU
                  </span>
                </span>
              </h1>

              <p className="text-body-lg text-on-dark-muted max-w-prose text-pretty">
                Upload your PDF. Get clean notes, practice quizzes, simple Urdu explanations and a
                study plan that fits your exam date.
              </p>

              {/* Pill Input with Circular Lime Arrow Button */}
              <form onSubmit={handleHeroSubmit} className="w-full max-w-xl">
                <div className="flex items-center rounded-full bg-surface-container p-xs pl-lg border border-surface-variant shadow-sm focus-within:ring-2 focus-within:ring-accent">
                  <input
                    type="text"
                    value={heroInput}
                    onChange={(e) => setHeroInput(e.target.value)}
                    placeholder="Drop your PDF here or type a topic..."
                    aria-label="Drop your PDF here or type a topic"
                    className="min-w-0 flex-1 bg-transparent border-0 text-body-md text-on-surface placeholder:text-on-surface-variant focus:ring-0 focus:outline-none"
                  />
                  <button
                    type="submit"
                    aria-label="Start with PDF or topic"
                    className="shrink-0 inline-flex items-center justify-center w-12 h-12 rounded-full bg-accent text-on-accent transition-transform duration-micro ease-micro hover:scale-105 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
                      arrow_forward
                    </span>
                  </button>
                </div>
                {heroPreviewMsg && (
                  <p className="mt-sm text-body-sm text-accent" role="status">
                    {heroPreviewMsg}
                  </p>
                )}
              </form>

              {/* Three Small Fact Chips */}
              <div className="flex flex-wrap items-center gap-sm">
                <span className="inline-flex items-center rounded-full border border-secondary/40 bg-primary/40 text-on-primary px-md py-xs font-label text-label-sm">
                  PDF to notes
                </span>
                <span className="inline-flex items-center rounded-full border border-secondary/40 bg-primary/40 text-on-primary px-md py-xs font-label text-label-sm">
                  Urdu + English
                </span>
                <span className="inline-flex items-center rounded-full border border-secondary/40 bg-primary/40 text-on-primary px-md py-xs font-label text-label-sm">
                  Quiz + Planner
                </span>
              </div>
            </div>

            {/* Right Decorative Overlapping Bubbles (5 cols) */}
            <div className="lg:col-span-5 flex items-center justify-center py-lg" aria-hidden="true">
              <div className="relative w-72 h-60 sm:w-80 sm:h-64 flex items-center justify-center">
                <div className="animate-float-a w-44 h-44 sm:w-48 sm:h-48 rounded-full rounded-br-sm bg-secondary/95 -mr-6 shadow-md flex items-center justify-center">
                  <span className="font-headline text-title-lg text-on-secondary">English</span>
                </div>
                <div className="animate-float-b w-44 h-44 sm:w-48 sm:h-48 rounded-full rounded-bl-sm bg-accent/95 -ml-6 mt-lg shadow-md flex items-center justify-center">
                  <span className="font-urdu text-urdu-lg text-on-accent" dir="rtl">
                    اردو
                  </span>
                </div>
                <div
                  className="absolute -bottom-3 -left-2 rounded-full bg-surface-container border-2 border-secondary p-xs shadow-sm animate-float-a"
                  style={{ animationDelay: '200ms' }}
                >
                  <VoltySvg mood="wave" size={48} />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 3. Marquee Strip of Subjects */}
        <section
          aria-label="Supported subjects"
          className="marquee-wrapper w-full overflow-hidden rounded-full bg-surface-container border border-surface-variant py-md"
        >
          <div className="marquee-track flex items-center gap-2xl px-xl">
            {[
              'Physics',
              'Chemistry',
              'Biology',
              'Maths',
              'Computer Science',
              'English',
              'Pak Studies',
              'Physics',
              'Chemistry',
              'Biology',
              'Maths',
              'Computer Science',
              'English',
              'Pak Studies',
            ].map((subject, idx) => (
              <div key={`${subject}-${idx}`} className="flex items-center gap-2xl">
                <span className="font-headline text-title-lg text-on-surface whitespace-nowrap">
                  {subject}
                </span>
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    idx % 2 === 0 ? 'bg-secondary' : 'bg-accent'
                  }`}
                  aria-hidden="true"
                />
              </div>
            ))}
          </div>
        </section>

        {/* 4. HOW IT WORKS */}
        <section id="how-it-works" className="flex flex-col gap-xl py-md">
          <div className="flex flex-col gap-xs">
            <h2 className="font-headline text-headline-lg-mobile sm:text-headline-lg text-on-surface">
              HOW IT WORKS
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-lg items-stretch">
            <article className="reveal-card bg-surface-container border border-surface-variant rounded-lg p-xl shadow-sm transition-transform duration-standard ease-standard hover:-translate-y-1 flex flex-col gap-md">
              <span className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-primary text-on-primary font-headline text-title-lg tabular-nums">
                01
              </span>
              <h3 className="font-headline text-title-lg text-on-surface">Upload your PDF</h3>
              <p className="text-body-md text-on-surface-variant text-pretty">
                Pick any chapter PDF and bring it right into your study space.
              </p>
            </article>

            <article
              className="reveal-card bg-surface-container border border-surface-variant rounded-lg p-xl shadow-sm transition-transform duration-standard ease-standard hover:-translate-y-1 flex flex-col gap-md"
              style={{ transitionDelay: '80ms' }}
            >
              <span className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-secondary text-on-secondary font-headline text-title-lg tabular-nums">
                02
              </span>
              <h3 className="font-headline text-title-lg text-on-surface">Learn in simple Urdu</h3>
              <p className="text-body-md text-on-surface-variant text-pretty">
                Read clear English notes side by side with easy Urdu explanations.
              </p>
            </article>

            <article
              className="reveal-card bg-surface-container border border-surface-variant rounded-lg p-xl shadow-sm transition-transform duration-standard ease-standard hover:-translate-y-1 flex flex-col gap-md"
              style={{ transitionDelay: '160ms' }}
            >
              <span className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-accent text-on-accent font-headline text-title-lg tabular-nums">
                03
              </span>
              <h3 className="font-headline text-title-lg text-on-surface">Practice and plan</h3>
              <p className="text-body-md text-on-surface-variant text-pretty">
                Test yourself with quick quizzes and follow a daily timetable up to your exam.
              </p>
            </article>
          </div>
        </section>

        {/* 5. FEATURES */}
        <section id="features" className="flex flex-col gap-xl py-md">
          <div className="flex flex-col gap-xs">
            <h2 className="font-headline text-headline-lg-mobile sm:text-headline-lg text-on-surface">
              FEATURES
            </h2>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-lg items-stretch">
            {/* Smart Notes */}
            <article className="reveal-card bg-surface-container text-on-surface-container border border-surface-variant rounded-lg p-xl shadow-sm transition-transform duration-standard ease-standard hover:-translate-y-1 flex flex-col gap-md h-full">
              <div className="w-12 h-12 rounded-full bg-surface flex items-center justify-center text-primary">
                <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
                  description
                </span>
              </div>
              <h3 className="font-headline text-title-lg">Smart Notes</h3>
              <p className="text-body-md text-on-surface-variant text-balance">
                Clean chapter summaries made directly from your PDF.
              </p>
            </article>

            {/* AI Quizzes */}
            <article
              className="reveal-card bg-surface-container text-on-surface-container border border-surface-variant rounded-lg p-xl shadow-sm transition-transform duration-standard ease-standard hover:-translate-y-1 flex flex-col gap-md h-full"
              style={{ transitionDelay: '80ms' }}
            >
              <div className="w-12 h-12 rounded-full bg-surface flex items-center justify-center text-primary">
                <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
                  quiz
                </span>
              </div>
              <h3 className="font-headline text-title-lg">AI Quizzes</h3>
              <p className="text-body-md text-on-surface-variant">
                Short practice questions with instant feedback on every answer.
              </p>
            </article>

            {/* Urdu Explainer (Lime-highlighted) */}
            <article
              className="reveal-card bg-accent text-on-accent rounded-lg p-xl shadow-sm transition-transform duration-standard ease-standard hover:-translate-y-1 flex flex-col gap-md h-full"
              style={{ transitionDelay: '160ms' }}
            >
              <div className="w-12 h-12 rounded-full bg-primary text-on-primary flex items-center justify-center">
                <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
                  translate
                </span>
              </div>
              <h3 className="font-headline text-title-lg">Urdu Explainer</h3>
              <p className="text-body-md text-on-accent">
                Difficult textbook lines explained in clear, everyday Urdu.
              </p>
            </article>

            {/* Study Planner */}
            <article
              className="reveal-card bg-surface-container text-on-surface-container border border-surface-variant rounded-lg p-xl shadow-sm transition-transform duration-standard ease-standard hover:-translate-y-1 flex flex-col gap-md h-full"
              style={{ transitionDelay: '240ms' }}
            >
              <div className="w-12 h-12 rounded-full bg-surface flex items-center justify-center text-primary">
                <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
                  calendar_month
                </span>
              </div>
              <h3 className="font-headline text-title-lg">Study Planner</h3>
              <p className="text-body-md text-on-surface-variant">
                A personal timetable built around your exam date.
              </p>
            </article>

            {/* Journey */}
            <article
              className="reveal-card bg-surface-container text-on-surface-container border border-surface-variant rounded-lg p-xl shadow-sm transition-transform duration-standard ease-standard hover:-translate-y-1 flex flex-col gap-md h-full"
              style={{ transitionDelay: '320ms' }}
            >
              <div className="w-12 h-12 rounded-full bg-surface flex items-center justify-center text-primary">
                <svg className="w-6 h-6" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <rect
                    x="2.5"
                    y="7"
                    width="19"
                    height="10"
                    rx="5"
                    stroke="currentColor"
                    strokeWidth="2"
                  />
                  <path
                    d="M7.5 10v4M5.5 12h4"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                  />
                  <circle cx="15.5" cy="11" r="1" fill="currentColor" />
                  <circle cx="17.5" cy="13" r="1" fill="currentColor" />
                </svg>
              </div>
              <h3 className="font-headline text-title-lg">Journey</h3>
              <p className="text-body-md text-on-surface-variant">
                50 levels per subject, XP, streaks, and VOLTY robot tutor.
              </p>
            </article>
          </div>
        </section>

        {/* 6. Showcase: ENGLISH IN, EASY URDU OUT */}
        <section id="urdu-explainer" className="flex flex-col gap-xl py-md">
          <div className="flex flex-col gap-xs">
            <h2 className="font-headline text-headline-lg-mobile sm:text-headline-lg text-on-surface">
              ENGLISH IN, EASY URDU OUT
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-lg items-stretch">
            <article className="reveal-card bg-secondary text-on-secondary rounded-xl rounded-bl-sm p-xl flex flex-col justify-between gap-md shadow-sm">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center rounded-full bg-primary text-on-primary px-md py-xs font-label text-label-sm">
                  Original
                </span>
                <span className="font-label text-label-sm text-on-secondary">English</span>
              </div>
              <p className="text-body-lg text-on-secondary text-pretty">
                Plants use sunlight, water, and carbon dioxide to make their own food through
                photosynthesis.
              </p>
            </article>

            <article
              className="reveal-card bg-accent text-on-accent rounded-xl rounded-br-sm p-xl flex flex-col justify-between gap-md shadow-sm"
              style={{ transitionDelay: '100ms' }}
            >
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center rounded-full bg-primary text-on-primary px-md py-xs font-label text-label-sm">
                  Translated
                </span>
                <span className="font-label text-label-sm text-on-accent">Urdu</span>
              </div>
              <p className="font-urdu text-urdu-lg text-on-accent text-right" dir="rtl" lang="ur">
                پودے سورج کی روشنی، پانی اور کاربن ڈائی آکسائیڈ کی مدد سے اپنی خوراک خود بناتے ہیں۔
              </p>
            </article>
          </div>

          <p className="text-body-sm text-on-surface-variant">
            AI can make mistakes. Verify with your textbook.
          </p>
        </section>

        {/* 7. HONEST BY DESIGN */}
        <section className="flex flex-col gap-xl py-md">
          <div className="flex flex-col gap-xs">
            <h2 className="font-headline text-headline-lg-mobile sm:text-headline-lg text-on-surface">
              HONEST BY DESIGN
            </h2>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-lg items-stretch">
            <article className="reveal-card bg-surface-container border border-surface-variant rounded-lg p-xl shadow-sm flex items-start gap-md">
              <span
                className="material-symbols-outlined text-primary text-headline-md shrink-0"
                aria-hidden="true"
              >
                menu_book
              </span>
              <p className="font-title text-title-md text-on-surface">Made from your own PDF</p>
            </article>

            <article
              className="reveal-card bg-surface-container border border-surface-variant rounded-lg p-xl shadow-sm flex items-start gap-md"
              style={{ transitionDelay: '80ms' }}
            >
              <span
                className="material-symbols-outlined text-primary text-headline-md shrink-0"
                aria-hidden="true"
              >
                fact_check
              </span>
              <p className="font-title text-title-md text-on-surface">
                AI can make mistakes. Verify with your textbook.
              </p>
            </article>

            <article
              className="reveal-card bg-surface-container border border-surface-variant rounded-lg p-xl shadow-sm flex items-start gap-md"
              style={{ transitionDelay: '160ms' }}
            >
              <span
                className="material-symbols-outlined text-primary text-headline-md shrink-0"
                aria-hidden="true"
              >
                event_note
              </span>
              <p className="font-title text-title-md text-on-surface">
                A study plan is a guide, not a guarantee
              </p>
            </article>
          </div>
        </section>

        {/* 8. Final CTA Indigo Banner */}
        <section
          id="get-started"
          className="bg-primary text-on-primary rounded-xl p-xl sm:p-2xl flex flex-col md:flex-row items-start md:items-center justify-between gap-lg"
        >
          <h2 className="font-headline text-headline-lg-mobile sm:text-headline-lg text-on-primary text-balance">
            READY TO STUDY SMARTER?
          </h2>
          <Link
            to={getStartedHref}
            className="min-h-[44px] shrink-0 inline-flex items-center justify-center rounded-full bg-accent text-on-accent px-xl py-md font-label text-label-lg transition-transform duration-micro ease-micro hover:-translate-y-0.5 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <span>Get started</span>
          </Link>
        </section>

        {/* 9. Footer */}
        <footer className="w-full border-t border-surface-variant pt-xl pb-md flex flex-col sm:flex-row items-start sm:items-center justify-between gap-md">
          <Link
            to="/"
            className="inline-flex items-center gap-sm rounded-full bg-primary px-md py-xs min-h-[44px]"
          >
            <img
              src="/assets/logo.png"
              alt="EduMind AI"
              className="w-8 h-8 rounded-full object-cover"
            />
            <span className="font-headline text-title-lg text-on-primary">
              EduMind <span className="text-secondary">AI</span>
            </span>
          </Link>

          <div className="flex flex-wrap items-center gap-lg text-body-sm text-on-surface-variant">
            <button
              type="button"
              onClick={() => setInfoModal('privacy')}
              className="min-h-[44px] hover:text-on-surface transition-colors duration-micro ease-micro"
            >
              Privacy
            </button>
            <button
              type="button"
              onClick={() => setInfoModal('terms')}
              className="min-h-[44px] hover:text-on-surface transition-colors duration-micro ease-micro"
            >
              Terms
            </button>
            <button
              type="button"
              onClick={() => setInfoModal('contact')}
              className="min-h-[44px] hover:text-on-surface transition-colors duration-micro ease-micro"
            >
              Contact
            </button>
          </div>
        </footer>
      </div>

      <Modal
        open={infoModal !== null}
        onClose={() => setInfoModal(null)}
        title={
          infoModal === 'privacy'
            ? 'Student Privacy'
            : infoModal === 'terms'
              ? 'Terms of Use'
              : 'Help & Error Reporting'
        }
      >
        <p className="text-body-sm text-on-surface-variant">
          {infoModal === 'privacy'
            ? 'EduMind AI collects only your name, study class, board preference, and study records you create. We never collect photos, exact locations, or share personal details on leaderboards.'
            : infoModal === 'terms'
              ? 'EduMind AI is a study aid for students in grades 6 to 12. Practice questions and notes are AI-generated and not officially approved by any education board. Always verify answers with your textbook.'
              : 'If something goes wrong inside the app, click Copy details on any error card and share the Error ID with your teacher or school administrator.'}
        </p>
        <div className="flex justify-end pt-sm">
          <button
            type="button"
            onClick={() => setInfoModal(null)}
            className="min-h-[44px] rounded-full bg-primary text-on-primary px-xl py-sm font-label text-label-lg"
          >
            Close
          </button>
        </div>
      </Modal>
    </div>
  );
}
