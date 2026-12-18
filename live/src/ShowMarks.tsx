import type { Kind } from "../shared/channel.ts";
import type { ReactNode } from "react";

// Cutting the counters out of the ink keeps the marks crisp on custom paper,
// including buttons where the selected and unselected colours are reversed.
type MarkProps = { size?: number };
function Mark({ size = 26, children }: MarkProps & { children: ReactNode }) {
  return (
    <svg
      className="ff-mark"
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="currentColor"
      fillRule="evenodd"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

export function MessageMark(props: MarkProps) {
  return (
    <Mark {...props}>
      <path d="M8 3h16q6 0 6 6v10q0 6-6 6h-9l-8 5v-5q-5 0-5-6V9q0-6 6-6Zm8 17.4L9.6 14c-3.7-4.1 2.1-9 6.4-4.4 4.3-4.6 10.1.3 6.4 4.4Z" />
    </Mark>
  );
}
export function MusicMark(props: MarkProps) {
  return (
    <Mark {...props}>
      <path
        d="M24 2v3L12 8v16c0 3.5-3 6-6.5 6S.2 27.1 1 24c.9-3.6 5-5.3 8-4.9V6ZM27 1l2-.5V20c0 3.4-3 6-6.5 6s-5.4-2.9-4.5-6c.9-3.6 5-5.3 8-4.9V1.25Z"
        transform="translate(1 1)"
      />
      <path d="m10 7 19-5v7l-19 5z" />
    </Mark>
  );
}
export function VideoMark(props: MarkProps) {
  return (
    <Mark {...props}>
      <path d="M6 4h20q5 0 5 5v14q0 5-5 5H6q-5 0-5-5V9q0-5 5-5Zm6 5v14l11-7z" />
    </Mark>
  );
}
export function MaskMark(props: MarkProps) {
  return (
    <Mark {...props}>
      <path d="M1 8c5 0 9 2 15 2s10-2 15-2c-.2 10.3-1.6 16-8.8 16-3.9 0-4.4-4-6.2-4s-2.4 4-6.2 4C2.6 24 1.2 18.3 1 8Zm5 5q0 6 7 5 0-5-7-5Zm20 0q0 6-7 5 0-5 7-5Z" />
      <path d="m6 3 10 2 10-2v2.6l-10 2-10-2z" opacity=".6" />
    </Mark>
  );
}
export function ChallengeMark(props: MarkProps) {
  return (
    <Mark {...props}>
      <path d="M7 3h18v3h6c0 8-2.4 11-9.3 11.6q-1.5 2-4 2.6V25H23l2 4H7l2-4h5.3v-4.8q-2.5-.6-4-2.6C3.4 17 1 14 1 6h6Zm0 6H4.4q.2 4.3 4.1 5.3Zm18 0h2.6q-.2 4.3-4.1 5.3ZM16 6l-1.6 3.3-3.5.4 2.6 2.4-.7 3.6 3.2-1.8 3.2 1.8-.7-3.6 2.6-2.4-3.5-.4Z" />
    </Mark>
  );
}
export function SponsorMark(props: MarkProps) {
  return (
    <Mark {...props}>
      <path d="M2 12q0-2 2-2h6v11H4q-2 0-2-2ZM12 10l13-7v25l-13-7zM5 23h6l2 6H8z" />
      <path d="M27.5 11q6 4.5 0 9Z" />
    </Mark>
  );
}
export function WheelMark(props: MarkProps) {
  return (
    <Mark {...props}>
      <path d="M10 1h12l-6 10zM9 5l1.5 2.5A11 11 0 1 0 21.5 7.5L23 5A13.9 13.9 0 1 1 9 5Z" />
      <path d="M16 17 9 11.5a9 9 0 0 1 3.3-2.6Zm0 0 4-8a9 9 0 0 1 4.4 5Zm0 0 9 1a9 9 0 0 1-3.4 6Zm0 0 1.5 9A9 9 0 0 1 10 24Zm0 0-8.4 3a9 9 0 0 1-.2-5.5Z" />
      <circle cx="16" cy="17" r="2.4" />
    </Mark>
  );
}
export const showMarks = {
  message: MessageMark,
  video: VideoMark,
  music: MusicMark,
  mask: MaskMark,
  challenge: ChallengeMark,
  sponsor: SponsorMark,
} satisfies Record<Kind, typeof MessageMark>;
