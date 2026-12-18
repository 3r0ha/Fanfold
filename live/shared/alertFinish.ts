import { z } from "zod";

// Stored with the scene so replays don't depend on the creator's current theme.
export const AlertFinish = z.enum([
  "plain",
  "fold",
  "pixel",
  "velvet",
  "caption",
]);
