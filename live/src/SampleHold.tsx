import { useEffect, useState } from "react";
import { Copy } from "lucide-react";
import { api } from "./document";

export type SampleHoldState = {
  amount: number;
  hash: string;
  status: "pending" | "held" | "paid" | "cancelled" | "error";
  invoice: string | null;
  decision: "settle" | "cancel" | null;
  address: string | null;
  deadline: number;
  now?: number;
};

export const finished = (s: SampleHoldState | null) =>
  s?.status === "paid" || s?.status === "cancelled";

export function useSampleConfig() {
  const [live, setLive] = useState(false);
  useEffect(() => {
    let on = true;
    api<{ sampleHolds?: boolean }>("config")
      .then((c) => on && setLive(c.sampleHolds === true))
      .catch(() => {});
    return () => {
      on = false;
    };
  }, []);
  return live;
}

// Poll the receiver's view of one sample payment until it settles or ends.
export function useSampleHold(id: string | null) {
  const [state, setState] = useState<SampleHoldState | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    setState(null);
    setError("");
    if (!id) return;
    let on = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = await api<SampleHoldState>(`partners/sample/holds/${id}`);
        if (!on) return;
        setState(withClock(next));
        setError("");
        if (finished(next)) return;
      } catch (e) {
        if (!on) return;
        setError((e as Error).message);
        if ((e as { status?: number }).status === 404) return;
      }
      if (on) timer = setTimeout(poll, 1500);
    };
    poll();
    return () => {
      on = false;
      clearTimeout(timer);
    };
  }, [id]);
  return {
    state,
    error,
    setState: (next: SampleHoldState) => setState(withClock(next)),
  };
}

// Count down against the server clock, not the visitor's.
function withClock(next: SampleHoldState): SampleHoldState {
  return next.now === undefined
    ? next
    : { ...next, deadline: next.deadline - next.now + Date.now() };
}

export function useSecondsLeft(deadline: number | undefined) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  return deadline === undefined
    ? 0
    : Math.max(0, Math.round((deadline - now) / 1000));
}

export const clock = (left: number) =>
  `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;

const short = (hash: string) => `${hash.slice(0, 10)}…${hash.slice(-8)}`;

const rpcCall = (invoice: string) =>
  `curl -s -X POST http://127.0.0.1:8227 -H 'Content-Type: application/json' \\
  -d '{"jsonrpc":"2.0","id":1,"method":"send_payment","params":[{"invoice":"${invoice}"}]}'`;

export function SampleInvoice({ state }: { state: SampleHoldState | null }) {
  const [copied, setCopied] = useState("");
  const left = useSecondsLeft(state?.deadline);
  const copy = (what: string, text: string) =>
    navigator.clipboard
      ?.writeText(text)
      .then(() => setCopied(what))
      .catch(() => {});
  if (!state)
    return <p role="status">Creating a Fiber invoice on CKB Testnet…</p>;
  if (state.decision || finished(state)) return <SampleOutcome state={state} />;
  if (state.status === "held")
    return (
      <p role="status" className="pex-live" data-state="held">
        <b>Fiber is holding {state.amount} test CKB.</b> Your node sent the
        payment and Fanfold’s node reports it as received. Fanfold keeps the
        payment secret until the spot ends, then settles or cancels. Finish
        within {clock(left)}, or Fanfold cancels the hold. Payment hash{" "}
        <code>{short(state.hash)}</code>
      </p>
    );
  if (!state.address)
    return <p role="status">Waiting for the receiving node…</p>;
  return (
    <div className="pex-invoice">
      <p>
        Pay this invoice from your own Fiber node on CKB Testnet. A channel to
        the public node <b>bottle</b> or <b>bracer</b> is enough. Expires in{" "}
        {clock(left)}.
      </p>
      <div className="pex-invoice-code">
        <code>{state.address}</code>
        <button
          type="button"
          className="btn"
          onClick={() => copy("invoice", state.address ?? "")}
        >
          <Copy size={15} aria-hidden />
          {copied === "invoice" ? "Copied" : "Copy invoice"}
        </button>
      </div>
      <details className="pex-rpc">
        <summary>Pay with one RPC call</summary>
        <p>Run this where your node’s RPC listens, by default on port 8227.</p>
        <pre>
          <code>{rpcCall(state.address)}</code>
        </pre>
        <button
          type="button"
          className="btn"
          onClick={() => copy("rpc", rpcCall(state.address ?? ""))}
        >
          <Copy size={15} aria-hidden />
          {copied === "rpc" ? "Copied" : "Copy command"}
        </button>
      </details>
      <p className="pex-limits">
        Your node then reports the payment as Inflight until Fanfold settles or
        cancels it. See the{" "}
        <a
          href="https://github.com/nervosnetwork/fiber/blob/v0.10.1/docs/public-nodes.md"
          target="_blank"
          rel="noreferrer"
        >
          public nodes guide
        </a>{" "}
        to open a testnet channel.
      </p>
    </div>
  );
}

export function SampleOutcome({ state }: { state: SampleHoldState }) {
  if (state.status === "paid")
    return (
      <p role="status" className="pex-live" data-state="paid">
        <b>Settled on Fiber testnet.</b> Fanfold released the preimage and its
        node reports the invoice as Paid. Your node should report Success for{" "}
        <code>{short(state.hash)}</code>.
      </p>
    );
  if (state.status === "cancelled")
    return (
      <p role="status" className="pex-live" data-state="cancelled">
        <b>Cancelled on Fiber testnet.</b> If your node paid, the {state.amount}{" "}
        test CKB are back in your channel and it reports Failed for{" "}
        <code>{short(state.hash)}</code>.
      </p>
    );
  return (
    <p role="status">
      {state.decision === "settle"
        ? "Settling the hold on Fiber…"
        : "Cancelling the hold on Fiber…"}
    </p>
  );
}
