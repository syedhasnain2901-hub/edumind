import { useEffect, useState, useMemo } from 'react';
import { Navigate } from 'react-router-dom';
import { AppShell } from '../components/layout/AppShell';
import { ErrorBox } from '../components/shared/ErrorBox';
import { Loader } from '../components/shared/Loader';
import { CORE_SUBJECTS, GRADES, type GradeOption } from '../config/constants';
import { buildAppError, type AppErrorInfo } from '../config/errorCodes';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import { apiFetch, ApiClientError } from '../services/api';
import { useAppStore } from '../store/AppStoreContext';

interface BoardItem {
  code: string;
  officialName: string;
  province: string;
  officialWebsiteDomain: string;
  sourceUrls: string[];
  retrievedDate: string;
  active: boolean;
}

interface SyllabusChapter {
  no: number;
  title: string;
  topics: string[];
  marks: number | null;
}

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
  chapters: SyllabusChapter[];
  sources: SyllabusSource[];
  domain_type?: 'official' | 'secondary';
  status: 'verified' | 'unverified' | 'not_found' | 'official' | 'secondary' | 'not found';
  conflict?: boolean;
  retrievedAt: string;
  updatedAt?: string;
  needsRefresh?: boolean;
}

interface QueueItem {
  id: string;
  board: string;
  class: number;
  group: string;
  subject: string;
  requestedByUid?: string;
  requestedAt: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  error?: string;
}

