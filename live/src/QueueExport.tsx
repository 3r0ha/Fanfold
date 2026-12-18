import { Download } from "lucide-react";
import { useState } from "react";
import type { Channel, Ticket } from "../shared/channel.ts";
import { Dialog } from "./Dialogs";
import { queueExport } from "./inboxItems";

function ExportReview({
  channel,
  requests,
  close,
}: {
  channel: Channel;
  requests: Ticket[];
  close: () => void;
}) {
  const [approved, allow] = useState(false);
  const [error, warn] = useState(false);
  const data = queueExport(channel, requests);
  const count = data.input.length;
  const json = JSON.stringify(data, null, 2);
  function save() {
    if (!approved || !count) return;
    try {
      const file = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(file);
      window.setTimeout(() => URL.revokeObjectURL(url), 10000);
      const link = document.createElement("a");
      link.href = url;
      link.download = "fanfold-queue.json";
      link.click();
      close();
    } catch {
      warn(true);
    }
  }
  return (
    <div className="iq-export">
      {count ? (
        <>
          <strong>
            Public page and {count} pending{" "}
            {count === 1 ? "request" : "requests"}
          </strong>
          <p>
            Save a local JSON file for <code>review_queue</code>. This includes
            the whole queue, oldest first, even when filters are on. Tests, host
            notes, request IDs and receipts stay out.
          </p>
          <p>
            Check for private links before sharing. Only share with an assistant
            you trust. Nothing is sent from here.
          </p>
          <details>
            <summary>Review the JSON</summary>
            <pre dir="ltr">{json}</pre>
          </details>
          <label>
            <input
              type="checkbox"
              checked={approved}
              onChange={(event) => allow(event.target.checked)}
            />
            Download names, messages and all links, including any private links.
          </label>
        </>
      ) : (
        <p>
          No pending viewer requests. Tests, waiting approvals and history stay
          out of the export.
        </p>
      )}
      {error && (
        <p role="alert">
          Couldn’t save the file. Check your browser’s download settings.
        </p>
      )}
      <div>
        <button type="button" className="btn" onClick={close}>
          {count ? "Cancel" : "Close"}
        </button>
        {count > 0 && (
          <button
            type="button"
            className="btn primary"
            disabled={!approved}
            onClick={save}
          >
            <Download size={16} /> Save JSON
          </button>
        )}
      </div>
    </div>
  );
}
export function QueueExport({
  channel,
  tickets,
  disabled,
}: {
  channel: Channel;
  tickets: Ticket[];
  disabled: boolean;
}) {
  const [open, show] = useState(false);
  // Polling can change the selection while the dialog is open. Reset
  // consent when the page revision or set of pending requests changes.
  return (
    <>
      <button
        className="btn iq-export-button"
        type="button"
        aria-label="Export for MCP"
        aria-haspopup="dialog"
        title="Export for MCP"
        disabled={disabled}
        onClick={() => show(true)}
      >
        <Download size={16} />
        <span>Export for MCP</span>
      </button>
      {open && (
        <Dialog title="Export for MCP" width={488} close={() => show(false)}>
          <ExportReview
            key={channel.revision + "-" + tickets.map((t) => t.id).join("-")}
            channel={channel}
            requests={tickets}
            close={() => show(false)}
          />
        </Dialog>
      )}
    </>
  );
}
