import { useState, type FormEvent } from "react";
import { ArrowRight, ArrowUpRight, Play } from "lucide-react";
import {
  type Campaign,
  type Creator,
  type PartnerBoard,
  type PartnerCommand,
  type PartnerResult,
  partnerPrice,
} from "../shared/partners.ts";
import { placements, type Banner } from "../shared/banner.ts";
import { matchAudience } from "../shared/audience.ts";
import { invitationAmount, placementRate } from "./partnerSelection.ts";
import "./creator-invites.css";

export function Highlights({ creator }: { creator: Creator }) {
  if (!creator.highlights?.length) return null;
  return (
    <section className="ci-reel">
      <h3>Selected by {creator.name}</h3>
      {creator.highlights.map(({ title, url }) => (
        <a href={url} rel="noopener noreferrer" target="_blank" key={url}>
          <Play size={15} aria-hidden />
          <span>
            <bdi>{title}</bdi>
            <small>
              {url.startsWith("https://clips.twitch.tv/")
                ? "Twitch clip"
                : "YouTube video"}
            </small>
          </span>
          <ArrowUpRight size={16} aria-hidden />
        </a>
      ))}
    </section>
  );
}

export function CreatorRate({
  creator,
  banner,
  amount,
  seconds,
  fixedDuration = false,
  onChoose,
}: {
  creator: Creator;
  banner?: Banner;
  amount: number | null;
  seconds: number;
  fixedDuration?: boolean;
  onChoose: (amount: number, seconds: number) => void;
}) {
  const rate = placementRate(creator, banner);
  const differentLength = rate.seconds !== seconds;
  const canChoose =
    rate.amount > 0 &&
    (differentLength || rate.amount !== amount) &&
    !(fixedDuration && differentLength);
  return (
    <div className="ci-pricing">
      <div aria-live="polite">
        <strong>@{creator.handle}’s rate</strong>
        <span>{rate.price}</span>
        {fixedDuration && differentLength && (
          <span>Ask about the {seconds}s price in your note.</span>
        )}
      </div>
      {canChoose && (
        <button
          type="button"
          className="pm-quiet"
          onClick={() => onChoose(rate.amount, rate.seconds)}
        >
          {differentLength ? "Use rate and duration" : "Use this rate"}
        </button>
      )}
    </div>
  );
}

type InviteProps = {
  creator: Creator;
  campaign: Campaign;
  board: PartnerBoard;
  busy: boolean;
  submit: (cmd: PartnerCommand) => Promise<PartnerResult>;
};
export function InviteForm({
  creator,
  campaign,
  board,
  busy,
  submit,
}: InviteProps) {
  const [opening] = useState(() => ({
    revision: creator.revision,
    id: crypto.randomUUID(),
  }));
  const [amount, setAmount] = useState(String(campaign.amount));
  const [note, setNote] = useState("");
  const [error, fail] = useState("");
  const changed = opening.revision !== creator.revision;
  const fit = matchAudience(campaign, creator);
  const offer = invitationAmount(campaign, amount);
  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || changed || offer === null || campaign.sponsor !== board.actor)
      return;
    fail("");
    try {
      await submit({
        action: "invite",
        actor: campaign.sponsor,
        id: opening.id,
        campaignId: campaign.id,
        creator: creator.handle,
        profileRevision: opening.revision,
        amount: offer,
        note: note.trim(),
      });
    } catch (err) {
      fail((err as Error).message);
    }
  }
  return (
    <form className="pm-stack pm-apply" onSubmit={send}>
      <div>
        <h2>Invite @{creator.handle}</h2>
        <p>
          {campaign.title} · {campaign.seconds}s ·{" "}
          {partnerPrice(campaign.amount)} listed
        </p>
      </div>
      {fit.matches.length > 0 && (
        <p>Matches on {fit.matches.join(", ").toLowerCase()}.</p>
      )}
      {!!campaign.amount && (
        <>
          <label>
            Offer per spot in test CKB
            <input
              type="number"
              inputMode="numeric"
              min="1"
              max="100"
              required
              value={amount}
              aria-invalid={offer === null}
              onChange={(e) => setAmount(e.target.value)}
            />
            {offer === null && (
              <small role="alert">Enter a whole number from 1 to 100.</small>
            )}
          </label>
          <CreatorRate
            creator={creator}
            banner={campaign.banner}
            amount={offer}
            seconds={campaign.seconds}
            fixedDuration
            onChoose={(value) => setAmount(String(value))}
          />
        </>
      )}
      <label>
        Private note (optional)
        <textarea
          maxLength={240}
          placeholder="Suggest a date and time with a time zone"
          value={note}
          rows={2}
          onChange={(e) => setNote(e.target.value.replace(/[\r\n]/g, " "))}
        />
      </label>
      <small>
        Only this creator sees your offer. Accepting it uses one of the{" "}
        {campaign.remaining} remaining{" "}
        {campaign.remaining === 1 ? "spot" : "spots"}. You can withdraw before
        acceptance.
      </small>
      {changed ? (
        <p role="alert">
          This channel changed. Close and reopen the invitation to review the
          latest profile.
        </p>
      ) : (
        error && <p role="alert">{error}</p>
      )}
      <button
        className="pm-primary"
        type="submit"
        disabled={busy || changed || offer === null}
      >
        {busy
          ? "Sending…"
          : offer === null
            ? "Enter an offer"
            : offer
              ? `Send ${partnerPrice(offer)} invitation`
              : "Send free invitation"}
        <ArrowRight size={17} />
      </button>
    </form>
  );
}
export function CreatorInvite(props: InviteProps) {
  const { campaign, creator, board } = props;
  const [shown, show] = useState(false);
  if (creator.handle === board.actor || campaign.sponsor !== board.actor)
    return null;
  const existing = board.deals.find(
    (d) => d.campaignId === campaign.id && d.creator === creator.handle,
  );
  if (existing)
    return (
      <a className="pm-link" href={"#partners/deal/" + existing.id}>
        View existing offer <ArrowRight size={15} />
      </a>
    );
  if (
    campaign.banner &&
    !creator.placements.includes(campaign.banner.placement)
  )
    return (
      <small>
        This channel doesn’t take{" "}
        {placements[campaign.banner.placement].label.toLowerCase()} banners.
      </small>
    );
  return (
    <div className="ci-invite">
      <button
        className="pm-link"
        type="button"
        aria-expanded={shown}
        onClick={() => show(!shown)}
      >
        {shown ? "Close invitation" : "Invite to this brief"}
      </button>
      {shown && <InviteForm {...props} />}
    </div>
  );
}
