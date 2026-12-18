import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  ImageOff,
  Plus,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { z } from "zod";
import {
  alignPack,
  packTiming,
  publishable,
  type Pack,
  type PackInput,
  type Sales,
} from "../shared/catalog.ts";
import { type Stage, type Layer, LayerSchema } from "../shared/scenario.ts";
import { Art } from "./Art";
import { api } from "./document";
import "./catalog.css";

type Props = {
  proposal?: PackInput;
  handle?: string;
  itemId?: string;
  stage: Stage;
  stages?: Stage[];
  onSelectStage?: (id: string) => void;
  selectedLayer: number | null;
  onApply: (layers: Layer[]) => void;
  onClose: () => void;
};

const guestKey = "fanfold.catalog.studio.v1";
function hasGuestCatalog() {
  if (typeof window === "undefined") return false;
  try {
    return z.uuid().safeParse(localStorage.getItem(guestKey)).success;
  } catch {
    return false;
  }
}
function studioId() {
  try {
    const saved = localStorage.getItem(guestKey);
    if (z.uuid().safeParse(saved).success && saved) return saved;
    const id = crypto.randomUUID();
    localStorage.setItem(guestKey, id);
    return id;
  } catch {
    throw Error("Allow site storage to keep this studio’s purchases.");
  }
}

