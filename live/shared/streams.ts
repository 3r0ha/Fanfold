export function isStream(raw: string) {
  try {
    const url = new URL(raw);
    if (
      raw.length > 1500 ||
      !/^https:\/\//i.test(raw) ||
      /[\s\\]/.test(raw) ||
      url.username ||
      url.password ||
      url.protocol !== "https:"
    )
      return false;
    const domain = url.hostname.toLowerCase().replace(/\.$/, "");
    if (
      !domain.includes(".") ||
      /^[\d.]+$/.test(domain) ||
      domain.includes(":")
    )
      return false;
    return !/(^|\.)(?:localhost|local|internal|test|invalid|youtube\.com|youtube-nocookie\.com|youtu\.be|spotify\.com|soundcloud\.com)$/.test(
      domain,
    );
  } catch {
    return false;
  }
}
