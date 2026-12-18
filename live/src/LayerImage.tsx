import { ImagePlus, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

const MB = 1024 * 1024;
type Ready = { png: Blob; name: string; width: number; height: number };

// Only send decoded pixels to the local media library, without the original
// file name, metadata or embedded color profiles.
async function convert(source: File): Promise<Ready> {
  if (!["image/png", "image/jpeg", "image/webp"].includes(source.type))
    throw Error("Choose a PNG, JPEG or WebP file.");
  if (!source.size || source.size > 24 * MB)
    throw Error("Choose an image up to 24 MB.");
  const image = await createImageBitmap(source);
  try {
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d");
    if (!context) throw Error("Image processing is unavailable.");
    const longest = Math.max(image.width, image.height);
    // Keep transparency. Downsize heavy photographs until the encoded PNG fits.
    let scale = Math.min(1, 2048 / longest);
    for (let attempt = 0; attempt < 4; attempt++) {
      const width = Math.max(1, Math.round(image.width * scale));
      const height = Math.max(1, Math.round(image.height * scale));
      canvas.width = width;
      canvas.height = height;
      context.imageSmoothingQuality = "high";
      context.drawImage(image, 0, 0, width, height);
      const png = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, "image/png"),
      );
      if (!png) throw Error("Couldn’t prepare this image.");
      if (png.size <= 4 * MB) return { png, width, height, name: source.name };
      scale *= 0.9 * Math.sqrt((4 * MB) / png.size);
    }
    throw Error("Try a smaller image.");
  } finally {
    image.close();
  }
}

function ImagePreview({ file }: { file: Ready }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let current = true;
    void createImageBitmap(file.png)
      .then((bitmap) => {
        if (ref.current && current) {
          const canvas = ref.current;
          canvas.width = file.width;
          canvas.height = file.height;
          canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
        }
        bitmap.close();
      })
      .catch(() => {
        /* The encoded size still identifies the selected file. */
      });
    return () => {
      current = false;
    };
  }, [file]);
  return <canvas ref={ref} aria-label={file.name} />;
}

export function LayerImage({
  replace,
  apply,
  close,
  purpose = "stage",
}: {
  replace: boolean;
  apply: (asset: string) => void;
  close: () => void;
  purpose?: "stage" | "banner";
}) {
  const heading = useId();
  const banner = purpose === "banner";
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<AbortController | null>(null);
  const [rights, setRights] = useState(false);
  const [ready, setReady] = useState<Ready>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    node.showModal();
    return () => {
      request.current?.abort();
      node.close();
    };
  }, []);

  async function pick(file: File) {
    setReady(undefined);
    setRights(false);
    setBusy(true);
    setError("");
    try {
      setReady(await convert(file));
    } catch (error) {
      setError(
        error instanceof Error && !(error instanceof DOMException)
          ? error.message
          : "Couldn’t read this file. Try another image.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function upload() {
    if (!ready || !rights || busy) return;
    const controller = new AbortController();
    request.current = controller;
    setError("");
    setBusy(true);
    try {
      const response = await fetch("/api/media/image", {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(20000),
        ]),
        body: ready.png,
      });
      const data = await response.json();
      if (
        !response.ok ||
        typeof data.id !== "string" ||
        !/^[a-f0-9]{64}$/.test(data.id)
      )
        throw Error("Upload failed.");
      if (!controller.signal.aborted) apply(data.id);
    } catch {
      setError(
        "Couldn’t save the image. Check the studio server and try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      className="fi-image-dialog"
      data-purpose={purpose}
      ref={dialog}
      onCancel={close}
      aria-labelledby={heading}
    >
      <div className="fi-line">
        <h2 id={heading}>
          {banner
            ? replace
              ? "Replace sponsor banner"
              : "Add a sponsor banner"
            : replace
              ? "Replace image"
              : "Add an image"}
        </h2>
        <button
          type="button"
          className="icon-btn"
          aria-label="Close image picker"
          onClick={close}
        >
          <X size={18} />
        </button>
      </div>
      <label className="fi-file">
        {ready ? <ImagePreview file={ready} /> : <ImagePlus size={32} />}
        <span aria-live="polite">
          {busy
            ? ready
              ? "Saving…"
              : "Preparing…"
            : ready
              ? "Choose another image"
              : "Choose an image"}
        </span>
        <small>
          {ready
            ? `${ready.name} · ${ready.width} × ${ready.height}`
            : "PNG, JPEG or WebP up to 24 MB"}
        </small>
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void pick(file);
            e.target.value = "";
          }}
        />
      </label>
      {error && (
        <p role="alert" className="fi-alert">
          {error}
        </p>
      )}
      <label className="fi-rights">
        <input
          type="checkbox"
          checked={rights}
          onChange={(e) => setRights(e.currentTarget.checked)}
          disabled={busy || !ready}
        />
        {banner
          ? "I have permission to show this image as a sponsor banner on stream."
          : "I have permission to use this image on stream."}
      </label>
      <p>
        {banner
          ? "Uploading stores the image in this studio. Anyone with its link can view it."
          : "Stored in this studio. The scenario JSON references this file by ID."}
      </p>
      <button
        className="btn primary"
        type="button"
        disabled={!ready || busy || !rights}
        onClick={upload}
      >
        {banner
          ? busy && ready
            ? "Uploading…"
            : replace
              ? "Replace banner"
              : "Upload banner"
          : replace
            ? "Replace image"
            : "Add to stage"}
      </button>
    </dialog>
  );
}
