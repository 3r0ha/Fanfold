import { test } from "node:test";
import assert from "node:assert/strict";
import { HighlightSchema, ProfileSchema } from "../shared/partners.ts";

const title = "A live demo";
const video = "https://www.youtube.com/watch?v=8ue_34Z-ACD";
const clip = "https://clips.twitch.tv/ANiceMoment";
const parse = (url: string) => HighlightSchema.parse({ url, title }).url;
test("channel highlights keep the video or clip and drop share tracking", () => {
  for (const link of [
    "https://youtu.be/8ue_34Z-ACD?si=1234",
    "https://www.youtube.com/shorts/8ue_34Z-ACD",
    "https://m.youtube.com/live/8ue_34Z-ACD#seconds",
    video + "&t=37",
  ])
    assert.equal(parse(link), video);
  for (const link of [
    "https://www.twitch.tv/example/clip/ANiceMoment?ref=123",
    clip + "?tt_content=link",
  ])
    assert.equal(parse(link), clip);
  for (const link of [
    "https://youtube.com/",
    "https://youtu.be/short",
    "https://foo.example/watch?v=8ue_34Z-ACD",
    "https://clips.twitch.tv/",
    "https://www.twitch.tv/videos/32",
    "http://youtu.be/8ue_34Z-ACD",
  ])
    assert.equal(
      HighlightSchema.safeParse({ url: link, title }).success,
      false,
    );
});
test("profiles preserve order and reject duplicate highlights after normalization", () => {
  const parseProfile = (urls: string[]) =>
    ProfileSchema.safeParse({
      pitch: "Live",
      category: "Music",
      language: "English",
      platform: "Twitch",
      url: "https://twitch.tv/musician",
      schedule: "",
      listed: false,
      highlights: urls.map((url) => ({ url, title })),
    });
  assert.equal(
    parseProfile([video, "https://youtu.be/8ue_34Z-ACD"]).success,
    false,
  );
  assert.equal(
    parseProfile([video, clip, clip + "Two", clip + "Three"]).success,
    false,
  );
  assert.deepEqual(
    parseProfile([clip, video]).data?.highlights?.map((h) => h.url),
    [clip, video],
  );
});
