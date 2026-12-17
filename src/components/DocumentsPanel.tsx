import {
  DragEvent as ReactDragEvent,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy } from 'pdfjs-dist/types/src/display/api';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  FilePlus,
  FileText,
  Hand,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  ScanText,
  Trash2,
  UploadCloud,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { DocJumpRequest, DocumentContent, DocumentItem } from '../types/studyflow';
import { PdfPageCanvas } from './PdfPageCanvas';

// Worker lấy đúng phiên bản đi kèm thư viện → không bao giờ lệch phiên bản
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

/**
 * File phụ trợ PDF.js (chép vào public/pdfjs bởi scripts/copy-pdfjs-assets.mjs):
 * bộ giải mã ảnh scan JBIG2/CCITT/JPEG2000 và font/bảng mã chuẩn.
 * Thiếu chúng → PDF scan hiện trang trắng, lộ lớp chữ OCR bên dưới (trông như lỗi font).
 */
/**
 * Vị trí đang đọc của từng tài liệu (trang + vị trí trong trang + zoom), lưu bằng
 * localStorage (nằm trong thư mục dữ liệu) → chuyển tài liệu hay tắt app rồi mở lại vẫn đúng chỗ.
 */
type ReadingPosition = {
  zoom: number;
  page?: number;
  /** Đã cuộn qua bao nhiêu phần của trang đó (0–1). */
  pageOffset?: number;
  /** Ảnh / văn bản: tỷ lệ cuộn dọc (0–1). */
  ratioY?: number;
  ratioX?: number;
};
const POSITION_KEY_PREFIX = 'studyflow.readingPos.';

function loadReadingPosition(docId: string): ReadingPosition | null {
  try {
    const raw = localStorage.getItem(POSITION_KEY_PREFIX + docId);
    return raw ? (JSON.parse(raw) as ReadingPosition) : null;
  } catch {
    return null;
  }
}

function saveReadingPosition(docId: string, pos: ReadingPosition): void {
  try {
    localStorage.setItem(POSITION_KEY_PREFIX + docId, JSON.stringify(pos));
  } catch {
    // Bộ nhớ đầy hoặc bị chặn → bỏ qua, không ảnh hưởng việc đọc
  }
}

const pdfAssetUrl = (dir: string): string => new URL(`pdfjs/${dir}/`, document.baseURI).href;
const PDF_ASSET_OPTIONS = {
  wasmUrl: pdfAssetUrl('wasm'),
  cMapUrl: pdfAssetUrl('cmaps'),
  cMapPacked: true,
  standardFontDataUrl: pdfAssetUrl('standard_fonts'),
  iccUrl: pdfAssetUrl('iccs'),
};

interface DocumentsPanelProps {
  documents: DocumentItem[];
  activeDocId: string | null;
  isImporting: boolean;
  jumpRequest: DocJumpRequest | null;
  onSelectDoc: (docId: string) => void;
  onImportDocs: () => Promise<void>;
  onImportPaths: (paths: string[]) => Promise<void>;
  onDeleteDoc: (doc: DocumentItem) => Promise<void>;
  onReadDocContent: (docId: string) => Promise<DocumentContent | null>;
}

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const MIN_ZOOM = 0.4;
const MAX_ZOOM = 4;
const VIEWPORT_PADDING = 40;

function clampZoom(value: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number(value.toFixed(2))));
}

