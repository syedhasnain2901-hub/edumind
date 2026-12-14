import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import { sendEmailVerification } from 'firebase/auth';
import {
  CORE_SUBJECTS,
  MAX_FILE_MB,
  MAX_MATERIALS,
  MAX_PAGES,
} from '../../config/constants';
import { buildAppError, type AppErrorInfo } from '../../config/errorCodes';
import { useAuth } from '../../contexts/AuthContext';
import { useLanguage } from '../../contexts/LanguageContext';
import { ApiClientError } from '../../services/api';
import {
  deleteMaterialCascade,
  fetchUserMaterials,
  setActiveMaterialForUser,
  uploadAndIndexMaterial,
  type MaterialRecord,
  type MaterialUploadProgress,
  type UploadPipelineStage,
} from '../../services/materialService';
import { useAppStore } from '../../store/AppStoreContext';
import { ErrorBox } from '../shared/ErrorBox';
import { Loader } from '../shared/Loader';
import { Modal } from '../shared/Modal';
import { ProgressSteps } from '../shared/ProgressSteps';

const PIPELINE_STAGES: readonly UploadPipelineStage[] = [
  'Uploading',
  'Reading',
  'Splitting',
  'Indexing',
  'Ready',
];

function stageToStepNumber(stage: UploadPipelineStage): number {
  const idx = PIPELINE_STAGES.indexOf(stage);
  return idx >= 0 ? idx + 1 : 1;
}

interface StudyMaterialWorkspaceProps {
  onMaterialsLoaded?: (materials: MaterialRecord[], activeMaterial: MaterialRecord | null) => void;
  collapsed?: boolean;
  openUploadSignal?: number;
}

