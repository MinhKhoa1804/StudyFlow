import { FileText, Library } from 'lucide-react';
import { StudyScope } from '../types/studyflow';

interface ScopeSwitchProps {
  scope: StudyScope;
  documentName: string;
  documentCount: number;
  subjectCount: number;
  /** Đơn vị đếm: "ghi chú" hoặc "câu hỏi". */
  unit: string;
  onChange: (scope: StudyScope) => void;
}

/** Chọn xem ghi chú / phiên hỏi AI riêng của tài liệu đang mở, hay phần chung của cả môn. */
export function ScopeSwitch({
  scope,
  documentName,
  documentCount,
  subjectCount,
  unit,
  onChange,
}: ScopeSwitchProps) {
  return (
    <div className="segmented-toggle scope-switch" role="tablist" aria-label="Phạm vi">
      <button
        type="button"
        role="tab"
        aria-selected={scope === 'document'}
        className={`seg-btn is-doc ${scope === 'document' ? 'is-active' : ''}`}
        onClick={() => onChange('document')}
        title={`Riêng tài liệu đang mở: ${documentName} (${documentCount} ${unit})`}
      >
        <FileText size={13} />
        <span className="scope-doc-name">{documentName}</span>
        {documentCount > 0 && <span className="tab-count-badge">{documentCount}</span>}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={scope === 'subject'}
        className={`seg-btn ${scope === 'subject' ? 'is-active' : ''}`}
        onClick={() => onChange('subject')}
        title={`Phần chung của cả môn (${subjectCount} ${unit})`}
      >
        <Library size={13} />
        <span>Cả môn</span>
        {subjectCount > 0 && <span className="tab-count-badge">{subjectCount}</span>}
      </button>
    </div>
  );
}
