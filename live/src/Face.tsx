import { Camera, CameraOff, ImagePlus, RotateCcw } from "lucide-react";
import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useCallback,
  type RefObject,
} from "react";
import type { FaceLandmarker } from "@mediapipe/tasks-vision";
import type { Mask } from "../shared/scenario.ts";
import { MaskArt } from "./MaskArt";
import { maskSampler } from "./maskFrames";
import "./face.css";

type Props = {
  mask: Mask;
  output?: boolean;
  lastOutputFrame?: RefObject<number | null>;
  onMaskFrame?: () => void;
  onPick?: (i: number) => void;
  selected?: number;
  onMove?: (i: number, x: number, y: number) => void;
};
type Point = { x: number; y: number };
type Failure = { source: "camera" | "image" | "picker"; message: string };
const portrait = "/portrait.png";
const noFace = "No face in view. Face the camera in good light.";
const loading = "Finding face…";

// The wasm loader installs a global factory during initialization. Only one
// instance should be loading at a time, even if the user switches sources.
let initializing = Promise.resolve();
async function openTracker(live: boolean, signal: AbortSignal) {
  const task = initializing.then(async () => {
    signal.throwIfAborted();
    const { FaceLandmarker, FilesetResolver } =
      await import("@mediapipe/tasks-vision");
    const wasm = await FilesetResolver.forVisionTasks("/vision");
    signal.throwIfAborted();
    return FaceLandmarker.createFromOptions(wasm, {
      baseOptions: {
        modelAssetPath: "/vision/face_landmarker.task",
        delegate: "CPU",
      },
      runningMode: live ? "VIDEO" : "IMAGE",
      numFaces: 1,
    });
  });
  initializing = task.then(
    () => {},
    () => {},
  );
  return task;
}

function smooth(points: Point[], previous: Point[]): Point[] {
  if (points.length !== previous.length) return points;
  return points.map(({ x, y }, i) => {
    const prior = previous[i];
    // Preserve rapid expression changes, damp sub-pixel landmark jitter.
    const blend = Math.min(1, 0.52 + Math.hypot(prior.x - x, prior.y - y) * 22);
    return {
      x: prior.x + (x - prior.x) * blend,
      y: prior.y + (y - prior.y) * blend,
    };
  });
}

function release(stream: MediaStream | null) {
  for (const track of stream?.getTracks() ?? []) track.stop();
}
function reason(error: unknown) {
  switch (error instanceof Error && error.name) {
    case "NotAllowedError":
      return "Camera permission is off. Allow this site in your browser and retry.";
    case "NotFoundError":
      return "No camera found. Connect a camera and retry.";
    case "NotReadableError":
      return "Camera busy. Close other camera previews and retry.";
    default:
      return "This browser couldn’t start the camera. Try a local desktop browser.";
  }
}

