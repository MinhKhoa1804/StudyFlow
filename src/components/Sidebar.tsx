import { Database, FolderOpen, FolderPlus, Pencil, Trash2 } from 'lucide-react';
import { Subject } from '../types/studyflow';

interface SidebarProps {
  subjects: Subject[];
  activeSubjectId: string | null;
  onSelectSubject: (subjectId: string) => void;
  onOpenCreateSubject: () => void;
  onOpenEditSubject: (subject: Subject) => void;
  onDeleteSubject: (subject: Subject) => void;
  onOpenDataFolder: () => void;
}

export function Sidebar({
  subjects,
  activeSubjectId,
  onSelectSubject,
  onOpenCreateSubject,
  onOpenEditSubject,
  onDeleteSubject,
  onOpenDataFolder,
}: SidebarProps) {
  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <span className="sidebar-title">Môn học của tôi</span>
        <button
          type="button"
          className="icon-action-btn"
          onClick={onOpenCreateSubject}
          title="Thêm môn học mới"
        >
          <FolderPlus size={16} />
          <span>Thêm môn</span>
        </button>
      </div>

      <nav className="subject-list" aria-label="Danh sách môn học">
        {subjects.length === 0 ? (
          <div className="sidebar-empty">
            <p>Chưa có môn học nào.</p>
            <button
              type="button"
              className="secondary-btn"
              onClick={onOpenCreateSubject}
            >
              + Tạo môn đầu tiên
            </button>
          </div>
        ) : (
          subjects.map((subject) => {
            const isActive = subject.id === activeSubjectId;
            return (
              <div
                key={subject.id}
                className={`subject-row ${isActive ? 'is-active' : ''}`}
              >
                <button
                  type="button"
                  className="subject-item-btn"
                  onClick={() => onSelectSubject(subject.id)}
                  onDoubleClick={() => onOpenEditSubject(subject)}
                  title={`${subject.name}${subject.description ? ` — ${subject.description}` : ''}\n(Bấm đúp để sửa)`}
                >
                  <span
                    className="subject-dot"
                    style={{ backgroundColor: subject.color }}
                  />
                  <div className="subject-meta">
                    <span className="subject-name">{subject.name}</span>
                    <span className="subject-desc">
                      {subject.description || 'Chưa có mô tả'}
                    </span>
                  </div>
                </button>

                <div className="subject-actions">
                  <button
                    type="button"
                    className="row-icon-btn"
                    title="Sửa môn học"
                    aria-label={`Sửa ${subject.name}`}
                    onClick={() => onOpenEditSubject(subject)}
                  >
                    <Pencil size={13} />
                  </button>
                  <button
                    type="button"
                    className="row-icon-btn is-danger"
                    title="Xóa môn học"
                    aria-label={`Xóa ${subject.name}`}
                    onClick={() => onDeleteSubject(subject)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </nav>

      <div className="sidebar-footer">
        <div className="status-card">
          <div className="status-title">
            <Database size={15} />
            <span>Dữ liệu lưu trên máy bạn</span>
          </div>
          <p className="status-text">
            Môn học, ghi chú và tài liệu tự động lưu. Tắt app mở lại vẫn còn nguyên.
          </p>
          <button
            type="button"
            className="link-btn"
            onClick={onOpenDataFolder}
            title="Mở thư mục chứa dữ liệu StudyFlow (để sao lưu sang USB/Drive)"
          >
            <FolderOpen size={13} />
            <span>Mở thư mục dữ liệu</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