export function DocumentsPanel({
  documents,
  activeDocId,
  isImporting,
  jumpRequest,
  onSelectDoc,
  onImportDocs,
  onImportPaths,
  onDeleteDoc,
  onReadDocContent,
}: DocumentsPanelProps) {
  const activeDoc =
    documents.find((d) => d.id === activeDocId) ?? documents[0] ?? null;
  const isPdf = activeDoc?.ext === '.pdf';
  const isImage = activeDoc ? IMAGE_EXTENSIONS.has(activeDoc.ext) : false;
  const isMarkdownDoc = activeDoc?.ext === '.md';

  const [textContent, setTextContent] = useState<string | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [imageNaturalSize, setImageNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [pdfBaseSize, setPdfBaseSize] = useState<{ width: number; height: number } | null>(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  /** Zoom tương đối: 1 = vừa khít bề ngang khung xem. */
  const [zoom, setZoom] = useState(1);
  const [viewportWidth, setViewportWidth] = useState(0);
  const [nearPages, setNearPages] = useState<Set<number>>(() => new Set());
  const [flashPage, setFlashPage] = useState<number | null>(null);
  const [isLoadingDoc, setIsLoadingDoc] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isPanning, setIsPanning] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const pageElsRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const observerRef = useRef<IntersectionObserver | null>(null);
  const anchorRef = useRef<{ x: number; y: number } | null>(null);
  const handledJumpRef = useRef<number | null>(null);
  const dragDepthRef = useRef(0);
  const scrollRafRef = useRef<number | null>(null);
  /** Id tài liệu đang chờ cuộn về vị trí đã lưu (chưa lưu vị trí mới khi còn chờ). */
  const restorePendingRef = useRef<string | null>(null);
  const pendingSaveRef = useRef<{ docId: string; pos: ReadingPosition } | null>(null);
  const saveTimerRef = useRef<number | null>(null);

  const flushReadingPosition = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = pendingSaveRef.current;
    pendingSaveRef.current = null;
    if (pending) saveReadingPosition(pending.docId, pending.pos);
  }, []);

  // Ghi lần cuối khi đóng app
  useEffect(() => {
    window.addEventListener('beforeunload', flushReadingPosition);
    return () => {
      window.removeEventListener('beforeunload', flushReadingPosition);
      flushReadingPosition();
    };
  }, [flushReadingPosition]);

  // Thẻ tài liệu đang mở luôn hiện trong thanh danh sách (không bị khuất)
  useEffect(() => {
    if (!activeDoc) return;
    const chip = document.querySelector<HTMLElement>(`[data-doc-chip="${activeDoc.id}"]`);
    chip?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
  }, [activeDoc?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- Tải nội dung khi đổi tài liệu ----------
  useEffect(() => {
    let cancelled = false;
    let createdImageUrl: string | null = null;
    let loadingTask: ReturnType<typeof pdfjsLib.getDocument> | null = null;

    setPdfDoc(null);
    setPdfBaseSize(null);
    setNumPages(0);
    setImageUrl(null);
    setImageNaturalSize(null);
    setTextContent(null);
    const saved = activeDoc ? loadReadingPosition(activeDoc.id) : null;
    restorePendingRef.current = activeDoc?.id ?? null;
    setCurrentPage(1);
    setPageInput('1');
    setZoom(saved?.zoom ? clampZoom(saved.zoom) : 1);
    setLoadError(null);
    setNearPages(new Set());

    if (!activeDoc) return () => flushReadingPosition();

    async function load() {
      setIsLoadingDoc(true);
      try {
        const content = await onReadDocContent(activeDoc!.id);
        if (cancelled) return;
        if (!content) {
          setLoadError('Không tìm thấy file tài liệu trên máy (có thể đã bị xóa khỏi thư mục dữ liệu).');
          return;
        }

        if (content.pdfBytes) {
          loadingTask = pdfjsLib.getDocument({
            data: new Uint8Array(content.pdfBytes),
            verbosity: 0,
            ...PDF_ASSET_OPTIONS,
          });
          const loadedPdf = await loadingTask.promise;
          if (cancelled) return;
          const firstPage = await loadedPdf.getPage(1);
          if (cancelled) return;
          const vp = firstPage.getViewport({ scale: 1 });
          setPdfBaseSize({ width: vp.width, height: vp.height });
          setNumPages(loadedPdf.numPages);
          setPdfDoc(loadedPdf);
        } else if (content.imageBytes) {
          const blob = new Blob([new Uint8Array(content.imageBytes)], {
            type: content.mimeType || 'image/png',
          });
          createdImageUrl = URL.createObjectURL(blob);
          setImageUrl(createdImageUrl);
        } else {
          setTextContent(content.textContent ?? '');
        }
      } catch (err) {
        if (!cancelled) {
          const name = (err as { name?: string })?.name;
          setLoadError(
            name === 'PasswordException'
              ? 'File PDF này có mật khẩu nên không xem được.'
              : 'Không mở được tài liệu này. File có thể bị hỏng.'
          );
        }
      } finally {
        if (!cancelled) setIsLoadingDoc(false);
      }
    }

    void load();

    return () => {
      cancelled = true;
      flushReadingPosition();
      if (createdImageUrl) URL.revokeObjectURL(createdImageUrl);
      if (loadingTask) void loadingTask.destroy();
    };
  }, [activeDoc?.id, onReadDocContent]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- Đo bề ngang khung xem để "vừa khít" ----------
  const setViewportNode = useCallback((node: HTMLDivElement | null) => {
    viewportRef.current = node;
    if (node) setViewportWidth(node.clientWidth);
  }, []);

  useEffect(() => {
    const node = viewportRef.current;
    if (!node) return;
    let timer: number | null = null;
    const ro = new ResizeObserver(() => {
      if (timer) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        captureAnchor();
        setViewportWidth(node.clientWidth);
      }, 120);
    });
    ro.observe(node);
    return () => {
      ro.disconnect();
      if (timer) window.clearTimeout(timer);
    };
  }, [pdfDoc, imageUrl]); // eslint-disable-line react-hooks/exhaustive-deps

  const fitScale =
    pdfBaseSize && viewportWidth > 0
      ? Math.max(0.2, (viewportWidth - VIEWPORT_PADDING) / pdfBaseSize.width)
      : 1;
  const renderScale = Number((fitScale * zoom).toFixed(3));

  /** Ghi nhớ vị trí đang xem (theo tỷ lệ) để giữ nguyên chỗ đó sau khi zoom. */
  const captureAnchor = () => {
    const vp = viewportRef.current;
    if (!vp || vp.scrollHeight === 0) return;
    anchorRef.current = {
      x: (vp.scrollLeft + vp.clientWidth / 2) / Math.max(1, vp.scrollWidth),
      y: (vp.scrollTop + vp.clientHeight / 2) / Math.max(1, vp.scrollHeight),
    };
  };

  useLayoutEffect(() => {
    const vp = viewportRef.current;
    const anchor = anchorRef.current;
    if (!vp || !anchor) return;
    anchorRef.current = null;
    vp.scrollTop = anchor.y * vp.scrollHeight - vp.clientHeight / 2;
    vp.scrollLeft = anchor.x * vp.scrollWidth - vp.clientWidth / 2;
  }, [renderScale, zoom]);

  const changeZoom = useCallback((updater: (z: number) => number) => {
    captureAnchor();
    setZoom((z) => clampZoom(updater(z)));
  }, []);

  // ---------- Chỉ vẽ các trang gần vùng nhìn thấy ----------
  useEffect(() => {
    const root = viewportRef.current;
    if (!pdfDoc || !root) return;
    const observer = new IntersectionObserver(
      (entries) => {
        setNearPages((prev) => {
          const next = new Set(prev);
          let changed = false;
          for (const entry of entries) {
            const page = Number((entry.target as HTMLElement).dataset.page);
            if (entry.isIntersecting && !next.has(page)) {
              next.add(page);
              changed = true;
            } else if (!entry.isIntersecting && next.has(page)) {
              next.delete(page);
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      },
      { root, rootMargin: '900px 200px' }
    );
    observerRef.current = observer;
    pageElsRef.current.forEach((el) => observer.observe(el));
    return () => {
      observer.disconnect();
      observerRef.current = null;
    };
  }, [pdfDoc]);

  const registerPageEl = useCallback((pageNumber: number, el: HTMLDivElement | null) => {
    const map = pageElsRef.current;
    const prev = map.get(pageNumber);
    if (prev && prev !== el) observerRef.current?.unobserve(prev);
    if (el) {
      map.set(pageNumber, el);
      observerRef.current?.observe(el);
    } else {
      map.delete(pageNumber);
    }
  }, []);

  // ---------- Điều hướng trang ----------
  const scrollToPage = useCallback(
    (targetPage: number, flash = false) => {
      if (numPages <= 0) return;
      const clamped = Math.max(1, Math.min(numPages, Math.round(targetPage)));
      const vp = viewportRef.current;
      const el = pageElsRef.current.get(clamped);
      if (vp && el) {
        const delta = el.getBoundingClientRect().top - vp.getBoundingClientRect().top - 12;
        vp.scrollTop += delta;
      }
      setCurrentPage(clamped);
      setPageInput(String(clamped));
      if (flash) {
        setFlashPage(clamped);
        window.setTimeout(() => setFlashPage((p) => (p === clamped ? null : p)), 1600);
      }
    },
    [numPages]
  );

  const updateCurrentPageFromScroll = () => {
    const vp = viewportRef.current;
    if (!vp || numPages <= 0) return;
    const probe = vp.getBoundingClientRect().top + vp.clientHeight * 0.35;
    // Tìm nhị phân trang chứa điểm dò (các trang xếp dọc theo thứ tự)
    let lo = 1;
    let hi = numPages;
    let found = 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const el = pageElsRef.current.get(mid);
      if (!el) break;
      if (el.getBoundingClientRect().top <= probe) {
        found = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    setCurrentPage(found);
    if (document.activeElement?.classList.contains('doc-page-input') !== true) {
      setPageInput(String(found));
    }
  };

  /** Đọc vị trí đang xem: PDF → trang ở mép trên khung + đã cuộn bao nhiêu trong trang đó. */
  const captureReadingPosition = (): ReadingPosition | null => {
    const vp = viewportRef.current;
    if (!vp) return null;
    const ratioX = vp.scrollWidth > vp.clientWidth ? vp.scrollLeft / vp.scrollWidth : 0;
    if (!pdfDoc || numPages <= 0) {
      const ratioY = vp.scrollHeight > vp.clientHeight ? vp.scrollTop / vp.scrollHeight : 0;
      return { zoom, ratioY, ratioX };
    }
    const top = vp.getBoundingClientRect().top;
    let lo = 1;
    let hi = numPages;
    let page = 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const el = pageElsRef.current.get(mid);
      if (!el) break;
      if (el.getBoundingClientRect().top <= top) {
        page = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    const el = pageElsRef.current.get(page);
    const pageOffset = el
      ? Math.max(0, Math.min(1, (top - el.getBoundingClientRect().top) / Math.max(1, el.offsetHeight)))
      : 0;
    return { zoom, page, pageOffset, ratioX };
  };

  const rememberReadingPosition = () => {
    if (!activeDoc || restorePendingRef.current) return;
    const pos = captureReadingPosition();
    if (!pos) return;
    pendingSaveRef.current = { docId: activeDoc.id, pos };
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(flushReadingPosition, 400);
  };

  const handleViewportScroll = () => {
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = window.requestAnimationFrame(() => {
      scrollRafRef.current = null;
      if (pdfDoc) updateCurrentPageFromScroll();
      rememberReadingPosition();
    });
  };

  // Zoom mà không cuộn cũng cần ghi lại
  useEffect(() => {
    rememberReadingPosition();
  }, [zoom]); // eslint-disable-line react-hooks/exhaustive-deps

  // Mở lại tài liệu → cuộn về đúng chỗ đọc lần trước
  useEffect(() => {
    const docId = restorePendingRef.current;
    if (!docId || !activeDoc || activeDoc.id !== docId) return;
    // Bấm trích dẫn AI để mở tài liệu → ưu tiên trang được trích dẫn
    if (jumpRequest && jumpRequest.docId === docId && handledJumpRef.current !== jumpRequest.nonce) {
      restorePendingRef.current = null;
      return;
    }
    const saved = loadReadingPosition(docId);
    if (!saved) {
      restorePendingRef.current = null;
      return;
    }
    const vp = viewportRef.current;
    if (!vp) return;
    if (isPdf) {
      if (!pdfDoc || viewportWidth === 0) return;
    } else if (imageUrl) {
      if (!imageNaturalSize) return;
    } else if (textContent === null) {
      return;
    }
    // Các trang còn đổi kích thước trong lúc vẽ / đo khung → canh lại vài lần cho tới khi ổn định.
    // Người dùng tự cuộn / bấm phím thì dừng ngay.
    const apply = () => {
      if (isPdf) {
        const page = Math.max(1, Math.min(numPages, saved.page ?? 1));
        const el = pageElsRef.current.get(page);
        if (el) {
          vp.scrollTop +=
            el.getBoundingClientRect().top -
            vp.getBoundingClientRect().top +
            (saved.pageOffset ?? 0) * el.offsetHeight;
        }
        setCurrentPage(page);
        setPageInput(String(page));
      } else {
        vp.scrollTop = (saved.ratioY ?? 0) * vp.scrollHeight;
      }
      vp.scrollLeft = (saved.ratioX ?? 0) * vp.scrollWidth;
    };
    const finish = () => {
      timers.forEach((t) => window.clearTimeout(t));
      USER_EVENTS.forEach((ev) => vp.removeEventListener(ev, finish));
      if (restorePendingRef.current === docId) restorePendingRef.current = null;
    };
    const USER_EVENTS = ['wheel', 'mousedown', 'keydown', 'touchstart'] as const;
    USER_EVENTS.forEach((ev) => vp.addEventListener(ev, finish, { passive: true }));
    const timers = [16, 150, 400, 800].map((ms) => window.setTimeout(apply, ms));
    timers.push(window.setTimeout(finish, 1300));
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      USER_EVENTS.forEach((ev) => vp.removeEventListener(ev, finish));
    };
  }, [activeDoc, isPdf, pdfDoc, numPages, viewportWidth, imageUrl, imageNaturalSize, textContent, jumpRequest]);

  // Bấm vào trích dẫn của AI → mở tài liệu ở đúng trang
  useEffect(() => {
    if (!jumpRequest || handledJumpRef.current === jumpRequest.nonce) return;
    if (!activeDoc || jumpRequest.docId !== activeDoc.id) return;
    if (!isPdf) {
      handledJumpRef.current = jumpRequest.nonce;
      return;
    }
    // Tài liệu chưa mở xong → effect sẽ chạy lại khi PDF sẵn sàng
    if (!pdfDoc || viewportWidth === 0) return;
    handledJumpRef.current = jumpRequest.nonce;
    // Chờ 1 khung hình để các trang có kích thước xong
    window.requestAnimationFrame(() => scrollToPage(jumpRequest.page, true));
  }, [jumpRequest, activeDoc, isPdf, pdfDoc, viewportWidth, scrollToPage]);

  // ---------- Kéo giữ chuột để di chuyển ----------
  const handleMouseDown = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const vp = viewportRef.current;
    if (!vp) return;
    // Bấm vào thanh cuộn thì để trình duyệt tự xử lý
    const rect = vp.getBoundingClientRect();
    if (e.clientX - rect.left > vp.clientWidth || e.clientY - rect.top > vp.clientHeight) return;

    e.preventDefault();
    vp.focus({ preventScroll: true });
    const start = { x: e.clientX, y: e.clientY, left: vp.scrollLeft, top: vp.scrollTop };
    setIsPanning(true);

    const handleMove = (ev: MouseEvent) => {
      vp.scrollLeft = start.left - (ev.clientX - start.x);
      vp.scrollTop = start.top - (ev.clientY - start.y);
    };
    const handleUp = () => {
      setIsPanning(false);
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
    };
    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
  };

  // Ctrl + lăn chuột để phóng to/thu nhỏ (cần listener "không thụ động" để chặn cuộn)
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;
    const handleWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      changeZoom((z) => z * (e.deltaY < 0 ? 1.12 : 1 / 1.12));
    };
    vp.addEventListener('wheel', handleWheel, { passive: false });
    return () => vp.removeEventListener('wheel', handleWheel);
  }, [pdfDoc, imageUrl, textContent, changeZoom]);

  const handleViewerKeyDown = (e: ReactKeyboardEvent<HTMLElement>) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      changeZoom((z) => z * 1.15);
    } else if (e.key === '-') {
      e.preventDefault();
      changeZoom((z) => z / 1.15);
    } else if (e.key === '0') {
      e.preventDefault();
      changeZoom(() => 1);
    } else if (isPdf && e.key === 'ArrowRight') {
      e.preventDefault();
      scrollToPage(currentPage + 1);
    } else if (isPdf && e.key === 'ArrowLeft') {
      e.preventDefault();
      scrollToPage(currentPage - 1);
    }
  };

  // ---------- Kéo-thả file từ máy tính ----------
  const hasFiles = (e: ReactDragEvent) => Array.from(e.dataTransfer.types).includes('Files');

  const handleDragEnter = (e: ReactDragEvent<HTMLElement>) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDragOver(true);
  };
  const handleDragOver = (e: ReactDragEvent<HTMLElement>) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };
  const handleDragLeave = (e: ReactDragEvent<HTMLElement>) => {
    if (!hasFiles(e)) return;
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setIsDragOver(false);
  };
  const handleDrop = (e: ReactDragEvent<HTMLElement>) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDragOver(false);
    const paths = Array.from(e.dataTransfer.files)
      .map((f) => window.studyflow?.getPathForFile(f) ?? '')
      .filter(Boolean);
    if (paths.length > 0) void onImportPaths(paths);
  };

  const imageFitScale =
    imageNaturalSize && viewportWidth > 0
      ? Math.min(1, (viewportWidth - VIEWPORT_PADDING) / imageNaturalSize.width)
      : 1;

  const showToolbar = Boolean(activeDoc) && !isLoadingDoc && !loadError;

  return (
    <section
      className={`panel docs-panel ${isDragOver ? 'is-drag-over' : ''}`}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <div className="panel-header">
        <div className="panel-title">
          <FileText size={16} />
          <span>Tài liệu ({documents.length})</span>
        </div>

        <button
          type="button"
          className="icon-action-btn"
          onClick={() => void onImportDocs()}
          disabled={isImporting}
          title="Thêm file PDF, ảnh hoặc văn bản (hoặc kéo-thả file vào khung này)"
        >
          {isImporting ? <Loader2 size={15} className="spin" /> : <FilePlus size={15} />}
          <span>{isImporting ? 'Đang xử lý...' : 'Thêm tài liệu'}</span>
        </button>
      </div>

      {documents.length > 0 && (
        <div className="notes-tabbar">
          <div className="notes-tabs-scroll">
            {documents.map((doc) => {
              const isImg = IMAGE_EXTENSIONS.has(doc.ext);
              return (
                <div
                  key={doc.id}
                  data-doc-chip={doc.id}
                  className={`doc-chip ${activeDoc?.id === doc.id ? 'is-active' : ''}`}
                >
                  <button
                    type="button"
                    className="doc-chip-btn"
                    onClick={() => onSelectDoc(doc.id)}
                    title={`${doc.name}${isImg ? ' (Ảnh)' : ` (${doc.pageCount} ${doc.ext === '.pdf' ? 'trang' : 'đoạn'})`}`}
                  >
                    {isImg ? <ImageIcon size={12} /> : <FileText size={12} />}
                    <span className="doc-chip-name">{doc.name}</span>
                    {doc.ext === '.pdf' && <span className="doc-chip-pages">{doc.pageCount} tr</span>}
                  </button>
                  <button
                    type="button"
                    className="doc-chip-del"
                    title="Xóa tài liệu này"
                    aria-label={`Xóa ${doc.name}`}
                    onClick={() => void onDeleteDoc(doc)}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {!activeDoc ? (
        <div className="panel-body empty-state">
          <div className="empty-icon">
            <UploadCloud size={28} />
          </div>
          <h2>Chưa có tài liệu nào trong môn này</h2>
          <p>
            <strong>Kéo-thả file vào đây</strong> hoặc bấm nút bên dưới. StudyFlow đọc
            được <strong>PDF, Ảnh (PNG/JPG), TXT và Markdown (.md)</strong>.
          </p>
          <button
            type="button"
            className="primary-btn"
            onClick={() => void onImportDocs()}
            disabled={isImporting}
          >
            {isImporting ? 'Đang tải file...' : '+ Chọn file từ máy tính'}
          </button>
        </div>
      ) : (
        <div className="doc-viewer-wrap">
          {showToolbar && (
            <div className="doc-viewer-toolbar">
              <div
                className="doc-pan-hint"
                title="Giữ chuột trái & kéo để di chuyển · Ctrl + lăn chuột để phóng to · Phím + / - / 0 · Mũi tên ← → để lật trang"
              >
                {(isPdf || isImage) && (
                  <>
                    <Hand size={13} />
                    <span>Kéo chuột để di chuyển · Ctrl + lăn chuột để phóng to</span>
                  </>
                )}
              </div>

              <div className="doc-zoom-controls">
                {isPdf && numPages > 0 && (
                  <div className="doc-page-nav">
                    <button
                      type="button"
                      className="toolbar-mini-btn"
                      onClick={() => scrollToPage(currentPage - 1)}
                      disabled={currentPage <= 1}
                      title="Trang trước (←)"
                    >
                      <ChevronLeft size={14} />
                    </button>
                    <span className="doc-page-label">
                      <input
                        className="doc-page-input"
                        value={pageInput}
                        inputMode="numeric"
                        aria-label="Đến trang số"
                        title="Gõ số trang rồi nhấn Enter"
                        onChange={(e) => setPageInput(e.target.value.replace(/\D/g, ''))}
                        onFocus={(e) => e.currentTarget.select()}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            scrollToPage(Number(pageInput) || 1);
                            e.currentTarget.blur();
                          }
                        }}
                        onBlur={() => setPageInput(String(currentPage))}
                      />
                      / {numPages}
                    </span>
                    <button
                      type="button"
                      className="toolbar-mini-btn"
                      onClick={() => scrollToPage(currentPage + 1)}
                      disabled={currentPage >= numPages}
                      title="Trang sau (→)"
                    >
                      <ChevronRight size={14} />
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  className="toolbar-mini-btn"
                  onClick={() => changeZoom((z) => z / 1.15)}
                  disabled={zoom <= MIN_ZOOM}
                  title="Thu nhỏ (-)"
                >
                  <ZoomOut size={14} />
                </button>
                <span className="doc-zoom-label" title="100% = vừa khít bề ngang khung">
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  type="button"
                  className="toolbar-mini-btn"
                  onClick={() => changeZoom((z) => z * 1.15)}
                  disabled={zoom >= MAX_ZOOM}
                  title="Phóng to (+)"
                >
                  <ZoomIn size={14} />
                </button>
                <button
                  type="button"
                  className="toolbar-mini-btn"
                  onClick={() => changeZoom(() => 1)}
                  title="Vừa khít bề ngang (0)"
                >
                  <Maximize2 size={13} />
                </button>
              </div>
            </div>
          )}

          {isPdf && !activeDoc.hasText && !isLoadingDoc && !loadError && (
            <div className="scan-warning-banner is-info">
              <ScanText size={15} />
              <span>
                PDF này là bản scan (ảnh chụp). Trợ lý AI vẫn đọc được: khi bạn hỏi, cả file
                sẽ được gửi cho Gemini. Mỗi lần hỏi chỉ gửi tối đa khoảng 12 MB ảnh / PDF
                scan, file quá lớn sẽ bị bỏ qua.
              </span>
            </div>
          )}
          {isImage && !isLoadingDoc && (
            <div className="scan-warning-banner is-info">
              <ImageIcon size={15} />
              <span>
                Trợ lý AI đọc được chữ, công thức và hình trong ảnh này. Mỗi lần hỏi chỉ gửi
                tối đa khoảng 12 MB ảnh / PDF scan, file quá lớn sẽ bị bỏ qua.
              </span>
            </div>
          )}

          {isLoadingDoc ? (
            <div className="panel-body empty-state">
              <Loader2 size={22} className="spin" />
              <p>Đang mở tài liệu...</p>
            </div>
          ) : loadError ? (
            <div className="panel-body empty-state">
              <AlertTriangle size={24} />
              <p>{loadError}</p>
            </div>
          ) : pdfDoc && pdfBaseSize ? (
            <div
              ref={setViewportNode}
              className={`doc-pan-viewport ${isPanning ? 'is-grabbing' : ''}`}
              tabIndex={0}
              onMouseDown={handleMouseDown}
              onScroll={handleViewportScroll}
              onKeyDown={handleViewerKeyDown}
            >
              <div className="pdf-pages-stack">
                {viewportWidth > 0 &&
                  Array.from({ length: numPages }, (_, idx) => idx + 1).map((pageNum) => (
                    <PdfPageCanvas
                      key={pageNum}
                      pdfDoc={pdfDoc}
                      pageNumber={pageNum}
                      scale={renderScale}
                      defaultSize={pdfBaseSize}
                      isNear={nearPages.has(pageNum)}
                      isFlashing={flashPage === pageNum}
                      registerEl={registerPageEl}
                    />
                  ))}
              </div>
            </div>
          ) : imageUrl ? (
            <div
              ref={setViewportNode}
              className={`doc-pan-viewport ${isPanning ? 'is-grabbing' : ''}`}
              tabIndex={0}
              onMouseDown={handleMouseDown}
              onScroll={handleViewportScroll}
              onKeyDown={handleViewerKeyDown}
            >
              <div className="image-stage">
                <img
                  src={imageUrl}
                  alt={activeDoc.name}
                  draggable={false}
                  onLoad={(e) => {
                    const img = e.currentTarget;
                    setImageNaturalSize({ width: img.naturalWidth, height: img.naturalHeight });
                  }}
                  style={{
                    width: imageNaturalSize
                      ? `${Math.round(imageNaturalSize.width * imageFitScale * zoom)}px`
                      : '100%',
                    height: 'auto',
                  }}
                  className="pannable-image"
                />
              </div>
            </div>
          ) : textContent !== null ? (
            <div
              ref={setViewportNode}
              className="text-doc-viewer"
              tabIndex={0}
              onScroll={handleViewportScroll}
              onKeyDown={handleViewerKeyDown}
              style={{ fontSize: `${(13.5 * zoom).toFixed(1)}px` }}
            >
              {textContent.trim() === '' ? (
                <p className="preview-empty">File này không có nội dung chữ.</p>
              ) : isMarkdownDoc ? (
                <div className="markdown-preview-body is-embedded">
                  <Markdown remarkPlugins={[remarkGfm]}>{textContent}</Markdown>
                </div>
              ) : (
                <pre className="plain-text-doc">{textContent}</pre>
              )}
            </div>
          ) : null}
        </div>
      )}

      {isDragOver && (
        <div className="drop-overlay">
          <UploadCloud size={34} />
          <strong>Thả file vào đây để thêm vào môn học</strong>
          <span>PDF · PNG · JPG · WEBP · TXT · MD</span>
        </div>
      )}
    </section>
  );
}
