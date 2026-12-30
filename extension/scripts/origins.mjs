// Reject non-canonical input before URL can silently strip credentials, ports or paths.
export function pilotOrigin(value) {
  const match = typeof value === "string" && /^https:\/\/([a-z0-9.-]{1,253})\/?$/.exec(value);
  const host = match && match[1];
  if (!host || !host.includes(".") || /(?:^|\.)(?:localhost|local|internal|onion)$/.test(host) ||
      !/\.[a-z]{2,63}$/.test(host) ||
      host.split(".").some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label) || label.startsWith("xn--")) ||
      value.replace(/\/$/, "") !== new URL(value).origin) {
    throw new Error("PILOT_APP_ORIGIN must be one exact https://host.domain origin in lowercase, without credentials, ports, paths, wildcards, queries or fragments.");
  }
  return new URL(value).origin;
}

export function buildAppOrigins(mode, config) {
  if (mode === "hosted") return [pilotOrigin(process.env.PILOT_APP_ORIGIN)];
  return mode === "pilot" ? config.allowedAppOrigins : [];
}
