import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppShell } from '../components/layout/AppShell';
import { StudyMaterialWorkspace } from '../components/materials/StudyMaterialWorkspace';
import { ErrorBox } from '../components/shared/ErrorBox';
import { MAX_FILE_MB, MAX_PAGES } from '../config/constants';
import { buildAppError, type AppErrorInfo } from '../config/errorCodes';
import { useAuth } from '../contexts/AuthContext';
import { useLanguage } from '../contexts/LanguageContext';
import { ApiClientError } from '../services/api';
import type { MaterialRecord } from '../services/materialService';
import {
  generateNotesForMaterial,
  loadSavedNotesForMaterial,
  saveNotesToFirestore,
  type GeneratedNotes,
  type NotesDetail,
  type NotesGenerationProgress,
  type NotesLanguage,
} from '../services/notesService';
import { useAppStore } from '../store/AppStoreContext';
import { downloadNotesA4Pdf } from '../utils/notesPdfExport';

function formatPageChips(pages: number[]): string {
  if (!pages || pages.length === 0) return '';
  return pages.length === 1 ? `p. ${pages[0]}` : `pp. ${pages.join(', ')}`;
}

export function NotesMakerPage() {
  const { user, profile } = useAuth();
  const { uiLanguage } = useLanguage();
  const { pushToast, recordError } = useAppStore();

  const [materials, setMaterials] = useState<MaterialRecord[]>([]);
  const [selectedMaterialId, setSelectedMaterialId] = useState<string>('');
  const [showLibraryManager, setShowLibraryManager] = useState(false);
  const [openUploadSignal, setOpenUploadSignal] = useState(0);

  const [detail, setDetail] = useState<NotesDetail>('short');
  const [language, setLanguage] = useState<NotesLanguage>(
    profile?.preferredLanguage === 'ur' || profile?.preferredLanguage === 'both'
      ? profile.preferredLanguage
      : 'en',
  );

  const [notes, setNotes] = useState<GeneratedNotes | null>(null);
  const [previousNotes, setPreviousNotes] = useState<GeneratedNotes | null>(null);
  const [loadingSaved, setLoadingSaved] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [progress, setProgress] = useState<NotesGenerationProgress>({
    step: 1,
    stageLabel: 'Reading material chunks...',
    currentGroup: 0,
    totalGroups: 1,
  });
  const [notesError, setNotesError] = useState<AppErrorInfo | null>(null);
  const [saving, setSaving] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [activeSectionId, setActiveSectionId] = useState<string>('');

  const sectionRefs = useRef<Map<string, HTMLElement>>(new Map());

  const readyMaterials = materials.filter((m) => m.status === 'ready');
  const selectedMaterial =
    readyMaterials.find((m) => m.id === selectedMaterialId) || readyMaterials[0] || null;

  const handleMaterialsLoaded = useCallback(
    (all: MaterialRecord[], active: MaterialRecord | null) => {
      setMaterials(all);
      const ready = all.filter((m) => m.status === 'ready');
      setSelectedMaterialId((prev) => {
        if (prev && ready.some((m) => m.id === prev)) return prev;
        return active?.id || ready[0]?.id || '';
      });
    },
    [],
  );

  // Load saved notes for the currently selected material
  useEffect(() => {
    let cancelled = false;
    async function loadExisting() {
      if (!user?.uid || !selectedMaterial?.id) {
        setNotes(null);
        setPreviousNotes(null);
        setNotesError(null);
        return;
      }
      setLoadingSaved(true);
      setNotesError(null);
      try {
        const saved = await loadSavedNotesForMaterial(user.uid, selectedMaterial.id);
        if (!cancelled) {
          setNotes(saved);
          setPreviousNotes(null);
          if (saved) {
            setDetail(saved.detail);
            setLanguage(saved.language);
            setActiveSectionId(saved.sections[0]?.id || '');
          }
        }
      } catch {
        if (!cancelled) {
          setNotes(null);
        }
      } finally {
        if (!cancelled) setLoadingSaved(false);
      }
    }
    void loadExisting();
    return () => {
      cancelled = true;
    };
  }, [selectedMaterial?.id, user?.uid]);

  // Track currently visible heading in the left sticky CONTENTS list while scrolling
  useEffect(() => {
    if (!notes || notes.sections.length === 0) {
      setActiveSectionId('');
      return;
    }

    setActiveSectionId((prev) =>
      notes.sections.some((s) => s.id === prev) ? prev : notes.sections[0].id,
    );

    if (typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length > 0) {
          const id = visible[0].target.getAttribute('data-section-id');
          if (id) setActiveSectionId(id);
        }
      },
      {
        rootMargin: '-12% 0px -65% 0px',
        threshold: 0.05,
      },
    );

    for (const sec of notes.sections) {
      const el = sectionRefs.current.get(sec.id);
      if (el) observer.observe(el);
    }

    return () => observer.disconnect();
  }, [notes]);

  const handleGenerate = async (isRegenerate: boolean) => {
    if (!user?.uid || !selectedMaterial) return;

    if (isRegenerate && notes) {
      setPreviousNotes(notes);
    } else if (!isRegenerate) {
      setPreviousNotes(null);
    }

    setNotesError(null);
    setGenerating(true);
    setProgress({
      step: 1,
      stageLabel: 'Reading material chunks...',
      currentGroup: 0,
      totalGroups: 1,
    });

    try {
      const generated = await generateNotesForMaterial({
        uid: user.uid,
        materialId: selectedMaterial.id,
        materialTitle: selectedMaterial.title,
        detail,
        language,
        uiLanguage,
        onProgress: (p) => setProgress(p),
      });

      // Preserve saved doc id if regenerating an existing saved note
      const nextNotes: GeneratedNotes = {
        ...generated,
        id: notes?.id || `note_${selectedMaterial.id}`,
      };
      setNotes(nextNotes);
      setActiveSectionId(nextNotes.sections[0]?.id || '');
      pushToast('Study notes ready from your material.', 'success');
    } catch (err) {
      const errInfo =
        err instanceof ApiClientError
          ? err.info
          : buildAppError('E-NOTES-001', uiLanguage);
      setNotesError(errInfo);
      recordError(errInfo);
    } finally {
      setGenerating(false);
    }
  };

  const handleUndoRegenerate = () => {
    if (!previousNotes) return;
    setNotes(previousNotes);
    setDetail(previousNotes.detail);
    setLanguage(previousNotes.language);
    setActiveSectionId(previousNotes.sections[0]?.id || '');
    setPreviousNotes(null);
    setNotesError(null);
    pushToast('Restored your previous notes.', 'info');
  };

  const handleSaveNotes = async () => {
    if (!user?.uid || !notes) return;
    if (!user.emailVerified) {
      pushToast('Verify your email first to save notes.', 'error');
      return;
    }
    setSaving(true);
    try {
      const saved = await saveNotesToFirestore(user.uid, notes);
      setNotes(saved);
      pushToast('Notes saved to your library.', 'success');
    } catch {
      const errInfo = buildAppError('PERMISSION_DENIED', uiLanguage);
      setNotesError(errInfo);
      recordError(errInfo);
    } finally {
      setSaving(false);
    }
  };

  const handleExportPdf = async () => {
    if (!notes || !selectedMaterial) return;
    setExportingPdf(true);
    try {
      const filename = await downloadNotesA4Pdf(notes, selectedMaterial.title);
      pushToast(`Downloaded ${filename}`, 'success');
    } catch {
      pushToast('Could not export PDF right now.', 'error');
    } finally {
      setExportingPdf(false);
    }
  };

  const scrollToSection = (sectionId: string) => {
    const el = sectionRefs.current.get(sectionId);
    if (!el) return;
    setActiveSectionId(sectionId);
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const showEn = (notes?.language ?? language) === 'en' || (notes?.language ?? language) === 'both';
  const showUr = (notes?.language ?? language) === 'ur' || (notes?.language ?? language) === 'both';
  const optionsChanged =
    Boolean(notes) && (notes?.detail !== detail || notes?.language !== language);

  return (
    <AppShell>
      {/* TOP: Header + Action Buttons (Stitch NotesMakerResult) */}
      <section className="flex flex-col xl:flex-row xl:items-center justify-between gap-md">
        <div className="flex flex-col gap-xs">
          <h1 className="font-headline text-headline-lg-mobile sm:text-headline-lg text-on-surface">
            NOTES MAKER
          </h1>
          <p className="text-body-sm text-on-surface-variant">
            Upload a PDF, DOCX, PPTX or TXT ({MAX_FILE_MB} MB / {MAX_PAGES} pages max) to build grounded notes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-sm">
          {previousNotes && !generating && (
            <button
              type="button"
              onClick={handleUndoRegenerate}
              className="min-h-[44px] inline-flex items-center justify-center gap-xs rounded-full border border-secondary bg-surface-container text-primary px-md py-sm font-label text-label-lg transition-colors duration-micro ease-micro hover:border-primary"
            >
              <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                undo
              </span>
              <span>Undo</span>
            </button>
          )}

          {selectedMaterial && (
            <>
              <button
                type="button"
                disabled={generating}
                onClick={() => void handleGenerate(Boolean(notes))}
                className="min-h-[44px] inline-flex items-center justify-center rounded-full border border-surface-variant bg-surface-container text-on-surface px-md py-sm font-label text-label-lg transition-colors duration-micro ease-micro hover:border-primary disabled:opacity-50"
              >
                {notes ? 'Regenerate' : 'Generate notes'}
              </button>

              <button
                type="button"
                disabled={!notes || generating || saving}
                onClick={() => void handleSaveNotes()}
                className="min-h-[44px] inline-flex items-center justify-center rounded-full border border-surface-variant bg-surface-container text-on-surface px-md py-sm font-label text-label-lg transition-colors duration-micro ease-micro hover:border-primary disabled:opacity-50"
              >
                {saving ? 'Saving...' : notes?.savedAtMs ? 'Saved' : 'Save'}
              </button>

              <button
                type="button"
                disabled={!notes || generating || exportingPdf}
                onClick={() => void handleExportPdf()}
                className="min-h-[44px] inline-flex items-center justify-center rounded-full border border-surface-variant bg-surface-container text-on-surface px-md py-sm font-label text-label-lg transition-colors duration-micro ease-micro hover:border-primary disabled:opacity-50"
              >
                {exportingPdf ? 'Exporting...' : 'Export PDF'}
              </button>

              <Link
                to="/journey"
                className="min-h-[44px] inline-flex items-center justify-center rounded-full border border-surface-variant bg-surface-container text-on-surface px-md py-sm font-label text-label-lg transition-colors duration-micro ease-micro hover:border-primary"
              >
                Practice this subject in Journey
              </Link>

              <Link
                to={`/quiz?materialId=${encodeURIComponent(selectedMaterial.id)}`}
                className="min-h-[44px] inline-flex items-center justify-center rounded-full bg-accent text-on-accent px-lg py-sm font-label text-label-lg transition-transform duration-micro ease-micro hover:-translate-y-0.5 active:scale-95"
              >
                Make quiz from these notes
              </Link>
            </>
          )}
        </div>
      </section>

      {/* File + Pill Selectors Bar (Stitch NotesMakerResult) */}
      <section className="bg-surface-container border border-surface-variant rounded-xl p-lg shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-md">
        <div className="flex flex-wrap items-center gap-sm min-w-0">
          <span className="w-10 h-10 rounded-full bg-secondary text-on-secondary inline-flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
              picture_as_pdf
            </span>
          </span>

          {readyMaterials.length > 0 && selectedMaterial ? (
            <div className="flex flex-wrap items-center gap-sm min-w-0">
              <label htmlFor="notes-material-select" className="sr-only">
                Select study material
              </label>
              <select
                id="notes-material-select"
                disabled={generating}
                value={selectedMaterial.id}
                onChange={(e) => setSelectedMaterialId(e.target.value)}
                className="min-h-[44px] max-w-xs sm:max-w-sm rounded-full border border-surface-variant bg-surface px-md py-xs font-headline text-title-md text-on-surface focus:border-primary focus:outline-none"
              >
                {readyMaterials.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title} ({m.pagesRead} pp)
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => setShowLibraryManager((prev) => !prev)}
                className="min-h-[44px] rounded-full border border-surface-variant bg-surface-container px-md py-xs font-label text-label-sm text-on-surface-variant hover:border-primary"
              >
                {showLibraryManager ? 'Hide uploader' : 'Manage / upload files'}
              </button>
            </div>
          ) : (
            <span className="font-headline text-title-md text-on-surface-variant">
              No PDF selected
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-lg">
          {/* Detail Selector */}
          <div className="flex items-center gap-sm">
            <span className="font-label text-label-sm text-on-surface-variant">Detail</span>
            <div className="inline-flex rounded-full bg-surface border border-surface-variant p-xs gap-xs">
              {(
                [
                  { id: 'short', label: 'Short' },
                  { id: 'detailed', label: 'Detailed' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={generating}
                  onClick={() => setDetail(opt.id)}
                  className={`min-h-[44px] rounded-full px-md py-xs font-label text-label-sm transition-colors ${
                    detail === opt.id
                      ? 'bg-primary text-on-primary'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Language Selector */}
          <div className="flex items-center gap-sm">
            <span className="font-label text-label-sm text-on-surface-variant">Language</span>
            <div className="inline-flex rounded-full bg-surface border border-surface-variant p-xs gap-xs">
              {(
                [
                  { id: 'en', label: 'English' },
                  { id: 'ur', label: 'Urdu' },
                  { id: 'both', label: 'Both' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={generating}
                  onClick={() => setLanguage(opt.id)}
                  className={`min-h-[44px] rounded-full px-md py-xs font-label text-label-sm transition-colors ${
                    language === opt.id
                      ? 'bg-primary text-on-primary'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Study Material Uploader & Library (collapsed when ready material exists unless toggled) */}
      <StudyMaterialWorkspace
        onMaterialsLoaded={handleMaterialsLoaded}
        collapsed={readyMaterials.length > 0 && !showLibraryManager}
        openUploadSignal={openUploadSignal}
      />

      {/* Stitch NotesMakerLoading State */}
      {generating && (
        <section className="flex items-center justify-center py-lg">
          <div className="w-full max-w-xl bg-primary text-on-primary rounded-xl p-2xl flex flex-col items-center text-center gap-xl shadow-sm">
            <div className="flex items-center justify-center" aria-hidden="true">
              <div className="bubble-anim-left w-16 h-16 rounded-full rounded-br-sm bg-secondary opacity-95 -mr-3" />
              <div className="bubble-anim-right w-16 h-16 rounded-full rounded-bl-sm bg-accent opacity-95 -ml-3" />
            </div>

            <div className="flex flex-col gap-xs">
              <h2 className="font-headline text-headline-md text-on-primary">
                Preparing your notes...
              </h2>
              <p className="text-body-sm text-on-dark-muted">
                {selectedMaterial?.title || 'Your uploaded material'}
              </p>
              <p className="font-label text-label-sm text-accent">{progress.stageLabel}</p>
            </div>

            {/* Three Stitch Steps */}
            <ol className="w-full max-w-sm flex flex-col gap-sm text-left">
              {(
                [
                  { step: 1, label: 'Reading PDF', icon: 'menu_book' },
                  {
                    step: 2,
                    label:
                      progress.totalGroups > 1 && progress.step === 2
                        ? `Finding key ideas (${progress.currentGroup}/${progress.totalGroups})`
                        : 'Finding key ideas',
                    icon: 'autorenew',
                  },
                  { step: 3, label: 'Writing notes', icon: 'edit_note' },
                ] as const
              ).map((item) => {
                const isDone = progress.step > item.step;
                const isCurrent = progress.step === item.step;
                return (
                  <li
                    key={item.step}
                    className={`flex items-center gap-md rounded-full px-lg py-sm font-label text-label-lg ${
                      isDone
                        ? 'bg-accent text-on-accent'
                        : isCurrent
                          ? 'bg-secondary text-on-secondary'
                          : 'border border-secondary/40 text-on-dark-muted'
                    }`}
                  >
                    <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                      {isDone ? 'check_circle' : item.icon}
                    </span>
                    <span>{item.label}</span>
                  </li>
                );
              })}
            </ol>
          </div>
        </section>
      )}

      {/* Stitch NotesMakerError State */}
      {!generating && notesError && (
        <section className="flex flex-col gap-md">
          <ErrorBox
            error={notesError}
            onRetry={() => void handleGenerate(Boolean(notes))}
            retryLabel="Try again"
          />
          {notesError.code === 'E-NOTES-002' && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setNotesError(null);
                  setShowLibraryManager(true);
                  setOpenUploadSignal((n) => n + 1);
                }}
                className="min-h-[44px] rounded-full bg-accent text-on-accent px-xl py-sm font-label text-label-lg"
              >
                Upload a longer text version
              </button>
            </div>
          )}
        </section>
      )}

      {/* Stitch NotesMakerResult Two-Column View (when material is selected & not generating/errored) */}
      {!generating && !notesError && selectedMaterial && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-lg items-start">
          {/* LEFT (~25%): Sticky Contents List */}
          <aside className="lg:col-span-3 lg:sticky lg:top-lg bg-surface-container border border-surface-variant rounded-xl p-lg shadow-sm flex flex-col gap-sm">
            <span className="font-label text-label-sm text-on-surface-variant tracking-wider px-sm">
              CONTENTS
            </span>

            {notes && notes.sections.length > 0 ? (
              <nav aria-label="Notes contents" className="flex flex-col gap-xs max-h-[65vh] overflow-y-auto">
                {notes.sections.map((sec, idx) => {
                  const isActive = activeSectionId === sec.id;
                  return (
                    <button
                      key={sec.id}
                      type="button"
                      onClick={() => scrollToSection(sec.id)}
                      className={`toc-item min-h-[44px] text-left rounded-full px-md py-xs font-label text-label-sm transition-colors ${
                        isActive
                          ? 'bg-accent text-on-accent'
                          : 'text-on-surface-variant hover:text-on-surface hover:bg-surface'
                      }`}
                    >
                      <span className="line-clamp-2">
                        {idx + 1}. {sec.heading}
                      </span>
                    </button>
                  );
                })}
              </nav>
            ) : (
              <p className="text-body-sm text-on-surface-variant px-sm py-sm">
                No sections yet.
              </p>
            )}
          </aside>

          {/* RIGHT (~75%): White Notes Card */}
          <article className="lg:col-span-9 bg-surface-container border border-surface-variant rounded-xl p-xl shadow-sm flex flex-col gap-xl">
            {loadingSaved ? (
              <div className="py-xl text-center text-body-md text-on-surface-variant">
                Loading saved notes...
              </div>
            ) : !notes ? (
              <div className="py-xl flex flex-col items-center justify-center text-center gap-md">
                <div className="w-14 h-14 rounded-full bg-surface text-secondary inline-flex items-center justify-center">
                  <span className="material-symbols-outlined text-headline-md" aria-hidden="true">
                    description
                  </span>
                </div>
                <div className="flex flex-col gap-xs max-w-md">
                  <h2 className="font-headline text-title-lg text-on-surface">
                    Ready to generate notes for {selectedMaterial.title}
                  </h2>
                  <p className="text-body-sm text-on-surface-variant">
                    Choose Short or Detailed and English, Urdu, or Both above, then generate grounded notes with page citations.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleGenerate(false)}
                  className="min-h-[44px] inline-flex items-center justify-center gap-sm rounded-full bg-accent text-on-accent px-xl py-sm font-label text-label-lg transition-transform duration-micro ease-micro hover:-translate-y-0.5 active:scale-95"
                >
                  <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                    auto_awesome
                  </span>
                  <span>Generate Notes</span>
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-xl fade-rise">
                {optionsChanged && (
                  <div className="rounded-lg bg-surface border border-secondary px-md py-sm flex flex-wrap items-center justify-between gap-sm">
                    <span className="text-body-sm text-on-surface">
                      Options changed to <strong>{detail === 'detailed' ? 'Detailed' : 'Short'}</strong> ·{' '}
                      <strong>
                        {language === 'both' ? 'Both' : language === 'ur' ? 'Urdu' : 'English'}
                      </strong>
                      .
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleGenerate(true)}
                      className="min-h-[44px] rounded-full bg-primary text-on-primary px-lg py-xs font-label text-label-sm"
                    >
                      Apply &amp; regenerate
                    </button>
                  </div>
                )}

                {/* Title & Meta */}
                <header className="flex flex-col gap-sm border-b border-surface-variant pb-lg">
                  <div className="flex flex-wrap items-center gap-xs">
                    <span className="rounded-full bg-surface border border-surface-variant px-md py-xs font-label text-label-sm text-on-surface-variant capitalize">
                      {notes.detail}
                    </span>
                    <span className="rounded-full bg-surface border border-surface-variant px-md py-xs font-label text-label-sm text-on-surface-variant">
                      {notes.language === 'both'
                        ? 'English + Urdu'
                        : notes.language === 'ur'
                          ? 'Urdu'
                          : 'English'}
                    </span>
                    {notes.savedAtMs && (
                      <span className="rounded-full bg-accent text-on-accent px-md py-xs font-label text-label-sm">
                        Saved
                      </span>
                    )}
                  </div>

                  {(showEn || !notes.urduTitle) && (
                    <h2 className="font-headline text-headline-md text-on-surface">
                      {notes.title}
                    </h2>
                  )}

                  {showUr && notes.urduTitle && (
                    <p
                      dir="rtl"
                      lang="ur"
                      className="font-urdu text-urdu-lg text-on-surface text-right"
                    >
                      {notes.urduTitle}
                    </p>
                  )}
                </header>

                {/* Summary */}
                {(notes.summary || notes.urduSummary) && (
                  <div className="rounded-xl bg-surface p-lg flex flex-col gap-sm border border-surface-variant">
                    <span className="font-label text-label-sm text-primary tracking-wider">
                      SUMMARY
                    </span>
                    {showEn && notes.summary && (
                      <p className="text-body-md text-on-surface">{notes.summary}</p>
                    )}
                    {showUr && notes.urduSummary && (
                      <p
                        dir="rtl"
                        lang="ur"
                        className="font-urdu text-urdu-md text-on-surface text-right"
                      >
                        {notes.urduSummary}
                      </p>
                    )}
                  </div>
                )}

                {/* Grounded Sections */}
                <div className="flex flex-col gap-xl">
                  {notes.sections.map((sec, idx) => (
                    <section
                      key={sec.id}
                      id={sec.id}
                      data-section-id={sec.id}
                      ref={(el) => {
                        if (el) {
                          sectionRefs.current.set(sec.id, el);
                        } else {
                          sectionRefs.current.delete(sec.id);
                        }
                      }}
                      className="scroll-mt-lg flex flex-col gap-md border-b border-surface-variant pb-lg last:border-b-0 last:pb-0"
                    >
                      <div className="flex flex-col gap-xs">
                        {(showEn || !sec.urduHeading) && (
                          <h3 className="font-headline text-title-lg text-primary">
                            {idx + 1}. {sec.heading}
                          </h3>
                        )}
                        {showUr && sec.urduHeading && (
                          <h3
                            dir="rtl"
                            lang="ur"
                            className="font-urdu text-urdu-lg text-primary text-right"
                          >
                            {sec.urduHeading}
                          </h3>
                        )}
                      </div>

                      {sec.key_points.length > 0 && (
                        <ul className="flex flex-col gap-sm">
                          {sec.key_points.map((kp, kIdx) => (
                            <li
                              key={`${sec.id}-kp-${kIdx}`}
                              className="rounded-lg bg-surface/70 border border-surface-variant/70 p-md flex flex-col gap-xs"
                            >
                              <div className="flex flex-wrap items-start justify-between gap-sm">
                                {(showEn || !kp.urduText) && (
                                  <p className="text-body-md text-on-surface flex-1 min-w-[200px]">
                                    {kp.text}
                                  </p>
                                )}
                                <span
                                  title={`Supported by ${kp.src.length} source chunk(s)`}
                                  className="shrink-0 rounded-full bg-surface-container border border-secondary px-sm py-xs font-label text-label-sm text-primary tabular-nums"
                                >
                                  {formatPageChips(kp.pages)}
                                </span>
                              </div>
                              {showUr && kp.urduText && (
                                <p
                                  dir="rtl"
                                  lang="ur"
                                  className="font-urdu text-urdu-md text-on-surface text-right"
                                >
                                  {kp.urduText}
                                </p>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}

                      {sec.definitions.length > 0 && (
                        <div className="flex flex-col gap-sm">
                          <span className="font-label text-label-sm text-on-surface-variant tracking-wider">
                            KEY DEFINITIONS
                          </span>
                          <div className="grid grid-cols-1 gap-sm">
                            {sec.definitions.map((def, dIdx) => (
                              <div
                                key={`${sec.id}-def-${dIdx}`}
                                className="rounded-lg border border-surface-variant bg-surface-container p-md flex flex-col gap-xs"
                              >
                                <div className="flex flex-wrap items-start justify-between gap-sm">
                                  {(showEn || !def.urduMeaning) && (
                                    <p className="text-body-md text-on-surface flex-1 min-w-[200px]">
                                      <strong className="font-headline text-primary">
                                        {def.term}:
                                      </strong>{' '}
                                      {def.meaning}
                                    </p>
                                  )}
                                  <span className="shrink-0 rounded-full bg-surface border border-secondary px-sm py-xs font-label text-label-sm text-primary tabular-nums">
                                    {formatPageChips(def.pages)}
                                  </span>
                                </div>
                                {showUr && (def.urduTerm || def.urduMeaning) && (
                                  <p
                                    dir="rtl"
                                    lang="ur"
                                    className="font-urdu text-urdu-md text-on-surface text-right"
                                  >
                                    <strong className="font-bold text-primary">
                                      {def.urduTerm || def.term}:
                                    </strong>{' '}
                                    {def.urduMeaning || def.meaning}
                                  </p>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {sec.formulas.length > 0 && (
                        <div className="flex flex-col gap-sm">
                          <span className="font-label text-label-sm text-on-surface-variant tracking-wider">
                            FORMULAS
                          </span>
                          <div className="flex flex-col gap-xs">
                            {sec.formulas.map((form, fIdx) => (
                              <div
                                key={`${sec.id}-form-${fIdx}`}
                                className="rounded-lg bg-primary text-on-primary p-md flex flex-col gap-xs"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-sm">
                                  <span className="font-headline text-title-md text-accent">
                                    {form.text}
                                  </span>
                                  <span className="rounded-full bg-on-primary/15 px-sm py-xs font-label text-label-sm text-on-primary tabular-nums">
                                    {formatPageChips(form.pages)}
                                  </span>
                                </div>
                                {showUr && form.urduText && form.urduText !== form.text && (
                                  <p
                                    dir="rtl"
                                    lang="ur"
                                    className="font-urdu text-urdu-md text-on-dark-muted text-right"
                                  >
                                    {form.urduText}
                                  </p>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </section>
                  ))}
                </div>

                {/* Important Terms */}
                {notes.important_terms.length > 0 && (
                  <section className="rounded-xl bg-surface border border-surface-variant p-lg flex flex-col gap-sm">
                    <span className="font-label text-label-sm text-primary tracking-wider">
                      IMPORTANT TERMS
                    </span>
                    {(showEn || !notes.urduImportantTerms?.length) && (
                      <div className="flex flex-wrap gap-xs">
                        {notes.important_terms.map((term, tIdx) => (
                          <span
                            key={`term-${tIdx}`}
                            className="rounded-full bg-surface-container border border-surface-variant px-md py-xs text-body-sm text-on-surface"
                          >
                            {term}
                          </span>
                        ))}
                      </div>
                    )}
                    {showUr && notes.urduImportantTerms && notes.urduImportantTerms.length > 0 && (
                      <div dir="rtl" lang="ur" className="flex flex-wrap gap-xs">
                        {notes.urduImportantTerms.map((term, tIdx) => (
                          <span
                            key={`ur-term-${tIdx}`}
                            className="rounded-full bg-surface-container border border-secondary px-md py-xs font-urdu text-body-md text-primary"
                          >
                            {term}
                          </span>
                        ))}
                      </div>
                    )}
                  </section>
                )}
              </div>
            )}

            <footer className="border-t border-surface-variant pt-md">
              <p className="text-body-sm text-on-surface-variant">
                AI can make mistakes. Verify with your textbook.
              </p>
            </footer>
          </article>
        </section>
      )}

      {!selectedMaterial && !generating && (
        <p className="text-body-sm text-on-surface-variant text-center">
          AI can make mistakes. Verify with your textbook.
        </p>
      )}
    </AppShell>
  );
}
