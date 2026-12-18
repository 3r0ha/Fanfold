import { ChevronDown, X } from "lucide-react";
import { useId, useRef, useState, type ReactNode } from "react";
import { placements, type Banner } from "../shared/banner.ts";
import type { Profile } from "../shared/partners.ts";
import {
  brandCategories,
  categoryName,
  creatorTerms,
  maxExclusions,
  maxRates,
  maxSlots,
  maxTermLength,
  rate,
  rateFormats,
  type Rate,
} from "../shared/creatorTerms.ts";
import "./creator-terms.css";

type Props = {
  profile: Profile;
  update: (patch: Partial<Profile>) => void;
  payments: boolean;
  positions?: readonly Banner["placement"][];
};

function Group({
  title,
  count,
  children,
}: {
  title: string;
  count: number;
  children: ReactNode;
}) {
  return (
    <details
      onInvalidCapture={(e) => {
        e.currentTarget.open = true;
      }}
    >
      <summary>
        {title}
        <span aria-live="polite" data-empty={!count}>
          {count || "Optional"}
        </span>
        <ChevronDown size={17} aria-hidden />
      </summary>
      <div className="ct-body">{children}</div>
    </details>
  );
}

function Remove({ label, remove }: { label: string; remove: () => void }) {
  return (
    <button
      className="icon-btn"
      type="button"
      aria-label={"Remove " + label}
      title="Remove"
      onClick={remove}
    >
      <X size={18} aria-hidden />
    </button>
  );
}

function Rates({ profile, update, payments, positions }: Props) {
  const rows = profile.rateCard ?? [];
  const presets = positions
    ? [
        rateFormats[0],
        ...positions.map((position) => placements[position].label),
      ]
    : rateFormats;
  const add = useRef<HTMLSelectElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const names = rows.map((row) =>
    rate.shape.format.safeParse(row.format).data?.toLowerCase(),
  );
  function change(index: number, patch: Partial<Rate>) {
    update({
      rateCard: rows.map((row, i) =>
        i === index ? { ...row, ...patch } : row,
      ),
    });
  }
  function focus(index: number) {
    requestAnimationFrame(() => {
      (
        list.current?.querySelectorAll<HTMLInputElement>(".ct-format input")[
          index
        ] ?? add.current
      )?.focus();
    });
  }
  return (
    <Group title="Rate card" count={rows.length}>
      <p className="pf-help">
        {payments
          ? "Quote one spot per format. Enter 0 for free or up to 100 test CKB."
          : "New spots are free on this server. Payments are off."}{" "}
        Choose 5 to 90 seconds per spot.
      </p>
      <div ref={list} className="ct-rates">
        {rows.map((entry, i) => {
          const duplicate = !!names[i] && names.indexOf(names[i]) !== i;
          const inactive = rateFormats.some(
            (format) =>
              format.toLowerCase() === names[i] && !presets.includes(format),
          );
          const formatError = duplicate
            ? "This format already has a rate."
            : entry.format && !names[i]
              ? "Use a name in plain text."
              : "";
          const label = entry.format || "format " + (i + 1);
          return (
            <fieldset
              className="ct-rate"
              // biome-ignore lint/suspicious/noArrayIndexKey: These fields are controlled. Using the editable name would reset focus on every keystroke.
              key={i}
              aria-label={"Rate " + (i + 1)}
            >
              <label className="pf-field ct-format">
                Format
                <input
                  required
                  value={entry.format}
                  maxLength={maxTermLength}
                  placeholder="Format name"
                  ref={(el) => el?.setCustomValidity(formatError)}
                  onChange={(e) => change(i, { format: e.target.value })}
                />
              </label>
              <label className="pf-field">
                Test CKB
                <input
                  required
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={100}
                  disabled={!payments}
                  value={Number.isFinite(entry.amount) ? entry.amount : ""}
                  onChange={(e) =>
                    change(i, { amount: e.target.valueAsNumber })
                  }
                />
              </label>
              <label className="pf-field">
                Seconds
                <input
                  required
                  type="number"
                  inputMode="numeric"
                  min={5}
                  max={90}
                  value={Number.isFinite(entry.seconds) ? entry.seconds : ""}
                  onChange={(e) =>
                    change(i, { seconds: e.target.valueAsNumber })
                  }
                />
              </label>
              <Remove
                label={label + " rate"}
                remove={() => {
                  update({ rateCard: rows.filter((_, index) => index !== i) });
                  focus(i);
                }}
              />
              {formatError && (
                <p role="alert" className="pf-error">
                  {formatError}
                </p>
              )}
              {!formatError && inactive && (
                <p className="pf-help">
                  This banner position is off in your sponsor settings.
                </p>
              )}
            </fieldset>
          );
        })}
      </div>
      {rows.length < maxRates ? (
        <div className="pf-field">
          <select
            aria-label="Add a rate"
            ref={add}
            value=""
            onChange={(e) => {
              const format = e.target.value === "custom" ? "" : e.target.value;
              update({
                rateCard: [...rows, { format, amount: 0, seconds: 15 }],
              });
              focus(rows.length);
            }}
          >
            <option value="" disabled>
              Add a format…
            </option>
            {presets.map((format) => (
              <option
                key={format}
                disabled={names.includes(format.toLowerCase())}
              >
                {format}
              </option>
            ))}
            <option value="custom">Custom format</option>
          </select>
        </div>
      ) : (
        <p className="pf-help">Remove a rate to add a new format.</p>
      )}
    </Group>
  );
}

