import { obsStatus } from "./obs.ts";

// Inspect the uploaded artwork only, once when the SVG image loads. An empty
// transparent PNG still has a layout box. Never sample pixels from the camera.
const visibleImages = new WeakSet<SVGImageElement>();
export function maskImageReady(image: SVGImageElement, loaded: boolean) {
  visibleImages.delete(image);
  if (!loaded) return;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 100;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(image, 0, 0, 100, 100);
    const pixels = ctx.getImageData(0, 0, 100, 100).data;
    for (let i = 3; i < pixels.length; i += 4) {
      if (pixels[i]) {
        visibleImages.add(image);
        break;
      }
    }
  } catch {
    // Missing or unreadable artwork cannot confirm a mask frame.
  }
}

function visibleMask(svg: SVGSVGElement) {
  if (!svg.isConnected) return false;
  const root = getComputedStyle(svg);
  if (root.visibility !== "visible" || Number(root.opacity) === 0) return false;
  const view = svg.getBoundingClientRect();
  for (const piece of svg.querySelectorAll<SVGGElement>("[data-mask-piece]")) {
    if (piece.dataset.maskPiece === "image") {
      const image = piece.querySelector("image");
      if (!image || !visibleImages.has(image)) continue;
    }
    const style = getComputedStyle(piece);
    if (style.visibility !== "visible" || Number(style.opacity) === 0) continue;
    const box = piece.getBoundingClientRect();
    // The full-screen output crops wide or tall video to fill its viewport.
    if (
      Math.max(0, view.left, box.left) <
        Math.min(window.innerWidth, view.right, box.right) &&
      Math.max(0, view.top, box.top) <
        Math.min(window.innerHeight, view.bottom, box.bottom)
    )
      return true;
  }
  return false;
}

type Frame = Pick<
  VideoFrameCallbackMetadata,
  "presentedFrames" | "mediaTime" | "presentationTime"
>;

// currentTime may advance even when the camera stops delivering frames. Only
// accept frames actually presented by the video compositor. A sample can be
// consumed once, after React commits the artwork for that same detection.
export function maskSampler(video: HTMLVideoElement, stream: MediaStream) {
  let count = 0;
  let time = -Infinity;
  let sent = -Infinity;
  function live() {
    return (
      document.visibilityState === "visible" &&
      video.isConnected &&
      video.srcObject === stream &&
      !video.paused &&
      !video.ended &&
      !video.seeking &&
      !video.error &&
      video.readyState >= 2 &&
      video.videoWidth > 0 &&
      video.videoHeight > 0 &&
      stream.active &&
      stream
        .getVideoTracks()
        .some(
          (track) =>
            track.readyState === "live" && track.enabled && !track.muted,
        )
    );
  }
  return ({ presentedFrames, mediaTime, presentationTime }: Frame) => {
    if (
      !Number.isSafeInteger(presentedFrames) ||
      presentedFrames <= count ||
      !Number.isFinite(mediaTime) ||
      mediaTime <= time
    )
      return;
    count = presentedFrames;
    time = mediaTime;
    if (!live()) return;
    let consumed = false;
    return (svg: SVGSVGElement | null, send: () => void) => {
      if (consumed || count !== presentedFrames) return;
      consumed = true;
      const now = performance.now();
      const age = now - presentationTime;
      if (
        !svg ||
        !(age >= 0 && age < 200) ||
        now - sent < 180 ||
        !live() ||
        obsStatus() === "standby" ||
        video.checkVisibility?.({
          checkOpacity: true,
          checkVisibilityCSS: true,
        }) === false ||
        !visibleMask(svg)
      )
        return;
      sent = now;
      send();
    };
  };
}
