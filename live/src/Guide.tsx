import { MusicMark, MaskMark } from "./ShowMarks";
import {
  ArrowUpRight,
  ChevronDown,
  Film,
  Layers,
  MonitorPlay,
  Route,
  Workflow,
  ReceiptText,
} from "lucide-react";
import "./guide.css";

type GuideProps = {
  handle?: string;
  open: (target: "library" | "test" | "launch" | "history") => void;
};

export function Guide({ open, handle }: GuideProps) {
  const overlay = new URL(
    handle ? "#overlay/" + handle : "#overlay",
    window.location.href,
  ).href;
  return (
    <div className="ff-guide">
      <h3>Try Summit rush on your own</h3>
      <ol>
        <li>
          <button type="button" onClick={() => open("library")}>
            Choose a scenario <ArrowUpRight />
          </button>
          <p>
            Open Summit rush and press Test run in Studio. You can play every
            role without going live or spending test CKB.
          </p>
        </li>
        <li>
          <button type="button" onClick={() => open("test")}>
            Test both endings <ArrowUpRight />
          </button>
          <p>
            Choose +3 beside Backflip, then Add 12 taps. Pick Clean landing.
            Select “Did they land it?” in the path to try Wipeout.
          </p>
        </li>
        <li>
          <button type="button" onClick={() => open("launch")}>
            Set up a round <ArrowUpRight />
          </button>
          <p>
            Choose a free round. In <a href="#host">Host</a>, press Start show.{" "}
            {handle
              ? "Share the Audience link for votes and taps, then call the landing. Use Test run to rehearse alone."
              : "Vote three times, tap twelve times and call the landing."}
          </p>
        </li>
      </ol>
      <details name="ff-guide-topic">
        <summary>
          <Route />
          Build a new path
          <ChevronDown />
        </summary>
        <p>
          Use + on a line to insert a block. In Logic, choose where each answer
          leads and what happens when time runs out. In Layers, add text such as{" "}
          <code>{"{score}"}</code> to show the current score.
        </p>
        <p>
          Keep every block reachable and include a success ending. Paths can
          merge but cannot loop. Try Spin cycle for a wheel challenge. Paid
          draws need 75% of each spin visible, plus the ending.
        </p>
        <p>
          Try Moonbrew to see a choice change a variable. In Code, select
          artwork to find its JSON. Use Apply to flow to keep your changes.
        </p>
      </details>
      <details name="ff-guide-topic">
        <summary>
          <Film />
          Play a YouTube clip
          <ChevronDown />
        </summary>
        <p>
          Choose a scene in Design and open Media. Paste a YouTube link or ID,
          set Start and End, then choose Add clip and Play clip. Match the stage
          length for a 2–180 second excerpt. Use clips you can show on stream.
        </p>
        <p>
          For free playback, open{" "}
          <a href="#screen" target="_blank" rel="noopener">
            Video screen
          </a>
          , click Enable YouTube and capture that window in OBS. Keep it
          visible. If autoplay is blocked, click Play in the player. Some videos
          cannot be embedded. A scene change stops playback. Viewers can attach
          a video request to a tip. In Host, choose Play requested clip on Video
          screen before you start. Leave it off to show the donation alert
          alone. The tip depends on the alert appearing.
        </p>
      </details>
      <details name="ff-guide-topic">
        <summary>
          <MusicMark />
          Take a song request
          <ChevronDown />
        </summary>
        <p>
          Open Needle drop and select Now playing in Design. Under Media, choose
          Add track. Paste a direct HTTPS audio link you have permission to
          broadcast. Everyone in the round can see it. Music service pages and
          playlists won’t work.
        </p>
        <p>
          Offer 2–8 tracks on one winning scene. In Set up round, choose Viewer
          or Sponsor to let one backer pick before pledging. Free rounds use the
          first track.
        </p>
        <p>
          Review the request in Host and allow the external source if needed.
          Keep the starting tab visible and playing. A funded music finale needs
          both graphics and audio for at least 75% of the scene. Capture host
          audio separately in OBS.
        </p>
      </details>
      <details name="ff-guide-topic">
        <summary>
          <MaskMark />
          Make a face mask
          <ChevronDown />
        </summary>
        <p>
          In Design, open Face masks. Pick a preset or start blank. Drag parts
          on the sample portrait. Under Show, choose Blink or Mouth opens for a
          reaction. Apply to one scene or all of them.
        </p>
        <p>
          Open{" "}
          <a href="#camera" target="_blank" rel="noopener">
            Mask camera
          </a>{" "}
          and click Start camera. Capture its window in OBS. Tracking runs in
          this browser without a microphone. The camera stays live between
          scenes. Press Esc in that window to stop.
        </p>
      </details>
      <details name="ff-guide-topic">
        <summary>
          <ReceiptText />
          Fund a show and check the receipt
          <ChevronDown />
        </summary>
        <p>
          Set up a sponsored or crowd round. Open <a href="#sponsor">Sponsor</a>{" "}
          for one backer or <a href="#view">Audience</a> for viewer pledges.
          Confirm each hold, then start the show in <a href="#host">Host</a>.
        </p>
        <p>
          Keep the host player or browser source visible until the winning scene
          ends. Payment requires playback for at least 75% of that scene.
          Stopping early, losing or missing the playback target releases the
          holds.
        </p>
        <button type="button" onClick={() => open("history")}>
          Review round history <ArrowUpRight />
        </button>
      </details>
      <details name="ff-guide-topic">
        <summary>
          <MonitorPlay />
          Add the overlay to OBS
          <ChevronDown />
        </summary>
        <p>
          Add a Browser source at 1920 × 1080 on this computer. Paste this URL
          and start a round to see the artwork.
        </p>
        <input
          aria-label="OBS browser source URL"
          readOnly
          value={overlay}
          onFocus={(e) => e.currentTarget.select()}
        />
        <p>
          If a sponsor requires the OBS live signal, the source must report
          active streaming for at least 75% of the final scene. The host preview
          alone won’t qualify. The signal cannot confirm what viewers saw.
        </p>
      </details>
      <details name="ff-guide-topic">
        <summary>
          <Layers />
          Use or share a component
          <ChevronDown />
        </summary>
        <p>
          Select a scene, then open the <a href="#catalog">catalog</a>. Add a
          component to your layers or replace them. Free CC0 components include
          downloadable source. Paid components unlock for one studio.
        </p>
        <p>Use Publish to share your own layers in the local catalog.</p>
      </details>
      <details name="ff-guide-topic">
        <summary>
          <Workflow />
          Use an assistant with Fanfold
          <ChevronDown />
        </summary>
        <p>
          <a href="#docs/mcp/connect-a-client">Connect your assistant</a>, then
          try “Make Summit rush a five-vote challenge, test both endings and
          save a private draft for my channel.”
        </p>
        <p>
          You can also ask to set up OBS audio, review a donation or start a
          show. Open the review link yourself. Check the channel, action and any
          test CKB amount before you confirm.{" "}
          <a href="#docs/mcp/example-request-to-an-assistant">
            See examples by role
          </a>
        </p>
      </details>
      <footer>
        This installation uses a shared Fiber test payer. External playback
        connects your browser to the media provider.
      </footer>
    </div>
  );
}
