import { useContext, useEffect, useMemo, useRef, useState } from "react";
import uPlot from "uplot";
import { formatValue } from "../lib/format";
import { toggle } from "../lib/legend";
import { ExpandedContext } from "./theme";

// The series colours come from the theme (--series-1…6 in index.css), so charts, traces and
// legends share one colour-blind-safe set. These are the dark values, for tests without CSS.
const FALLBACK = ["#56b4e9", "#e69f00", "#3cc49b", "#e57ac0", "#8c9eff", "#f0e442"];

/** seriesColors reads the theme's series colours; call it again after the theme changes. */
export function seriesColors(): string[] {
  const read = FALLBACK.map((_, i) => cssVar(`--series-${i + 1}`));
  return read.every(Boolean) ? read : FALLBACK;
}

export interface ChartSeries {
  label: string;
  values: (number | null)[];
}

interface Props {
  times: number[];
  series: ChartSeries[];
  unit?: string;
  stack?: boolean;
  height?: number;
  theme: string;
  /** The window asked for, in Unix seconds, so a series with few points isn't stretched across it. */
  window?: [number, number];
  /** Draw bars that each count this many seconds; times are their middles. */
  bars?: number;
  /** Leave out the legend, e.g. for a single series named by the panel. */
  noLegend?: boolean;
}

