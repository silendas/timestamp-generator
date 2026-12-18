export type MaskFilter = "none" | "prabowo" | "jokowi" | "bahlil";

export interface MaskPlacement {
  /** Horizontal center of face mask relative to photo width (0..1) */
  centerXRatio: number;
  /** Vertical center of face mask relative to photo height (0..1) */
  centerYRatio: number;
  /** Width of face mask relative to photo width */
  widthRatio: number;
  /** Head tilt rotation in degrees */
  rotationDeg: number;
}

export interface StampPayload {
  imageDataUrl: string;
  dateText: string;
  timeText: string;
  locationText: string;
  maskFilter?: MaskFilter;
  maskPlacement?: MaskPlacement | null;
}

const MASK_SRCS: Record<Exclude<MaskFilter, "none">, string> = {
  prabowo: "/mask-prabowo.png",
  jokowi: "/mask-jokowi.png",
  bahlil: "/mask-bahlil.png",
};

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Gagal memuat gambar untuk dirender"));
    img.src = src;
  });
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];

  const lines: string[] = [];
  let currentLine = words[0];

  for (let i = 1; i < words.length; i++) {
    const candidate = `${currentLine} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      currentLine = candidate;
    } else {
      lines.push(currentLine);
      currentLine = words[i];
    }
  }
  lines.push(currentLine);
  return lines;
}

export async function renderStampedPhoto(
  payload: StampPayload
): Promise<{ blob: Blob; dataUrl: string }> {
  const img = await loadImage(payload.imageDataUrl);
  const width = img.naturalWidth || img.width;
  const height = img.naturalHeight || img.height;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas 2D context tidak tersedia");
  }

  // Draw original photo
  ctx.drawImage(img, 0, 0, width, height);

  // Draw face mask overlay if enabled
  if (payload.maskFilter && payload.maskFilter !== "none") {
    const maskImg = await loadImage(MASK_SRCS[payload.maskFilter]);
    const maskAspect =
      (maskImg.naturalWidth || maskImg.width) /
      Math.max(1, maskImg.naturalHeight || maskImg.height);
    const placement: MaskPlacement = payload.maskPlacement ?? {
      centerXRatio: 0.5,
      centerYRatio: 0.44,
      widthRatio: 0.28,
      rotationDeg: 0,
    };

    const targetWidth = width * placement.widthRatio;
    const targetHeight = targetWidth / maskAspect;
    const cx = width * placement.centerXRatio;
    const cy = height * placement.centerYRatio;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((placement.rotationDeg * Math.PI) / 180);
    ctx.drawImage(
      maskImg,
      -targetWidth / 2,
      -targetHeight / 2,
      targetWidth,
      targetHeight
    );
    ctx.restore();
  }

  // Proportional sizing based on shorter edge so portrait & landscape stay balanced
  const minDim = Math.min(width, height);
  const padding = Math.round(minDim * 0.045);
  const timeFontSize = Math.max(24, Math.round(minDim * 0.052));
  const dateFontSize = Math.max(16, Math.round(minDim * 0.03));
  const locFontSize = Math.max(15, Math.round(minDim * 0.027));
  const lineHeight = Math.round(locFontSize * 1.35);
  const barWidth = Math.max(4, Math.round(minDim * 0.007));
  const barGap = Math.round(minDim * 0.022);

  const fontStack =
    'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

  ctx.font = `500 ${locFontSize}px ${fontStack}`;
  const maxTextWidth = width - padding * 2 - barWidth - barGap;
  const locationLines = payload.locationText.trim()
    ? wrapText(ctx, payload.locationText, maxTextWidth)
    : [];

  const headerGap = Math.round(minDim * 0.012);
  const blockHeight =
    timeFontSize +
    headerGap +
    (locationLines.length > 0 ? locationLines.length * lineHeight : 0);

  // Subtle bottom gradient for readability
  const gradientTop = Math.max(0, height - blockHeight - padding * 2.8);
  const gradient = ctx.createLinearGradient(0, gradientTop, 0, height);
  gradient.addColorStop(0, "rgba(0, 0, 0, 0)");
  gradient.addColorStop(0.45, "rgba(0, 0, 0, 0.35)");
  gradient.addColorStop(1, "rgba(0, 0, 0, 0.72)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, gradientTop, width, height - gradientTop);

  const startY = height - padding - blockHeight;
  const textX = padding + barWidth + barGap;

  // Accent bar
  ctx.fillStyle = "#f59e0b";
  ctx.beginPath();
  ctx.roundRect(padding, startY, barWidth, blockHeight, barWidth / 2);
  ctx.fill();

  // Text shadow for crisp legibility
  ctx.shadowColor = "rgba(0, 0, 0, 0.65)";
  ctx.shadowBlur = Math.max(4, Math.round(minDim * 0.008));
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 2;

  // Time + Date on top row
  ctx.textBaseline = "top";
  ctx.fillStyle = "#ffffff";
  ctx.font = `700 ${timeFontSize}px ${fontStack}`;
  ctx.fillText(payload.timeText, textX, startY);

  const timeWidth = ctx.measureText(payload.timeText).width;
  const dateX = textX + timeWidth + Math.round(minDim * 0.02);
  const dateY = startY + (timeFontSize - dateFontSize) * 0.72;

  ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
  ctx.font = `600 ${dateFontSize}px ${fontStack}`;
  ctx.fillText(payload.dateText, dateX, dateY);

  // Location lines below
  if (locationLines.length > 0) {
    ctx.fillStyle = "rgba(243, 244, 246, 0.95)";
    ctx.font = `500 ${locFontSize}px ${fontStack}`;
    let currentY = startY + timeFontSize + headerGap;
    for (const line of locationLines) {
      ctx.fillText(line, textX, currentY);
      currentY += lineHeight;
    }
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error("Gagal mengonversi canvas ke JPEG"));
      },
      "image/jpeg",
      0.92
    );
  });

  const dataUrl = canvas.toDataURL("image/jpeg", 0.92);
  return { blob, dataUrl };
}
