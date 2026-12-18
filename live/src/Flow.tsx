import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Graph, layout } from "@dagrejs/dagre";
import {
  ReactFlow,
  Background,
  Panel,
  Handle,
  Position,
  BaseEdge,
  EdgeLabelRenderer,
  useReactFlow,
  useViewport,
  getBezierPath,
  getSmoothStepPath,
  type Edge,
  type EdgeProps,
  type Node,
  type NodeProps,
  type Connection,
  type XYPosition,
  type ReactFlowInstance,
} from "@xyflow/react";
import {
  ChartNoAxesColumn,
  Hand,
  Mic,
  Timer,
  Shuffle,
  Trophy,
  CircleSlash,
  Gauge,
  Plus,
  Minus,
  Maximize,
  Network,
  Clock3,
  X,
} from "lucide-react";
import type { Stage, Scenario } from "../shared/scenario.ts";
import { canRoute, reconnect } from "./flowPaths";
import "@xyflow/react/base.css";
import "./flow.css";

type Props = {
  scenario: Scenario;
  selected: string;
  onSelect: (id: string) => void;
  onChange: (s: Stage) => void;
  onAdd: (from: string, choice: number | "timeout") => void;
};
type Block = Node<
  { stage: Stage; first: boolean; slots: number[]; fallback: boolean },
  "block"
>;
type Branch = Edge<
  {
    label: string;
    context: string;
    add: () => void;
    focused: boolean;
    rail?: number;
    slots: number;
    compact: boolean;
    shared: boolean;
  },
  "branch"
>;
const layouts = {
  wide: { width: 238, height: 86, nodesep: 110, ranksep: 74, rail: 52 },
  medium: { width: 203, height: 86, nodesep: 46, ranksep: 78, rail: 34 },
  small: { width: 154, height: 76, nodesep: 24, ranksep: 72, rail: 27 },
} as const;
type Size = keyof typeof layouts;

const modes = {
  vote: [ChartNoAxesColumn, "Vote"],
  rally: [Hand, "Rally"],
  host: [Mic, "Host call"],
  timer: [Timer, "Timer"],
  score: [Gauge, "Score"],
  random: [Shuffle, "Random"],
  win: [Trophy, "Win"],
  cancel: [CircleSlash, "Cancel"],
} as const;

function StageBlock({ data, selected }: NodeProps<Block>) {
  const { stage, first, slots, fallback } = data;
  const [Icon, label] = modes[stage.mode];
  const turns =
    stage.mode === "rally" ? "taps" : stage.mode === "vote" ? "votes" : "";
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: The wrapper only isolates handle taps. React Flow owns keyboard selection on the parent.
    <div
      className={`ff-block ff-mode-${stage.mode}${selected ? " ff-selected" : ""}`}
      title={stage.title}
      role="presentation"
      onClick={(event) => {
        if (
          event.target instanceof Element &&
          event.target.closest(".react-flow__handle")
        )
          event.stopPropagation();
      }}
    >
      {!first && (
        <Handle
          type="target"
          position={Position.Top}
          id="in"
          isConnectableStart={false}
          title="Connect a branch here"
        />
      )}
      {!first && (
        <Handle
          type="target"
          position={Position.Right}
          id="late"
          isConnectableStart={false}
          isConnectable={false}
          style={{ visibility: fallback ? "visible" : "hidden" }}
          className="ff-late"
        />
      )}
      <div className="ff-block-meta">
        <span className="ff-block-kind">
          <Icon size={16} strokeWidth={2.25} />
          <span className={turns ? "ff-kind-name" : undefined}>{label}</span>
          {turns && (
            <span className="ff-goal-compact">
              {stage.target} {stage.target === 1 ? turns.slice(0, -1) : turns}
            </span>
          )}
        </span>
        {turns && (
          <span className="ff-goal">
            {stage.target} {stage.target === 1 ? turns.slice(0, -1) : turns}
          </span>
        )}
        {stage.mode === "score" && (
          <span className="ff-goal">≥ {stage.target}</span>
        )}
        {stage.mode !== "cancel" && (
          <span>
            <Clock3 size={12} />
            {stage.seconds}s
          </span>
        )}
      </div>
      <div className="ff-block-title">{stage.title || "Untitled stage"}</div>
      {stage.choices.map(({ label }, i) => (
        <Handle
          key={slots[i]}
          position={Position.Bottom}
          id={String(i)}
          type="source"
          title={`Drag to redirect “${label}”`}
          style={{ left: `${slots[i]}%` }}
        />
      ))}
      {stage.timeout && (
        <Handle
          type="source"
          position={Position.Right}
          id="timeout"
          className="ff-timeout"
          title="Drag to change the timeout destination"
        />
      )}
    </div>
  );
}

