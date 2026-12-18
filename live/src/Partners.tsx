import {
  useCallback,
  useEffect,
  useState,
  useRef,
  lazy,
  Suspense,
} from "react";
import type { Scenario } from "../shared/scenario.ts";
import { ArrowUpRight, Plus, X } from "lucide-react";
import type { Channel } from "../shared/channel.ts";
import type {
  PartnerBoard,
  PartnerCommand,
  PartnerResult,
} from "../shared/partners.ts";
import { BriefForm, ProfileForm } from "./PartnerForms";
import { FiberPlacements } from "./FiberPlacements";
import { PartnerExample } from "./PartnerExample";
import { PartnerDeal } from "./PartnerDeal";
import { LoginSettingsPanel } from "./SocialLogin";
import { statsView } from "./channelImport.ts";
import { receiptClockOffset } from "./receiptProgress.ts";
import { finished } from "./receiptLinks.ts";
import { needsFeedCheck } from "./feedStatus";
import { api } from "./document";
import { deskRows, repeatInvitation } from "../shared/partnerDesk.ts";
import { login, type ActionProps, type BoardProps } from "./PartnerComponents";
import { Directory, CreatorPage } from "./PartnerDirectory";
import { BriefPage, Inbox } from "./PartnerBrief";
import "./partners.css";
const MediaKit = lazy(() =>
  import("./MediaKit").then((m) => ({ default: m.MediaKit })),
);
const SponsoredShows = lazy(() =>
  import("./SponsoredShows").then((m) => ({ default: m.SponsoredShows })),
);
type Props = {
  channel: Channel | null;
  section?: string;
  id?: string;
  onOpen: (s: Scenario) => void;
};
function Missing() {
  return (
    <div className="pm-stack">
      <h1 className="pm-sub">This listing isn’t available.</h1>
      <p>It may have closed or belong to another account.</p>
      <a className="pm-link" href="#partners">
        Back to open briefs
      </a>
    </div>
  );
}
function ProfileSaved({
  board,
  dismiss,
}: {
  board: PartnerBoard;
  dismiss: () => void;
}) {
  const browse = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    browse.current?.focus({ preventScroll: true });
  }, []);
  const visible =
    board.profile?.listed &&
    board.creators.some(
      (c) =>
        c.handle === board.actor &&
        c.listed &&
        c.revision === board.profileRevision,
    );
  return (
    <div className="pm-note pm-saved">
      <span role="status" id="pm-saved-status">
        Profile saved.{" "}
        {visible
          ? "Your channel is in the creator directory."
          : board.profile?.listed
            ? "Enable sponsor requests to show your listing."
            : "Your channel stays out of the directory."}
      </span>
      <div className="pm-actions">
        <a
          className="pm-primary"
          href="#partners"
          ref={browse}
          aria-describedby="pm-saved-status"
        >
          Browse briefs
        </a>
        {visible ? (
          <a className="pm-link" href={"#partners/creator/" + board.actor}>
            View my listing
          </a>
        ) : board.profile?.listed ? (
          <a className="pm-link" href="#channel">
            Edit requests
          </a>
        ) : null}
      </div>
      <button
        type="button"
        className="pm-link"
        aria-label="Dismiss"
        onClick={dismiss}
      >
        <X size={18} />
      </button>
    </div>
  );
}
function Content({
  onOpen,
  section,
  id,
  board,
  now,
  channel,
  busy,
  submit,
  offset,
  requestedAt,
  refresh,
}: Props &
  BoardProps &
  Pick<ActionProps, "busy" | "submit"> & {
    offset: number;
    requestedAt?: number;
    refresh: () => Promise<void>;
  }) {
  const actions = channel ? { board, now, channel, busy, submit } : undefined;
  const creator = board.creators.find((c) => c.handle === id);
  if (!section || section === "creators")
    return (
      <Directory
        id={id}
        actions={actions}
        board={board}
        now={now}
        creators={section === "creators"}
      />
    );
  if (section === "shows" && !id) return <SponsoredShows onOpen={onOpen} />;
  if (section === "creator")
    return creator ? (
      <CreatorPage
        creator={creator}
        board={board}
        now={now}
        actions={actions}
      />
    ) : (
      <Missing />
    );
  if (section === "brief") {
    const c = board.campaigns.find((c) => c.id === id);
    if (c)
      return (
        <BriefPage campaign={c} board={board} now={now} actions={actions} />
      );
    if (channel) return <Missing />;
  }
  if (!actions) {
    const label =
      section === "kit"
        ? "Build your media kit"
        : section === "list"
          ? statsView(id)
            ? "View your channel statistics"
            : "Create your channel profile"
          : section === "post"
            ? id
              ? "Invite a creator"
              : "Post a brief"
            : section === "deals"
              ? "My deals"
              : "Open a private offer";
    return (
      <div className="pm-join pm-stack">
        <h1>{label}</h1>
        <p>
          {section === "list" && statsView(id)
            ? "Sign in to import a private report. You can leave your public profile blank."
            : section === "post"
              ? "Sign in to set the budget, choose a banner and invite streamers. You’ll come back to this brief."
              : "Use one Fanfold account to apply for spots and sponsor other streams. You’ll come back here after signing in."}
        </p>
        {login(["partners", section, id].filter(Boolean).join("/"))}
        {section === "post" && (
          <a className="pm-link" href="#partners/example/brand">
            Try a sponsor deal without signing in <ArrowUpRight size={16} />
          </a>
        )}
      </div>
    );
  }
  switch (section) {
    case "rebook": {
      const deal = board.deals.find((d) => d.id === id);
      const campaign = board.campaigns.find((c) => c.id === deal?.campaignId);
      const draft =
        deal && campaign && repeatInvitation(board, deal, campaign, now);
      return draft ? <BriefForm {...draft} {...actions} /> : <Missing />;
    }
    case "kit":
      return <MediaKit channel={actions.channel} board={board} />;
    case "shows":
    case "repeat": {
      const campaign = board.campaigns.find(
        (c) => c.id === id && c.sponsor === actions.channel.handle,
      );
      if (!campaign) return <Missing />;
      if (section === "shows")
        return <SponsoredShows campaign={campaign} onOpen={onOpen} />;
      const target = board.creators.find((c) => c.handle === campaign.target);
      if (campaign.target && !target)
        return (
          <section className="pm-join pm-stack">
            <h1>This creator is no longer listed.</h1>
            <p>Your previous invitation stays private.</p>
            <a className="pm-link" href="#partners/creators">
              Find a creator
            </a>
          </section>
        );
      return <BriefForm target={target} repeat={campaign} {...actions} />;
    }
    case "list":
      return (
        <>
          <ProfileForm {...actions} view={id} />
          {!statsView(id) && (
            <div id="pm-logins" tabIndex={-1}>
              <LoginSettingsPanel handle={actions.channel.handle} />
            </div>
          )}
        </>
      );
    case "post":
      return id && (!creator || creator.handle === board.actor) ? (
        <Missing />
      ) : (
        <BriefForm target={creator} {...actions} />
      );
    case "deals":
      return <Inbox board={board} now={now} />;
    case "deal": {
      const deal = board.deals.find((d) => d.id === id);
      const c = board.campaigns.find((c) => c.id === deal?.campaignId);
      return deal && c ? (
        <PartnerDeal
          refresh={refresh}
          clockOffset={offset}
          requestedAt={requestedAt}
          campaign={c}
          deal={deal}
          {...actions}
        />
      ) : (
        <Missing />
      );
    }
    default:
      return <Missing />;
  }
}

