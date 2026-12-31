import { FormEvent, useEffect, useRef, useState } from 'react';
import {
  Coffee,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  SkipForward,
  SlidersHorizontal,
  Timer,
} from 'lucide-react';
import { readStorage, writeStorage } from '../utils/storage';

type TimerMode = 'standard' | 'custom';
export type TimerPhase = 'focus' | 'break';

interface PomodoroDurations {
  focusMin: number;
  breakMin: number;
}

const MODE_STORAGE_KEY = 'studyflow.pomodoroPreset';
const CUSTOM_STORAGE_KEY = 'studyflow.pomodoroCustom';

const STANDARD: PomodoroDurations = { focusMin: 25, breakMin: 5 };
/** Số điền sẵn trong ô khi bạn chưa từng tự chọn thời gian. */
const CUSTOM_SUGGESTION: PomodoroDurations = { focusMin: 45, breakMin: 10 };
const MAX_FOCUS_MIN = 180;
const MAX_BREAK_MIN = 60;

interface PomodoroTimerProps {
  onPhaseComplete: (finishedPhase: TimerPhase, durations: PomodoroDurations) => void;
}

function playGentleChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const notes = [523.25, 659.25, 783.99]; // Đô - Mi - Sol dịu nhẹ
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;

      const startAt = ctx.currentTime + idx * 0.22;
      gain.gain.setValueAtTime(0.001, startAt);
      gain.gain.exponentialRampToValueAtTime(0.14, startAt + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, startAt + 0.6);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(startAt);
      osc.stop(startAt + 0.65);
    });
    // Giải phóng bộ âm thanh sau khi chuông kêu xong
    window.setTimeout(() => void ctx.close(), 1500);
  } catch {
    // Bỏ qua nếu không phát được âm thanh
  }
}

function formatSeconds(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function parseMinutes(text: string, max: number): number | null {
  const value = Number(text);
  return text.trim() !== '' && Number.isInteger(value) && value >= 1 && value <= max
    ? value
    : null;
}

function loadCustom(): PomodoroDurations | null {
  const saved = readStorage(CUSTOM_STORAGE_KEY);
  // Bản cũ có sẵn mốc 50/10: ai đang dùng thì giữ lại thành thời gian tự chọn
  const text = saved ?? (readStorage(MODE_STORAGE_KEY) === '50-10' ? '50-10' : '');
  const [focusText = '', breakText = ''] = text.split('-');
  const focusMin = parseMinutes(focusText, MAX_FOCUS_MIN);
  const breakMin = parseMinutes(breakText, MAX_BREAK_MIN);
  return focusMin && breakMin ? { focusMin, breakMin } : null;
}

function loadMode(): TimerMode {
  const saved = readStorage(MODE_STORAGE_KEY);
  return (saved === 'custom' || saved === '50-10') && loadCustom() ? 'custom' : 'standard';
}

interface MinutesFieldProps {
  label: string;
  value: string;
  max: number;
  autoFocus?: boolean;
  onChange: (value: string) => void;
}

function MinutesField({ label, value, max, autoFocus, onChange }: MinutesFieldProps) {
  const isInvalid = parseMinutes(value, max) === null;
  // Nút + / − nhảy theo mốc 5 phút: 7 → 10, 12 → 10
  const step = (direction: 1 | -1) => {
    const current = Number(value) || 0;
    const next =
      direction === 1 ? Math.floor(current / 5) * 5 + 5 : Math.ceil(current / 5) * 5 - 5;
    onChange(String(Math.min(max, Math.max(1, next))));
  };
  return (
    <div className="pomo-field">
      <span className="pomo-field-label">{label}</span>
      <div className={`pomo-stepper ${isInvalid ? 'is-invalid' : ''}`}>
        <button type="button" onClick={() => step(-1)} aria-label={`${label}: bớt 5 phút`}>
          <Minus size={13} />
        </button>
        <input
          type="text"
          inputMode="numeric"
          maxLength={3}
          value={value}
          autoFocus={autoFocus}
          aria-label={`${label} (phút)`}
          aria-invalid={isInvalid}
          onFocus={(e) => e.target.select()}
          onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))}
        />
        <button type="button" onClick={() => step(1)} aria-label={`${label}: thêm 5 phút`}>
          <Plus size={13} />
        </button>
      </div>
      <span className="pomo-field-unit">phút</span>
    </div>
  );
}

interface CustomTimeFormProps {
  initial: PomodoroDurations;
  willReset: boolean;
  onApply: (durations: PomodoroDurations) => void;
  onClose: () => void;
}

