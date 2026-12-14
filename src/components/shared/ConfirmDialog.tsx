import { useLanguage } from '../../contexts/LanguageContext';
import { Modal } from './Modal';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const { t } = useLanguage();

  return (
    <Modal open={open} onClose={onCancel} title={title}>
      <p className="text-body-sm text-on-surface-variant">{message}</p>
      <div className="flex items-center justify-end gap-sm pt-sm">
        <button
          type="button"
          onClick={onCancel}
          className="min-h-[44px] rounded-full border border-surface-variant bg-surface-container px-lg py-sm font-label text-label-lg text-on-surface hover:border-primary"
        >
          {t.common.cancel}
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className="min-h-[44px] rounded-full bg-primary text-on-primary px-lg py-sm font-label text-label-lg hover:scale-[1.02] active:scale-[0.98]"
        >
          {confirmLabel || t.common.confirm}
        </button>
      </div>
    </Modal>
  );
}
