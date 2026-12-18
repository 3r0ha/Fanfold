import { useEffect, useId, useRef, useState, type Ref } from "react";
import { messageWindow } from "../shared/partnerDesk.ts";
import { api } from "./document";
import type {
  Deal,
  PartnerCommand,
  PartnerResult,
} from "../shared/partners.ts";
import {
  localChoices,
  localMinute,
  streamTimes,
  timeIssue,
} from "./partnerTime.ts";

const dateOptions: Intl.DateTimeFormatOptions = {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZoneName: "longOffset",
};
const date = new Intl.DateTimeFormat("en-GB", dateOptions);
const zone = date.resolvedOptions().timeZone;
const exactDate = new Intl.DateTimeFormat("en-GB", {
  ...dateOptions,
  second: "2-digit",
});
function formatTime(iso: string) {
  const ms = Date.parse(iso);
  return (ms % 60000 ? exactDate : date).format(ms);
}
const messageLimit = 80;
const noteLimit = 320;
type Props = {
  deal: Deal;
  actor: string;
  endsAt: string;
  availability: string[];
  clockOffset: number;
  busy: boolean;
  refresh: () => Promise<void>;
  discussionRef: Ref<HTMLElement>;
  submit: (command: PartnerCommand) => Promise<PartnerResult>;
};

export function when(iso: string, precise = false) {
  return (
    <time dateTime={iso} title={iso}>
      {precise ? formatTime(iso) : date.format(new Date(iso))}
    </time>
  );
}