async function catalog<T>(
  handle: string | undefined,
  path = "",
  body?: unknown,
): Promise<T> {
  const response = await fetch(`/api/catalog${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      ...(handle ? {} : { "X-Studio-Id": studioId() }),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(12000),
  });
  const result = await response.json();
  if (!response.ok)
    throw Error(result.message || "Could not reach the catalog.");
  return result;
}

const filters = {
  All: (p: Pack) => p.listed,
  Free: (p: Pack) => p.listed && !p.price,
  Paid: (p: Pack) => p.listed && !!p.price,
  Purchases: (p: Pack) => !!p.receipt,
  Published: (p: Pack) => p.mine,
};
type Filter = keyof typeof filters;
function countLayers(count: number) {
  return `${count} layer${count === 1 ? "" : "s"}`;
}
function waiting(pack: Pack) {
  return !!pack.receipt && !pack.owned && pack.receipt.status !== "cancelled";
}
function price(pack: Pack) {
  if (waiting(pack)) return "Processing";
  if (pack.receipt?.status === "cancelled") return "Cancelled";
  if (!pack.price) return "Free";
  return pack.owned && !pack.mine ? "Purchased" : `${pack.price} test CKB`;
}
function salesText(sales: Sales) {
  return `${sales.count} confirmed ${sales.count === 1 ? "sale" : "sales"} · ${sales.amount} test CKB`;
}
const destination =
  "Test CKB only. Check your statement for the receiving node. No cash payouts or withdrawals.";
const studioLicense =
  "Buyers may edit and broadcast in one studio. Redistribution is excluded. Public page message backgrounds and challenges require original or CC0 artwork.";
const errorText = (err: unknown) =>
  err instanceof Error ? err.message : "Could not reach the local catalog.";

function usePayments() {
  const [payments, setPayments] = useState<boolean>();
  useEffect(() => {
    let active = true;
    api<{ payments: boolean }>("config").then(
      (data) => {
        if (active) setPayments(data.payments);
      },
      () => {
        if (active) setPayments(false);
      },
    );
    return () => {
      active = false;
    };
  }, []);
  return payments;
}
// A saved listing opens the same publication form on top of Studio.
// Closing it leaves the first scene selected for editing or rehearsal.
export function ListingReview({
  proposal,
  handle,
  stage,
  close,
  done,
}: Pick<Props, "handle" | "stage"> & {
  proposal: PackInput;
  close: () => void;
  done: (pack: Pack) => void;
}) {
  const payments = usePayments();
  return (
    <Panel close={close}>
      <Publish
        handle={handle}
        proposal={proposal}
        stage={stage}
        payments={payments}
        selectedLayer={null}
        done={done}
      />
    </Panel>
  );
}

export function Catalog({
  proposal,
  stage,
  stages,
  onSelectStage,
  itemId,
  selectedLayer,
  onApply,
  onClose,
  handle,
}: Props) {
  const [hasGuest] = useState(hasGuestCatalog);
  const [packs, setPacks] = useState<Pack[] | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("All");
  const [unlistedOnly, setUnlistedOnly] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const openedFromList = useRef<string | null>(null);
  const [failure, setFailure] = useState("");
  const payments = usePayments();
  const rev = useRef(0);

  const reload = useCallback(async () => {
    const request = ++rev.current;
    try {
      const results = await catalog<Pack[]>(handle);
      if (request === rev.current) {
        setPacks(results);
        setFailure("");
      }
    } catch (error) {
      if (request === rev.current) setFailure(errorText(error));
    }
  }, [handle]);
  useEffect(() => {
    void reload();
    window.addEventListener("focus", reload);
    return () => {
      ++rev.current;
      window.removeEventListener("focus", reload);
    };
  }, [reload]);
  const poll = !!packs?.some(waiting);
  useEffect(() => {
    if (!poll) return;
    let active = true;
    async function refresh() {
      if (!document.hidden) await reload();
      if (active) timer = window.setTimeout(refresh, 2000);
    }
    let timer = window.setTimeout(refresh, 2000);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [reload, poll]);

  function update(pack: Pack) {
    ++rev.current;
    setPacks((prev) =>
      prev?.some((item) => item.id === pack.id)
        ? prev.map((item) => (item.id === pack.id ? pack : item))
        : [pack, ...(prev ?? [])],
    );
    setFailure("");
    void reload();
  }

  const search = query.trim().toLowerCase();
  const unlisted = packs?.filter((p) => p.mine && !p.listed).length ?? 0;
  const hidingListed = filter === "Published" && unlisted > 0 && unlistedOnly;
  const matches = packs?.filter(
    (p) =>
      filters[filter](p) &&
      (!hidingListed || !p.listed) &&
      [p.name, p.author, p.description].some((text) =>
        text.toLowerCase().includes(search),
      ),
  );
  const active = packs?.find((pack) => pack.id === itemId?.toLowerCase());
  const library = filter === "Published" || filter === "Purchases";
  const ownSales = packs?.filter((p) => p.mine && p.sales);
  const total = ownSales?.reduce(
    (sum, p) => ({
      count: sum.count + (p.sales?.count ?? 0),
      amount: sum.amount + (p.sales?.amount ?? 0),
    }),
    { count: 0, amount: 0 },
  );
  const clear = () => showLibrary("All");
  function showItem(id: string) {
    setPublishing(false);
    openedFromList.current = id;
    location.hash = `catalog/${id}`;
  }
  function showLibrary(next: Filter) {
    setFilter(next);
    setUnlistedOnly(false);
    setQuery("");
  }
  function dismiss() {
    if (openedFromList.current && openedFromList.current === itemId) {
      history.back();
    } else {
      location.replace("#catalog");
    }
    openedFromList.current = null;
  }

  return (
    <main className="fc-page">
      <div className="fc-wrap">
        <button className="fc-back" type="button" onClick={onClose}>
          <ArrowLeft size={16} /> <span>Back to {stage.title}</span>
        </button>
        <div className="fc-heading">
          <h1>Components</h1>
          <button
            className="btn primary"
            type="button"
            onClick={() => setPublishing(true)}
          >
            <Plus size={16} />
            <span>
              Publish<span className="fc-wide"> component</span>
            </span>
          </button>
        </div>
        <div className="fc-bar">
          <div className="fc-filters">
            {(Object.keys(filters) as Filter[]).map((name) => (
              <button
                key={name}
                type="button"
                aria-pressed={name === filter}
                onClick={() => {
                  setFilter(name);
                  setUnlistedOnly(false);
                }}
              >
                {name}
              </button>
            ))}
          </div>
          <label className="fc-search">
            <Search size={16} />
            <input
              type="search"
              value={query}
              aria-label="Search components"
              placeholder="Search by name or creator"
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
        </div>
        {failure && (
          <div role="alert" className="fc-problem">
            {failure}
            <button className="btn" type="button" onClick={reload}>
              Retry
            </button>
          </div>
        )}
        {!packs && !failure && <p role="status">Loading components…</p>}
        {itemId && packs && !active && !failure && (
          <div className="fc-problem" role="alert">
            <span>
              This component may have been unlisted. Already bought it? Check
              Purchases in the studio you used.
            </span>
            <button
              type="button"
              className="btn"
              onClick={() => {
                showLibrary("Purchases");
                dismiss();
              }}
            >
              Purchases
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                clear();
                dismiss();
              }}
            >
              Browse catalog
            </button>
          </div>
        )}
        {handle && hasGuest && library && (
          <p className="fc-guest-note">
            Looking for guest work? In this browser, choose your profile → Sign
            out → Catalog → {filter}. Guest items stay separate from @{handle}{" "}
            and its statement.
          </p>
        )}
        {filter === "Published" && total && !!ownSales?.length && (
          <div className="fc-totals">
            <div>
              <strong>All your designs · {salesText(total)}</strong>
              <p>{destination}</p>
            </div>
            <div className="fc-sales-links">
              {handle && (
                <a className="fc-link" href="#statement">
                  View statement <ArrowUpRight size={16} />
                </a>
              )}
              <button type="button" className="btn" onClick={reload}>
                <RefreshCw size={15} /> Refresh sales
              </button>
            </div>
          </div>
        )}
        {filter === "Published" && unlisted > 0 && (
          <label className="fc-agree fc-unlisted">
            <input
              type="checkbox"
              checked={hidingListed}
              onChange={(e) => setUnlistedOnly(e.target.checked)}
            />
            Show only unlisted designs ({unlisted})
          </label>
        )}
        {matches?.length === 0 && (
          <div className="fc-empty">
            <h2>
              {query
                ? "No matches"
                : filter === "Purchases"
                  ? "No purchases yet"
                  : filter === "Published"
                    ? "Nothing published yet"
                    : "No components here"}
            </h2>
            {query ? (
              <button
                className="btn"
                type="button"
                onClick={() => setQuery("")}
              >
                Clear search
              </button>
            ) : filter === "Published" ? (
              <button
                className="btn"
                type="button"
                onClick={() => setPublishing(true)}
              >
                Publish from “{stage.title}”
              </button>
            ) : (
              <button className="btn" type="button" onClick={clear}>
                Show all components
              </button>
            )}
          </div>
        )}
        <div className="fc-shelf" data-library={library}>
          {matches?.map((p) => (
            <button
              key={p.id}
              type="button"
              className="fc-item"
              data-listed={p.listed}
              onClick={() => showItem(p.id)}
            >
              <span className="fc-window">
                <Thumbnail key={String(p.listed)} pack={p} handle={handle} />
                <span className="fc-peek">
                  <ArrowUpRight size={20} />
                </span>
              </span>
              <span className="fc-meta">
                <strong>{p.name}</strong>
                <b>{price(p)}</b>
              </span>
              <span className="fc-meta fc-by">
                <span>
                  {p.mine && filter === "Published"
                    ? p.listed
                      ? "Listed"
                      : "Unlisted"
                    : `${p.author}${p.mine ? " (you)" : ""}${p.listed ? "" : " · Unlisted"}`}
                </span>
                <span>{countLayers(p.layerCount)}</span>
              </span>
              {filter === "Published" && p.mine && p.sales && (
                <span className="fc-sales">{salesText(p.sales)}</span>
              )}
            </button>
          ))}
        </div>
        <p className="fc-foot">
          {handle
            ? `Publishing as @${handle}.`
            : "Guest studio. Purchases stay in this browser."}{" "}
          {payments === false
            ? "Payments are off. Free and previously purchased components remain available."
            : "Paid components use test CKB on Fiber devnet."}
        </p>
      </div>
      {publishing && !active && (
        <Panel close={() => setPublishing(false)}>
          <Publish
            proposal={proposal}
            handle={handle}
            payments={payments}
            stage={stage}
            selectedLayer={selectedLayer}
            done={(p) => {
              update(p);
              showLibrary("Published");
              showItem(p.id);
            }}
          />
        </Panel>
      )}
      {active && (
        <Panel close={dismiss}>
          <Detail
            key={active.id + stage.id}
            handle={handle}
            payments={payments}
            pack={active}
            refresh={update}
            reload={reload}
            managed={(item) => {
              update(item);
              if (item.listed) setUnlistedOnly(false);
              if (filter !== "Published") showLibrary("Published");
            }}
            stage={stage}
            stages={stages}
            onSelectStage={onSelectStage}
            onApply={onApply}
            failure={failure}
            byAuthor={() => {
              setFilter("All");
              setQuery(active.author);
              dismiss();
            }}
          />
        </Panel>
      )}
    </main>
  );
}

function Panel({
  close,
  children,
}: {
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const panel = ref.current;
    panel?.showModal();
    return () => panel?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="fc-dialog"
      aria-labelledby="fc-title"
      onCancel={close}
    >
      <button
        className="icon-btn fc-close"
        type="button"
        onClick={close}
        aria-label="Close dialog"
      >
        <X size={18} />
      </button>
      {children}
    </dialog>
  );
}

// Private guest previews need a header, never an identity in a shareable URL.
// Public items and signed-in studios use the browser's native lazy image path.
function Thumbnail({ pack, handle }: { pack: Pack; handle?: string }) {
  const path = `/api/catalog/${pack.id}/preview.svg${pack.listed ? "" : "?library=1"}`;
  const privateGuest = !pack.listed && !handle;
  const [preview, setPreview] = useState<string>();
  const [failed, fail] = useState(false);
  useEffect(() => {
    if (!privateGuest) return;
    const request = new AbortController();
    let url: string | undefined;
    async function read() {
      try {
        const response = await fetch(path, {
          headers: { "X-Studio-Id": studioId() },
          cache: "no-store",
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(12000)]),
        });
        if (!response.ok) throw Error();
        const art = await response.blob();
        if (request.signal.aborted) return;
        url = URL.createObjectURL(art);
        setPreview(url);
      } catch {
        if (!request.signal.aborted) fail(true);
      }
    }
    void read();
    return () => {
      request.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [privateGuest, path]);
  if (failed)
    return (
      <span className="fc-preview-error">
        <ImageOff size={20} />
        Preview unavailable
      </span>
    );
  const src = privateGuest ? preview : path;
  return src ? (
    <img src={src} alt="" loading="lazy" onError={() => fail(true)} />
  ) : null;
}

function Preview({ stage, layers }: { stage: Stage; layers: Layer[] }) {
  const [offset, seek] = useState<number | null>(null);
  const timed = layers.some(
    (l) => l.delay || l.duration || (l.motion && l.motion !== "still"),
  );
  // An imported pack may run longer than the current Studio scene.
  const seconds = Math.max(stage.seconds, packTiming(layers).minimumSeconds);
  const scrubbing = timed && offset !== null;
  const at = scrubbing ? Math.min(offset, seconds - 0.1) : 0;
  return (
    <>
      <div className="fc-window">
        <Art
          preview={!scrubbing}
          scrub={scrubbing}
          stage={{ ...stage, wheel: undefined, banner: undefined, layers }}
          count={Math.ceil(stage.target / 2)}
          score={7}
          remaining={seconds - at}
          elapsed={at}
        />
      </div>
      {timed && (
        <div className="fc-timeline">
          <button
            type="button"
            className="fc-link"
            onClick={() => seek(scrubbing ? null : 0)}
          >
            {scrubbing ? "Show all layers" : "Preview timing"}
          </button>
          {scrubbing ? (
            <>
              <input
                type="range"
                aria-label="Component preview time"
                min={0}
                max={seconds - 0.1}
                step={0.1}
                value={at}
                onChange={(e) => seek(e.target.valueAsNumber)}
              />
              <span>{at.toFixed(1)} / {seconds}s</span>
            </>
          ) : (
            <span>Showing all layers</span>
          )}
        </div>
      )}
    </>
  );
}

function download(pack: PackInput) {
  const file = new Blob(
    [JSON.stringify({ ...pack, license: "CC0-1.0" }, null, 2)],
    { type: "application/json" },
  );
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = `${pack.name.replace(/[^\p{L}\p{N}-]+/gu, "-") || "component"}.json`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function Share({ id }: { id: string }) {
  const [status, set] = useState<"ready" | "copied" | "manual">("ready");
  const [manualLink, showLink] = useState("");
  useEffect(() => {
    if (status !== "copied") return;
    const timer = window.setTimeout(() => set("ready"), 2300);
    return () => window.clearTimeout(timer);
  }, [status]);
  async function copy() {
    const link = new URL(`#catalog/${id}`, location.origin + location.pathname)
      .href;
    try {
      await navigator.clipboard.writeText(link);
      set("copied");
    } catch {
      showLink(link);
      set("manual");
    }
  }
  return (
    <>
      <button
        type="button"
        className="fc-link"
        onClick={copy}
        aria-live="polite"
      >
        {status === "copied" ? <Check size={16} /> : <Copy size={16} />}
        {status === "copied" ? "Link copied" : "Copy link"}
      </button>
      {status === "manual" && (
        <label className="fc-field">
          Copy this component link
          <input
            readOnly
            value={manualLink}
            onFocus={(e) => e.currentTarget.select()}
          />
        </label>
      )}
    </>
  );
}