function CustomTimeForm({ initial, willReset, onApply, onClose }: CustomTimeFormProps) {
  const [focusText, setFocusText] = useState(String(initial.focusMin));
  const [breakText, setBreakText] = useState(String(initial.breakMin));
  const focusMin = parseMinutes(focusText, MAX_FOCUS_MIN);
  const breakMin = parseMinutes(breakText, MAX_BREAK_MIN);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (focusMin && breakMin) onApply({ focusMin, breakMin });
  };

  return (
    <form
      className="pomo-popover"
      aria-label="Tự chọn thời gian Pomodoro"
      onSubmit={handleSubmit}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        onClose();
      }}
    >
      <MinutesField
        label="Học"
        value={focusText}
        max={MAX_FOCUS_MIN}
        autoFocus
        onChange={setFocusText}
      />
      <MinutesField label="Nghỉ" value={breakText} max={MAX_BREAK_MIN} onChange={setBreakText} />
      <p className="pomo-popover-hint">
        Học 1–{MAX_FOCUS_MIN} phút, nghỉ 1–{MAX_BREAK_MIN} phút.
        {willReset && ' Đồng hồ đang chạy sẽ đếm lại từ đầu.'}
      </p>
      <button type="submit" className="primary-btn" disabled={!focusMin || !breakMin}>
        Dùng thời gian này
      </button>
    </form>
  );
}

