import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

export type McpHelpers = ReturnType<typeof mcpHelpers>;

export function mcpHelpers(origin: string) {
  function result(
    data: Record<string, unknown>,
    isError = false,
  ): CallToolResult {
    return {
      content: [{ type: "text", text: JSON.stringify(data) }],
      structuredContent: data,
      isError,
    };
  }
  function error(message: string) {
    return result({ error: message }, true);
  }
  const readOnly = {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  } as const;
  return { origin, result, error, readOnly };
}

export async function readJson(
  response: Response,
  limit: number,
): Promise<unknown> {
  if (!response.body) throw new Error("Missing response.");
  let bytes = 0;
  const chunks: Uint8Array[] = [];
  for await (const chunk of response.body) {
    bytes += chunk.length;
    if (bytes > limit) throw new Error("Unexpected response size.");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString());
}
