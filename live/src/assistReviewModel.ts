import { z } from "zod";
import { Handle, type Channel } from "../shared/channel.ts";
import { operationFor } from "../shared/assist.ts";
import type { CallApi } from "../shared/assistOperation.ts";

const packet = z.object({
  tool: z.string(),
  input: z.looseObject({ handle: Handle }),
  expiresAt: z.number(),
});
export class WrongStudio extends Error {}
export async function inspectReview(id: string, api: CallApi) {
  const request = packet.parse(await api("assist/inspect", { id }));
  const { tool, input, expiresAt } = request;
  const { handle } = input;
  const op = operationFor(tool);
  async function check() {
    if (Date.now() >= expiresAt)
      throw Error("This review expired. Ask for a new one.");
    if (
      op.role === "owner" &&
      (await api<Channel | null>("account"))?.handle !== handle
    )
      throw new WrongStudio(
        "Sign in to @" + handle + " in another tab, then return to this page.",
      );
  }
  await check();
  let executing = false;
  const guarded: CallApi = (path, body) => {
    if (!executing && body !== undefined)
      throw Error("Cannot make changes while previewing.");
    return api(path, body);
  };
  const approval = await op.review(input, guarded);
  return {
    tool,
    handle,
    expiresAt,
    role: op.role,
    approval,
    async accept(stillHere: () => boolean) {
      if (executing || !stillHere())
        throw Error("Open the original review to continue.");
      await check();
      if (!stillHere()) throw Error("This review has closed.");
      const { permit } = await api<{ permit: string }>("assist/claim", { id });
      let data: Record<string, unknown>;
      try {
        await check();
        if (!stillHere()) throw Error("This review has closed.");
        executing = true;
        data = await approval.run();
      } catch (e) {
        await api("assist/finish", {
          id,
          permit,
          result: { status: "failed" },
        }).catch(() => {});
        throw e;
      }
      try {
        await api("assist/finish", {
          id,
          permit,
          result: { status: "complete", data },
        });
        return data;
      } catch {
        throw Error(
          "The action finished, but the assistant didn’t receive the result. Check Fanfold before repeating it.",
        );
      }
    },
  };
}
