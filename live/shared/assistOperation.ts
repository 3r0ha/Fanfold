import type { z } from "zod";

export type CallApi = <T>(path: string, body?: unknown) => Promise<T>;
export interface Approval {
  previewStage?: import("./scenario.ts").Stage;
  layers?: import("./scenario.ts").Layer[];
  previewScenario?: import("./scenario.ts").Scenario;
  previewPage?: import("./channel.ts").Page;
  title: string;
  detail: string;
  facts?: [string, string][];
  confirm: string;
  image?: string;
  next?: { label: string; href: string };
  run: () => Promise<Record<string, unknown>>;
}

// Normal browser API calls only. Reading the proposal never mutates the show.
export function operation<S extends z.ZodObject>(
  schema: S,
  options: {
    description: string;
    role: "owner" | "guest";
    review: (input: z.output<S>, api: CallApi) => Promise<Approval>;
  },
) {
  return {
    schema,
    description: options.description,
    role: options.role,
    review: (raw: unknown, api: CallApi) =>
      options.review(schema.parse(raw), api),
  };
}