function BranchLine(props: EdgeProps<Branch>) {
  const { sourceX, sourceY, targetX, targetY, data } = props;
  if (!data) return null;
  const { focused, rail, slots, label, add, compact, shared } = data;
  const timeout = rail !== undefined;
  const path = timeout
    ? getSmoothStepPath({
        ...props,
        borderRadius: 22,
        offset: Math.max(28, rail - Math.max(sourceX, targetX)),
      })[0]
    : getBezierPath(props)[0];
  // Keep the labels of crossing branches close to their respective sources.
  const x = timeout
    ? rail
    : slots > 1 && shared
      ? sourceX
      : sourceX + (targetX - sourceX) * (slots > 1 ? 0.23 : 0.5);
  const y = timeout
    ? (sourceY + targetY) / 2
    : sourceY + (targetY - sourceY) * (slots > 1 ? 0.38 : 0.5);
  const rotate = timeout && compact ? " rotate(-90deg)" : "";
  const limit =
    slots > 2
      ? Math.floor((compact ? 174 : 203) / slots)
      : compact && shared
        ? 84
        : 115;
  return (
    <>
      <BaseEdge
        id={props.id}
        path={path}
        style={{
          stroke: timeout ? "#ac8292" : focused ? "var(--violet)" : "#9994ad",
          strokeDasharray: timeout ? "5 5" : undefined,
          strokeWidth: focused ? 2.3 : 1.75,
        }}
      />
      <EdgeLabelRenderer>
        <button
          type="button"
          className={`ff-branch nodrag nopan${timeout ? " ff-deadline" : focused ? " ff-current" : ""}`}
          style={{
            transform: `translate(-50%, -50%) translate(${x}px, ${y}px)${rotate}`,
            maxWidth: limit,
          }}
          aria-label={data.context}
          title={data.context}
          onClick={add}
        >
          <span>{label}</span>
          <Plus size={13} strokeWidth={2.25} />
        </button>
      </EdgeLabelRenderer>
    </>
  );
}

const nodeTypes = { block: StageBlock },
  edgeTypes = { branch: BranchLine };
const views = {
  wide: {
    padding: { left: "5%", right: "15%", top: "5%", bottom: "62px" },
    maxZoom: 1.27,
  },
  medium: {
    padding: { left: "19px", right: "63px", top: "6%", bottom: "62px" },
    maxZoom: 1.2,
  },
  small: {
    padding: { left: "13px", right: "48px", top: "4%", bottom: "56px" },
    minZoom: 0.86,
    maxZoom: 1.12,
  },
} as const;
function ZoomTools({ reset, size }: { reset: () => void; size: Size }) {
  const { zoomIn, zoomOut, fitView, zoomTo } = useReactFlow();
  const { zoom } = useViewport();
  return (
    <Panel position="bottom-left" className="ff-zoom">
      <button
        type="button"
        aria-label="Zoom out"
        title="Zoom out"
        onClick={() => zoomOut()}
      >
        <Minus size={16} />
      </button>
      <button
        type="button"
        aria-label="Actual size"
        title="Actual size"
        onClick={() => zoomTo(1)}
      >
        {Math.round(zoom * 100)}%
      </button>
      <button
        type="button"
        aria-label="Zoom in"
        title="Zoom in"
        onClick={() => zoomIn()}
      >
        <Plus size={16} />
      </button>
      <button
        type="button"
        aria-label="Fit stages"
        title="Fit stages"
        onClick={() => fitView({ ...views[size], minZoom: 0.12 })}
      >
        <Maximize size={15} />
      </button>
      <button
        type="button"
        aria-label="Arrange stages"
        title="Arrange stages"
        onClick={reset}
      >
        <Network size={16} />
      </button>
    </Panel>
  );
}

