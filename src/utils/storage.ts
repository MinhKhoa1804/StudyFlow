import { useCallback, useState } from 'react';

/** localStorage có thể bị chặn hoặc đầy → mọi lỗi đều bỏ qua, app vẫn chạy bình thường. */
export function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStorage(key: string, value: string | null): void {
  try {
    if (value === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, value);
  } catch {
    // ignore storage errors
  }
}

/** Công tắc bật / tắt được nhớ lại ở lần mở app sau. */
export function useStoredFlag(
  key: string,
  defaultValue: boolean
): [boolean, (next: boolean) => void] {
  const [value, setValue] = useState(() => {
    const saved = readStorage(key);
    return saved === null ? defaultValue : saved === '1';
  });
  const update = useCallback(
    (next: boolean) => {
      setValue(next);
      writeStorage(key, next ? '1' : '0');
    },
    [key]
  );
  return [value, update];
}
