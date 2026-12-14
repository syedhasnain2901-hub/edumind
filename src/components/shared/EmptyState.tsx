import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

interface EmptyStateProps {
  icon?: string;
  title: string;
  description: string;
  actionLabel?: string;
  actionTo?: string;
  onAction?: () => void;
  variant?: 'card' | 'indigo';
  children?: ReactNode;
}

export function EmptyState({
  icon = 'inbox',
  title,
  description,
  actionLabel,
  actionTo,
  onAction,
  variant = 'card',
  children,
}: EmptyStateProps) {
  const isIndigo = variant === 'indigo';

  return (
    <div
      className={`rounded-xl p-xl sm:p-2xl flex flex-col items-center justify-center text-center gap-md ${
        isIndigo
          ? 'bg-primary text-on-primary shadow-sm'
          : 'bg-surface-container border border-surface-variant text-on-surface shadow-sm'
      }`}
    >
      <span
        className={`w-14 h-14 rounded-full inline-flex items-center justify-center ${
          isIndigo ? 'bg-secondary/20 text-accent' : 'bg-surface text-primary'
        }`}
      >
        <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
          {icon}
        </span>
      </span>

      <div className="flex flex-col gap-xs max-w-md">
        <h2
          className={`font-headline text-title-lg ${
            isIndigo ? 'text-on-primary' : 'text-on-surface'
          }`}
        >
          {title}
        </h2>
        <p
          className={`text-body-sm ${
            isIndigo ? 'text-on-dark-muted' : 'text-on-surface-variant'
          }`}
        >
          {description}
        </p>
      </div>

      {children}

      {actionLabel && actionTo && (
        <Link
          to={actionTo}
          className={`min-h-[44px] inline-flex items-center justify-center gap-sm rounded-full px-xl py-sm font-label text-label-lg transition-transform duration-micro ease-micro hover:scale-[1.02] active:scale-[0.98] ${
            isIndigo ? 'bg-accent text-on-accent' : 'bg-primary text-on-primary'
          }`}
        >
          <span>{actionLabel}</span>
        </Link>
      )}

      {actionLabel && !actionTo && onAction && (
        <button
          type="button"
          onClick={onAction}
          className={`min-h-[44px] inline-flex items-center justify-center gap-sm rounded-full px-xl py-sm font-label text-label-lg transition-transform duration-micro ease-micro hover:scale-[1.02] active:scale-[0.98] ${
            isIndigo ? 'bg-accent text-on-accent' : 'bg-primary text-on-primary'
          }`}
        >
          <span>{actionLabel}</span>
        </button>
      )}
    </div>
  );
}
