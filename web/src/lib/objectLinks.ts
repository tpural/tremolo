/**
 * Object links: wherever a host, rule or other object is named, it links to that object's page,
 * so you can follow an alert to the host it's about without copying names around.
 */

const HOST_KEYS = new Set(["host", "host.name", "hostname", "node", "instance_host"]);

/** labelLink is the page an alert label points at, if tremolo has one for it. */
export function labelLink(key: string, value: string): string | undefined {
  if (!value) return undefined;
  if (HOST_KEYS.has(key)) return `/hosts/${encodeURIComponent(value)}`;
  return undefined;
}

/** ruleLink is a rule's page. */
export function ruleLink(name: string): string {
  return `/rules/${encodeURIComponent(name)}`;
}
