import { examples } from "../shared/examples.ts";
import { ScenarioSchema, type Scenario } from "../shared/scenario.ts";
import { issue, localKey } from "./document.ts";

export type GuestHandoff = {
  handle: string;
  scenario: Scenario;
  needsReview: boolean;
  savedLocally: boolean;
};

// Compare normalized data so visits to Studio, including a reload from
// localStorage, don't trigger an offer for the untouched starter project.
const starter = JSON.stringify(ScenarioSchema.parse(examples[0]));

// On shared devices another tab may have saved a different guest workspace.
// Check availability without writing over it or taking any content from it.
function savedInBrowser(snapshot: string, read: () => string | null) {
  try {
    const stored = read();
    if (!stored) return false;
    return (
      JSON.stringify(ScenarioSchema.parse(JSON.parse(stored))) === snapshot
    );
  } catch {
    return false;
  }
}

// Called only for a newly created channel. Keep the snapshot in this tab:
// never infer which guest project to copy from another tab or a later login.
export function guestHandoff(
  handle: string,
  doc: Scenario,
  read = () => window.localStorage.getItem(localKey),
): GuestHandoff | undefined {
  const parsed = ScenarioSchema.safeParse(doc);
  if (!parsed.success) return;
  const snapshot = JSON.stringify(parsed.data);
  if (snapshot === starter) return;
  return {
    handle,
    scenario: parsed.data,
    savedLocally: savedInBrowser(snapshot, read),
    // As with readDocument, allow unfinished graph edits in Studio.
    needsReview: Boolean(issue(parsed.data)),
  };
}
