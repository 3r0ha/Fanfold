import { useId } from "react";
import type { Layer } from "../shared/scenario.ts";
import { platePath } from "../shared/alertDesign.ts";

// Work in the same 100-unit box as a Studio symbol. The emblem stays sharp
// on a 4K OBS source and the creator can still replace it with a PNG.
export function AlertIllustration({ layer }: { layer: Layer }) {
  const uid = useId();
  if (layer.kind === "star")
    return (
      <g transform="rotate(-7)">
        <path
          d="M-9-42H9V-31H18V-14H42V4H32V14H21V25H26V43H10V35H-10V43H-26V25H-21V14H-32V4H-42V-14H-18V-31H-9Z"
          fill="#28134E"
          transform="translate(0 5)"
        />
        <path d="M-9-42H9V-31H18V-14H42V4H32V14H21V25H26V40H10V32H-10V40H-26V25H-21V14H-32V4H-42V-14H-18V-31H-9Z" />
        <path
          d="M-10-28H2V-12H-10ZM-35-9H-17V-3H-35Z"
          fill="white"
          opacity=".58"
        />
        <path d="M-12-5H-5V10H-12ZM5-5H12V10H5Z" fill="#fffae7" />
        <path d="M-7 14H7V19H-7Z" fill="#FFABC5" />
        <path
          d="M31-42V-22M21-32H41M-39 21V35M-46 28H-32"
          stroke="currentColor"
          strokeWidth="5"
        />
      </g>
    );
  if (layer.kind === "diamond")
    return (
      <g stroke="currentColor" fill="none" strokeLinejoin="round">
        <path d="M0-43 33 0 0 43-33 0Z" strokeWidth="2.4" />
        <path
          d="M0-32C2-12 8-5 25 0 8 4 3 12 0 32-2 12-9 4-25 0-8-4-3-12 0-32"
          fill="currentColor"
        />
        <path
          d="M-24-25C-7-13 9 13 24 25M-24 25C-7 13 9-13 24-25"
          strokeWidth="1.5"
        />
        <circle r="4.3" cx="-42" />
        <circle r="4.3" cx="42" />
      </g>
    );
  const face = "M0-17-12-31-29-30-43-15-40 3-6 39 1 43 40 4 43-12 31-30 14-32Z";
  return (
    <g transform="rotate(-10)" className="ff-folded-heart">
      <defs>
        <linearGradient id={uid + "heart"} x1="0" x2=".95" y1="0" y2="1">
          <stop stopColor="#FFF5D6" />
          <stop offset=".28" stopColor={layer.color} />
          <stop offset=".73" stopColor={layer.color} />
          <stop offset="1" stopColor="#7950ff" />
        </linearGradient>
        <linearGradient id={uid + "edge"} x1="0" x2="0.5" y1="0" y2="1">
          <stop stopColor="#FAFAFF" />
          <stop offset=".54" stopColor="#ffdcfd" stopOpacity=".4" />
          <stop offset="1" stopColor="#c285ff" />
        </linearGradient>
      </defs>
      <path d={face} fill="#09011b" transform="translate(1 5)" opacity=".55" />
      <path d={face} fill={`url(#${uid}heart)`} />
      <path d="M-43-15-29-30-12-31-21-19Z" fill="#FFF6F6" opacity=".78" />
      <path d="M-43-15-21-19-40 3Z" fill="#fff" opacity=".3" />
      <path d="M-40 3-21-19-12 4 1 43Z" fill="#B63CB4" opacity=".57" />
      <path d="M-21-19 0-17-12 4Z" fill="#fff" opacity=".32" />
      <path d="M0-17-12 4 1 43 22-4Z" fill="#FF549E" opacity=".68" />
      <path d="M0-17 14-32 31-30 22-4Z" fill="#FFFFFF" opacity=".42" />
      <path d="M22-4 31-30 43-12Z" fill="#F9D0FF" opacity=".8" />
      <path d="M1 43 22-4 40 4Z" fill="#A140D1" opacity=".64" />
      <path d="M22-4 43-12 40 4Z" fill="#ED43C1" opacity=".42" />
      <path d="M-40 3-6 39 1 43-12 4-34-4Z" fill="#9E3CCC" opacity=".33" />
      <path
        d="M-21-19-12 4 1 43M-21-19 0-17 22-4 1 43M22-4 43-12"
        fill="none"
        stroke="white"
        strokeWidth=".8"
        opacity=".46"
      />
      <path
        d={face}
        stroke={`url(#${uid}edge)`}
        fill="none"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path
        d="M-33-16-26-23-18-24"
        stroke="white"
        fill="none"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <path
        fill="#fff7d9"
        d="M29-46Q30-33 41-32 30-31 29-19 28-31 17-32 28-33 29-46M-37 14Q-36 24-28 25-36 26-37 36-38 26-46 25-38 24-37 14"
      />
    </g>
  );
}

export function AlertPlate({
  width,
  layer,
}: {
  width: number;
  layer: Layer & { plate: NonNullable<Layer["plate"]> };
}) {
  const id = useId();
  const d = platePath(width, layer.plate);
  const tint = layer.plate.tint;
  const pixel = layer.finish === "pixel";
  const velvet = layer.finish === "velvet";
  const scale = width / 400;
  return (
    <g
      className="ff-alert-plate"
      transform={`scale(1 ${layer.plate.stretch ?? 1})`}
    >
      <defs>
        <linearGradient id={id + "tint"} x1="0" y1=".1" x2=".89" y2=".6">
          <stop stopColor={tint} stopOpacity={pixel ? ".15" : ".32"} />
          <stop offset=".45" stopColor={tint} stopOpacity=".018" />
          <stop offset="1" stopColor={tint} stopOpacity=".06" />
        </linearGradient>
        <linearGradient id={id + "shine"} x1="0" y1="0" x2=".75" y2=".43">
          <stop stopColor="#fff" stopOpacity=".62" />
          <stop offset=".45" stopColor="#fff" stopOpacity=".14" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <clipPath id={id + "clip"}>
          <path d={d} />
        </clipPath>
      </defs>
      <path d={d} stroke={layer.outline} strokeWidth={layer.stroke ?? 0} />
      <g clipPath={`url(#${id}clip)`}>
        <path d={d} fill={`url(#${id}tint)`} />
        <g transform={`scale(${scale})`} fill={tint}>
          {pixel ? (
            <path
              d="M-120-50V50"
              stroke={tint}
              fill="none"
              strokeWidth="1.35"
              strokeDasharray="4.5 4"
              opacity=".47"
            />
          ) : velvet ? (
            <g fill="none" stroke={tint} strokeWidth=".7" opacity=".58">
              <rect
                x="-195"
                y="-45"
                width="390"
                height="90"
                rx={Math.max(0, layer.plate.radius - 4)}
              />
            </g>
          ) : (
            <>
              <path d="M-217-57H-168L-209 23Z" opacity=".19" />
              <path d="M-214 48-157 11-128-40-183 53Z" opacity=".105" />
              <path d="M-188 55-129 25-115 0-148 55Z" opacity=".16" />
              <path d="M192 50 208 6V50Z" opacity=".18" />
            </>
          )}
        </g>
      </g>
      <path
        d={d}
        fill="none"
        stroke={`url(#${id}shine)`}
        strokeWidth={1.3 * scale}
      />
    </g>
  );
}
