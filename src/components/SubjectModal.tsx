import { FormEvent, useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { Subject } from '../types/studyflow';

const COLOR_OPTIONS = [
  { label: 'Xanh Navy', value: '#163A6B' },
  { label: 'Ngọc lam', value: '#0D9488' },
  { label: 'Chàm', value: '#4F46E5' },
  { label: 'Vàng ấm', value: '#D97706' },
  { label: 'Hồng đậm', value: '#E11D48' },
  { label: 'Xanh lá', value: '#059669' },
  { label: 'Tím', value: '#7C3AED' },
  { label: 'Xám đá', value: '#475569' },
];

interface SubjectModalProps {
  isOpen: boolean;
  editingSubject: Subject | null;
  onClose: () => void;
  onSubmit: (values: { name: string; color: string; description: string }) => Promise<void>;
}

export function SubjectModal({
  isOpen,
  editingSubject,
  onClose,
  onSubmit,
}: SubjectModalProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [color, setColor] = useState(COLOR_OPTIONS[0].value);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    if (editingSubject) {
      setName(editingSubject.name);
      setDescription(editingSubject.description);
      setColor(editingSubject.color);
    } else {
      setName('');
      setDescription('');
      setColor(COLOR_OPTIONS[0].value);
    }
    setErrorText(null);
  }, [isOpen, editingSubject]);

  // Phím Esc để đóng nhanh
  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, isSubmitting, onClose]);

  if (!isOpen) return null;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setErrorText('Bạn hãy nhập tên môn học nhé.');
      return;
    }

    setIsSubmitting(true);
    setErrorText(null);
    try {
      await onSubmit({
        name: name.trim(),
        color,
        description: description.trim(),
      });
      onClose();
    } catch (err) {
      setErrorText(
        err instanceof Error ? err.message : 'Không thể lưu môn học. Vui lòng thử lại.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="modal-card">
        <div className="modal-header">
          <h2>{editingSubject ? 'Chỉnh sửa môn học' : 'Thêm môn học mới'}</h2>
          <button
            type="button"
            className="modal-close-btn"
            onClick={onClose}
            aria-label="Đóng"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="modal-form">
          <label className="field-label">
            <span>Tên môn học *</span>
            <input
              type="text"
              className="text-input"
              placeholder="Ví dụ: Kinh tế vi mô, Cơ sở dữ liệu..."
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
              maxLength={80}
            />
          </label>

          <label className="field-label">
            <span>Mô tả ngắn (không bắt buộc)</span>
            <input
              type="text"
              className="text-input"
              placeholder="Ví dụ: Học kỳ 1 - Thầy Minh"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={140}
            />
          </label>

          <div className="field-label">
            <span>Màu nhận diện</span>
            <div className="color-picker-row">
              {COLOR_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={`color-swatch ${color === option.value ? 'is-selected' : ''}`}
                  style={{ backgroundColor: option.value }}
                  title={option.label}
                  aria-label={option.label}
                  onClick={() => setColor(option.value)}
                />
              ))}
            </div>
          </div>

          {errorText && <p className="form-error">{errorText}</p>}

          <div className="modal-actions">
            <button type="button" className="secondary-btn" onClick={onClose}>
              Hủy
            </button>
            <button type="submit" className="primary-btn" disabled={isSubmitting}>
              {isSubmitting
                ? 'Đang lưu...'
                : editingSubject
                  ? 'Lưu thay đổi'
                  : 'Tạo môn học'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
