// OBS sends activation changes, not an initial snapshot. Listen before the
// application bundle loads so even a short scene switch reaches the player.
(() => {
  const bridge = window.obsstudio;
  if (typeof bridge?.pluginVersion !== "string" || !bridge.pluginVersion)
    return;
  const state = {
    bridge,
    active: false,
    visible: true,
    output: { phase: "unknown" },
  };
  window.fanfoldObs = state;
  window.addEventListener("obsSourceActiveChanged", (event) => {
    state.active = event.detail?.active === true;
  });
  window.addEventListener("obsSourceVisibleChanged", (event) => {
    state.visible = event.detail?.visible === true;
  });
  for (const phase of ["Starting", "Started", "Stopping", "Stopped"]) {
    window.addEventListener(`obsStreaming${phase}`, () => {
      // Replacing this object invalidates pending getStatus callbacks.
      state.output = { phase };
    });
  }
  window.addEventListener("obsExit", () => {
    state.active = false;
    state.output = { phase: "Stopped" };
  });
})();
