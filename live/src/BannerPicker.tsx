import { ImagePlus, Replace, Trash2, Upload } from "lucide-react";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { type Banner, placements } from "../shared/banner.ts";
import { LayerImage } from "./LayerImage";
import { bannerFit, slotSize } from "./bannerFit.ts";
import "./banner-picker.css";

type Props = {
  allowed?: Banner["placement"][];
  value?: Banner;
  onChange: (value: Banner | undefined) => void;
  disabled?: boolean;
  onBusyChange?: (busy: boolean) => void;
};

const choices: Record<Banner["placement"], string> = {
  lower: "Lower",
  upper: "Upper",
  corner: "Corner",
  full: "Full",
};

type Artwork = { asset: string; width: number; height: number };

function measured(value: number) {
  return value < 1 ? "<1" : String(Math.round(value));
}

function FitGuide({
  slots,
  banner,
  source,
}: {
  slots: Banner["placement"][];
  banner?: Banner;
  source?: Artwork;
}) {
  const fit = banner && source && bannerFit(banner.placement, source);
  return (
    <div className="bp-guide">
      {fit && source && (
        <div aria-live="polite">
          <strong>
            {measured(fit.fill * 100)}% of slot · {measured(fit.width)} ×{" "}
            {measured(fit.height)} px at 1080p
          </strong>
          <small>
            In a 360 px player your banner measures {measured(fit.phone.width)}{" "}
            × {measured(fit.phone.height)} px. Check the smallest text.
            {fit.scale > 1.01 && (
              <>
                {" "}
                Enlarging this {source.width} × {source.height} px image may
                blur fine details.
              </>
            )}
          </small>
        </div>
      )}
      <details>
        <summary>
          {banner
            ? `Size guide for ${placements[banner.placement].label.toLowerCase()} (${slotSize(banner.placement).ratio})`
            : "Banner size guide"}
        </summary>
        <dl>
          {(banner ? [banner.placement] : slots).map((id) => {
            const slot = slotSize(id);
            return (
              <div key={id}>
                <dt>
                  {placements[id].label} · {slot.ratio}
                </dt>
                <dd>
                  Export at {slot.suggested.width} × {slot.suggested.height} px
                </dd>
                <dd>
                  Slot at 1080p · {slot.width} × {slot.height} px
                </dd>
              </div>
            );
          })}
        </dl>
        <small>
          The whole image fits inside the slot, including transparent edges.
          Trim extra padding and match the ratio to fill the slot.
        </small>
      </details>
    </div>
  );
}

export function BannerPicker({
  allowed,
  value,
  onChange,
  disabled,
  onBusyChange,
}: Props) {
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState<string>();
  const [image, setImage] = useState<Artwork>();
  const changeButton = useRef<HTMLButtonElement>(null);
  const group = useId();
  const notify = useEffectEvent((busy: boolean) => onBusyChange?.(busy));
  useEffect(() => {
    if (!open) return;
    notify(true);
    return () => notify(false);
  }, [open]);

  function close() {
    setOpen(false);
    // The trigger switches between Add and Replace when the dialog commits.
    requestAnimationFrame(() =>
      changeButton.current?.focus({ preventScroll: true }),
    );
  }
  const slots = (Object.keys(choices) as Banner["placement"][]).filter(
    (id) => !allowed || allowed.includes(id),
  );
  const position = value && placements[value.placement];
  const source =
    image && image.asset === value?.asset && image.asset !== failed
      ? image
      : undefined;
  if (!slots.length && !value)
    return <p className="dn-rules">This channel takes text ads only.</p>;
  return (
    <div className="bp-picker">
      {value && position ? (
        <>
          <div className="bp-summary">
            <div className="bp-thumb">
              {failed === value.asset ? (
                <ImagePlus size={18} />
              ) : (
                <img
                  key={value.asset}
                  src={`/api/media/${value.asset}`}
                  alt="Selected sponsor banner"
                  onLoad={({ currentTarget: target }) =>
                    setImage({
                      asset: value.asset,
                      width: target.naturalWidth,
                      height: target.naturalHeight,
                    })
                  }
                  onError={() => setFailed(value.asset)}
                />
              )}
            </div>
            <strong>Banner</strong>
            <button
              type="button"
              className="bp-change"
              ref={changeButton}
              aria-label="Replace banner"
              disabled={disabled || slots.length === 0}
              onClick={() => setOpen(true)}
            >
              <Replace size={15} /> Replace
            </button>
            <button
              type="button"
              className="bp-remove"
              aria-label="Remove banner"
              title="Remove banner"
              disabled={disabled}
              onClick={() => {
                onChange(undefined);
                close();
              }}
            >
              <Trash2 size={16} />
            </button>
          </div>
          {failed === value.asset && (
            <small role="alert">
              Image unavailable. Replace it or remove the banner.
            </small>
          )}
          <fieldset className="bp-positions" disabled={disabled}>
            <legend>Banner position</legend>
            <div className="bp-options" data-count={slots.length}>
              {slots.map((id) => {
                const { label, x, y, width, height } = placements[id];
                const fit = source && bannerFit(id, source);
                return (
                  <label key={id} title={label}>
                    <input
                      type="radio"
                      name={group}
                      aria-label={label}
                      value={id}
                      checked={id === value.placement}
                      onChange={() => onChange({ ...value, placement: id })}
                    />
                    <span>
                      <svg
                        aria-hidden
                        viewBox="0 0 100 100"
                        preserveAspectRatio="none"
                      >
                        <rect
                          x={x}
                          y={y}
                          width={width}
                          height={height}
                          fill="currentColor"
                          opacity={fit ? 0.26 : 1}
                        />
                        {fit && <rect {...fit.rect} fill="currentColor" />}
                      </svg>
                      {choices[id]}
                    </span>
                  </label>
                );
              })}
            </div>
          </fieldset>
          {!slots.includes(value.placement) && (
            <small role="alert">
              {slots.length
                ? "Choose an available position for this channel."
                : "This channel takes text ads only. Remove the banner to continue."}
            </small>
          )}
        </>
      ) : (
        <button
          type="button"
          className="bp-add"
          ref={changeButton}
          disabled={disabled}
          onClick={() => setOpen(true)}
        >
          <ImagePlus size={21} />
          <span>
            <strong>Add sponsor banner</strong>
            <small>PNG, JPEG or WebP up to 24 MB</small>
          </span>
          <Upload size={16} />
        </button>
      )}
      {!!slots.length && (!value || slots.includes(value.placement)) && (
        <FitGuide banner={value} slots={slots} source={source} />
      )}
      {open &&
        slots.length > 0 &&
        createPortal(
          <LayerImage
            purpose="banner"
            replace={!!value}
            close={close}
            apply={(asset) => {
              setFailed(undefined);
              onChange({
                asset,
                placement:
                  value && slots.includes(value.placement)
                    ? value.placement
                    : slots[0],
              });
              close();
            }}
          />,
          document.body,
        )}
    </div>
  );
}
