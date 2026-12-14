import { useLanguage } from '../../contexts/LanguageContext';
import { useAppStore } from '../../store/AppStoreContext';
import { Modal } from './Modal';

export function ComingSoonModal() {
  const { comingSoon, closeComingSoon } = useAppStore();
  const { t } = useLanguage();

  return (
    <Modal
      open={comingSoon.open}
      onClose={closeComingSoon}
      title={
        comingSoon.featureName
          ? `${comingSoon.featureName} — ${t.common.comingSoonTitle}`
          : t.common.comingSoonTitle
      }
    >
      <div className="flex flex-col gap-md">
        <div className="rounded-lg bg-surface p-md flex items-start gap-md">
          <span className="w-10 h-10 rounded-full bg-accent text-on-accent inline-flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-title-lg" aria-hidden="true">
              construction
            </span>
          </span>
          <p className="text-body-sm text-on-surface-variant">{t.common.comingSoonBody}</p>
        </div>
        <div className="flex justify-end">
          <button
            type="button"
            onClick={closeComingSoon}
            className="min-h-[44px] rounded-full bg-primary text-on-primary px-xl py-sm font-label text-label-lg hover:scale-[1.02] active:scale-[0.98]"
          >
            {t.common.close}
          </button>
        </div>
      </div>
    </Modal>
  );
}
