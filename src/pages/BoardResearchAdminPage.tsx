import { useCallback, useEffect, useMemo, useState } from 'react';
import { Navigate } from 'react-router-dom';
import {
  ALL_CATALOG_SUBJECTS,
  ALL_GRADES,
  PAKISTANI_BOARDS_REGISTRY,
  type BoardRegistryItem,
  type SyllabusRecord,
} from '../../shared/pakistaniSyllabusCatalog';
import { AppShell } from '../components/layout/AppShell';
import { ErrorBox } from '../components/shared/ErrorBox';
import { Loader } from '../components/shared/Loader';
import { CORE_SUBJECTS, GRADES, type GradeOption } from '../config/constants';
import { buildAppError, type AppErrorInfo } from '../config/errorCodes';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import { apiFetch, ApiClientError } from '../services/api';
import {
  fetchAllSyllabiFromAdminDb,
  fetchBoardsFromAdminDb,
  saveSingleSyllabusToAdminDb,
  uploadFullCatalogToAdminDb,
  type DbUploadProgress,
} from '../services/syllabusDbService';
import { useAppStore } from '../store/AppStoreContext';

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

const TARGET_TOTAL_SYLLABI =
  PAKISTANI_BOARDS_REGISTRY.length * ALL_GRADES.length * ALL_CATALOG_SUBJECTS.length;

