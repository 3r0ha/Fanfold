import { useEffect, useRef, useState, type ReactNode } from "react";
import { X, Download } from "lucide-react";
import type { Scenario, Stage } from "../shared/scenario.ts";
import { exits, insert, link } from "./document";

export function Dialog({
  title,
  width,
  children,
  close,
}: {
  title: string;
  width: number;
  children: ReactNode;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      aria-labelledby="modal-heading"
      ref={ref}
      className="studio-modal"
      style={{ width }}
      onCancel={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      onKeyDown={(e) => {
        if (
          e.key === "Escape" &&
          (e.target as Element).closest("dialog") === e.currentTarget
        ) {
          e.preventDefault();
          close();
        }
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          const r = e.currentTarget.getBoundingClientRect();
          if (
            e.clientX < r.left ||
            e.clientX > r.right ||
            e.clientY < r.top ||
            e.clientY > r.bottom
          )
            close();
        }
        if (
          (e.target as HTMLElement).closest(
            'a[href^="#"]:not([target="_blank"])',
          )
        )
          close();
      }}
    >
      <header>
        <h2 id="modal-heading">{title}</h2>
        <button
          type="button"
          className="icon-btn"
          aria-label="Close dialog"
          onClick={close}
        >
          <X size={19} />
        </button>
      </header>
      {children}
    </dialog>
  );
}

export function Details({
  doc,
  apply,
}: {
  doc: Scenario;
  apply: (doc: Scenario) => void;
}) {
  const [next, set] = useState(doc);
  return (
    <form
      className="ff-edit-form"
      onSubmit={(e) => {
        e.preventDefault();
        apply(next);
      }}
    >
      <label>
        Scenario name
        <input
          value={next.name}
          maxLength={48}
          required
          onChange={(e) => set({ ...next, name: e.target.value })}
        />
      </label>
      <label>
        What happens on stream
        <textarea
          rows={3}
          value={next.description}
          required
          maxLength={160}
          onChange={(e) => set({ ...next, description: e.target.value })}
        />
      </label>
      <div className="ff-distribute">
        <button
          type="button"
          className="btn"
          onClick={() => {
            const url = URL.createObjectURL(
              new Blob([JSON.stringify(next, null, 2)], {
                type: "application/json",
              }),
            );
            const a = document.createElement("a");
            a.href = url;
            a.download = next.name + ".json";
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 2000);
          }}
        >
          <Download size={15} />
          Export JSON
        </button>
        <button type="submit" className="btn primary">
          Apply changes
        </button>
      </div>
    </form>
  );
}
export function duplicate(doc: Scenario, stage: Stage) {
  const id = "b" + crypto.randomUUID().slice(0, 7);
  const copy = { ...stage, id, title: stage.title.slice(0, 45) + " copy" };
  const inputs = doc.stages.flatMap((b) =>
    exits(b)
      .filter((e) => e.to === stage.id)
      .map((e) => ({ b, e })),
  );
  const alt = inputs[1];
  if (alt)
    return {
      id,
      doc: {
        ...doc,
        stages: [
          ...doc.stages.map((b) => (b === alt.b ? link(b, alt.e.exit, id) : b)),
          copy,
        ],
      },
    };
  if (stage.choices.length) return { id, doc: insert(doc, stage.id, 0, copy) };
  return { id, doc: { ...doc, stages: [...doc.stages, copy] } };
}