function Availability({ profile, update }: Props) {
  const times = profile.availability ?? [];
  const input = useRef<HTMLInputElement>(null);
  const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const [zone, setZone] = useState(localZone);
  const [error, setError] = useState("");
  function reset() {
    setError("");
    if (input.current) {
      input.current.value = "";
      input.current.setCustomValidity("");
    }
  }
  const display = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone,
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  });
  function add() {
    const raw = input.current?.value;
    if (!raw) return setError("Choose a date and time first.");
    const date = new Date(zone === "UTC" ? raw + "Z" : raw);
    if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now())
      return setError("Choose a future start time.");
    // A native datetime-local input accepts missing wall times in spring.
    // Never let Date silently shift the slot by an hour.
    const offset = zone === "UTC" ? 0 : date.getTimezoneOffset() * 60_000;
    if (new Date(date.getTime() - offset).toISOString().slice(0, 16) !== raw)
      return setError(
        "This time doesn’t exist in your time zone. Choose a different time.",
      );
    const next = creatorTerms.availability.safeParse([
      ...times,
      date.toISOString(),
    ]);
    if (!next.success) return setError(next.error.issues[0].message);
    update({ availability: next.data });
    reset();
    input.current?.focus();
  }
  return (
    <Group title="Available times" count={times.length}>
      <p className="pf-help">
        Suggest stream start times. Sponsors can use them to propose a booking.
      </p>
      {localZone !== "UTC" ? (
        <label className="pf-field">
          Time zone
          <select
            value={zone}
            onChange={(e) => {
              setZone(e.target.value);
              reset();
            }}
          >
            <option value={localZone}>{localZone.replaceAll("_", " ")}</option>
            <option>UTC</option>
          </select>
        </label>
      ) : (
        <p className="pf-help">Times in UTC</p>
      )}
      {times.map((time) => {
        const date = new Date(time);
        const label = display.format(date);
        return (
          <div key={time} className="ct-line">
            <time dateTime={time}>
              {label}
              {date.getTime() <= Date.now() ? " (past)" : ""}
            </time>
            <Remove
              label={label}
              remove={() => {
                update({ availability: times.filter((t) => t !== time) });
                setError("");
                requestAnimationFrame(() => input.current?.focus());
              }}
            />
          </div>
        );
      })}
      {times.length < maxSlots ? (
        <div className="ct-add">
          <label className="pf-field">
            Stream start
            <input
              ref={input}
              type="datetime-local"
              onChange={(e) => {
                setError("");
                e.currentTarget.setCustomValidity(
                  e.currentTarget.value
                    ? "Select Add time or clear this field."
                    : "",
                );
              }}
              aria-invalid={!!error}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  add();
                }
              }}
            />
          </label>
          <button type="button" className="btn" onClick={add}>
            Add time
          </button>
        </div>
      ) : (
        <p className="pf-help">Remove a time to add another.</p>
      )}
      {error && (
        <p role="alert" className="pf-error">
          {error}
        </p>
      )}
    </Group>
  );
}

function Exclusions({ profile, update }: Props) {
  const options = useId();
  const items = profile.excludedCategories ?? [];
  const [entry, setEntry] = useState("");
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  function exclude() {
    const item = categoryName.safeParse(entry);
    const next = creatorTerms.excludedCategories.safeParse([...items, entry]);
    if (!item.success || !next.success) {
      input.current?.focus();
      return setError(
        !item.success
          ? "Enter a category name in plain text."
          : "This category is already excluded.",
      );
    }
    update({ excludedCategories: next.data });
    setEntry("");
    setError("");
    input.current?.setCustomValidity("");
    input.current?.focus();
  }
  return (
    <Group title="Excluded categories" count={items.length}>
      <p className="pf-help">
        Choose advertiser categories you avoid or type your own. Only exact
        category names match.
      </p>
      {items.map((item) => (
        <div key={item} className="ct-line">
          <bdi>{item}</bdi>
          <Remove
            label={item + " exclusion"}
            remove={() => {
              update({ excludedCategories: items.filter((i) => i !== item) });
              setError("");
              requestAnimationFrame(() => input.current?.focus());
            }}
          />
        </div>
      ))}
      {items.length < maxExclusions ? (
        <div className="ct-add">
          <label className="pf-field">
            Advertiser category
            <input
              list={options}
              ref={input}
              value={entry}
              maxLength={maxTermLength}
              placeholder="Choose or type a category"
              autoComplete="off"
              aria-invalid={!!error}
              onChange={(e) => {
                setEntry(e.target.value);
                setError("");
                e.currentTarget.setCustomValidity(
                  e.currentTarget.value.trim()
                    ? "Select Exclude or clear this field."
                    : "",
                );
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  if (entry.trim()) exclude();
                }
              }}
            />
          </label>
          <datalist id={options}>
            {brandCategories
              .filter((c) => !items.includes(c))
              .map((c) => (
                <option key={c} value={c} />
              ))}
          </datalist>
          <button
            type="button"
            className="btn"
            onClick={exclude}
            disabled={!entry.trim()}
          >
            Exclude
          </button>
        </div>
      ) : (
        <p className="pf-help">Remove a category to exclude another.</p>
      )}
      {error && (
        <p role="alert" className="pf-error">
          {error}
        </p>
      )}
    </Group>
  );
}

export function CreatorTerms(props: Props) {
  return (
    <section className="ct-terms">
      <h3>Booking preferences</h3>
      <div>
        <Rates {...props} />
        <Availability {...props} />
        <Exclusions {...props} />
      </div>
    </section>
  );
}