// Keep common fallback paths out of the main layout. Show the selected stage’s
// fallback along the side so the vote and success paths remain legible.
function arrange(topology: string, size: Size) {
  const { width, height, nodesep, ranksep } = layouts[size];
  const links: [string, string[], string?][] = JSON.parse(topology);
  const g = new Graph()
    .setGraph({ rankdir: "TB", nodesep, ranksep })
    .setDefaultEdgeLabel(() => ({}));
  const targets = new Set(links.flatMap(([, choices]) => choices));
  for (const [id] of links) g.setNode(id, { width, height });
  for (const [id, choices, timeout] of links) {
    for (const to of choices) if (g.hasNode(to)) g.setEdge(id, to);
    if (timeout && !targets.has(timeout) && g.hasNode(timeout))
      g.setEdge(id, timeout);
  }
  layout(g);
  return new Map(
    links.map(([id]) => {
      const { x, y } = g.node(id);
      return [id, { x: -x - width / 2, y: y - height / 2 }];
    }),
  );
}

export function Flow(props: Props) {
  const topology = JSON.stringify(
    props.scenario.stages.map((s) => [
      s.id,
      s.choices.map((c) => c.to),
      s.timeout,
    ]),
  );
  const pane = useRef<HTMLDivElement>(null);
  const flow = useRef<ReactFlowInstance<Block, Branch> | null>(null);
  const [size, setSize] = useState<Size | null>(null);
  useLayoutEffect(() => {
    const el = pane.current;
    if (!el) return;
    let frame = 0;
    const resize = () => {
      const w = el.clientWidth;
      if (!w || !el.clientHeight) return;
      const next = w > 700 ? "wide" : w > 460 ? "medium" : "small";
      setSize(next);
      cancelAnimationFrame(frame);
      // Let the viewport's own observer update its bounds before refitting.
      frame = requestAnimationFrame(() => {
        flow.current?.fitView(views[next]);
      });
    };
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    resize();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);
  return (
    <div ref={pane} className="ff-flow" data-size={size}>
      {size && (
        <Canvas
          {...props}
          key={topology + size}
          topology={topology}
          size={size}
          onInit={(instance) => {
            flow.current = instance;
          }}
        />
      )}
    </div>
  );
}

function Canvas({
  scenario,
  selected,
  onSelect,
  onChange,
  onAdd,
  topology,
  size,
  onInit,
}: Props & {
  topology: string;
  size: Size;
  onInit: (instance: ReactFlowInstance<Block, Branch>) => void;
}) {
  const { stages } = scenario;
  const { width, height, rail: offset } = layouts[size];
  const arranged = useMemo(() => arrange(topology, size), [topology, size]);
  const [positions, setPositions] = useState(arranged);
  const [warning, warn] = useState("");
  const [reset, setReset] = useState(0);
  const rail =
    Math.max(...Array.from(positions.values(), (p) => p.x)) + width + offset;
  const fallback = stages.find((s) => s.id === selected)?.timeout;
  const incoming = new Map<string, number>();
  for (const stage of stages)
    for (const { to } of stage.choices)
      incoming.set(to, (incoming.get(to) ?? 0) + 1);
  const inset = size === "small" ? 21 : 17;
  const nodes: Block[] = stages.map((stage, i) => {
    const outputs = stage.choices
      .map((c, index) => ({ index, x: arranged.get(c.to)?.x ?? 0 }))
      .sort((a, b) => a.x - b.x);
    const slots: number[] = [];
    outputs.forEach(({ index }, k) => {
      slots[index] =
        outputs.length === 1
          ? 50
          : inset + ((100 - 2 * inset) * k) / (outputs.length - 1);
    });
    return {
      id: stage.id,
      type: "block",
      width,
      height,
      measured: { width, height },
      position: positions.get(stage.id) ?? { x: 0, y: 0 },
      selected: stage.id === selected,
      ariaLabel: `${modes[stage.mode][1]}, ${stage.title}`,
      data: { stage, first: i === 0, slots, fallback: fallback === stage.id },
    };
  });
  const edges: Branch[] = [];
  for (const stage of stages) {
    const focused = selected === stage.id;
    function branch(choice: number | "timeout", target: string, label: string) {
      if (!positions.has(target) || target === stages[0].id) return;
      const late = choice === "timeout";
      edges.push({
        id: `${stage.id}:${choice}`,
        type: "branch",
        source: stage.id,
        target,
        sourceHandle: String(choice),
        targetHandle: late ? "late" : "in",
        selectable: false,
        data: {
          label,
          context: `Insert stage on ${label} from “${stage.title}” to “${stages.find((s) => s.id === target)?.title ?? target}”`,
          compact: size !== "wide",
          shared: !late && (incoming.get(target) ?? 0) > 1,
          focused,
          rail: late ? rail : undefined,
          slots: late ? 1 : stage.choices.length,
          add: () => onAdd(stage.id, choice),
        },
      });
    }
    stage.choices.forEach((c, i) => {
      branch(i, c.to, c.label);
    });
    if (focused && stage.timeout) branch("timeout", stage.timeout, "Timeout");
  }
  function connect(c: Connection) {
    const { updated, error } = reconnect(
      scenario,
      c.source,
      c.sourceHandle,
      c.target,
    );
    if (error) return warn(error);
    if (!updated) return;
    onChange(updated);
    onSelect(c.source);
  }
  return (
    <ReactFlow<Block, Branch>
      forceColorMode="light"
      onInit={onInit}
      elevateEdgesOnSelect={false}
      key={reset}
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      fitView
      fitViewOptions={views[size]}
      minZoom={0.12}
      maxZoom={2.5}
      zoomOnDoubleClick={false}
      selectNodesOnDrag={false}
      edgesFocusable={false}
      deleteKeyCode={null}
      multiSelectionKeyCode={null}
      onNodesChange={(changes) => {
        const moved = new Map<string, XYPosition>();
        for (const change of changes) {
          if (change.type === "position" && change.position)
            moved.set(change.id, change.position);
          if (
            change.type === "select" &&
            change.selected &&
            selected !== change.id
          )
            onSelect(change.id);
        }
        if (moved.size) setPositions((prev) => new Map([...prev, ...moved]));
      }}
      isValidConnection={(c) => canRoute(stages, c.source, c.target)}
      onConnectStart={() => warn("")}
      onConnect={connect}
      connectionRadius={28}
      onNodeClick={(_, node) => {
        if (node.id === selected) onSelect(node.id);
      }}
    >
      <Background gap={18} size={1.05} color="#d3cfdf" />
      {warning && (
        <Panel position="top-center" className="ff-path-warning">
          <span role="alert">{warning}</span>
          <button
            type="button"
            className="icon-btn"
            aria-label="Dismiss path warning"
            onClick={() => warn("")}
          >
            <X size={16} />
          </button>
        </Panel>
      )}
      <ZoomTools
        size={size}
        reset={() => {
          setPositions(arranged);
          setReset((x) => x + 1);
        }}
      />
    </ReactFlow>
  );
}
