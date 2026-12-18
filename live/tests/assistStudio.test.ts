import { test } from "node:test";
import assert from "node:assert/strict";
import { studioOps } from "../shared/assistStudio.ts";
import { examples } from "../shared/examples.ts";
import { localKey } from "../src/document.ts";
import { inspectReview, WrongStudio } from "../src/assistReviewModel.ts";
const handle = "channel";
const offline = async (): Promise<never> => {
  throw Error("Unexpected request");
};
test("local workspace shares the reviewed copy of this studio only", async (t) => {
  const prior = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  let raw: string | null = null;
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => {
        assert.equal(key, localKey + "-" + handle);
        return raw;
      },
    },
  });
  t.after(() => {
    if (prior) Object.defineProperty(globalThis, "localStorage", prior);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  await assert.rejects(
    studioOps.get_workspace.review({ handle }, offline),
    /No saved/,
  );
  raw = JSON.stringify(examples[0]);
  const approval = await studioOps.get_workspace.review({ handle }, offline);
  raw = JSON.stringify(examples[1]);
  assert.deepEqual((await approval.run()).scenario, examples[0]);
});
test("host preference is a handoff, never automatic playback from the review", async () => {
  const settings = { handle, autoPlay: true, audioOutput: "obs" };
  const review = await studioOps.configure_host.review(settings, offline);
  assert.equal(review.next?.href, "#host");
  const pending = await review.run();
  assert.deepEqual(pending.settings, settings);
  assert.equal(pending.applied, false);
  await assert.rejects(async () =>
    studioOps.configure_host.review({ ...settings, autoPlay: "yes" }, offline),
  );
});
test("a change of account after inspecting a proposal prevents execution", async () => {
  let active = handle;
  const req = await inspectReview("test", async <T>(path: string) => {
    if (path === "assist/inspect")
      return {
        tool: "configure_host",
        input: { handle, autoPlay: true, audioOutput: "obs" },
        expiresAt: Date.now() + 60000,
      } as T;
    if (path === "account") return { handle: active } as T;
    throw Error("Unexpected claim or write");
  });
  active = "another";
  await assert.rejects(
    req.accept(() => true),
    WrongStudio,
  );
});
