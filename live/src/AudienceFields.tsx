import { ChevronDown } from "lucide-react";
import { useId, useRef, useState } from "react";
import {
  type Audience,
  ageBands,
  genderOptions,
  interestKey,
  interestOptions,
  InterestSchema,
  maxInterestLength,
  maxInterests,
  regionOptions,
} from "../shared/audience.ts";
import "./audience-fields.css";

type Props = { value: Audience; brand: boolean };
const groups = [
  ["ages", "Age groups", ageBands],
  ["interests", "Interests", interestOptions],
  ["regions", "Regions", regionOptions],
  ["genders", "Gender", genderOptions],
] as const;

export function AudienceSummary({
  value,
  brand,
  compact,
}: Props & { compact?: boolean }) {
  const filled = groups.filter(([key]) => value[key].length);
  if (!filled.length) return null;
  return (
    <div className="aud-summary">
      {!compact && (
        <strong>
          {brand ? "Target audience" : "Audience estimated by creator"}
        </strong>
      )}
      <dl>
        {filled.map(([key, title]) => (
          <div key={key}>
            <dt>{title}</dt>
            <dd>
              <bdi>{value[key].join(", ")}</bdi>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function InterestEntry({
  selected,
  add,
}: {
  selected: string[];
  add: (item: string) => void;
}) {
  const field = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const feedback = useId();
  const full = selected.length >= maxInterests;
  function enter() {
    const result = InterestSchema.safeParse(draft);
    if (
      !result.success ||
      selected.some((tag) => interestKey(tag) === interestKey(result.data))
    ) {
      field.current?.select();
      setError(
        result.success
          ? "This interest is already selected."
          : result.error.issues[0].message,
      );
      return;
    }
    if (full) return;
    add(result.data);
    field.current?.setCustomValidity("");
    setError("");
    setDraft("");
    field.current?.focus();
  }
  return (
    <div className="aud-entry">
      <input
        ref={field}
        aria-label="Custom interest"
        aria-describedby={feedback}
        aria-invalid={!!error}
        enterKeyHint="done"
        maxLength={maxInterestLength}
        autoComplete="off"
        placeholder="Another interest"
        value={draft}
        onInvalid={(e) => {
          // An incomplete draft should not disappear when the parent form
          // submits from another section of the accordion.
          const details = e.currentTarget.closest("details");
          if (details) details.open = true;
        }}
        onChange={(e) => {
          e.currentTarget.setCustomValidity(
            e.currentTarget.value.trim()
              ? "Add this interest or clear the field."
              : "",
          );
          setDraft(e.currentTarget.value);
          setError("");
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            if (draft.trim()) enter();
          }
        }}
      />
      <button
        type="button"
        className="btn"
        aria-label="Add interest"
        disabled={full || !draft.trim()}
        onClick={enter}
      >
        Add
      </button>
      <div id={feedback} role="status" className="aud-feedback">
        {error ? (
          <span>{error}</span>
        ) : full ? (
          "Remove an interest to add another."
        ) : draft.trim() ? (
          "Choose Add to include this interest."
        ) : (
          `${selected.length} of ${maxInterests} selected`
        )}
      </div>
    </div>
  );
}

export function AudienceFields({
  value,
  brand,
  onChange,
}: Props & { onChange: (next: Audience) => void }) {
  const id = useId();
  const [entryVersion, resetEntry] = useState(0);
  return (
    <fieldset className="aud-fields" aria-describedby={id}>
      <legend>
        {brand ? "Who do you want to reach?" : "Who watches your stream?"}
      </legend>
      <p id={id}>
        {brand
          ? "Pick what matters for this campaign. Leave a group empty to include everyone."
          : "Estimate your main viewer groups. Share only audience trends. Leave out anything you’re unsure about."}
      </p>
      {groups.map(([key, title, options]) => {
        const selected = value[key];
        const interests = key === "interests";
        const atLimit = interests && selected.length >= maxInterests;
        const choices: readonly string[] = interests
          ? [...new Set([...options, ...selected])]
          : options;
        return (
          <details name={id} key={key}>
            <summary>
              <span>
                {title}
                {selected.length > 1 && ` (${selected.length})`}
              </span>
              <bdi data-empty={!selected.length}>
                {selected.length
                  ? selected.join(", ")
                  : brand
                    ? "Any"
                    : "Unspecified"}
              </bdi>
              <ChevronDown size={17} aria-hidden />
            </summary>
            <fieldset className="aud-choices" aria-label={title}>
              {choices.map((item) => {
                const checked = selected.includes(item);
                return (
                  <label key={item}>
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={!checked && atLimit}
                      onChange={() =>
                        onChange({
                          ...value,
                          [key]: checked
                            ? selected.filter((entry) => entry !== item)
                            : [...selected, item],
                        })
                      }
                    />
                    <bdi>{item}</bdi>
                  </label>
                );
              })}
            </fieldset>
            {interests && (
              <InterestEntry
                key={entryVersion}
                selected={selected}
                add={(item) =>
                  onChange({ ...value, interests: [...selected, item] })
                }
              />
            )}
            {selected.length > 0 && (
              <button
                type="button"
                className="aud-clear"
                onClick={(e) => {
                  e.currentTarget
                    .closest("details")
                    ?.querySelector("summary")
                    ?.focus();
                  if (interests) resetEntry((version) => version + 1);
                  onChange({ ...value, [key]: [] });
                }}
              >
                Clear {title.toLowerCase()}
              </button>
            )}
          </details>
        );
      })}
    </fieldset>
  );
}