export function StudyMaterialWorkspace({
  onMaterialsLoaded,
  collapsed = false,
  openUploadSignal = 0,
}: StudyMaterialWorkspaceProps) {
  const { user, profile, saveProfile } = useAuth();
  const { uiLanguage } = useLanguage();
  const { pushToast, recordError } = useAppStore();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [materials, setMaterials] = useState<MaterialRecord[]>([]);
  const [loadingLibrary, setLoadingLibrary] = useState(true);
  const [selectedSubject, setSelectedSubject] = useState<string>(
    profile?.subjects?.[0] || CORE_SUBJECTS[0],
  );
  const [showDropzone, setShowDropzone] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<MaterialUploadProgress | null>(null);
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [pendingResumeRecord, setPendingResumeRecord] = useState<MaterialRecord | null>(null);
  const [uploadError, setUploadError] = useState<AppErrorInfo | null>(null);
  const [duplicateMaterialId, setDuplicateMaterialId] = useState<string | null>(null);

  const [deleteTarget, setDeleteTarget] = useState<MaterialRecord | null>(null);
  const [deleteNotesAndQuizzes, setDeleteNotesAndQuizzes] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [sendingVerify, setSendingVerify] = useState(false);

  const subjectOptions = Array.from(
    new Set([...(profile?.subjects || []), ...CORE_SUBJECTS, 'General']),
  );

  const activeMaterial =
    materials.find((m) => m.id === profile?.activeMaterialId && m.status === 'ready') ||
    materials.find((m) => m.status === 'ready') ||
    null;

  const refreshLibrary = useCallback(async () => {
    if (!user?.uid) {
      setLoadingLibrary(false);
      return;
    }
    setLoadingLibrary(true);
    try {
      const list = await fetchUserMaterials(user.uid);
      setMaterials(list);
      const nextActive =
        list.find((m) => m.id === profile?.activeMaterialId && m.status === 'ready') ||
        list.find((m) => m.status === 'ready') ||
        null;
      onMaterialsLoaded?.(list, nextActive);
    } catch {
      const err = buildAppError('PERMISSION_DENIED', uiLanguage);
      setUploadError(err);
      recordError(err);
    } finally {
      setLoadingLibrary(false);
    }
  }, [onMaterialsLoaded, profile?.activeMaterialId, recordError, uiLanguage, user?.uid]);

  useEffect(() => {
    void refreshLibrary();
  }, [refreshLibrary]);

  useEffect(() => {
    if (openUploadSignal > 0) {
      setUploadError(null);
      setShowDropzone(true);
    }
  }, [openUploadSignal]);

  const startUpload = async (file: File, resumeRecord?: MaterialRecord | null) => {
    if (!user?.uid) return;
    if (!user.emailVerified) {
      pushToast('Verify your email first to save study materials.', 'error');
      return;
    }

    setUploadError(null);
    setDuplicateMaterialId(null);
    setPendingFile(file);
    setPendingResumeRecord(resumeRecord || null);
    setUploading(true);
    setUploadProgress({
      materialId: resumeRecord?.id || '',
      stage: 'Uploading',
      pagesRead: resumeRecord?.pagesRead || 0,
      totalPages: resumeRecord?.totalPages || 1,
      lastProcessedPage: resumeRecord?.lastProcessedPage || 0,
      unreadablePages: resumeRecord?.unreadablePages || [],
      chunkCount: resumeRecord?.chunkCount || 0,
    });

    try {
      const saved = await uploadAndIndexMaterial({
        file,
        subject: selectedSubject,
        language: uiLanguage,
        existingMaterials: materials,
        resumeMaterial: resumeRecord || null,
        onProgress: (progress) => setUploadProgress(progress),
      });

      await saveProfile({ activeMaterialId: saved.id });
      setPendingFile(null);
      setPendingResumeRecord(null);
      setShowDropzone(false);
      pushToast(
        `${saved.title} ready (${saved.pagesRead} of ${saved.totalPages} pages read).`,
        'success',
      );
      await refreshLibrary();
    } catch (err) {
      let errInfo: AppErrorInfo;
      if (err instanceof ApiClientError) {
        errInfo = err.info;
      } else {
        errInfo = buildAppError('E-UPLOAD-006', uiLanguage);
      }

      if (errInfo.code === 'E-UPLOAD-005') {
        const dup = materials.find((m) => m.fileName === file.name && m.status === 'ready');
        if (dup) setDuplicateMaterialId(dup.id);
      }

      if (errInfo.code === 'E-UPLOAD-006') {
        // Reload materials so pendingResumeRecord gets the latest lastProcessedPage checkpoint
        try {
          const latest = await fetchUserMaterials(user.uid);
          setMaterials(latest);
          const partial = latest.find(
            (m) => m.fileName === file.name && m.status !== 'ready',
          );
          if (partial) {
            setPendingResumeRecord(partial);
          }
        } catch {
          // ignore refresh failure
        }
      }

      setUploadError(errInfo);
      recordError(errInfo);
    } finally {
      setUploading(false);
    }
  };

  const handleFileSelected = (file: File | null | undefined) => {
    if (!file) return;
    const unfinishedMatch = materials.find(
      (m) => m.fileName === file.name && m.fileSizeBytes === file.size && m.status !== 'ready',
    );
    void startUpload(file, unfinishedMatch || null);
  };

  const handleDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (uploading) return;
    const file = e.dataTransfer.files?.[0];
    handleFileSelected(file);
  };

  const handleSetActive = async (mat: MaterialRecord) => {
    if (!user?.uid || mat.status !== 'ready') return;
    try {
      await setActiveMaterialForUser(user.uid, mat.id);
      await saveProfile({ activeMaterialId: mat.id });
      pushToast(`Active material: ${mat.title}`, 'success');
      onMaterialsLoaded?.(materials, mat);
    } catch {
      const err = buildAppError('PERMISSION_DENIED', uiLanguage);
      setUploadError(err);
      recordError(err);
    }
  };

  const handleConfirmDelete = async () => {
    if (!user?.uid || !deleteTarget) return;
    setDeleting(true);
    try {
      const remaining = materials.filter((m) => m.id !== deleteTarget.id && m.status === 'ready');
      const nextActiveId =
        activeMaterial?.id === deleteTarget.id
          ? remaining[0]?.id || ''
          : activeMaterial?.id || '';

      await deleteMaterialCascade({
        uid: user.uid,
        materialId: deleteTarget.id,
        deleteNotesAndQuizzes,
        nextActiveMaterialId: nextActiveId,
      });

      await saveProfile({ activeMaterialId: nextActiveId });
      pushToast(
        deleteNotesAndQuizzes
          ? `Deleted ${deleteTarget.title} and its notes and quizzes.`
          : `Deleted ${deleteTarget.title}.`,
        'info',
      );
      setDeleteTarget(null);
      setDeleteNotesAndQuizzes(false);
      await refreshLibrary();
    } catch {
      const err = buildAppError('PERMISSION_DENIED', uiLanguage);
      setUploadError(err);
      recordError(err);
    } finally {
      setDeleting(false);
    }
  };

  const handleResendVerification = async () => {
    if (!user) return;
    setSendingVerify(true);
    try {
      await sendEmailVerification(user);
      pushToast('Verification email sent. Refresh after verifying.', 'info');
    } catch {
      pushToast('Could not send verification email right now.', 'error');
    } finally {
      setSendingVerify(false);
    }
  };

  const handleRetryUpload = () => {
    if (uploadError?.code === 'E-UPLOAD-006' && pendingFile) {
      void startUpload(pendingFile, pendingResumeRecord);
      return;
    }
    setUploadError(null);
    setDuplicateMaterialId(null);
    setShowDropzone(true);
  };

  const showDropzoneCard =
    !loadingLibrary &&
    !uploading &&
    !uploadError &&
    (materials.length === 0 || showDropzone);

  if (collapsed && !loadingLibrary && !uploading && !uploadError && !showDropzone && materials.length > 0) {
    return null;
  }

  return (
    <div className="flex flex-col gap-lg">
      {user && !user.emailVerified && (
        <div
          role="status"
          className="rounded-xl bg-surface-container border border-secondary px-lg py-md flex flex-wrap items-center justify-between gap-md"
        >
          <p className="text-body-sm text-on-surface">
            Please verify your email address before uploading study materials.
          </p>
          <button
            type="button"
            disabled={sendingVerify}
            onClick={() => void handleResendVerification()}
            className="min-h-[44px] rounded-full bg-primary text-on-primary px-lg py-xs font-label text-label-sm disabled:opacity-60"
          >
            {sendingVerify ? 'Sending...' : 'Resend verification email'}
          </button>
        </div>
      )}

      {loadingLibrary && <Loader label="Loading your Study Material library..." />}

      {/* Stitch NotesMakerLoading pipeline card */}
      {uploading && uploadProgress && (
        <section className="py-md flex items-center justify-center">
          <div className="w-full max-w-xl bg-primary text-on-primary rounded-xl p-2xl flex flex-col items-center text-center gap-xl shadow-sm">
            <div className="flex items-center justify-center" aria-hidden="true">
              <div className="bubble-anim-left w-16 h-16 rounded-full rounded-br-sm bg-secondary opacity-95 -mr-3" />
              <div className="bubble-anim-right w-16 h-16 rounded-full rounded-bl-sm bg-accent opacity-95 -ml-3" />
            </div>

            <div className="flex flex-col gap-xs">
              <h2 className="font-headline text-headline-md text-on-primary">
                Preparing your study material...
              </h2>
              <p className="text-body-sm text-on-dark-muted">
                {pendingFile?.name || 'Your uploaded document'}
              </p>
              <p className="font-label text-label-lg text-accent tabular-nums">
                Pages read: {uploadProgress.pagesRead} of {uploadProgress.totalPages}
              </p>
            </div>

            <ProgressSteps
              currentStep={stageToStepNumber(uploadProgress.stage)}
              totalSteps={PIPELINE_STAGES.length}
              labelPrefix="Stage"
              steps={PIPELINE_STAGES}
              variant="dark"
            />

            <p className="text-body-sm text-on-dark-muted">
              Only extracted text is saved; your original file is not kept.
            </p>
          </div>
        </section>
      )}

      {/* Stitch NotesMakerError state */}
      {!uploading && uploadError && (
        <section className="flex flex-col gap-md">
          <ErrorBox
            error={uploadError}
            onRetry={handleRetryUpload}
            retryLabel={
              uploadError.code === 'E-UPLOAD-006' && pendingFile
                ? `Try again (resume from page ${(pendingResumeRecord?.lastProcessedPage || 0) + 1})`
                : 'Try again'
            }
          />
          {duplicateMaterialId && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => {
                  const found = materials.find((m) => m.id === duplicateMaterialId);
                  if (found) {
                    void handleSetActive(found);
                  }
                  setUploadError(null);
                  setDuplicateMaterialId(null);
                  setShowDropzone(false);
                }}
                className="min-h-[44px] rounded-full bg-accent text-on-accent px-xl py-sm font-label text-label-lg"
              >
                Open existing material
              </button>
            </div>
          )}
        </section>
      )}

      {/* Stitch NotesMakerEmpty Dropzone */}
      {showDropzoneCard && (
        <section className="py-md flex flex-col items-center justify-center gap-md">
          <div className="w-full max-w-2xl flex flex-wrap items-center justify-between gap-sm">
            <label htmlFor="material-subject-select" className="font-label text-label-sm text-on-surface-variant">
              Subject for this file
            </label>
            <div className="flex items-center gap-sm">
              <select
                id="material-subject-select"
                value={selectedSubject}
                onChange={(e) => setSelectedSubject(e.target.value)}
                className="min-h-[44px] rounded-full border border-surface-variant bg-surface-container px-md py-xs font-label text-label-sm text-on-surface focus:border-primary focus:outline-none"
              >
                {subjectOptions.map((subj) => (
                  <option key={subj} value={subj}>
                    {subj}
                  </option>
                ))}
              </select>
              {materials.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowDropzone(false)}
                  className="min-h-[44px] rounded-full border border-surface-variant bg-surface-container px-md py-xs font-label text-label-sm text-on-surface-variant hover:border-primary"
                >
                  Back to library
                </button>
              )}
            </div>
          </div>

          <div
            onDragEnter={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              setIsDragging(false);
            }}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            aria-label="Upload study material dropzone"
            className={`w-full max-w-2xl border-2 border-dashed rounded-xl p-2xl flex flex-col items-center justify-center text-center gap-lg shadow-sm cursor-pointer transition-colors duration-micro ease-micro ${
              isDragging
                ? 'border-primary bg-secondary/15'
                : 'border-secondary bg-surface-container hover:border-primary'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.docx,.pptx,.txt"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                handleFileSelected(file);
              }}
              className="sr-only"
            />
            <div className="w-16 h-16 rounded-full bg-surface text-primary inline-flex items-center justify-center">
              <span className="material-symbols-outlined text-headline-lg" aria-hidden="true">
                upload_file
              </span>
            </div>
            <div className="flex flex-col gap-xs">
              <h2 className="font-headline text-headline-md text-on-surface">
                Drop PDF, DOCX, PPTX or TXT here
              </h2>
              <p className="text-body-md text-on-surface-variant">
                Max {MAX_FILE_MB} MB, up to {MAX_PAGES} pages · {materials.length} / {MAX_MATERIALS} saved
              </p>
              <p className="text-body-sm text-on-surface-variant">
                Only extracted text is saved; your original file is not kept.
              </p>
            </div>
            <span className="min-h-[44px] inline-flex items-center justify-center gap-sm rounded-full bg-primary text-on-primary px-xl py-sm font-label text-label-lg">
              <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                upload_file
              </span>
              <span>Choose study file</span>
            </span>
          </div>
        </section>
      )}

      {/* Active Material Bar & Library Switcher */}
      {!loadingLibrary && !uploading && materials.length > 0 && (
        <section className="bg-surface-container border border-surface-variant rounded-xl p-lg shadow-sm flex flex-col gap-md">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-md">
            <div className="flex items-center gap-sm min-w-0">
              <span className="w-11 h-11 rounded-full bg-secondary text-on-secondary inline-flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
                  {activeMaterial ? 'description' : 'upload_file'}
                </span>
              </span>
              <div className="flex flex-col min-w-0">
                <span className="font-label text-label-sm text-on-surface-variant tracking-wider">
                  ACTIVE STUDY MATERIAL ({materials.length}/{MAX_MATERIALS})
                </span>
                {activeMaterial ? (
                  <div className="flex flex-wrap items-center gap-x-md gap-y-xs">
                    <span className="font-headline text-title-md text-on-surface truncate">
                      {activeMaterial.title}
                    </span>
                    <span className="text-body-sm text-on-surface-variant tabular-nums">
                      {activeMaterial.subject} · {activeMaterial.fileType.toUpperCase()} · Pages read:{' '}
                      {activeMaterial.pagesRead} of {activeMaterial.totalPages} · {activeMaterial.chunkCount} chunks
                    </span>
                  </div>
                ) : (
                  <span className="text-body-sm text-on-surface-variant">
                    No ready material active yet. Resume or upload a file.
                  </span>
                )}
                {activeMaterial && activeMaterial.unreadablePages.length > 0 && (
                  <p className="text-body-sm text-on-surface-variant">
                    Unreadable blank/scanned pages skipped: {activeMaterial.unreadablePages.join(', ')}
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-sm shrink-0">
              <button
                type="button"
                onClick={() => {
                  if (materials.length >= MAX_MATERIALS) {
                    const limitErr = buildAppError('E-UPLOAD-007', uiLanguage);
                    setUploadError(limitErr);
                    recordError(limitErr);
                    return;
                  }
                  setUploadError(null);
                  setShowDropzone((prev) => !prev);
                }}
                className="min-h-[44px] inline-flex items-center justify-center gap-xs rounded-full bg-primary text-on-primary px-lg py-xs font-label text-label-lg"
              >
                <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                  add
                </span>
                <span>Upload new file</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-sm pt-xs border-t border-surface-variant">
            {materials.map((mat) => {
              const isActive = activeMaterial?.id === mat.id;
              const isInterrupted = mat.status !== 'ready';
              return (
                <div
                  key={mat.id}
                  className={`rounded-lg border p-md flex items-center justify-between gap-sm ${
                    isActive
                      ? 'border-primary bg-surface'
                      : 'border-surface-variant bg-surface-container'
                  }`}
                >
                  <div className="flex flex-col min-w-0 gap-xs">
                    <div className="flex items-center gap-xs flex-wrap">
                      <span className="font-label text-label-lg text-on-surface truncate">
                        {mat.title}
                      </span>
                      {isActive && (
                        <span className="rounded-full bg-accent text-on-accent px-sm py-xs font-label text-label-sm">
                          Active
                        </span>
                      )}
                      {isInterrupted && (
                        <span className="rounded-full bg-error/10 text-error px-sm py-xs font-label text-label-sm">
                          Paused ({mat.lastProcessedPage}/{mat.totalPages} pp)
                        </span>
                      )}
                    </div>
                    <span className="text-body-sm text-on-surface-variant tabular-nums">
                      {mat.subject} · {mat.fileType.toUpperCase()} · Pages read: {mat.pagesRead} of{' '}
                      {mat.totalPages}
                    </span>
                  </div>

                  <div className="flex items-center gap-xs shrink-0">
                    {!isActive && mat.status === 'ready' && (
                      <button
                        type="button"
                        onClick={() => void handleSetActive(mat)}
                        className="min-h-[44px] rounded-full border border-surface-variant bg-surface-container px-md py-xs font-label text-label-sm text-on-surface hover:border-primary"
                      >
                        Set active
                      </button>
                    )}
                    {isInterrupted && (
                      <button
                        type="button"
                        onClick={() => {
                          if (pendingFile && pendingFile.name === mat.fileName) {
                            void startUpload(pendingFile, mat);
                          } else {
                            setPendingResumeRecord(mat);
                            setShowDropzone(true);
                            pushToast(`Select "${mat.fileName}" to resume from page ${mat.lastProcessedPage + 1}.`, 'info');
                          }
                        }}
                        className="min-h-[44px] rounded-full bg-secondary text-on-secondary px-md py-xs font-label text-label-sm"
                      >
                        Resume
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setDeleteTarget(mat);
                        setDeleteNotesAndQuizzes(false);
                      }}
                      aria-label={`Delete ${mat.title}`}
                      className="min-h-[44px] min-w-[44px] rounded-full border border-surface-variant text-error inline-flex items-center justify-center hover:border-error"
                    >
                      <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                        delete_outline
                      </span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Delete Material Confirmation Dialog with Notes & Quizzes option */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => {
          if (!deleting) setDeleteTarget(null);
        }}
        title="Delete study material?"
      >
        <div className="flex flex-col gap-md">
          <p className="text-body-sm text-on-surface-variant">
            This permanently deletes <strong className="text-on-surface">{deleteTarget?.title}</strong> and
            all indexed search chunks from your library.
          </p>

          <label className="min-h-[44px] flex items-center gap-sm rounded-lg border border-surface-variant bg-surface px-md py-sm cursor-pointer">
            <input
              type="checkbox"
              checked={deleteNotesAndQuizzes}
              onChange={(e) => setDeleteNotesAndQuizzes(e.target.checked)}
              className="w-5 h-5 rounded border-surface-variant text-primary focus:ring-primary"
            />
            <span className="text-body-sm text-on-surface">
              Also delete notes and quizzes created from this material
            </span>
          </label>

          <div className="flex items-center justify-end gap-sm pt-xs">
            <button
              type="button"
              disabled={deleting}
              onClick={() => setDeleteTarget(null)}
              className="min-h-[44px] rounded-full border border-surface-variant bg-surface-container px-lg py-sm font-label text-label-lg text-on-surface hover:border-primary"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={() => void handleConfirmDelete()}
              className="min-h-[44px] rounded-full bg-error text-on-error px-lg py-sm font-label text-label-lg disabled:opacity-60"
            >
              {deleting ? 'Deleting...' : 'Delete material'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
