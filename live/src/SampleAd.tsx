import { placements, type Banner } from "../shared/banner.ts";
import "./sample-ad.css";

export function SampleAd({
  brand,
  placement,
}: {
  brand: string;
  placement: Banner["placement"];
}) {
  const { x, y, width, height, label } = placements[placement];
  const compact = placement === "corner" || placement === "full";
  return (
    <div
      className="fwc-break"
      data-placement={placement}
      style={{
        left: `${x}%`,
        top: `${y}%`,
        width: `${width}%`,
        height: `${height}%`,
      }}
    >
      <svg
        viewBox={compact ? "0 0 420 210" : "0 0 840 135"}
        role="img"
        aria-label={`${brand} sample banner, ${label}`}
      >
        <g transform={compact ? "translate(350 30)" : "translate(703 69)"}>
          <circle r="167" fill="#231638" />
          <g stroke="#af98fa" fill="none" strokeWidth="3">
            {[67, 78, 89, 100, 111, 122, 133, 144, 155].map((r) => (
              <circle key={r} r={r} />
            ))}
          </g>
          <circle r="54" fill="#ffaede" />
          <path d="M-34 0a34 34 0 0 1 68 0Z" fill="#271740" />
          <path d="M-34 0a34 34 0 0 0 68 0Z" fill="#dcfa65" />
          <circle r="9" fill="#faf6ff" />
        </g>
        <g fill="#231638">
          <path d="M22 37 36 16h12L34 37Zm17 0 14-21h12L51 37Zm17 0 14-21h12L68 37Z" />
          {!compact && (
            <text
              x="96"
              y="35"
              fontSize="22"
              fontWeight="750"
              letterSpacing="3"
            >
              DUST KIT
            </text>
          )}
          {compact && <rect y="112" width="420" height="98" fill="#dcfa65" />}
          <text
            x="20"
            y={compact ? 181 : 111}
            fontSize={compact ? 60 : 77}
            fontWeight="875"
            letterSpacing="-2.5"
            textLength={Math.min(
              compact ? 380 : 485,
              brand.length * (compact ? 36 : 45),
            )}
            lengthAdjust="spacingAndGlyphs"
          >
            {brand}
          </text>
        </g>
      </svg>
    </div>
  );
}
