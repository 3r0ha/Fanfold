import { Grid2X2, ImagePlus, Replace, Trash2, Video } from "lucide-react";
import { useId, useRef, useState } from "react";
import { placements, type Banner } from "../shared/banner.ts";
import type { Stage } from "../shared/scenario.ts";
import { Art } from "./Art";
import { frameCrop, previewFrameError } from "./bannerFit.ts";

type View = "sample" | "grid" | "local";

function SlotOutline({ id }: { id: Banner["placement"] }) {
  const { x, y, width, height } = placements[id];
  return (
    <span
      aria-hidden
      className="dn-ad-outline"
      style={{
        left: x + "%",
        top: y + "%",
        width: width + "%",
        height: height + "%",
      }}
    />
  );
}

export function SponsorFrame({ stage }: { stage: Stage }) {
  const [view, setView] = useState<View>("sample");
  const [frame, setFrame] = useState<"exact" | "cropped">();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const localButton = useRef<HTMLButtonElement>(null);
  const privacy = useId();
  const slot = stage.banner;

  // Only the canvas holds the reference pixels. The file input has no name,
  // is reset on selection and never goes through the media upload endpoint.
  async function pick(file: File) {
    const problem = previewFrameError(file);
    if (problem) {
      setError(problem);
      return;
    }
    const target = canvas.current;
    if (!target || busy) return;
    setError("");
    setBusy(true);
    try {
      const source = await createImageBitmap(file);
      try {
        if (canvas.current !== target) return;
        const area = frameCrop(source);
        const context = target.getContext("2d");
        if (!context) throw Error();
        target.width = 1600;
        target.height = 900;
        context.drawImage(
          source,
          area.left,
          area.top,
          area.width,
          area.height,
          0,
          0,
          target.width,
          target.height,
        );
        setFrame(area.cropped ? "cropped" : "exact");
        setView("local");
      } finally {
        source.close();
      }
    } catch {
      setError("Couldn’t read this frame. Choose a different image.");
    } finally {
      setBusy(false);
    }
  }

  function remove() {
    if (canvas.current) canvas.current.width = 0;
    setFrame(undefined);
    setError("");
    if (view === "local") setView("sample");
    localButton.current?.focus();
  }

  return (
    <>
      <div className="ff-stage" data-backdrop={view} aria-busy={busy}>
        {view === "sample" && (
          <img
            className="dn-demo-host"
            src="/portrait.png"
            alt="Sample camera feed"
            width="1672"
            height="941"
            onError={() => setView("grid")}
          />
        )}
        <canvas
          ref={canvas}
          hidden={view !== "local"}
          className="dn-demo-host"
          aria-label="Your local reference frame"
        />
        {view === "grid" && slot && <SlotOutline id={slot.placement} />}
        <Art
          stage={stage}
          count={0}
          score={0}
          remaining={stage.seconds}
          elapsed={0}
          preview
        />
      </div>
      <fieldset
        className="dn-ad-backdrops"
        aria-label="Preview background"
        disabled={busy}
      >
        <button
          type="button"
          aria-pressed={view === "sample"}
          onClick={() => setView("sample")}
        >
          <Video size={15} aria-hidden />
          Sample
        </button>
        <button
          type="button"
          aria-pressed={view === "grid"}
          onClick={() => setView("grid")}
        >
          <Grid2X2 size={15} aria-hidden />
          Grid
        </button>
        <button
          type="button"
          aria-pressed={view === "local"}
          aria-describedby={privacy}
          ref={localButton}
          onClick={() => (frame ? setView("local") : input.current?.click())}
          disabled={busy}
        >
          <ImagePlus size={15} aria-hidden />
          {busy ? "Opening…" : "Your frame"}
        </button>
      </fieldset>
      <input
        hidden
        type="file"
        ref={input}
        accept="image/png,image/jpeg,image/webp"
        aria-label="Choose a local reference frame"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void pick(file);
        }}
      />
      <div className="dn-ad-local">
        <small id={privacy}>
          Your frame stays in this tab.
          {frame === "cropped" && " Preview centred and cropped to 16:9."}
        </small>
        {frame && (
          <div>
            <button
              type="button"
              aria-label="Replace local frame"
              title="Replace local frame"
              onClick={() => input.current?.click()}
              disabled={busy}
            >
              <Replace size={16} aria-hidden />
            </button>
            <button
              type="button"
              aria-label="Remove local frame"
              title="Remove local frame"
              onClick={remove}
              disabled={busy}
            >
              <Trash2 size={16} aria-hidden />
            </button>
          </div>
        )}
      </div>
      {error && <small role="alert">{error}</small>}
    </>
  );
}
