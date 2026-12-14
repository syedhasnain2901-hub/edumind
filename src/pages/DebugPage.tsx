import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
} from 'firebase/firestore';
import { useCallback, useEffect, useState } from 'react';
import { AppShell } from '../components/layout/AppShell';
import { ErrorBox } from '../components/shared/ErrorBox';
import {
  ADMIN_EMAIL,
  MAX_FILE_MB,
  MAX_MATERIALS,
  MAX_PAGES,
  MIN_RETRIEVAL_SIMILARITY,
  MODEL_NAME,
} from '../config/constants';
import { buildAppError, ERROR_CENTER, type AppErrorInfo } from '../config/errors';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import { db, firebaseConfig } from '../lib/firebase';
import { ApiClientError, apiFetch } from '../services/api';
import { useAppStore } from '../store/AppStoreContext';

interface ServerDebugStatus {
  ok: boolean;
  model: string;
  embeddingModel: string;
  hasApiKey: boolean;
  rateLimitMaxPerMinute: number;
  timeoutMs: number;
  maxRequestBytes: number;
  firebaseProjectId: string;
  firestoreDatabaseId: string;
  adminVerified: boolean;
  timestamp: string;
}

interface DiagnosticModuleResult {
  key: string;
  label: string;
  passed: boolean;
  durationMs: number;
  detail: string;
  errorCode?: string;
}

interface PromptTelemetryCall {
  timestamp: string;
  durationMs: number;
  inputTokens: number;
  outputTokens: number;
  errorCode: string | null;
}

interface PromptModuleTelemetry {
  id: string;
  version: string;
  temperature: number;
  tier: string;
  recentCalls: PromptTelemetryCall[];
}

interface DebugPromptsResponse {
  ok: boolean;
  timestamp: string;
  modules: PromptModuleTelemetry[];
}

interface DebugRunResponse {
  ok: boolean;
  timestamp: string;
  modelsInUse: {
    primary: string;
    fallback: string;
    embedding: string;
    shortAnswerGrading: string;
    speechTranscription: string;
  };
  tests: DiagnosticModuleResult[];
  promptModules?: PromptModuleTelemetry[];
}

