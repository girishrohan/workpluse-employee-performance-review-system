"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Camera,
  CameraOff,
  Check,
  Loader2,
  RefreshCw,
  ScanFace,
  ShieldCheck,
  Sparkles,
  TriangleAlert,
} from "lucide-react";
import type { FaceDetector as FaceDetectorTask } from "@mediapipe/tasks-vision";
import type { AttendanceRecord } from "@/lib/attendance/types";

type Phase = "idle" | "starting" | "scanning" | "verified" | "saving" | "error";

const WASM_PATH = "/mediapipe/wasm";
const MODEL_PATH = "/models/blaze_face_short_range.tflite";
const HOLD_MS = 2400;
const RING_RADIUS = 46;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

/**
 * Circular face-cam check-in.
 *
 * The browser only uses the camera to prove a human face is present: MediaPipe
 * detects a face locally, a green ring fills while the face is held in frame,
 * and only then is the check-in sent to the server. The server re-checks the
 * session, role, date and duplicate state — the flag alone is never trusted for
 * authorization, only for the liveness gesture.
 */
export function FaceCheckIn({
  todayRecord,
  lateAfter,
  onCheckedIn,
}: {
  todayRecord: AttendanceRecord | null;
  lateAfter: string;
  onCheckedIn: (record: AttendanceRecord) => void;
}) {
  const [phase, setPhase] = useState<Phase>(todayRecord ? "verified" : "idle");
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [savedRecord, setSavedRecord] = useState<AttendanceRecord | null>(todayRecord);

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const detectorRef = useRef<FaceDetectorTask | null>(null);
  const rafRef = useRef<number | null>(null);
  const holdStartRef = useRef<number | null>(null);
  const scanningRef = useRef(false);
  const progressRef = useRef(0);
  const mountedRef = useRef(true);
  const startTokenRef = useRef(0);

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
      try {
        detectorRef.current?.close();
      } catch {
        // The detector may already be closed after an unmount.
      }
      detectorRef.current = null;
    };
  }, [stopCamera]);

  const submitCheckIn = useCallback(
    async (confidence: number) => {
      if (!mountedRef.current) return;
      setPhase("saving");
      setMessage("Face verified — checking you in…");

      try {
        const response = await fetch("/api/attendance/check-in", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ faceVerified: true, confidence }),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) {
          throw new Error(payload.error || "We couldn't save your check-in.");
        }

        const record = payload.record as AttendanceRecord;
        if (!mountedRef.current) return;
        setSavedRecord(record);
        setPhase("verified");
        setMessage(
          payload.alreadyMarked
            ? `You already checked in at ${record.checkInTime}.`
            : `Checked in at ${record.checkInTime} · ${record.status}`
        );
        onCheckedIn(record);
      } catch (submitError) {
        if (!mountedRef.current) return;
        setPhase("error");
        setError(
          submitError instanceof Error
            ? submitError.message
            : "We couldn't save your check-in. Please try again."
        );
      }
    },
    [onCheckedIn]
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
              void submitCheckIn(confidence);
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
          // A dropped frame should never end the scan; the next frame retries.
        }
      }

      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
  }, [stopCamera, submitCheckIn]);

  const startCamera = useCallback(async () => {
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

    // Some embedded browsers accept the camera request but never settle the
    // promise. Fail with a clear retry instead of leaving the card spinning.
    const watchdog = window.setTimeout(() => {
      if (!mountedRef.current || startTokenRef.current !== token) return;
      startTokenRef.current += 1;
      stopCamera();
      setPhase("error");
      setError(
        "The camera is taking longer than expected. Check your browser permissions and try again."
      );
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
            : "The camera could not start. Check permissions and try again."
        );
      }
    } finally {
      window.clearTimeout(watchdog);
    }
  }, [startScanLoop, stopCamera]);

  const restart = () => {
    startTokenRef.current += 1;
    stopCamera();
    try {
      detectorRef.current?.close();
    } catch {
      // Ignore a detector that has already been released.
    }
    detectorRef.current = null;
    setProgress(0);
    progressRef.current = 0;
    setSavedRecord(null);
    setError(null);
    setMessage(null);
    setPhase("idle");
  };

  const isBusy = phase === "starting" || phase === "saving";
  const showVerified = phase === "verified" && savedRecord;
  const ringOffset = RING_CIRCUMFERENCE * (1 - progress);

  return (
    <section className="panel checkin-card" aria-labelledby="checkin-title">
      <div className="checkin-card-head">
        <div>
          <p className="eyebrow">FACE-CAM CHECK-IN</p>
          <h2 id="checkin-title">
            {showVerified ? "You're checked in." : "Look at the camera to check in."}
          </h2>
          <p>
            {showVerified
              ? "Your attendance is verified and saved for today."
              : `A face is detected on your device only. Check-ins after ${lateAfter} are marked late.`}
          </p>
        </div>
        <span className={`checkin-badge ${showVerified ? "checkin-badge-done" : ""}`}>
          {showVerified ? <ShieldCheck size={14} /> : <ScanFace size={14} />}
          {showVerified ? "Verified" : "Live"}
        </span>
      </div>

      <div className={`face-frame ${phase === "scanning" ? "face-frame-live" : ""} ${showVerified ? "face-frame-done" : ""}`}>
        <video
          ref={videoRef}
          className="face-video"
          playsInline
          muted
          autoPlay
          aria-label="Camera preview for face verification"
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
            <strong>{savedRecord.status}</strong>
            <span>Checked in at {savedRecord.checkInTime}</span>
          </div>
        )}

        <svg className="face-ring" viewBox="0 0 100 100" aria-hidden="true">
          <circle className="face-ring-track" cx="50" cy="50" r={RING_RADIUS} />
          <circle
            className={`face-ring-progress ${showVerified ? "is-complete" : ""}`}
            cx="50"
            cy="50"
            r={RING_RADIUS}
            style={{ strokeDasharray: RING_CIRCUMFERENCE, strokeDashoffset: ringOffset }}
          />
        </svg>
      </div>

      <div className="checkin-progress" aria-live="polite">
        {error ? (
          <p className="checkin-message checkin-message-error">
            <TriangleAlert size={15} aria-hidden="true" />
            <span>{error}</span>
          </p>
        ) : (
          <p className="checkin-message">
            {showVerified ? <Sparkles size={15} aria-hidden="true" /> : <ScanFace size={15} aria-hidden="true" />}
            <span>{message ?? (showVerified ? "Have a productive day." : "Your camera stays on this device.")}</span>
          </p>
        )}

        {phase === "scanning" && (
          <div className="checkin-meter">
            <span style={{ width: `${Math.round(progress * 100)}%` }} />
          </div>
        )}
      </div>

      <div className="checkin-actions">
        {showVerified ? (
          <span className="checkin-done-note">
            <Check size={16} aria-hidden="true" />
            Attendance recorded for {savedRecord.employeeName}
          </span>
        ) : phase === "error" ? (
          <button className="button button-primary button-full" type="button" onClick={restart}>
            <RefreshCw size={16} aria-hidden="true" />
            Try again
          </button>
        ) : phase === "saving" || phase === "starting" ? (
          <button className="button button-primary button-full" type="button" disabled>
            <Loader2 size={16} className="spin" aria-hidden="true" />
            {phase === "saving" ? "Saving check-in…" : "Preparing camera…"}
          </button>
        ) : phase === "scanning" ? (
          <button
            className="button button-outline button-full"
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
        ) : (
          <button className="button button-primary button-full" type="button" onClick={startCamera}>
            <Camera size={16} aria-hidden="true" />
            Start face check-in
          </button>
        )}
      </div>
    </section>
  );
}
