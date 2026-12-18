"use client";

import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  ArrowLeft,
  Ban,
  Camera,
  Check,
  Crop,
  Download,
  ImagePlus,
  MapPin,
  RefreshCw,
  RotateCcw,
  ScanFace,
  Share2,
  Smile,
} from "lucide-react";
import {
  buildFileTimestamp,
  combineDateAndTime,
  formatDateDisplay,
  formatTimeDisplay,
  reverseGeocode,
  toDateInputValue,
  toTimeInputValue,
} from "@/lib/timestamp";
import {
  renderStampedPhoto,
  type MaskFilter,
  type MaskPlacement,
} from "@/lib/renderPhoto";
import {
  computeFaceMaskPlacement,
  detectFaceInImage,
  detectFaceInVideo,
  mapCoverFaceToViewport,
} from "@/lib/faceAlign";
import InstallBanner from "@/components/InstallBanner";

type AppMode = "camera" | "preview";
type GpsStatus = "idle" | "loading" | "ready" | "error";
type CameraAspectPreset = "full" | "9:16" | "3:4" | "1:1" | "16:9";

const MASK_OPTIONS: Array<{
  id: MaskFilter;
  label: string;
  src?: string;
}> = [
  { id: "none", label: "None" },
  { id: "prabowo", label: "Prabowo", src: "/mask-prabowo.png" },
  { id: "jokowi", label: "Jokowi", src: "/mask-jokowi.png" },
  { id: "bahlil", label: "Bahlil", src: "/mask-bahlil.png" },
];

const MASK_SRC_MAP: Record<Exclude<MaskFilter, "none">, string> = {
  prabowo: "/mask-prabowo.png",
  jokowi: "/mask-jokowi.png",
  bahlil: "/mask-bahlil.png",
};

const MASK_LABEL_MAP: Record<Exclude<MaskFilter, "none">, string> = {
  prabowo: "Prabowo",
  jokowi: "Jokowi",
  bahlil: "Bahlil",
};

const CAMERA_ASPECT_OPTIONS: Array<{
  id: CameraAspectPreset;
  label: string;
  ratio: number | null;
  iconClass: string;
}> = [
  { id: "full", label: "Full", ratio: null, iconClass: "w-3 h-4 border-dashed" },
  { id: "9:16", label: "9:16", ratio: 9 / 16, iconClass: "w-2.5 h-4" },
  { id: "3:4", label: "3:4", ratio: 3 / 4, iconClass: "w-3 h-3.5" },
  { id: "1:1", label: "1:1", ratio: 1, iconClass: "w-3.5 h-3.5" },
  { id: "16:9", label: "16:9", ratio: 16 / 9, iconClass: "w-4 h-2.5" },
];

const SHUTTER_SOUNDS = [
  "/shutter-sound.mp3", // 0: Hey antek-antek asing
  "/shutter-sound-2.mp3", // 1: Hidup Jokowi
  "/shutter-sound-3.mp3", // 2: Saya akan lawan
  "/shutter-bahlil.mp3", // 3: MBG Mas Bahlil ganteng
] as const;

const SHUTTER_SOUND_INDICES_BY_MASK: Record<MaskFilter, readonly number[]> = {
  prabowo: [0, 1],
  jokowi: [2],
  bahlil: [3],
  none: [0, 1, 2, 3],
};

