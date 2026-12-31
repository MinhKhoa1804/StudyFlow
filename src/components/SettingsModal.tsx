import { FormEvent, useEffect, useRef, useState } from 'react';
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
import {
  AiModelInfo,
  AiProviderId,
  AppSettings,
  SaveSettingsInput,
} from '../types/studyflow';
import { AI_PROVIDER_INFO, AI_PROVIDER_ORDER } from '../utils/aiProviders';

interface SettingsModalProps {
  isOpen: boolean;
  settings: AppSettings;
  onClose: () => void;
  /** Lưu lần lượt từng mục; mục cuối quyết định hãng AI đang dùng. */
  onSave: (changes: SaveSettingsInput[]) => Promise<void>;
}

type TestState =
  | { status: 'idle' }
  | { status: 'testing' }
  | { status: 'done'; ok: boolean; message: string };

/** Những gì đang nhập dở của từng hãng (đổi qua lại giữa các hãng không bị mất). */
type Drafts = Partial<Record<AiProviderId, { apiKey?: string; model?: string }>>;

export function SettingsModal({ isOpen, settings, onClose, onSave }: SettingsModalProps) {
  const [provider, setProvider] = useState<AiProviderId>(settings.aiProvider);
  const [drafts, setDrafts] = useState<Drafts>({});
  const [models, setModels] = useState<Partial<Record<AiProviderId, AiModelInfo[]>>>({});
  const [showKey, setShowKey] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [testState, setTestState] = useState<TestState>({ status: 'idle' });
  /** Bỏ kết quả kiểm tra cũ khi đã đổi sang hãng khác hoặc sửa khóa. */
  const requestRef = useRef(0);

  const info = AI_PROVIDER_INFO[provider];
  const saved = settings.providers[provider];
  const apiKey = drafts[provider]?.apiKey ?? '';
  const model = drafts[provider]?.model ?? saved.model;

  const checkKey = async (target: AiProviderId, typedKey: string) => {
    if (!window.studyflow) return;
    const requestId = ++requestRef.current;
    setTestState({ status: 'testing' });
    let result: { ok: boolean; message: string };
    try {
      const check = await window.studyflow.settings.checkKey(target, typedKey || undefined);
      if (check.models.length > 0) setModels((prev) => ({ ...prev, [target]: check.models }));
      result = check;
    } catch {
      result = { ok: false, message: 'Không kiểm tra được. Bạn xem lại kết nối mạng nhé.' };
    }
    if (requestId === requestRef.current) setTestState({ status: 'done', ...result });
  };

  const openProvider = (target: AiProviderId) => {
    requestRef.current += 1;
    setProvider(target);
    setShowKey(false);
    setTestState({ status: 'idle' });
    // Đã có khóa → tải luôn danh sách model mới nhất từ hãng
    if (settings.providers[target].hasApiKey && !drafts[target]?.apiKey) void checkKey(target, '');
  };

  useEffect(() => {
    if (!isOpen) return;
    setDrafts({});
    openProvider(settings.aiProvider);
  }, [isOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSaving) onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, isSaving, onClose]);

  if (!isOpen) return null;

  const updateDraft = (patch: { apiKey?: string; model?: string }) =>
    setDrafts((prev) => ({ ...prev, [provider]: { ...prev[provider], ...patch } }));

  const runSave = async (changes: SaveSettingsInput[]): Promise<boolean> => {
    setIsSaving(true);
    try {
      await onSave(changes);
      return true;
    } catch {
      return false; // Lỗi đã được báo bằng thông báo ở góc màn hình
    } finally {
      setIsSaving(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const toChange = (id: AiProviderId): SaveSettingsInput => ({
      aiProvider: id,
      // Để trống = giữ nguyên khóa đã lưu
      apiKey: drafts[id]?.apiKey?.trim() || undefined,
      model: drafts[id]?.model,
    });
    const others = AI_PROVIDER_ORDER.filter((id) => id !== provider && drafts[id]);
    if (await runSave([...others, provider].map(toChange))) onClose();
  };

  const handleClearKey = async () => {
    const isDone = await runSave([
      { aiProvider: provider, clearApiKey: true },
      { aiProvider: settings.aiProvider },
    ]);
    if (!isDone) return;
    requestRef.current += 1;
    updateDraft({ apiKey: '' });
    setModels((prev) => ({ ...prev, [provider]: undefined }));
    setTestState({ status: 'idle' });
  };

  const modelList = models[provider] ?? [];
  const groups = [...new Set(modelList.map((m) => m.group ?? ''))];
  const isKnownModel = model === 'auto' || modelList.some((m) => m.id === model);
  const autoLabel = modelList[0]
    ? `Tự động (khuyên dùng): ${modelList[0].label}`
    : 'Tự động chọn model phù hợp nhất (khuyên dùng)';

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="modal-card is-settings">
        <div className="modal-header">
          <div className="modal-title-row">
            <KeyRound size={17} />
            <h2>Cài đặt Trợ lý AI</h2>
          </div>
          <button type="button" className="modal-close-btn" onClick={onClose} aria-label="Đóng">
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="modal-form">
          <div className="provider-grid" role="radiogroup" aria-label="Chọn hãng AI">
            {AI_PROVIDER_ORDER.map((id) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={provider === id}
                className={`provider-card ${provider === id ? 'is-active' : ''}`}
                onClick={() => openProvider(id)}
              >
                <strong>
                  {AI_PROVIDER_INFO[id].name}
                  {settings.providers[id].hasApiKey && (
                    <CheckCircle2 size={13} aria-label="Đã có khóa" />
                  )}
                </strong>
                <span>{AI_PROVIDER_INFO[id].tag}</span>
              </button>
            ))}
          </div>
          <p className="provider-note">{info.note}</p>

          {saved.hasApiKey ? (
            <div className="saved-key-status">
              <CheckCircle2 size={15} />
              <span>
                {saved.keySource === 'env'
                  ? `Đang dùng khóa từ file .env.local (${saved.maskedApiKey}).`
                  : `Đã lưu khóa ${info.name} trên máy (${saved.maskedApiKey}).`}
              </span>
              {saved.keySource === 'saved' && (
                <button
                  type="button"
                  className="inline-danger-btn"
                  onClick={() => void handleClearKey()}
                  disabled={isSaving}
                  title={`Xóa khóa ${info.name} đã lưu`}
                >
                  <Trash2 size={13} />
                  <span>Xóa</span>
                </button>
              )}
            </div>
          ) : (
            <div className="settings-steps">
              <strong>3 bước lấy khóa {info.name}:</strong>
              <ol>
                <li>
                  Bấm{' '}
                  <button
                    type="button"
                    className="link-btn is-inline"
                    onClick={() => void window.studyflow?.openExternal(info.keyUrl)}
                  >
                    mở trang {info.keySite} <ExternalLink size={12} />
                  </button>{' '}
                  và đăng nhập.
                </li>
                <li>
                  Chọn <em>{info.createKeyLabel}</em> rồi bấm <em>Copy</em>.
                </li>
                <li>Dán vào ô bên dưới và bấm “Lưu cài đặt”.</li>
              </ol>
            </div>
          )}

          <label className="field-label">
            <span>
              {saved.hasApiKey
                ? 'Đổi sang khóa mới (để trống nếu giữ khóa cũ)'
                : `API Key của ${info.name}`}
            </span>
            <div className="input-with-eye">
              <input
                type={showKey ? 'text' : 'password'}
                className="text-input"
                placeholder={saved.hasApiKey ? 'Dán khóa mới nếu muốn thay...' : info.keyPlaceholder}
                value={apiKey}
                onChange={(e) => {
                  requestRef.current += 1;
                  updateDraft({ apiKey: e.target.value });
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
              onClick={() => void checkKey(provider, apiKey.trim())}
              disabled={(!apiKey.trim() && !saved.hasApiKey) || testState.status === 'testing'}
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
            <span>Model AI sử dụng</span>
            <select
              className="text-input"
              value={model}
              onChange={(e) => updateDraft({ model: e.target.value })}
            >
              <option value="auto">{autoLabel}</option>
              {!isKnownModel && <option value={model}>{model}</option>}
              {groups.map((group) => {
                const options = modelList
                  .filter((m) => (m.group ?? '') === group)
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ));
                return group ? (
                  <optgroup key={group} label={group}>
                    {options}
                  </optgroup>
                ) : (
                  options
                );
              })}
            </select>
            {modelList.length === 0 && (
              <small className="field-hint">
                Nhập khóa rồi bấm “Kiểm tra Key” để xem các model mới nhất của {info.name}.
              </small>
            )}
          </label>

          <div className="settings-help-box">
            Khóa được Windows mã hóa và chỉ lưu trên máy này. StudyFlow chỉ gửi câu hỏi và
            phần tài liệu liên quan tới {info.name} khi bạn bấm “Hỏi AI”.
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
