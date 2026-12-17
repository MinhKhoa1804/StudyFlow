import { useEffect, useRef, useState } from 'react';
import { Coffee, Pause, Play, RotateCcw, SkipForward, Timer } from 'lucide-react';

type PresetKey = '25-5' | '50-10';
export type TimerPhase = 'focus' | 'break';

const PRESET_STORAGE_KEY = 'studyflow.pomodoroPreset';

const POMODORO_PRESETS: Record<
  PresetKey,
  { label: string; focusMin: number; breakMin: number }
> = {
  '25-5': { label: '25/5', focusMin: 25, breakMin: 5 },
  '50-10': { label: '50/10', focusMin: 50, breakMin: 10 },
};

interface PomodoroTimerProps {
  onPhaseComplete: (
    finishedPhase: TimerPhase,
    durations: { focusMin: number; breakMin: number }
  ) => void;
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

function loadPreset(): PresetKey {
  try {
    const saved = window.localStorage.getItem(PRESET_STORAGE_KEY);
    if (saved === '25-5' || saved === '50-10') return saved;
  } catch {
    // ignore
  }
  return '25-5';
}

export function PomodoroTimer({ onPhaseComplete }: PomodoroTimerProps) {
  const [preset, setPreset] = useState<PresetKey>(loadPreset);
  const [phase, setPhase] = useState<TimerPhase>('focus');
  /** Thời điểm (ms) đồng hồ về 0 — chỉ có khi đang chạy. */
  const [endAt, setEndAt] = useState<number | null>(null);
  /** Số giây còn lại khi đang tạm dừng. */
  const [pausedSeconds, setPausedSeconds] = useState(
    () => POMODORO_PRESETS[loadPreset()].focusMin * 60
  );
  const [now, setNow] = useState(() => Date.now());

  const onPhaseCompleteRef = useRef(onPhaseComplete);
  onPhaseCompleteRef.current = onPhaseComplete;
  const handledEndRef = useRef<number | null>(null);

  const isRunning = endAt !== null;
  const config = POMODORO_PRESETS[preset];
  const phaseTotalSeconds = (phase === 'focus' ? config.focusMin : config.breakMin) * 60;
  const secondsLeft = isRunning
    ? Math.max(0, Math.ceil((endAt - now) / 1000))
    : pausedSeconds;

  useEffect(() => {
    try {
      window.localStorage.setItem(PRESET_STORAGE_KEY, preset);
    } catch {
      // ignore
    }
  }, [preset]);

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

  const handleSelectPreset = (nextPreset: PresetKey) => {
    setPreset(nextPreset);
    setPhase('focus');
    setEndAt(null);
    setPausedSeconds(POMODORO_PRESETS[nextPreset].focusMin * 60);
  };

  const handleReset = () => {
    setEndAt(null);
    setPhase('focus');
    setPausedSeconds(config.focusMin * 60);
  };

  const handleSkipBreak = () => {
    setEndAt(null);
    setPhase('focus');
    setPausedSeconds(config.focusMin * 60);
  };

  const progress = phaseTotalSeconds > 0 ? 1 - secondsLeft / phaseTotalSeconds : 0;

  return (
    <div className={`pomodoro-widget is-${phase} ${isRunning ? 'is-running' : ''}`}>
      <div className="pomo-presets" role="group" aria-label="Chế độ Pomodoro">
        {(['25-5', '50-10'] as PresetKey[]).map((key) => (
          <button
            key={key}
            type="button"
            className={`pomo-preset-btn ${preset === key ? 'is-active' : ''}`}
            onClick={() => handleSelectPreset(key)}
            title={`Chế độ ${POMODORO_PRESETS[key].focusMin} phút học / ${POMODORO_PRESETS[key].breakMin} phút nghỉ`}
          >
            {POMODORO_PRESETS[key].label}
          </button>
        ))}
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
          onClick={handleSkipBreak}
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
