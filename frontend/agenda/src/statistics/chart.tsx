import { useEffect, useRef, useState } from "react";
import Chart from "chart.js/auto";
import type { ChartDataset } from "chart.js";
import type { components } from "../api.generated";
import type { StructuredResult } from "./data";

type Kind = "bar" | "line" | "doughnut";
type Row = Pick<components["schemas"]["QueryRow"], "keys" | "labels" | "value" | "comparison_value">;
const palette = ["#7650c5", "#2174a8", "#16826a", "#a95716", "#bb466c", "#655bc0"];
const ghost = { backgroundColor: "rgba(128, 138, 156, .30)", borderColor: "#7b8597", borderWidth: 2, borderDash: [5, 4] };

export function ReportChart({ rows, title, kind, baseline, twoDimensions, inspect }: {
  rows: Row[]; title: string; kind: string; baseline?: string | null; twoDimensions?: boolean;
  inspect?: (row: Row) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  const stackRequested = kind === "stacked_bar" && twoDimensions;
  const collision = stackRequested && new Set(rows.map(row => JSON.stringify(row.keys))).size !== rows.length;
  const stacked = Boolean(stackRequested && !collision);
  useEffect(() => {
    if (!rows.length || !canvas.current) return;
    const element = canvas.current;
    const type: Kind = kind === "doughnut" || kind === "line" ? kind : "bar";
    const ghostLabel = type === "doughnut" ? null : baseline;
    let labels = rows.map((row, index) => row.labels.join(" / ") + (collision ? ` — row ${index + 1}` : ""));
    const datasets: ChartDataset<Kind, (number | null)[]>[] = [];
    const hitRows: (Row | undefined)[][] = [];
    const color = (index: number) => palette[index % palette.length];
    function append(label: string, values: (Row | undefined)[], index: number) {
      datasets.push({ label, data: values.map(row => row?.value ?? null), backgroundColor: type === "doughnut" ? rows.map((_, i) => color(i)) : color(index),
        borderColor: color(index), pointRadius: type === "line" ? 3 : undefined, stack: stacked ? "primary" : undefined });
      hitRows.push(values);
      if (ghostLabel) {
        datasets.push({ label: stacked ? `${label} — ${ghostLabel}` : ghostLabel, data: values.map(row => row?.comparison_value ?? null),
          ...ghost, stack: stacked ? "baseline" : undefined });
        hitRows.push(values);
      }
    }
    if (stacked) {
      const primary = new Map<string, string>();
      const series = new Map<string, { label: string; cells: Map<string, Row> }>();
      for (const row of rows) {
        const [group, seriesKey] = row.keys;
        if (!primary.has(group)) primary.set(group, row.labels[0]);
        if (!series.has(seriesKey)) series.set(seriesKey, { label: row.labels[1], cells: new Map() });
        series.get(seriesKey)!.cells.set(group, row);
      }
      labels = [...primary.values()];
      [...series.values()].forEach(({ label, cells }, index) => append(label, [...primary.keys()].map(key => cells.get(key)), index));
    } else append(title, rows, 0);

    let chart: Chart<Kind, (number | null)[], string> | undefined;
    const wideCanvas = window.matchMedia("(min-width: 60rem)");
    const legendPosition = () => type === "doughnut" && wideCanvas.matches ? "right" : "top";
    const tones = () => {
      const style = getComputedStyle(element);
      return { text: style.color, grid: style.getPropertyValue("--statistics-line").trim() || "#949ba8" };
    };
    const { text, grid } = tones();
    try {
      chart = new Chart<Kind, (number | null)[], string>(element, {
        type, data: { labels, datasets },
        options: {
          responsive: true, maintainAspectRatio: false, animation: false,
          plugins: { legend: {
            display: Boolean(type === "doughnut" || ghostLabel || stacked),
            position: legendPosition(),
            labels: { color: text, boxWidth: 12 },
          } },
          scales: type === "doughnut" ? undefined : {
            x: { stacked, ticks: { color: text, maxRotation: 35 }, grid: { color: grid } },
            y: { stacked, ticks: { color: text }, grid: { color: grid }, beginAtZero: true },
          },
          onClick: inspect ? (_event, points) => {
            const point = points[0];
            const row = point && hitRows[point.datasetIndex]?.[point.index];
            if (row) inspect(row);
          } : undefined,
        },
      });
      setFailed(false);
    } catch {
      Chart.getChart(element)?.destroy();
      setFailed(true);
    }
    const syncAppearance = () => {
      if (!chart) return;
      const { text, grid } = tones();
      const legend = chart.options.plugins?.legend?.labels;
      if (legend) legend.color = text;
      for (const scale of Object.values(chart.options.scales ?? {})) {
        if (scale?.ticks) scale.ticks.color = text;
        if (scale?.grid) scale.grid.color = grid;
      }
      chart.update("none");
    };
    const syncLegend = () => {
      const legend = chart?.options.plugins?.legend;
      if (!legend || !chart) return;
      legend.position = legendPosition();
      chart.update("none");
    };
    if (type === "doughnut") wideCanvas.addEventListener("change", syncLegend);
    document.addEventListener("timetrace:appearance", syncAppearance);
    return () => {
      chart?.destroy();
      wideCanvas.removeEventListener("change", syncLegend);
      document.removeEventListener("timetrace:appearance", syncAppearance);
    };
  }, [rows, title, kind, baseline, stacked, collision, inspect]);

  if (!rows.length) return <p>No data</p>;
  return <>
    {collision && <p>Repeated group keys: showing each result row as separate bars instead of stacking. Values are unchanged.</p>}
    <div className="statistics-chart" hidden={failed}><canvas ref={canvas} role="img" aria-label={`${title} chart. Values are available under Details.`} /></div>
    {failed && <p role="status">Could not display this chart. Its values are still available under Details.</p>}
  </>;
}

export function measureUnit(result: StructuredResult) {
  return result.columns.find(column => column.kind === "measure")?.unit;
}
