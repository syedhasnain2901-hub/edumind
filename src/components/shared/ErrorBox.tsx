import { useState } from 'react';
import {
  formatSanitizedErrorDetails,
  getAudienceErrorCopy,
  type AppErrorInfo,
} from '../../config/errors';
import { useOptionalAuth } from '../../contexts/AuthContext';
import { useOptionalLanguage } from '../../contexts/LanguageContext';

interface ErrorBoxProps {
  error: AppErrorInfo;
  onRetry?: () => void;
  retryLabel?: string;
}

export function ErrorBox({ error, onRetry, retryLabel }: ErrorBoxProps) {
  const { t, uiLanguage, isRtl } = useOptionalLanguage();
  const authCtx = useOptionalAuth();
  const isAdmin = Boolean(authCtx?.isAdmin);
  const [copied, setCopied] = useState(false);

  const resolvedAudience = getAudienceErrorCopy(error?.code || 'UNKNOWN_ERROR', uiLanguage, isAdmin);
  const hideAdminCopy = !isAdmin && Boolean(resolvedAudience.entry.studentCopy);

  const steps = hideAdminCopy
    ? uiLanguage === 'ur'
      ? resolvedAudience.stepsUr
      : resolvedAudience.stepsEn
    : Array.isArray(error?.steps) && error.steps.length > 0
      ? error.steps
      : uiLanguage === 'ur'
        ? resolvedAudience.stepsUr
        : resolvedAudience.stepsEn;

  const errorTitle = hideAdminCopy
    ? uiLanguage === 'ur'
      ? resolvedAudience.titleUr
      : resolvedAudience.titleEn
    : error?.title || (uiLanguage === 'ur' ? resolvedAudience.titleUr : resolvedAudience.titleEn);

  const errorMessage = hideAdminCopy
    ? uiLanguage === 'ur'
      ? resolvedAudience.messageUr
      : resolvedAudience.messageEn
    : error?.message || (uiLanguage === 'ur' ? resolvedAudience.messageUr : resolvedAudience.messageEn);

  const errorId = error?.errorId || 'EDM-ERR';
  const errorIdLabel = t?.common?.errorIdLabel || 'Error ID';
  const howToFixLabel = t?.common?.howToFix || 'How to fix';
  const tryAgainLabel = retryLabel || t?.common?.tryAgain || 'Try again';

  const handleCopyDetails = async () => {
    const detailsText = formatSanitizedErrorDetails(error, isAdmin);
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(detailsText);
      } else if (typeof document !== 'undefined') {
        const textarea = document.createElement('textarea');
        textarea.value = detailsText;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.left = '-9999px';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section
      role="alert"
      aria-live="assertive"
      dir={isRtl ? 'rtl' : 'ltr'}
      className="bg-surface-container border border-error/30 rounded-xl p-xl shadow-sm flex flex-col gap-md"
    >
      <div className="flex items-start justify-between gap-md flex-wrap">
        <div className="flex items-start gap-md">
          <span className="w-11 h-11 rounded-full bg-error/10 text-error inline-flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
              error_outline
            </span>
          </span>
          <div className="flex flex-col gap-xs">
            <h2 className="font-headline text-title-lg text-on-surface">{errorTitle}</h2>
            <p className="text-body-sm text-on-surface-variant">{errorMessage}</p>
          </div>
        </div>
        <span className="rounded-full bg-surface border border-surface-variant px-md py-xs font-label text-label-sm text-on-surface-variant tabular-nums">
          {errorIdLabel}: {errorId}
        </span>
      </div>

      {steps.length > 0 && (
        <div className="rounded-lg bg-surface p-md flex flex-col gap-xs">
          <span className="font-label text-label-sm text-on-surface">{howToFixLabel}</span>
          <ol className="list-decimal list-inside flex flex-col gap-xs text-body-sm text-on-surface-variant">
            {steps.map((step, index) => (
              <li key={index}>{step}</li>
            ))}
          </ol>
        </div>
      )}

      <div className="flex items-center justify-end gap-sm flex-wrap pt-xs">
        <button
          type="button"
          onClick={handleCopyDetails}
          className="min-h-[44px] inline-flex items-center justify-center gap-xs rounded-full border border-surface-variant bg-surface text-on-surface px-lg py-sm font-label text-label-sm hover:border-primary transition-colors"
        >
          <span className="material-symbols-outlined text-title-sm" aria-hidden="true">
            {copied ? 'check' : 'content_copy'}
          </span>
          <span>{copied ? (uiLanguage === 'ur' ? 'کاپی ہو گیا' : 'Copied!') : (uiLanguage === 'ur' ? 'تفصیلات کاپی کریں' : 'Copy details')}</span>
        </button>

        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="min-h-[44px] inline-flex items-center justify-center gap-sm rounded-full bg-primary text-on-primary px-xl py-sm font-label text-label-lg transition-transform duration-micro ease-micro hover:scale-[1.02] active:scale-[0.98]"
          >
            <span className="material-symbols-outlined text-title-md" aria-hidden="true">
              refresh
            </span>
            <span>{tryAgainLabel}</span>
          </button>
        )}
      </div>
    </section>
  );
}
