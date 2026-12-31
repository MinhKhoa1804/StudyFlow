import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Annotation } from '../types/studyflow';

export type NewAnnotation = Omit<Annotation, 'id' | 'documentId'>;
type HistoryEntry = { type: 'add' | 'remove'; item: Annotation };

/** Các đánh dấu của tài liệu đang mở: tải, thêm, sửa, xóa, hoàn tác (lưu ngay vào máy). */
export function useAnnotations(docId: string | null, onError: (text: string) => void) {
  const [items, setItems] = useState<Annotation[]>([]);
  const [undoCount, setUndoCount] = useState(0);
  const itemsRef = useRef<Annotation[]>([]);
  const historyRef = useRef<HistoryEntry[]>([]);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const commit = useCallback((next: Annotation[]) => {
    itemsRef.current = next;
    setItems(next);
  }, []);
  const setHistory = useCallback((next: HistoryEntry[]) => {
    historyRef.current = next;
    setUndoCount(next.length);
  }, []);

  useEffect(() => {
    let cancelled = false;
    commit([]);
    setHistory([]);
    if (!docId || !window.studyflow) return;
    window.studyflow.annotations
      .listByDocument(docId)
      .then((loaded) => {
        if (cancelled) return;
        // Giữ cả nét vừa vẽ trong lúc danh sách cũ đang tải
        const known = new Set(loaded.map((a) => a.id));
        commit([...loaded, ...itemsRef.current.filter((a) => !known.has(a.id))]);
      })
      .catch(() => {
        if (!cancelled) onErrorRef.current('Không tải được các đánh dấu của tài liệu này.');
      });
    return () => {
      cancelled = true;
    };
  }, [docId, commit, setHistory]);

  const save = useCallback((item: Annotation) => {
    window.studyflow?.annotations
      .save(item)
      .catch(() => onErrorRef.current('Không lưu được đánh dấu vừa rồi.'));
  }, []);

  const insert = useCallback(
    (item: Annotation) => {
      commit([...itemsRef.current, item]);
      save(item);
    },
    [commit, save]
  );

  const drop = useCallback(
    (id: string): Annotation | null => {
      const item = itemsRef.current.find((a) => a.id === id) ?? null;
      if (!item) return null;
      commit(itemsRef.current.filter((a) => a.id !== id));
      window.studyflow?.annotations
        .delete(id)
        .catch(() => onErrorRef.current('Không xóa được đánh dấu này.'));
      return item;
    },
    [commit]
  );

  const add = useCallback(
    (draft: NewAnnotation): string => {
      if (!docId) return '';
      const item: Annotation = { ...draft, id: crypto.randomUUID(), documentId: docId };
      insert(item);
      setHistory([...historyRef.current, { type: 'add', item }]);
      return item.id;
    },
    [docId, insert, setHistory]
  );

  const update = useCallback(
    (item: Annotation) => {
      if (!itemsRef.current.some((a) => a.id === item.id)) return;
      commit(itemsRef.current.map((a) => (a.id === item.id ? item : a)));
      save(item);
    },
    [commit, save]
  );

  /** forget = bỏ hẳn, không cho hoàn tác (giấy nhớ mở ra rồi để trống). */
  const remove = useCallback(
    (id: string, forget = false) => {
      const item = drop(id);
      if (!item) return;
      setHistory(
        forget
          ? historyRef.current.filter((entry) => entry.item.id !== id)
          : [...historyRef.current, { type: 'remove', item }]
      );
    },
    [drop, setHistory]
  );

  const undo = useCallback(() => {
    const last = historyRef.current.at(-1);
    if (!last) return;
    setHistory(historyRef.current.slice(0, -1));
    if (last.type === 'add') drop(last.item.id);
    else insert(last.item);
  }, [drop, insert, setHistory]);

  const itemsByPage = useMemo(() => {
    const map = new Map<number, Annotation[]>();
    for (const item of items) {
      const list = map.get(item.page);
      if (list) list.push(item);
      else map.set(item.page, [item]);
    }
    return map;
  }, [items]);

  return { itemsByPage, canUndo: undoCount > 0, add, update, remove, undo };
}
