import { useState, type FormEvent } from "react";
import { ArrowRight } from "lucide-react";
import { priceOf, partnerPrice, type Campaign } from "../shared/partners.ts";
import { placements } from "../shared/banner.ts";
import { defaultPage } from "../shared/channel.ts";
import { matchAudience } from "../shared/audience.ts";
import { AudienceSummary } from "./AudienceFields";
import { SponsorPreview } from "./Sponsor";
import {
  deadline,
  open,
  vacancy,
  routeFor,
  login,
  DirectoryHeading,
  Match,
  Rate,
  type BoardProps,
  type ActionProps,
} from "./PartnerComponents";
import { Deals } from "./PartnerDesk";
import { CampaignResults } from "./CampaignResults";
import { spotReview } from "../shared/spotReview.ts";
export { Inbox } from "./PartnerDesk";

import { ArrowLeft } from "lucide-react";
import { blocksCategory } from "../shared/creatorTerms.ts";
import { SponsorTerms } from "./Sponsor";
import { BriefLink, PrivateProfile } from "./BriefTools";
import { briefAudience, initialProfile } from "./briefApplication.ts";

function Application({
  campaign: c,
  board,
  channel,
  busy,
  submit,
}: ActionProps & { campaign: Campaign }) {
  const [amount, change] = useState(String(c.amount));
  const [note, write] = useState("");
  const [error, fail] = useState("");
  const [id] = useState(() => crypto.randomUUID());
  const [revision] = useState(board.profileRevision);
  const page = channel.page;
  if (revision !== board.profileRevision)
    return (
      <p>
        Your profile changed.{" "}
        <button
          type="button"
          className="pm-link"
          onClick={() => location.reload()}
        >
          Reload before applying
        </button>
      </p>
    );
  if (board.profile && blocksCategory(board.profile, c))
    return (
      <section className="pm-stack">
        <h2>You excluded this category</h2>
        <p>
          Your profile excludes ads in {c.brandCategory}. Review your
          preferences before applying.
        </p>
        <a className="pm-link" href={"#partners/list/" + c.id}>
          Review exclusions <ArrowRight size={16} />
        </a>
      </section>
    );
  if (c.requireWitness && !board.witnessReady)
    return (
      <section className="pm-stack">
        <h2>Independent verification required</h2>
        <p>
          Ask the Fanfold operator to connect an independent video feed for your
          channel.
        </p>
        <a
          className="pm-link"
          href="#docs/partnerships/independent-verification"
        >
          How verification works <ArrowRight size={16} />
        </a>
      </section>
    );
  if (
    !page.offers.some((o) => o.enabled && o.kind === "sponsor") ||
    page.paused ||
    (c.banner &&
      page.bannerSlots &&
      !page.bannerSlots.includes(c.banner.placement))
  )
    return (
      <section className="pm-stack">
        <h2>Check your channel settings</h2>
        <p>
          Resume requests and enable Sponsor
          {c.banner
            ? " with the " +
              placements[c.banner.placement].label.toLowerCase() +
              " position"
            : ""}{" "}
          before you apply.
        </p>
        <a className="pm-link" href="#channel">
          Edit requests <ArrowRight size={16} />
        </a>
      </section>
    );
  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    fail("");
    try {
      await submit({
        action: "apply",
        actor: channel.handle,
        id,
        campaignId: c.id,
        amount: Number(amount),
        note: note.trim(),
        ...(board.profile === null
          ? {
              profileRevision: 0,
              initialProfile: initialProfile(new FormData(e.currentTarget)),
            }
          : { profileRevision: revision }),
      });
    } catch (err) {
      fail((err as Error).message);
    }
  }
  return (
    <form
      className="pm-stack pm-apply"
      onSubmit={send}
      onChange={() => fail("")}
    >
      <h2>Apply as @{channel.handle}</h2>
      {board.profile === null ? (
        <PrivateProfile />
      ) : (
        <Match fit={matchAudience(c, board.profile)} />
      )}
      {c.amount > 0 ? (
        <label>
          Your rate per spot (test CKB)
          <input
            type="number"
            inputMode="numeric"
            min="1"
            max="100"
            step="1"
            value={amount}
            onChange={(e) => change(e.target.value)}
            required
          />
        </label>
      ) : (
        <p>This spot is unpaid.</p>
      )}
      <label>
        Private note (optional)
        <textarea
          rows={3}
          placeholder="Suggest a date, time and time zone"
          value={note}
          maxLength={240}
          onChange={(e) => write(e.target.value.replace(/[\r\n]/g, " "))}
        />
      </label>
      {board.profile === null && (
        <label className="pb-consent">
          <input type="checkbox" name="consent" value="yes" required />
          <span>
            Save my profile privately and share a copy with {c.brand} (@
            {c.sponsor}). Keep me out of the public directory.
          </span>
        </label>
      )}
      <details>
        <summary>What will the sponsor see?</summary>
        <p>
          Your name, handle, channel link, artwork, rates, completed spots and a
          copy of your{" "}
          {board.profile === null ? (
            "profile above"
          ) : (
            <a className="pm-link" href={"#partners/list/" + c.id}>
              creator profile
            </a>
          )}
          , even if unlisted. Platform imports stay private.
        </p>
      </details>
      {error && <p role="alert">{error}</p>}
      <button disabled={busy} type="submit" className="pm-primary">
        {busy
          ? "Sending…"
          : Number(amount) !== c.amount && Number(amount) > 0
            ? "Propose " + partnerPrice(Number(amount))
            : "Send application"}{" "}
        <ArrowRight size={16} />
      </button>
    </form>
  );
}

