import type { HostSetup } from "../shared/assistStudio.ts";
import { CampaignVisit } from "./CampaignVisit";
import "@fontsource-variable/archivo";
import "./base.css";
import {
  useEffectEvent,
  useCallback,
  lazy,
  Suspense,
  useEffect,
  useReducer,
  useState,
  useRef,
} from "react";
import { createRoot } from "react-dom/client";
import {
  Inbox as InboxIcon,
  ChartNoAxesColumn,
  UserRound,
  Link2,
  LogOut,
  Paintbrush,
  Radio,
  MonitorPlay,
  PanelsTopLeft,
  UsersRound,
  Handshake,
  Boxes,
  FolderOpen,
  History as HistoryIcon,
  ReceiptText,
  Undo2,
  Redo2,
  Play,
  Plus,
  ChevronDown,
  Save,
  CircleHelp,
  AlertTriangle,
  ArrowUpRight,
  SlidersHorizontal,
  Workflow,
  PenTool,
  CodeXml,
  Film,
  ScanFace,
  SquareDashedMousePointer,
} from "lucide-react";
import {
  type Stage,
  type Scenario,
  validateScenario,
} from "../shared/scenario.ts";
import type { Role } from "../shared/contract.ts";
import {
  listingIssue,
  PackInputSchema,
  type PackInput,
} from "../shared/catalog.ts";
import {
  api,
  history,
  readDocument,
  issue,
  remove,
  localKey,
  type Exit,
} from "./document";
import { Art } from "./Art";
import { GuestProject, guestHandoff, type GuestHandoff } from "./GuestProject";
const VideoEditor = lazy(() =>
  import("./Video").then((m) => ({ default: m.VideoEditor })),
);
const MusicEditor = lazy(() =>
  import("./MusicEditor").then((m) => ({ default: m.MusicEditor })),
);
const Design = lazy(() =>
  import("./Design").then((m) => ({ default: m.Design })),
);
const Masks = lazy(() => import("./Masks").then((m) => ({ default: m.Masks })));
const Code = lazy(() => import("./Code").then((m) => ({ default: m.Code })));
const Sources = lazy(() =>
  import("./Sources").then((m) => ({ default: m.Sources })),
);
const Flow = lazy(() => import("./Flow").then((m) => ({ default: m.Flow })));
const Inspector = lazy(() =>
  import("./Inspector").then((m) => ({ default: m.Inspector })),
);
const CancelMedia = lazy(() =>
  import("./Inspector").then((m) => ({ default: m.CancelMedia })),
);
const Broadcast = lazy(() =>
  import("./Room").then((m) => ({ default: m.Broadcast })),
);
const ListingReview = lazy(() =>
  import("./Catalog").then((m) => ({ default: m.ListingReview })),
);
const Catalog = lazy(() =>
  import("./Catalog").then((m) => ({ default: m.Catalog })),
);
import { Dialog, Details, duplicate } from "./Dialogs";
const AddBlock = lazy(() =>
  import("./AddBlock").then((m) => ({ default: m.AddBlock })),
);
const Launch = lazy(() =>
  import("./Launch").then((m) => ({ default: m.Launch })),
);
const Library = lazy(() =>
  import("./Library").then((m) => ({ default: m.Library })),
);
const Rehearsal = lazy(() =>
  import("./Rehearsal").then((m) => ({ default: m.Rehearsal })),
);
const Guide = lazy(() => import("./Guide").then((m) => ({ default: m.Guide })));
const History = lazy(() =>
  import("./History").then((m) => ({ default: m.History })),
);
const Statement = lazy(() =>
  import("./Statement").then((m) => ({ default: m.Statement })),
);
import {
  type Channel,
  type RequestInput,
  type Page,
  defaultPage,
  PageSchema,
} from "../shared/channel.ts";
const Docs = lazy(() => import("./Docs").then((m) => ({ default: m.Docs })));
const MessageDemo = lazy(() => import("./MessageDemo"));
const Welcome = lazy(() =>
  import("./Welcome").then((m) => ({ default: m.Welcome })),
);
const Account = lazy(() =>
  import("./Welcome").then((m) => ({ default: m.Account })),
);
const Donate = lazy(() =>
  import("./Donate").then((m) => ({ default: m.Donate })),
);
const DonationPreview = lazy(() =>
  import("./Donate").then((m) => ({ default: m.DonationPreview })),
);
const PageDesign = lazy(() =>
  import("./PageDesign").then((m) => ({ default: m.PageDesign })),
);
const AssistReview = lazy(() =>
  import("./AssistReview").then((m) => ({ default: m.AssistReview })),
);
const ControlReview = lazy(() =>
  import("./ControlReview").then((m) => ({ default: m.ControlReview })),
);
const Inbox = lazy(() => import("./Inbox").then((m) => ({ default: m.Inbox })));
import "./studio.css";

