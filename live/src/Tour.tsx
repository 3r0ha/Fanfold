import { MaskMark, SponsorMark, MessageMark, VideoMark } from "./ShowMarks";
import { useEffect, useEffectEvent, useState, useRef } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  ArrowLeft,
  Check,
  Copy,
  Play,
  Plus,
  Clock3,
  Layers2,
  GitFork,
  MonitorPlay,
  CodeXml,
  Boxes,
  SlidersHorizontal,
} from "lucide-react";
import { examples } from "../shared/examples.ts";
import type { Scenario } from "../shared/scenario.ts";
import { ShowCover } from "./ShowCover";
import "./tour.css";

export type OpenShow = (
  show: Scenario,
  view: "flow" | "design" | "code",
  stageId?: string,
) => void;
type ShowActions = { open: OpenShow; rehearse: (show: Scenario) => void };
const shows = [
  "Summit rush",
  "Needle drop",
  "Spin cycle",
  "Moonbrew",
  "Boss relay",
  "Sketch sprint",
  "Last life",
  "Heart relay",
  "Night roast",
  "Hot seat",
]
  .map((title) => examples.find((s) => s.name === title)!)
  .filter(Boolean);
const mechanics = [
  "Live vote",
  "Song request",
  "Wheel",
  "Recipe",
  "Rhythm",
  "Drawing",
  "Adventure",
  "Fundraiser",
  "Sponsor break",
  "Interview",
];
const paths = [
  [
    "Host a live vote",
    "Let chat pick the trick and cheer the skier on. You decide if they land it. Try both endings in rehearsal.",
  ],
  [
    "Take a song request",
    "A listener picks the track. Approve it before playback. The final overlay and the music each have their own clock.",
  ],
  [
    "Run a wheel challenge",
    "Set the slices, colors and number of turns. Each spin opens a timed challenge. Set a tip for completing it or let chat play for free.",
  ],
  [
    "Branch on a recipe",
    "Give choices lasting effects. Keep a running total, check a condition and reveal a different ending for each mix.",
  ],
];
function Gallery({ open, rehearse }: ShowActions) {
  const [index, show] = useState(0);
  const [overlays, setOverlays] = useState(false);
  const gallery = useRef<HTMLDivElement>(null);
  const current = shows[index];
  // Keep the selected show on screen across a rotation or window resize.
  // Only scroll the reel. The gallery may be well below the fold.
  const revealSelection = useEffectEvent(() => {
    const reel = gallery.current;
    const card = reel?.children[index];
    if (!reel || !card) return;
    const frame = reel.getBoundingClientRect();
    const box = card.getBoundingClientRect();
    if (box.left < frame.left || box.right > frame.right) {
      reel.scrollLeft +=
        box.left - frame.left - parseFloat(getComputedStyle(reel).paddingLeft);
    }
  });
  useEffect(() => {
    if (!gallery.current) return;
    const observer = new ResizeObserver(() => revealSelection());
    observer.observe(gallery.current);
    return () => observer.disconnect();
  }, []);
  // Swiping the reel should select the show under the user's finger.
  // Keep the explicit selection when several whole cards fit on screen.
  function followSwipe() {
    const el = gallery.current;
    if (!el) return;
    const bounds = el.getBoundingClientRect();
    const visible = Array.from(el.children, (node) => {
      const box = node.getBoundingClientRect();
      return (
        Math.min(box.right, bounds.right) - Math.max(box.left, bounds.left)
      );
    });
    const best = Math.max(...visible);
    if (visible[index] < best - 1) show(visible.indexOf(best));
  }
  function move(i: number) {
    const next = (i + shows.length) % shows.length;
    show(next);
    gallery.current?.children[next]?.scrollIntoView({
      block: "nearest",
      inline: "nearest",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  }
  return (
    <section className="ft-gallery" id="shows" aria-label="Show templates">
      <div className="ft-shelf">
        <h2>Pick a show</h2>
        <label className="ft-overlays">
          <input
            type="checkbox"
            checked={overlays}
            onChange={(e) => setOverlays(e.target.checked)}
          />
          Show overlays
        </label>
        <div className="ft-step">
          <span>
            {String(index + 1).padStart(2, "0")} / {shows.length}
          </span>
          <button
            type="button"
            aria-label="Previous show"
            onClick={() => move(index - 1)}
          >
            <ArrowLeft />
          </button>
          <button
            type="button"
            aria-label="Next show"
            onClick={() => move(index + 1)}
          >
            <ArrowRight />
          </button>
        </div>
      </div>
      <div className="ft-reel" ref={gallery} onScrollEnd={followSwipe}>
        {shows.map((s, i) => (
          <button
            type="button"
            key={s.name}
            aria-pressed={i === index}
            onClick={() => move(i)}
          >
            <ShowCover scenario={s} overlay={overlays} />
            <span>
              {s.name} <small>{mechanics[i]}</small>
            </span>
          </button>
        ))}
      </div>
      <div className="ft-meta" aria-live="polite">
        <div>
          <h3>{paths[index]?.[0] ?? current.name}</h3>
          <p>{paths[index]?.[1] ?? current.description}</p>
        </div>
        <div className="ft-open">
          <span>
            <GitFork size={15} />
            {current.stages.length} scenes
          </span>
          <button type="button" onClick={() => rehearse(current)}>
            <Play size={16} fill="currentColor" /> Test run
          </button>
          <button
            type="button"
            className="ft-edit"
            onClick={() => open(current, "flow")}
          >
            Edit in Studio <ArrowUpRight size={17} />
          </button>
        </div>
      </div>
    </section>
  );
}

const tasks = [
  {
    label: "A challenge wheel",
    prompt:
      "Start from Spin cycle. Give each challenge 45 seconds. Trigger the Pit lane face mask during every challenge. Keep the pass path, validate the show and send me a draft.",
    stages: ["Spin", "45s challenge", "Host decides"],
    actions: ["get_template", "patch_scenario", "dry_run", "submit_draft"],
  },
  {
    label: "A donation page",
    prompt:
      "Design a late-night radio page in the Broadcast theme. Put song requests first, set a minimum of 3 test CKB, and turn challenges off. Preview one song request and save a page draft.",
    stages: ["Broadcast", "Music first", "3 test CKB"],
    actions: [
      "compose_page",
      "preview_request",
      "validate_page",
      "submit_page_draft",
    ],
  },
  {
    label: "A new overlay",
    prompt:
      "Create an editable lower third for the winning scene of Needle drop. Include the track title and a spinning record. Check the layout, apply the layers, and save a copy for review.",
    stages: ["Record", "Track title", "Animation"],
    actions: [
      "get_spec",
      "validate_component",
      "apply_component",
      "submit_draft",
    ],
  },
];
function Briefs() {
  const [choice, choose] = useState(0);
  const [copied, result] = useState("");
  const task = tasks[choice];
  async function copy() {
    try {
      await navigator.clipboard.writeText(task.prompt);
      result(task.prompt);
    } catch {
      result("manual");
    }
  }
  return (
    <section className="ft-brief" id="ai">
      <div className="ft-editorial">
        <h2>
          Bring your own
          <br />
          <em>AI assistant.</em>
        </h2>
        <p>
          Connect an MCP client to Fanfold. Describe the scene, ask it to test
          the branches and open the result in Studio. Every layer stays
          editable.
        </p>
        <p>
          Publishing a page, approving a request and going live stay in your
          hands.
        </p>
        <a href="#docs/mcp">
          Connect via MCP <ArrowRight size={18} />
        </a>
      </div>
      <div className="ft-paper">
        <fieldset className="ft-labels" aria-label="Example prompts">
          {tasks.map((v, i) => (
            <button
              key={v.label}
              type="button"
              aria-pressed={i === choice}
              onClick={() => {
                choose(i);
                result("");
              }}
            >
              {v.label}
            </button>
          ))}
        </fieldset>
        <blockquote>{task.prompt}</blockquote>
        <div className="ft-copy">
          <small>
            {copied === "manual"
              ? "Select the text above to copy."
              : "Paste into your connected assistant."}
          </small>
          <button type="button" className="btn" onClick={copy}>
            {copied === task.prompt ? <Check size={16} /> : <Copy size={16} />}
            {copied === task.prompt ? "Copied" : "Copy prompt"}
          </button>
        </div>
        <fieldset className="ft-steps" aria-label="Example draft structure">
          {task.stages.map((t) => (
            <b key={t}>{t}</b>
          ))}
        </fieldset>
        <details>
          <summary>Tools the assistant can use</summary>
          {task.actions.map((t) => (
            <code key={t}>{t}</code>
          ))}
        </details>
      </div>
    </section>
  );
}

function Settlement() {
  const [time, seconds] = useState(12);
  const [music, setMusic] = useState(13);
  const ok = time >= 10.5 && music >= 10.5;
  return (
    <section className="ft-money" id="payments">
      <div className="ft-demo">
        <div className="ft-demo-title">
          <span>
            <Clock3 size={18} />
            14-second song
          </span>
          <b>Playback example</b>
        </div>
        {(
          [
            ["Overlay visible", time, seconds],
            ["Music playing", music, setMusic],
          ] as const
        ).map(([label, t, change]) => (
          <label key={label}>
            <span>
              {label}
              <b>{t.toFixed(1)} s</b>
            </span>
            <input
              type="range"
              min="0"
              max="14"
              step=".1"
              value={t}
              aria-label={label}
              onChange={(e) => change(Number(e.target.value))}
            />
          </label>
        ))}
        <div className="ft-bill" aria-live="polite">
          <strong>{ok ? "Settle the hold" : "Release the hold"}</strong>
          <b>{ok ? "1" : "0"} test CKB</b>
        </div>
      </div>
      <div className="ft-editorial">
        <h2>
          What happens
          <br />
          to the tip?
        </h2>
        <p>
          After approval, the viewer confirms a hold on Fiber. For this song,
          each clock needs to reach 10.5 seconds. Drag either one below the mark
          to see how settlement changes.
        </p>
        <p>
          A browser can report playback. It can’t prove how many people watched.
        </p>
        <a href="#docs/payments">
          How test payments work <ArrowRight size={18} />
        </a>
      </div>
    </section>
  );
}
const topics = [
  [
    SlidersHorizontal,
    "Your own donation page",
    "Change the copy, type, colors, layout, cover and avatar. Set prices, reorder requests and add custom masks. Open the viewer preview and send a free test through your own inbox.",
    "Set up a page",
    "#account",
  ],
  [
    SponsorMark,
    "Sponsor banners",
    "Try your banner over a sample stream or a still from the show. Pick an approved position and review the price. You can require an OBS live signal for payment. Download the report after the show.",
    "Try a placement",
    "#p/demo/sponsor",
  ],
  [
    MessageMark,
    "Viewer requests & moderation",
    "Messages, songs, YouTube clips, face masks, challenges and sponsor spots go into one inbox. Preview a submission, pause requests, limit repeats or block a word, video or audio domain before it reaches the show.",
    "Read the host guide",
    "#docs/start",
  ],
  [
    GitFork,
    "Visual scenarios",
    "Connect votes, timers, score gates, crowd goals and host decisions. Set variables, test an ending, rewind and compare another path. Attach a show to your request page. Viewers can enter a vote from their receipt.",
    "Open the flow editor",
    "#flow",
  ],
  [
    Layers2,
    "Motion & layout",
    "Drag text, images and shapes across the stage. Snap to center, trim layers on the timeline and replace a color across the project. Bind live scores, timers and track titles.",
    "Design an overlay",
    "#studio",
  ],
  [
    MaskMark,
    "Face tracking",
    "Build a mask from stickers and shapes. Make it react to a blink or an open mouth. A paid mask needs a face in frame. Tracking stays in your browser.",
    "Explore masks",
    "#masks",
  ],
  [
    VideoMark,
    "Music & YouTube",
    "Take song requests or let viewers attach a YouTube link to a tip. Check the timestamp, show the alert on its own or include the clip. Stop playback on every screen with one click.",
    "Open the media editor",
    "#media",
  ],
  [
    MonitorPlay,
    "OBS & live control",
    "Use the transparent overlay as a browser source. Capture the video screen or mask camera separately. The host can stop the show and release active pledges.",
    "Set up your broadcast",
    "#docs/start",
  ],
  [
    Boxes,
    "Component catalog",
    "Use an open layer pack or unlock a paid one with test CKB. Sell your own text and vector designs, share a direct link and track test sales. Payments stay on the local devnet.",
    "Browse components",
    "#catalog",
  ],
  [
    CodeXml,
    "Code, SDK & integrations",
    "Edit scenario JSON with validation in Studio, build a generator with the TypeScript SDK or connect your tools through the HTTP API and MCP.",
    "Read the SDK guide",
    "#docs/sdk",
  ],
] as const;
export function Tour({
  open,
  rehearse,
  member,
}: ShowActions & { member: boolean }) {
  return (
    <>
      <Gallery open={open} rehearse={rehearse} />
      <Briefs />
      <Settlement />
      <section className="ft-directory">
        <h2>Inside Fanfold</h2>
        <div>
          {topics.map(([Icon, name, description, label, url]) => (
            <details key={name}>
              <summary>
                <Icon size={20} />
                {name}
                <Plus size={19} />
              </summary>
              <p>{description}</p>
              <a href={url === "#account" && member ? "#channel" : url}>
                {label}
                <ArrowUpRight size={16} />
              </a>
            </details>
          ))}
        </div>
      </section>
    </>
  );
}
