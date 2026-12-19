/** An address and how many log lines it has. */
export interface Address {
  ip: string;
  hits: number;
}

/** A country's addresses, busiest first. Code "" is addresses with no known country. */
export interface Country {
  code: string;
  name: string;
  hits: number;
  addresses: Address[];
}

const names = new Intl.DisplayNames(["en"], { type: "region", fallback: "code" });

export function countryName(code: string): string {
  if (!/^[A-Z]{2}$/.test(code)) return "Unknown";
  return names.of(code) ?? code;
}

/** byCountry groups addresses by country, most addresses first and unknown last. */
export function byCountry(addresses: Address[], codes: Record<string, string>): Country[] {
  const out = new Map<string, Country>();
  for (const a of addresses) {
    const code = codes[a.ip] ?? "";
    let c = out.get(code);
    if (!c) out.set(code, (c = { code, name: countryName(code), hits: 0, addresses: [] }));
    c.hits += a.hits;
    c.addresses.push(a);
  }
  for (const c of out.values()) c.addresses.sort((a, b) => b.hits - a.hits);
  return [...out.values()].sort(
    (a, b) => Number(!a.code) - Number(!b.code) || b.addresses.length - a.addresses.length || b.hits - a.hits || a.name.localeCompare(b.name),
  );
}

/**
 * bins splits 1..max into up to five steps that grow by a constant factor, so
 * one busy country doesn't leave the others the same shade. Each is the
 * highest count in its step.
 */
export function bins(max: number, steps = 5): number[] {
  if (max <= steps) return Array.from({ length: Math.max(1, max) }, (_, i) => i + 1);
  const out: number[] = [];
  for (let i = 1; i <= steps; i++) {
    const top = i === steps ? max : Math.round(max ** (i / steps));
    out.push(Math.max(top, (out.at(-1) ?? 0) + 1));
  }
  return out;
}
