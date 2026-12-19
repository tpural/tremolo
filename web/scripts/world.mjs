// Writes src/lib/world.json, the map the countries panel draws: an SVG path and
// a middle point per country, by its two-letter code. Shapes are Natural
// Earth's (public domain). Run it only to change the map:
//
//   npm install --no-save world-atlas@2 topojson-client@3 d3-geo@3 i18n-iso-countries@7
//   node scripts/world.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { geoEqualEarth, geoPath } from "d3-geo";
import iso from "i18n-iso-countries";
import { feature } from "topojson-client";

const read = (n) => {
  const t = JSON.parse(readFileSync(new URL(`../node_modules/world-atlas/countries-${n}.json`, import.meta.url)));
  return feature(t, t.objects.countries).features;
};
// Places Natural Earth gives no ISO number.
const byName = { Kosovo: "XK", "N. Cyprus": "CY", Somaliland: "SO" };
const codeOf = (f) => (f.id ? iso.numericToAlpha2(f.id) : byName[f.properties.name]);

const width = 960;
const coarse = read("110m").filter((f) => codeOf(f) !== "AQ");
const projection = geoEqualEarth().fitWidth(width, { type: "FeatureCollection", features: coarse });
const path = geoPath(projection).digits(1);
const height = Math.ceil(path.bounds({ type: "FeatureCollection", features: coarse })[1][1]);

const countries = {};
for (const f of coarse) {
  const code = codeOf(f);
  if (!code) throw new Error(`no code for ${f.properties.name}`);
  countries[code] ??= { d: "" };
  countries[code].d += path(f);
}
// Middles come from the finer map, which also has the places too small for the
// coarse one; those have no path and are drawn as dots.
for (const f of read("50m")) {
  const code = codeOf(f);
  if (!code || code === "AQ" || !f.id) continue;
  const [x, y] = path.centroid(f).map((v) => Math.round(v * 10) / 10);
  if (Number.isFinite(x)) countries[code] = { ...countries[code], x, y };
}
const sorted = Object.fromEntries(Object.entries(countries).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(new URL("../src/lib/world.json", import.meta.url), JSON.stringify({ width, height, countries: sorted }) + "\n");
console.log(Object.keys(sorted).length, "places,", Object.values(sorted).filter((c) => !c.d).length, "as dots,", width, "x", height);