export function Face({
  mask,
  output = false,
  lastOutputFrame,
  onMaskFrame,
  onPick,
  selected,
  onMove,
}: Props) {
  const image = useRef<HTMLImageElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const art = useRef<SVGSVGElement>(null);
  const activeMask = useRef(mask);
  const pending = useRef<{
    mask: Mask;
    points: Point[];
    report: (svg: SVGSVGElement | null, send: () => void) => void;
  } | null>(null);
  const upload = useRef<HTMLInputElement>(null);
  const camera = useRef<MediaStream | null>(null);
  const requests = useRef(0);
  const [live, setLive] = useState(false);
  const [asking, setAsking] = useState(false);
  const [file, setFile] = useState<File>();
  const [dimensions, setDimensions] = useState({ width: 16, height: 9 });
  const [points, setPoints] = useState<Point[]>([]);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState<Failure>();
  const [attempt, retry] = useState(0);
  // Changing the cue or callback must not restart the camera or the tracker.
  useLayoutEffect(() => {
    activeMask.current = mask;
    const sample = pending.current;
    if (!sample || sample.points !== points) return;
    pending.current = null;
    if (output && live && onMaskFrame && sample.mask === mask)
      sample.report(art.current, onMaskFrame);
  }, [live, mask, onMaskFrame, output, points]);
  const stop = useCallback((message = "") => {
    pending.current = null;
    requests.current++;
    release(camera.current);
    camera.current = null;
    setAsking(false);
    setLive(false);
    setError(message ? { source: "camera", message } : undefined);
  }, []);
  useEffect(() => {
    const close = () => stop();
    function onKeyDown(event: KeyboardEvent) {
      if (output && event.key === "Escape") close();
    }
    window.addEventListener("pagehide", close);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pagehide", close);
      window.removeEventListener("keydown", onKeyDown);
      requests.current++;
      release(camera.current);
      camera.current = null;
    };
  }, [output, stop]);

  async function start() {
    const number = ++requests.current;
    setError(undefined);
    setAsking(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: "user",
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 30, max: 60 },
        },
        audio: false,
      });
      if (number !== requests.current) {
        release(stream);
        return;
      }
      camera.current = stream;
      setAsking(false);
      setPoints([]);
      setNotice(loading);
      setLive(true);
    } catch (error) {
      if (number === requests.current) stop(reason(error));
    }
  }

  useEffect(() => {
    if (output && !live) return;
    const media = live ? video.current : image.current;
    if (!media) return;
    const controller = new AbortController();
    const { signal } = controller;
    const stream = camera.current;
    const sample =
      output && live && stream && media instanceof HTMLVideoElement
        ? maskSampler(media, stream)
        : undefined;
    const objectUrl = !live && file ? URL.createObjectURL(file) : undefined;
    let tracker: FaceLandmarker | undefined;
    let raf = 0;
    let videoFrame: number | undefined;
    let sourceReady = false;
    let previous: Point[] = [];
    let lastTimestamp = -Infinity;
    let lastVideoTime = -1;
    let width = 0,
      height = 0;
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d", { alpha: false });
    function detect(
      source: HTMLVideoElement | HTMLImageElement,
      now: number,
      frame?: VideoFrameCallbackMetadata,
    ) {
      if (!tracker || !context) return;
      const moving = source instanceof HTMLVideoElement;
      const w = moving ? source.videoWidth : source.naturalWidth;
      const h = moving ? source.videoHeight : source.naturalHeight;
      if (!w || !h) return;
      if (width !== w || height !== h) {
        width = w;
        height = h;
        setDimensions({ width, height });
        const scale = Math.min(1, 768 / Math.max(w, h));
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        previous = [];
      }
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
      const result = moving
        ? tracker.detectForVideo(canvas, now)
        : tracker.detect(canvas);
      // Report frame freshness locally regardless of whether a face was found.
      if (moving && output && lastOutputFrame) {
        const running = stream
          ?.getVideoTracks()
          .some(
            (track) =>
              track.readyState === "live" && track.enabled && !track.muted,
          );
        lastOutputFrame.current = running ? performance.now() : null;
      }
      const pts = result.faceLandmarks[0];
      previous = pts ? smooth(pts, previous) : [];
      const report = frame && sample?.(frame);
      pending.current =
        report && previous.length && activeMask.current.parts.length
          ? { mask: activeMask.current, points: previous, report }
          : null;
      setPoints(previous);
      setNotice(
        pts
          ? ""
          : moving
            ? noFace
            : "No face found. Try a clear, front-facing photo.",
      );
    }
    function failed() {
      if (signal.aborted) return;
      const message = sourceReady
        ? "Face tracking couldn’t start. Check the local model and browser graphics support."
        : live
          ? "Camera interrupted. Try starting it again."
          : "Photo unavailable. Try a different image.";
      if (live) stop(message);
      else {
        setNotice("");
        setError({ source: "image", message });
      }
    }
    function schedule(media: HTMLVideoElement) {
      // Older browsers can still preview and report camera health, but an
      // animation tick alone is not evidence that a new mask frame was shown.
      if (sample && typeof media.requestVideoFrameCallback === "function")
        videoFrame = media.requestVideoFrameCallback(next);
      else raf = requestAnimationFrame(next);
    }
    function next(now: number, frame?: VideoFrameCallbackMetadata) {
      if (signal.aborted || !(media instanceof HTMLVideoElement)) return;
      const videoTime = frame?.mediaTime ?? media.currentTime;
      // Skip duplicate camera frames. Limit synchronous CPU inference to 20 Hz.
      if (
        media.readyState >= 2 &&
        videoTime !== lastVideoTime &&
        now - lastTimestamp >= 50
      ) {
        lastTimestamp = now;
        lastVideoTime = videoTime;
        try {
          detect(media, now, frame);
        } catch {
          failed();
          return;
        }
      }
      schedule(media);
    }
    async function init() {
      setPoints([]);
      setNotice(loading);
      if (!media || !context) throw Error();
      if (media instanceof HTMLVideoElement) {
        if (!stream) throw Error();
        for (const track of stream.getVideoTracks())
          track.addEventListener(
            "ended",
            () => stop("Camera disconnected. Reconnect and retry."),
            { signal },
          );
        media.srcObject = stream;
        await media.play();
        signal.throwIfAborted();
        setDimensions({ width: media.videoWidth, height: media.videoHeight });
      } else {
        media.src =
          objectUrl ?? (attempt ? `${portrait}?retry=${attempt}` : portrait);
        await media.decode();
        signal.throwIfAborted();
        if (media.naturalWidth * media.naturalHeight > 32000000) throw Error();
        setDimensions({
          width: media.naturalWidth,
          height: media.naturalHeight,
        });
      }
      sourceReady = true;
      tracker = await openTracker(live, signal);
      if (signal.aborted) {
        tracker.close();
        return;
      }
      if (media instanceof HTMLVideoElement) schedule(media);
      else {
        detect(media, 0);
        tracker.close();
        tracker = undefined;
      }
    }
    void init().catch(failed);
    return () => {
      controller.abort();
      pending.current = null;
      if (lastOutputFrame) lastOutputFrame.current = null;
      cancelAnimationFrame(raf);
      tracker?.close();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      if (media instanceof HTMLVideoElement) {
        if (videoFrame !== undefined)
          media.cancelVideoFrameCallback(videoFrame);
        media.srcObject = null;
      }
    };
  }, [live, file, output, stop, attempt, lastOutputFrame]);

  const { width, height } = dimensions;
  const showSource = live || !output;
  const toggle = (
    <button
      type="button"
      className="ff-face-camera"
      onClick={() => (live || asking ? stop() : void start())}
    >
      {live || asking ? <CameraOff size={16} /> : <Camera size={16} />}
      {asking ? "Cancel" : live ? "Stop camera" : "Start camera"}
    </button>
  );
  return (
    <section
      className="ff-face"
      data-output={output}
      aria-label="Face mask preview"
    >
      <div className="ff-face-viewport">
        {showSource && (
          <div
            className="ff-face-frame"
            style={{
              aspectRatio: `${width}/${height}`,
              width: `${file && !live ? "min" : "max"}(100%, ${(100 * width) / height}cqh)`,
            }}
          >
            {live ? (
              <video aria-label="Local camera" ref={video} muted playsInline />
            ) : (
              <img ref={image} alt={file ? "Local photo" : "Sample portrait"} />
            )}
            {points.length > 0 && (
              <MaskArt
                svgRef={art}
                mask={mask}
                points={points}
                width={width}
                height={height}
                selected={selected}
                onPick={onPick}
                onMove={onMove}
              />
            )}
          </div>
        )}
        {!output && (notice || error) && (
          <div className="ff-face-notice" role="status">
            {error?.message || notice}
            {error && (
              <button
                type="button"
                onClick={() => {
                  setError(undefined);
                  if (error.source === "camera") void start();
                  else if (error.source === "picker") upload.current?.click();
                  else retry(attempt + 1);
                }}
              >
                Retry
              </button>
            )}
          </div>
        )}
        {output && !live && (
          <div className="ff-face-start">
            {toggle}
            <p role="status">
              {error?.message ||
                (asking
                  ? "Allow camera access to continue."
                  : "Camera only. Frames stay in this tab. Host sees readiness. Press Esc to stop.")}
            </p>
          </div>
        )}
        {output && live && <div className="ff-face-stop">{toggle}</div>}
      </div>
      {!output && (
        <div className="ff-face-tools">
          {toggle}
          <button
            type="button"
            disabled={asking || live}
            onClick={() => upload.current?.click()}
          >
            <ImagePlus size={16} />
            Local photo
          </button>
          {file && !live && (
            <button
              type="button"
              aria-label="Restore sample portrait"
              title="Restore sample portrait"
              onClick={() => {
                setError(undefined);
                setFile(undefined);
              }}
            >
              <RotateCcw size={15} />
            </button>
          )}
          <input
            type="file"
            hidden
            ref={upload}
            accept="image/png,image/jpeg,image/webp"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) return;
              if (
                !["image/png", "image/jpeg", "image/webp"].includes(
                  file.type,
                ) ||
                file.size > 12 * 1024 * 1024
              ) {
                setError({
                  source: "picker",
                  message: "Choose a PNG, JPEG or WebP under 12 MB.",
                });
                return;
              }
              setError(undefined);
              setFile(file);
            }}
          />
        </div>
      )}
    </section>
  );
}
