# Find or sell a component with MCP

[Connect your assistant](mcp.md#connect-a-client) and start the local Fanfold app to browse the public catalog. You can prepare a listing offline. Public search, CC0 previews and listing preparation leave your current project untouched. Purchases and publication require [owner approval](mcp.md#private-studio-and-publication).

## Add a design to a scene

> Find a free heart animation for my four-second opening scene. Show me the preview and check whether it fits. Keep my current layers. Ask before saving anything.

1. Call `search_catalog` with `{"query":"heart","access":"free","seconds":4}`. The search matches every word across the name, author and description, ignoring case. Omit the query to browse. Choose `all`, `free` or `paid` for `access`. Each page returns 12 results by default. Choose a `limit` from 1 to 50. Pass a non-null `nextOffset` as `offset` to continue.
2. Open a result’s `previewUrl` for a still image or `url` for the listing in Fanfold. `minimumSeconds` includes the designer’s opening delay. `alignedSeconds` is the minimum after shifting the first cue to zero. A search with `seconds` includes both options. A result with `startAtZero: true` only fits after that shift.
3. For an open design, call `get_open_component` with its `id`. The `source` object is ready to save as a CC0 JSON file for import in **Catalog → Publish**. You can also use its `layers` directly in a design.
4. Call `insert_open_component` with the listing `id`, your full `scenario` and the target `stageId`. Set `startAtZero` to true to remove the initial delay while preserving intervals and durations. The default `mode` is `append`. Choose `replace` only if you intend to remove the target scene’s current layers. A scene can hold 24 layers. The tool checks the actual timing of the source and validates the resulting graph.
5. Review the returned `scenario`, run `preflight_scenario`, then use `submit_draft` if you want to open a saved copy in Studio.

Public catalog calls use a temporary guest identity and show listed components. To check your own purchases, approve `list_studio_catalog` with `view: "purchases"`. To place a new order, check the exact test CKB price and single-studio license before confirming `buy_component`. Once payment is confirmed, `get_owned_component` requests separate permission to share the layers. Keep the `sourcePack` marker on purchased layers and use them only in the Studio that owns them.

## Prepare a listing

> Prepare my animated heart for the catalog. Suggest a price of 3 test CKB. Let me preview the whole animation before I decide whether to publish.

Pass a name, author, description, price and one to 24 visible text or shape layers to `prepare_listing`. Hidden layers and image assets stay private. Remove them from the proposal before submitting it.

```json
{
  "name": "Encore heart",
  "author": "@radio",
  "description": "A pulsing heart above the closing credits.",
  "price": 3,
  "layers": [
    {
      "kind": "heart",
      "x": 50,
      "y": 42,
      "size": 20,
      "color": "#D93A52",
      "motion": "pulse",
      "duration": 8
    }
  ]
}
```

Check the proposed `listing`, `license` and minimum duration. A zero price means CC0 1.0, which allows redistribution. A price of 1–100 test CKB proposes a single-studio license. Paid publication requires a signed-in creator and enabled test payments. The service offers no cash withdrawal.

## Review the saved offer in Studio

The returned `studioUrl` opens the current editor. To transfer your offer, call `submit_draft` with **both** `scenario` and `listing` from the same `prepare_listing` result. Saving only the scenario leaves the offer out. The first scene must contain the same layers in the same order and last long enough for every cue. Run `prepare_listing` again after changing the design.

Open the returned `#edit/ID` link. A listing review appears over Studio. A paid offer keeps its exact test price and single-studio license, even when payments are off. Sign in if prompted. Your channel determines who publishes the design. The review shows any difference from the proposed author. A guest can publish a free sample under an alias.

Check the full description, artwork, timing and license. To rehearse first, close the review and use **Test run**. Select the original first scene and choose **Catalog → Publish** to reopen its terms. To restore the saved proposal after editing or reloading, reopen the edit link. Opening a listing from **Scenarios → Drafts** also restores the offer.

Publishing is a separate action. Confirm your rights and check the final button for the exact price or a free CC0 release. A paid listing requires enabled test payments. `submit_draft` stores the proposal in the shared guest library. For a private copy, approve `submit_private_draft` with the signed-in handle, scenario and listing. The assistant can then prepare `publish_listing` with the saved draft ID and exact price. After publication, `set_listing_visibility` lets the owner hide or restore the listing.