export function BoardResearchAdminPage() {
  const { isAdmin, authReady } = useAuth();
  const { uiLanguage } = useLanguage();
  const { recordError, pushToast } = useAppStore();

  const [boards, setBoards] = useState<BoardItem[]>([]);
  const [catalog, setCatalog] = useState<SyllabusRecord[]>([]);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [loadingData, setLoadingData] = useState(true);

  // Filter & selection states
  const [selectedBoard, setSelectedBoard] = useState<string>('BISE_LAHORE');
  const [selectedGrade, setSelectedGrade] = useState<GradeOption>('9');
  const [selectedGroup, setSelectedGroup] = useState<string>('Science');
  const [selectedSubject, setSelectedSubject] = useState<string>('Physics');
  const [forceRefresh, setForceRefresh] = useState(false);

  // Active inspected record
  const [inspectedRecord, setInspectedRecord] = useState<SyllabusRecord | null>(null);

  // Research action states
  const [researching, setResearching] = useState(false);
  const [processingQueue, setProcessingQueue] = useState(false);
  const [activeError, setActiveError] = useState<AppErrorInfo | null>(null);

  // Question Bank coverage states
  const [bankCoverage, setBankCoverage] = useState<{
    readyLevels: number;
    regeneratingLevels: number;
    failedLevels: number;
    generatedCount?: number;
    keptCount?: number;
    validationPassRate: number;
  } | null>(null);
  const [regenLevel, setRegenLevel] = useState<number>(1);
  const [regeneratingLevel, setRegeneratingLevel] = useState(false);

  // If user is not admin, record error E-SYL-004 and redirect
  useEffect(() => {
    if (authReady && !isAdmin) {
      recordError(buildAppError('E-SYL-004', uiLanguage));
      pushToast('The Board Research console is reserved for verified administrators.', 'error');
    }
  }, [authReady, isAdmin, recordError, pushToast, uiLanguage]);

  // Load initial data
  const fetchData = async () => {
    setLoadingData(true);
    setActiveError(null);
    try {
      const [boardsRes, catalogRes, queueRes] = await Promise.all([
        apiFetch<{ ok: boolean; boards: BoardItem[] }>('/api/research/boards', {}, uiLanguage),
        apiFetch<{ ok: boolean; catalog: SyllabusRecord[] }>('/api/research/catalog', {}, uiLanguage),
        apiFetch<{ ok: boolean; queue: QueueItem[] }>('/api/research/queue', {}, uiLanguage),
      ]);

      if (boardsRes.boards) setBoards(boardsRes.boards);
      if (catalogRes.catalog) {
        setCatalog(catalogRes.catalog);
        // Find default inspected record
        const def = catalogRes.catalog.find(
          (c) => c.board === 'BISE_LAHORE' && c.class === 9 && c.subject === 'Physics',
        );
        if (def) setInspectedRecord(def);
      }
      if (queueRes.queue) setQueue(queueRes.queue);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setActiveError(err.info);
      } else {
        setActiveError(buildAppError('UNKNOWN_ERROR', uiLanguage));
      }
    } finally {
      setLoadingData(false);
    }
  };

  const fetchBankCoverage = async (b: string, g: string, s: string) => {
    try {
      const covRes = await apiFetch<{
        ok: boolean;
        coverage: {
          readyLevels: number;
          regeneratingLevels: number;
          failedLevels: number;
          validationPassRate: number;
        };
      }>(
        `/api/level/coverage?board=${encodeURIComponent(b)}&class=${encodeURIComponent(
          g,
        )}&subject=${encodeURIComponent(s)}`,
        {},
        uiLanguage,
      );
      if (covRes.coverage) setBankCoverage(covRes.coverage);
    } catch {
      setBankCoverage(null);
    }
  };

  useEffect(() => {
    if (isAdmin) {
      void fetchData();
    }
  }, [isAdmin]);

  useEffect(() => {
    if (isAdmin) {
      void fetchBankCoverage(selectedBoard, selectedGrade, selectedSubject);
    }
  }, [isAdmin, selectedBoard, selectedGrade, selectedSubject]);

  const handleRegenerateLevel = async () => {
    setRegeneratingLevel(true);
    setActiveError(null);
    try {
      const res = await apiFetch<{
        ok: boolean;
        levelNumber: number;
        validationPassRate: number;
        questionCount: number;
        coverage: {
          readyLevels: number;
          regeneratingLevels: number;
          failedLevels: number;
          validationPassRate: number;
        };
      }>(
        '/api/level/regenerate',
        {
          method: 'POST',
          body: JSON.stringify({
            board: selectedBoard,
            class: Number(selectedGrade),
            subject: selectedSubject,
            level: regenLevel,
          }),
        },
        uiLanguage,
      );
      if (res.coverage) setBankCoverage(res.coverage);
      pushToast(
        `Level ${res.levelNumber} regenerated (${res.questionCount} questions, ${Math.round(
          res.validationPassRate * 100,
        )}% verified).`,
        'success',
      );
    } catch (err) {
      const info = err instanceof ApiClientError ? err.info : buildAppError('E-BANK-002', uiLanguage);
      setActiveError(info);
      recordError(info);
    } finally {
      setRegeneratingLevel(false);
    }
  };

  // Trigger live search grounding
  const handleRunResearch = async (boardToUse?: string, gradeToUse?: number, subjectToUse?: string) => {
    const targetBoard = boardToUse || selectedBoard;
    const targetGrade = gradeToUse ?? Number(selectedGrade);
    const targetSubject = subjectToUse || selectedSubject;

    setResearching(true);
    setActiveError(null);
    try {
      const res = await apiFetch<{ ok: boolean; syllabus: SyllabusRecord; disclaimer: string }>(
        '/api/research/run',
        {
          method: 'POST',
          body: JSON.stringify({
            board: targetBoard,
            class: targetGrade,
            group: selectedGroup,
            subject: targetSubject,
            force: forceRefresh,
          }),
        },
        uiLanguage,
      );

      if (res.syllabus) {
        setInspectedRecord(res.syllabus);
        // Update local catalog
        setCatalog((prev) => {
          const idx = prev.findIndex((item) => item.id === res.syllabus.id);
          if (idx !== -1) {
            const next = [...prev];
            next[idx] = res.syllabus;
            return next;
          }
          return [...prev, res.syllabus];
        });

        pushToast(`Official syllabus retrieved with ${res.syllabus.chapters.length} verified chapters.`, 'success');
      }
    } catch (err) {
      if (err instanceof ApiClientError) {
        setActiveError(err.info);
        recordError(err.info);
      } else {
        const errorInfo = buildAppError('E-SYL-001', uiLanguage);
        setActiveError(errorInfo);
        recordError(errorInfo);
      }
    } finally {
      setResearching(false);
    }
  };

  // Process next queue item
  const handleProcessQueue = async () => {
    setProcessingQueue(true);
    setActiveError(null);
    try {
      const res = await apiFetch<{ ok: boolean; processed: QueueItem | null; queue: QueueItem[] }>(
        '/api/research/process-queue',
        { method: 'POST' },
        uiLanguage,
      );

      if (res.queue) setQueue(res.queue);
      if (res.processed) {
        pushToast(
          `Queue Item Processed: ${res.processed.board} Grade ${res.processed.class} ${res.processed.subject}: ${res.processed.status}`,
          res.processed.status === 'completed' ? 'success' : 'error',
        );
        // Refresh catalog
        void fetchData();
      } else {
        pushToast('No pending syllabus research requests in queue.', 'info');
      }
    } catch (err) {
      if (err instanceof ApiClientError) {
        setActiveError(err.info);
      }
    } finally {
      setProcessingQueue(false);
    }
  };

  // Matrix calculation
  const matrixStatus = useMemo(() => {
    const map = new Map<string, SyllabusRecord>();
    for (const item of catalog) {
      const key = `${item.board}_${item.class}_${item.subject}`;
      map.set(key, item);
    }
    return map;
  }, [catalog]);

  if (!authReady) {
    return <Loader fullScreen label="Checking permissions..." />;
  }

  if (!isAdmin) {
    return <Navigate to="/dashboard" replace />;
  }

  const selectedBoardObj = boards.find((b) => b.code === selectedBoard);

  return (
    <AppShell>
      <div className="max-w-7xl mx-auto px-md py-lg space-y-xl">
        {/* Header */}
        <div className="bg-surface-container rounded-2xl p-lg border border-outline/10 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-md">
          <div className="space-y-sm">
            <div className="flex items-center gap-sm">
              <span className="px-sm py-xs text-xs font-semibold rounded-full bg-primary/10 text-primary uppercase tracking-wider">
                Admin Console
              </span>
              <span className="px-sm py-xs text-xs font-semibold rounded-full bg-emerald-500/10 text-emerald-600">
                Grounding Engine: gemini-4-hydrogen
              </span>
            </div>
            <h1 className="text-display-sm font-headline text-on-surface">
              Board Research & Syllabus Library
            </h1>
            <p className="text-body-md text-on-surface-variant max-w-3xl">
              Discovers, verifies, and catalogs curriculum from all Pakistani provincial education
              boards (Federal, Punjab, Sindh, KP, Balochistan, AJK, AKU-EB). Strictly powers Journey,
              Quick Quiz, and Study Planner chapter outlines.
            </p>
          </div>

          <div className="flex items-center gap-sm">
            <button
              onClick={() => void fetchData()}
              disabled={loadingData}
              className="px-md py-sm rounded-xl border border-outline/20 hover:bg-surface text-body-sm font-semibold transition"
            >
              {loadingData ? 'Refreshing...' : 'Refresh Catalog'}
            </button>
            <a
              href="/debug"
              className="px-md py-sm rounded-xl bg-surface hover:bg-surface-variant text-body-sm font-semibold border border-outline/20 transition"
            >
              System Debug
            </a>
          </div>
        </div>

        {/* Error notification if any */}
        {activeError && (
          <div className="rounded-xl overflow-hidden shadow-sm">
            <ErrorBox
              error={activeError}
              onRetry={() => handleRunResearch()}
              retryLabel="Retry Live Grounding"
            />
          </div>
        )}

        {/* 1. Research Control Panel & Live Sandbox */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-lg">
          {/* Controls */}
          <div className="lg:col-span-1 bg-surface-container rounded-2xl p-lg border border-outline/10 space-y-md">
            <h2 className="text-title-md font-headline text-on-surface flex items-center justify-between">
              <span>Curriculum Researcher</span>
              <span className="text-xs font-normal text-on-surface-variant">Live Search</span>
            </h2>

            {/* Board Selector */}
            <div className="space-y-xs">
              <label className="text-label-sm font-semibold text-on-surface">Target Board</label>
              <select
                value={selectedBoard}
                onChange={(e) => setSelectedBoard(e.target.value)}
                className="w-full px-md py-sm rounded-xl bg-surface border border-outline/20 text-body-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary"
              >
                {boards.map((b) => (
                  <option key={b.code} value={b.code}>
                    {b.officialName} ({b.province})
                  </option>
                ))}
              </select>
              {selectedBoardObj && (
                <p className="text-xs text-on-surface-variant">
                  Portal: <code className="bg-surface px-xs py-0.5 rounded">{selectedBoardObj.officialWebsiteDomain}</code>
                </p>
              )}
            </div>

            {/* Class / Grade */}
            <div className="space-y-xs">
              <label className="text-label-sm font-semibold text-on-surface">Class / Grade</label>
              <div className="grid grid-cols-7 gap-xs">
                {GRADES.map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setSelectedGrade(g)}
                    className={`py-xs text-center rounded-lg text-body-xs font-semibold transition ${
                      selectedGrade === g
                        ? 'bg-primary text-on-primary'
                        : 'bg-surface hover:bg-surface-variant text-on-surface border border-outline/10'
                    }`}
                  >
                    {g}
                  </button>
                ))}
              </div>
            </div>

            {/* Group */}
            <div className="space-y-xs">
              <label className="text-label-sm font-semibold text-on-surface">Academic Stream</label>
              <select
                value={selectedGroup}
                onChange={(e) => setSelectedGroup(e.target.value)}
                className="w-full px-md py-sm rounded-xl bg-surface border border-outline/20 text-body-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary"
              >
                <option value="Science">Science (Metric / FSc)</option>
                <option value="General">General / Arts</option>
                <option value="Pre-Medical">FSc Pre-Medical</option>
                <option value="Pre-Engineering">FSc Pre-Engineering</option>
                <option value="ICS">ICS (Computer Science)</option>
              </select>
            </div>

            {/* Subject */}
            <div className="space-y-xs">
              <label className="text-label-sm font-semibold text-on-surface">Subject</label>
              <select
                value={selectedSubject}
                onChange={(e) => setSelectedSubject(e.target.value)}
                className="w-full px-md py-sm rounded-xl bg-surface border border-outline/20 text-body-sm text-on-surface focus:outline-none focus:ring-2 focus:ring-primary"
              >
                {CORE_SUBJECTS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>

            {/* Force refresh checkbox */}
            <div className="flex items-center gap-sm pt-xs">
              <input
                type="checkbox"
                id="forceRefreshCheck"
                checked={forceRefresh}
                onChange={(e) => setForceRefresh(e.target.checked)}
                className="h-4 w-4 rounded border-outline/20 text-primary focus:ring-primary"
              />
              <label htmlFor="forceRefreshCheck" className="text-xs text-on-surface-variant">
                Force Refresh (bypass 30-day cooldown)
              </label>
            </div>

            {/* Action button */}
            <button
              onClick={() => handleRunResearch()}
              disabled={researching}
              className="w-full py-md rounded-xl bg-primary hover:bg-primary-hover text-on-primary font-semibold text-body-md transition shadow-md flex items-center justify-center gap-sm disabled:opacity-50"
            >
              {researching ? (
                <>
                  <span className="w-4 h-4 border-2 border-on-primary border-t-transparent rounded-full animate-spin" />
                  <span>Searching Official Boards...</span>
                </>
              ) : (
                <span>Research Official Syllabus</span>
              )}
            </button>
            <p className="text-xs text-on-surface-variant text-center">
              Uses Google Search Grounding to match official textbooks & schemes of studies.
            </p>
          </div>

          {/* Inspected Syllabus Record / Quality Gate details */}
          <div className="lg:col-span-2 bg-surface-container rounded-2xl p-lg border border-outline/10 space-y-md">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-sm border-b border-outline/10 pb-md">
              <div>
                <div className="flex items-center gap-sm">
                  <h3 className="text-title-md font-headline text-on-surface">
                    {inspectedRecord
                      ? `${inspectedRecord.board} • Class ${inspectedRecord.class} ${inspectedRecord.subject}`
                      : 'Select a syllabus record to inspect'}
                  </h3>
                  {inspectedRecord && (
                    <span
                      className={`px-sm py-0.5 text-xs font-semibold rounded-full ${
                        inspectedRecord.status === 'verified' || inspectedRecord.status === 'official'
                          ? 'bg-emerald-500/10 text-emerald-600'
                          : inspectedRecord.status === 'secondary'
                          ? 'bg-blue-500/10 text-blue-600'
                          : inspectedRecord.status === 'unverified'
                          ? 'bg-amber-500/10 text-amber-600'
                          : 'bg-red-500/10 text-red-600'
                      }`}
                    >
                      {inspectedRecord.status.toUpperCase()}
                      {inspectedRecord.domain_type ? ` (${inspectedRecord.domain_type.toUpperCase()})` : ''}
                    </span>
                  )}
                </div>
                {inspectedRecord && (
                  <p className="text-xs text-on-surface-variant mt-1">
                    Retrieved: {new Date(inspectedRecord.retrievedAt).toLocaleString()} • Chapters: {inspectedRecord.chapters.length}
                    {inspectedRecord.needsRefresh && (
                      <span className="ml-2 text-amber-600 font-semibold">• Needs refresh (&gt;90 days)</span>
                    )}
                  </p>
                )}
              </div>

              {inspectedRecord && (
                <button
                  onClick={() =>
                    handleRunResearch(
                      inspectedRecord.board,
                      inspectedRecord.class,
                      inspectedRecord.subject,
                    )
                  }
                  disabled={researching}
                  className="px-md py-sm rounded-xl bg-surface hover:bg-surface-variant text-body-xs font-semibold border border-outline/20 transition flex items-center gap-xs"
                >
                  <span>Re-verify</span>
                </button>
              )}
            </div>

            {inspectedRecord ? (
              <div className="space-y-lg">
                {/* Student-facing attribution notice preview */}
                <div className="p-sm rounded-xl bg-surface border border-outline/10 text-xs text-on-surface-variant flex items-center justify-between">
                  <span>
                    <strong>Student label:</strong> &quot;Syllabus source:{' '}
                    {(() => {
                      const src = inspectedRecord.sources[0];
                      if (!src) return 'official board';
                      try {
                        const host = new URL(src.url).hostname.replace(/^www\./, '');
                        if (host && !host.includes('vertexaisearch.cloud.google.com') && !host.endsWith('.google.com')) {
                          return host;
                        }
                      } catch {
                        // ignore invalid URL
                      }
                      return src.title || 'official board';
                    })()}
                    , checked on {new Date(inspectedRecord.retrievedAt).toLocaleDateString()}. AI-generated practice, not approved by any board.&quot;
                  </span>
                </div>

                {/* Grounding Sources */}
                <div className="space-y-xs">
                  <h4 className="text-label-md font-semibold text-on-surface">Verified Sources</h4>
                  <div className="space-y-xs">
                    {inspectedRecord.sources.map((src, i) => (
                      <div
                        key={i}
                        className="p-sm rounded-xl bg-surface border border-outline/10 flex items-center justify-between text-body-xs"
                      >
                        <div className="space-y-0.5 truncate pr-md">
                          <p className="font-semibold text-on-surface truncate">{src.title}</p>
                          <a
                            href={src.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-primary hover:underline text-xs truncate block"
                          >
                            {src.url}
                          </a>
                        </div>
                        <span
                          className={`px-sm py-0.5 text-xs font-semibold rounded-full shrink-0 ${
                            src.type === 'official'
                              ? 'bg-emerald-500/10 text-emerald-600'
                              : 'bg-blue-500/10 text-blue-600'
                          }`}
                        >
                          {src.type}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Chapters List */}
                <div className="space-y-xs">
                  <h4 className="text-label-md font-semibold text-on-surface flex items-center justify-between">
                    <span>Chapters & Topics ({inspectedRecord.chapters.length})</span>
                    <span className="text-xs text-on-surface-variant">Quality Gate: Passed</span>
                  </h4>
                  <div className="max-h-80 overflow-y-auto space-y-xs pr-xs">
                    {inspectedRecord.chapters.map((ch) => (
                      <div
                        key={ch.no}
                        className="p-md rounded-xl bg-surface border border-outline/10 space-y-xs"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-body-sm text-on-surface">
                            {ch.no}. {ch.title}
                          </span>
                          {ch.marks !== null && (
                            <span className="text-xs font-semibold text-on-surface-variant bg-surface-container px-sm py-0.5 rounded-full">
                              {ch.marks} Marks
                            </span>
                          )}
                        </div>
                        {ch.topics.length > 0 && (
                          <div className="flex flex-wrap gap-xs pt-xs">
                            {ch.topics.map((t, idx) => (
                              <span
                                key={idx}
                                className="px-sm py-0.5 bg-surface-container text-on-surface-variant rounded-md text-body-xs"
                              >
                                {t}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="h-64 flex flex-col items-center justify-center text-center p-lg space-y-sm text-on-surface-variant">
                <p className="text-body-md">No syllabus selected yet.</p>
                <p className="text-body-xs max-w-sm">
                  Pick a subject from the coverage matrix below or run live search to inspect the chapters and sources.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* 2. Coverage Matrix */}
        <div className="bg-surface-container rounded-2xl p-lg border border-outline/10 space-y-md">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-sm">
            <div>
              <h2 className="text-title-md font-headline text-on-surface">
                National Syllabus Coverage Matrix
              </h2>
              <p className="text-body-xs text-on-surface-variant">
                Overview of researched syllabi across boards and grades. Journey gameplay unlocks when status is Official or Secondary.
              </p>
            </div>
            <div className="flex items-center gap-sm">
              <span className="flex items-center gap-xs text-xs">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> Official
              </span>
              <span className="flex items-center gap-xs text-xs">
                <span className="w-2.5 h-2.5 rounded-full bg-blue-500" /> Secondary
              </span>
              <span className="flex items-center gap-xs text-xs">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-500" /> Unverified
              </span>
              <span className="flex items-center gap-xs text-xs">
                <span className="w-2.5 h-2.5 rounded-full bg-gray-400" /> Missing
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-body-xs">
              <thead>
                <tr className="border-b border-outline/10 bg-surface">
                  <th className="p-sm font-semibold text-on-surface">Board</th>
                  <th className="p-sm font-semibold text-on-surface">Province</th>
                  <th className="p-sm font-semibold text-on-surface">Grade</th>
                  {CORE_SUBJECTS.slice(0, 6).map((sub) => (
                    <th key={sub} className="p-sm font-semibold text-on-surface">
                      {sub}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-outline/5">
                {boards.slice(0, 10).map((board) => (
                  <tr key={board.code} className="hover:bg-surface/50 transition">
                    <td className="p-sm font-semibold text-on-surface whitespace-nowrap">
                      {board.code}
                    </td>
                    <td className="p-sm text-on-surface-variant whitespace-nowrap">
                      {board.province}
                    </td>
                    <td className="p-sm text-on-surface-variant font-medium">9</td>
                    {CORE_SUBJECTS.slice(0, 6).map((sub) => {
                      const key = `${board.code}_9_${sub}`;
                      const rec = matrixStatus.get(key);
                      return (
                        <td key={sub} className="p-sm">
                          {rec ? (
                            <button
                              onClick={() => setInspectedRecord(rec)}
                              className={`px-sm py-1 rounded-lg text-xs font-semibold flex items-center gap-xs transition ${
                                rec.status === 'verified' || rec.status === 'official'
                                  ? 'bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/20'
                                  : rec.status === 'secondary'
                                  ? 'bg-blue-500/10 text-blue-600 hover:bg-blue-500/20'
                                  : 'bg-amber-500/10 text-amber-600 hover:bg-amber-500/20'
                              }`}
                            >
                              <span>{rec.chapters.length} ch</span>
                            </button>
                          ) : (
                            <button
                              onClick={() => handleRunResearch(board.code, 9, sub)}
                              className="px-sm py-1 rounded-lg text-xs font-semibold bg-surface border border-outline/10 text-on-surface-variant hover:text-primary transition"
                            >
                              + Research
                            </button>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* 3. On-Demand Research Queue */}
        <div className="bg-surface-container rounded-2xl p-lg border border-outline/10 space-y-md">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-sm">
            <div>
              <h2 className="text-title-md font-headline text-on-surface">
                On-Demand Research Queue ({queue.length})
              </h2>
              <p className="text-body-xs text-on-surface-variant">
                Automatic queue fed when a student picks an uncataloged board/subject combination.
              </p>
            </div>
            <button
              onClick={handleProcessQueue}
              disabled={processingQueue || queue.length === 0}
              className="px-md py-sm rounded-xl bg-primary hover:bg-primary-hover text-on-primary font-semibold text-body-sm transition disabled:opacity-50"
            >
              {processingQueue ? 'Processing Next...' : 'Process Next In Queue'}
            </button>
          </div>

          {queue.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-sm">
              {queue.map((q) => (
                <div
                  key={q.id}
                  className="p-md rounded-xl bg-surface border border-outline/10 space-y-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-on-surface text-body-sm">
                      {q.board} • Grade {q.class}
                    </span>
                    <span
                      className={`px-sm py-0.5 text-xs font-semibold rounded-full ${
                        q.status === 'completed'
                          ? 'bg-emerald-500/10 text-emerald-600'
                          : q.status === 'processing'
                          ? 'bg-blue-500/10 text-blue-600'
                          : q.status === 'failed'
                          ? 'bg-red-500/10 text-red-600'
                          : 'bg-amber-500/10 text-amber-600'
                      }`}
                    >
                      {q.status}
                    </span>
                  </div>
                  <p className="text-body-xs text-on-surface font-medium">{q.subject} ({q.group})</p>
                  <p className="text-xs text-on-surface-variant">
                    Requested: {new Date(q.requestedAt).toLocaleDateString()}
                  </p>
                  {q.error && <p className="text-xs text-red-600 truncate">{q.error}</p>}
                </div>
              ))}
            </div>
          ) : (
            <div className="p-lg text-center text-body-xs text-on-surface-variant bg-surface rounded-xl border border-outline/5">
              Queue is clear. No pending on-demand research requests.
            </div>
          )}
        </div>

        {/* 4. Question Bank Coverage & Level Regeneration */}
        <div className="bg-surface-container rounded-2xl p-lg border border-outline/10 space-y-md">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-sm">
            <div>
              <h2 className="text-title-md font-headline text-on-surface">
                Question Bank Coverage ({selectedBoard} · Class {selectedGrade} · {selectedSubject})
              </h2>
              <p className="text-body-xs text-on-surface-variant">
                50-level Volt Run question cache health and independent Decisions API pass rate.
              </p>
            </div>
            <div className="flex items-center gap-xs">
              <input
                type="number"
                min={1}
                max={50}
                value={regenLevel}
                onChange={(e) => setRegenLevel(Math.max(1, Math.min(50, Number(e.target.value) || 1)))}
                aria-label="Level number to regenerate"
                className="w-20 px-sm py-xs rounded-lg bg-surface border border-outline/20 text-body-sm text-on-surface tabular-nums"
              />
              <button
                type="button"
                onClick={() => void handleRegenerateLevel()}
                disabled={regeneratingLevel}
                className="px-md py-sm rounded-xl bg-primary text-on-primary font-semibold text-body-xs disabled:opacity-50"
              >
                {regeneratingLevel ? 'Regenerating...' : `Regenerate Level ${regenLevel}`}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-sm">
            <div className="p-md rounded-xl bg-surface border border-outline/10">
              <p className="text-xs text-on-surface-variant">Levels Ready</p>
              <p className="font-headline text-title-lg text-emerald-600 tabular-nums">
                {bankCoverage?.readyLevels ?? 0} / 50
              </p>
            </div>
            <div className="p-md rounded-xl bg-surface border border-outline/10">
              <p className="text-xs text-on-surface-variant">Pending / On-Demand</p>
              <p className="font-headline text-title-lg text-on-surface tabular-nums">
                {bankCoverage?.regeneratingLevels ?? 50}
              </p>
            </div>
            <div className="p-md rounded-xl bg-surface border border-outline/10">
              <p className="text-xs text-on-surface-variant">Failed Validation</p>
              <p className="font-headline text-title-lg text-red-600 tabular-nums">
                {bankCoverage?.failedLevels ?? 0}
              </p>
            </div>
            <div className="p-md rounded-xl bg-surface border border-outline/10">
              <p className="text-xs text-on-surface-variant">Validation Pass Rate</p>
              <p className="font-headline text-title-lg text-primary tabular-nums">
                {Math.round((bankCoverage?.validationPassRate ?? 0) * 100)}%
                {bankCoverage?.generatedCount ? (
                  <span className="ml-xs text-xs font-normal text-on-surface-variant">
                    ({bankCoverage.keptCount ?? 0}/{bankCoverage.generatedCount})
                  </span>
                ) : null}
              </p>
            </div>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
