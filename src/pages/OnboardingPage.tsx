import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ErrorBox } from '../components/shared/ErrorBox';
import { ProgressSteps } from '../components/shared/ProgressSteps';
import {
  ONBOARDING_SUBJECTS,
  PREFERRED_STUDY_TIMES,
  STUDY_LEVELS,
  type PreferredStudyTime,
  type StudyLevelOption,
} from '../config/constants';
import { buildAppError, type AppErrorInfo } from '../config/errorCodes';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import type { ExplanationLanguagePref } from '../i18n/translations';
import { useAppStore } from '../store/AppStoreContext';

function normalizeStudyLevel(val?: string): StudyLevelOption {
  if (val === 'College' || val === 'University' || val === 'Competitive exam') {
    return val;
  }
  if (val === 'Exam Prep') return 'Competitive exam';
  return 'School';
}

export function OnboardingPage() {
  const { user, profile, profileLoaded, saveProfile, logout } = useAuth();
  const { onboardingDraft, setOnboardingDraft, pushToast, isOnline, recordError } = useAppStore();
  const { preference, setPreference, uiLanguage, isRtl } = useLanguage();
  const navigate = useNavigate();

  const hydratedFromProfile = useRef(false);

  const [step, setStep] = useState<1 | 2 | 3>(() => {
    if (profile?.onboardingStep === 2) return 2;
    if (profile?.onboardingStep === 3) return 3;
    return 1;
  });
  const [name, setName] = useState(
    profile?.displayName || user?.displayName || onboardingDraft.name || '',
  );
  const [studyLevel, setStudyLevel] = useState<StudyLevelOption>(
    normalizeStudyLevel(profile?.studyLevel || onboardingDraft.studyLevel),
  );
  const [subjects, setSubjects] = useState<string[]>(
    Array.isArray(profile?.subjects) && profile.subjects.length > 0
      ? profile.subjects
      : Array.isArray(onboardingDraft.subjects)
        ? onboardingDraft.subjects
        : [],
  );
  const [languagePref, setLanguagePref] = useState<ExplanationLanguagePref>(
    profile?.preferredLanguage || onboardingDraft.preferredLanguage || preference,
  );
  const [examDate, setExamDate] = useState<string>(
    profile?.examDate || onboardingDraft.examDate || '',
  );
  const [dailyStudyHours, setDailyStudyHours] = useState<number>(
    profile?.dailyStudyHours || onboardingDraft.dailyStudyHours || 3,
  );
  const [preferredStudyTime, setPreferredStudyTime] = useState<PreferredStudyTime>(
    profile?.preferredStudyTime || onboardingDraft.preferredStudyTime || 'Evening',
  );

  const [validationMsg, setValidationMsg] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<AppErrorInfo | null>(null);

  // Hydrate once when Firestore profile finishes loading after refresh
  useEffect(() => {
    if (!profileLoaded || !profile || hydratedFromProfile.current) return;
    hydratedFromProfile.current = true;
    if (profile.displayName) setName(profile.displayName);
    if (profile.studyLevel) setStudyLevel(normalizeStudyLevel(profile.studyLevel));
    if (profile.subjects && profile.subjects.length > 0) setSubjects(profile.subjects);
    if (profile.preferredLanguage) setLanguagePref(profile.preferredLanguage);
    if (profile.examDate) setExamDate(profile.examDate);
    if (profile.dailyStudyHours) setDailyStudyHours(profile.dailyStudyHours);
    if (profile.preferredStudyTime) setPreferredStudyTime(profile.preferredStudyTime);
    if (profile.onboardingStep === 2 || profile.onboardingStep === 3) {
      setStep(profile.onboardingStep);
    }
  }, [profile, profileLoaded]);

  const syncDraft = (overrides?: Partial<typeof onboardingDraft>) => {
    setOnboardingDraft({
      ...onboardingDraft,
      name,
      studyLevel,
      subjects,
      preferredLanguage: languagePref,
      examDate,
      dailyStudyHours,
      preferredStudyTime,
      ...overrides,
    });
  };

  const toggleSubject = (subject: string) => {
    setValidationMsg('');
    const current = Array.isArray(subjects) ? subjects : [];
    const next = current.includes(subject)
      ? current.filter((item) => item !== subject)
      : current.length < 15
        ? [...current, subject]
        : current;
    setSubjects(next);
    syncDraft({ subjects: next });
  };

  const handleStep1Next = async () => {
    setError(null);
    const trimmedName = name.trim();
    if (!trimmedName || trimmedName.length > 80) {
      setValidationMsg('Please enter your name (1 to 80 characters) to continue.');
      return;
    }
    if (!isOnline) {
      setError(buildAppError('NETWORK_OFFLINE', uiLanguage));
      return;
    }
    setValidationMsg('');
    setSaving(true);
    syncDraft({ name: trimmedName, studyLevel });
    try {
      await saveProfile({
        displayName: trimmedName,
        studyLevel,
        onboardingStep: 2,
      });
      setStep(2);
    } catch {
      const err = buildAppError('PERMISSION_DENIED', uiLanguage);
      setError(err);
      recordError(err);
    } finally {
      setSaving(false);
    }
  };

  const handleStep2Next = async () => {
    setError(null);
    if (subjects.length === 0) {
      setValidationMsg('Select at least one subject to personalize your study space.');
      return;
    }
    if (!isOnline) {
      setError(buildAppError('NETWORK_OFFLINE', uiLanguage));
      return;
    }
    setValidationMsg('');
    setSaving(true);
    setPreference(languagePref);
    syncDraft({ subjects, preferredLanguage: languagePref });
    try {
      await saveProfile({
        subjects,
        preferredLanguage: languagePref,
        onboardingStep: 3,
      });
      setStep(3);
    } catch {
      const err = buildAppError('PERMISSION_DENIED', uiLanguage);
      setError(err);
      recordError(err);
    } finally {
      setSaving(false);
    }
  };

  const handleFinish = async () => {
    setError(null);
    const cleanExamDate = examDate.trim();
    if (cleanExamDate && !/^\d{4}-\d{2}-\d{2}$/.test(cleanExamDate)) {
      setValidationMsg('Please enter a valid exam date or leave it blank.');
      return;
    }
    if (dailyStudyHours < 1 || dailyStudyHours > 8) {
      setValidationMsg('Daily study hours must be between 1 and 8.');
      return;
    }
    if (!isOnline) {
      setError(buildAppError('NETWORK_OFFLINE', uiLanguage));
      return;
    }

    setValidationMsg('');
    setSaving(true);
    syncDraft({
      examDate: cleanExamDate,
      dailyStudyHours,
      preferredStudyTime,
    });

    try {
      await saveProfile({
        displayName: name.trim() || profile?.displayName || '',
        studyLevel,
        subjects,
        preferredLanguage: languagePref,
        examDate: cleanExamDate,
        dailyStudyHours,
        preferredStudyTime,
        onboardingStep: 3,
        onboardingCompleted: true,
      });
      pushToast('Study profile saved!');
      navigate('/dashboard', { replace: true });
    } catch {
      const err = buildAppError('PERMISSION_DENIED', uiLanguage);
      setError(err);
      recordError(err);
    } finally {
      setSaving(false);
    }
  };

  const handleBack = () => {
    setValidationMsg('');
    setError(null);
    syncDraft();
    if (step === 3) setStep(2);
    else if (step === 2) setStep(1);
  };

  const handleSwitchAccount = async () => {
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <main
      dir={isRtl ? 'rtl' : 'ltr'}
      className="min-h-screen w-full max-w-[1440px] mx-auto px-md sm:px-xl py-xl flex items-center justify-center bg-surface"
    >
      <section className="w-full max-w-2xl bg-primary text-on-primary rounded-xl p-xl sm:p-2xl shadow-sm flex flex-col gap-xl">
        {/* Top Row: Logo + Step Counter */}
        <header className="flex items-center justify-between gap-md">
          <Link to="/" className="inline-flex items-center gap-sm min-h-[44px]">
            <img src="/assets/logo.png" alt="EduMind AI" className="w-9 h-9 rounded-sm object-cover" />
            <span className="font-headline text-title-lg text-on-primary">
              EduMind <span className="text-secondary">AI</span>
            </span>
          </Link>
          <span className="font-label text-label-lg text-secondary tabular-nums">
            Step {step} of 3
          </span>
        </header>

        {/* Lime Progress Bar */}
        <ProgressSteps currentStep={step} totalSteps={3} />

        {error && (
          <ErrorBox
            error={error}
            onRetry={step === 1 ? handleStep1Next : step === 2 ? handleStep2Next : handleFinish}
          />
        )}

        {validationMsg && (
          <div
            role="alert"
            className="rounded-lg bg-error/90 text-on-error px-md py-sm font-label text-label-sm"
          >
            {validationMsg}
          </div>
        )}

        {/* STEP 1: Name and Study Level */}
        {step === 1 && (
          <div className="flex flex-col gap-lg">
            <h1 className="font-headline text-headline-lg-mobile sm:text-headline-lg text-on-primary text-balance">
              Tell us about you
            </h1>

            <label className="flex flex-col gap-xs">
              <span className="font-label text-label-lg text-on-dark-muted">Your name</span>
              <input
                type="text"
                value={name}
                maxLength={80}
                onChange={(e) => {
                  setName(e.target.value);
                  if (e.target.value.trim()) setValidationMsg('');
                  syncDraft({ name: e.target.value });
                }}
                placeholder="Enter your name"
                className="min-h-[44px] w-full rounded-full border border-secondary/40 bg-surface-container px-lg py-sm text-body-md text-on-surface placeholder:text-on-surface-variant focus:border-accent focus:ring-2 focus:ring-accent focus:outline-none"
              />
            </label>

            <div className="flex flex-col gap-sm">
              <span className="font-label text-label-lg text-on-dark-muted">Study level</span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-md">
                {STUDY_LEVELS.map((lvl) => {
                  const active = studyLevel === lvl;
                  const icon =
                    lvl === 'School'
                      ? 'backpack'
                      : lvl === 'College'
                        ? 'school'
                        : lvl === 'University'
                          ? 'account_balance'
                          : 'workspace_premium';
                  return (
                    <button
                      key={lvl}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setStudyLevel(lvl);
                        syncDraft({ studyLevel: lvl });
                      }}
                      className={`min-h-[60px] rounded-lg border p-lg text-left transition-transform duration-micro ease-micro hover:-translate-y-0.5 flex items-center gap-md ${
                        active
                          ? 'border-accent bg-accent text-on-accent'
                          : 'border-secondary/40 bg-primary text-on-primary'
                      }`}
                    >
                      <span
                        className={`w-10 h-10 rounded-full inline-flex items-center justify-center shrink-0 ${
                          active ? 'bg-primary text-on-primary' : 'bg-secondary text-on-secondary'
                        }`}
                      >
                        <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                          {icon}
                        </span>
                      </span>
                      <span className="font-headline text-title-md">{lvl}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* STEP 2: Subjects and Explanation Language */}
        {step === 2 && (
          <div className="flex flex-col gap-lg">
            <h1 className="font-headline text-headline-lg-mobile sm:text-headline-lg text-on-primary text-balance">
              What do you study?
            </h1>

            <div className="flex flex-col gap-sm">
              <span className="font-label text-label-lg text-on-dark-muted">
                Select your subjects
              </span>
              <div className="flex flex-wrap items-center gap-sm">
                {ONBOARDING_SUBJECTS.map((subj) => {
                  const active = subjects.includes(subj);
                  return (
                    <button
                      key={subj}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleSubject(subj)}
                      className={`min-h-[44px] rounded-full px-lg py-sm font-label text-label-lg transition-transform duration-micro ease-micro active:scale-95 ${
                        active
                          ? 'bg-accent text-on-accent'
                          : 'border border-secondary/40 bg-primary/40 text-on-primary hover:border-accent'
                      }`}
                    >
                      {subj}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col gap-sm">
              <span className="font-label text-label-lg text-on-dark-muted">
                Explanation language
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-md">
                <button
                  type="button"
                  aria-pressed={languagePref === 'ur'}
                  onClick={() => {
                    setLanguagePref('ur');
                    setPreference('ur');
                    syncDraft({ preferredLanguage: 'ur' });
                  }}
                  className={`min-h-[68px] rounded-lg border p-lg text-left transition-transform duration-micro ease-micro hover:-translate-y-0.5 flex flex-col gap-xs ${
                    languagePref === 'ur'
                      ? 'border-accent bg-accent text-on-accent'
                      : 'border-secondary/40 bg-primary text-on-primary hover:border-accent'
                  }`}
                >
                  <span className="font-headline text-title-md">Easy Urdu</span>
                  <span
                    className={`font-urdu text-urdu-md ${
                      languagePref === 'ur' ? 'text-on-accent' : 'text-on-dark-muted'
                    }`}
                    dir="rtl"
                  >
                    آسان اردو
                  </span>
                </button>

                <button
                  type="button"
                  aria-pressed={languagePref === 'en'}
                  onClick={() => {
                    setLanguagePref('en');
                    setPreference('en');
                    syncDraft({ preferredLanguage: 'en' });
                  }}
                  className={`min-h-[68px] rounded-lg border p-lg text-left transition-transform duration-micro ease-micro hover:-translate-y-0.5 flex flex-col gap-xs ${
                    languagePref === 'en'
                      ? 'border-accent bg-accent text-on-accent'
                      : 'border-secondary/40 bg-primary text-on-primary hover:border-accent'
                  }`}
                >
                  <span className="font-headline text-title-md">English</span>
                  <span
                    className={`text-body-sm ${
                      languagePref === 'en' ? 'text-on-accent' : 'text-on-dark-muted'
                    }`}
                  >
                    Clear &amp; simple
                  </span>
                </button>

                <button
                  type="button"
                  aria-pressed={languagePref === 'both'}
                  onClick={() => {
                    setLanguagePref('both');
                    setPreference('both');
                    syncDraft({ preferredLanguage: 'both' });
                  }}
                  className={`min-h-[68px] rounded-lg border p-lg text-left transition-transform duration-micro ease-micro hover:-translate-y-0.5 flex flex-col gap-xs ${
                    languagePref === 'both'
                      ? 'border-accent bg-accent text-on-accent'
                      : 'border-secondary/40 bg-primary text-on-primary hover:border-accent'
                  }`}
                >
                  <span className="font-headline text-title-md">Both</span>
                  <span
                    className={`text-body-sm ${
                      languagePref === 'both' ? 'text-on-accent' : 'text-on-dark-muted'
                    }`}
                  >
                    English + Urdu
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* STEP 3: Exam Date (optional), Daily Hours, Preferred Study Time */}
        {step === 3 && (
          <div className="flex flex-col gap-lg">
            <h1 className="font-headline text-headline-lg-mobile sm:text-headline-lg text-on-primary text-balance">
              Plan your study time
            </h1>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-lg items-end">
              <label className="flex flex-col gap-xs">
                <div className="flex items-center justify-between gap-sm">
                  <span className="font-label text-label-lg text-on-dark-muted">
                    Exam date (optional)
                  </span>
                  {examDate && (
                    <button
                      type="button"
                      onClick={() => {
                        setExamDate('');
                        syncDraft({ examDate: '' });
                      }}
                      className="text-label-sm text-secondary underline underline-offset-2"
                    >
                      Skip date
                    </button>
                  )}
                </div>
                <input
                  type="date"
                  value={examDate}
                  onChange={(e) => {
                    setExamDate(e.target.value);
                    syncDraft({ examDate: e.target.value });
                  }}
                  className="min-h-[44px] w-full rounded-full border border-secondary/40 bg-surface-container px-lg py-sm text-body-md text-on-surface focus:border-accent focus:ring-2 focus:ring-accent focus:outline-none tabular-nums"
                />
              </label>

              <label className="flex flex-col gap-xs">
                <div className="flex items-center justify-between">
                  <span className="font-label text-label-lg text-on-dark-muted">
                    Daily study hours
                  </span>
                  <span className="font-headline text-title-md text-accent tabular-nums">
                    {dailyStudyHours} {dailyStudyHours === 1 ? 'hour / day' : 'hours / day'}
                  </span>
                </div>
                <div className="min-h-[44px] flex items-center">
                  <input
                    type="range"
                    min={1}
                    max={8}
                    value={dailyStudyHours}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setDailyStudyHours(val);
                      syncDraft({ dailyStudyHours: val });
                    }}
                    className="w-full accent-accent cursor-pointer"
                  />
                </div>
              </label>
            </div>

            <div className="flex flex-col gap-sm">
              <span className="font-label text-label-lg text-on-dark-muted">
                Preferred study time
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-md">
                {PREFERRED_STUDY_TIMES.map((timeOpt) => {
                  const active = preferredStudyTime === timeOpt;
                  const icon =
                    timeOpt === 'Morning'
                      ? 'wb_sunny'
                      : timeOpt === 'Afternoon'
                        ? 'light_mode'
                        : timeOpt === 'Evening'
                          ? 'wb_twilight'
                          : 'dark_mode';
                  return (
                    <button
                      key={timeOpt}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setPreferredStudyTime(timeOpt);
                        syncDraft({ preferredStudyTime: timeOpt });
                      }}
                      className={`min-h-[72px] rounded-lg border p-md text-center transition-transform duration-micro ease-micro hover:-translate-y-0.5 flex flex-col items-center justify-center gap-xs ${
                        active
                          ? 'border-accent bg-accent text-on-accent'
                          : 'border-secondary/40 bg-primary text-on-primary hover:border-accent'
                      }`}
                    >
                      <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                        {icon}
                      </span>
                      <span className="font-label text-label-lg">{timeOpt}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Plan Summary */}
            <div className="rounded-lg bg-secondary text-on-secondary p-md flex flex-col gap-xs">
              <span className="font-label text-label-sm">Your plan summary</span>
              <p className="text-body-md font-title text-on-secondary">
                {dailyStudyHours} hrs/day · {preferredStudyTime}
                {examDate ? ` · Exam: ${examDate}` : ' · Exam date skipped (add anytime in Settings)'}
              </p>
            </div>
          </div>
        )}

        {/* Footer Actions */}
        <footer className="flex items-center justify-between gap-md pt-sm">
          {step === 1 ? (
            <button
              type="button"
              onClick={handleSwitchAccount}
              className="min-h-[44px] inline-flex items-center justify-center rounded-full border border-secondary/40 text-on-primary px-lg py-sm font-label text-label-lg hover:border-on-primary"
            >
              Switch account
            </button>
          ) : (
            <button
              type="button"
              disabled={saving}
              onClick={handleBack}
              className="min-h-[44px] inline-flex items-center justify-center rounded-full border border-secondary/40 text-on-primary px-xl py-sm font-label text-label-lg hover:border-on-primary disabled:opacity-60"
            >
              Back
            </button>
          )}

          {step < 3 ? (
            <button
              type="button"
              disabled={saving}
              onClick={step === 1 ? handleStep1Next : handleStep2Next}
              className="min-h-[44px] inline-flex items-center justify-center rounded-full bg-accent text-on-accent px-xl py-sm font-label text-label-lg transition-transform duration-micro ease-micro hover:-translate-y-0.5 active:scale-95 disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Next'}
            </button>
          ) : (
            <button
              type="button"
              disabled={saving}
              onClick={handleFinish}
              className="min-h-[44px] inline-flex items-center justify-center rounded-full bg-accent text-on-accent px-xl py-sm font-label text-label-lg transition-transform duration-micro ease-micro hover:-translate-y-0.5 active:scale-95 disabled:opacity-60"
            >
              {saving ? 'Saving...' : 'Start learning'}
            </button>
          )}
        </footer>
      </section>
    </main>
  );
}
