import { FormEvent, useEffect, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  ShieldCheck,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { AppSettings, SaveSettingsInput } from '../types/studyflow';

const MODEL_OPTIONS = [
  { value: 'auto', label: 'Tự động chọn model tốt nhất (Khuyên dùng)' },
  { value: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (nhanh)' },
  { value: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro (kỹ hơn, chậm hơn)' },
  { value: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite (siêu nhanh)' },
];

const AI_STUDIO_URL = 'https://aistudio.google.com/app/apikey';

interface SettingsModalProps {
  isOpen: boolean;
  settings: AppSettings;
  onClose: () => void;
  onSave: (settings: SaveSettingsInput) => Promise<void>;
}

type TestState =
  | { status: 'idle' }
  | { status: 'testing' }
  | { status: 'done'; ok: boolean; message: string };

export function SettingsModal({
  isOpen,
  settings,
  onClose,
  onSave,
}: SettingsModalProps) {
  const [apiKey, setApiKey] = useState('');
  const [model, setModel] = useState(settings.geminiModel);
  const [showKey, setShowKey] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [testState, setTestState] = useState<TestState>({ status: 'idle' });

  useEffect(() => {
    if (!isOpen) return;
    setApiKey('');
    setModel(settings.geminiModel || 'auto');
    setShowKey(false);
    setTestState({ status: 'idle' });
  }, [isOpen, settings.geminiModel]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, isSaving, onClose]);

  if (!isOpen) return null;

  const modelOptions = MODEL_OPTIONS.some((opt) => opt.value === model)
    ? MODEL_OPTIONS
    : [...MODEL_OPTIONS, { value: model, label: model }];

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      await onSave({
        // Để trống = giữ nguyên key đã lưu
        geminiApiKey: apiKey.trim() || undefined,
        geminiModel: model,
      });
      onClose();
    } catch {
      // Lỗi đã được báo bằng thông báo ở góc màn hình
    } finally {
      setIsSaving(false);
    }
  };

  const handleTestKey = async () => {
    if (!window.studyflow) return;
    setTestState({ status: 'testing' });
    try {
      const result = await window.studyflow.settings.testKey(apiKey.trim() || undefined);
      setTestState({ status: 'done', ok: result.ok, message: result.message });
    } catch {
      setTestState({
        status: 'done',
        ok: false,
        message: 'Không kiểm tra được. Bạn xem lại kết nối mạng nhé.',
      });
    }
  };

  const handleClearKey = async () => {
    setIsSaving(true);
    try {
      await onSave({ clearApiKey: true });
      setApiKey('');
      setTestState({ status: 'idle' });
    } catch {
      // Lỗi đã được báo bằng thông báo ở góc màn hình
    } finally {
      setIsSaving(false);
    }
  };

  const canTest = Boolean(apiKey.trim()) || settings.hasApiKey;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="modal-card">
        <div className="modal-header">
          <div className="modal-title-row">
            <KeyRound size={17} />
            <h2>Cài đặt Trợ lý AI (Gemini)</h2>
          </div>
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
          {settings.hasApiKey ? (
            <div className="saved-key-status">
              <CheckCircle2 size={15} />
              <span>
                {settings.keySource === 'env'
                  ? `Đang dùng khóa từ file .env.local (${settings.maskedApiKey}).`
                  : `Đã lưu khóa an toàn trên máy (${settings.maskedApiKey}). Không cần nhập lại mỗi lần mở app.`}
              </span>
              {settings.keySource === 'saved' && (
                <button
                  type="button"
                  className="inline-danger-btn"
                  onClick={() => void handleClearKey()}
                  disabled={isSaving}
                  title="Xóa khóa API đã lưu"
                >
                  <Trash2 size={13} />
                  <span>Xóa</span>
                </button>
              )}
            </div>
          ) : (
            <div className="settings-steps">
              <strong>3 bước lấy khóa miễn phí:</strong>
              <ol>
                <li>
                  Bấm{' '}
                  <button
                    type="button"
                    className="link-btn is-inline"
                    onClick={() => void window.studyflow?.openExternal(AI_STUDIO_URL)}
                  >
                    mở trang Google AI Studio <ExternalLink size={12} />
                  </button>{' '}
                  và đăng nhập Gmail.
                </li>
                <li>
                  Chọn <em>Create API key</em> rồi bấm <em>Copy</em>.
                </li>
                <li>Dán vào ô bên dưới và bấm “Lưu cài đặt”.</li>
              </ol>
            </div>
          )}

          <label className="field-label">
            <span>
              {settings.hasApiKey ? 'Đổi sang khóa mới (để trống nếu giữ khóa cũ)' : 'Gemini API Key'}
            </span>
            <div className="input-with-eye">
              <input
                type={showKey ? 'text' : 'password'}
                className="text-input"
                placeholder={settings.hasApiKey ? 'Dán khóa mới nếu muốn thay...' : 'Dán khóa API vào đây (thường bắt đầu bằng AIza...)'}
                value={apiKey}
                onChange={(e) => {
                  setApiKey(e.target.value);
                  setTestState({ status: 'idle' });
                }}
                autoFocus
                spellCheck={false}
                autoComplete="off"
              />
              <button
                type="button"
                className="eye-toggle-btn"
                onClick={() => setShowKey((prev) => !prev)}
                title={showKey ? 'Ẩn khóa API' : 'Hiện khóa API'}
              >
                {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </label>

          <div className="test-key-row">
            <button
              type="button"
              className="secondary-btn with-icon"
              onClick={() => void handleTestKey()}
              disabled={!canTest || testState.status === 'testing'}
            >
              {testState.status === 'testing' ? (
                <Loader2 size={14} className="spin" />
              ) : (
                <ShieldCheck size={14} />
              )}
              <span>{testState.status === 'testing' ? 'Đang kiểm tra...' : 'Kiểm tra Key'}</span>
            </button>
            {testState.status === 'done' && (
              <span className={`test-key-result ${testState.ok ? 'is-ok' : 'is-bad'}`}>
                {testState.ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                <span>{testState.message}</span>
              </span>
            )}
          </div>

          <label className="field-label">
            <span>Mẫu AI sử dụng</span>
            <select
              className="text-input"
              value={model}
              onChange={(e) => setModel(e.target.value)}
            >
              {modelOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>

          <div className="settings-help-box">
            Khóa được Windows mã hóa và chỉ lưu trên máy này. StudyFlow chỉ gửi câu hỏi
            và đoạn tài liệu liên quan tới Google Gemini khi bạn bấm “Hỏi AI”.
          </div>

          <div className="modal-actions">
            <button type="button" className="secondary-btn" onClick={onClose}>
              Hủy
            </button>
            <button type="submit" className="primary-btn" disabled={isSaving}>
              {isSaving ? 'Đang lưu...' : 'Lưu cài đặt'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
