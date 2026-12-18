import type { Scenario } from "../shared/scenario.ts";
import { Art } from "./Art";
import { Dialog } from "./Dialogs";
import type { GuestHandoff } from "./GuestProjectModel";
import "./GuestProject.css";

export { guestHandoff, type GuestHandoff } from "./GuestProjectModel";

type Props = {
  handoff: GuestHandoff;
  dismiss: () => void;
  onOpen: (scenario: Scenario) => void;
};

export function GuestProject({ handoff, dismiss, onOpen }: Props) {
  const { handle, scenario, needsReview, savedLocally } = handoff;
  const first = scenario.stages[0];
  return (
    <Dialog title="Keep working on this show?" width={440} close={dismiss}>
      <div className="ff-edit-form ff-guest-project">
        <figure>
          <div aria-hidden="true" className="ff-stage" data-scenario={first.id}>
            <Art
              stage={first}
              score={0}
              count={0}
              remaining={first.seconds}
              elapsed={0}
              vars={scenario.variables}
              track={first.music?.tracks[0]?.title}
              preview
            />
          </div>
          <figcaption>
            <strong>{scenario.name}</strong>
            <span>{scenario.stages.length} scenes</span>
          </figcaption>
        </figure>
        <p>
          Open a copy in <b>@{handle}</b>’s Studio on this device. Your guest
          workspace stays separate.{" "}
          {needsReview
            ? "Finish the highlighted edits before saving a draft."
            : savedLocally
              ? "You can also open it later from Studio → Scenarios in this browser."
              : "Use Save draft inside Studio to keep this copy."}
        </p>
        {!savedLocally && (
          <p>
            This version may be lost if you leave.{" "}
            <a
              download="guest-project.json"
              href={
                "data:application/json;charset=utf-8," +
                encodeURIComponent(JSON.stringify(scenario, null, 2))
              }
            >
              Download a backup
            </a>
          </p>
        )}
        <div className="ff-distribute">
          <button type="button" className="btn" onClick={dismiss}>
            Skip for now
          </button>
          <button
            type="button"
            className="btn primary"
            onClick={() => {
              onOpen(scenario);
              dismiss();
            }}
          >
            Copy to Studio
          </button>
        </div>
      </div>
    </Dialog>
  );
}
