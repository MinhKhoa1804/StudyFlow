import { useEffect, useRef } from 'react';
import { AlertTriangle } from 'lucide-react';

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
}

interface ConfirmDialogProps {
  options: ConfirmOptions | null;
  onResult: (confirmed: boolean) => void;
}

/**
 * Hộp thoại xác nhận của riêng StudyFlow (thay cho window.confirm).
 * window.confirm trong Electron trên Windows hay làm ô nhập chữ mất khả năng gõ
 * sau khi đóng hộp thoại, nên ta tự làm hộp thoại này.
 */
export function ConfirmDialog({ options, onResult }: ConfirmDialogProps) {
  const confirmBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!options) return;
    confirmBtnRef.current?.focus();
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onResult(false);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [options, onResult]);

  if (!options) return null;

  return (
    <div
      className="modal-backdrop"
      role="alertdialog"
      aria-modal="true"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onResult(false);
      }}
    >
      <div className="modal-card confirm-card">
        <div className="confirm-body">
          <div className={`confirm-icon ${options.danger ? 'is-danger' : ''}`}>
            <AlertTriangle size={20} />
          </div>
          <div>
            <h2 className="confirm-title">{options.title}</h2>
            <p className="confirm-message">{options.message}</p>
          </div>
        </div>
        <div className="modal-actions confirm-actions">
          <button type="button" className="secondary-btn" onClick={() => onResult(false)}>
            Hủy
          </button>
          <button
            ref={confirmBtnRef}
            type="button"
            className={options.danger ? 'danger-btn' : 'primary-btn'}
            onClick={() => onResult(true)}
          >
            {options.confirmLabel ?? 'Đồng ý'}
          </button>
        </div>
      </div>
    </div>
  );
}