function Slot({
  actor,
  deal,
  endsAt,
  clockOffset,
  busy,
  submit,
  availability,
}: Props) {
  const hint = useId();
  const picker = useRef<HTMLInputElement>(null);
  const startsPicker = useRef<HTMLSelectElement>(null);
  const suggest = useRef<HTMLButtonElement>(null);
  const [local, setLocal] = useState("");
  const [selectedStart, selectStart] = useState("");
  const [occurrence, pick] = useState("");
  const [editing, edit] = useState(false);
  const [error, fail] = useState("");
  type TimeAction = "schedule" | "confirmTime" | "declineTime" | "withdrawTime";
  const [pending, send] = useState<TimeAction>();
  const locked = useRef(false);
  const { scheduledAt, proposedTime } = deal;
  const other = actor === deal.sponsor ? deal.creator : deal.sponsor;
  const mine = proposedTime?.by === actor;
  const proposal = proposedTime?.at;
  const past = proposal && Date.parse(proposal) <= Date.now() + clockOffset;
  const choices = localChoices(local);
  const starts = streamTimes(
    availability,
    Date.now() + clockOffset,
    endsAt,
    deal,
  );
  const at = selectedStart || (choices.length === 1 ? choices[0] : occurrence);
  const base = { actor, id: deal.id, revision: deal.revision };
  const previouslyEditing = useRef(false);
  useEffect(() => {
    if (editing) (startsPicker.current ?? picker.current)?.focus();
    else if (previouslyEditing.current) suggest.current?.focus();
    previouslyEditing.current = editing;
  }, [editing]);

  async function save(action: TimeAction) {
    if (busy || locked.current) return;
    if (action !== "schedule") {
      if (!proposal || mine !== (action === "withdrawTime")) return;
      if (
        action === "confirmTime" &&
        Date.parse(proposal) <= Date.now() + clockOffset
      ) {
        fail("That time has passed. Suggest another time.");
        return;
      }
    } else {
      const problem = selectedStart
        ? !starts.includes(selectedStart)
          ? "That start is no longer listed. Choose a new time."
          : timeIssue(at, Date.now() + clockOffset, endsAt, deal)
        : !choices.length
          ? "That local time doesn’t exist. Check the date or choose another hour."
          : !choices.includes(at)
            ? "Choose which occurrence of this hour you mean."
            : timeIssue(at, Date.now() + clockOffset, endsAt, deal);
      if (problem) {
        fail(problem);
        return;
      }
    }
    locked.current = true;
    send(action);
    fail("");
    try {
      await submit(
        action === "schedule" ? { ...base, action, at } : { ...base, action },
      );
      edit(false);
    } catch (reason) {
      fail(
        reason instanceof Error
          ? reason.message
          : "Couldn’t save the time. Try again.",
      );
    } finally {
      locked.current = false;
      send(undefined);
    }
  }

  return (
    <section className="pdeal-slot" aria-label="Spot time">
      <h2>Spot time</h2>
      <p className="pdeal-explain">Times shown in {zone}</p>
      <div aria-live="polite">
        {scheduledAt && (
          <p>
            <b>Agreed time</b> {when(scheduledAt, true)}
          </p>
        )}
        {proposal && (
          <p>
            <b>{mine ? "You proposed" : "@" + other + " proposed"}</b>{" "}
            {when(proposal, true)}
          </p>
        )}
      </div>
      {past ? (
        <p>The proposed time has passed. You can suggest another time.</p>
      ) : (
        mine && <p>Waiting for @{other} to confirm or suggest another time.</p>
      )}
      {scheduledAt && proposal && (
        <p>
          The agreed time stays in place until both of you accept the change.
        </p>
      )}
      {editing ? (
        <form
          className="pdeal-form"
          aria-busy={!!pending}
          onSubmit={(event) => {
            event.preventDefault();
            void save("schedule");
          }}
        >
          {(starts.length > 0 || selectedStart) && (
            <label>
              {actor === deal.creator
                ? "Your stream starts"
                : "@" + deal.creator + "’s stream starts"}
              <select
                ref={startsPicker}
                value={selectedStart}
                disabled={busy}
                onChange={(event) => {
                  const start = event.target.value;
                  selectStart(start);
                  if (start) setLocal(localMinute(Date.parse(start)));
                  pick("");
                  fail("");
                }}
              >
                <option value="">Custom time</option>
                {selectedStart && !starts.includes(selectedStart) && (
                  <option value={selectedStart} disabled>
                    No longer listed
                  </option>
                )}
                {starts.map((start) => (
                  <option key={start} value={start}>
                    {formatTime(start)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {!selectedStart && (
            <label>
              Date and time in {zone}
              <input
                ref={picker}
                type="datetime-local"
                required
                step={60}
                value={local}
                aria-describedby={hint}
                disabled={busy}
                onChange={(event) => {
                  setLocal(event.target.value);
                  pick("");
                  fail("");
                }}
              />
            </label>
          )}
          {!selectedStart && choices.length > 1 && (
            <label>
              Clocks move back that day. Choose the correct offset.
              <select
                required
                disabled={busy}
                value={occurrence}
                onChange={(event) => {
                  pick(event.target.value);
                  fail("");
                }}
              >
                <option value="">Choose an offset</option>
                {choices.map((iso) => (
                  <option key={iso} value={iso}>
                    {date.format(new Date(iso))}
                  </option>
                ))}
              </select>
            </label>
          )}
          <p id={hint} className="pdeal-explain">
            {at && <>You’ll propose {when(at, true)}. </>}
            Choose a time before {when(endsAt)}.
            {deal.sponsorReadyUntil &&
              " A new proposal clears the sponsor’s ready signal."}
          </p>
          <div className="pdeal-actions">
            <button type="submit" className="btn accent" disabled={busy}>
              {pending === "schedule" ? "Sending…" : "Send proposed time"}
            </button>
            <button
              type="button"
              className="pdeal-link"
              disabled={busy}
              onClick={() => {
                edit(false);
                fail("");
              }}
            >
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div className="pdeal-actions">
          {proposal && !past && !mine && (
            <button
              type="button"
              key={proposal}
              className="btn accent"
              disabled={busy}
              onClick={() => void save("confirmTime")}
            >
              {pending === "confirmTime" ? "Confirming…" : "Confirm time"}
            </button>
          )}
          <button
            ref={suggest}
            className="btn"
            type="button"
            disabled={busy}
            onClick={() => {
              const suggested = proposal ?? scheduledAt;
              selectStart("");
              setLocal(
                suggested && Date.parse(suggested) > Date.now() + clockOffset
                  ? localMinute(Date.parse(suggested))
                  : "",
              );
              pick("");
              fail("");
              edit(true);
            }}
          >
            {proposal || scheduledAt
              ? "Suggest another time"
              : "Suggest a time"}
          </button>
          {proposal && (
            <button
              type="button"
              className="pdeal-link"
              disabled={busy}
              onClick={() => void save(mine ? "withdrawTime" : "declineTime")}
            >
              {mine
                ? pending === "withdrawTime"
                  ? "Withdrawing…"
                  : "Withdraw proposed time"
                : pending === "declineTime"
                  ? "Declining…"
                  : "Decline time"}
            </button>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <p className="pdeal-explain">
        {deal.status === "negotiating"
          ? "Agreeing on a time doesn’t reserve a spot. "
          : ""}
        The creator starts the spot manually in Host.
      </p>
    </section>
  );
}

function Messages({
  messages,
  actor,
  unreadFrom = messages.length,
}: {
  messages: NonNullable<Deal["messages"]>;
  actor: string;
  unreadFrom?: number;
}) {
  if (!messages.length) return null;
  return (
    <ol className="pdeal-chat">
      {messages.map(({ by, at, note }, index) => (
        <li key={at + by}>
          <div>
            <b>
              {by === actor ? "You" : "@" + by}
              {index >= unreadFrom && by !== actor && (
                <span className="pdeal-new">Unread</span>
              )}
            </b>{" "}
            {when(at)}
          </div>
          <bdi>{note}</bdi>
        </li>
      ))}
    </ol>
  );
}

function Discussion({
  deal,
  actor,
  submit,
  busy,
  refresh,
  discussionRef,
  active,
}: Props & { active: boolean }) {
  const [text, write] = useState("");
  const [error, fail] = useState("");
  const [sending, send] = useState(false);
  const locked = useRef(false);
  const [reading, mark] = useState(false);
  const [readError, report] = useState("");
  const messages = deal.messages ?? [];
  const [keepFrom, keepVisible] = useState(Infinity);
  const { earlier, recent, unreadFrom } = messageWindow(deal, actor, keepFrom);
  const other = actor === deal.creator ? deal.sponsor : deal.creator;
  const note = text.trim().replace(/[\r\n]+/g, " ");
  async function markRead() {
    if (busy || reading) return;
    mark(true);
    report("");
    try {
      await api("partners/deals/" + deal.id + "/read", {
        actor,
        through: messages.length,
      });
      keepVisible(earlier.length);
      await refresh();
    } catch {
      report("Couldn’t mark these messages as read. Try again.");
    } finally {
      mark(false);
    }
  }
  return (
    <section
      ref={discussionRef}
      tabIndex={-1}
      className="pdeal-discussion"
      aria-label="Private messages"
    >
      <h2>Private messages</h2>
      {earlier.length > 0 && (
        <details>
          <summary>
            Earlier messages <span>{earlier.length}</span>
          </summary>
          <Messages messages={earlier} actor={actor} />
        </details>
      )}
      <div aria-live="polite" aria-relevant="additions">
        <Messages messages={recent} actor={actor} unreadFrom={unreadFrom} />
      </div>
      {!!deal.unreadMessages && (
        <div className="pdeal-compose">
          <small>{deal.unreadMessages} unread</small>
          <button
            type="button"
            className="pdeal-link"
            onClick={markRead}
            disabled={reading || busy}
          >
            {reading ? "Saving…" : "Mark as read"}
          </button>
        </div>
      )}
      {readError && <p role="alert">{readError}</p>}
      {!active ? (
        <p className="pdeal-explain">This conversation is closed.</p>
      ) : messages.length >= messageLimit ? (
        <p>This deal has reached its limit of {messageLimit} messages.</p>
      ) : (
        <form
          className="pdeal-form"
          aria-busy={sending}
          onSubmit={async (event) => {
            event.preventDefault();
            if (busy || locked.current || !note) return;
            locked.current = true;
            send(true);
            fail("");
            try {
              await submit({
                action: "discuss",
                actor,
                id: deal.id,
                revision: deal.revision,
                note,
              });
              write("");
            } catch (reason) {
              fail(
                reason instanceof Error
                  ? reason.message
                  : "Couldn’t send your message. Try again.",
              );
            } finally {
              send(false);
              locked.current = false;
            }
          }}
        >
          <label>
            Message @{other}
            <textarea
              required
              maxLength={noteLimit}
              rows={2}
              value={text}
              disabled={busy}
              onChange={(event) => {
                write(event.target.value);
                fail("");
              }}
            />
          </label>
          {error && <p role="alert">{error}</p>}
          <div className="pdeal-compose">
            <small>
              {messages.length} of {messageLimit} messages
              {text.length >= noteLimit - 40 &&
                " · " + (noteLimit - text.length) + " characters left"}
            </small>
            <button type="submit" className="btn" disabled={busy || !note}>
              {sending ? "Sending…" : "Send message"}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

export function PartnerConversation(props: Props) {
  const { deal, endsAt, clockOffset } = props;
  const active =
    (deal.status === "negotiating" || deal.status === "booked") &&
    Date.now() + clockOffset < Date.parse(endsAt);
  if (!active && !deal.scheduledAt && !deal.messages?.length) return null;
  return (
    <div className="pdeal-conversation">
      {active ? (
        <Slot {...props} />
      ) : (
        deal.scheduledAt && (
          <p>
            Agreed time in {zone} {when(deal.scheduledAt, true)}
          </p>
        )
      )}
      {(active || !!deal.messages?.length) && (
        <Discussion {...props} active={active} />
      )}
    </div>
  );
}
