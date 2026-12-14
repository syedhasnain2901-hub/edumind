import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { TRANSLATIONS, type ExplanationLanguagePref, type UiLanguage } from '../i18n/translations';

const STORAGE_KEY = 'edumind_language_pref';

interface LanguageContextValue {
  preference: ExplanationLanguagePref;
  uiLanguage: UiLanguage;
  isRtl: boolean;
  setPreference: (pref: ExplanationLanguagePref) => void;
  toggleUiLanguage: () => void;
  t: (typeof TRANSLATIONS)['en'] | (typeof TRANSLATIONS)['ur'];
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

function resolveUiLanguage(pref: ExplanationLanguagePref): UiLanguage {
  return pref === 'ur' ? 'ur' : 'en';
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<ExplanationLanguagePref>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === 'en' || saved === 'ur' || saved === 'both') return saved;
    } catch {
      // ignore storage failure
    }
    return 'both';
  });

  const uiLanguage = resolveUiLanguage(preference);
  const isRtl = uiLanguage === 'ur';

  useEffect(() => {
    document.documentElement.dir = isRtl ? 'rtl' : 'ltr';
    document.documentElement.lang = isRtl ? 'ur' : 'en';
    try {
      localStorage.setItem(STORAGE_KEY, preference);
    } catch {
      // ignore storage failure
    }
  }, [isRtl, preference]);

  const setPreference = (pref: ExplanationLanguagePref) => {
    setPreferenceState(pref);
  };

  const toggleUiLanguage = () => {
    setPreferenceState((prev) => (prev === 'ur' ? 'en' : 'ur'));
  };

  return (
    <LanguageContext.Provider
      value={{
        preference,
        uiLanguage,
        isRtl,
        setPreference,
        toggleUiLanguage,
        t: TRANSLATIONS[uiLanguage],
      }}
    >
      {children}
    </LanguageContext.Provider>
  );
}

export function useOptionalLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (ctx) return ctx;
  return {
    preference: 'en',
    uiLanguage: 'en',
    isRtl: false,
    setPreference: () => {},
    toggleUiLanguage: () => {},
    t: TRANSLATIONS.en,
  };
}

export function useLanguage() {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error('useLanguage must be used within LanguageProvider');
  }
  return ctx;
}
