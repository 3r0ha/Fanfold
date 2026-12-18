import type { WheelSettings } from "./scenario.ts";

export const defaultWheel: WheelSettings = {
  x: 73,
  y: 51,
  size: 46,
  turns: 4,
  ink: "#201829",
  colors: ["#DCFA65", "#B9A5FF", "#FF9985", "#81E5D2", "#FFF2CA"],
};

// The pointer is fixed at twelve o'clock. Sector 0 starts under it; positive
// rotation moves sectors clockwise. The engine consumes the same draw at timeout.
// Derive pose from show time rather than frame counts so a late join catches up.
export function wheelPose(
  count: number,
  draw: number,
  turns: number,
  seconds: number,
  elapsed: number,
  reduced = false,
) {
  const sector = 360 / count;
  const winner = Math.floor(draw * count);
  const t = Math.max(0, Math.min(1, elapsed / (seconds * 0.78)));
  const settled = t === 1;
  const travel = turns * 360 + (winner ? 360 - winner * sector : 0);
  // Rapid acceleration, then friction to a stop. Cubic derivative 12t(1-t)^2.
  const progress = reduced ? Number(settled) : t * t * (6 + t * (-8 + 3 * t));
  const angle = travel * progress;
  // Deflect the pointer as a stud passes and let it spring back between studs.
  const sweep = (angle / sector + 0.5) % 1;
  const kick =
    reduced || settled
      ? 0
      : Math.max(0, 1 - Math.min(sweep * 3, (1 - sweep) * 9)) * -14;
  return { winner, sector, angle, settled, kick };
}

// Bound the rotating silhouette including the fixed pointer. Edge bleed is
// intentional when the artist chooses to crop the wheel.
export function clipped({ x, y, size }: WheelSettings) {
  const height = (size * 16) / 9;
  return (
    x < size * 0.5 ||
    100 - x < size * 0.5 ||
    y < height * 0.56 ||
    100 - y < height * 0.51
  );
}