function Manage({
  campaign: c,
  board,
  channel,
  now,
  submit,
  busy,
}: ActionProps & { campaign: Campaign }) {
  const [confirm, ask] = useState(false);
  const [error, fail] = useState("");
  const audience = briefAudience(c, board);
  const deals = board.deals.filter((d) => d.campaignId === c.id);
  const booked = deals.filter(
    (d) =>
      d.status === "booked" ||
      (d.status === "started" &&
        d.ticket?.status === "accepted" &&
        d.ticket.roomStatus !== "cancelled"),
  );
  const total = booked.reduce((sum, d) => sum + priceOf(d).amount, 0);
  return (
    <section className="pm-stack">
      <h2>
        {c.slots - c.remaining} of {c.slots} booked
      </h2>
      {c.amount > 0 && (
        <p>
          Agreed total · {total} test CKB
          <br />
          Settled ·{" "}
          {booked.reduce(
            (sum, d) => sum + (spotReview(d, c)?.settledTestCkb ?? 0),
            0,
          )}{" "}
          test CKB
        </p>
      )}
      {audience === "participants" && open(c, now) && (
        <p>
          This paid brief is off the board. To book another spot, you need
          payment access on{" "}
          {c.fiberNetwork === "pudge" ? "Pudge testnet" : "the private devnet"}.
        </p>
      )}
      {(audience === "public" || audience === "pilot") && open(c, now) && (
        <>
          <a href={"#partners/creators/" + c.id} className="pm-primary">
            Find creators for this brief <ArrowRight size={16} />
          </a>
          <small>
            {audience === "pilot"
              ? "Only invited pilot accounts can see this brief and apply."
              : "Anyone with the link can read this brief without signing in."}{" "}
            Applications and offers stay private.
          </small>
        </>
      )}
      {c.destination && (
        <p>
          Outbound clicks · {c.clicks ?? 0}
          <br />
          <small>
            Counts button clicks, including repeats. This does not measure
            audience size.
          </small>
        </p>
      )}
      <a href={"#partners/shows/" + c.id} className="pm-quiet">
        Create a sponsored show <ArrowRight size={16} />
      </a>
      <a href={"#partners/repeat/" + c.id} className="pm-quiet">
        Repeat brief <ArrowRight size={16} />
      </a>
      {!c.closed &&
        !c.target &&
        Date.parse(c.endsAt) > now &&
        (confirm ? (
          <>
            <p>
              Closing ends pending negotiations. Existing bookings keep their
              deadline.
            </p>
            <div className="pm-actions">
              <button
                type="button"
                disabled={busy}
                className="pm-quiet"
                onClick={() =>
                  submit({
                    action: "close",
                    actor: channel.handle,
                    id: c.id,
                  }).catch((e) => fail(e.message))
                }
              >
                Confirm close
              </button>
              <button
                type="button"
                className="pm-link"
                onClick={() => ask(false)}
              >
                Keep open
              </button>
            </div>
          </>
        ) : (
          <button type="button" className="pm-link" onClick={() => ask(true)}>
            Close brief
          </button>
        ))}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
export function BriefPage({
  campaign: c,
  board,
  now,
  actions,
}: { campaign: Campaign; actions?: ActionProps } & BoardProps) {
  const own = c.sponsor === board.actor;
  const deals = board.deals.filter((d) => d.campaignId === c.id);
  const accepting = !c.target && open(c, now);
  const page = (!own && actions?.channel.page) || defaultPage("Sample");
  const preview = {
    ...page,
    offers: page.offers.map((o) =>
      o.kind === "sponsor"
        ? { ...o, enabled: true, amount: c.amount, seconds: c.seconds }
        : o,
    ),
  };
  return (
    <article className="pb-brief">
      <div className="pb-top">
        <a
          className="pm-link"
          href={c.target || own ? "#partners/deals" : "#partners"}
        >
          <ArrowLeft size={16} /> {c.target || own ? "My deals" : "Open briefs"}
        </a>
        <BriefLink key={c.id} campaign={c} board={board} now={now} />
      </div>
      <DirectoryHeading title={c.title}>
        <Rate value={c} />
        {(own || deals.length > 0 || accepting) && (
          <button
            type="button"
            className="pm-quiet pb-jump"
            onClick={() => {
              const action = document.getElementById("pb-action");
              action?.focus({ preventScroll: true });
              action?.scrollIntoView({ block: "start" });
            }}
          >
            {own ? "Manage" : deals.length ? "My deal" : "Apply"}
            <ArrowRight size={16} />
          </button>
        )}
      </DirectoryHeading>
      <div className="pb-deadline">
        <strong>{c.target ? "Private invitation" : vacancy(c, now)}</strong>
        <span>
          Booking deadline · {deadline(c)} (
          {Intl.DateTimeFormat("en-GB").resolvedOptions().timeZone})
        </span>
      </div>
      {own && (
        <CampaignResults board={board} deals={deals} campaign={c} now={now} />
      )}
      <div className="pm-split">
        <section className="pm-stack pdeal-creative">
          <div className="pb-brand">
            <h2>{c.brand}</h2>
            <span>Posted by @{c.sponsor}</span>
          </div>
          <p className="pb-description">{c.description}</p>
          <dl className="pb-details">
            {c.brandCategory && (
              <div>
                <dt>Brand category</dt>
                <dd>{c.brandCategory}</dd>
              </div>
            )}
            <div>
              <dt>Stream category</dt>
              <dd>{c.category}</dd>
            </div>
            <div>
              <dt>Stream language</dt>
              <dd>{c.language}</dd>
            </div>
            {c.amount > 0 && (
              <div>
                <dt>Fiber network</dt>
                <dd>
                  {c.fiberNetwork === "pudge"
                    ? "Pudge testnet"
                    : "Private devnet"}
                </dd>
              </div>
            )}
            {c.amount > 0 && (
              <div>
                <dt>Verification</dt>
                <dd>
                  {c.requireWitness
                    ? "Live OBS and independent verification"
                    : c.requireObs
                      ? "Live OBS required"
                      : "Host or overlay"}
                </dd>
              </div>
            )}
          </dl>
          <AudienceSummary brand value={c.targetAudience} />
          <h2>
            {c.banner
              ? placements[c.banner.placement].label + " banner"
              : "On-screen text"}
          </h2>
          <SponsorPreview
            page={preview}
            name={c.brand}
            message={c.message}
            amount={c.amount}
            banner={c.banner}
            requireObs={c.requireObs}
          />
          {c.message && (
            <p>
              {c.banner ? "Host note · " : ""}
              {c.message}
            </p>
          )}
          {!c.banner && (own || !actions) && (
            <small>Sample layout. The creator chooses the styling.</small>
          )}
          {c.amount > 0 && (
            <SponsorTerms
              amount={c.amount}
              seconds={c.seconds}
              banner={c.banner}
              requireObs={c.requireObs}
            />
          )}
          {c.requireWitness && (
            <p className="pb-witness">
              <a
                className="pm-link"
                href="#docs/partnerships/independent-verification"
              >
                Independent verification
              </a>{" "}
              also requires a connected video feed to confirm the banner.
            </p>
          )}
        </section>
        <aside
          className="pm-paper pm-stack"
          id="pb-action"
          tabIndex={-1}
          aria-label="Booking"
        >
          {actions && own ? (
            <Manage {...actions} campaign={c} />
          ) : deals.length ? (
            <a className="pm-primary" href={routeFor(deals[0])}>
              Open my deal <ArrowRight size={16} />
            </a>
          ) : accepting ? (
            actions ? (
              <Application {...actions} campaign={c} />
            ) : (
              <>
                <h2>Apply for this spot</h2>
                <p>
                  {c.amount > 0
                    ? "Apply at the listed rate or propose your own."
                    : "This is an unpaid placement."}{" "}
                  You’ll return here after signing in to send a private
                  application.
                </p>
                {login("partners/brief/" + c.id)}
              </>
            )
          ) : (
            <>
              <h2>Applications are closed</h2>
              <a className="pm-link" href="#partners">
                Browse open briefs <ArrowRight size={16} />
              </a>
            </>
          )}
        </aside>
      </div>
      {own && (
        <>
          <h2 className="pm-sub">
            {c.target ? "Private invitation" : "Applications and invitations"}
          </h2>
          {deals.length ? (
            <Deals board={board} now={now} deals={deals} />
          ) : (
            <p>No offers yet.</p>
          )}
        </>
      )}
    </article>
  );
}
