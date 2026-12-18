import type { Profile } from "../shared/partners.ts";
import {
  channelPlatforms,
  type PlatformSnapshot,
  type StatsSettings,
} from "../shared/platformStats.ts";

export type KitMetric = {
  id: string;
  label: string;
  value: string;
  period?: string;
  breakdown?: [string, string][];
};
export type KitReport = {
  id: string;
  source: string;
  fetchedAt: string;
  expiresAt: string;
  metrics: KitMetric[];
};

function sameChannel(
  profile: Pick<Profile, "platform" | "url">,
  s: PlatformSnapshot,
) {
  if (channelPlatforms[s.provider] !== profile.platform) return false;
  const host = {
    youtube: "youtube.com",
    twitch: "twitch.tv",
    kick: "kick.com",
  }[s.provider];
  function path(link: string) {
    const url = URL.parse(link);
    if (
      !url ||
      url.protocol !== "https:" ||
      url.host.replace(/^www\./, "") !== host ||
      url.username ||
      url.password
    )
      return;
    return url.pathname.replace(/\/$/, "");
  }
  const profilePath = path(profile.url);
  const channelPath = path(s.url);
  if (!profilePath || !channelPath) return false;
  if (s.provider === "youtube") {
    // A public @handle and a channel ID cannot be equated without a lookup.
    return (
      profilePath === "/channel/" + s.channelId && profilePath === channelPath
    );
  }
  return (
    /^\/[\w-]+$/.test(channelPath) &&
    profilePath.toLowerCase() === channelPath.toLowerCase()
  );
}

const count = new Intl.NumberFormat("en").format;
export function kitMetrics(s: PlatformSnapshot): KitMetric[] {
  const metrics: KitMetric[] = [];
  if (s.provider === "youtube") {
    const period = s.startDate + " to " + s.endDate;
    if (s.subscribers !== undefined)
      metrics.push({
        id: "subscribers",
        label: "Subscribers at import",
        value: count(s.subscribers),
      });
    if (s.views !== undefined)
      metrics.push({
        id: "views",
        label: "Views",
        value: count(s.views),
        period,
      });
    if (s.countries.length)
      metrics.push({
        id: "countries",
        label: "Top countries by views",
        value: "Country table",
        period,
        breakdown: s.countries.map((c) => [c.country, count(c.views)]),
      });
    if (s.demographics.length)
      metrics.push({
        id: "demographics",
        label: "Signed-in viewers by age and gender",
        value: "Viewer shares",
        period,
        breakdown: s.demographics.map((d) => [
          (d.ageGroup === "age65-"
            ? "65+"
            : d.ageGroup.replace(/^age(?=\d)/, "")) +
            " · " +
            d.gender.replaceAll("_", " "),
          d.viewerPercentage + "%",
        ]),
      });
  } else {
    if (s.provider === "twitch" && s.followers !== undefined)
      metrics.push({
        id: "followers",
        label: "Followers",
        value: count(s.followers),
      });
    if (s.provider === "kick" && s.activeSubscribers !== undefined)
      metrics.push({
        id: "active",
        label: "Active subscribers",
        value: count(s.activeSubscribers),
      });
    if (s.live)
      metrics.push({
        id: "live",
        label: "Live viewers at import",
        value: count(s.live.viewers),
      });
  }
  return metrics;
}

export type KitResult = { report: KitReport } | { message: string };

export function kitReport(
  settings: StatsSettings,
  actor: string,
  profile: Pick<Profile, "platform" | "url">,
  now: number,
): KitResult {
  if (!actor || settings.actor !== actor)
    throw Error("Sign in to your channel again.");
  const matched = settings.records.find((r) =>
    sameChannel(profile, r.snapshot),
  );
  if (!matched)
    return {
      message: settings.records.length
        ? "No report matches this channel. Use the channel link from your report in your profile."
        : "Import a channel report to add platform metrics.",
    };
  const { snapshot, fetchedAt, expiresAt } = matched;
  const start = Date.parse(fetchedAt);
  const end = Date.parse(expiresAt);
  if (!(start <= now + 5000 && end > now && start < end))
    return { message: "This report is out of date. Import a fresh copy." };
  const metrics = kitMetrics(snapshot);
  if (!metrics.length)
    return {
      message: "This import has no available counts. Try importing while live.",
    };
  return {
    report: {
      id: JSON.stringify([snapshot.provider, snapshot.channelId, fetchedAt]),
      source: channelPlatforms[snapshot.provider],
      fetchedAt,
      expiresAt,
      metrics,
    },
  };
}

// Only selected fields leave the controls. An updated import needs fresh consent.
export function kitSelection(
  report: KitReport | undefined,
  ids: string[],
  now: number,
) {
  if (!report || !(Date.parse(report.expiresAt) > now)) return;
  const metrics = report.metrics.filter((metric) => ids.includes(metric.id));
  if (metrics.length) return { ...report, metrics };
}
