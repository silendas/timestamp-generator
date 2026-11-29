"use client";

import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  Camera,
  Check,
  Clock,
  Download,
  ImagePlus,
  MapPin,
  RefreshCw,
  RotateCcw,
  Share2,
  SwitchCamera,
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
import { renderStampedPhoto } from "@/lib/renderPhoto";
import InstallBanner from "@/components/InstallBanner";

type AppMode = "camera" | "preview";
type FacingMode = "environment" | "user";
type GpsStatus = "idle" | "loading" | "ready" | "error";

export default function TimestampCameraApp() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const shutterAudioRef = useRef<HTMLAudioElement | null>(null);

  const [mode, setMode] = useState<AppMode>("camera");
  const [facingMode, setFacingMode] = useState<FacingMode>("environment");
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
          facingMode,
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
  }, [facingMode]);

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
            facingMode,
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
  }, [mode, facingMode]);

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
      setSaveMessage(null);
      setMode("preview");
    },
    [gpsStatus, liveAddress, stopCamera]
  );

  const playShutterSound = useCallback(() => {
    const audio = shutterAudioRef.current;
    if (!audio) return;
    audio.muted = false;
    audio.currentTime = 0;
    void audio.play().catch(() => {
      // Ignore audio playback errors if blocked by browser policy
    });
  }, []);

  const openFilePicker = useCallback(() => {
    const audio = shutterAudioRef.current;
    if (audio) {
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

    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 720;

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    // Mirror front camera capture so it matches preview
    if (facingMode === "user") {
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, width, height);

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
      <audio ref={shutterAudioRef} src="/shutter-sound.mp3" preload="auto" />
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={handleFilePicked}
      />

      {mode === "camera" ? (
        <div className="relative flex-1 flex flex-col justify-between overflow-hidden bg-black">
          {/* Live Camera Video */}
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            className={`absolute inset-0 w-full h-full object-cover ${
              facingMode === "user" ? "-scale-x-100" : ""
            }`}
          />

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

            <button
              type="button"
              onClick={() =>
                setFacingMode((prev) =>
                  prev === "environment" ? "user" : "environment"
                )
              }
              className="p-2.5 rounded-full bg-black/55 backdrop-blur-md border border-white/15 text-white hover:bg-black/75 active:scale-95 transition"
              aria-label="Ganti kamera depan atau belakang"
            >
              <SwitchCamera className="w-5 h-5" />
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

              <div className="w-12 h-12 flex items-center justify-center">
                <span className="text-[11px] font-medium text-neutral-300 uppercase tracking-wider">
                  {facingMode === "environment" ? "Back" : "Front"}
                </span>
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* PREVIEW & MANUAL EDIT MODE */
        <div className="flex-1 flex flex-col max-w-xl w-full mx-auto">
          {/* Top Bar */}
          <header className="flex items-center justify-center px-4 py-3 border-b border-neutral-800/80 bg-neutral-950/90 sticky top-0 z-20 backdrop-blur">
            <div className="flex items-center gap-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/logo.png"
                alt="Wowo's Stamp"
                className="w-6 h-6 rounded-md"
              />
              <h1 className="text-sm font-semibold text-neutral-200">
                Preview &amp; Edit Stamp
              </h1>
            </div>
          </header>

          {/* Image Preview with Live Overlay */}
          <div className="p-4 pb-2">
            <div className="relative rounded-2xl overflow-hidden bg-black border border-neutral-800 shadow-2xl">
              {capturedRawUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={capturedRawUrl}
                  alt="Preview hasil foto"
                  className="w-full max-h-[52dvh] object-contain mx-auto block"
                />
              )}
              <div className="absolute inset-x-0 bottom-0 p-3.5 pt-10 bg-gradient-to-t from-black/80 via-black/40 to-transparent pointer-events-none">
                <div className="flex items-stretch gap-2.5">
                  <div className="w-1 rounded-full bg-amber-400 shrink-0" />
                  <div className="drop-shadow-[0_2px_4px_rgba(0,0,0,0.85)]">
                    <div className="flex items-baseline gap-2 flex-wrap">
                      <span className="text-lg font-bold tabular-nums">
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
          </div>

          {/* Manual Edit Form */}
          <div className="px-4 py-3 space-y-4 flex-1">
            {/* Date & Time Section */}
            <div className="rounded-2xl bg-neutral-900/80 border border-neutral-800 p-3.5 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-neutral-300 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-amber-400" />
                  Tanggal &amp; Jam (Bisa Edit Manual)
                </span>
                <button
                  type="button"
                  onClick={resetDateTime}
                  className="text-[11px] text-amber-400 hover:text-amber-300 flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <label className="block">
                  <span className="text-[11px] text-neutral-400 block mb-1">
                    Tanggal
                  </span>
                  <input
                    type="date"
                    value={editDateStr}
                    onChange={(e) => setEditDateStr(e.target.value)}
                    className="w-full rounded-xl bg-neutral-950 border border-neutral-700 px-3 py-2 text-sm text-white focus:outline-none focus:border-amber-400"
                  />
                </label>
                <label className="block">
                  <span className="text-[11px] text-neutral-400 block mb-1">
                    Jam
                  </span>
                  <input
                    type="time"
                    step="1"
                    value={editTimeStr}
                    onChange={(e) => setEditTimeStr(e.target.value)}
                    className="w-full rounded-xl bg-neutral-950 border border-neutral-700 px-3 py-2 text-sm text-white focus:outline-none focus:border-amber-400"
                  />
                </label>
              </div>
            </div>

            {/* Location Section */}
            <div className="rounded-2xl bg-neutral-900/80 border border-neutral-800 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-neutral-300 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-emerald-400" />
                  Alamat Lokasi (Bisa Edit Manual)
                </span>
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => fetchLocation(true)}
                    className="text-[11px] text-emerald-400 hover:text-emerald-300 flex items-center gap-1"
                  >
                    <RefreshCw
                      className={`w-3 h-3 ${
                        gpsStatus === "loading" ? "animate-spin" : ""
                      }`}
                    />
                    GPS Ulang
                  </button>
                  <button
                    type="button"
                    onClick={resetAddress}
                    className="text-[11px] text-amber-400 hover:text-amber-300 flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset
                  </button>
                </div>
              </div>
              <textarea
                rows={2}
                value={editAddress}
                onChange={(e) => setEditAddress(e.target.value)}
                placeholder="Contoh: Jl. Sudirman No. 10, Jakarta Pusat"
                className="w-full rounded-xl bg-neutral-950 border border-neutral-700 px-3 py-2 text-sm text-white placeholder:text-neutral-500 focus:outline-none focus:border-amber-400 resize-none"
              />
            </div>

            {saveMessage && (
              <div className="rounded-xl bg-emerald-500/15 border border-emerald-500/30 px-3.5 py-2.5 text-xs text-emerald-300 flex items-center gap-2">
                <Check className="w-4 h-4 shrink-0" />
                <span>{saveMessage}</span>
              </div>
            )}
          </div>

          {/* Bottom Save Actions */}
          <footer className="p-4 pt-2 pb-6 flex gap-2.5 sticky bottom-0 bg-neutral-950/95 backdrop-blur border-t border-neutral-900">
            <button
              type="button"
              onClick={() => setMode("camera")}
              className="py-3 px-4 rounded-xl bg-neutral-900 hover:bg-neutral-800 border border-neutral-800 text-white font-medium text-sm flex items-center justify-center gap-2 active:scale-[0.99] transition"
            >
              <Camera className="w-4 h-4 text-amber-400" />
              Foto Ulang
            </button>

            <button
              type="button"
              onClick={handleSaveDownload}
              disabled={isSaving}
              className="flex-1 py-3 px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-black font-semibold text-sm flex items-center justify-center gap-2 disabled:opacity-50 active:scale-[0.99] transition"
            >
              <Download className="w-4 h-4" />
              {isSaving ? "Menyimpan..." : "Unduh Foto"}
            </button>

            {canShareFiles && (
              <button
                type="button"
                onClick={handleSharePhoto}
                disabled={isSaving}
                className="py-3 px-4 rounded-xl bg-neutral-800 hover:bg-neutral-700 text-white font-medium text-sm flex items-center justify-center gap-2 disabled:opacity-50 active:scale-[0.99] transition"
                title="Bagikan atau simpan ke Apple Photos / Galeri"
              >
                <Share2 className="w-4 h-4" />
                Share
              </button>
            )}
          </footer>
        </div>
      )}
    </div>
  );
}
