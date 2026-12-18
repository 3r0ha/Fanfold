# Make a face mask or restyle a show with MCP

Both tools work offline. They return complete drafts that you can preview before saving. For client setup and the rest of the tools, see the [MCP guide](mcp.md).

## Give viewers a mask they can request

> Make a mask called Night shift. Give it a navy visor, a pink spark that appears when I blink and the word ENCORE when I open my mouth. Add it to the face masks on my page. Let me preview the result before saving.

Call `get_page` for the latest channel page or `compose_page` for a new one. Pass its complete `page` to `compose_mask` alongside these fields. The example alone produces a reusable mask.

```json
{
  "name": "Night shift",
  "parts": [
    { "kind": "visor", "color": "#273364" },
    { "kind": "spark", "anchor": "rightEye", "color": "#ff7196", "trigger": "blink" },
    { "kind": "text", "text": "ENCORE", "trigger": "open" }
  ]
}
```

- **Build** with one to twelve pieces. To start from an existing look, pass a built-in `preset` such as `Alley cat`. Its pieces count toward the limit. Each additional piece draws over the previous one. Only `kind` is required for a shape. An image needs the `asset` ID of a sticker already uploaded to this installation. The tool checks ID format offline. Check that the asset loads in Studio.
- **Position** a piece with `anchor`, `x`, `y`, `size` and `rotation`. Offsets and widths are fractions of the distance across the cheeks. Positive Y moves down. Rotation is in degrees. Left and right refer to the person wearing the mask. Choose `always`, `open` or `blink` for its trigger.
- **Choose destinations** by supplying a `page`, a `scenario` with `stageId`, or both. The result includes `name`, `mask` and each updated object. In a page, `offerEnabled` reflects the existing mask offer. To set a devnet price, send the updated page to `compose_page` with `"offers": [{"kind":"mask","enabled":true,"amount":1,"seconds":12}]`. Use `0` for free requests. Each page can hold eight custom masks.
- **Replace** a custom mask or a scene's existing mask by setting `replace` to true. This applies to every supplied destination. The page keeps the existing spelling of its mask name so viewer requests still match. Built-in names are reserved.

Try `preview_request` with the returned page and this `input`. Match the amount to your offer.

```json
{ "kind": "mask", "name": "Mira", "message": "One more song!", "source": "Night shift", "amount": 1 }
```

Use `submit_page_draft` for a page or `submit_draft` for a show. Open the returned link to review. Try the mask in **Studio → Design → Face masks** and start the [Mask camera](handbook.md#obs-outputs) separately for live use. The camera stays off during MCP edits. For this 12-second paid request, [settlement](payments.md#what-releases-or-settles-a-hold) requires nine seconds of the mask on a detected face and nine seconds of card visibility. Keep at least one piece visible between blinks.

## Match the show to your channel

> In Summit rush, keep the first scene's layout. Replace the yellow with soft mint and set all labels and countdowns in a heavy round font. Leave the other scenes alone.

1. Get the complete `scenario` from `get_template` or another tool. Call `style_scenario` with just `scenario` and the optional `stageId` to see the editable `palette` and `fonts`. The values count their uses.
2. Call `style_scenario` again with the same `scenario` and the following fields. Omit `stageId` for a whole-show edit.

```json
{
  "stageId": "trick",
  "colors": [
    { "from": "#F7FF36", "to": "#AEF4DF" }
  ],
  "font": "round",
  "weight": 800
}
```

3. Inspect the returned `scenario`, `palette`, `fonts` and `changes`. Check the result over your actual footage in Studio. Run `preflight_scenario` before saving a show draft.

Color replacements use six-digit hex and ignore case. Supply up to 32 pairs with unique source colors. Every source must match an editable property. All substitutions happen together, so two pairs can exchange colors without an intermediate step. Changes include shapes, text, outlines, wheel segments, wheel ink and mask parts. The show accent changes only in whole-show mode. Locked layers and images keep their settings.

Typography changes affect text, timers and scores. Choose `archivo`, `round`, `mono`, `condensed` or `serif` and an integer weight from 300 to 900. With a color edit, the tool checks the solid text fill and outline for a 4.5 to 1 contrast ratio. Where needed, it sets a dark or light outline. An explicit stroke width of zero stays off. Set `protectContrast` to false for exact substitutions. Transparency, motion and the underlying video affect the final result.
