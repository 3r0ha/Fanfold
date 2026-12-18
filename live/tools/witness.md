# Independent banner verification

The operator selects a licensed, low-latency programme feed independently of the creator. Fanfold never downloads a viewer URL or reads a video from a social platform. Use a feed you have permission to monitor. Do not pipe a studio preview back to itself.

1. Choose one dedicated reader per enabled channel. Configure the web service and reader with the same database and `FANFOLD_WITNESS_CHANNELS=channel_handle`. Use a comma-separated list for several creators. Leave this unset on installations without a reader.
2. Before agreeing to a paid spot, confirm a live 16:9 programme feed, a clear high-contrast banner and a low delay. Use a dedicated process on the trusted operator side. Supply fresh 640 × 360 RGB24 frames at five frames per second to standard input. For example, with FFmpeg on the operator host and a live programme already arriving on standard input, run the following from the project root.

```sh
ffmpeg -nostdin -loglevel error -i pipe:0 -an -vf 'fps=5,scale=640:360' -f rawvideo -pix_fmt rgb24 pipe:1 |
  node live/server/witness.ts channel_handle
```

3. Confirm the reader is running before booking. On a paid campaign choose a banner and **Require independent verification**. Check the chosen channel in the deal and test the complete feed before a real event. Recording, caching or replaying video defeats the purpose of this check.
4. After the run check the visibility, OBS live and independent video times in the report. Each must reach 75% of the booked duration. Missing coverage releases the hold. There is no catch-up window for late video.

Only an active, funded placement with matching creative can accrue independent time. A miss or a gap over 800 ms breaks the sequence. Timestamps come from the database. The reader retains the detector in memory for the active banner and discards decoded video.

## Check the signal before a spot

Start the web service first so it creates the unlogged `ff_witness_feed` table. The reader samples at most one complete RGB24 frame per second for this check. A frame must be less than 400 ms old when the reader accepts it for sampling. Only the latest database timestamp per channel is kept. The reader continues matching banners if the advisory write fails.

Open a booking that requires verification. The two participants should see **Frames received** when the last sample is at most three seconds old. Stop the test input and wait for the next refresh after three seconds. Expect a warning. A missing row, a stalled feed, a disabled channel and an unavailable check have distinct states. Restart the input and confirm that the warning clears before the show. A database restart after a crash can clear unlogged rows.

The signal check never adds matching time or authorizes payment. Verify the source, the delay and the scene yourself. The signal can be recent even when the expected banner is missing.

The detector compares pixel regions in the agreed position. Cropping, low contrast, occlusion, overlays, transparency and compression may affect results. Short spots have little tolerance for stream latency. A matching image cannot establish who watched. Feed selection and freshness depend on the operator. A replay, a substituted feed or a similarly patterned banner may cause a false match.
