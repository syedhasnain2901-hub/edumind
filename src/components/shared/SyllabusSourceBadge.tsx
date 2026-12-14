import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '../../services/api';
import { useLanguage } from '../../contexts/LanguageContext';
import { useAppStore } from '../../store/AppStoreContext';

interface SyllabusSource {
  url: string;
  title: string;
  type: 'official' | 'secondary' | 'unverified';
  domain_type?: 'official' | 'secondary';
}

interface SyllabusRecord {
  id: string;
  board: string;
  class: number;
  group: string;
  subject: string;
  sources: SyllabusSource[];
  domain_type?: 'official' | 'secondary';
  status: 'verified' | 'unverified' | 'not_found' | 'official' | 'secondary' | 'not found';
  retrievedAt: string;
  needsRefresh?: boolean;
}

interface SyllabusSourceBadgeProps {
  boardCode: string;
  grade: string | number;
  subject: string;
  onStatusChange?: (isLocked: boolean, syllabus: SyllabusRecord | null) => void;
  compact?: boolean;
}

export function SyllabusSourceBadge({
  boardCode,
  grade,
  subject,
  onStatusChange,
  compact = false,
}: SyllabusSourceBadgeProps) {
  const { uiLanguage } = useLanguage();
  const { pushToast } = useAppStore();
  const [syllabus, setSyllabus] = useState<SyllabusRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [inQueue, setInQueue] = useState(false);
  const [requesting, setRequesting] = useState(false);

  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;

  useEffect(() => {
    let isCancelled = false;
    const load = async () => {
      setLoading(true);
      try {
        const res = await apiFetch<{ ok: boolean; syllabus: SyllabusRecord }>(
          `/api/research/syllabus?board=${encodeURIComponent(boardCode)}&grade=${encodeURIComponent(
            grade,
          )}&subject=${encodeURIComponent(subject)}`,
          {},
          uiLanguage,
        );
        if (!isCancelled && res.syllabus) {
          setSyllabus(res.syllabus);
          const isUnlocked =
            res.syllabus.status === 'verified' ||
            res.syllabus.status === 'official' ||
            res.syllabus.status === 'secondary';
          onStatusChangeRef.current?.(!isUnlocked, res.syllabus);
        }
      } catch {
        if (!isCancelled) {
          setSyllabus(null);
          onStatusChangeRef.current?.(true, null);
        }
      } finally {
        if (!isCancelled) setLoading(false);
      }
    };

    if (boardCode && grade && subject) {
      void load();
    }
    return () => {
      isCancelled = true;
    };
  }, [boardCode, grade, subject, uiLanguage]);

  const handleQueueRequest = async () => {
    setRequesting(true);
    try {
      await apiFetch(
        '/api/research/queue',
        {
          method: 'POST',
          body: JSON.stringify({
            board: boardCode,
            class: Number(grade),
            subject,
            group: 'Science',
          }),
        },
        uiLanguage,
      );
      setInQueue(true);
      pushToast('Curriculum research request submitted. Your syllabus is being prepared.', 'info');
    } catch {
      pushToast('Could not queue syllabus. Please try again.', 'error');
    } finally {
      setRequesting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center gap-xs text-xs text-on-surface-variant animate-pulse py-1">
        <span className="w-2.5 h-2.5 rounded-full bg-primary/40 animate-ping" />
        <span>Checking syllabus verification...</span>
      </div>
    );
  }

  if (!syllabus || syllabus.status === 'not_found' || syllabus.status === 'not found') {
    return (
      <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-sm text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center justify-between gap-sm">
        <div className="flex items-center gap-xs">
          <span className="w-2 h-2 rounded-full bg-amber-500 shrink-0" />
          <span>
            <strong>Syllabus is being prepared:</strong> No verified curriculum found yet for{' '}
            {boardCode} Grade {grade} {subject}. Journey gameplay stays locked until official syllabus is cataloged.
          </span>
        </div>
        {!inQueue ? (
          <button
            type="button"
            onClick={handleQueueRequest}
            disabled={requesting}
            className="px-sm py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold text-xs transition shrink-0"
          >
            {requesting ? 'Adding...' : 'Request Research'}
          </button>
        ) : (
          <span className="font-semibold text-amber-700 text-xs shrink-0">In Queue</span>
        )}
      </div>
    );
  }

  const primarySource = syllabus.sources[0];
  let domain = primarySource?.title || 'official education board';
  try {
    if (primarySource?.url) {
      const host = new URL(primarySource.url).hostname.replace(/^www\./, '');
      if (host && !host.includes('vertexaisearch.cloud.google.com') && host !== 'google.com' && !host.endsWith('.google.com')) {
        domain = host;
      }
    }
  } catch {
    domain = primarySource?.title || 'official board portal';
  }

  const formattedDate = new Date(syllabus.retrievedAt).toLocaleDateString('en-PK', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

  const isVerifiedOfficial =
    syllabus.status === 'official' ||
    (syllabus.status === 'verified' && syllabus.domain_type !== 'secondary');
  const isVerifiedSecondary =
    syllabus.status === 'secondary' ||
    (syllabus.status === 'verified' && syllabus.domain_type === 'secondary');

  if (compact) {
    return (
      <div className="inline-flex items-center gap-xs text-xs text-on-surface-variant">
        <span
          className={`w-2 h-2 rounded-full shrink-0 ${
            isVerifiedOfficial
              ? 'bg-emerald-500'
              : isVerifiedSecondary
              ? 'bg-blue-500'
              : 'bg-amber-500'
          }`}
        />
        <span className="truncate">
          Syllabus source: <strong className="text-on-surface">{domain}</strong>, checked on{' '}
          {formattedDate}. AI-generated practice, not approved by any board.
        </span>
        {syllabus.needsRefresh && (
          <span className="text-amber-600 font-semibold shrink-0 ml-1">(Needs refresh)</span>
        )}
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-outline/10 bg-surface-container p-sm sm:px-md text-xs text-on-surface-variant flex flex-col sm:flex-row sm:items-center justify-between gap-xs">
      <div className="flex items-center gap-xs">
        <span
          className={`w-2 h-2 rounded-full shrink-0 ${
            isVerifiedOfficial
              ? 'bg-emerald-500'
              : isVerifiedSecondary
              ? 'bg-blue-500'
              : 'bg-amber-500'
          }`}
        />
        <span>
          Syllabus source: <strong className="text-on-surface">{domain}</strong>, checked on{' '}
          {formattedDate}. AI-generated practice, not approved by any board.
        </span>
      </div>
      <div className="flex items-center gap-xs shrink-0">
        <span
          className={`px-sm py-0.5 rounded-full text-[11px] font-semibold uppercase ${
            isVerifiedOfficial
              ? 'bg-emerald-500/10 text-emerald-600'
              : isVerifiedSecondary
              ? 'bg-blue-500/10 text-blue-600'
              : 'bg-amber-500/10 text-amber-600'
          }`}
        >
          {syllabus.status}
          {syllabus.domain_type ? ` · ${syllabus.domain_type}` : ''}
        </span>
        {syllabus.needsRefresh && (
          <span className="px-sm py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/10 text-amber-600">
            Needs refresh
          </span>
        )}
      </div>
    </div>
  );
}