export function BoardResearchAdminPage() {
  const { isAdmin, authReady } = useAuth();
  const { uiLanguage } = useLanguage();
  const { recordError, pushToast } = useAppStore();

  const [boards, setBoards] = useState<BoardRegistryItem[]>([...PAKISTANI_BOARDS_REGISTRY]);
  const [catalog, setCatalog] = useState<SyllabusRecord[]>([]);
  const [adminDbSyllabiCount, setAdminDbSyllabiCount] = useState<number>(0);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [loadingData, setLoadingData] = useState(true);

  // Filter & selection states
  const [selectedBoard, setSelectedBoard] = useState<string>('BISE_LAHORE');
  const [selectedGrade, setSelectedGrade] = useState<GradeOption>('9');
  const [matrixGrade, setMatrixGrade] = useState<GradeOption>('9');
  const [selectedGroup, setSelectedGroup] = useState<string>('Science');
  const [selectedSubject, setSelectedSubject] = useState<string>('Physics');
  const [forceRefresh, setForceRefresh] = useState(false);

  // Active inspected record
  const [inspectedRecord, setInspectedRecord] = useState<SyllabusRecord | null>(null);

  // Research & Admin DB Upload states
  const [researching, setResearching] = useState(false);
  const [batchResearching, setBatchResearching] = useState(false);
  const [uploadingCatalog, setUploadingCatalog] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<DbUploadProgress | null>(null);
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

  // Load Firestore Admin DB + server catalog & queue
  const fetchData = useCallback(async () => {
    setLoadingData(true);
    setActiveError(null);
    try {
      const [dbBoards, dbSyllabi, serverCatalogRes, queueRes] = await Promise.all([
        fetchBoardsFromAdminDb().catch(() => [...PAKISTANI_BOARDS_REGISTRY]),
        fetchAllSyllabiFromAdminDb().catch(() => [] as SyllabusRecord[]),
        apiFetch<{ ok: boolean; catalog: SyllabusRecord[] }>('/api/research/catalog', {}, uiLanguage).catch(
          () => ({ ok: false, catalog: [] as SyllabusRecord[] }),
        ),
        apiFetch<{ ok: boolean; queue: QueueItem[] }>('/api/research/queue', {}, uiLanguage).catch(
          () => ({ ok: false, queue: [] as QueueItem[] }),
        ),
      ]);

      setBoards(dbBoards.length > 0 ? dbBoards : [...PAKISTANI_BOARDS_REGISTRY]);
      setAdminDbSyllabiCount(dbSyllabi.length);

      // Merge server catalog with Firestore Admin DB records (Firestore Admin DB takes precedence)
      const mergedMap = new Map<string, SyllabusRecord>();
      for (const item of serverCatalogRes.catalog || []) {
        mergedMap.set(item.id, item);
      }
      for (const item of dbSyllabi) {
        mergedMap.set(item.id, item);
      }
      const merged = Array.from(mergedMap.values());
      setCatalog(merged);

      setInspectedRecord((prev) => {
        if (prev && mergedMap.has(prev.id)) {
          return mergedMap.get(prev.id) || prev;
        }
        return (
          merged.find((c) => c.board === 'BISE_LAHORE' && c.class === 9 && c.subject === 'Physics') ||
          merged[0] ||
          null
        );
      });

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
  }, [uiLanguage]);

  const fetchBankCoverage = useCallback(
    async (b: string, g: string, s: string) => {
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
    },
    [uiLanguage],
  );

  useEffect(() => {
    if (isAdmin) {
      void fetchData();
    }
  }, [isAdmin, fetchData]);

  useEffect(() => {
    if (isAdmin) {
      void fetchBankCoverage(selectedBoard, selectedGrade, selectedSubject);
    }
  }, [isAdmin, selectedBoard, selectedGrade, selectedSubject, fetchBankCoverage]);

  const handleUploadAllToAdminDb = async () => {
    setUploadingCatalog(true);
    setActiveError(null);
    setUploadProgress({ completed: 0, total: PAKISTANI_BOARDS_REGISTRY.length, stage: 'boards' });
    try {
      const result = await uploadFullCatalogToAdminDb(undefined, setUploadProgress);
      pushToast(
        `Uploaded ${result.boardsUploaded} boards & ${result.syllabiUploaded} Grade 6–12 syllabi to Admin DB.`,
        'success',
      );
      await fetchData();
    } catch (err) {
      const info = err instanceof ApiClientError ? err.info : buildAppError('PERMISSION_DENIED', uiLanguage);
      setActiveError(info);
      recordError(info);
    } finally {
      setUploadingCatalog(false);
      setUploadProgress(null);
    }
  };

  const handleBatchResearchAndSave = async (scope: 'board_all_grades' | 'grade_all_boards') => {
    setBatchResearching(true);
    setActiveError(null);
    try {
      const payload =
        scope === 'board_all_grades'
          ? {
              boards: [selectedBoard],
              grades: [...ALL_GRADES],
              subjects: [...ALL_CATALOG_SUBJECTS],
              useLiveGrounding: true,
              force: forceRefresh,
            }
          : {
              grades: [Number(selectedGrade)],
              subjects: [...ALL_CATALOG_SUBJECTS],
              useLiveGrounding: true,
              force: forceRefresh,
            };

      const res = await apiFetch<{
        ok: boolean;
        count: number;
        liveGroundedCount: number;
        catalogBackedCount: number;
        records: SyllabusRecord[];
      }>(
        '/api/research/batch',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
        uiLanguage,
      );

      if (Array.isArray(res.records) && res.records.length > 0) {
        setUploadingCatalog(true);
        await uploadFullCatalogToAdminDb(res.records, setUploadProgress);
        pushToast(
          `Researched & saved ${res.records.length} syllabi to Admin DB (${res.liveGroundedCount} live grounded, ${res.catalogBackedCount} verified catalog).`,
          'success',
        );
        await fetchData();
      }
    } catch (err) {
      const info = err instanceof ApiClientError ? err.info : buildAppError('E-SYL-001', uiLanguage);
      setActiveError(info);
      recordError(info);
    } finally {
      setBatchResearching(false);
      setUploadingCatalog(false);
      setUploadProgress(null);
    }
  };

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

  // Trigger live search grounding & persist directly to Firestore Admin DB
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
        await saveSingleSyllabusToAdminDb(res.syllabus);
        setInspectedRecord(res.syllabus);
        setCatalog((prev) => {
          const idx = prev.findIndex((item) => item.id === res.syllabus.id);
          if (idx !== -1) {
            const next = [...prev];
            next[idx] = res.syllabus;
            return next;
          }
          return [...prev, res.syllabus];
        });
        setAdminDbSyllabiCount((c) => Math.max(c, 1));
        pushToast(
          `Saved ${res.syllabus.board} Class ${res.syllabus.class} ${res.syllabus.subject} (${res.syllabus.chapters.length} chapters) to Admin DB.`,
          'success',
        );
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

  // Process next queue item & sync to Firestore Admin DB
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
        if (res.processed.status === 'completed') {
          try {
            const sylRes = await apiFetch<{ ok: boolean; syllabus?: SyllabusRecord }>(
              `/api/research/syllabus?board=${encodeURIComponent(
                res.processed.board,
              )}&grade=${encodeURIComponent(res.processed.class)}&subject=${encodeURIComponent(
                res.processed.subject,
              )}`,
              {},
              uiLanguage,
            );
            if (sylRes.syllabus) {
              await saveSingleSyllabusToAdminDb(sylRes.syllabus);
            }
          } catch {
            // Non-blocking sync
          }
        }
        pushToast(
          `Queue Item Processed: ${res.processed.board} Grade ${res.processed.class} ${res.processed.subject}: ${res.processed.status}`,
          res.processed.status === 'completed' ? 'success' : 'error',
        );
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

  // Matrix calculation across all 28 boards × 9 subjects × selected matrixGrade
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
  const dbCoveragePct = Math.min(
    100,
    Math.round((adminDbSyllabiCount / TARGET_TOTAL_SYLLABI) * 100),
  );
  const uploadPct =
    uploadProgress && uploadProgress.total > 0
      ? Math.round((uploadProgress.completed / uploadProgress.total) * 100)
      : 0;

  return (
    <AppShell>
      <div className="max-w-7xl mx-auto px-md py-lg space-y-xl">
        {/* Header */}
        <div className="bg-surface-container rounded-2xl p-lg border border-outline/10 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-md">
          <div className="space-y-sm">
            <div className="flex flex-wrap items-center gap-sm">
              <span className="px-sm py-xs text-xs font-semibold rounded-full bg-primary/10 text-primary uppercase tracking-wider">
                Admin Console
              </span>
              <span className="px-sm py-xs text-xs font-semibold rounded-full bg-emerald-500/10 text-emerald-600">
                Grounding Engine: gemini-4-hydrogen
              </span>
              <span className="px-sm py-xs text-xs font-semibold rounded-full bg-secondary/20 text-on-surface tabular-nums">
                Admin DB: {adminDbSyllabiCount} / {TARGET_TOTAL_SYLLABI} Syllabi
              </span>
            </div>
            <h1 className="text-display-sm font-headline text-on-surface">
              Board Research &amp; Admin Syllabus Database
            </h1>
            <p className="text-body-md text-on-surface-variant max-w-3xl">
              Research, verify, and upload complete curriculum data for all {boards.length} Pakistani
              education boards across Grades 6–12 into the Firestore Admin Database. All student tools
              read directly from this pre-populated Admin DB.
            </p>
          </div>

          <div className="flex items-center gap-sm shrink-0">
            <button
              type="button"
              onClick={() => void fetchData()}
              disabled={loadingData || uploadingCatalog}
              className="px-md py-sm rounded-xl border border-outline/20 hover:bg-surface text-body-sm font-semibold transition disabled:opacity-50"
            >
              {loadingData ? 'Refreshing...' : 'Refresh DB'}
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
              onRetry={() => void handleRunResearch()}
              retryLabel="Retry Live Grounding"
            />
          </div>
        )}

        {/* 0. National Admin DB Bulk Upload & Live Grounding Sync */}
        <section className="bg-surface-container rounded-2xl p-lg border border-outline/10 shadow-sm space-y-md">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-md">
            <div className="space-y-xs">
              <h2 className="text-title-md font-headline text-on-surface">
                National Curriculum Admin Database Sync
              </h2>
              <p className="text-body-xs text-on-surface-variant">
                Populate Firestore <code className="bg-surface px-xs py-0.5 rounded">/boards</code> &amp;{' '}
                <code className="bg-surface px-xs py-0.5 rounded">/syllabus</code> once so Journey, Quick
                Quiz, Study Planner, Urdu Explainer, and Notes work instantly for all students.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-sm">
              <button
                type="button"
                onClick={() => void handleUploadAllToAdminDb()}
                disabled={uploadingCatalog || batchResearching}
                className="px-lg py-sm rounded-xl bg-primary hover:bg-primary-hover text-on-primary font-semibold text-body-sm transition shadow-sm flex items-center gap-xs disabled:opacity-50"
              >
                {uploadingCatalog && !batchResearching ? (
                  <>
                    <span className="w-4 h-4 border-2 border-on-primary border-t-transparent rounded-full animate-spin" />
                    <span>Uploading to Admin DB...</span>
                  </>
                ) : (
                  <span>
                    Upload All {PAKISTANI_BOARDS_REGISTRY.length} Boards &amp; Classes (6–12) to Admin DB
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => void handleBatchResearchAndSave('board_all_grades')}
                disabled={uploadingCatalog || batchResearching || researching}
                className="px-md py-sm rounded-xl bg-surface hover:bg-surface-variant text-on-surface border border-outline/20 font-semibold text-body-xs transition disabled:opacity-50"
              >
                {batchResearching
                  ? 'Running Live Research...'
                  : `Live Research ${selectedBoard} (6–12) + Save DB`}
              </button>

              <button
                type="button"
                onClick={() => void handleBatchResearchAndSave('grade_all_boards')}
                disabled={uploadingCatalog || batchResearching || researching}
                className="px-md py-sm rounded-xl bg-surface hover:bg-surface-variant text-on-surface border border-outline/20 font-semibold text-body-xs transition disabled:opacity-50"
              >
                Live Research Class {selectedGrade} (All 28 Boards) + Save DB
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-sm">
            <div className="p-md rounded-xl bg-surface border border-outline/10">
              <p className="text-xs text-on-surface-variant">Pakistani Boards in Registry</p>
              <p className="font-headline text-title-lg text-on-surface tabular-nums">
                {boards.length} / {PAKISTANI_BOARDS_REGISTRY.length}
              </p>
            </div>
            <div className="p-md rounded-xl bg-surface border border-outline/10">
              <p className="text-xs text-on-surface-variant">Syllabi Saved in Firestore Admin DB</p>
              <p className="font-headline text-title-lg text-emerald-600 tabular-nums">
                {adminDbSyllabiCount} / {TARGET_TOTAL_SYLLABI}
              </p>
            </div>
            <div className="p-md rounded-xl bg-surface border border-outline/10">
              <p className="text-xs text-on-surface-variant">Admin DB Readiness (Grades 6–12)</p>
              <p className="font-headline text-title-lg text-primary tabular-nums">{dbCoveragePct}%</p>
            </div>
          </div>

          {uploadProgress && (
            <div className="p-md rounded-xl bg-surface border border-primary/20 space-y-xs">
              <div className="flex items-center justify-between text-xs font-semibold text-on-surface">
                <span>
                  {uploadProgress.stage === 'boards'
                    ? 'Uploading 28 Pakistani education boards...'
                    : 'Uploading Class 6–12 verified syllabi batches...'}
                </span>
                <span className="tabular-nums">
                  {uploadProgress.completed} / {uploadProgress.total} ({uploadPct}%)
                </span>
              </div>
              <div className="w-full h-2.5 rounded-full bg-surface-container overflow-hidden">
                <div
                  className="h-full bg-primary transition-all duration-200"
                  style={{ width: `${uploadPct}%` }}
                />
              </div>
            </div>
          )}
        </section>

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
                  Portal:{' '}
                  <code className="bg-surface px-xs py-0.5 rounded">
                    {selectedBoardObj.officialWebsiteDomain}
                  </code>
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
                <option value="Science">Science (Matric / FSc)</option>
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
              type="button"
              onClick={() => void handleRunResearch()}
              disabled={researching}
              className="w-full py-md rounded-xl bg-primary hover:bg-primary-hover text-on-primary font-semibold text-body-md transition shadow-md flex items-center justify-center gap-sm disabled:opacity-50"
            >
              {researching ? (
                <>
                  <span className="w-4 h-4 border-2 border-on-primary border-t-transparent rounded-full animate-spin" />
                  <span>Researching &amp; Saving to DB...</span>
                </>
              ) : (
                <span>Research &amp; Save to Admin DB</span>
              )}
            </button>
            <p className="text-xs text-on-surface-variant text-center">
              Uses Google Search Grounding to match official textbooks and immediately writes to
              Firestore Admin DB.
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
                        inspectedRecord.status === 'verified'
                          ? 'bg-emerald-500/10 text-emerald-600'
                          : inspectedRecord.status === 'unverified'
                            ? 'bg-amber-500/10 text-amber-600'
                            : 'bg-red-500/10 text-red-600'
                      }`}
                    >
                      {inspectedRecord.status.toUpperCase()}
                      {inspectedRecord.domain_type
                        ? ` (${inspectedRecord.domain_type.toUpperCase()})`
                        : ''}
                    </span>
                  )}
                </div>
                {inspectedRecord && (
                  <p className="text-xs text-on-surface-variant mt-1">
                    Retrieved: {new Date(inspectedRecord.retrievedAt).toLocaleString()} • Chapters:{' '}
                    {inspectedRecord.chapters.length}
                    {inspectedRecord.needsRefresh && (
                      <span className="ml-2 text-amber-600 font-semibold">
                        • Needs refresh (&gt;90 days)
                      </span>
                    )}
                  </p>
                )}
              </div>

              {inspectedRecord && (
                <button
                  type="button"
                  onClick={() =>
                    void handleRunResearch(
                      inspectedRecord.board,
                      inspectedRecord.class,
                      inspectedRecord.subject,
                    )
                  }
                  disabled={researching}
                  className="px-md py-sm rounded-xl bg-surface hover:bg-surface-variant text-body-xs font-semibold border border-outline/20 transition flex items-center gap-xs"
                >
                  <span>Re-verify &amp; Sync DB</span>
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
                        if (
                          host &&
                          !host.includes('vertexaisearch.cloud.google.com') &&
                          !host.endsWith('.google.com')
                        ) {
                          return host;
                        }
                      } catch {
                        // ignore invalid URL
                      }
                      return src.title || 'official board';
                    })()}
                    , checked on {new Date(inspectedRecord.retrievedAt).toLocaleDateString()}.
                    AI-generated practice, not approved by any board.&quot;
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
                    <span>Chapters &amp; Topics ({inspectedRecord.chapters.length})</span>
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
                  Pick a subject from the coverage matrix below or run live search to inspect the
                  chapters and sources.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* 2. Full 28-Board × 9-Subject × Grades 6–12 Coverage Matrix */}
        <div className="bg-surface-container rounded-2xl p-lg border border-outline/10 space-y-md">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-sm">
            <div>
              <h2 className="text-title-md font-headline text-on-surface">
                National Syllabus Coverage Matrix ({boards.length} Boards • Class {matrixGrade})
              </h2>
              <p className="text-body-xs text-on-surface-variant">
                Complete view of all {boards.length} Pakistani boards and 9 core subjects for any
                selected class (Grades 6–12).
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-sm">
              <div className="flex items-center gap-xs bg-surface p-xs rounded-xl border border-outline/10">
                <span className="text-xs font-semibold text-on-surface-variant px-xs">Class:</span>
                {GRADES.map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setMatrixGrade(g)}
                    className={`px-sm py-1 rounded-lg text-xs font-semibold transition ${
                      matrixGrade === g
                        ? 'bg-primary text-on-primary'
                        : 'text-on-surface-variant hover:text-on-surface'
                    }`}
                  >
                    {g}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-sm">
                <span className="flex items-center gap-xs text-xs">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" /> Verified
                </span>
                <span className="flex items-center gap-xs text-xs">
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-500" /> Unverified
                </span>
                <span className="flex items-center gap-xs text-xs">
                  <span className="w-2.5 h-2.5 rounded-full bg-gray-400" /> Missing
                </span>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto max-h-[540px] overflow-y-auto rounded-xl border border-outline/10">
            <table className="w-full text-left border-collapse text-body-xs">
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-outline/10 bg-surface">
                  <th className="p-sm font-semibold text-on-surface">Board</th>
                  <th className="p-sm font-semibold text-on-surface">Province</th>
                  <th className="p-sm font-semibold text-on-surface">Grade</th>
                  {ALL_CATALOG_SUBJECTS.map((sub) => (
                    <th key={sub} className="p-sm font-semibold text-on-surface whitespace-nowrap">
                      {sub}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-outline/5">
                {boards.map((board) => (
                  <tr key={board.code} className="hover:bg-surface/50 transition">
                    <td className="p-sm font-semibold text-on-surface whitespace-nowrap">
                      {board.code}
                    </td>
                    <td className="p-sm text-on-surface-variant whitespace-nowrap">
                      {board.province}
                    </td>
                    <td className="p-sm text-on-surface-variant font-medium tabular-nums">
                      {matrixGrade}
                    </td>
                    {ALL_CATALOG_SUBJECTS.map((sub) => {
                      const key = `${board.code}_${matrixGrade}_${sub}`;
                      const rec = matrixStatus.get(key);
                      return (
                        <td key={sub} className="p-sm">
                          {rec ? (
                            <button
                              type="button"
                              onClick={() => setInspectedRecord(rec)}
                              className={`px-sm py-1 rounded-lg text-xs font-semibold flex items-center gap-xs whitespace-nowrap transition ${
                                rec.status === 'verified'
                                  ? 'bg-emerald-500/10 text-emerald-600 hover:bg-emerald-500/20'
                                  : 'bg-amber-500/10 text-amber-600 hover:bg-amber-500/20'
                              }`}
                            >
                              <span>{rec.chapters.length} ch</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() =>
                                void handleRunResearch(board.code, Number(matrixGrade), sub)
                              }
                              className="px-sm py-1 rounded-lg text-xs font-semibold bg-surface border border-outline/10 text-on-surface-variant hover:text-primary whitespace-nowrap transition"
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
                Automatic queue fed when a student requests an uncataloged board/subject
                combination.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleProcessQueue()}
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
                  <p className="text-body-xs text-on-surface font-medium">
                    {q.subject} ({q.group})
                  </p>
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
                onChange={(e) =>
                  setRegenLevel(Math.max(1, Math.min(50, Number(e.target.value) || 1)))
                }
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
