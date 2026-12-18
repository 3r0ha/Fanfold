import { test } from "node:test";
import { strict as assert } from "node:assert";
import {
  checkTimes,
  clipTime,
  clipWindow,
  parseVideo,
  timecode,
  videoSource,
} from "../shared/video.ts";

const id = "M7lc1UVf-VE";
test("YouTube IDs, watch, live, shorts and embed URLs keep only clip fields", () => {
  for (const link of [
    id,
    "https://youtu.be/" + id,
    "https://www.youtube.com/watch?list=q&v=" + id,
    "https://youtube.com/live/" + id + "?si=abc",
    "https://m.youtube.com/shorts/" + id + "/",
    "https://www.youtube-nocookie.com/embed/" + id,
  ]) {
    assert.deepEqual(parseVideo(link), { youtube: id, start: 0 });
  }
  assert.deepEqual(
    parseVideo("https://youtu.be/" + id + "?si=abc&t=1m4s&end=76"),
    { youtube: id, start: 64, end: 76 },
  );
  assert.deepEqual(parseVideo("https://youtube.com/watch?v=" + id + "#t=4m"), {
    youtube: id,
    start: 240,
  });
});
test("reject non-video URLs and malformed clip markers", () => {
  for (const value of [
    "",
    "https://youtube.com",
    "https://youtube.com.example.org/watch?v=" + id,
    "https://youtube.com/playlist?list=" + id,
    "https://youtu.be/" + id + "?start=-2",
    "https://youtu.be/" + id + "?end=1&start=2",
    "https://youtu.be/" + id + "?t=abc",
    "http://youtu.be/" + id,
    "https://user@youtu.be/" + id,
    "https://youtube.com:8080/watch?v=" + id,
    "https://youtu.be/" + id + "/extra",
  ]) {
    assert.throws(() => parseVideo(value));
  }
  assert.throws(() => checkTimes(86401));
  assert.throws(() => checkTimes(3, 3));
  assert.throws(() => timecode("1:99"));
  for (const seconds of [0, 5, 60, 61, 4200, 7259, 86400, 86580])
    assert.equal(timecode(clipTime(seconds)), seconds);
});
test("late arrivals use the current cue time and respect the earliest end", () => {
  const cue = { youtube: id, start: 13, end: 28, muted: true };
  assert.deepEqual(clipWindow(cue, 12, 4.6), {
    first: 17,
    last: 25,
    finished: false,
  });
  const src = new URL(videoSource(cue, 20, 7.99)!);
  assert.equal(src.origin, "https://www.youtube-nocookie.com");
  assert.equal(src.pathname, "/embed/" + id);
  assert.equal(src.searchParams.get("start"), "20");
  assert.equal(src.searchParams.get("end"), "28");
  assert.equal(src.searchParams.get("mute"), "1");
  assert.equal(src.searchParams.get("controls"), "1");
  assert.equal(videoSource(cue, 20, 15), undefined);
  assert.equal(videoSource(cue, 12, 12), undefined);
  assert.equal(videoSource({ ...cue, youtube: "bad" }, 12, 0), undefined);
});
