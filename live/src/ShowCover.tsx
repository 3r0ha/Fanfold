import type { Scenario } from "../shared/scenario.ts";
import { Art } from "./Art";

// Covers identify the bundled templates. Only Art represents the overlay.
export function ShowCover({
  scenario,
  overlay = false,
}: {
  scenario: Scenario;
  overlay?: boolean;
}) {
  const opening = scenario.stages[0];
  return (
    <div className="ff-stage" data-scenario={opening.id} aria-hidden="true">
      {overlay ? (
        <Art
          stage={opening}
          score={0}
          count={0}
          elapsed={0}
          remaining={opening.seconds}
          preview
          vars={scenario.variables}
        />
      ) : (
        <img
          className="ff-print"
          src={`/prints/${opening.id}.svg`}
          alt=""
          width="640"
          height="360"
          decoding="async"
        />
      )}
    </div>
  );
}
