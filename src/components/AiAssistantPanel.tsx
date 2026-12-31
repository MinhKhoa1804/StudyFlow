import { FormEvent, KeyboardEvent, useCallback, useEffect, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  BookCheck,
  Copy,
  Eraser,
  FileSearch,
  KeyRound,
  Loader2,
  NotebookPen,
  SendHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { AiCitation, ChatMessage } from '../types/studyflow';
import { formatAnswerAsMarkdown } from '../utils/formatAnswer';

interface AiAssistantPanelProps {
  sessionKey: string;
  /** Tên tài liệu khi đang ở phiên riêng; null = phiên chung của cả môn. */
  focusDocName: string | null;
  subjectName: string;
  documentCount: number;
  aiProviderName: string;
  hasApiKey: boolean;
  messages: ChatMessage[];
  isAsking: boolean;
  onAsk: (question: string) => Promise<void>;
  onClearChat: () => Promise<void>;
  onOpenSettings: () => void;
  onOpenCitation: (citation: AiCitation) => void;
  onSaveToNote: (message: ChatMessage) => Promise<void>;
  onNotify: (text: string) => void;
}

const SUGGESTIONS_WITH_DOCS = [
  'Tóm tắt các ý chính trong tài liệu',
  'Giải thích các khái niệm quan trọng nhất',
  'Tạo 5 câu hỏi ôn tập kèm đáp án',
  'Những công thức / định nghĩa cần nhớ?',
];

const SUGGESTIONS_NO_DOCS = [
  'Môn này thường học những chương nào?',
  'Gợi ý cách ôn tập môn này hiệu quả',
];

/**
 * Câu đang gõ dở và lỗi của từng phiên. Đổi tài liệu / đổi tab thì khung này được tạo lại,
 * nên giữ ở ngoài để quay lại vẫn còn.
 */
const sessionDrafts = new Map<string, { question: string; errorText: string | null }>();

function stripIpcPrefix(message: string): string {
  return message.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '');
}