export default function Partners({ channel, section, id, onOpen }: Props) {
  const [data, update] = useState<{
    board: PartnerBoard;
    offset: number;
    requestedAt?: number;
  }>();
  const [problem, fail] = useState("");
  const [busy, setBusy] = useState(false);
  const [savedRevision, setSavedRevision] = useState(0);
  const [saved, notify] = useState(false);
  const lock = useRef(false);
  const request = useRef<AbortController | null>(null);
  const actor = channel?.handle ?? null;
  const practice = section === "example" || section === "receipts";
  const reporting = section === "list" && statsView(id);
  const here = [section, id].filter(Boolean).join("/");
  const board = data?.board;
  const offset = data?.offset ?? 0;
  const fetchBoard = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const requestedAt = Date.now();
    try {
      const response = await fetch("/api/partners", {
        cache: "no-store",
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(12000),
        ]),
      });
      if (!response.ok) throw Error();
      const board: PartnerBoard = await response.json();
      if (controller.signal.aborted) return;
      if (board.actor !== actor) {
        update(undefined);
        fail("Your sign-in changed. Reload this page to continue.");
        return;
      }
      update({
        board,
        requestedAt,
        offset: receiptClockOffset(response.headers.get("date"), Date.now()),
      });
      fail("");
    } catch {
      if (!controller.signal.aborted)
        fail("Couldn’t refresh partnerships. Check your connection.");
    } finally {
      if (request.current === controller) request.current = null;
    }
  }, [actor]);
  const active = board?.deals.some(
    (d) =>
      d.id === id &&
      (d.sponsorReadyUntil ||
        (d.ticket && !finished(d.ticket)) ||
        (d.witnessFeed !== undefined && needsFeedCheck(d))),
  );
  const delay = reporting
    ? 0
    : active
      ? 1800
      : section === "deals" || section === "deal" || section === "brief"
        ? 5000
        : 15000;
  useEffect(() => {
    if (practice) return;
    void fetchBoard();
    const refresh = () => {
      if (!document.hidden && !request.current && !lock.current)
        void fetchBoard();
    };
    const timer = delay ? window.setInterval(refresh, delay) : undefined;
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
      request.current?.abort();
    };
  }, [delay, fetchBoard, practice]);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    const clear = () => notify(false);
    window.addEventListener("hashchange", clear);
    return () => window.removeEventListener("hashchange", clear);
  }, []);
  async function submit(command: PartnerCommand) {
    if (lock.current) throw Error("Wait for the previous change to finish.");
    const previous = location.hash;
    lock.current = true;
    setBusy(true);
    try {
      const result = await api<PartnerResult>("partners", command);
      if (!alive.current) return result;
      if (command.action === "profile" && board) {
        setSavedRevision(board.profileRevision + 1);
        update({
          board: {
            ...board,
            profile: command.profile,
            profileRevision: board.profileRevision + 1,
          },
          offset,
        });
      }
      await fetchBoard();
      if (!alive.current || location.hash !== previous) return result;
      if (command.action === "publish")
        location.hash = command.brief.target
          ? "partners/deal/" + result.id
          : "partners/brief/" + result.id;
      if (command.action === "apply" || command.action === "invite")
        location.hash = "partners/deal/" + result.id;
      if (command.action === "profile") {
        if (id && !statsView(id) && board?.campaigns.some((c) => c.id === id))
          location.hash = "partners/brief/" + id;
        else {
          notify(true);
          window.scrollTo(0, 0);
        }
      }
      return result;
    } catch (err) {
      if (alive.current) void fetchBoard();
      throw err;
    } finally {
      lock.current = false;
      if (alive.current) setBusy(false);
    }
  }
  const replies = board
    ? deskRows(board, Date.now() + offset).filter((row) => row.needsMe).length
    : 0;
  const nav = [
    ["", "Open briefs"],
    ["creators", "Creators"],
    ["deals", "My deals"],
    ["list", board?.profile ? "My profile" : "List channel"],
  ];
  const tab =
    section === "creator"
      ? "creators"
      : section === "deal"
        ? "deals"
        : section === "brief"
          ? ""
          : (section ?? "");
  // Keep the in-progress form when switching between profile and reports.
  const key = section === "list" ? "list-" + savedRevision : here;
  return (
    <main className="pm-market">
      {!reporting && (
        <nav className="pm-nav" aria-label="Partnerships">
          <div>
            {nav.map(([path, title]) => (
              <a
                key={path}
                href={"#partners" + (path ? "/" + path : "")}
                aria-current={path === tab ? "page" : undefined}
              >
                {title}
                {path === "deals" && replies > 0 && <b>{replies}</b>}
              </a>
            ))}
          </div>
          {tab !== "creators" && tab !== "deals" && tab !== "post" && (
            <a href="#partners/post">
              <Plus size={16} />
              Post a brief
            </a>
          )}
        </nav>
      )}
      {!practice && problem && (
        <div role="alert" className="pm-note">
          {problem}
          <button
            type="button"
            className="pm-link"
            onClick={() => (board ? fetchBoard() : location.reload())}
          >
            {board ? "Retry" : "Reload"}
          </button>
        </div>
      )}
      {!practice && board?.operatorSandbox && (
        <p className="pm-note">
          {board.fiberNetwork === "pudge"
            ? "Pudge testnet · Pay from a separate Fiber testnet node."
            : "Private Fiber pilot · The operator approves each test payment."}{" "}
          Only invited accounts can see paid briefs. Free briefs are public.
        </p>
      )}
      {saved &&
        section === "list" &&
        !reporting &&
        board?.actor === actor &&
        board?.profile &&
        !problem && (
          <ProfileSaved
            key={savedRevision}
            board={board}
            dismiss={() => notify(false)}
          />
        )}
      {section === "receipts" ? (
        <FiberPlacements />
      ) : practice ? (
        <PartnerExample
          start={id === "brand" || id === "checks" ? "brand" : "creator"}
          checksOnly={id === "checks"}
        />
      ) : board ? (
        <Suspense fallback={<p role="status">Opening workspace…</p>}>
          <Content
            refresh={fetchBoard}
            onOpen={onOpen}
            key={key}
            section={section}
            id={id}
            channel={channel}
            board={board}
            busy={busy || !!problem}
            offset={offset}
            requestedAt={data?.requestedAt}
            now={Date.now() + offset}
            submit={submit}
          />
        </Suspense>
      ) : (
        !problem && (
          <p role="status">
            {reporting
              ? "Loading channel statistics…"
              : "Loading partnerships…"}
          </p>
        )
      )}
      {!reporting && (
        <footer className="pm-footer">
          <a href="#partners/shows">Create a sponsored show</a>
          <a href="#partners/kit">Build a media kit</a>
          <a href="#sponsor">
            Sponsor a live show <ArrowUpRight size={14} />
          </a>
          <a
            href={
              section === "post" || section === "creators"
                ? "#partners/example/brand"
                : "#partners/example"
            }
          >
            Try a sample deal
          </a>
          <a href="#docs/partnerships">How partnerships work</a>
        </footer>
      )}
    </main>
  );
}