export default function TimestampCameraApp() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const cameraStageRef = useRef<HTMLDivElement | null>(null);
  const previewImgRef = useRef<HTMLImageElement | null>(null);
  const previewStageRef = useRef<HTMLDivElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const shutterAudioRefs = useRef<(HTMLAudioElement | null)[]>([]);
  const dragStateRef = useRef<{
    startX: number;
    startY: number;
    origCenterX: number;
    origCenterY: number;
  } | null>(null);

  const [mode, setMode] = useState<AppMode>("camera");
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraReady, setCameraReady] = useState(false);

  // Live clock (initialized after mount to avoid prerender time mismatch)
  const [now, setNow] = useState<Date | null>(null);

  // GPS & address state
  const [gpsStatus, setGpsStatus] = useState<GpsStatus>("idle");
  const [liveAddress, setLiveAddress] = useState<string>("Mendeteksi lokasi...");

  // Captured photo & editable fields
  const [capturedRawUrl, setCapturedRawUrl] = useState<string | null>(null);
  const [originalDate, setOriginalDate] = useState<Date>(() => new Date(0));
  const [originalAddress, setOriginalAddress] = useState<string>("");

  const [editDateStr, setEditDateStr] = useState<string>("");
  const [editTimeStr, setEditTimeStr] = useState<string>("");
  const [editAddress, setEditAddress] = useState<string>("");
  const [maskFilter, setMaskFilter] = useState<MaskFilter>("none");
  const [maskMenuOpen, setMaskMenuOpen] = useState<boolean>(false);
  const [maskAutoAlign, setMaskAutoAlign] = useState<boolean>(true);
  const [maskPlacement, setMaskPlacement] = useState<MaskPlacement | null>(null);
  const [isDetectingFace, setIsDetectingFace] = useState<boolean>(false);
  const [faceAlignStatus, setFaceAlignStatus] = useState<string | null>(null);
  const [cameraAspect, setCameraAspect] = useState<CameraAspectPreset>("full");
  const [aspectMenuOpen, setAspectMenuOpen] = useState<boolean>(false);

  const [isSaving, setIsSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  const canShareFiles = useSyncExternalStore(
    () => () => {},
    () =>
      typeof navigator !== "undefined" && typeof navigator.share === "function",
    () => false
  );

  // Update live clock every second
  useEffect(() => {
    const initial = setTimeout(() => setNow(new Date()), 0);
    const timer = setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
    };
  }, []);

  // Fetch GPS + reverse geocode
  const requestGps = useCallback((applyToEdit: boolean) => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      Promise.resolve().then(() => {
        setGpsStatus("error");
        setLiveAddress("GPS tidak didukung browser");
      });
      return;
    }

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude } = pos.coords;
        const resolved = await reverseGeocode(latitude, longitude);
        setLiveAddress(resolved);
        setGpsStatus("ready");
        if (applyToEdit) {
          setEditAddress(resolved);
        }
      },
      (err) => {
        setGpsStatus("error");
        const fallbackMsg =
          err.code === err.PERMISSION_DENIED
            ? "Izin lokasi ditolak (isi manual)"
            : "Lokasi belum terdeteksi (isi manual)";
        setLiveAddress(fallbackMsg);
      },
      {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 30000,
      }
    );
  }, []);

  const fetchLocation = useCallback(
    (applyToEdit = false) => {
      setGpsStatus("loading");
      if (!applyToEdit) {
        setLiveAddress("Mendeteksi lokasi...");
      }
      requestGps(applyToEdit);
    },
    [requestGps]
  );

  useEffect(() => {
    requestGps(false);
  }, [requestGps]);

  // Lightweight face-tracking loop in camera mode for face masks
  useEffect(() => {
    if (
      mode !== "camera" ||
      !cameraReady ||
      maskFilter === "none" ||
      !maskAutoAlign
    ) {
      return;
    }

    let cancelled = false;
    let running = false;

    const timer = setInterval(async () => {
      if (cancelled || running || !videoRef.current) return;
      running = true;
      try {
        const video = videoRef.current;
        const stage = cameraStageRef.current;
        const rawFace = await detectFaceInVideo(video, performance.now(), true);
        if (cancelled || !rawFace) return;

        const stageRect = stage?.getBoundingClientRect();
        const viewW = stageRect?.width || video.videoWidth || 1280;
        const viewH = stageRect?.height || video.videoHeight || 720;
        const face = mapCoverFaceToViewport(
          rawFace,
          video.videoWidth,
          video.videoHeight,
          viewW,
          viewH
        );
        const next = computeFaceMaskPlacement(face);
        setMaskPlacement((prev) => {
          if (!prev) return next;
          const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
          return {
            centerXRatio: lerp(prev.centerXRatio, next.centerXRatio, 0.45),
            centerYRatio: lerp(prev.centerYRatio, next.centerYRatio, 0.45),
            widthRatio: lerp(prev.widthRatio, next.widthRatio, 0.45),
            rotationDeg: lerp(prev.rotationDeg, next.rotationDeg, 0.45),
          };
        });
      } catch {
        // Ignore transient detector errors
      } finally {
        running = false;
      }
    }, 80);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [mode, cameraReady, maskFilter, maskAutoAlign]);

  // Auto-align face mask in preview image
  const alignMaskToPreviewFace = useCallback(async () => {
    const imgEl = previewImgRef.current;
    if (!imgEl || !imgEl.complete) return;

    setIsDetectingFace(true);
    setFaceAlignStatus(null);
    try {
      const face = await detectFaceInImage(imgEl);
      if (!face) {
        setFaceAlignStatus(
          "Wajah tidak terdeteksi — geser topeng langsung di foto."
        );
        return;
      }
      setMaskPlacement(computeFaceMaskPlacement(face));
      setMaskAutoAlign(true);
      setFaceAlignStatus("Topeng disesuaikan dengan wajah.");
    } catch {
      setFaceAlignStatus("Gagal mendeteksi wajah, atur posisi manual.");
    } finally {
      setIsDetectingFace(false);
    }
  }, []);

  const handleMaskPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (maskFilter === "none" || !previewStageRef.current) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const current = maskPlacement ?? {
      centerXRatio: 0.5,
      centerYRatio: 0.44,
      widthRatio: 0.28,
      rotationDeg: 0,
    };
    setMaskAutoAlign(false);
    dragStateRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origCenterX: current.centerXRatio,
      origCenterY: current.centerYRatio,
    };
  };

  const handleMaskPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    const drag = dragStateRef.current;
    const stage = previewStageRef.current;
    if (!drag || !stage) return;

    const rect = stage.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    const dx = (e.clientX - drag.startX) / rect.width;
    const dy = (e.clientY - drag.startY) / rect.height;

    setMaskPlacement((prev) => ({
      widthRatio: prev?.widthRatio ?? 0.28,
      rotationDeg: prev?.rotationDeg ?? 0,
      centerXRatio: Math.min(1, Math.max(0, drag.origCenterX + dx)),
      centerYRatio: Math.min(1, Math.max(0, drag.origCenterY + dy)),
    }));
  };

  const handleMaskPointerUp = () => {
    dragStateRef.current = null;
  };

  // Stop camera stream helper
  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setCameraReady(false);
  }, []);

  // Start camera stream when in camera mode
  const startCamera = useCallback(async () => {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      setCameraError(
        "Kamera langsung butuh HTTPS atau browser yang mendukung. Gunakan tombol galeri/kamera bawaan di bawah."
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: "user",
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });

      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
      }
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        setCameraError(null);
        setCameraReady(true);
      }
    } catch {
      setCameraReady(false);
      setCameraError(
        "Tidak dapat mengakses kamera. Pastikan izin kamera aktif & gunakan HTTPS, atau pilih foto lewat tombol di bawah."
      );
    }
  }, []);

  useEffect(() => {
    if (mode !== "camera") {
      return;
    }

    let cancelled = false;

    const init = async () => {
      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {
        if (!cancelled) {
          setCameraError(
            "Kamera langsung butuh HTTPS atau browser yang mendukung. Gunakan tombol galeri/kamera bawaan di bawah."
          );
        }
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: "user",
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        });

        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          if (!cancelled) {
            setCameraError(null);
            setCameraReady(true);
          }
        }
      } catch {
        if (!cancelled) {
          setCameraReady(false);
          setCameraError(
            "Tidak dapat mengakses kamera. Pastikan izin kamera aktif & gunakan HTTPS, atau pilih foto lewat tombol di bawah."
          );
        }
      }
    };

    void init();

    return () => {
      cancelled = true;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
    };
  }, [mode]);

  // Open preview with captured image
  const enterPreview = useCallback(
    (rawDataUrl: string) => {
      stopCamera();
      const snapTime = new Date();
      const snapAddress =
        gpsStatus === "ready" ? liveAddress : "";

      setCapturedRawUrl(rawDataUrl);
      setOriginalDate(snapTime);
      setOriginalAddress(snapAddress);
      setEditDateStr(toDateInputValue(snapTime));
      setEditTimeStr(toTimeInputValue(snapTime));
      setEditAddress(snapAddress);
      setFaceAlignStatus(null);
      setSaveMessage(null);
      setMode("preview");
    },
    [gpsStatus, liveAddress, stopCamera]
  );

  const playShutterSound = useCallback(() => {
    const candidateIndices = SHUTTER_SOUND_INDICES_BY_MASK[maskFilter];
    const available = candidateIndices
      .map((idx) => shutterAudioRefs.current[idx])
      .filter((audio): audio is HTMLAudioElement => audio !== null);
    if (available.length === 0) return;

    for (const audio of shutterAudioRefs.current) {
      if (!audio) continue;
      if (!audio.paused) {
        audio.pause();
      }
      audio.currentTime = 0;
    }

    const chosen = available[Math.floor(Math.random() * available.length)];
    chosen.muted = false;
    void chosen.play().catch(() => {
      // Ignore audio playback errors if blocked by browser policy
    });
  }, [maskFilter]);

  const openFilePicker = useCallback(() => {
    for (const audio of shutterAudioRefs.current) {
      if (!audio) continue;
      audio.muted = true;
      void audio
        .play()
        .then(() => {
          audio.pause();
          audio.currentTime = 0;
          audio.muted = false;
        })
        .catch(() => {
          audio.muted = false;
        });
    }
    fileInputRef.current?.click();
  }, []);

  // Capture frame from live video
  const handleCapture = () => {
    const video = videoRef.current;
    if (!video || !cameraReady) return;

    playShutterSound();

    const srcW = video.videoWidth || 1280;
    const srcH = video.videoHeight || 720;
    const stageRect = cameraStageRef.current?.getBoundingClientRect();
    const targetAspect =
      CAMERA_ASPECT_OPTIONS.find((opt) => opt.id === cameraAspect)?.ratio ??
      (stageRect && stageRect.width > 0 && stageRect.height > 0
        ? stageRect.width / stageRect.height
        : srcW / srcH);
    const srcAspect = srcW / srcH;

    // Crop source video to match the visible viewfinder aspect (object-cover)
    let cropX = 0;
    let cropY = 0;
    let cropW = srcW;
    let cropH = srcH;
    if (Math.abs(srcAspect - targetAspect) > 0.01) {
      if (srcAspect > targetAspect) {
        cropW = Math.round(srcH * targetAspect);
        cropX = Math.round((srcW - cropW) / 2);
      } else {
        cropH = Math.round(srcW / targetAspect);
        cropY = Math.round((srcH - cropH) / 2);
      }
    }

    const canvas = document.createElement("canvas");
    canvas.width = cropW;
    canvas.height = cropH;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // Mirror front camera capture so it matches preview
    ctx.translate(cropW, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);

    const dataUrl = canvas.toDataURL("image/jpeg", 0.94);
    enterPreview(dataUrl);
  };

  // Fallback file / native camera input
  const handleFilePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    playShutterSound();

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        enterPreview(reader.result);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const editedDateObj = combineDateAndTime(editDateStr, editTimeStr);
  const previewDateText = formatDateDisplay(editedDateObj);
  const previewTimeText = formatTimeDisplay(editedDateObj);

  const handleSaveDownload = async () => {
    if (!capturedRawUrl || isSaving) return;
    setIsSaving(true);
    setSaveMessage(null);

    try {
      const { dataUrl } = await renderStampedPhoto({
        imageDataUrl: capturedRawUrl,
        dateText: previewDateText,
        timeText: previewTimeText,
        locationText: editAddress,
        maskFilter,
        maskPlacement,
      });

      const link = document.createElement("a");
      link.href = dataUrl;
      link.download = buildFileTimestamp(editedDateObj);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      setSaveMessage("Foto berhasil diunduh!");
    } catch {
      setSaveMessage("Gagal menyimpan foto. Silakan coba lagi.");
    } finally {
      setIsSaving(false);
    }
  };

  const handleSharePhoto = async () => {
    if (!capturedRawUrl || isSaving) return;
    setIsSaving(true);
    setSaveMessage(null);

    try {
      const { blob } = await renderStampedPhoto({
        imageDataUrl: capturedRawUrl,
        dateText: previewDateText,
        timeText: previewTimeText,
        locationText: editAddress,
        maskFilter,
        maskPlacement,
      });

      const filename = buildFileTimestamp(editedDateObj);
      const file = new File([blob], filename, { type: "image/jpeg" });

      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: "Timestamp Photo",
        });
        setSaveMessage("Foto dibagikan / siap disimpan ke galeri!");
      } else {
        // Fallback to download if browser doesn't support file sharing
        await handleSaveDownload();
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setSaveMessage("Share tidak didukung di browser ini, gunakan Unduh.");
      }
    } finally {
      setIsSaving(false);
    }
  };

  const resetDateTime = () => {
    setEditDateStr(toDateInputValue(originalDate));
    setEditTimeStr(toTimeInputValue(originalDate));
  };

  const resetAddress = () => {
    setEditAddress(originalAddress);
  };

  return (
    <div className="min-h-[100dvh] w-full bg-neutral-950 text-white flex flex-col">
      <InstallBanner />
      {SHUTTER_SOUNDS.map((src, index) => (
        <audio
          key={src}
          ref={(el) => {
            shutterAudioRefs.current[index] = el;
          }}
          src={src}
          preload="auto"
        />
      ))}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handleFilePicked}
      />

      {mode === "camera" ? (
        <div className="relative flex-1 flex flex-col justify-between overflow-hidden bg-black">
          {/* Viewfinder Stage (Full or Aspect Ratio) */}
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div
              ref={cameraStageRef}
              style={
                cameraAspect === "full"
                  ? undefined
                  : (() => {
                      const ratio =
                        CAMERA_ASPECT_OPTIONS.find(
                          (opt) => opt.id === cameraAspect
                        )?.ratio ?? 1;
                      return {
                        aspectRatio: cameraAspect.replace(":", " / "),
                        width: `min(100%, calc(100dvh * ${ratio}))`,
                        height: "auto",
                        maxHeight: "100%",
                      };
                    })()
              }
              className={
                cameraAspect === "full"
                  ? "relative w-full h-full overflow-hidden"
                  : "relative overflow-hidden ring-1 ring-white/15 bg-neutral-950"
              }
            >
              {/* Live Front Camera Video */}
              <video
                ref={videoRef}
                playsInline
                muted
                autoPlay
                className="w-full h-full object-cover -scale-x-100"
              />

              {/* Live Face Mask Overlay */}
              {maskFilter !== "none" && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={MASK_SRC_MAP[maskFilter]}
                  alt={`Topeng ${MASK_LABEL_MAP[maskFilter]}`}
                  style={{
                    width: `${(maskPlacement?.widthRatio ?? 0.28) * 100}%`,
                    left: `${(maskPlacement?.centerXRatio ?? 0.5) * 100}%`,
                    top: `${(maskPlacement?.centerYRatio ?? 0.44) * 100}%`,
                    transform: `translate(-50%, -50%) rotate(${
                      maskPlacement?.rotationDeg ?? 0
                    }deg)`,
                  }}
                  className="absolute z-10 h-auto max-w-none pointer-events-none select-none transition-[top,left,width,transform] duration-75"
                />
              )}
            </div>
          </div>

          {/* Camera Error / Fallback State */}
          {cameraError && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center p-6 text-center bg-neutral-950/90">
              <div className="w-14 h-14 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center mb-4">
                <Camera className="w-7 h-7 text-amber-400" />
              </div>
              <p className="text-sm text-neutral-200 max-w-sm mb-5 leading-relaxed">
                {cameraError}
              </p>
              <div className="flex flex-wrap gap-3 justify-center">
                <button
                  type="button"
                  onClick={startCamera}
                  className="px-4 py-2.5 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-sm font-medium flex items-center gap-2 transition"
                >
                  <RefreshCw className="w-4 h-4" />
                  Coba Kamera Lagi
                </button>
                <button
                  type="button"
                  onClick={openFilePicker}
                  className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-black text-sm font-semibold flex items-center gap-2 transition"
                >
                  <ImagePlus className="w-4 h-4" />
                  Buka Kamera / Galeri HP
                </button>
              </div>
            </div>
          )}

          {/* Top Bar */}
          <header className="relative z-20 flex items-center justify-between gap-2 px-4 pt-4 pb-3 bg-gradient-to-b from-black/75 to-transparent">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/logo.png"
                alt="Wowo's Stamp"
                className="w-8 h-8 rounded-lg shrink-0 shadow-md border border-white/15"
              />
              <button
                type="button"
                onClick={() => fetchLocation(false)}
                className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-black/55 backdrop-blur-md border border-white/15 text-xs text-neutral-100 max-w-full min-w-0 active:scale-95 transition"
                title="Tap untuk refresh lokasi GPS"
              >
                <MapPin
                  className={`w-3.5 h-3.5 shrink-0 ${
                    gpsStatus === "ready"
                      ? "text-emerald-400"
                      : gpsStatus === "loading"
                      ? "text-amber-400 animate-pulse"
                      : "text-rose-400"
                  }`}
                />
                <span className="truncate">{liveAddress}</span>
                <RefreshCw
                  className={`w-3 h-3 shrink-0 text-neutral-400 ${
                    gpsStatus === "loading" ? "animate-spin" : ""
                  }`}
                />
              </button>
            </div>

            {/* Aspect Ratio Settings Button (Top-Right) */}
            <button
              type="button"
              onClick={() => {
                setAspectMenuOpen((prev) => !prev);
                setMaskMenuOpen(false);
              }}
              aria-expanded={aspectMenuOpen}
              title="Atur ukuran / rasio kamera"
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full backdrop-blur-md border text-xs font-semibold shrink-0 active:scale-95 transition ${
                aspectMenuOpen || cameraAspect !== "full"
                  ? "bg-white text-black border-white shadow-md"
                  : "bg-black/55 text-neutral-100 border-white/15 hover:bg-black/70"
              }`}
            >
              <Crop className="w-3.5 h-3.5" />
              <span>
                {CAMERA_ASPECT_OPTIONS.find((o) => o.id === cameraAspect)?.label}
              </span>
            </button>
          </header>

          {/* Bottom Controls + Live Timestamp Overlay */}
          <div className="relative z-20 flex flex-col gap-4 px-4 pb-7 pt-12 bg-gradient-to-t from-black/85 via-black/45 to-transparent">
            {/* Live Timestamp & Location Stamp Preview */}
            <div className="flex items-stretch gap-3 max-w-md">
              <div className="w-1 rounded-full bg-amber-400 shrink-0" />
              <div className="drop-shadow-[0_2px_4px_rgba(0,0,0,0.85)]">
                <div className="flex items-baseline gap-2.5 flex-wrap">
                  <span className="text-2xl font-bold tracking-tight tabular-nums">
                    {now ? formatTimeDisplay(now) : "--:--:--"}
                  </span>
                  <span className="text-sm font-medium text-white/90">
                    {now ? formatDateDisplay(now) : "..."}
                  </span>
                </div>
                <p className="text-xs text-neutral-200 mt-0.5 leading-snug line-clamp-2">
                  {liveAddress}
                </p>
              </div>
            </div>

            {/* Context Bar: Aspect Ratio Options OR Mask Filter Picker */}
            {aspectMenuOpen && (
              <div className="flex items-center justify-center gap-1.5 flex-wrap">
                {CAMERA_ASPECT_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setCameraAspect(opt.id);
                      setMaskPlacement(null);
                      setAspectMenuOpen(false);
                    }}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold backdrop-blur-md border transition active:scale-95 ${
                      cameraAspect === opt.id
                        ? "bg-white text-black border-white shadow-md"
                        : "bg-black/65 text-neutral-200 border-white/20 hover:text-white"
                    }`}
                  >
                    <span
                      className={`inline-block border-[1.5px] border-current rounded-[2px] shrink-0 ${opt.iconClass}`}
                      aria-hidden="true"
                    />
                    <span>{opt.label}</span>
                  </button>
                ))}
              </div>
            )}

            {maskMenuOpen && (
              <div className="flex items-center justify-center gap-2 flex-wrap">
                {MASK_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setMaskFilter(opt.id);
                      setMaskAutoAlign(true);
                      setMaskMenuOpen(false);
                    }}
                    className={`flex items-center gap-2 px-3 py-1.5 rounded-2xl text-xs font-semibold backdrop-blur-md border transition active:scale-95 ${
                      maskFilter === opt.id
                        ? "bg-amber-400 text-black border-amber-300 shadow-md"
                        : "bg-black/65 text-neutral-100 border-white/20 hover:bg-black/80"
                    }`}
                  >
                    <span
                      className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 overflow-hidden ${
                        maskFilter === opt.id ? "bg-black/15" : "bg-white/10"
                      }`}
                    >
                      {opt.src ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={opt.src}
                          alt={opt.label}
                          className="w-6 h-6 object-contain"
                        />
                      ) : (
                        <Ban className="w-4 h-4" />
                      )}
                    </span>
                    <span>{opt.label}</span>
                  </button>
                ))}
              </div>
            )}

            {/* Shutter Row */}
            <div className="flex items-center justify-between max-w-md mx-auto w-full pt-1">
              <button
                type="button"
                onClick={openFilePicker}
                className="w-12 h-12 rounded-2xl bg-white/10 backdrop-blur-md border border-white/20 flex items-center justify-center hover:bg-white/20 active:scale-95 transition"
                aria-label="Pilih foto atau kamera bawaan"
                title="Pilih dari Galeri / Kamera HP"
              >
                <ImagePlus className="w-5 h-5" />
              </button>

              <button
                type="button"
                onClick={handleCapture}
                disabled={!cameraReady}
                className="w-20 h-20 rounded-full border-4 border-white p-1.5 flex items-center justify-center disabled:opacity-40 active:scale-95 transition"
                aria-label="Ambil foto"
              >
                <span className="w-full h-full rounded-full bg-white block" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setMaskMenuOpen((prev) => !prev);
                  setAspectMenuOpen(false);
                }}
                className={`w-12 h-12 rounded-2xl backdrop-blur-md border flex items-center justify-center active:scale-95 transition ${
                  maskFilter !== "none"
                    ? "bg-amber-400/20 border-amber-400 ring-1 ring-amber-400/60"
                    : "bg-white/10 border-white/20 hover:bg-white/20"
                }`}
                aria-label="Pilih filter topeng wajah"
                aria-expanded={maskMenuOpen}
                title="Filter Topeng Prabowo / Jokowi / Bahlil"
              >
                {maskFilter === "none" ? (
                  <Smile className="w-5 h-5" />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={MASK_SRC_MAP[maskFilter]}
                    alt=""
                    className="w-8 h-8 object-contain"
                  />
                )}
              </button>
            </div>
          </div>
        </div>
      ) : (
        /* PREVIEW & EDIT MODE */
        <div className="flex-1 flex flex-col max-w-lg w-full mx-auto bg-[#09090b]">
          {/* Minimalist Top Bar */}
          <header className="grid grid-cols-3 items-center px-3 h-12 sticky top-0 z-20 bg-[#09090b]/85 backdrop-blur-md">
            <button
              type="button"
              onClick={() => setMode("camera")}
              className="justify-self-start inline-flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-sm font-medium text-neutral-300 hover:text-white active:opacity-70 transition"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Ulang</span>
            </button>

            <span className="justify-self-center text-xs font-semibold tracking-wide uppercase text-neutral-400">
              Edit Stamp
            </span>

            <div className="justify-self-end" />
          </header>

          {/* Darkroom Photo Stage */}
          <div className="px-4 pt-1 pb-4 flex justify-center">
            {capturedRawUrl && (
              <div
                ref={previewStageRef}
                onPointerDown={handleMaskPointerDown}
                onPointerMove={handleMaskPointerMove}
                onPointerUp={handleMaskPointerUp}
                onPointerCancel={handleMaskPointerUp}
                className={`relative w-fit max-w-full rounded-xl overflow-hidden bg-black ring-1 ring-white/10 ${
                  maskFilter !== "none"
                    ? "touch-none cursor-grab active:cursor-grabbing"
                    : ""
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  ref={previewImgRef}
                  src={capturedRawUrl}
                  alt="Preview hasil foto"
                  onLoad={() => {
                    if (maskFilter !== "none" && maskAutoAlign) {
                      void alignMaskToPreviewFace();
                    }
                  }}
                  className="max-h-[50dvh] w-auto max-w-full object-contain block pointer-events-none select-none"
                />
                {maskFilter !== "none" && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={MASK_SRC_MAP[maskFilter]}
                    alt={`Topeng ${MASK_LABEL_MAP[maskFilter]}`}
                    style={{
                      width: `${(maskPlacement?.widthRatio ?? 0.28) * 100}%`,
                      left: `${(maskPlacement?.centerXRatio ?? 0.5) * 100}%`,
                      top: `${(maskPlacement?.centerYRatio ?? 0.44) * 100}%`,
                      transform: `translate(-50%, -50%) rotate(${
                        maskPlacement?.rotationDeg ?? 0
                      }deg)`,
                    }}
                    className="absolute z-10 h-auto max-w-none pointer-events-none select-none"
                  />
                )}
                <div className="absolute inset-x-0 bottom-0 z-20 p-3.5 pt-10 bg-gradient-to-t from-black/80 via-black/35 to-transparent pointer-events-none">
                  <div className="flex items-stretch gap-2.5">
                    <div className="w-1 rounded-full bg-amber-400 shrink-0" />
                    <div className="drop-shadow-[0_2px_4px_rgba(0,0,0,0.85)]">
                      <div className="flex items-baseline gap-2 flex-wrap">
                        <span className="text-lg font-bold tabular-nums tracking-tight">
                          {previewTimeText}
                        </span>
                        <span className="text-xs font-medium text-white/90">
                          {previewDateText}
                        </span>
                      </div>
                      {editAddress.trim() && (
                        <p className="text-[11px] text-neutral-200 mt-0.5 leading-snug">
                          {editAddress}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Unified Inspector Sheet */}
          <div className="px-4 pb-4 space-y-3 flex-1">
            <div className="rounded-xl bg-[#121215] ring-1 ring-white/[0.08] divide-y divide-white/[0.07]">
              {/* Date & Time */}
              <div className="p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium uppercase tracking-wider text-neutral-400">
                    Waktu
                  </span>
                  <button
                    type="button"
                    onClick={resetDateTime}
                    className="text-xs text-neutral-400 hover:text-white inline-flex items-center gap-1 transition"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="date"
                    aria-label="Tanggal"
                    value={editDateStr}
                    onChange={(e) => setEditDateStr(e.target.value)}
                    className="w-full rounded-lg bg-[#09090b] ring-1 ring-white/10 px-3 py-2 text-sm text-white tabular-nums [color-scheme:dark] focus:outline-none focus:ring-white/35 transition"
                  />
                  <input
                    type="time"
                    step="1"
                    aria-label="Jam"
                    value={editTimeStr}
                    onChange={(e) => setEditTimeStr(e.target.value)}
                    className="w-full rounded-lg bg-[#09090b] ring-1 ring-white/10 px-3 py-2 text-sm text-white tabular-nums [color-scheme:dark] focus:outline-none focus:ring-white/35 transition"
                  />
                </div>
              </div>

              {/* Location */}
              <div className="p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium uppercase tracking-wider text-neutral-400">
                    Lokasi
                  </span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => fetchLocation(true)}
                      className="text-xs text-neutral-400 hover:text-white inline-flex items-center gap-1 transition"
                    >
                      <RefreshCw
                        className={`w-3 h-3 ${
                          gpsStatus === "loading" ? "animate-spin" : ""
                        }`}
                      />
                      GPS
                    </button>
                    <button
                      type="button"
                      onClick={resetAddress}
                      className="text-xs text-neutral-400 hover:text-white inline-flex items-center gap-1 transition"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Reset
                    </button>
                  </div>
                </div>
                <textarea
                  rows={2}
                  aria-label="Alamat lokasi"
                  value={editAddress}
                  onChange={(e) => setEditAddress(e.target.value)}
                  placeholder="Contoh: Jl. Sudirman No. 10, Jakarta Pusat"
                  className="w-full rounded-lg bg-[#09090b] ring-1 ring-white/10 px-3 py-2 text-sm text-white placeholder:text-neutral-600 focus:outline-none focus:ring-white/35 resize-none transition"
                />
              </div>

              {/* Filter Topeng Wajah */}
              <div className="p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium uppercase tracking-wider text-neutral-400">
                    Filter Topeng Wajah
                  </span>
                  {maskFilter !== "none" && (
                    <button
                      type="button"
                      onClick={() => void alignMaskToPreviewFace()}
                      disabled={isDetectingFace}
                      className="text-xs text-amber-300 hover:text-amber-200 inline-flex items-center gap-1 disabled:opacity-50 transition"
                    >
                      <ScanFace className="w-3.5 h-3.5" />
                      <span>{isDetectingFace ? "Deteksi..." : "Paskan"}</span>
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {MASK_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setMaskFilter(opt.id);
                        if (opt.id !== "none" && maskAutoAlign) {
                          void alignMaskToPreviewFace();
                        }
                      }}
                      className={`py-2 px-2 rounded-lg text-xs font-medium inline-flex items-center justify-center gap-1.5 transition ${
                        maskFilter === opt.id
                          ? "bg-amber-400 text-black font-semibold"
                          : "bg-[#09090b] text-neutral-300 ring-1 ring-white/10 hover:text-white"
                      }`}
                    >
                      {opt.src ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={opt.src}
                          alt=""
                          className="w-5 h-5 rounded-full object-contain"
                        />
                      ) : (
                        <Ban className="w-3.5 h-3.5" />
                      )}
                      <span>{opt.label}</span>
                    </button>
                  ))}
                </div>

                {maskFilter !== "none" && (
                  <div className="space-y-2 pt-1">
                    <div className="flex items-center gap-3">
                      <span className="text-[11px] text-neutral-400 shrink-0">
                        Ukuran
                      </span>
                      <input
                        type="range"
                        min={12}
                        max={75}
                        value={Math.round((maskPlacement?.widthRatio ?? 0.28) * 100)}
                        onChange={(e) => {
                          const ratio = Number(e.target.value) / 100;
                          setMaskAutoAlign(false);
                          setMaskPlacement((prev) => ({
                            centerXRatio: prev?.centerXRatio ?? 0.5,
                            centerYRatio: prev?.centerYRatio ?? 0.44,
                            rotationDeg: prev?.rotationDeg ?? 0,
                            widthRatio: ratio,
                          }));
                        }}
                        aria-label="Ukuran Topeng"
                        className="flex-1 accent-amber-400"
                      />
                    </div>
                    <p className="text-[11px] text-neutral-400">
                      {faceAlignStatus ??
                        "Tips: Geser topeng langsung di foto jika ingin menyesuaikan posisi."}
                    </p>
                  </div>
                )}
              </div>
            </div>

            {saveMessage && (
              <div className="rounded-lg bg-emerald-500/10 ring-1 ring-emerald-500/25 px-3 py-2 text-xs text-emerald-300 flex items-center gap-2">
                <Check className="w-3.5 h-3.5 shrink-0" />
                <span>{saveMessage}</span>
              </div>
            )}
          </div>

          {/* Bottom Export Dock */}
          <footer className="px-4 pt-2 pb-6 flex gap-2 sticky bottom-0 bg-[#09090b]/90 backdrop-blur-md">
            <button
              type="button"
              onClick={handleSaveDownload}
              disabled={isSaving}
              className="flex-1 h-11 px-4 rounded-xl bg-white hover:bg-neutral-200 text-black font-semibold text-sm flex items-center justify-center gap-2 disabled:opacity-50 active:scale-[0.99] transition"
            >
              <Download className="w-4 h-4" />
              {isSaving ? "Menyimpan..." : "Simpan Foto"}
            </button>

            {canShareFiles && (
              <button
                type="button"
                onClick={handleSharePhoto}
                disabled={isSaving}
                className="h-11 px-4 rounded-xl bg-[#18181b] hover:bg-[#222226] ring-1 ring-white/10 text-white font-medium text-sm flex items-center justify-center gap-2 disabled:opacity-50 active:scale-[0.99] transition"
                title="Bagikan atau simpan ke Apple Photos / Galeri"
              >
                <Share2 className="w-4 h-4" />
                Bagikan
              </button>
            )}
          </footer>
        </div>
      )}
    </div>
  );
}
