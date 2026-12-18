import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ActionInput, encodeAction, prepareAction } from "../shared/control.ts";
import type { McpHelpers } from "./helpers.ts";

export function registerControl(server: McpServer, helpers: McpHelpers) {
  server.registerTool(
    "prepare_channel_action",
    {
      description:
        "Prepare a local 10-minute review link for the signed-in owner. Accept, reject or replay with a ticketId from Inbox. Pause or resume intake with the latest page revision. For a free trial, pass revision and a fictional public message input. For cooldown, pass seconds. Never include private data or links. No action runs until the creator reviews and confirms it in Fanfold.",
      inputSchema: ActionInput,
      annotations: helpers.readOnly,
    },
    (input) => {
      try {
        const proposal = prepareAction(input);
        const { action, handle, expiresAt } = proposal;
        return helpers.result({
          action,
          handle,
          expiresAt,
          url: `${helpers.origin}/#confirm/${encodeAction(proposal)}`,
          executed: false,
          requiresOwnerConfirmation: true,
          next: "Ask the channel owner to open the link, review the details and confirm in Fanfold within 10 minutes. No changes have been made.",
        });
      } catch {
        return helpers.error(
          "Use only ticketId for accept, reject or replay, revision for pause or resume, revision and input for trial, or seconds for cooldown.",
        );
      }
    },
  );
}
