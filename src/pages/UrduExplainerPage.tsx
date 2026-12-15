import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { collection, addDoc, serverTimestamp } from 'firebase/firestore';
import { AppShell } from '../components/layout/AppShell';
import { Loader } from '../components/shared/Loader';
import { ErrorBox } from '../components/shared/ErrorBox';
import { Modal } from '../components/shared/Modal';
import { type SyllabusRecord } from '../../shared/pakistaniSyllabusCatalog';
import { CORE_SUBJECTS } from '../config/constants';
import { buildAppError, type AppErrorInfo } from '../config/errors';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import { db } from '../lib/firebase';
import { ApiClientError, apiFetch } from '../services/api';
import { fetchUserMaterials, type MaterialRecord } from '../services/materialService';
import { fetchMaterialChunksForNotes } from '../services/notesService';
import { fetchSyllabusFromAdminDb } from '../services/syllabusDbService';
import { useAppStore } from '../store/AppStoreContext';

type UrduViewState = 'empty' | 'loading' | 'ready';

interface UrduExplainResult {
  heading: string;
  explanation: string[];
  example: string;
  key_terms: Array<{ en: string; ur: string }>;
}

export function UrduExplainerPage() {
  const { user, profile } = useAuth();
  const { uiLanguage } = useLanguage();
  const navigate = useNavigate();
  const { pushToast, recordError, setVoltyOpen } = useAppStore();

  const [viewState, setViewState] = useState<UrduViewState>('empty');
  const [topic, setTopic] = useState('');
  const [level, setLevel] = useState<'simple' | 'very_simple'>('simple');
  const [includeExample, setIncludeExample] = useState(true);

  const [result, setResult] = useState<UrduExplainResult | null>(null);
  const [errorInfo, setErrorInfo] = useState<AppErrorInfo | null>(null);

  // Modal for picking from uploaded materials or Admin DB syllabus chapters
  const [pickerModalOpen, setPickerModalOpen] = useState(false);
  const [materials, setMaterials] = useState<MaterialRecord[]>([]);
  const [adminSyllabi, setAdminSyllabi] = useState<SyllabusRecord[]>([]);
  const [loadingMaterials, setLoadingMaterials] = useState(false);

  const handleExplain = async (e?: FormEvent) => {
    if (e) e.preventDefault();
    const cleanText = topic.trim();

    if (cleanText.length < 5) {
      const err = buildAppError('E-URDU-001', uiLanguage);
      setErrorInfo(err);
      recordError(err);
      return;
    }
    if (cleanText.length > 6000) {
      const err = buildAppError('E-URDU-002', uiLanguage);
      setErrorInfo(err);
      recordError(err);
      return;
    }

    setErrorInfo(null);
    setViewState('loading');

    try {
      const data = await apiFetch<{ ok: boolean; data?: UrduExplainResult }>(
        '/api/ai/urdu',
        {
          method: 'POST',
          body: JSON.stringify({
            topic: cleanText,
            level,
            includeExample,
          }),
        },
        uiLanguage,
      );

      if (!data.data) {
        throw new ApiClientError(buildAppError('E-URDU-003', uiLanguage));
      }

      setResult(data.data);
      setViewState('ready');
    } catch (err: unknown) {
      setViewState(result ? 'ready' : 'empty');
      const appErr =
        err instanceof ApiClientError
          ? err.info
          : err && typeof err === 'object' && 'code' in err
            ? (err as AppErrorInfo)
            : buildAppError('E-URDU-003', uiLanguage);
      setErrorInfo(appErr);
      recordError(appErr);
    }
  };

  const openPickerModal = async () => {
    setPickerModalOpen(true);
    setLoadingMaterials(true);
    try {
      const boardCode = profile?.board || 'FBISE';
      const grade = profile?.grade || '9';
      const subjectsToLoad = Array.from(
        new Set([...(profile?.subjects || []), ...CORE_SUBJECTS.slice(0, 4)]),
      ).slice(0, 4);

      const [matList, sylList] = await Promise.all([
        user?.uid ? fetchUserMaterials(user.uid).catch(() => []) : Promise.resolve([]),
        adminSyllabi.length > 0
          ? Promise.resolve(adminSyllabi)
          : Promise.all(
              subjectsToLoad.map((s) =>
                fetchSyllabusFromAdminDb(boardCode, grade, s).catch(() => null),
              ),
            ).then((items) => items.filter((x): x is SyllabusRecord => Boolean(x))),
      ]);

      setMaterials(matList.filter((m) => m.status === 'ready'));
      if (sylList.length > 0) setAdminSyllabi(sylList);
    } catch {
      // ignore
    } finally {
      setLoadingMaterials(false);
    }
  };

  const handleCopy = () => {
    if (!result) return;
    const textToCopy = [
      result.heading,
      ...(result.explanation || []),
      result.example ? `Example: ${result.example}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');
    void navigator.clipboard.writeText(textToCopy);
    pushToast('Urdu explanation copied to clipboard', 'success');
  };

  const handleSaveToNotes = async () => {
    if (!user || !result) return;
    try {
      const safeTitle = (result.heading || 'Urdu Explanation').slice(0, 240);
      const safeUrduTitle = (result.heading || 'Urdu Explanation').slice(0, 360);
      const safeSummary = (result.explanation || []).join(' ').slice(0, 6000);
      await addDoc(collection(db, 'notes'), {
        uid: user.uid,
        title: safeTitle,
        urduTitle: safeUrduTitle,
        depth: 'short',
        language: 'ur',
        summary: safeSummary,
        urduSummary: safeSummary,
        sections: [
          {
            heading: safeTitle,
            key_points: (result.explanation || []).map((e) => ({ text: e, src: [] })),
            definitions: (result.key_terms || []).map((kt) => ({ term: kt.en, meaning: kt.ur })),
            formulas: [],
          },
        ],
        importantTerms: (result.key_terms || []).map((kt) => kt.en).slice(0, 80),
        urduImportantTerms: (result.key_terms || []).map((kt) => kt.ur).slice(0, 80),
        bulletPoints: [],
        keyTerms: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      pushToast('Saved explanation to your notes library!', 'success');
    } catch {
      pushToast('Could not save to notes right now', 'error');
    }
  };

  const handleMakeQuiz = () => {
    navigate('/quiz');
  };

  const handleAskVolty = () => {
    setVoltyOpen(true);
  };

  return (
    <AppShell>
      <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-md mb-xl">
        <div className="flex flex-col gap-xs">
          <h1 className="font-headline text-headline-lg-mobile sm:text-headline-lg text-on-surface">
            URDU EXPLAINER
          </h1>
          <p className="text-body-md text-on-surface-variant">
            Paste any textbook line or passage to understand it in simple Pakistani Urdu.
          </p>
        </div>
      </section>

      {errorInfo && <div className="mb-lg"><ErrorBox error={errorInfo} onRetry={() => setErrorInfo(null)} /></div>}

      <section className="grid grid-cols-1 lg:grid-cols-12 gap-lg items-start">
        {/* Left Input Card */}
        <article className="lg:col-span-5 bg-surface-container border border-surface-variant rounded-xl p-xl shadow-sm flex flex-col gap-lg">
          <form onSubmit={handleExplain} className="flex flex-col gap-lg">
            <label className="flex flex-col gap-xs">
              <span className="font-label text-label-lg text-on-surface">Text passage or topic</span>
              <textarea
                rows={5}
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="Paste a difficult textbook line or passage here..."
                className="w-full rounded-lg border border-surface-variant bg-surface p-md text-body-md text-on-surface placeholder:text-on-surface-variant focus:border-primary focus:ring-2 focus:ring-secondary/40 focus:outline-none"
              />
            </label>

            <button
              type="button"
              onClick={openPickerModal}
              className="min-h-[44px] self-start rounded-full border border-surface-variant bg-surface px-lg py-xs font-label text-label-sm text-on-surface hover:border-primary"
            >
              Or pick from my study material
            </button>

            <div className="flex flex-col gap-xs">
              <span className="font-label text-label-lg text-on-surface">Level</span>
              <div className="flex gap-sm">
                {(['simple', 'very_simple'] as const).map((lvl) => (
                  <button
                    key={lvl}
                    type="button"
                    onClick={() => setLevel(lvl)}
                    className={`min-h-[44px] rounded-full px-lg py-xs font-label text-label-lg capitalize ${
                      level === lvl
                        ? 'bg-primary text-on-primary'
                        : 'border border-surface-variant bg-surface text-on-surface'
                    }`}
                  >
                    {lvl === 'simple' ? 'Simple' : 'Very simple'}
                  </button>
                ))}
              </div>
            </div>

            <label className="min-h-[44px] flex items-center justify-between gap-md rounded-lg bg-surface p-md cursor-pointer">
              <span className="font-label text-label-lg text-on-surface">Add a real-life example</span>
              <input
                type="checkbox"
                checked={includeExample}
                onChange={(e) => setIncludeExample(e.target.checked)}
                className="w-5 h-5 rounded-sm border-surface-variant text-primary focus:ring-secondary"
              />
            </label>

            <button
              type="submit"
              disabled={viewState === 'loading'}
              className="min-h-[44px] w-full rounded-full bg-primary text-on-primary px-xl py-sm font-label text-label-lg hover:bg-primary/90 disabled:opacity-50"
            >
              {viewState === 'loading' ? 'Explaining in Urdu...' : 'Explain in Urdu'}
            </button>
          </form>
        </article>

        {/* Right Indigo Output Card */}
        <article className="lg:col-span-7 bg-primary text-on-primary rounded-xl p-xl sm:p-2xl shadow-sm flex flex-col gap-lg min-h-[400px]">
          {viewState === 'loading' ? (
            <div className="bg-surface-container text-on-surface rounded-xl p-2xl my-auto text-center">
              <Loader label="Translating and explaining concept in simple Pakistani Urdu..." />
            </div>
          ) : viewState === 'ready' && result ? (
            <div className="flex flex-col gap-lg" dir="rtl" lang="ur">
              <div className="flex items-center justify-between">
                <span className="rounded-full bg-secondary/30 text-on-secondary px-md py-xs font-label text-label-sm" dir="ltr">
                  Urdu Explainer
                </span>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="min-h-[44px] rounded-full bg-surface-container text-on-surface px-md py-xs font-label text-label-sm hover:bg-surface"
                  dir="ltr"
                >
                  Copy Urdu
                </button>
              </div>

              <h2 className="font-urdu text-urdu-lg font-bold text-accent text-right">
                {result.heading}
              </h2>

              <div className="flex flex-col gap-md font-urdu text-urdu-md leading-[2.2] text-on-primary text-right">
                {(result.explanation || []).map((para, pIdx) => (
                  <p key={pIdx}>{para}</p>
                ))}
              </div>

              {result.example && (
                <div className="rounded-lg bg-surface-container text-on-surface p-md border border-surface-variant text-right">
                  <span className="font-label text-label-sm text-primary block mb-xs" dir="ltr">
                    Real-life Example (مثال):
                  </span>
                  <p className="font-urdu text-urdu-md leading-[2.2]">{result.example}</p>
                </div>
              )}

              {result.key_terms.length > 0 && (
                <div className="flex flex-wrap gap-sm pt-sm" dir="ltr">
                  {result.key_terms.map((kt, ktIdx) => (
                    <span key={ktIdx} className="rounded-full bg-primary/40 border border-secondary/40 text-on-primary px-md py-xs text-label-sm">
                      {kt.ur} ({kt.en})
                    </span>
                  ))}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-md pt-md border-t border-secondary/30" dir="ltr">
                <p className="text-body-sm text-on-dark-muted">
                  AI can make mistakes. Verify with your textbook.
                </p>
                <div className="flex flex-wrap gap-sm">
                  <button
                    type="button"
                    onClick={() => void handleSaveToNotes()}
                    className="min-h-[44px] rounded-full bg-accent text-on-accent px-lg py-xs font-label text-label-sm"
                  >
                    Save to notes
                  </button>
                  <button
                    type="button"
                    onClick={handleMakeQuiz}
                    className="min-h-[44px] rounded-full bg-secondary text-on-secondary px-lg py-xs font-label text-label-sm"
                  >
                    Make quiz on this
                  </button>
                  <button
                    type="button"
                    onClick={handleAskVolty}
                    className="min-h-[44px] rounded-full border border-secondary text-on-primary px-lg py-xs font-label text-label-sm"
                  >
                    Ask VOLTY
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center text-center gap-md my-auto">
              <span className="w-12 h-12 rounded-full bg-secondary/20 text-accent inline-flex items-center justify-center">
                <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
                  translate
                </span>
              </span>
              <h2 className="font-headline text-title-lg text-on-primary">
                Your Urdu explanation will appear here
              </h2>
              <p className="font-urdu text-urdu-md text-on-dark-muted" dir="rtl" lang="ur">
                آسان اردو وضاحت یہاں نظر آئے گی۔
              </p>
              <p className="text-body-sm text-on-dark-muted">
                AI can make mistakes. Verify with your textbook.
              </p>
            </div>
          )}
        </article>
      </section>

      {/* Material & Admin DB Syllabus Picker Modal */}
      <Modal open={pickerModalOpen} onClose={() => setPickerModalOpen(false)} title="Pick from materials or syllabus">
        <div className="flex flex-col gap-md max-h-[60vh] overflow-y-auto">
          {loadingMaterials ? (
            <Loader label="Loading your materials and board syllabus..." />
          ) : (
            <>
              {materials.length > 0 && (
                <div className="flex flex-col gap-sm">
                  <span className="font-label text-label-sm text-primary tracking-wider uppercase">
                    Your Uploaded Materials
                  </span>
                  {materials.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={async () => {
                        setPickerModalOpen(false);
                        if (user?.uid) {
                          try {
                            const chunks = await fetchMaterialChunksForNotes(user.uid, m.id);
                            if (chunks[0]?.text) {
                              setTopic(`${m.title}: ${chunks[0].text.slice(0, 1400)}`);
                              return;
                            }
                          } catch {
                            // fall through
                          }
                        }
                        setTopic(`Explain key concepts from chapter: ${m.title}`);
                      }}
                      className="min-h-[44px] text-left rounded-lg border border-surface-variant bg-surface p-md hover:border-primary transition-colors flex flex-col gap-xs"
                    >
                      <span className="font-headline text-title-md text-on-surface">{m.title}</span>
                      <span className="text-body-sm text-on-surface-variant">{m.subject} • {m.pagesRead} pages</span>
                    </button>
                  ))}
                </div>
              )}

              {adminSyllabi.length > 0 && (
                <div className="flex flex-col gap-sm">
                  <span className="font-label text-label-sm text-primary tracking-wider uppercase">
                    Your Board Syllabus ({profile?.board || 'FBISE'} · Class {profile?.grade || '9'})
                  </span>
                  {adminSyllabi.map((syl) => (
                    <div key={syl.id} className="flex flex-col gap-xs">
                      <span className="font-label text-label-sm text-on-surface-variant">
                        {syl.subject}
                      </span>
                      {syl.chapters.slice(0, 6).map((ch) => (
                        <button
                          key={`${syl.id}_${ch.no}`}
                          type="button"
                          onClick={() => {
                            const topicsPreview = (ch.topics || []).slice(0, 5).join(', ');
                            setTopic(
                              `${syl.subject} Class ${syl.class} (${syl.board}) — Ch ${ch.no}: ${ch.title}${
                                topicsPreview ? `. Key topics: ${topicsPreview}` : ''
                              }`,
                            );
                            setPickerModalOpen(false);
                          }}
                          className="min-h-[44px] text-left rounded-lg border border-surface-variant bg-surface p-sm hover:border-primary transition-colors flex flex-col gap-0.5"
                        >
                          <span className="font-headline text-label-lg text-on-surface">
                            Ch {ch.no}: {ch.title}
                          </span>
                          {ch.topics && ch.topics.length > 0 && (
                            <span className="text-body-sm text-on-surface-variant line-clamp-1">
                              {ch.topics.slice(0, 4).join(' · ')}
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              )}

              {materials.length === 0 && adminSyllabi.length === 0 && (
                <p className="text-body-md text-on-surface-variant">
                  No materials or syllabus records loaded. Upload a PDF in Notes Maker or type your topic directly.
                </p>
              )}
            </>
          )}
        </div>
        <div className="flex justify-end pt-md">
          <button
            type="button"
            onClick={() => setPickerModalOpen(false)}
            className="min-h-[44px] rounded-full bg-primary text-on-primary px-xl py-sm font-label text-label-lg"
          >
            Close
          </button>
        </div>
      </Modal>
    </AppShell>
  );
}
