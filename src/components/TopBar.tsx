import { Moon, PanelLeft, PanelRight, Settings, Sun } from 'lucide-react';
import { Subject, ThemeMode } from '../types/studyflow';
import { PomodoroTimer, TimerPhase } from './PomodoroTimer';

interface TopBarProps {
  activeSubject: Subject | null;
  aiProviderName: string;
  hasApiKey: boolean;
  theme: ThemeMode;
  isSidebarOpen: boolean;
  isStudyPanelDocked: boolean;
  onToggleSidebar: () => void;
  onToggleStudyPanel: () => void;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
  onPomodoroComplete: (
    finishedPhase: TimerPhase,
    durations: { focusMin: number; breakMin: number }
  ) => void;
}

export function TopBar({
  activeSubject,
  aiProviderName,
  hasApiKey,
  theme,
  isSidebarOpen,
  isStudyPanelDocked,
  onToggleSidebar,
  onToggleStudyPanel,
  onToggleTheme,
  onOpenSettings,
  onPomodoroComplete,
}: TopBarProps) {
  return (
    <header className="topbar">
      <div className="topbar-left">
        <button
          type="button"
          className={`panel-toggle-btn is-left ${isSidebarOpen ? 'is-active' : ''}`}
          onClick={onToggleSidebar}
          aria-pressed={isSidebarOpen}
          aria-label={isSidebarOpen ? 'Ẩn cột môn học' : 'Hiện cột môn học'}
          title={`${isSidebarOpen ? 'Ẩn' : 'Hiện'} cột môn học (Alt + 1)`}
        >
          <PanelLeft size={18} />
        </button>

        <div className="brand">
          <img src="./studyflow-icon.png" alt="StudyFlow logo" className="brand-logo-img" />
          <span className="brand-name">StudyFlow</span>
        </div>

        <div className="breadcrumb-divider" />

        {activeSubject ? (
          <div className="workspace-heading">
            <span className="subject-dot" style={{ backgroundColor: activeSubject.color }} />
            <h1 className="workspace-title" title={activeSubject.name}>
              {activeSubject.name}
            </h1>
            {activeSubject.description && (
              <p className="workspace-subtitle" title={activeSubject.description}>
                {activeSubject.description}
              </p>
            )}
          </div>
        ) : (
          <div className="active-subject-pill is-muted">
            <span>Chưa chọn môn học</span>
          </div>
        )}
      </div>

      <div className="topbar-right">
        <PomodoroTimer onPhaseComplete={onPomodoroComplete} />

        <button
          type="button"
          className="topbar-pill-btn is-theme-btn"
          onClick={onToggleTheme}
          title={
            theme === 'dark'
              ? 'Chuyển sang giao diện Sáng'
              : 'Chuyển sang giao diện Tối (Dark Mode)'
          }
          aria-label="Đổi giao diện Sáng/Tối"
        >
          {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
          <span>{theme === 'dark' ? 'Sáng' : 'Tối'}</span>
        </button>

        <button
          type="button"
          className="topbar-pill-btn"
          onClick={onOpenSettings}
          title={`Cài đặt Trợ lý AI — đang dùng ${aiProviderName} (Ctrl + ,)`}
        >
          <Settings size={15} />
          <span>Cài đặt</span>
          <span className={`key-badge ${hasApiKey ? 'is-ready' : 'is-missing'}`}>
            {hasApiKey ? aiProviderName : 'Chưa có Key'}
          </span>
        </button>

        {activeSubject && (
          <button
            type="button"
            className={`panel-toggle-btn is-right ${isStudyPanelDocked ? 'is-active' : ''}`}
            onClick={onToggleStudyPanel}
            aria-pressed={isStudyPanelDocked}
            aria-label={
              isStudyPanelDocked ? 'Ẩn thanh Ghi chú / AI (chuyển thành khung nổi)' : 'Hiện thanh Ghi chú / AI'
            }
            title={
              isStudyPanelDocked
                ? 'Ẩn thanh Ghi chú / AI, chuyển thành khung nổi trên tài liệu (Alt + 2)'
                : 'Gắn Ghi chú / AI thành thanh bên phải (Alt + 2)'
            }
          >
            <PanelRight size={18} />
          </button>
        )}
      </div>
    </header>
  );
}