type DetailProps = Pick<
  Props,
  "stage" | "stages" | "onSelectStage" | "onApply" | "handle"
> & {
  payments?: boolean;
  pack: Pack;
  refresh: (p: Pack) => void;
  reload: () => Promise<void>;
  managed: (p: Pack) => void;
  failure: string;
  byAuthor: () => void;
};
function ListingControl({
  pack,
  managed,
  handle,
}: Pick<DetailProps, "pack" | "managed" | "handle">) {
  const [target, setTarget] = useState<boolean>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const confirming = target !== undefined && target !== pack.listed;
  const operation = pack.listed ? "Unlist" : "Relist";
  async function submit() {
    if (saving || !confirming) return;
    setSaving(true);
    setError("");
    try {
      managed(
        await catalog<Pack>(handle, `/${pack.id}/visibility`, {
          listed: target,
        }),
      );
      setTarget(undefined);
    } catch (error) {
      setError(errorText(error));
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="fc-listing" aria-label="Catalog visibility">
      <div className="fc-listing-heading">
        <strong role="status">
          {pack.listed ? <Eye size={16} /> : <EyeOff size={16} />}
          {pack.listed ? "Listed in catalog" : "Unlisted"}
        </strong>
        {!confirming && (
          <button
            className="btn"
            type="button"
            disabled={saving}
            onClick={() => {
              setError("");
              setTarget(!pack.listed);
            }}
          >
            {operation}
          </button>
        )}
      </div>
      {confirming && (
        <>
          <p>
            {pack.listed
              ? pack.price
                ? "Stop new purchases and remove the public preview? Orders in progress can finish. Buyers keep their licenses and receipts."
                : "Remove the preview and source from the catalog? Copies already shared keep their CC0 license."
              : `Restore the original link and offer this component ${pack.price ? `for ${pack.price} test CKB` : "for free under CC0"}?`}
          </p>
          <div className="fc-commands">
            <button
              type="button"
              className="btn"
              disabled={saving}
              onClick={() => {
                setError("");
                setTarget(undefined);
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={saving}
              onClick={submit}
            >
              {saving ? "Saving…" : `Confirm ${operation.toLowerCase()}`}
            </button>
          </div>
        </>
      )}
      {!pack.listed && !confirming && (
        <p>
          Find this design under Published. Relist it to restore the public
          link.
        </p>
      )}
      {error && (
        <div role="alert" className="fc-problem">
          {error}
        </div>
      )}
    </section>
  );
}
function Detail({
  pack: p,
  stage,
  stages,
  onSelectStage,
  onApply,
  refresh,
  reload,
  managed,
  failure,
  payments,
  handle,
  byAuthor,
}: DetailProps) {
  const [source, setSource] = useState<PackInput>();

  const [error, setError] = useState("");
  const [confirming, confirm] = useState(false);
  const [buying, buy] = useState(false);
  const [aligned, setAligned] = useState(false);
  const timing = source ? packTiming(source.layers) : p;
  const minimum = aligned ? timing.alignedSeconds : timing.minimumSeconds;
  const fitsTime = stage.seconds >= minimum;
  const readyLayers =
    source && p.owned
      ? (aligned ? alignPack(source.layers) : source.layers).map((layer) =>
          p.price && !p.mine ? { ...layer, sourcePack: p.id } : layer,
        )
      : undefined;
  const [replace, setReplace] = useState(false);
  const existing = stage.layers.length;
  const incoming = readyLayers?.length ?? p.layerCount;
  const total = existing + incoming;
  const fits = total <= 24;
  // Never preselect replacement, even when adding is unavailable.
  const placement = replace ? "replace" : fits ? "add" : "";
  const revision = useRef(0);
  const loadSource = useCallback(async () => {
    if (!p.owned) return;
    const request = ++revision.current;
    setError("");
    try {
      const result = await catalog<PackInput>(handle, `/${p.id}/source`);
      if (request === revision.current) setSource(result);
    } catch (err) {
      if (request === revision.current) {
        setError(errorText(err));
        void reload();
      }
    }
  }, [p.id, p.owned, handle, reload]);
  useEffect(() => {
    void loadSource();
    return () => {
      ++revision.current;
    };
  }, [loadSource]);

  async function purchase() {
    buy(true);
    setError("");
    try {
      const request =
        p.receipt?.status === "cancelled" ? { retryHash: p.receipt.hash } : {};
      refresh(await catalog<Pack>(handle, `/${p.id}/buy`, request));
    } catch (err) {
      setError(errorText(err));
      void reload();
    } finally {
      confirm(false);
      buy(false);
    }
  }

  return (
    <>
      <div className="fc-text">
        <h2 id="fc-title">{p.name}</h2>
        <div className="fc-attribution">
          <button
            type="button"
            className="fc-link"
            onClick={byAuthor}
            aria-label={`Search designs by ${p.author}`}
          >
            {p.author}
            {p.mine && " (you)"}
          </button>
          <span>
            {countLayers(p.layerCount)} · {p.minimumSeconds}s minimum
          </span>
          {p.listed && <Share id={p.id} />}
        </div>
      </div>
      {readyLayers ? (
        <Preview stage={stage} layers={readyLayers} />
      ) : (
        <div className="fc-window">
          <Thumbnail key={String(p.listed)} pack={p} handle={handle} />
        </div>
      )}
      <div className="fc-text">
        <p className="fc-blurb">{p.description}</p>
        {(p.owned || p.listed) && !waiting(p) && (
          <section className="fc-fit" aria-label="Scene capacity and timing">
            {stages && onSelectStage && stages.length > 1 ? (
              <label className="fc-field">
                Destination scene
                <select
                  value={stage.id}
                  disabled={buying}
                  onChange={(e) => onSelectStage(e.target.value)}
                >
                  {stages.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title} · {s.seconds}s
                      {s.seconds < timing.alignedSeconds
                        ? " · Too short"
                        : s.seconds < timing.minimumSeconds
                          ? " · Start at zero"
                          : ""}
                      {s.layers.length + incoming > 24 ? " · Replace only" : ""}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <strong>
                {stage.title} · {stage.seconds}s
              </strong>
            )}
            <p role="status" className={fits ? undefined : "fc-status"}>
              {existing} existing + {incoming} new = {total} layers (limit 24).
              {!fits &&
                ` Choose a scene with more room or replace all ${countLayers(existing)} in this scene.`}
            </p>
            {timing.alignedSeconds < timing.minimumSeconds && (
              <label className="fc-agree">
                <input
                  type="checkbox"
                  checked={aligned}
                  disabled={buying}
                  onChange={(e) => setAligned(e.target.checked)}
                />
                Start at zero · {timing.alignedSeconds}s minimum
              </label>
            )}
            {aligned && (
              <p>
                Moves the first cue to the start, preserving the gaps between
                layers.
              </p>
            )}
            {!fitsTime && (
              <p className="fc-status" role="status">
                This {stage.seconds}s scene cuts off part or all of the design.
                It needs {minimum}s.{" "}
                {stage.seconds >= timing.alignedSeconds
                  ? "Start at zero or choose a longer scene."
                  : "Choose a longer scene or extend it in Studio."}
              </p>
            )}
          </section>
        )}
        {p.mine ? (
          <ListingControl pack={p} managed={managed} handle={handle} />
        ) : (
          !p.listed && (
            <p className="fc-status">
              {p.owned
                ? "Unlisted. Your license and editable layers are still available."
                : waiting(p)
                  ? "Unlisted. Your existing order can still complete."
                  : "Unlisted. You can retry if the creator lists this design again."}
            </p>
          )
        )}
        {p.mine && p.sales && (
          <div className="fc-totals">
            <div>
              <strong>{salesText(p.sales)}</strong>
              <p>{destination}</p>
            </div>
          </div>
        )}
        <p>
          {p.price
            ? `Single-studio license. ${studioLicense}`
            : "CC0 1.0. Use, edit or share the source freely."}
        </p>
        {p.receipt && (
          <details className="fc-receipt">
            <summary>
              Fiber receipt · {p.receipt.amount} test CKB · {p.receipt.status}
            </summary>
            <p>Payment hash</p>
            <code>{p.receipt.hash}</code>
            <p>
              Invoice {p.receipt.invoice ?? "pending"} · Payment{" "}
              {p.receipt.payment ?? "pending"}
            </p>
          </details>
        )}
        {error && (
          <div role="alert" className="fc-problem">
            {error}
            {p.owned && (
              <button className="btn" type="button" onClick={loadSource}>
                Retry
              </button>
            )}
          </div>
        )}
        {p.owned ? (
          source && readyLayers ? (
            <>
              <label className="fc-field">
                <span>Layer placement</span>
                <select
                  value={placement}
                  onChange={(e) => setReplace(e.target.value === "replace")}
                >
                  {fits ? (
                    <option value="add">Add on top ({total}/24 layers)</option>
                  ) : (
                    <option value="">Choose placement</option>
                  )}
                  <option value="replace">
                    Replace {countLayers(existing)} with {incoming}
                  </option>
                </select>
              </label>
              <div className="fc-commands">
                {!p.price && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => download(source)}
                  >
                    <Download size={16} /> Source JSON
                  </button>
                )}
                <button
                  type="button"
                  className="btn accent"
                  disabled={!fitsTime || !placement}
                  onClick={() =>
                    onApply(
                      replace ? readyLayers : [...stage.layers, ...readyLayers],
                    )
                  }
                >
                  {replace
                    ? `Replace ${countLayers(existing)}`
                    : fits
                      ? "Add layers"
                      : "Apply layers"}
                </button>
              </div>
            </>
          ) : (
            !error && <p role="status">Loading editable layers…</p>
          )
        ) : waiting(p) ? (
          <div role="status" className="fc-status">
            <RefreshCw size={17} />{" "}
            {failure ||
              (p.receipt?.status === "error"
                ? "Checking the payment with Fiber. No second charge will be sent."
                : "Waiting for Fiber to confirm this purchase. You can close this window and return to Purchases.")}
          </div>
        ) : !p.listed ? null : !payments ? (
          <p role="status" className="fc-status">
            {payments === false
              ? "Fiber payments are off on this server. Choose a free component or open your Purchases."
              : "Checking payment availability…"}
          </p>
        ) : confirming ? (
          <>
            <p className="fc-status">
              This sends {p.price} test CKB from a shared local Fiber node. No
              real money is involved.{" "}
              {handle
                ? `Access follows @${handle} across devices.`
                : "Access stays with this browser’s guest studio."}
              {!fits && " Buying won’t replace any layers."}
              {!fitsTime &&
                " The current scene is too short. You’ll find this design under Purchases for later."}
            </p>
            <div className="fc-commands">
              <button
                type="button"
                className="btn"
                disabled={buying}
                onClick={() => confirm(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn accent"
                disabled={buying}
                onClick={purchase}
              >
                {buying ? "Submitting…" : `Confirm ${p.price} test CKB`}
              </button>
            </div>
          </>
        ) : (
          <div className="fc-commands">
            <button
              type="button"
              className="btn primary"
              onClick={() => confirm(true)}
            >
              {fitsTime ? "Buy for" : "Buy for later ·"} {p.price} test CKB
            </button>
          </div>
        )}
      </div>
    </>
  );
}

const openFile = z.strictObject({
  license: z.literal("CC0-1.0"),
  price: z.literal(0),
  name: z.string().max(48),
  author: z.string().max(40),
  description: z.string().max(160),
  layers: z.array(LayerSchema).min(1).max(24),
});
type PublishProps = Pick<
  Props,
  "stage" | "selectedLayer" | "handle" | "proposal"
> & {
  payments?: boolean;
  done: (p: Pack) => void;
};
function Publish({
  proposal,
  stage,
  selectedLayer,
  done,
  handle,
  payments,
}: PublishProps) {
  const [sample, chooseSample] = useState(false);
  const [mode, setMode] = useState(stage.layers.length ? "stage" : "file");
  const [imported, setImported] = useState<Layer[]>([]);
  const [name, setName] = useState(proposal?.name ?? stage.title.slice(0, 48));
  const [description, setDescription] = useState(
    proposal?.description ?? stage.prompt,
  );
  const [author, setAuthor] = useState(
    handle ? `@${handle}` : (proposal?.author ?? ""),
  );
  const [license, setLicense] = useState(
    proposal ? (proposal.price ? "paid" : "free") : handle ? "" : "free",
  );
  const paid = license === "paid";
  const [amount, setAmount] = useState(String(proposal?.price || 1));
  const unavailable = !license || (paid && (!payments || !handle));
  const [excluded, setExcluded] = useState<number[]>([]);
  const [rights, agree] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const selected =
    selectedLayer === null ? undefined : stage.layers[selectedLayer];
  const all =
    mode === "file"
      ? imported
      : mode === "layer" && selected
        ? [selected]
        : stage.layers;
  const eligible = all.filter(publishable);
  const layers = eligible.filter((_, i) => !excluded.includes(i));
  const visible = !!layers.length;

  const reading = useRef(0);
  async function read(file?: File) {
    const request = ++reading.current;
    agree(false);
    setExcluded([]);
    setImported([]);
    setError("");
    if (!file) return;
    try {
      if (file.size > 128 * 1024) throw Error();
      const parsed = openFile.parse(JSON.parse(await file.text()));
      if (request !== reading.current) return;
      setImported(parsed.layers);
      setName(parsed.name);
      setDescription(parsed.description);
    } catch {
      if (request !== reading.current) return;
      setError(
        "Choose a Fanfold CC0 source JSON file up to 128 KB with 1 to 24 layers.",
      );
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !visible || !rights || unavailable || (!handle && !sample))
      return;
    setBusy(true);
    setError("");
    try {
      const data: PackInput = {
        name,
        description,
        author,
        price: paid ? Number(amount) : 0,
        layers,
      };
      done(await catalog<Pack>(handle, "", data));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }
  if (
    !handle &&
    proposal &&
    (proposal.price || proposal.author.startsWith("@"))
  ) {
    return (
      <div className="fc-text fc-publish">
        <h2 id="fc-title">Review your listing</h2>
        <Preview stage={stage} layers={layers} />
        <strong>
          {name} · {paid ? `${amount} test CKB` : "Free · CC0 1.0"}
        </strong>
        <p>{description}</p>
        <p>
          Sign in to review the saved offer under your channel name. Nothing has
          been published.
        </p>
        <a className="btn primary" href="#account/login">
          Sign in and review
        </a>
        <a className="btn" href="#account">
          Create account
        </a>
      </div>
    );
  }
  if (!handle && !sample) {
    return (
      <div className="fc-text fc-publish">
        <h2 id="fc-title">Publish component</h2>
        {visible && <Preview stage={stage} layers={layers} />}
        <strong>Keep your work under your own name</strong>
        <p>
          Use a creator account to manage listings across devices, set a test
          price and see sales in your statement.
        </p>
        <a className="btn primary" href="#account">
          Create account <ArrowUpRight size={16} />
        </a>
        <p>
          Choose <b>Copy to Studio</b> if prompted after registration. Return to
          Catalog → Publish to choose layers and set your price.
        </p>
        <p>
          Already registered?{" "}
          <a className="fc-signin" href="#account/login">
            Sign in
          </a>
          , then open the guest project in Studio → Scenarios on this device.
        </p>
        <div className="fc-sample">
          <button
            type="button"
            className="btn"
            onClick={() => chooseSample(true)}
          >
            Publish a free guest sample
          </button>
          <p>
            Guest samples use CC0. You manage them here after signing out.
            Creating an account later won’t transfer them.
          </p>
        </div>
      </div>
    );
  }
  return (
    <form className="fc-text fc-publish" onSubmit={submit}>
      <h2 id="fc-title">
        {proposal ? "Review your listing" : "Publish component"}
      </h2>
      {proposal && (
        <p className="fc-status">
          {proposal.price
            ? `Proposed price · ${proposal.price} test CKB`
            : "Proposed license · CC0 1.0"}
          {handle &&
            proposal.author !== author &&
            ` · You’ll publish as ${author} instead of ${proposal.author}.`}
        </p>
      )}
      <p>
        Share visual layers in this local catalog. Stage rules and payment
        settings stay private.
      </p>
      {!handle && (
        <p className="fc-guest-note">
          Free guest sample. Manage it while signed out in this browser.{" "}
          <a className="fc-signin" href="#account">
            Create an account to sell
          </a>{" "}
          before publishing. Only your Studio project can be copied.
        </p>
      )}
      <label className="fc-field">
        Source
        <select
          value={mode}
          onChange={(e) => {
            ++reading.current;
            agree(false);
            setExcluded([]);
            setMode(e.target.value);
            setError("");
            setImported([]);
          }}
        >
          <option value="stage" disabled={!stage.layers.length}>
            Stage layers from “{stage.title}”
          </option>
          <option value="layer" disabled={!selected}>
            Selected layer
          </option>
          <option value="file">Import CC0 source JSON</option>
        </select>
      </label>
      {mode === "file" && (
        <input
          aria-label="CC0 source JSON"
          type="file"
          accept=".json,application/json"
          onChange={(e) => void read(e.target.files?.[0])}
        />
      )}
      {all.length > eligible.length && (
        <p className="fc-status">
          Excluded {countLayers(all.length - eligible.length)}. Images, hidden
          layers and fully transparent layers stay private.
          {all.some((layer) => layer.sourcePack) &&
            " Purchased layers can play in your studio only."}
          {!eligible.length && " Choose visible text or shapes in Studio."}
        </p>
      )}
      {eligible.length > 1 && (
        <details className="fc-layer-list" key={mode}>
          <summary>
            Choose layers · {layers.length} of {eligible.length} included
          </summary>
          <div>
            {eligible.map((l, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: order is fixed for the duration of a source selection
              <label key={i}>
                <input
                  type="checkbox"
                  checked={!excluded.includes(i)}
                  onChange={(e) => {
                    agree(false);
                    setExcluded(
                      e.target.checked
                        ? excluded.filter((v) => v !== i)
                        : [...excluded, i],
                    );
                  }}
                />
                <i style={{ backgroundColor: l.color }} aria-hidden />
                <span>
                  {i + 1}. {l.kind === "text" && l.text ? l.text : l.kind}
                </span>
              </label>
            ))}
          </div>
        </details>
      )}
      {!!eligible.length && !visible && (
        <p role="status">Choose at least one layer.</p>
      )}
      {visible && (
        <>
          <Preview stage={stage} layers={layers} />
          <p>
            Minimum scene length · {packTiming(layers).minimumSeconds}s with
            original timing.
          </p>
        </>
      )}
      <div className="fc-fields">
        <label className="fc-field">
          Component name
          <input
            required
            maxLength={48}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label className="fc-field">
          Creator
          <input
            required
            maxLength={40}
            readOnly={!!handle}
            placeholder="Channel or alias"
            value={author}
            onChange={(e) => setAuthor(e.target.value)}
          />
        </label>
      </div>
      <label className="fc-field">
        Description
        <input
          required
          maxLength={160}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </label>
      {handle && (
        <div className="fc-fields">
          <label className="fc-field">
            License
            <select
              required
              value={license}
              onChange={(e) => {
                agree(false);
                setLicense(e.target.value);
              }}
            >
              <option value="" disabled>
                Choose a license
              </option>
              <option value="free">Free · CC0 1.0</option>
              <option value="paid" disabled={!payments}>
                {payments === false
                  ? "Paid · Payments off"
                  : "Paid · Single studio"}
              </option>
            </select>
          </label>
          {paid && (
            <label className="fc-field">
              Price in test CKB
              <input
                required
                type="number"
                step={1}
                min={1}
                max={100}
                value={amount}
                onChange={(e) => {
                  agree(false);
                  setAmount(e.target.value);
                }}
              />
            </label>
          )}
        </div>
      )}
      {paid && payments === false && (
        <p className="fc-problem" role="alert">
          Payments are off. Your proposed price is saved. Return when payments
          are available to publish a paid listing.
        </p>
      )}
      {license && (
        <p>
          {paid
            ? `${studioLicense} ${destination}`
            : "Anyone can download, edit and redistribute CC0 layers, including for commercial use."}
        </p>
      )}
      <label className="fc-agree">
        <input
          type="checkbox"
          required
          checked={rights}
          disabled={unavailable}
          onChange={(e) => agree(e.target.checked)}
        />{" "}
        I have the rights to publish these layers under this license.
      </label>
      {error && (
        <div className="fc-problem" role="alert">
          {error}
        </div>
      )}
      <button
        type="submit"
        className="btn primary"
        disabled={!visible || busy || unavailable || !rights}
      >
        <Check size={16} />
        {busy
          ? "Publishing…"
          : handle
            ? paid
              ? `Publish for ${amount} test CKB`
              : license
                ? "Publish free under CC0"
                : "Publish to catalog"
            : "Publish free guest sample"}
      </button>
    </form>
  );
}
