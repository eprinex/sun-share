import {
  BarcodeFormat,
  BinaryBitmap,
  DecodeHintType,
  HTMLCanvasElementLuminanceSource,
  HybridBinarizer,
  MultiFormatReader,
  NotFoundException,
} from "@zxing/library";

const hints = new Map();
hints.set(DecodeHintType.POSSIBLE_FORMATS, [BarcodeFormat.QR_CODE]);
hints.set(DecodeHintType.TRY_HARDER, true);

const reader = new MultiFormatReader();
reader.setHints(hints);

function decodeCanvas(canvas: HTMLCanvasElement): string | null {
  try {
    const source = new HTMLCanvasElementLuminanceSource(canvas);
    const bitmap = new BinaryBitmap(new HybridBinarizer(source));
    const result = reader.decode(bitmap, hints);
    reader.reset();
    return result.getText();
  } catch (err) {
    reader.reset();
    if (err instanceof NotFoundException) return null;
    return null;
  }
}

/**
 * Decode up to grid×grid QR codes from a video frame by cropping cells.
 * Also tries a full-frame decode (useful for 1×1).
 */
export function decodeGridFromVideo(
  video: HTMLVideoElement,
  grid: number,
  workCanvas: HTMLCanvasElement,
  cellCanvas: HTMLCanvasElement,
): string[] {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return [];

  const found = new Set<string>();

  workCanvas.width = vw;
  workCanvas.height = vh;
  const wctx = workCanvas.getContext("2d", { willReadFrequently: true });
  if (!wctx) return [];
  wctx.drawImage(video, 0, 0, vw, vh);

  // Full frame first
  const full = decodeCanvas(workCanvas);
  if (full) found.add(full);

  if (grid <= 1) return [...found];

  // Slight inset so bezels/gaps don't kill the crop
  const inset = 0.04;
  const cellW = vw / grid;
  const cellH = vh / grid;

  for (let row = 0; row < grid; row++) {
    for (let col = 0; col < grid; col++) {
      const x = Math.floor(col * cellW + cellW * inset);
      const y = Math.floor(row * cellH + cellH * inset);
      const cw = Math.floor(cellW * (1 - inset * 2));
      const ch = Math.floor(cellH * (1 - inset * 2));
      if (cw < 32 || ch < 32) continue;

      cellCanvas.width = cw;
      cellCanvas.height = ch;
      const cctx = cellCanvas.getContext("2d", { willReadFrequently: true });
      if (!cctx) continue;
      cctx.drawImage(workCanvas, x, y, cw, ch, 0, 0, cw, ch);
      const text = decodeCanvas(cellCanvas);
      if (text) found.add(text);
    }
  }

  return [...found];
}
