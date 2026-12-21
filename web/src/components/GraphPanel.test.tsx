import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { clusters } from "../lib/graph";
import { ClusterView } from "./GraphPanel";

const [cluster] = clusters(
  [
    { a: "198.51.100.7", b: "203.0.113.9", g: "Pair", n: "what they do" },
    { a: "198.51.100.7", b: "<b>x</b>", g: "Pair" },
  ],
  { from: "a", to: "b", group: "g", note: "n" },
);

describe("ClusterView", () => {
  const html = renderToStaticMarkup(
    <MemoryRouter initialEntries={["/d/x?range=7d"]}>
      <ClusterView cluster={cluster} link="?ip={id}" places={{ "203.0.113.9": "FR" }} countries />
    </MemoryRouter>,
  );

  it("draws every dot with a link that keeps the range, and its country", () => {
    expect(html).toContain("what they do");
    expect(html).toContain("ip=203.0.113.9&amp;range=7d");
    expect(html).toContain("France");
    expect(html.match(/<a /g)).toHaveLength(3);
  });

  it("shows values as text", () => {
    expect(html).not.toContain("<b>");
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
  });
});

describe("a big cluster", () => {
  const ips = Array.from({ length: 30 }, (_, i) => `192.0.2.${i + 1}`);
  const [big] = clusters(
    ips.slice(1).map((b) => ({ a: ips[0], b, g: "Big" })),
    { from: "a", to: "b", group: "g" },
  );
  const html = renderToStaticMarkup(
    <MemoryRouter>
      <ClusterView cluster={big} link="?ip={id}" countries={false} />
    </MemoryRouter>,
  );

  it("draws the first 24 and offers the rest", () => {
    expect(html.match(/<a /g)).toHaveLength(24);
    expect(html).toContain("and 6 more not drawn");
    expect(html).toContain("Show all 30");
  });

  it("offers nothing more when everything is drawn", () => {
    const small = renderToStaticMarkup(
      <MemoryRouter>
        <ClusterView cluster={cluster} countries={false} />
      </MemoryRouter>,
    );
    expect(small).not.toContain("Show all");
  });
});
