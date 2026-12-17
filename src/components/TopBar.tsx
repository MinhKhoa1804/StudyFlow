import { Moon, Settings, Sun } from 'lucide-react';
import { Subject, ThemeMode } from '../types/studyflow';
import { PomodoroTimer, TimerPhase } from './PomodoroTimer';

interface TopBarProps {
  activeSubject: Subject | null;
  hasApiKey: boolean;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onOpenSettings: () => void;
  onPomodoroComplete: (
    finishedPhase: TimerPhase,
    durations: { focusMin: number; breakMin: number }
  ) => void;
}

export function TopBar({
  activeSubject,
  hasApiKey,
  theme,
  onToggleTheme,
  onOpenSettings,
  onPomodoroComplete,
}: TopBarProps) {
  return (
    <header className="topbar">
      <div className="topbar-left">
        <div className="brand">
          <img
            src="./studyflow-icon.png"
            alt="StudyFlow logo"
            className="brand-logo-img"
          />
          <span className="brand-name">StudyFlow</span>
          <span className="version-badge">MVP</span>
        </div>

        <div className="breadcrumb-divider" />

        {activeSubject ? (
          <div className="active-subject-pill">
            <span
              className="subject-dot"
              style={{ backgroundColor: activeSubject.color }}
            />
            <span>{activeSubject.name}</span>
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
          className="topbar-pill-btn"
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
          title="Cài đặt Gemini API Key (Ctrl + ,)"
        >
          <Settings size={15} />
          <span>Cài đặt</span>
          <span
            className={`key-badge ${hasApiKey ? 'is-ready' : 'is-missing'}`}
          >
            {hasApiKey ? 'Đã lưu Key' : 'Chưa có Key'}
          </span>
        </button>
      </div>
    </header>
  );
}
