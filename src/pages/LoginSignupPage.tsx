import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ErrorBox } from '../components/shared/ErrorBox';
import { Modal } from '../components/shared/Modal';
import { buildAppError, type AppErrorInfo } from '../config/errorCodes';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import { useAppStore } from '../store/AppStoreContext';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function LoginSignupPage() {
  const { signInWithGoogle, signInWithEmail, signUpWithEmail, resetPassword, mapAuthError } =
    useAuth();
  const { t, uiLanguage, isRtl } = useLanguage();
  const { pushToast, recordError, isOnline } = useAppStore();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const initialMode = searchParams.get('mode') === 'signup' ? 'signup' : 'login';

  const [tab, setTab] = useState<'login' | 'signup'>(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [nameError, setNameError] = useState('');
  const [emailError, setEmailError] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [authError, setAuthError] = useState<AppErrorInfo | null>(null);
  const [emailProviderDisabled, setEmailProviderDisabled] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [forgotOpen, setForgotOpen] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetEmailError, setResetEmailError] = useState('');
  const [resetModalError, setResetModalError] = useState<AppErrorInfo | null>(null);
  const [resetBusy, setResetBusy] = useState(false);

  useEffect(() => {
    const mode = searchParams.get('mode');
    if (mode === 'signup' || mode === 'login') {
      setTab(mode);
    }
  }, [searchParams]);

  const handleGoogleSignIn = async () => {
    setAuthError(null);
    if (!isOnline) {
      const offlineErr = buildAppError('NETWORK_OFFLINE', uiLanguage);
      setAuthError(offlineErr);
      return;
    }
    setSubmitting(true);
    try {
      const loadedProfile = await signInWithGoogle();
      pushToast('Signed in successfully.');
      if (loadedProfile && !loadedProfile.onboardingCompleted) {
        navigate('/onboarding');
      } else {
        navigate('/dashboard');
      }
    } catch (err) {
      const mapped = mapAuthError(err, uiLanguage);
      setAuthError(mapped);
      recordError(mapped);
    } finally {
      setSubmitting(false);
    }
  };

  const handleFormSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);

    if (!isOnline) {
      const offlineErr = buildAppError('NETWORK_OFFLINE', uiLanguage);
      setAuthError(offlineErr);
      return;
    }

    if (emailProviderDisabled) {
      setAuthError(buildAppError('E-AUTH-005', uiLanguage));
      return;
    }

    let valid = true;
    if (tab === 'signup' && name.trim().length < 1) {
      setNameError('Please enter your name.');
      valid = false;
    } else {
      setNameError('');
    }

    if (!EMAIL_REGEX.test(email.trim())) {
      setEmailError('Please enter a valid email address.');
      valid = false;
    } else {
      setEmailError('');
    }

    if (password.length < 8) {
      setPasswordError('Password must be at least 8 characters.');
      valid = false;
    } else {
      setPasswordError('');
    }

    if (!valid) return;

    setSubmitting(true);
    try {
      if (tab === 'signup') {
        await signUpWithEmail(name, email, password);
        pushToast('Account created. Let us finish your quick setup.');
        navigate('/onboarding');
      } else {
        const loadedProfile = await signInWithEmail(email, password);
        pushToast('Welcome back!');
        if (loadedProfile && !loadedProfile.onboardingCompleted) {
          navigate('/onboarding');
        } else {
          navigate('/dashboard');
        }
      }
    } catch (err) {
      const mapped = mapAuthError(err, uiLanguage);
      if (mapped.code === 'E-AUTH-005') {
        setEmailProviderDisabled(true);
      }
      setAuthError(mapped);
      recordError(mapped);
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPassword = async (e: FormEvent) => {
    e.preventDefault();
    setResetModalError(null);

    if (!isOnline) {
      setResetModalError(buildAppError('NETWORK_OFFLINE', uiLanguage));
      return;
    }
    if (!EMAIL_REGEX.test(resetEmail.trim())) {
      setResetEmailError('Please enter a valid email address.');
      return;
    }
    setResetEmailError('');
    setResetBusy(true);
    try {
      await resetPassword(resetEmail);
      pushToast('Password reset email sent if an account exists for that address.');
      setForgotOpen(false);
    } catch (err) {
      const mapped = mapAuthError(err, uiLanguage);
      if (mapped.code === 'E-AUTH-005') {
        setEmailProviderDisabled(true);
      }
      setResetModalError(mapped);
      recordError(mapped);
    } finally {
      setResetBusy(false);
    }
  };

  return (
    <main
      dir={isRtl ? 'rtl' : 'ltr'}
      className="min-h-screen w-full max-w-[1440px] mx-auto px-md sm:px-xl py-xl flex items-center justify-center bg-surface"
    >
      <div className="w-full grid grid-cols-1 lg:grid-cols-12 gap-xl items-stretch">
        {/* LEFT Indigo Card */}
        <section className="lg:col-span-6 relative overflow-hidden bg-primary text-on-primary rounded-xl p-xl sm:p-2xl flex flex-col justify-between gap-2xl">
          <div className="relative z-10 flex flex-col gap-xl">
            <Link to="/" className="inline-flex items-center gap-sm self-start min-h-[44px]">
              <img src="/assets/logo.png" alt="EduMind AI" className="w-10 h-10 rounded-sm object-cover" />
              <span className="font-headline text-title-lg text-on-primary">
                EduMind <span className="text-secondary">AI</span>
              </span>
            </Link>

            <h1 className="font-headline text-display-lg-mobile sm:text-display-lg text-on-primary leading-tight">
              <span className="block">YOUR STUDY</span>
              <span className="block mt-xs">
                <span>SPACE, </span>
                <span className="inline-block rounded-full bg-accent text-on-accent px-lg py-xs ml-xs">
                  READY.
                </span>
              </span>
            </h1>

            <ul className="flex flex-col gap-md text-body-lg text-on-primary">
              <li className="flex items-center gap-md">
                <span className="w-8 h-8 rounded-full bg-secondary text-on-secondary inline-flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                    description
                  </span>
                </span>
                <span>PDF to clean notes</span>
              </li>
              <li className="flex items-center gap-md">
                <span className="w-8 h-8 rounded-full bg-secondary text-on-secondary inline-flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                    quiz
                  </span>
                </span>
                <span>Quizzes from your own material</span>
              </li>
              <li className="flex items-center gap-md">
                <span className="w-8 h-8 rounded-full bg-accent text-on-accent inline-flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                    translate
                  </span>
                </span>
                <span>Easy Urdu explanations</span>
              </li>
            </ul>
          </div>

          <div className="relative z-10 flex items-center justify-end pt-md" aria-hidden="true">
            <div className="flex items-center">
              <div className="animate-float-a w-28 h-28 rounded-full rounded-br-sm bg-secondary/90 -mr-5" />
              <div className="animate-float-b w-28 h-28 rounded-full rounded-bl-sm bg-accent/90 -ml-5 mt-md" />
            </div>
          </div>
        </section>

        {/* RIGHT White Card */}
        <section className="lg:col-span-6 bg-surface-container text-on-surface-container border border-surface-variant rounded-xl p-xl sm:p-2xl shadow-sm flex flex-col justify-center">
          <div className="w-full max-w-md mx-auto flex flex-col gap-lg">
            {/* Tabs */}
            <div
              role="tablist"
              aria-label="Authentication mode"
              className="grid grid-cols-2 gap-xs p-xs rounded-full bg-surface border border-surface-variant"
            >
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'login'}
                onClick={() => {
                  setTab('login');
                  setAuthError(null);
                  setNameError('');
                }}
                className={`min-h-[44px] rounded-full py-sm px-md font-label text-label-lg transition-colors ${
                  tab === 'login'
                    ? 'bg-primary text-on-primary'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                {t.auth.loginTab}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === 'signup'}
                onClick={() => {
                  setTab('signup');
                  setAuthError(null);
                }}
                className={`min-h-[44px] rounded-full py-sm px-md font-label text-label-lg transition-colors ${
                  tab === 'signup'
                    ? 'bg-primary text-on-primary'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                {t.auth.signupTab}
              </button>
            </div>

            {authError && (
              <ErrorBox
                error={authError}
                onRetry={handleGoogleSignIn}
                retryLabel="Continue with Google"
              />
            )}

            {/* Google Button */}
            <button
              type="button"
              disabled={submitting}
              onClick={handleGoogleSignIn}
              className="min-h-[44px] w-full inline-flex items-center justify-center gap-sm rounded-full border border-surface-variant bg-surface-container text-on-surface px-lg py-sm font-label text-label-lg transition-transform duration-micro ease-micro hover:-translate-y-0.5 active:scale-95 disabled:opacity-60"
            >
              <span
                className="w-5 h-5 rounded-full bg-surface border border-surface-variant inline-flex items-center justify-center font-headline text-label-sm text-primary"
                aria-hidden="true"
              >
                G
              </span>
              <span>{t.auth.continueGoogle}</span>
            </button>

            <div className="flex items-center gap-md">
              <span className="flex-1 h-px bg-surface-variant" />
              <span className="text-body-sm text-on-surface-variant">or</span>
              <span className="flex-1 h-px bg-surface-variant" />
            </div>

            <form onSubmit={handleFormSubmit} className="flex flex-col gap-md" noValidate>
              {tab === 'signup' && (
                <label className="flex flex-col gap-xs">
                  <span className="font-label text-label-lg text-on-surface">{t.auth.nameLabel}</span>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      if (e.target.value.trim().length > 0) setNameError('');
                    }}
                    placeholder={t.auth.namePlaceholder}
                    className={`min-h-[44px] w-full rounded-full border bg-surface-container px-lg py-sm text-body-md text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-secondary/40 focus:outline-none ${
                      nameError ? 'border-error' : 'border-surface-variant'
                    }`}
                  />
                  {nameError && (
                    <span role="alert" className="text-body-sm text-error px-sm">
                      {nameError}
                    </span>
                  )}
                </label>
              )}

              <label className="flex flex-col gap-xs">
                <span className="font-label text-label-lg text-on-surface">{t.auth.emailLabel}</span>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (EMAIL_REGEX.test(e.target.value.trim())) setEmailError('');
                  }}
                  placeholder={t.auth.emailPlaceholder}
                  inputMode="email"
                  required
                  className={`min-h-[44px] w-full rounded-full border bg-surface-container px-lg py-sm text-body-md text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-secondary/40 focus:outline-none ${
                    emailError ? 'border-error' : 'border-surface-variant'
                  }`}
                />
                {emailError && (
                  <span role="alert" className="text-body-sm text-error px-sm">
                    {emailError}
                  </span>
                )}
              </label>

              <div className="flex flex-col gap-xs">
                <label htmlFor="auth-password-input" className="font-label text-label-lg text-on-surface">
                  {t.auth.passwordLabel}
                </label>
                <div className="relative flex items-center">
                  <input
                    id="auth-password-input"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (e.target.value.length >= 8) setPasswordError('');
                    }}
                    placeholder={t.auth.passwordPlaceholder}
                    required
                    className={`min-h-[44px] w-full rounded-full border bg-surface-container pl-lg pr-14 py-sm text-body-md text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-secondary/40 focus:outline-none ${
                      passwordError ? 'border-error' : 'border-surface-variant'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-1 min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-full text-on-surface-variant hover:text-on-surface"
                  >
                    <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                      {showPassword ? 'visibility_off' : 'visibility'}
                    </span>
                  </button>
                </div>
                {passwordError && (
                  <span role="alert" className="text-body-sm text-error px-sm">
                    {passwordError}
                  </span>
                )}
              </div>

              {tab === 'login' && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      setResetEmail(email);
                      setResetEmailError('');
                      setResetModalError(null);
                      setForgotOpen(true);
                    }}
                    className="min-h-[44px] text-body-sm font-label text-on-surface hover:text-primary underline underline-offset-4"
                  >
                    {t.auth.forgotPassword}
                  </button>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] w-full inline-flex items-center justify-center gap-sm rounded-full bg-primary text-on-primary px-lg py-md font-label text-label-lg transition-transform duration-micro ease-micro hover:-translate-y-0.5 active:scale-95 disabled:opacity-60"
              >
                {submitting && (
                  <span className="material-symbols-outlined text-title-lg animate-spin" aria-hidden="true">
                    progress_activity
                  </span>
                )}
                <span>{tab === 'signup' ? t.auth.signupBtn : t.auth.loginBtn}</span>
              </button>
            </form>
          </div>
        </section>
      </div>

      <Modal open={forgotOpen} onClose={() => setForgotOpen(false)} title="Reset password">
        <form onSubmit={handleResetPassword} className="flex flex-col gap-md" noValidate>
          <p className="text-body-sm text-on-surface-variant">
            Enter your account email and we will send a password reset link.
          </p>
          {resetModalError && <ErrorBox error={resetModalError} />}
          <div className="flex flex-col gap-xs">
            <input
              type="email"
              required
              value={resetEmail}
              onChange={(e) => {
                setResetEmail(e.target.value);
                if (EMAIL_REGEX.test(e.target.value.trim())) setResetEmailError('');
              }}
              placeholder="Enter your email address"
              className={`min-h-[44px] w-full rounded-full border bg-surface px-lg py-sm text-body-md text-on-surface ${
                resetEmailError ? 'border-error' : 'border-surface-variant'
              }`}
            />
            {resetEmailError && (
              <span role="alert" className="text-body-sm text-error px-sm">
                {resetEmailError}
              </span>
            )}
          </div>
          <div className="flex justify-end gap-sm">
            <button
              type="button"
              onClick={() => setForgotOpen(false)}
              className="min-h-[44px] rounded-full border border-surface-variant px-lg py-sm font-label text-label-lg"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={resetBusy}
              className="min-h-[44px] rounded-full bg-primary text-on-primary px-xl py-sm font-label text-label-lg disabled:opacity-60"
            >
              {resetBusy ? 'Sending...' : 'Send reset email'}
            </button>
          </div>
        </form>
      </Modal>
    </main>
  );
}
