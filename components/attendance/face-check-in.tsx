"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Camera,
  CameraOff,
  Check,
  Clock,
  Loader2,
  RefreshCw,
  ScanFace,
  ShieldCheck,
  Sparkles,
  Timer,
  TriangleAlert,
} from "lucide-react";
import type { FaceDetector as FaceDetectorTask } from "@mediapipe/tasks-vision";
import type { AttendanceRecord } from "@/lib/attendance/types";

type Phase = "idle" | "starting" | "scanning" | "verified" | "saving" | "error";

const WASM_PATH = "/mediapipe/wasm";
const MODEL_PATH = "/models/blaze_face_short_range.tflite";
const HOLD_MS = 2400;

const DEFAULT_SHIFT_START = "09:00";
const DEFAULT_SHIFT_END = "17:00";

function formatTime12(date: Date): string {
  return date.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
  });
}

function formatShiftLabel(start: string, end: string): string {
  const to12 = (t: string) => {
    const [h, m] = t.split(":").map(Number);
    const date = new Date();
    date.setHours(h, m, 0, 0);
    return date.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true });
  };
  return `${to12(start)} – ${to12(end)}`;
}

function formatHMS(totalSeconds: number): string {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function minutesLate(checkInTime: string, shiftStart: string, graceMinutes: number): number {
  const [ciH, ciM] = checkInTime.split(":").map(Number);
  const [ssH, ssM] = shiftStart.split(":").map(Number);
  const checkInMinutes = ciH * 60 + ciM;
  const shiftStartMinutes = ssH * 60 + ssM;
  const lateMinutes = checkInMinutes - (shiftStartMinutes + graceMinutes);
  return lateMinutes > 0 ? lateMinutes : 0;
}

function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return `${h}h ${m}m`;
}