export function DebugPage() {
  const { user, isAdmin } = useAuth();
  const { recentErrors } = useAppStore();
  const { uiLanguage } = useLanguage();

  const [serverStatus, setServerStatus] = useState<ServerDebugStatus | null>(null);
  const [serverError, setServerError] = useState<AppErrorInfo | null>(null);
  const [loading, setLoading] = useState(false);

  const [diagRunning, setDiagRunning] = useState(false);
  const [diagResults, setDiagResults] = useState<DiagnosticModuleResult[] | null>(null);
  const [modelsInUse, setModelsInUse] = useState<DebugRunResponse['modelsInUse'] | null>(null);
  const [diagError, setDiagError] = useState<AppErrorInfo | null>(null);
  const [lastRunAt, setLastRunAt] = useState<string>('');
  const [promptModules, setPromptModules] = useState<PromptModuleTelemetry[]>([]);
  const [promptsLoading, setPromptsLoading] = useState(false);

  const [triggerBoundary, setTriggerBoundary] = useState(false);

  if (triggerBoundary) {
    throw new Error('Admin triggered sample ErrorBoundary test.');
  }

  const loadPromptRegistry = useCallback(async () => {
    setPromptsLoading(true);
    try {
      const res = await apiFetch<DebugPromptsResponse>('/api/debug/prompts', {}, uiLanguage);
      setPromptModules(res.modules || []);
    } catch {
      // Errors surface via diagnostics if needed
    } finally {
      setPromptsLoading(false);
    }
  }, [uiLanguage]);

  useEffect(() => {
    if (isAdmin) {
      void loadPromptRegistry();
    }
  }, [isAdmin, loadPromptRegistry]);

  const checkServerStatus = async () => {
    setLoading(true);
    setServerError(null);
    try {
      const res = await apiFetch<ServerDebugStatus>('/api/debug/status', {}, uiLanguage);
      setServerStatus(res);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setServerError(err.info);
      } else {
        setServerError(buildAppError('E-SERVER-001', uiLanguage));
      }
    } finally {
      setLoading(false);
    }
  };

  const runAuthDiagnostic = async (): Promise<DiagnosticModuleResult> => {
    const start = Date.now();
    try {
      if (!user) throw new Error('No signed-in Firebase user.');
      if (!user.emailVerified) throw new Error('Signed-in email is not verified.');
      if (!isAdmin) throw new Error('Signed-in account is not authorized as admin.');
      const token = await user.getIdToken(true);
      if (!token) throw new Error('Empty Firebase ID token.');
      return {
        key: 'auth',
        label: 'Firebase Auth & Admin Claim',
        passed: true,
        durationMs: Date.now() - start,
        detail: `Verified session for ${user.email} (UID ${user.uid.slice(0, 8)}...).`,
      };
    } catch (err) {
      return {
        key: 'auth',
        label: 'Firebase Auth & Admin Claim',
        passed: false,
        durationMs: Date.now() - start,
        detail: err instanceof Error ? err.message : 'Auth verification failed.',
        errorCode: 'E-AUTH-002',
      };
    }
  };

  const runFirestoreRulesDiagnostic = async (): Promise<DiagnosticModuleResult> => {
    const start = Date.now();
    try {
      if (!user) throw new Error('Sign in before testing Firestore rules.');
      // 1. Valid sanitized error-log write (no message field allowed)
      const ref = await addDoc(collection(db, 'errors'), {
        uid: user.uid,
        errorId: `DIAG-${Date.now().toString(36).toUpperCase()}`,
        code: 'DEMO_ERROR',
        route: '/debug',
        createdAt: serverTimestamp(),
      });
      const snap = await getDoc(doc(db, 'errors', ref.id));
      const exists = snap.exists();
      await deleteDoc(doc(db, 'errors', ref.id));
      if (!exists) {
        throw new Error('Diagnostic document was written but could not be read back.');
      }

      // 2. Confirm Firestore rule rejects raw `message` field on errors logs
      let rejectedMessageField = false;
      try {
        const forbiddenRef = await addDoc(collection(db, 'errors'), {
          uid: user.uid,
          errorId: `DIAG-BAD-${Date.now().toString(36).toUpperCase()}`,
          code: 'DEMO_ERROR',
          route: '/debug',
          message: 'Should be blocked by firestore.rules',
          createdAt: serverTimestamp(),
        });
        await deleteDoc(doc(db, 'errors', forbiddenRef.id));
      } catch {
        rejectedMessageField = true;
      }

      if (!rejectedMessageField) {
        throw new Error('Firestore rules allowed forbidden `message` field on errors collection.');
      }

      return {
        key: 'firestoreRules',
        label: 'Firestore Rules (sanitized write/read/delete + message block)',
        passed: true,
        durationMs: Date.now() - start,
        detail: 'Own sanitized log write/read/delete succeeded; raw `message` field rejected by rules.',
      };
    } catch (err) {
      return {
        key: 'firestoreRules',
        label: 'Firestore Rules (sanitized write/read/delete + message block)',
        passed: false,
        durationMs: Date.now() - start,
        detail: err instanceof Error ? err.message : 'Firestore rule verification failed.',
        errorCode: 'E-DB-001',
      };
    }
  };

  const runAllDiagnostics = async () => {
    setDiagRunning(true);
    setDiagError(null);
    try {
      const [authRes, rulesRes] = await Promise.all([
        runAuthDiagnostic(),
        runFirestoreRulesDiagnostic(),
      ]);

      const serverRes = await apiFetch<DebugRunResponse>(
        '/api/debug/run',
        { method: 'POST', body: JSON.stringify({}) },
        uiLanguage,
      );

      setModelsInUse(serverRes.modelsInUse);
      setLastRunAt(serverRes.timestamp);
      setDiagResults([authRes, rulesRes, ...serverRes.tests]);
      if (serverRes.promptModules) {
        setPromptModules(serverRes.promptModules);
      } else {
        void loadPromptRegistry();
      }
    } catch (err) {
      if (err instanceof ApiClientError) {
        setDiagError(err.info);
      } else {
        setDiagError(buildAppError('E-SERVER-001', uiLanguage));
      }
    } finally {
      setDiagRunning(false);
    }
  };

  const passedCount = diagResults ? diagResults.filter((r) => r.passed).length : 0;

  const [testRows, setTestRows] = useState<Array<{ module: string; version: string; tests: string; result: 'PASS' | 'FAIL'; number: string; avgLatencySec: number; avgTokens: number }>>([]);
  const [testRunning, setTestRunning] = useState(false);
  const [testRunAt, setTestRunAt] = useState<string>('');

  const runPromptTests = async () => {
    setTestRunning(true);
    try {
      const res = await apiFetch<{ ok: boolean; timestamp: string; rows: any[] }>('/api/debug/prompts/test', {}, uiLanguage);
      setTestRows(res.rows || []);
      setTestRunAt(res.timestamp);
    } catch {
      // surface via error state if needed
    } finally {
      setTestRunning(false);
    }
  };

  return (
    <AppShell>
      <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-md">
        <div className="flex flex-col gap-xs">
          <h1 className="font-headline text-headline-lg-mobile sm:text-headline-lg text-on-surface">
            SYSTEM DIAGNOSTICS &amp; PROMPT TEST RUNNER
          </h1>
          <p className="text-body-md text-on-surface-variant">
            Admin-only configuration, live module diagnostics, AI model verification, and Phase 3 Prompt Test Runner.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-sm self-start sm:self-auto">
          <button
            type="button"
            onClick={checkServerStatus}
            disabled={loading || diagRunning}
            className="min-h-[44px] rounded-full border border-surface-variant bg-surface-container text-on-surface px-lg py-sm font-label text-label-lg"
          >
            {loading ? 'Checking...' : 'Check server status'}
          </button>
          <button
            type="button"
            onClick={runAllDiagnostics}
            disabled={diagRunning}
            className="min-h-[44px] rounded-full bg-primary text-on-primary px-xl py-sm font-label text-label-lg"
          >
            {diagRunning ? 'Running 13 module checks...' : 'Run All Module Diagnostics'}
          </button>
        </div>
      </section>

      {serverError && <ErrorBox error={serverError} onRetry={checkServerStatus} />}
      {diagError && <ErrorBox error={diagError} onRetry={runAllDiagnostics} />}

      <section className="bg-surface-container border border-surface-variant rounded-xl p-xl shadow-sm flex flex-col gap-md">
        <div className="flex flex-wrap items-center justify-between gap-sm">
          <div>
            <h2 className="font-headline text-title-lg text-on-surface">
              Phase 3 Prompt Test Runner (/debug/prompts)
            </h2>
            <p className="text-body-sm text-on-surface-variant">
              Synthetic benchmark fixtures under tests/fixtures. Tests JSON validity, grounding, refusal, injection, hint safety, Urdu, quiz solver, grader, question bank, and cleaning.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void runPromptTests()}
            disabled={testRunning}
            className="min-h-[44px] rounded-full bg-secondary text-on-secondary px-xl py-xs font-label text-label-lg"
          >
            {testRunning ? 'Running Prompt Tests...' : 'Run Prompt Test Suite'}
          </button>
        </div>

        {testRunAt && (
          <p className="text-body-xs text-on-surface-variant">
            Test suite run completed at {new Date(testRunAt).toLocaleString()}
          </p>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-body-sm">
            <thead>
              <tr className="border-b border-surface-variant text-on-surface-variant font-label text-label-sm">
                <th className="py-sm pr-md">Module</th>
                <th className="py-sm pr-md">Version</th>
                <th className="py-sm pr-md">Tests</th>
                <th className="py-sm pr-md">Result</th>
                <th className="py-sm pr-md">Number</th>
                <th className="py-sm pr-md">Latency</th>
                <th className="py-sm">Tokens</th>
              </tr>
            </thead>
            <tbody>
              {testRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-md text-on-surface-variant">
                    {testRunning ? 'Running test suite against synthetic fixtures...' : 'Click "Run Prompt Test Suite" to evaluate all 11 benchmark tests.'}
                  </td>
                </tr>
              ) : (
                testRows.map((row, idx) => (
                  <tr key={`${row.module}-${idx}`} className="border-b border-surface-variant/50 align-top">
                    <td className="py-sm pr-md font-label text-on-surface whitespace-nowrap">{row.module}</td>
                    <td className="py-sm pr-md tabular-nums whitespace-nowrap text-on-surface">v{row.version}</td>
                    <td className="py-sm pr-md text-on-surface">{row.tests}</td>
                    <td className="py-sm pr-md whitespace-nowrap">
                      <span className={`inline-block rounded-full px-sm py-0.5 font-label text-label-sm ${row.result === 'PASS' ? 'bg-emerald-500/15 text-emerald-700' : 'bg-error/15 text-error'}`}>
                        {row.result}
                      </span>
                    </td>
                    <td className="py-sm pr-md tabular-nums text-on-surface font-label">{row.number}</td>
                    <td className="py-sm pr-md tabular-nums text-on-surface-variant whitespace-nowrap">{row.avgLatencySec}s</td>
                    <td className="py-sm tabular-nums text-on-surface-variant whitespace-nowrap">{row.avgTokens} tok</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="bg-surface-container border border-surface-variant rounded-xl p-xl shadow-sm flex flex-col gap-md">
        <div className="flex flex-wrap items-center justify-between gap-sm">
          <div>
            <h2 className="font-headline text-title-lg text-on-surface">
              Prompt Module Registry ({promptModules.length})
            </h2>
            <p className="text-body-sm text-on-surface-variant">
              Versioned prompt modules, model tiers, and the last 20 call durations (metadata only, no content stored).
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadPromptRegistry()}
            disabled={promptsLoading}
            className="min-h-[44px] rounded-full border border-surface-variant bg-surface-container-low text-on-surface px-lg py-xs font-label text-label-sm"
          >
            {promptsLoading ? 'Refreshing...' : 'Refresh Registry'}
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-body-sm">
            <thead>
              <tr className="border-b border-surface-variant text-on-surface-variant font-label text-label-sm">
                <th className="py-sm pr-md">Module ID</th>
                <th className="py-sm pr-md">Version</th>
                <th className="py-sm pr-md">Temperature</th>
                <th className="py-sm pr-md">Tier</th>
                <th className="py-sm">Last 20 Call Durations</th>
              </tr>
            </thead>
            <tbody>
              {promptModules.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-md text-on-surface-variant">
                    {promptsLoading ? 'Loading registered prompt modules...' : 'No prompt modules loaded yet.'}
                  </td>
                </tr>
              ) : (
                promptModules.map((mod) => (
                  <tr key={mod.id} className="border-b border-surface-variant/50 align-top">
                    <td className="py-sm pr-md font-label text-on-surface whitespace-nowrap">
                      {mod.id}
                    </td>
                    <td className="py-sm pr-md tabular-nums whitespace-nowrap text-on-surface">
                      v{mod.version}
                    </td>
                    <td className="py-sm pr-md tabular-nums whitespace-nowrap text-on-surface-variant">
                      {mod.temperature}
                    </td>
                    <td className="py-sm pr-md whitespace-nowrap text-on-surface-variant">
                      {mod.tier}
                    </td>
                    <td className="py-sm text-on-surface-variant">
                      {mod.recentCalls.length === 0 ? (
                        <span>No calls recorded in this server session</span>
                      ) : (
                        <div className="flex flex-wrap gap-xs">
                          {mod.recentCalls.map((call, idx) => (
                            <span
                              key={`${mod.id}-${call.timestamp}-${idx}`}
                              className={`inline-block rounded-full px-sm py-0.5 font-label text-label-sm tabular-nums ${
                                call.errorCode
                                  ? 'bg-error/15 text-error'
                                  : 'bg-surface-container-low text-on-surface'
                              }`}
                            >
                              {call.durationMs}ms{call.errorCode ? ` (${call.errorCode})` : ''}
                            </span>
                          ))}
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="flex flex-col gap-md">
        <div className="flex items-center justify-between gap-md flex-wrap">
          <h2 className="font-headline text-title-lg text-on-surface">
            Error Center Catalog ({Object.keys(ERROR_CENTER).length} codes)
          </h2>
          <button
            type="button"
            onClick={() => setTriggerBoundary(true)}
            className="min-h-[44px] rounded-full border border-error/40 text-error px-lg py-xs font-label text-label-sm hover:bg-error/5"
          >
            Test ErrorBoundary
          </button>
        </div>

        <ErrorBox error={buildAppError('DEMO_ERROR', uiLanguage)} />

        {recentErrors.length > 0 && (
          <div className="bg-surface-container border border-surface-variant rounded-xl p-xl shadow-sm flex flex-col gap-sm">
            <h3 className="font-label text-label-sm text-on-surface-variant tracking-wider">
              RECENT SESSION ERRORS ({recentErrors.length})
            </h3>
            <ul className="flex flex-col gap-xs text-body-sm">
              {recentErrors.map((err) => (
                <li key={err.errorId} className="flex items-center justify-between gap-md">
                  <span className="font-label text-on-surface">
                    [{err.code}] {err.message}
                  </span>
                  <span className="text-label-sm text-on-surface-variant tabular-nums">
                    {err.errorId}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </AppShell>
  );
}
