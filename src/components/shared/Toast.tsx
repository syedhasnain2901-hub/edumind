import { useAppStore } from '../../store/AppStoreContext';

export function ToastContainer() {
  const { toasts, dismissToast } = useAppStore();
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed top-4 right-4 z-[70] flex flex-col gap-sm max-w-sm w-[calc(100%-2rem)]"
    >
      {toasts.map((toast) => {
        const bg =
          toast.tone === 'error'
            ? 'bg-error text-on-error'
            : toast.tone === 'info'
              ? 'bg-primary text-on-primary'
              : 'bg-accent text-on-accent';
        return (
          <div
            key={toast.id}
            className={`modal-pop rounded-full px-lg py-sm shadow-lg flex items-center justify-between gap-md ${bg}`}
          >
            <span className="font-label text-label-lg">{toast.message}</span>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label="Dismiss notification"
              className="w-8 h-8 rounded-full inline-flex items-center justify-center hover:bg-black/10 shrink-0"
            >
              <span className="material-symbols-outlined text-title-md" aria-hidden="true">
                close
              </span>
            </button>
          </div>
        );
      })}
    </div>
  );
}
