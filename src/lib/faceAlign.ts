import { FilesetResolver, FaceDetector } from "@mediapipe/tasks-vision";
import type { MaskPlacement } from "@/lib/renderPhoto";

export interface DetectedFaceBox {
  /** Normalized 0..1 relative to frame width/height */
  x: number;
  y: number;
  width: number;
  height: number;
  rotationDeg: number;
}

let imageDetectorPromise: Promise<FaceDetector> | null = null;
let videoDetectorPromise: Promise<FaceDetector> | null = null;

function isHarmlessMediaPipeLog(args: unknown[]): boolean {
  const text = args.map((a) => String(a ?? "")).join(" ");
  return (
    text.includes("TensorFlow Lite XNNPACK delegate") ||
    text.includes("inference_feedback_manager.cc") ||
    text.includes("gl_context.cc") ||
    /^[IW]\d{4}\s/.test(text.trim())
  );
}

function withFilteredConsoleError<T>(fn: () => T): T {
  const origError = console.error;
  console.error = (...args: unknown[]) => {
    if (isHarmlessMediaPipeLog(args)) return;
    origError.apply(console, args);
  };
  try {
    return fn();
  } finally {
    console.error = origError;
  }
}

async function withFilteredConsoleErrorAsync<T>(fn: () => Promise<T>): Promise<T> {
  const origError = console.error;
  console.error = (...args: unknown[]) => {
    if (isHarmlessMediaPipeLog(args)) return;
    origError.apply(console, args);
  };
  try {
    return await fn();
  } finally {
    console.error = origError;
  }
}

async function createDetector(runningMode: "IMAGE" | "VIDEO"): Promise<FaceDetector> {
  return withFilteredConsoleErrorAsync(async () => {
    const vision = await FilesetResolver.forVisionTasks("/mediapipe/wasm");
    return FaceDetector.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath: "/mediapipe/blaze_face_short_range.tflite",
        delegate: "CPU",
      },
      runningMode,
      minDetectionConfidence: 0.45,
    });
  });
}

function getImageDetector(): Promise<FaceDetector> {
  if (!imageDetectorPromise) {
    imageDetectorPromise = createDetector("IMAGE").catch((err) => {
      imageDetectorPromise = null;
      throw err;
    });
  }
  return imageDetectorPromise;
}

function getVideoDetector(): Promise<FaceDetector> {
  if (!videoDetectorPromise) {
    videoDetectorPromise = createDetector("VIDEO").catch((err) => {
      videoDetectorPromise = null;
      throw err;
    });
  }
  return videoDetectorPromise;
}

function pickPrimaryFace(
  detections: Array<{
    boundingBox?: { originX: number; originY: number; width: number; height: number };
    keypoints?: Array<{ x: number; y: number }>;
  }>,
  frameWidth: number,
  frameHeight: number,
  mirrorX = false
): DetectedFaceBox | null {
  if (!detections.length || frameWidth <= 0 || frameHeight <= 0) return null;

  let best = detections[0];
  let bestArea = 0;
  for (const det of detections) {
    const bb = det.boundingBox;
    if (!bb) continue;
    const area = bb.width * bb.height;
    if (area > bestArea) {
      bestArea = area;
      best = det;
    }
  }

  const bb = best.boundingBox;
  if (!bb) return null;

  const normW = bb.width / frameWidth;
  const normH = bb.height / frameHeight;
  const rawX = bb.originX / frameWidth;
  const normX = mirrorX ? 1 - rawX - normW : rawX;
  const normY = bb.originY / frameHeight;

  let rotationDeg = 0;
  if (best.keypoints && best.keypoints.length >= 2) {
    // Keypoint 0 & 1 are right/left eyes in normalized coords
    const eyeA = best.keypoints[0];
    const eyeB = best.keypoints[1];
    const ax = mirrorX ? 1 - eyeA.x : eyeA.x;
    const bx = mirrorX ? 1 - eyeB.x : eyeB.x;
    // Order left-to-right on screen so atan2 stays around 0 deg
    const leftEye = ax <= bx ? { x: ax, y: eyeA.y } : { x: bx, y: eyeB.y };
    const rightEye = ax <= bx ? { x: bx, y: eyeB.y } : { x: ax, y: eyeA.y };
    const dx = (rightEye.x - leftEye.x) * frameWidth;
    const dy = (rightEye.y - leftEye.y) * frameHeight;
    if (Math.abs(dx) > 1) {
      const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
      rotationDeg = Math.max(-35, Math.min(35, deg));
    }
  }

  return {
    x: normX,
    y: normY,
    width: normW,
    height: normH,
    rotationDeg,
  };
}

export async function detectFaceInImage(
  imageEl: HTMLImageElement
): Promise<DetectedFaceBox | null> {
  const width = imageEl.naturalWidth || imageEl.width;
  const height = imageEl.naturalHeight || imageEl.height;
  if (!width || !height) return null;

  const detector = await getImageDetector();
  const result = withFilteredConsoleError(() => detector.detect(imageEl));
  return pickPrimaryFace(result.detections, width, height, false);
}

export async function detectFaceInVideo(
  videoEl: HTMLVideoElement,
  timestampMs: number,
  mirrorX = true
): Promise<DetectedFaceBox | null> {
  const width = videoEl.videoWidth;
  const height = videoEl.videoHeight;
  if (!width || !height || videoEl.readyState < 2) return null;

  const detector = await getVideoDetector();
  const result = withFilteredConsoleError(() =>
    detector.detectForVideo(videoEl, timestampMs)
  );
  return pickPrimaryFace(result.detections, width, height, mirrorX);
}

export function mapCoverFaceToViewport(
  face: DetectedFaceBox,
  mediaWidth: number,
  mediaHeight: number,
  viewportWidth: number,
  viewportHeight: number
): DetectedFaceBox {
  if (!mediaWidth || !mediaHeight || !viewportWidth || !viewportHeight) {
    return face;
  }

  const mediaAspect = mediaWidth / mediaHeight;
  const viewAspect = viewportWidth / viewportHeight;

  if (Math.abs(mediaAspect - viewAspect) < 0.01) {
    return face;
  }

  if (mediaAspect > viewAspect) {
    const visibleFractionX = viewAspect / mediaAspect;
    const cropOffsetX = (1 - visibleFractionX) / 2;
    return {
      x: (face.x - cropOffsetX) / visibleFractionX,
      y: face.y,
      width: face.width / visibleFractionX,
      height: face.height,
      rotationDeg: face.rotationDeg,
    };
  }

  const visibleFractionY = mediaAspect / viewAspect;
  const cropOffsetY = (1 - visibleFractionY) / 2;
  return {
    x: face.x,
    y: (face.y - cropOffsetY) / visibleFractionY,
    width: face.width,
    height: face.height / visibleFractionY,
    rotationDeg: face.rotationDeg,
  };
}

/**
 * Compute face mask placement centered over the detected head/face.
 */
export function computeFaceMaskPlacement(face: DetectedFaceBox): MaskPlacement {
  return {
    centerXRatio: Math.min(0.95, Math.max(0.05, face.x + face.width / 2)),
    centerYRatio: Math.min(0.95, Math.max(0.05, face.y + face.height * 0.44)),
    widthRatio: Math.min(0.75, Math.max(0.12, face.width * 1.15)),
    rotationDeg: face.rotationDeg,
  };
}
