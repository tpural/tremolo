import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TerminalView } from "./TerminalView";

const fields = { prompt: "prompt", command: "line", output: "output", note: "answer" };

describe("TerminalView", () => {
  it("draws commands with prompt, output and note, oldest first, and other lines as comments", () => {
    const out = renderToStaticMarkup(
      <TerminalView
        fields={fields}
        entries={[
          { _time: "2026-12-18T20:52:47Z", _msg: "x", prompt: "root@web:~#", line: "lsblk", output: "vda 40G disk", answer: "AI response (14.9s)" },
          { _time: "2026-12-18T20:52:45Z", _msg: "session 13bef2c8 · connection from 203.0.113.9" },
        ]}
      />,
    );
    expect(out.indexOf("# session 13bef2c8")).toBeLessThan(out.indexOf("lsblk"));
    expect(out).toContain("root@web:~#");
    expect(out).toContain("vda 40G disk");
    expect(out).toContain("AI response (14.9s)");
  });

  it("escapes attacker text instead of rendering it", () => {
    const out = renderToStaticMarkup(
      <TerminalView fields={fields} entries={[{ _time: "t", _msg: "", line: "<img src=x onerror=alert(1)>", output: "<script>x</script>" }]} />,
    );
    expect(out).not.toContain("<img");
    expect(out).not.toContain("<script>");
    expect(out).toContain("&lt;img");
  });
});

describe("TerminalView details", () => {
  it("orders times with different fraction lengths, folds long outputs and says when lines were cut", () => {
    const out = renderToStaticMarkup(
      <TerminalView
        fields={fields}
        limit={3}
        entries={[
          { _time: "2026-12-18T20:52:47Z", _msg: "second" },
          { _time: "2026-12-18T20:52:47.5Z", _msg: "third" },
          { _time: "2026-12-18T20:52:46.123Z", _msg: "", line: "ps aux", output: Array.from({ length: 40 }, (_, i) => `proc${i}`).join("\n") },
        ]}
      />,
    );
    expect(out.indexOf("# second")).toBeLessThan(out.indexOf("# third"));
    expect(out.indexOf("ps aux")).toBeLessThan(out.indexOf("# second"));
    expect(out).toContain("proc11");
    expect(out).not.toContain("proc12");
    expect(out).toContain("28 more lines");
    expect(out).toContain("only 3 lines");
  });
});