export function PomodoroTimer({ onPhaseComplete }: PomodoroTimerProps) {
  const [mode, setMode] = useState<TimerMode>(loadMode);
  const [custom, setCustom] = useState<PomodoroDurations | null>(loadCustom);
  const [isEditing, setIsEditing] = useState(false);
  const pickerRef = useRef<HTMLDivElement | null>(null);
  const config = mode === 'custom' && custom ? custom : STANDARD;
  const [phase, setPhase] = useState<TimerPhase>('focus');
  /** Thời điểm (ms) đồng hồ về 0 — chỉ có khi đang chạy. */
  const [endAt, setEndAt] = useState<number | null>(null);
  /** Số giây còn lại khi đang tạm dừng. */
  const [pausedSeconds, setPausedSeconds] = useState(() => config.focusMin * 60);
  const [now, setNow] = useState(() => Date.now());

  const onPhaseCompleteRef = useRef(onPhaseComplete);
  onPhaseCompleteRef.current = onPhaseComplete;
  const handledEndRef = useRef<number | null>(null);

  const isRunning = endAt !== null;
  const phaseTotalSeconds = (phase === 'focus' ? config.focusMin : config.breakMin) * 60;
  const secondsLeft = isRunning
    ? Math.max(0, Math.ceil((endAt - now) / 1000))
    : pausedSeconds;

  // Bấm ra ngoài thì đóng bảng chọn thời gian
  useEffect(() => {
    if (!isEditing) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (!pickerRef.current?.contains(e.target as Node)) setIsEditing(false);
    };
    window.addEventListener('pointerdown', handlePointerDown, true);
    return () => window.removeEventListener('pointerdown', handlePointerDown, true);
  }, [isEditing]);

  // Đếm theo đồng hồ hệ thống nên không bị chậm khi cửa sổ thu nhỏ
  useEffect(() => {
    if (!isRunning) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [isRunning]);

  // Hết giờ → chuông + thông báo (chỉ 1 lần cho mỗi phiên)
  useEffect(() => {
    if (endAt === null || now < endAt) return;
    if (handledEndRef.current === endAt) return;
    handledEndRef.current = endAt;

    playGentleChime();
    onPhaseCompleteRef.current(phase, {
      focusMin: config.focusMin,
      breakMin: config.breakMin,
    });

    if (phase === 'focus') {
      // Tự bắt đầu giờ nghỉ để nhắc bạn đứng dậy thư giãn
      const startedAt = Date.now();
      setPhase('break');
      setNow(startedAt);
      setEndAt(startedAt + config.breakMin * 60 * 1000);
    } else {
      // Nghỉ xong → chờ bạn bấm Play để học phiên mới
      setPhase('focus');
      setEndAt(null);
      setPausedSeconds(config.focusMin * 60);
    }
  }, [now, endAt, phase, config.focusMin, config.breakMin]);

  // Hiện giờ còn lại trên tiêu đề cửa sổ / thanh Taskbar
  useEffect(() => {
    const isIdle = !isRunning && secondsLeft === phaseTotalSeconds && phase === 'focus';
    document.title = isIdle
      ? 'StudyFlow'
      : `${formatSeconds(secondsLeft)} ${phase === 'focus' ? 'Học' : 'Nghỉ'}${
          isRunning ? '' : ' (tạm dừng)'
        } • StudyFlow`;
  }, [secondsLeft, phase, isRunning, phaseTotalSeconds]);

  useEffect(() => () => {
    document.title = 'StudyFlow';
  }, []);

  const handleToggleRun = () => {
    if (isRunning) {
      setPausedSeconds(secondsLeft);
      setEndAt(null);
    } else {
      const startFrom = pausedSeconds > 0 ? pausedSeconds : phaseTotalSeconds;
      setNow(Date.now());
      setEndAt(Date.now() + startFrom * 1000);
    }
  };

  const resetTo = (focusMin: number) => {
    setEndAt(null);
    setPhase('focus');
    setPausedSeconds(focusMin * 60);
  };

  const handleUseStandard = () => {
    setMode('standard');
    writeStorage(MODE_STORAGE_KEY, 'standard');
    setIsEditing(false);
    resetTo(STANDARD.focusMin);
  };

  const handleUseCustom = (next: PomodoroDurations) => {
    setCustom(next);
    setMode('custom');
    writeStorage(CUSTOM_STORAGE_KEY, `${next.focusMin}-${next.breakMin}`);
    writeStorage(MODE_STORAGE_KEY, 'custom');
    setIsEditing(false);
    resetTo(next.focusMin);
  };

  const handleReset = () => resetTo(config.focusMin);

  const progress = phaseTotalSeconds > 0 ? 1 - secondsLeft / phaseTotalSeconds : 0;

  return (
    <div className={`pomodoro-widget is-${phase} ${isRunning ? 'is-running' : ''}`}>
      <div className="pomo-presets" role="group" aria-label="Chế độ Pomodoro" ref={pickerRef}>
        <button
          type="button"
          className={`pomo-preset-btn ${mode === 'standard' ? 'is-active' : ''}`}
          onClick={handleUseStandard}
          title={`${STANDARD.focusMin} phút học / ${STANDARD.breakMin} phút nghỉ`}
        >
          {STANDARD.focusMin}/{STANDARD.breakMin}
        </button>
        <button
          type="button"
          className={`pomo-preset-btn ${mode === 'custom' ? 'is-active' : ''}`}
          onClick={() => setIsEditing((open) => !open)}
          aria-expanded={isEditing}
          title={
            custom
              ? `Thời gian bạn chọn: ${custom.focusMin} phút học / ${custom.breakMin} phút nghỉ. Bấm để đổi.`
              : 'Tự chọn thời gian học và nghỉ'
          }
        >
          <SlidersHorizontal size={11} />
          {custom ? `${custom.focusMin}/${custom.breakMin}` : 'Tự chọn'}
        </button>
        {isEditing && (
          <CustomTimeForm
            initial={custom ?? CUSTOM_SUGGESTION}
            willReset={isRunning}
            onApply={handleUseCustom}
            onClose={() => setIsEditing(false)}
          />
        )}
      </div>

      <div
        className="pomo-readout"
        title={phase === 'focus' ? 'Đang trong giờ học' : 'Đang trong giờ giải lao'}
      >
        {phase === 'focus' ? <Timer size={14} /> : <Coffee size={14} />}
        <span className="pomo-phase-label">{phase === 'focus' ? 'Học' : 'Nghỉ'}</span>
        <span className="pomo-time">{formatSeconds(secondsLeft)}</span>
        <span className="pomo-progress" aria-hidden="true">
          <span style={{ width: `${Math.min(100, Math.max(0, progress * 100))}%` }} />
        </span>
      </div>

      <button
        type="button"
        className={`pomo-ctrl-btn ${isRunning ? '' : 'is-primary'}`}
        onClick={handleToggleRun}
        title={isRunning ? 'Tạm dừng' : 'Bắt đầu đếm giờ'}
        aria-label={isRunning ? 'Tạm dừng' : 'Bắt đầu đếm giờ'}
      >
        {isRunning ? <Pause size={13} /> : <Play size={13} />}
      </button>

      {phase === 'break' ? (
        <button
          type="button"
          className="pomo-ctrl-btn"
          onClick={handleReset}
          title="Bỏ qua giờ nghỉ, quay lại học"
          aria-label="Bỏ qua giờ nghỉ"
        >
          <SkipForward size={13} />
        </button>
      ) : (
        <button
          type="button"
          className="pomo-ctrl-btn"
          onClick={handleReset}
          title="Đặt lại đồng hồ"
          aria-label="Đặt lại đồng hồ"
        >
          <RotateCcw size={13} />
        </button>
      )}
    </div>
  );
}
