export type Point = { x: number; y: number };
type Axis = keyof Point;
export type Guides = Partial<Record<Axis, Point>>;
export type DragGeometry = {
  origin: Point;
  anchors: Point[];
  width: number;
  height: number;
};
const center = { x: 50, y: 50 };
const tenth = (n: number) => Math.round(n * 10) / 10;

// Read the rendered translations once, before a drag. Text can be inset by
// Art to stay on screen. Hidden and out-of-time layers have no SVG group.
export function geometry(moving: SVGGElement): DragGeometry | undefined {
  const svg = moving.ownerSVGElement;
  if (!svg) return;
  const { width, height } = svg.getBoundingClientRect();
  const box = svg.viewBox.baseVal;
  if (!width || !height || !box.width || !box.height) return;
  function anchor(piece: SVGGElement): Point {
    const { e, f } = piece.transform.baseVal.getItem(0).matrix;
    return {
      x: tenth((100 * (e - box.x)) / box.width),
      y: tenth((100 * (f - box.y)) / box.height),
    };
  }
  const pieces = svg.querySelectorAll<SVGGElement>(".ff-art-piece[transform]");
  return {
    width,
    height,
    origin: anchor(moving),
    anchors: Array.from(pieces)
      .filter((p) => p !== moving)
      .reverse()
      .map(anchor),
  };
}

function nearest(
  value: number,
  axis: Axis,
  anchors: Point[],
  threshold: number,
) {
  let match: Point | undefined;
  for (const point of [center, ...anchors]) {
    const distance = Math.abs(value - point[axis]);
    // At a tie prefer canvas center, then the uppermost visible layer.
    if (
      distance <= threshold &&
      (!match || distance < Math.abs(value - match[axis]) - 1e-8)
    ) {
      match = point;
    }
  }
  return match;
}

export function align(
  point: Point,
  { origin, anchors, width, height }: DragGeometry,
  radiusPx: number,
  constrain: boolean,
) {
  const position = { ...point };
  const guides: Guides = {};
  const fixed = !constrain
    ? undefined
    : Math.abs(point.x - origin.x) * width >=
        Math.abs(point.y - origin.y) * height
      ? "y"
      : "x";
  for (const axis of ["x", "y"] as const) {
    const extent = axis === "x" ? width : height;
    const match =
      fixed === axis
        ? origin
        : radiusPx > 0
          ? nearest(
              point[axis],
              axis,
              anchors,
              Math.min(3, (100 * radiusPx) / extent),
            )
          : undefined;
    if (match) {
      position[axis] = match[axis];
      guides[axis] = match;
    }
  }
  return { position, guides };
}

// A keyboard nudge is intentional. Snapping it could trap the layer on a guide.
export function nudge({ x, y }: Point, key: string, step: number): Point {
  const shift = (v: number) => Math.max(0, Math.min(100, tenth(v)));
  switch (key) {
    case "ArrowLeft":
      return { x: shift(x - step), y };
    case "ArrowRight":
      return { x: shift(x + step), y };
    case "ArrowUp":
      return { x, y: shift(y - step) };
    case "ArrowDown":
      return { x, y: shift(y + step) };
    default:
      return { x, y };
  }
}
