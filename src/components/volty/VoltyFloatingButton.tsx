import { useLanguage } from '../../contexts/LanguageContext';
import { useAppStore } from '../../store/AppStoreContext';

export function VoltyFloatingButton() {
  const { setVoltyOpen, setVoltyMood } = useAppStore();
  const { isRtl } = useLanguage();

  return (
    <button
      type="button"
      onClick={() => {
        setVoltyMood('wave');
        setVoltyOpen(true);
      }}
      aria-label="Open VOLTY AI Tutor"
      className={`fixed bottom-24 lg:bottom-8 ${isRtl ? 'left-5 lg:left-8' : 'right-5 lg:right-8'} z-30 w-16 h-16 rounded-full bg-surface-container border-[3px] border-secondary shadow-md flex items-center justify-center transition-transform duration-micro ease-micro hover:scale-105 active:scale-95 focus:outline-none focus:ring-2 focus:ring-primary`}
    >
      <svg className="w-11 h-11" viewBox="0 0 64 64" fill="none" aria-hidden="true">
        <line x1="32" y1="13" x2="32" y2="8" stroke="#2A2259" strokeWidth="2.5" strokeLinecap="round" />
        <circle cx="32" cy="6" r="3.5" fill="#B8EE45" stroke="#2A2259" strokeWidth="1.8" />
        <rect x="14" y="14" width="36" height="28" rx="9" fill="#FFFFFF" stroke="#AB97FF" strokeWidth="2.5" />
        <rect x="19" y="20" width="26" height="16" rx="5" fill="#2A2259" />
        <ellipse className="anim-blink" cx="27" cy="27" rx="2.4" ry="3.4" fill="#B8EE45" />
        <ellipse className="anim-blink" cx="37" cy="27" rx="2.4" ry="3.4" fill="#B8EE45" />
        <path d="M28 32.5C29.5 34 34.5 34 36 32.5" stroke="#B8EE45" strokeWidth="1.8" strokeLinecap="round" />
        <circle cx="10" cy="40" r="3.5" fill="#AB97FF" stroke="#2A2259" strokeWidth="1.5" />
        <circle cx="54" cy="40" r="3.5" fill="#AB97FF" stroke="#2A2259" strokeWidth="1.5" />
        <rect x="21" y="44" width="22" height="11" rx="5.5" fill="#FFFFFF" stroke="#AB97FF" strokeWidth="2" />
        <circle cx="32" cy="49.5" r="2.6" fill="#AB97FF" />
      </svg>
    </button>
  );
}