export function FaceCheckIn({
  todayRecord,
  shiftStart = DEFAULT_SHIFT_START,
  shiftEnd = DEFAULT_SHIFT_END,
  graceMinutes = 15,
  onCheckedIn,
  onCheckedOut,
}: {
  todayRecord: AttendanceRecord | null;
  shiftStart?: string;
  shiftEnd?: string;
  graceMinutes?: number;
  onCheckedIn: (record: AttendanceRecord) => void;
  onCheckedOut: (record: AttendanceRecord) => void;
}) {
  const [phase, setPhase] = useState<Phase>(todayRecord ? "verified" : "idle");
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedRecord, setSavedRecord] = useState<AttendanceRecord | null>(todayRecord);
  const [clock, setClock] = useState<string>("");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [scanMode, setScanMode] = useState<"check-in" | "check-out" | null>(null);
  const checkInAtRef = useRef<string | null>(null);

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const detectorRef = useRef<FaceDetectorTask | null>(null);
  const rafRef = useRef<number | null>(null);
  const holdStartRef = useRef<number | null>(null);
  const scanningRef = useRef(false);
  const progressRef = useRef(0);
  const mountedRef = useRef(true);
  const startTokenRef = useRef(0);

  const isCheckedIn = !!savedRecord && !savedRecord.checkOutAt;
  const isCheckedOut = !!savedRecord && !!savedRecord.checkOutAt;
  const showVerified = phase === "verified" && savedRecord;

  // Keep the ref in sync with the persisted check-in timestamp so the live
  // timer can be reconstructed from the DB on refresh / after reconnect.
  useEffect(() => {
    checkInAtRef.current = savedRecord?.checkInAt ?? null;
  }, [savedRecord]);

  // Live clock + elapsed session timer. The timer counts up from the DB
  // check-in timestamp (checkInAt) so it continues correctly across refreshes.
  useEffect(() => {
    const timer = setInterval(() => {
      setClock(formatTime12(new Date()));
      if (isCheckedIn && checkInAtRef.current) {
        const started = new Date(checkInAtRef.current).getTime();
        setElapsedSeconds(Math.max(0, Math.floor((Date.now() - started) / 1000)));
      } else if (!isCheckedIn) {
        setElapsedSeconds(0);
      }
    }, 1000);
    setClock(formatTime12(new Date()));
    if (isCheckedIn && checkInAtRef.current) {
      const started = new Date(checkInAtRef.current).getTime();
      setElapsedSeconds(Math.max(0, Math.floor((Date.now() - started) / 1000)));
    }
    return () => clearInterval(timer);
  }, [isCheckedIn]);

  const stopCamera = useCallback(() => {
    scanningRef.current = false;
    holdStartRef.current = null;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopCamera();
      try { detectorRef.current?.close(); } catch { /* ignore */ }
      detectorRef.current = null;
    };
  }, [stopCamera]);

  const submitSession = useCallback(
    async (confidence: number, isCheckOut: boolean) => {
      if (!mountedRef.current) return;
      setPhase("saving");
      setMessage(isCheckOut ? "Face verified — checking you out…" : "Face verified — checking you in…");

      try {
        const endpoint = isCheckOut ? "/api/attendance/check-out" : "/api/attendance/check-in";
        const response = await fetch(endpoint, {
          method: "POST",
          cache: "no-store",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ faceVerified: true, confidence }),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(payload.error || `We couldn't save your ${isCheckOut ? "check-out" : "check-in"}.`);
        }

        const record = payload.record as AttendanceRecord;
        if (!mountedRef.current) return;
        setSavedRecord(record);
        setPhase("verified");
        setMessage(
          payload.alreadyMarked
            ? `You already ${isCheckOut ? "checked out" : "checked in"} at ${record.checkOutTime ?? record.checkInTime}.`
            : isCheckOut
              ? `Checked out at ${record.checkOutTime}. Working hours: ${record.workingHours ?? 0}h.`
              : `Checked in at ${record.checkInTime} · ${record.status}`,
        );
        if (isCheckOut) {
          onCheckedOut(record);
        } else {
          onCheckedIn(record);
        }
      } catch (submitError) {
        if (!mountedRef.current) return;
        setPhase("error");
        setError(
          submitError instanceof Error
            ? submitError.message
            : `We couldn't save your ${isCheckOut ? "check-out" : "check-in"}. Please try again.`,
        );
      }
    },
    [onCheckedIn, onCheckedOut],
  );

  const startScanLoop = useCallback(() => {
    const video = videoRef.current;
    const detector = detectorRef.current;
    if (!video || !detector) return;

    scanningRef.current = true;
    let lastTick = 0;

    const tick = () => {
      if (!scanningRef.current || !mountedRef.current) return;
      const element = videoRef.current;
      if (!element || element.readyState < 2 || element.videoWidth === 0) {
        rafRef.current = requestAnimationFrame(tick);
        return;
      }

      const now = performance.now();
      if (now - lastTick > 60) {
        lastTick = now;
        try {
          const result = detector.detectForVideo(element, now);
          const faces = result.detections ?? [];
          const singleFace = faces.length === 1;

          if (singleFace) {
            if (holdStartRef.current === null) holdStartRef.current = now;
            const held = now - holdStartRef.current;
            const next = Math.min(1, held / HOLD_MS);
            if (next !== progressRef.current) {
              progressRef.current = next;
              setProgress(next);
            }
            if (next >= 1) {
              const confidence = faces[0]?.categories?.[0]?.score ?? 0.9;
              scanningRef.current = false;
              stopCamera();
              void submitSession(confidence, scanMode === "check-out");
              return;
            }
          } else {
            holdStartRef.current = null;
            if (progressRef.current > 0) {
              progressRef.current = Math.max(0, progressRef.current - 0.04);
              setProgress(progressRef.current);
            }
          }
        } catch {
          // A dropped frame should never end the scan; retry next frame.
        }
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
  }, [stopCamera, submitSession, isCheckedOut, scanMode]);

  const startCamera = useCallback(async (mode: "check-in" | "check-out") => {
    setScanMode(mode);
    const token = startTokenRef.current + 1;
    startTokenRef.current = token;
    setError(null);
    setMessage(null);
    setProgress(0);
    progressRef.current = 0;
    setPhase("starting");

    if (!navigator.mediaDevices?.getUserMedia) {
      setPhase("error");
      setError("This browser cannot access a camera. Try Chrome, Edge or Safari on localhost or HTTPS.");
      return;
    }

    const watchdog = window.setTimeout(() => {
      if (!mountedRef.current || startTokenRef.current !== token) return;
      startTokenRef.current += 1;
      stopCamera();
      setPhase("error");
      setError("The camera is taking longer than expected. Check your browser permissions and try again.");
    }, 20000);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 640 } },
        audio: false,
      });
      if (!mountedRef.current || startTokenRef.current !== token) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      window.clearTimeout(watchdog);
      streamRef.current = stream;

      const video = videoRef.current;
      if (!video) throw new Error("The camera preview is not ready yet.");
      video.srcObject = stream;
      await video.play();

      if (!detectorRef.current) {
        const vision = await import("@mediapipe/tasks-vision");
        const fileset = await vision.FilesetResolver.forVisionTasks(WASM_PATH);
        try {
          detectorRef.current = await vision.FaceDetector.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: MODEL_PATH, delegate: "GPU" },
            runningMode: "VIDEO",
            minDetectionConfidence: 0.6,
          });
        } catch {
          detectorRef.current = await vision.FaceDetector.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: MODEL_PATH, delegate: "CPU" },
            runningMode: "VIDEO",
            minDetectionConfidence: 0.6,
          });
        }
      }

      if (!mountedRef.current || startTokenRef.current !== token) return;
      setPhase("scanning");
      setMessage("Center your face in the circle and hold still.");
      startScanLoop();
    } catch (cameraError) {
      stopCamera();
      if (!mountedRef.current || startTokenRef.current !== token) return;
      setPhase("error");
      const name =
        cameraError && typeof cameraError === "object" && "name" in cameraError
          ? String((cameraError as { name: unknown }).name)
          : "";
      if (name === "NotAllowedError" || name === "SecurityError") {
        setError("Camera access was blocked. Allow camera permission in your browser and try again.");
      } else if (name === "NotFoundError" || name === "OverconstrainedError") {
        setError("No camera was found on this device. Connect a webcam and try again.");
      } else {
        setError(
          cameraError instanceof Error
            ? cameraError.message
            : "The camera could not start. Check permissions and try again.",
        );
      }
    } finally {
      window.clearTimeout(watchdog);
    }
  }, [startScanLoop, stopCamera, isCheckedOut, scanMode]);

  const restart = () => {
    startTokenRef.current += 1;
    stopCamera();
    try { detectorRef.current?.close(); } catch { /* ignore */ }
    detectorRef.current = null;
    setProgress(0);
    progressRef.current = 0;
    setSavedRecord(null);
    setError(null);
    setMessage(null);
    setPhase("idle");
  };

  const isBusy = phase === "starting" || phase === "saving";
  const lateMinutes = savedRecord?.checkInTime ? minutesLate(savedRecord.checkInTime, shiftStart, graceMinutes) : 0;
  const elapsedMinutes = savedRecord?.checkInAt && savedRecord?.checkOutAt
    ? (new Date(savedRecord.checkOutAt).getTime() - new Date(savedRecord.checkInAt).getTime()) / 60000
    : savedRecord?.checkInAt
      ? (new Date().getTime() - new Date(savedRecord.checkInAt).getTime()) / 60000
      : 0;
  const shiftLabel = formatShiftLabel(shiftStart, shiftEnd);

  return (
    <section className="panel face-session-card" aria-labelledby="face-session-title">
      <div className="face-session-head">
        <div>
          <p className="eyebrow">FACE-CAM {isCheckedOut ? "CHECK-OUT" : isCheckedIn ? "ACTIVE SESSION" : "CHECK-IN"}</p>
          <h2 id="face-session-title">
            {isCheckedOut ? "You're checked out." : isCheckedIn ? "Session active" : "Look at the camera"}
          </h2>
          <p>
            {isCheckedOut
              ? `Session complete. Working hours: ${formatDuration(Math.max(0, elapsedMinutes))}.`
              : isCheckedIn
                ? `Checked in at ${savedRecord.checkInTime}. ${formatDuration(Math.max(0, elapsedMinutes))} elapsed.`
                : `A face is detected on your device only. Shift: ${shiftLabel}. Check-ins after ${shiftStart} (+${graceMinutes}m grace) are marked late.`}
          </p>
        </div>
        <div className="face-session-meta">
          <span className="meta-item">
            <Clock size={14} aria-hidden="true" />
            {clock}
          </span>
          {isCheckedIn && (
            <span className="meta-item">
              <Timer size={14} aria-hidden="true" />
              {formatHMS(elapsedSeconds)}
            </span>
          )}
          {isCheckedOut && savedRecord.shiftFlag && (
            <span className="meta-item shift-flag">
              {savedRecord.shiftFlag === "Early Leave" ? <TriangleAlert size={13} aria-hidden="true" /> : <Clock size={13} aria-hidden="true" />}
              {savedRecord.shiftFlag}
            </span>
          )}
          <span className="meta-item">
            <ShieldCheck size={14} aria-hidden="true" />
            {shiftLabel}
          </span>
        </div>
      </div>

      {/* Strictly centered circular camera frame */}
      <div className="face-wrap">
        <div className="face-frame">
          <video
            ref={videoRef}
            className="face-video"
            playsInline
            muted
            autoPlay
            aria-label="Camera preview for face verification"
            style={{ transform: "scaleX(-1)" }}
          />

          {!showVerified && phase !== "scanning" && phase !== "starting" && (
            <div className="face-placeholder" aria-hidden="true">
              <span className="face-placeholder-icon">
                {phase === "error" ? <CameraOff size={30} /> : <Camera size={30} />}
              </span>
              <span>{phase === "error" ? "Camera paused" : "Camera off"}</span>
            </div>
          )}

          {phase === "starting" && (
            <div className="face-placeholder" role="status">
              <span className="face-placeholder-icon">
                <Loader2 size={30} className="spin" />
              </span>
              <span>Starting camera…</span>
            </div>
          )}

          {phase === "scanning" && (
            <>
              <span className="face-guide" aria-hidden="true" />
              <span className="face-scanline" aria-hidden="true" />
            </>
          )}

          {showVerified && (
            <div className="face-verified" role="status">
              <span className="face-tick" aria-hidden="true">
                <svg viewBox="0 0 52 52">
                  <circle className="face-tick-circle" cx="26" cy="26" r="24" />
                  <path className="face-tick-mark" d="M15 27.5 22.5 35 38 18" />
                </svg>
              </span>
              <strong>{isCheckedOut ? "Checked out" : savedRecord.status}</strong>
              <span>
                {isCheckedOut ? `at ${savedRecord.checkOutTime}` : `at ${savedRecord.checkInTime}`}
                {isCheckedOut && savedRecord.workingHours != null
                  ? ` · ${savedRecord.workingHours}h worked${savedRecord.shiftFlag ? ` (${savedRecord.shiftFlag})` : ""}`
                  : null}
              </span>
            </div>
          )}
        </div>

        {/* Animated status ring */}
        <svg className="face-ring" viewBox="0 0 100 100" aria-hidden="true">
          <circle className="face-ring-track" cx="50" cy="50" r={46} />
          <circle
            className={`face-ring-progress ${showVerified ? "is-complete" : ""}`}
            cx="50"
            cy="50"
            r={46}
            style={{ strokeDasharray: 2 * Math.PI * 46, strokeDashoffset: 2 * Math.PI * 46 * (1 - progress) }}
          />
        </svg>
      </div>

      {/* Late indicator (check-in only) */}
      {isCheckedIn && lateMinutes > 0 && (
        <div className="late-indicator">
          <TriangleAlert size={14} aria-hidden="true" />
          <span>Marked late by {lateMinutes} minute{lateMinutes === 1 ? "" : "s"}</span>
        </div>
      )}

      {/* Clear helper text below */}
      <div className="face-session-progress" aria-live="polite">
        {error ? (
          <p className="face-message face-message-error">
            <TriangleAlert size={15} aria-hidden="true" />
            <span>{error}</span>
          </p>
        ) : (
          <p className="face-message">
            {showVerified ? <Sparkles size={15} aria-hidden="true" /> : <ScanFace size={15} aria-hidden="true" />}
            <span>
              {message ??
                (showVerified
                  ? isCheckedOut
                    ? "Have a great rest of your day."
                    : "Have a productive day."
                  : "Your camera stays on this device.")}
            </span>
          </p>
        )}
      </div>

      {/* Action buttons */}
      <div className="face-session-actions">
        {phase === "error" ? (
          <button className="button button-primary" type="button" onClick={restart}>
            <RefreshCw size={16} aria-hidden="true" />
            Try again
          </button>
        ) : phase === "saving" || phase === "starting" ? (
          <button className="button button-primary" type="button" disabled>
            <Loader2 size={16} className="spin" aria-hidden="true" />
            {phase === "saving"
              ? isCheckedOut
                ? "Saving check-out…"
                : "Saving check-in…"
              : "Preparing camera…"}
          </button>
        ) : phase === "scanning" ? (
          <button
            className="button button-outline"
            type="button"
            onClick={() => {
              stopCamera();
              restart();
            }}
            disabled={isBusy}
          >
            <CameraOff size={16} aria-hidden="true" />
            Cancel scan
          </button>
        ) : showVerified && isCheckedOut ? (
          <>
            <div className="face-session-complete">
              <Check size={16} aria-hidden="true" />
              <span>Completed for today — resets tomorrow</span>
            </div>
            <div className="face-session-summary">
              <span><strong>Check In:</strong> {savedRecord.checkInTime}</span>
              <span><strong>Check Out:</strong> {savedRecord.checkOutTime}</span>
              <span>
                <strong>Hours Worked:</strong> {savedRecord.workingHours != null ? savedRecord.workingHours.toFixed(2) : "—"}h
              </span>
              {savedRecord.shiftStatus && (
                <span className={`shift-badge shift-${savedRecord.shiftStatus.toLowerCase().replace(" ", "-")}`}>
                  {savedRecord.shiftStatus}
                </span>
              )}
            </div>
          </>
        ) : (
          <div className="face-session-btn-row">
            <button
              className={`button ${(!isCheckedIn && !isCheckedOut) ? "button-primary button-glow" : "button-outline"}`}
              type="button"
              onClick={() => startCamera("check-in")}
              disabled={isBusy || isCheckedIn || isCheckedOut}
            >
              <Camera size={16} aria-hidden="true" />
              Check In
            </button>
            <button
              className={`button ${(isCheckedIn && !isCheckedOut) ? "button-primary button-glow" : "button-outline"}`}
              type="button"
              onClick={() => startCamera("check-out")}
              disabled={isBusy || !isCheckedIn || isCheckedOut}
            >
              <Clock size={16} aria-hidden="true" />
              Check Out
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