const Partners = lazy(() => import("./Partners"));
const tabs = [
  ["partners", "Partners", Handshake],
  ["studio", "Studio", PanelsTopLeft],
  ["host", "Host", MonitorPlay],
  ["view", "Audience", UsersRound],
  ["catalog", "Catalog", Boxes],
] as const;
const dialogs = {
  profile: ["Creator account", 410],
  masks: ["Face masks", 1080],
  media: ["Music & video", 540],
  library: ["Scenarios", 830],
  details: ["Scenario details", 500],
  test: ["Test run", 780],
  launch: ["Set up a round", 560],
  add: ["Add a block", 530],
  history: ["Round history", 720],
  guide: ["Using Fanfold", 620],
  remove: ["Delete this block?", 440],
} as const;
type Modal = keyof typeof dialogs;
const page = () => {
  const key = location.hash.slice(1);
  if (!key) return "home";
  if (
    /^(?:account\/(?:login\/)?)?partners(?:\/[A-Za-z0-9_-]{1,48}){0,2}$/.test(
      key,
    )
  )
    return key;
  if (key === "sponsor") return key;
  if (/^docs(?:\/[^/]+){0,2}$/.test(key) || key === "p/demo/sponsor")
    return key;
  if (["flow", "masks", "media"].includes(key)) return "studio";
  if (
    tabs.some(([id]) => id === key) ||
    [
      "screen",
      "camera",
      "overlay",
      "home",
      "demo",
      "channel",
      "inbox",
      "statement",
      "account",
      "account/login",
      "account/oauth/failed",
    ].includes(key) ||
    /^(p|view|sponsor|camera|overlay|screen)\/[a-z][a-z0-9_-]{2,23}$/.test(
      key,
    ) ||
    /^p\/[a-z][a-z0-9_-]{2,23}\/sponsor$/.test(key) ||
    /^p\/[a-z][a-z0-9_-]{2,23}\/receipt-[a-f0-9]{32}$/.test(key) ||
    /^(?:(?:view|sponsor)\/[a-z][a-z0-9_-]{2,23}|catalog|history|assist)\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(
      key,
    ) ||
    /^confirm\/[A-Za-z0-9_-]{1,8192}$/.test(key) ||
    /^page-draft\/[a-f0-9-]{36}$/.test(key)
  )
    return key;
  if (key.startsWith("p/") || key.startsWith("sponsor/")) return "missing";
  return "studio";
};
function samplePage(sponsor: boolean) {
  const sample = defaultPage("Studio Echo");
  if (sponsor) {
    sample.headline = "Sponsor a moment on air";
    sample.bio = "See how your brand fits into the show.";
    sample.offers.sort(
      (a, b) => Number(b.kind === "sponsor") - Number(a.kind === "sponsor"),
    );
  }
  return sample;
}
function Session() {
  const [channel, setChannel] = useState<Channel | null>();
  const [guest, setGuest] = useState<GuestHandoff>();
  useEffect(() => {
    if (guest && guest.handle !== channel?.handle) setGuest(undefined);
  }, [guest, channel?.handle]);
  const [error, setError] = useState("");
  useEffect(() => {
    let stale = false;
    async function check() {
      try {
        const fresh = await api<Channel | null>("account");
        if (!stale)
          setChannel((c) =>
            c?.handle === fresh?.handle &&
            c?.revision === fresh?.revision &&
            c !== undefined
              ? c
              : fresh,
          );
      } catch {
        if (!stale)
          setError("Cannot reach the studio. Check the server and try again.");
      }
    }
    void check();
    const resume = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", resume);
    return () => {
      stale = true;
      document.removeEventListener("visibilitychange", resume);
    };
  }, []);
  if (channel === undefined)
    return (
      <div className="loading-view">
        {error ? (
          <div>
            {error}{" "}
            <button
              type="button"
              className="btn"
              onClick={() => location.reload()}
            >
              Reload
            </button>
          </div>
        ) : (
          "Opening Fanfold…"
        )}
      </div>
    );
  return (
    <App
      key={channel?.handle ?? "guest"}
      channel={channel}
      setChannel={setChannel}
      guest={guest}
      onRegister={setGuest}
    />
  );
}
function App({
  channel,
  setChannel,
  guest,
  onRegister,
}: {
  channel: Channel | null;
  setChannel: (c: Channel | null) => void;
  guest?: GuestHandoff;
  onRegister: (handoff?: GuestHandoff) => void;
}) {
  const [routeKey, setTab] = useState(page);
  const [hostSetup, prepareHost] = useState<HostSetup>();
  useEffect(() => {
    if (routeKey !== "host") prepareHost(undefined);
  }, [routeKey]);
  const [sampleBrand, setSampleBrand] = useState("");
  const [placement, carry] = useState<{ route: string; input: RequestInput }>();
  const [tab, param, detail] = routeKey.split("/");
  const needsStatsLogin = !channel && routeKey === "partners/list/stats";
  const backTo = needsStatsLogin
    ? "#partners/list/stats"
    : tab === "account" &&
        /^account\/(?:login\/)?partners(?:\/|$)/.test(routeKey)
      ? "#" + routeKey.slice(routeKey.indexOf("partners"))
      : undefined;
  useEffect(() => {
    if (channel && backTo) location.hash = backTo;
  }, [channel, backTo]);
  useEffect(() => {
    if (
      placement &&
      placement.route !== routeKey &&
      !routeKey.startsWith("p/demo")
    )
      carry(undefined);
  }, [placement, routeKey]);
  const currentHandle =
    tab === "sponsor" && param === "demo" && detail
      ? undefined
      : (param ?? channel?.handle);
  const storageKey = channel ? localKey + "-" + channel.handle : localKey;
  const [h, dispatch] = useReducer(history, storageKey, readDocument);
  const [proposal, setProposal] = useState<{ id: string; page: Page } | null>(
    null,
  );
  const [proposalError, setProposalError] = useState("");
  const [offer, setOffer] = useState<{
    id: string;
    listing: PackInput;
    open: boolean;
  }>();
  // Keep the paid terms attached to their matching artwork only. A different
  // project must ask for a license again rather than inheriting these terms.
  const listing =
    offer && !listingIssue(h.now, offer.listing) ? offer.listing : undefined;
  useEffect(() => {
    if (tab !== "page-draft" || !channel) return;
    let stale = false;
    setProposalError("");
    api<Page>("page-draft/" + param)
      .then(PageSchema.parse)
      .then((p) => {
        if (!stale) setProposal({ id: param, page: p });
      })
      .catch(() => {
        if (!stale) setProposalError("This page draft is unavailable.");
      });
    return () => {
      stale = true;
    };
  }, [tab, param, channel]);
  const personal = [
    "confirm",
    "inbox",
    "channel",
    "page-draft",
    "statement",
  ].includes(tab);
  const signIn =
    needsStatsLogin ||
    routeKey === "account/oauth/failed" ||
    param === "login" ||
    (personal && tab !== "channel");
  function login(c: Channel) {
    if (tab === "account" && offer?.open) {
      location.hash = `edit/${offer.id}`;
      setChannel(c);
      return;
    }
    if (!signIn) onRegister(guestHandoff(c.handle, doc));
    if (!personal) location.hash = backTo ?? "channel";
    setChannel(c);
  }
  async function logout() {
    try {
      await api("account/logout", {});
      location.hash = "home";
      setChannel(null);
    } catch (e) {
      open(null);
      notify((e as Error).message);
    }
  }
  const doc = h.now;
  const [block, setBlock] = useState(doc.stages[0].id);
  const stage = doc.stages.find((b) => b.id === block) ?? doc.stages[0];
  const [layer, setLayer] = useState<number | null>(null);
  const [modal, open] = useState<Modal | null>(null);
  const [note, notify] = useState("");
  const [mode, setMode] = useState<"flow" | "design" | "code">("design");
  const [returnMode, setReturnMode] = useState<"flow" | "design">("design");
  function enter(next: "flow" | "design" | "code") {
    if (next === "code" && mode !== "code") setReturnMode(mode);
    if (next === "flow") setLayer(null);
    showDesign(false);
    setMode(next);
    panel.current?.scrollTo(0, 0);
  }
  const [design, showDesign] = useState(false);
  const [branch, setBranch] = useState<{ from: string; exit: Exit }>({
    from: "",
    exit: 0,
  });
  const [saving, setSaving] = useState(false);
  const [grid, toggleGrid] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const problem = issue(doc);
  let deleteError = "";
  if (modal === "remove") {
    try {
      const next = remove(doc, stage);
      const after = issue(next);
      if (!problem && after)
        deleteError = after + " Adjust the paths before deleting this block.";
    } catch (error) {
      deleteError = (error as Error).message;
    }
  }
  const change = useCallback(
    (next: Scenario, merge?: string) =>
      dispatch({ kind: "change", next, merge, at: Date.now() }),
    [],
  );
  const select = useCallback((id: string, edit = true) => {
    setBlock(id);
    setLayer(null);
    showDesign(edit);
    panel.current?.scrollTo(0, 0);
  }, []);
  function update(b: Stage, key?: string) {
    const prev = doc.stages.find((s) => s.id === b.id)!;
    const diff = (Object.keys(b) as (keyof Stage)[]).filter(
      (k) => b[k] !== prev[k],
    );
    change(
      { ...doc, stages: doc.stages.map((s) => (s.id === b.id ? b : s)) },
      key ??
        (diff.length === 1 &&
        ["title", "prompt", "seconds", "target"].includes(diff[0])
          ? b.id + diff[0]
          : undefined),
    );
  }
  function replace(next: Scenario, id = next.stages[0].id, edit = false) {
    change(next);
    select(id, edit);
    open(null);
    if (tab !== "studio") location.hash = "studio";
  }
  const travel = useCallback((kind: "undo" | "redo") => {
    dispatch({ kind });
    setLayer(null);
  }, []);
  function choose(target: Modal) {
    if ((target === "test" || target === "launch") && problem) {
      open(null);
      notify(problem);
      return;
    }
    open(target);
  }
  function add(from: string, exit: Exit) {
    if (doc.stages.length >= 24)
      return notify("A scenario can have up to 24 blocks.");
    setBranch({ from, exit });
    open("add");
  }
  async function save() {
    if (problem) return notify(problem);
    setSaving(true);
    try {
      await api("draft", {
        source: "studio",
        scenario: doc,
        ...(listing && { listing }),
      });
      notify("Saved a copy in Scenarios → Drafts.");
    } catch (e) {
      notify((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  useEffect(() => {
    let current = true;
    async function route() {
      const hash = location.hash;
      if (
        hash !== "#host" &&
        document.querySelector('.ff-room[data-host-playing="true"]') &&
        !window.confirm(
          "Leave Host? Music and video in this tab will stop. The show timer will continue.",
        )
      ) {
        window.history.replaceState(null, "", "#host");
        return;
      }
      open(null);
      setTab(page());
      if (hash === "#flow" || hash === "#masks" || hash === "#media") {
        setMode(hash === "#flow" ? "flow" : "design");
        setLayer(null);
        showDesign(false);
        if (hash !== "#flow") open(hash === "#masks" ? "masks" : "media");
        window.history.replaceState(null, "", "#studio");
      }
      window.scrollTo(0, 0);
      if (!/^#edit\/[a-f0-9-]{36}$/.test(hash)) {
        if (hash !== "#account" && hash !== "#account/login")
          setOffer((previous) =>
            previous?.open ? { ...previous, open: false } : previous,
          );
        return;
      }
      setOffer(undefined);
      try {
        const id = hash.slice(6);
        const draft = await api<{ scenario: unknown; listing?: unknown }>(
          `draft/${id}?review=1`,
        );
        const next = validateScenario(draft.scenario);
        const proposed =
          draft.listing === undefined
            ? undefined
            : PackInputSchema.parse(draft.listing);
        if (proposed) {
          const issue = listingIssue(next, proposed);
          if (issue) throw Error(issue);
        }
        if (current && hash === location.hash) {
          if (proposed) {
            setOffer({ id, listing: proposed, open: true });
            setMode("design");
          } else {
            window.history.replaceState(null, "", "#studio");
            notify("Draft opened. Test it before starting a round.");
          }
          change(next);
          select(next.stages[0].id, false);
        }
      } catch (e) {
        if (current) notify((e as Error).message);
      }
    }
    route();
    window.addEventListener("hashchange", route);
    return () => {
      current = false;
      window.removeEventListener("hashchange", route);
    };
  }, [change, select]);
  useEffect(() => {
    if (!note) return;
    const i = setTimeout(() => notify(""), 3800);
    return () => clearTimeout(i);
  }, [note]);
  const saveShortcut = useEffectEvent(save);
  useEffect(() => {
    if (tab !== "studio") return;
    const persist = () => {
      try {
        localStorage.setItem(storageKey, JSON.stringify(doc));
      } catch {
        notify("Browser storage unavailable. Save a draft to keep your work.");
      }
    };
    const timer = setTimeout(persist, 180);
    const leaving = () => {
      if (location.hash !== "#studio") persist();
    };
    window.addEventListener("hashchange", leaving);
    window.addEventListener("pagehide", persist);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("hashchange", leaving);
      window.removeEventListener("pagehide", persist);
    };
  }, [doc, tab, storageKey]);
  useEffect(() => {
    if (tab !== "studio" || mode === "code") return;
    function key(e: KeyboardEvent) {
      if (
        modal ||
        document.querySelector("dialog[open]") ||
        !(e.metaKey || e.ctrlKey)
      )
        return;
      if (e.key.toLowerCase() === "s") {
        e.preventDefault();
        void saveShortcut();
      }
      if (
        e.key.toLowerCase() === "z" &&
        !(e.target as HTMLElement).closest(
          "textarea,input,select,[contenteditable]",
        )
      ) {
        e.preventDefault();
        travel(e.shiftKey ? "redo" : "undo");
      }
    }
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("keydown", key);
    };
  }, [tab, modal, travel, mode]);
  if (tab === "assist")
    return (
      <AssistReview
        key={param}
        id={param}
        onAccount={setChannel}
        onHost={prepareHost}
      />
    );
  if (tab === "docs") return <Docs topic={param} />;
  if (tab === "partners" && param === "visit" && detail)
    return <CampaignVisit key={detail} id={detail} />;
  if (tab === "demo") return <MessageDemo home="#home" />;
  if (tab === "home")
    return (
      <Welcome
        brand={sampleBrand}
        onBrand={setSampleBrand}
        channel={channel}
        open={(s, view, stageId) => {
          enter(view);
          replace(structuredClone(s), stageId);
        }}
      />
    );
  if (tab === "missing")
    return (
      <main className="loading-view">
        <p>
          Page not found.{" "}
          <a className="btn" href="#home">
            Go home
          </a>
        </p>
      </main>
    );
  if (tab === "p")
    return param === "demo" ? (
      <>
        <div className="ff-demo-preview">
          <a href="#home">Fanfold</a> <span>Sample page</span>
          <a href={channel ? "#channel" : "#account"}>
            Create yours <ArrowUpRight size={14} />
          </a>
        </div>
        <DonationPreview
          key={routeKey}
          carry={(handle, input) => {
            const route =
              "p/" + handle + (input.kind === "sponsor" ? "/sponsor" : "");
            carry({ route, input });
            if (input.kind === "sponsor") setSampleBrand(input.name);
            location.hash = route;
          }}
          page={samplePage(routeKey === "p/demo/sponsor")}
          brand={routeKey === "p/demo/sponsor" ? sampleBrand.trim() : undefined}
        />
      </>
    ) : (
      <Donate
        key={routeKey}
        handle={param}
        receipt={detail?.startsWith("receipt-") ? detail.slice(8) : undefined}
        draft={placement?.route === routeKey ? placement.input : undefined}
        brand={detail === "sponsor" ? sampleBrand.trim() : undefined}
      />
    );
  if ((tab === "account" || personal || needsStatsLogin) && !channel)
    return (
      <Account backTo={backTo} key={routeKey} signIn={signIn} onLogin={login} />
    );
  if (tab === "camera" || tab === "screen")
    return (
      <Suspense fallback={null}>
        <Sources key={currentHandle} source={tab} handle={currentHandle} />
      </Suspense>
    );
  const switches = (
    <>
      <button
        type="button"
        aria-pressed={mode === "flow"}
        onClick={() => enter("flow")}
      >
        <Workflow size={16} />
        Flow
      </button>
      <button
        type="button"
        aria-pressed={mode === "design"}
        onClick={() => enter("design")}
      >
        <PenTool size={16} />
        Design
      </button>
      <button type="button" onClick={() => enter("code")}>
        <CodeXml size={16} />
        Code
      </button>
    </>
  );
  if (tab === "overlay")
    return (
      <Suspense fallback={<div className="ff-overlay" />}>
        <Broadcast key={currentHandle} role={tab} handle={currentHandle} />
      </Suspense>
    );
  return (
    <>
      <header className="main-bar">
        <a href="#home" className="ff-word">
          <img src="/fanfold.png" alt="" />
          Fanfold
        </a>
        <nav aria-label="Workspace">
          {tabs.map(([id, name, Icon]) => (
            <a
              href={"#" + id}
              key={id}
              aria-current={
                tab === id || (id === "partners" && tab === "sponsor")
                  ? "page"
                  : undefined
              }
            >
              <Icon size={16} />
              {name}
            </a>
          ))}
        </nav>
        <div className="ff-utilities">
          {channel && (
            <>
              <a
                href="#channel"
                className="icon-btn ff-own"
                aria-label="Donation page"
                aria-current={tab === "channel" ? "page" : undefined}
                title="Edit donation page"
              >
                <Paintbrush size={18} />
              </a>
              <a
                href="#inbox"
                target={tab === "host" ? "_blank" : undefined}
                rel="noopener"
                className="icon-btn ff-own"
                aria-label="Inbox"
                title="Inbox"
                aria-current={tab === "inbox" ? "page" : undefined}
              >
                <InboxIcon size={19} />
              </a>
            </>
          )}

          <button
            type="button"
            title="Round history"
            aria-label="Round history"
            className="icon-btn"
            onClick={() => open("history")}
          >
            <HistoryIcon size={19} />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Using Fanfold"
            title="Using Fanfold"
            onClick={() => open("guide")}
          >
            <CircleHelp size={19} />
          </button>
          {channel ? (
            <button
              type="button"
              className="ff-profile"
              aria-label="Creator account"
              title={"@" + channel.handle}
              onClick={() => open("profile")}
            >
              {channel.page.name.slice(0, 1).toUpperCase()}
            </button>
          ) : (
            <a
              className="ff-signin"
              href={tab === "partners" ? "#account/" + routeKey : "#account"}
              title="Create an account"
              aria-label="Create an account"
            >
              <UserRound size={17} />
              <span>Join</span>
            </a>
          )}
        </div>
      </header>
      {tab === "partners" ? (
        <Suspense
          fallback={<div className="loading-view">Opening partnerships…</div>}
        >
          <Partners
            channel={channel}
            section={param}
            id={detail}
            onOpen={(scenario) => {
              enter("flow");
              replace(structuredClone(scenario));
            }}
          />
        </Suspense>
      ) : tab === "history" ? (
        <History roundId={param} signedIn={!!channel} />
      ) : channel && (personal || tab === "account") ? (
        tab === "confirm" ? (
          <Suspense
            fallback={<div className="loading-view">Checking action…</div>}
          >
            <ControlReview
              key={param}
              encoded={param}
              channel={channel}
              onSave={setChannel}
            />
          </Suspense>
        ) : tab === "statement" ? (
          <Statement handle={channel.handle} />
        ) : tab === "inbox" ? (
          <Inbox channel={channel} onSave={setChannel} />
        ) : tab === "page-draft" && proposal?.id !== param ? (
          <div className="loading-view">
            {proposalError || "Opening page draft…"}
          </div>
        ) : (
          <PageDesign
            key={param || channel.handle}
            channel={channel}
            onSave={(c) => {
              setChannel(c);
              if (tab === "page-draft") location.hash = "channel";
            }}
            mask={stage.mask}
            selectedStage={stage.id}
            scenario={doc}
            draft={tab === "page-draft" ? proposal?.page : undefined}
          />
        )
      ) : tab === "studio" ? (
        <main className="studio">
          {mode === "code" ? (
            <Suspense
              fallback={<div className="ff-edit-form">Opening source…</div>}
            >
              <Code
                scenario={doc}
                selected={stage.id}
                onApply={(s) => {
                  replace(s, stage.id);
                  enter(returnMode);
                }}
                onClose={() => enter(returnMode)}
              />
            </Suspense>
          ) : (
            <>
              <div className="studio-tools">
                <button
                  type="button"
                  className="btn ff-folder"
                  onClick={() => open("library")}
                  aria-label="Scenarios"
                  title="Open templates and drafts"
                >
                  <FolderOpen size={17} />
                  <span>Scenarios</span>
                </button>
                <button
                  type="button"
                  className="ff-name"
                  title="Edit name and export"
                  onClick={() => open("details")}
                >
                  <span>{doc.name}</span>
                  <ChevronDown size={16} />
                </button>
                <div className="ff-mutations">
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label="Undo"
                    title="Undo"
                    disabled={!h.past.length}
                    onClick={() => travel("undo")}
                  >
                    <Undo2 size={17} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label="Redo"
                    title="Redo"
                    disabled={!h.future.length}
                    onClick={() => travel("redo")}
                  >
                    <Redo2 size={17} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label="Save draft"
                    title="Save draft"
                    disabled={saving}
                    onClick={save}
                  >
                    <Save size={17} />
                  </button>
                </div>
                <div className="ff-switches">{switches}</div>
                <div className="ff-run-buttons">
                  <button
                    type="button"
                    className="btn accent ff-add-small"
                    onClick={() => add(stage.id, 0)}
                  >
                    <Plus size={17} />
                    Add block
                  </button>

                  <button
                    type="button"
                    className="btn"
                    onClick={() => choose("test")}
                  >
                    <Play size={15} fill="currentColor" />
                    <span>
                      Test<span className="ff-wide"> run</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="btn primary"
                    onClick={() => choose("launch")}
                  >
                    <Radio size={17} />
                    Set up<span className="ff-wide">round</span>
                  </button>
                </div>
              </div>
              <div className="ff-mobile-tools">
                <button
                  type="button"
                  aria-pressed={mode === "flow" && !design}
                  onClick={() => enter("flow")}
                >
                  <Workflow size={16} />
                  Flow
                </button>
                <button
                  type="button"
                  aria-pressed={mode === "design" && !design}
                  onClick={() => enter("design")}
                >
                  <PenTool size={16} />
                  Design
                </button>
                <button
                  type="button"
                  aria-pressed={design}
                  onClick={() => showDesign(true)}
                >
                  <SlidersHorizontal size={16} />
                  Edit
                </button>
                <button type="button" onClick={() => enter("code")}>
                  <CodeXml size={16} />
                  Code
                </button>
              </div>
              <div className="workspace" data-design={design} data-mode={mode}>
                <section
                  className="workspace-graph"
                  aria-label={mode === "design" ? "Design" : "Scenario flow"}
                >
                  {mode === "design" ? (
                    <Suspense fallback={null}>
                      <Design
                        key={stage.id}
                        scenario={doc}
                        stage={stage}
                        layer={layer}
                        select={(id) => select(id, false)}
                        pick={setLayer}
                        update={update}
                        onMasks={() => open("masks")}
                        onMedia={() => open("media")}
                      />
                    </Suspense>
                  ) : (
                    <>
                      <Suspense fallback={null}>
                        <Flow
                          scenario={doc}
                          selected={stage.id}
                          onSelect={(id) => select(id)}
                          onChange={(b) => update(b)}
                          onAdd={add}
                        />
                      </Suspense>
                      <select
                        className="ff-jump"
                        aria-label="Edit a block"
                        value={stage.id}
                        onChange={(e) => select(e.target.value)}
                      >
                        {doc.stages.map((s, i) => (
                          <option key={s.id} value={s.id}>
                            {i + 1}. {s.title}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="btn accent ff-add"
                        onClick={() => add(stage.id, 0)}
                      >
                        <Plus size={17} />
                        Add block
                      </button>
                    </>
                  )}
                  {problem && (
                    <div role="alert" className="ff-error">
                      <AlertTriangle size={16} />
                      {problem}
                    </div>
                  )}
                </section>
                <aside className="workspace-inspector">
                  <div className="ff-preview">
                    <div className="ff-preview-label">
                      <b>Stage preview</b>
                      <button
                        type="button"
                        title="Toggle preview background"
                        aria-label="Toggle preview background"
                        aria-pressed={grid}
                        onClick={() => toggleGrid(!grid)}
                      >
                        <SquareDashedMousePointer size={16} />
                      </button>
                      <button
                        type="button"
                        title="Music & video"
                        aria-label="Music & video"
                        onClick={() => open("media")}
                      >
                        <Film size={16} />
                      </button>
                      <button
                        type="button"
                        title="Face masks"
                        aria-label="Face masks"
                        onClick={() => open("masks")}
                      >
                        <ScanFace size={16} />
                      </button>
                      <a href="#catalog">
                        Components
                        <ArrowUpRight size={14} />
                      </a>
                    </div>
                    <div
                      className="ff-stage"
                      data-scenario={grid ? "clear" : doc.stages[0].id}
                    >
                      <Art
                        key={stage.id}
                        stage={stage}
                        score={0}
                        count={0}
                        remaining={stage.seconds}
                        elapsed={0}
                        vars={doc.variables}
                        track={stage.music?.tracks[0]?.title}
                        preview
                        selected={layer ?? undefined}
                        onSelect={setLayer}
                        onMove={(n, x, y) =>
                          update(
                            {
                              ...stage,
                              layers: stage.layers.map((l, i) =>
                                i === n ? { ...l, x, y } : l,
                              ),
                            },
                            stage.id + "move" + n,
                          )
                        }
                      />
                    </div>
                  </div>
                  <div className="ff-properties" ref={panel}>
                    <Suspense
                      fallback={
                        <div className="ff-edit-form" role="status">
                          Opening editor…
                        </div>
                      }
                    >
                      <Inspector
                        key={stage.id + mode}
                        preferredTab={mode === "design" ? "layers" : "logic"}
                        scenario={doc}
                        onScenario={(s) => change(s)}
                        onMasks={() => open("masks")}
                        stage={stage}
                        stages={doc.stages}
                        selectedLayer={layer}
                        onLayer={setLayer}
                        onChange={(b) => update(b)}
                        onDelete={() =>
                          doc.stages.length <= 2
                            ? notify("Keep at least two blocks.")
                            : open("remove")
                        }
                        onDuplicate={() => {
                          if (doc.stages.length === 24)
                            return notify(
                              "A scenario can have up to 24 blocks.",
                            );
                          const copy = duplicate(doc, stage);
                          replace(copy.doc, copy.id, true);
                        }}
                      />
                    </Suspense>
                  </div>
                </aside>
              </div>
            </>
          )}
        </main>
      ) : tab === "catalog" ? (
        <Catalog
          proposal={stage === doc.stages[0] ? listing : undefined}
          itemId={param}
          stages={doc.stages}
          onSelectStage={select}
          handle={channel?.handle}
          stage={stage}
          selectedLayer={layer}
          onClose={() => (location.hash = "studio")}
          onApply={(layers) => {
            update({ ...stage, layers });
            select(stage.id);
            setLayer(layers.length - 1);
            location.hash = "studio";
            notify("Layers applied. Undo to restore the previous design.");
          }}
        />
      ) : (
        <Broadcast
          key={routeKey}
          hostSetup={
            tab === "host" && hostSetup?.handle === channel?.handle
              ? hostSetup
              : undefined
          }
          expectedRoomId={
            tab === "view" || tab === "sponsor" ? detail : undefined
          }
          handle={currentHandle}
          role={tab as Role}
        />
      )}
      {tab === "studio" && offer?.open && listing && (
        <ListingReview
          key={offer.id}
          proposal={listing}
          stage={doc.stages[0]}
          handle={channel?.handle}
          close={() => {
            setOffer({ ...offer, open: false });
            window.history.replaceState(null, "", "#studio");
            notify(
              "Draft open. Rehearse here or use Catalog → Publish to review your listing.",
            );
          }}
          done={(pack) => {
            setOffer(undefined);
            location.replace(`#catalog/${pack.id}`);
          }}
        />
      )}
      {channel && guest?.handle === channel.handle && (
        <GuestProject
          handoff={guest}
          dismiss={() => onRegister()}
          onOpen={(scenario) => {
            replace(scenario);
            notify("Guest project opened. Use Save draft to keep a copy.");
          }}
        />
      )}
      {modal && (
        <Dialog
          key={modal}
          title={dialogs[modal][0]}
          width={dialogs[modal][1]}
          close={() => open(null)}
        >
          <Suspense fallback={<div className="ff-edit-form">Opening…</div>}>
            {modal === "profile" && channel && (
              <div className="ff-edit-form ff-profile-actions">
                <strong>
                  {channel.page.name} · @{channel.handle}
                </strong>
                <a className="btn" href="#partners/deals">
                  <Handshake size={17} /> My deals
                </a>
                <a className="btn" href="#channel">
                  <Paintbrush size={17} />
                  Edit donation page
                </a>
                <a className="btn" href="#partners/list/stats">
                  <ChartNoAxesColumn size={17} />
                  Channel statistics
                </a>
                <a className="btn" href="#partners/list">
                  <Handshake size={17} />
                  Sponsorship profile
                </a>
                <a
                  className="btn"
                  href={"#p/" + channel.handle}
                  target="_blank"
                  rel="noopener"
                >
                  <Link2 size={17} />
                  Open viewer page <ArrowUpRight size={15} />
                </a>
                <a className="btn" href="#inbox">
                  <InboxIcon size={17} />
                  Review requests
                </a>
                {tab !== "statement" && (
                  <a className="btn" href="#statement">
                    <ReceiptText size={17} />
                    Payment statement
                  </a>
                )}
                <button type="button" className="btn" onClick={logout}>
                  <LogOut size={17} />
                  Sign out
                </button>
              </div>
            )}
            {(modal === "media" || modal === "masks") &&
              stage.mode === "cancel" && (
                <div className="ff-inspector ff-media-tools">
                  <CancelMedia stage={stage} onChange={(b) => update(b)} />
                </div>
              )}
            {modal === "masks" && stage.mode !== "cancel" && (
              <Masks
                key={stage.id}
                stage={stage}
                onApply={(mask) => {
                  update({ ...stage, mask });
                  open(null);
                }}
                onAll={(mask) => {
                  change({
                    ...doc,
                    stages: doc.stages.map((s) =>
                      mask && s.mode === "cancel" ? s : { ...s, mask },
                    ),
                  });
                  open(null);
                }}
              />
            )}
            {modal === "media" && stage.mode !== "cancel" && (
              <div className="ff-inspector ff-media-tools">
                <strong>
                  {stage.title} · {stage.seconds}s
                </strong>
                <VideoEditor
                  stage={stage}
                  onChange={(b) => update(b)}
                  initiallyOpen
                />
                <MusicEditor stage={stage} onChange={(b) => update(b)} />
                <div className="ff-distribute">
                  <button
                    className="btn"
                    type="button"
                    onClick={() => choose("test")}
                  >
                    Test run
                  </button>
                  <button
                    type="button"
                    className="btn primary"
                    onClick={() => open(null)}
                  >
                    Done
                  </button>
                </div>
              </div>
            )}
            {modal === "details" && (
              <Details
                doc={doc}
                apply={(next) => {
                  change(next);
                  open(null);
                }}
              />
            )}
            {modal === "add" && (
              <AddBlock
                doc={doc}
                {...branch}
                apply={(d, id) => replace(d, id, true)}
              />
            )}
            {modal === "library" && (
              <Library signedIn={!!channel} onLoad={(s) => replace(s)} />
            )}
            {modal === "launch" && (
              <Launch
                scenario={doc}
                onCreated={() => open(null)}
                onRehearse={() => open("test")}
                onEdit={(id, target) => {
                  enter(
                    target === "media" || target === "masks"
                      ? "design"
                      : target,
                  );
                  select(id, target === "flow");
                  open(
                    target === "media" || target === "masks" ? target : null,
                  );
                }}
              />
            )}
            {modal === "test" && (
              <Rehearsal
                scenario={doc}
                onEdit={(id) => {
                  select(id);
                  open(null);
                  location.hash = "studio";
                }}
              />
            )}
            {modal === "guide" && (
              <Guide handle={channel?.handle} open={choose} />
            )}
            {modal === "history" && <History signedIn={!!channel} />}
            {modal === "remove" && (
              <div className="ff-edit-form">
                <p>
                  {deleteError ||
                    "Delete “" +
                      stage.title +
                      "” and reconnect its incoming paths to the first available destination? You can undo this change."}
                </p>
                <div className="ff-distribute">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => open(null)}
                  >
                    Keep block
                  </button>
                  <button
                    type="button"
                    className="btn primary"
                    disabled={!!deleteError}
                    onClick={() => replace(remove(doc, stage))}
                  >
                    Delete block
                  </button>
                </div>
              </div>
            )}
          </Suspense>
        </Dialog>
      )}
      {note && <output className="ff-toast">{note}</output>}
    </>
  );
}
createRoot(document.getElementById("root")!).render(
  <Suspense fallback={<div className="loading-view">Opening Fanfold…</div>}>
    <Session />
  </Suspense>,
);
