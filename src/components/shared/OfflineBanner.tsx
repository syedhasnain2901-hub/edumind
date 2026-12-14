import { useLanguage } from '../../contexts/LanguageContext';
import { useAppStore } from '../../store/AppStoreContext';

export function OfflineBanner() {
  const { isOnline } = useAppStore();
  const { t } = useLanguage();

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="w-full bg-error text-on-error px-md py-sm text-center font-label text-label-sm flex items-center justify-center gap-sm"
    >
      <span className="material-symbols-outlined text-title-md" aria-hidden="true">
        wifi_off
      </span>
      <span>{t.common.offlineBanner}</span>
    </div>
  );
}