export function AiAssistantPanel({
  sessionKey,
  focusDocName,
  subjectName,
  documentCount,
  aiProviderName,
  hasApiKey,
  messages,
  isAsking,
  onAsk,
  onClearChat,
  onOpenSettings,
  onOpenCitation,
  onSaveToNote,
  onNotify,
}: AiAssistantPanelProps) {
  const [question, setQuestionState] = useState(
    () => sessionDrafts.get(sessionKey)?.question ?? ''
  );
  const [errorText, setErrorTextState] = useState<string | null>(
    () => sessionDrafts.get(sessionKey)?.errorText ?? null
  );
  const saveDraft = (patch: Partial<{ question: string; errorText: string | null }>) => {
    const current = sessionDrafts.get(sessionKey) ?? { question: '', errorText: null };
    sessionDrafts.set(sessionKey, { ...current, ...patch });
  };
  const setQuestion = (value: string) => {
    saveDraft({ question: value });
    setQuestionState(value);
  };
  const setErrorText = (value: string | null) => {
    saveDraft({ errorText: value });
    setErrorTextState(value);
  };
  // Rời phiên rồi quay lại trong lúc chờ AI: lấy lại câu hỏi / lỗi mà lượt hỏi cũ để lại
  useEffect(() => {
    if (isAsking) return;
    const timer = window.setTimeout(() => {
      const draft = sessionDrafts.get(sessionKey);
      setQuestionState(draft?.question ?? '');
      setErrorTextState(draft?.errorText ?? null);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [isAsking, sessionKey]);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, isAsking]);

  // Tự giãn chiều cao ô nhập theo nội dung (tối đa ~5 dòng)
  const fitInputHeight = useCallback(() => {
    const el = inputRef.current;
    if (!el || el.offsetWidth === 0) return;
    el.style.height = 'auto';
    // + viền trên/dưới để không hiện thanh cuộn thừa
    const border = el.offsetHeight - el.clientHeight;
    el.style.height = `${Math.min(el.scrollHeight + border, 120)}px`;
  }, []);

  useEffect(fitInputHeight, [question, focusDocName, fitInputHeight]);

  // Khung rộng ra / hẹp lại thì chữ xuống dòng khác đi → tính lại chiều cao
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    let lastWidth = el.offsetWidth;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (el.offsetWidth === lastWidth) return;
      lastWidth = el.offsetWidth;
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(fitInputHeight);
    });
    observer.observe(el);
    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [fitInputHeight]);

  const submitQuestion = async (raw: string) => {
    const clean = raw.trim();
    if (!clean || isAsking) return;
    if (!hasApiKey) {
      setErrorText(`Bạn cần nhập API Key của ${aiProviderName} trước khi hỏi AI.`);
      onOpenSettings();
      return;
    }

    setErrorText(null);
    setQuestion('');
    try {
      await onAsk(clean);
    } catch (err) {
      setQuestion(clean);
      const rawMsg = err instanceof Error ? err.message : 'Có lỗi khi hỏi AI.';
      setErrorText(stripIpcPrefix(rawMsg));
    } finally {
      window.requestAnimationFrame(() => inputRef.current?.focus());
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitQuestion(question);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter để gửi, Shift + Enter để xuống dòng
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submitQuestion(question);
    }
  };

  const handleCopy = async (msg: ChatMessage) => {
    try {
      await navigator.clipboard.writeText(formatAnswerAsMarkdown(msg));
      onNotify('Đã sao chép câu trả lời.');
    } catch {
      onNotify('Không sao chép được, bạn thử lại nhé.');
    }
  };

  const suggestions = documentCount > 0 ? SUGGESTIONS_WITH_DOCS : SUGGESTIONS_NO_DOCS;

  return (
    <div className="ai-panel-body">
      {!hasApiKey && (
        <div className="api-key-banner">
          <div>
            <strong>Chưa có API Key của {aiProviderName}.</strong> Bạn cần khóa API để Trợ
            lý AI đọc tài liệu và trả lời (Gemini và OpenRouter có loại miễn phí).
          </div>
          <button type="button" className="primary-btn" onClick={onOpenSettings}>
            <KeyRound size={14} />
            <span>Nhập Key ngay</span>
          </button>
        </div>
      )}

      <div className="ai-messages-scroll">
        {messages.length === 0 ? (
          <div className="ai-empty-state">
            <div className="empty-icon">
              <Sparkles size={24} />
            </div>
            <h3>{focusDocName ? 'Hỏi riêng tài liệu này' : `Trợ lý AI môn ${subjectName}`}</h3>
            <p>
              {focusDocName
                ? `AI chỉ đọc "${focusDocName}", câu hỏi và câu trả lời được lưu riêng cho tài liệu này. Muốn hỏi trên mọi tài liệu, bấm "Cả môn" ở phía trên.`
                : documentCount > 0
                ? `Đã sẵn sàng tra cứu trên ${documentCount} tài liệu của môn này. Câu trả lời luôn tách rõ 2 khung: "Theo tài liệu" (kèm số trang, bấm vào để mở đúng trang) và "AI giải thích thêm".`
                : 'Hãy thêm file PDF, Word, ảnh bài giảng hoặc Text vào khung tài liệu để AI tìm đúng đoạn liên quan và trích dẫn số trang. Bạn vẫn có thể hỏi chung về môn học.'}
            </p>
            <div className="suggestion-chips">
              {suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  className="suggestion-chip"
                  onClick={() => void submitQuestion(s)}
                  disabled={isAsking}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div key={msg.id} className="chat-turn">
              <div className="user-question-row">
                <div className="user-question-bubble">{msg.question}</div>
              </div>

              <div className="ai-two-boxes">
                <div
                  className={`ai-card ${
                    msg.answer.foundInDocuments ? 'is-doc-found' : 'is-doc-missing'
                  }`}
                >
                  <div className="ai-card-header">
                    <BookCheck size={14} />
                    <span>Theo tài liệu</span>
                  </div>
                  <div className="ai-card-body">
                    <Markdown remarkPlugins={[remarkGfm]}>{msg.answer.fromDocuments}</Markdown>
                  </div>

                  {msg.answer.citations.length > 0 && (
                    <div className="citation-list">
                      {msg.answer.citations.map((cit, idx) => (
                        <button
                          type="button"
                          key={`${cit.fileName}-${cit.page}-${idx}`}
                          className="citation-chip"
                          title={`${cit.quote ? `“${cit.quote}”\n` : ''}Bấm để mở tài liệu tại trang ${cit.page}`}
                          onClick={() => onOpenCitation(cit)}
                        >
                          <FileSearch size={11} />
                          {cit.fileName} • Trang {cit.page}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {msg.answer.aiExplanation && (
                  <div className="ai-card is-ai-extra">
                    <div className="ai-card-header">
                      <Sparkles size={14} />
                      <span>AI giải thích thêm</span>
                    </div>
                    <div className="ai-card-body">
                      <Markdown remarkPlugins={[remarkGfm]}>{msg.answer.aiExplanation}</Markdown>
                    </div>
                  </div>
                )}

                <div className="ai-answer-actions">
                  <button
                    type="button"
                    className="mini-text-btn"
                    onClick={() => void onSaveToNote(msg)}
                    title="Chép câu trả lời này vào cuối ghi chú đang mở"
                  >
                    <NotebookPen size={12} />
                    <span>Thêm vào ghi chú</span>
                  </button>
                  <button
                    type="button"
                    className="mini-text-btn"
                    onClick={() => void handleCopy(msg)}
                    title="Sao chép câu trả lời"
                  >
                    <Copy size={12} />
                    <span>Sao chép</span>
                  </button>
                  {msg.answer.modelLabel && (
                    <span className="answer-model" title="Model AI đã trả lời câu này và thời gian chờ">
                      {msg.answer.modelLabel}
                    </span>
                  )}
                </div>
              </div>
            </div>
          ))
        )}

        {isAsking && (
          <div className="ai-thinking-pill">
            <Loader2 size={14} className="spin" />
            <span>Đang tìm trong tài liệu và hỏi {aiProviderName}...</span>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {errorText && (
        <div className="ai-error-banner" role="alert">
          <span>{errorText}</span>
          <button
            type="button"
            className="ai-error-close"
            onClick={() => setErrorText(null)}
            aria-label="Đóng thông báo lỗi"
          >
            <X size={13} />
          </button>
        </div>
      )}

      <form onSubmit={handleSubmit} className="ai-input-bar">
        {messages.length > 0 && (
          <button
            type="button"
            className="row-icon-btn"
            title={
              focusDocName
                ? 'Xóa lịch sử hỏi đáp của tài liệu này'
                : 'Xóa lịch sử hỏi đáp chung của cả môn'
            }
            aria-label="Xóa lịch sử hỏi đáp"
            onClick={() => void onClearChat()}
          >
            <Eraser size={15} />
          </button>
        )}

        <textarea
          ref={inputRef}
          rows={1}
          className="ai-text-input"
          placeholder={
            focusDocName ? 'Hỏi về tài liệu này... (Enter để gửi)' : 'Hỏi về cả môn... (Enter để gửi)'
          }
          title="Enter để gửi · Shift + Enter để xuống dòng"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={handleKeyDown}
          disabled={isAsking}
        />

        <button
          type="submit"
          className="primary-btn ai-send-btn"
          disabled={isAsking || !question.trim()}
        >
          <SendHorizontal size={15} />
          <span>Hỏi AI</span>
        </button>
      </form>
    </div>
  );
}
