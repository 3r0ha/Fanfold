// Local, self-reported OBS Browser Source observations. An active source
// may be covered by another layer and streaming cannot establish viewership.
export type ObsStatus = "standby" | "active" | "streaming";

type Bridge = {
  pluginVersion: string;
  getStatus?: (
    callback: (data: { streaming?: boolean } | null) => void,
  ) => void;
};
type Output = {
  phase: "unknown" | "Starting" | "Started" | "Stopping" | "Stopped";
};
type Source = {
  bridge: Bridge;
  active: boolean;
  visible: boolean;
  output: Output;
};
type ObsWindow = Window & { obsstudio?: Bridge; fanfoldObs?: Source };

// The only missing output event should be a stream that started before the
// page loaded. getStatus requires Read OBS. A denied read can return null.
const refreshMs = 1000;
const maxAgeMs = 2500;
let probe:
  { output: Output; requested: number; confirmed?: number } | undefined;

function streaming({ bridge, output }: Source): boolean {
  if (output.phase !== "unknown") return output.phase === "Started";
  if (!bridge.getStatus) return false;
  const now = performance.now();
  if (probe?.output !== output || now - probe.requested >= refreshMs) {
    const request = {
      output,
      requested: now,
      confirmed: probe?.output === output ? probe.confirmed : undefined,
    };
    probe = request;
    try {
      bridge.getStatus((result) => {
        // A newer query owns its own sample. Date readings at request time
        // so an old callback cannot extend an observation's lifetime.
        request.confirmed = result?.streaming === true ? now : undefined;
      });
    } catch {
      request.confirmed = undefined;
    }
  }
  return probe.confirmed !== undefined && now - probe.confirmed < maxAgeMs;
}

export function obsStatus(): ObsStatus | undefined {
  if (typeof window === "undefined") return;
  const { obsstudio, fanfoldObs: source } = window as ObsWindow;
  if (!obsstudio?.pluginVersion) return;
  if (
    source?.bridge !== obsstudio ||
    !source.active ||
    !source.visible ||
    window.document.visibilityState !== "visible"
  )
    return "standby";
  return streaming(source) ? "streaming" : "active";
}