function cssVar(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** stacked turns series into running totals, so filled areas sit on each other. */
function stacked(series: ChartSeries[]): ChartSeries[] {
  const sums: number[] = [];
  return series.map((s) => ({
    label: s.label,
    values: s.values.map((v, i) => {
      sums[i] = (sums[i] ?? 0) + (v ?? 0);
      return v == null ? null : sums[i];
    }),
  }));
}

export function TimeChart({ times, series, unit, stack, height: small = 220, theme, window: span, bars, noLegend }: Props) {
  // A panel opened to fill the screen gets a chart to match.
  const expanded = useContext(ExpandedContext);
  const height = expanded ? Math.max(small, Math.round(window.innerHeight * 0.68)) : small;
  // Read again when the theme changes, since that changes the colours.
  const palette = useMemo(() => seriesColors(), [theme]);
  const el = useRef<HTMLDivElement>(null);
  const plot = useRef<uPlot | null>(null);
  const tip = useRef<HTMLDivElement>(null);
  const shown = useMemo(() => (stack ? stacked(series) : series), [series, stack]);
  // The tooltip shows real values, not stacked totals, from the latest data.
  const latest = useRef(series);
  latest.current = series;
  const windowRef = useRef(span);
  windowRef.current = span;
  // Series hidden from the legend, by index. A new set of series starts with all shown.
  const shape = series.map((s) => s.label).join("\n");
  const [hidden, setHidden] = useState<{ shape: string; set: Set<number> }>({ shape, set: new Set() });
  const off = hidden.shape === shape ? hidden.set : NONE;
  const offRef = useRef(off);
  offRef.current = off;

  useEffect(() => {
    const host = el.current;
    if (!host) return;
    const grid = cssVar("--grid");
    const muted = cssVar("--muted");
    const axis = { stroke: muted, grid: { stroke: grid, width: 1 }, ticks: { stroke: grid, width: 1 }, font: "11px Inter, system-ui" };
    const opts: uPlot.Options = {
      width: host.clientWidth,
      height,
      padding: [8, bars ? 20 : 8, 0, 0],
      cursor: { points: { size: 6 }, drag: { x: false, y: false } },
      // Pointing at a series in the legend dims the others.
      focus: { alpha: 0.25 },
      legend: { show: false },
      scales: { x: { time: true, range: (_u, min, max) => windowRef.current ?? [min, max] }, y: { range: (_u, min, max) => [Math.min(0, min), max > 0 ? max * 1.1 : 1] } },
      axes: [
        axis,
        {
          ...axis,
          values: (_u, vals) => vals.map((v) => formatValue(v, unit)),
          // Wide enough for the longest label, e.g. "1.5 MiB/s".
          size: (_u, vals) => Math.max(40, 14 + 7 * Math.max(0, ...(vals ?? []).map((v) => String(v).length))),
        },
      ],
      series: [
        {},
        ...shown.map((s, i) => ({
          label: s.label,
          show: !offRef.current.has(i),
          stroke: palette[i % palette.length],
          width: 1.5,
          // Fills only help a few lines; with many they turn to mud.
          ...(bars ? { paths: uPlot.paths.bars!({ size: [0.8, 24], radius: [0.2, 0], gap: 1 }) } : {}),
          fill: bars ? palette[i % palette.length] : stack ? palette[i % palette.length] + "33" : shown.length <= 3 ? palette[i % palette.length] + "14" : undefined,
          // A series with a lone point has no line to draw, so show its points.
          points: { show: !bars && s.values.filter((v) => v != null).length <= 2, size: 6 },
        })),
      ],
      hooks: {
        setCursor: [
          (u) => {
            const t = tip.current;
            const idx = u.cursor.idx;
            if (!t) return;
            if (idx == null || u.cursor.left == null || u.cursor.left < 0) {
              t.style.display = "none";
              return;
            }
            const rows = u.series
              .slice(1)
              .map((s, i) => ({ label: String(s.label), v: latest.current[i]?.values[idx] ?? null, color: palette[i % palette.length], show: s.show !== false }))
              .filter((r) => r.v != null && r.show)
              .sort((a, b) => (b.v ?? 0) - (a.v ?? 0))
              .slice(0, 8);
            const at = u.data[0][idx] * 1000;
            const when = bars
              ? `${new Date(at - bars * 500).toLocaleString()} to ${new Date(at + bars * 500).toLocaleTimeString()}`
              : new Date(at).toLocaleString();
            t.innerHTML =
              `<div class="mb-1 text-muted">${when}</div>` +
              rows
                .map(
                  (r) =>
                    `<div class="flex items-center gap-2"><span style="background:${r.color}" class="inline-block size-2 rounded-full"></span><span class="truncate max-w-56">${escapeHtml(r.label)}</span><span class="ml-auto pl-3 font-mono">${formatValue(r.v, unit)}</span></div>`,
                )
                .join("");
            t.style.display = rows.length ? "block" : "none";
            const left = u.cursor.left + 70;
            t.style.left = `${Math.min(left, host.clientWidth - t.offsetWidth - 4)}px`;
            t.style.top = "8px";
          },
        ],
      },
    };
    const data = [times, ...shown.map((s) => s.values)] as uPlot.AlignedData;
    plot.current = new uPlot(opts, data, host);
    const ro = new ResizeObserver(() => plot.current?.setSize({ width: host.clientWidth, height }));
    ro.observe(host);
    return () => {
      ro.disconnect();
      plot.current?.destroy();
      plot.current = null;
    };
    // Rebuild when the shape changes; plain data updates go through setData below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series.length, series.map((s) => s.label).join("\n"), unit, stack, height, theme, bars]);

  useEffect(() => {
    plot.current?.setData([times, ...shown.map((s) => s.values)] as uPlot.AlignedData);
  }, [times, shown]);

  useEffect(() => {
    const u = plot.current;
    if (!u) return;
    u.batch(() => series.forEach((_, i) => u.series[i + 1] && u.series[i + 1].show !== !off.has(i) && u.setSeries(i + 1, { show: !off.has(i) })));
  }, [off, series]);

  const legend = !noLegend && series.length > 1;
  return (
    <div>
      <div className="relative">
        <div ref={el} />
        <div
          ref={tip}
          className="pointer-events-none absolute z-10 hidden rounded-lg border border-line bg-panel/95 px-3 py-2 text-xs shadow-lg backdrop-blur"
        />
      </div>
      {legend && (
        <ul className="mt-2 flex max-h-[4.5rem] flex-wrap gap-x-1 overflow-y-auto text-xs" aria-label="Series">
          {series.map((s, i) => (
            <li key={i} className="min-w-0">
              <button
                type="button"
                aria-pressed={!off.has(i)}
                title={`${s.label}\nClick to show it alone; Ctrl or Shift-click to show or hide it`}
                onClick={(e) => setHidden({ shape, set: toggle(off, i, series.length, e.ctrlKey || e.metaKey || e.shiftKey) })}
                onMouseEnter={() => plot.current?.setSeries(i + 1, { focus: true })}
                onMouseLeave={() => plot.current?.setSeries(null as unknown as number, { focus: false })}
                className={`flex max-w-64 items-center gap-1.5 rounded px-1.5 py-0.5 hover:bg-panel-2 ${off.has(i) ? "text-muted/60" : "text-muted hover:text-fg"}`}
              >
                <span
                  className="inline-block h-0.5 w-3 shrink-0 rounded-full"
                  style={{ background: off.has(i) ? "currentColor" : palette[i % palette.length] }}
                />
                <span className={`truncate ${off.has(i) ? "line-through" : ""}`}>{s.label}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const NONE: ReadonlySet<number> = new Set();

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
