import { memo, useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist/types/src/display/api';
import { AnnotationLayer } from './AnnotationLayer';

interface PdfPageCanvasProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  /** Tỷ lệ phóng (1 = kích thước gốc của trang PDF). */
  scale: number;
  /** Kích thước gốc (scale = 1) dự đoán, dùng trước khi biết kích thước thật của trang. */
  defaultSize: { width: number; height: number };
  /** Trang đang ở gần vùng nhìn thấy → mới vẽ, ở xa thì giải phóng bộ nhớ. */
  isNear: boolean;
  isFlashing: boolean;
  registerEl: (pageNumber: number, el: HTMLDivElement | null) => void;
}

/**
 * Một trang PDF. Chỉ vẽ lên canvas khi trang nằm gần vùng đang xem,
 * nên mở file vài trăm trang vẫn nhẹ và mượt.
 */
export const PdfPageCanvas = memo(function PdfPageCanvas({
  pdfDoc,
  pageNumber,
  scale,
  defaultSize,
  isNear,
  isFlashing,
  registerEl,
}: PdfPageCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [baseSize, setBaseSize] = useState<{ width: number; height: number } | null>(null);
  const [isRendered, setIsRendered] = useState(false);

  const size = baseSize ?? defaultSize;
  const cssWidth = Math.floor(size.width * scale);
  const cssHeight = Math.floor(size.height * scale);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (!isNear) {
      // Giải phóng bộ nhớ của trang ở xa
      canvas.width = 0;
      canvas.height = 0;
      setIsRendered(false);
      return;
    }

    let cancelled = false;
    let task: RenderTask | null = null;

    void (async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        setBaseSize((prev) =>
          prev && prev.width === base.width && prev.height === base.height
            ? prev
            : { width: base.width, height: base.height }
        );

        const viewport = page.getViewport({ scale });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        // Vẽ ra canvas phụ rồi mới chép sang → không bị nháy trắng khi đổi zoom
        const offscreen = document.createElement('canvas');
        offscreen.width = Math.max(1, Math.floor(viewport.width * dpr));
        offscreen.height = Math.max(1, Math.floor(viewport.height * dpr));
        const ctx = offscreen.getContext('2d');
        if (!ctx) return;
        task = page.render({
          canvasContext: ctx,
          canvas: offscreen,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        });
        await task.promise;
        if (cancelled) return;

        canvas.width = offscreen.width;
        canvas.height = offscreen.height;
        canvas.getContext('2d')?.drawImage(offscreen, 0, 0);
        offscreen.width = 0;
        offscreen.height = 0;
        setIsRendered(true);
      } catch (err) {
        const name = (err as { name?: string })?.name;
        if (name !== 'RenderingCancelledException' && !cancelled) {
          console.warn(`[StudyFlow] Không vẽ được trang ${pageNumber}:`, err);
        }
      }
    })();

    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [pdfDoc, pageNumber, scale, isNear]);

  return (
    <div
      ref={(el) => registerEl(pageNumber, el)}
      className={`pdf-page-card ${isFlashing ? 'is-flashing' : ''}`}
      data-page={pageNumber}
      style={{ width: cssWidth, height: cssHeight }}
    >
      <canvas ref={canvasRef} style={{ width: '100%', height: '100%' }} />
      {!isRendered && <span className="pdf-page-placeholder">Trang {pageNumber}</span>}
      {isNear && (
        <AnnotationLayer
          page={pageNumber}
          width={cssWidth}
          height={cssHeight}
          scale={scale}
          pdfDoc={pdfDoc}
        />
      )}
    </div>
  );
});
