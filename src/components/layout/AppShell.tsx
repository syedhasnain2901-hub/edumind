import { useState, type ReactNode } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { motion } from 'motion/react';
import { useAuth } from '../../contexts/AuthContext';
import { useLanguage } from '../../contexts/LanguageContext';
import { useAppStore } from '../../store/AppStoreContext';
import { getInitials } from '../../utils/formatters';
import { VoltyFloatingButton } from '../volty/VoltyFloatingButton';
import { VoltyPanel } from '../volty/VoltyPanel';

interface AppShellProps {
  children: ReactNode;
  hideVolty?: boolean;
}

export function AppShell({ children, hideVolty = false }: AppShellProps) {
  const { user, profile, userStats, isAdmin } = useAuth();
  const { t, uiLanguage, toggleUiLanguage, isRtl } = useLanguage();
  const { openComingSoon } = useAppStore();
  const [searchTerm, setSearchTerm] = useState('');
  const navigate = useNavigate();

  const displayName = profile?.displayName?.trim() || user?.displayName?.trim() || t.topbar.student;

  const navItems = [
    { to: '/dashboard', icon: 'dashboard', label: t.nav.dashboard },
    { to: '/journey', icon: 'sports_esports', label: t.nav.journey, customGamepad: true },
    { to: '/notes', icon: 'description', label: t.nav.notes },
    { to: '/quiz', icon: 'quiz', label: t.nav.quiz },
    { to: '/urdu', icon: 'translate', label: t.nav.urdu },
    { to: '/planner', icon: 'calendar_month', label: t.nav.planner },
    { to: '/rewards', icon: 'emoji_events', label: t.nav.rewards },
    { to: '/insights', icon: 'insights', label: t.nav.insights },
    { to: '/settings', icon: 'settings', label: t.nav.settings },
  ];

  const mobileNavItems = [
    { to: '/dashboard', icon: 'dashboard', label: 'Home' },
    { to: '/journey', icon: 'sports_esports', label: 'Journey' },
    { to: '/notes', icon: 'description', label: 'Notes' },
    { to: '/quiz', icon: 'quiz', label: 'Quiz' },
    { to: '/urdu', icon: 'translate', label: 'Urdu' },
    { to: '/planner', icon: 'calendar_month', label: 'Plan' },
    { to: '/settings', icon: 'settings', label: 'Settings' },
  ];

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchTerm.trim()) {
      openComingSoon('Study Search');
      return;
    }
    openComingSoon(`Search "${searchTerm.trim()}"`);
  };

  return (
    <div
      dir={isRtl ? 'rtl' : 'ltr'}
      className="min-h-screen w-full mx-auto flex bg-surface text-on-surface"
      style={{ maxWidth: '1440px' }}
    >
      {/* Desktop Left Sidebar */}
      <aside
        aria-label="App navigation"
        className="hidden lg:flex lg:flex-col lg:justify-between lg:w-64 lg:shrink-0 min-h-screen bg-primary text-on-primary p-lg"
      >
        <div className="flex flex-col gap-xl">
          <Link to="/" className="flex items-center gap-sm px-sm min-h-[44px]">
            <img
              src="/assets/logo.png"
              alt="EduMind AI"
              className="w-9 h-9 rounded-sm object-cover shrink-0"
            />
            <span className="font-headline text-title-lg text-on-primary">
              EduMind <span className="text-secondary">AI</span>
            </span>
          </Link>

          <nav className="flex flex-col gap-xs">
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) =>
                  `min-h-[44px] flex items-center gap-md rounded-full px-md py-sm font-label text-label-lg transition-colors duration-micro ease-micro ${
                    isActive
                      ? 'bg-accent text-on-accent'
                      : 'text-on-dark-muted hover:bg-on-primary/10 hover:text-on-primary'
                  }`
                }
              >
                {item.customGamepad ? (
                  <svg className="w-5 h-5 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <rect x="2.5" y="7" width="19" height="10" rx="5" stroke="currentColor" strokeWidth="2" />
                    <path d="M7.5 10v4M5.5 12h4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                    <circle cx="15.5" cy="11" r="1" fill="currentColor" />
                    <circle cx="17.5" cy="13" r="1" fill="currentColor" />
                  </svg>
                ) : (
                  <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                    {item.icon}
                  </span>
                )}
                <span>{item.label}</span>
              </NavLink>
            ))}

            {isAdmin && (
              <>
                <NavLink
                  to="/admin/research"
                  className={({ isActive }) =>
                    `min-h-[44px] flex items-center gap-md rounded-full px-md py-sm font-label text-label-lg transition-colors duration-micro ease-micro ${
                      isActive
                        ? 'bg-accent text-on-accent'
                        : 'text-on-dark-muted hover:bg-on-primary/10 hover:text-on-primary'
                    }`
                  }
                >
                  <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                    account_balance
                  </span>
                  <span>Board Research</span>
                </NavLink>
                <NavLink
                  to="/debug"
                  className={({ isActive }) =>
                    `min-h-[44px] flex items-center gap-md rounded-full px-md py-sm font-label text-label-lg transition-colors duration-micro ease-micro ${
                      isActive
                        ? 'bg-accent text-on-accent'
                        : 'text-on-dark-muted hover:bg-on-primary/10 hover:text-on-primary'
                    }`
                  }
                >
                  <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                    bug_report
                  </span>
                  <span>{t.nav.debug}</span>
                </NavLink>
              </>
            )}
          </nav>
        </div>

        <Link
          to="/settings"
          className="min-h-[48px] flex items-center gap-sm rounded-full bg-on-primary/10 p-sm pr-md hover:bg-on-primary/15 transition-colors"
        >
          <span className="w-9 h-9 rounded-full bg-secondary text-on-secondary font-headline text-title-md inline-flex items-center justify-center shrink-0">
            {getInitials(displayName)}
          </span>
          <div className="flex flex-col min-w-0">
            <span className="font-label text-label-lg text-on-primary truncate">{displayName}</span>
            <span className="text-label-sm text-on-dark-muted">
              {t.topbar.levelPrefix} {userStats.levelsCompleted}
            </span>
          </div>
        </Link>
      </aside>

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col pb-24 lg:pb-xl">
        {/* Top Bar */}
        <header className="w-full px-md sm:px-xl py-md flex items-center justify-between gap-md">
          <form onSubmit={handleSearchSubmit} className="relative flex-1 max-w-md">
            <span
              className={`material-symbols-outlined absolute ${
                isRtl ? 'right-md' : 'left-md'
              } top-1/2 -translate-y-1/2 text-on-surface-variant`}
              aria-hidden="true"
            >
              search
            </span>
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={t.topbar.searchPlaceholder}
              aria-label={t.topbar.searchPlaceholder}
              className={`w-full min-h-[44px] rounded-full border border-surface-variant bg-surface-container ${
                isRtl ? 'pr-2xl pl-lg' : 'pl-2xl pr-lg'
              } py-sm text-body-sm text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-secondary/40 focus:outline-none`}
            />
          </form>

          <div className="flex items-center gap-sm shrink-0">
            <button
              type="button"
              onClick={toggleUiLanguage}
              aria-label="Switch language between English and Urdu"
              className="min-h-[44px] rounded-full border border-surface-variant bg-surface-container px-md py-xs font-label text-label-sm text-on-surface hover:border-primary transition-colors"
            >
              {uiLanguage === 'ur' ? 'English' : 'اردو'}
            </button>

            <div className="hidden sm:flex items-center gap-xs" aria-label="Journey stats">
              <Link
                to="/rewards"
                className="min-h-[44px] inline-flex items-center gap-xs rounded-full bg-surface-container border border-surface-variant px-sm py-xs font-label text-label-sm text-on-surface tabular-nums hover:border-primary"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path
                    d="M12 2C12 2 7 7.2 7 12.5C7 15.8 9.2 18.5 12 19C14.8 18.5 17 15.8 17 12.5C17 9.8 15.4 7.2 14.3 5.8C14.1 7.6 13 8.8 11.8 9.2C12.3 6.5 12 2 12 2Z"
                    fill="#2A2259"
                  />
                  <path
                    d="M12 10.5C10.5 12 10 13.6 10.5 15.1C10.8 16 11.4 16.6 12 16.8C12.9 16.5 13.7 15.5 13.7 14.1C13.7 12.7 12.8 11.4 12 10.5Z"
                    fill="#B8EE45"
                  />
                </svg>
                <span>{userStats.streak}</span>
              </Link>
              <Link
                to="/rewards"
                className="min-h-[44px] inline-flex items-center gap-xs rounded-full bg-surface-container border border-surface-variant px-sm py-xs font-label text-label-sm text-on-surface tabular-nums hover:border-primary"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <circle cx="12" cy="12" r="10" fill="#2A2259" />
                  <path d="M13 5L7.5 13H11.5L10.5 19L16.5 11H12.5L13 5Z" fill="#B8EE45" />
                </svg>
                <span>{userStats.xp}</span>
              </Link>
              <Link
                to="/insights"
                className="min-h-[44px] inline-flex items-center gap-xs rounded-full bg-surface-container border border-surface-variant px-sm py-xs font-label text-label-sm text-on-surface tabular-nums hover:border-primary"
              >
                <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <circle cx="12" cy="12" r="10" fill="#AB97FF" />
                  <circle cx="12" cy="12" r="6.5" stroke="#2A2259" strokeWidth="1.5" />
                  <circle cx="12" cy="12" r="2.2" fill="#2A2259" />
                </svg>
                <span>{userStats.coins}</span>
              </Link>
            </div>

            <button
              type="button"
              onClick={() => openComingSoon(t.topbar.notifications)}
              aria-label={t.topbar.notifications}
              className="touch-target rounded-full bg-surface-container border border-surface-variant text-on-surface inline-flex items-center justify-center hover:border-primary"
            >
              <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                notifications
              </span>
            </button>

            <button
              type="button"
              onClick={() => navigate('/settings')}
              aria-label="Open student settings"
              className="touch-target rounded-full bg-primary text-on-primary font-headline text-title-md inline-flex items-center justify-center"
            >
              {getInitials(displayName)}
            </button>
          </div>
        </header>

        <motion.main
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: 'easeOut' }}
          className="flex-1 px-md sm:px-xl py-md flex flex-col gap-xl"
        >
          {children}
        </motion.main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile bottom navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-20 bg-primary text-on-primary border-t border-secondary/20 px-xs py-xs grid grid-cols-7 gap-xs"
      >
        {mobileNavItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            className={({ isActive }) =>
              `min-h-[44px] flex flex-col items-center justify-center rounded-full py-xs px-xs transition-colors duration-micro ease-micro ${
                isActive ? 'bg-accent text-on-accent' : 'text-on-dark-muted hover:text-on-primary'
              }`
            }
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              {item.icon}
            </span>
            <span className="text-label-sm leading-tight">{item.label}</span>
          </NavLink>
        ))}
      </nav>

      {!hideVolty && (
        <>
          <VoltyFloatingButton />
          <VoltyPanel />
        </>
      )}
    </div>
  );
}
