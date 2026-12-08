// Small dependency-free SVG charts (bars and line) sized to their container.
import { useElementSize } from "@mantine/hooks";
import { useState } from "react";
import { fmtCompact, fmtDay, fmtNum } from "../lib/format";

export interface Point {
  /** ISO date (YYYY-MM-DD). */
  date: string;
  value: number | null;
}

interface ChartProps {
  data: Point[];
  height?: number;
  color?: string;
  kind?: "bar" | "line";
  /** Accessible label of the chart. */
  label: string;
}

const PAD = { top: 10, right: 8, bottom: 22, left: 40 };

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return step * p;
}

export function Chart({ data, height = 168, color = "var(--accent)", kind = "bar", label }: ChartProps) {
  const { ref, width } = useElementSize();
  const [hover, setHover] = useState<number | null>(null);
  const values = data.map((d) => d.value ?? 0);
  const max = niceMax(Math.max(0, ...values));
  const w = Math.max(0, width - PAD.left - PAD.right);
  const h = height - PAD.top - PAD.bottom;
  const n = data.length;
  const step = n > 0 ? w / n : 0;
  const x = (i: number) => PAD.left + i * step + step / 2;
  const y = (v: number) => PAD.top + h - (v / max) * h;
  const ticks = [0, max / 2, max];
  const labelEvery = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(w / 56))));
  const hovered = hover !== null ? data[hover] : null;

  const linePath = data
    .map((d, i) => (d.value === null ? null : `${x(i).toFixed(1)},${y(d.value).toFixed(1)}`))
    .filter(Boolean)
    .join(" L");

  return (
    <div ref={ref} className="chart" style={{ height }}>
      {width > 0 && (
        <svg width={width} height={height} role="img" aria-label={label} onMouseLeave={() => setHover(null)}>
          {ticks.map((tv) => (
            <g key={tv}>
              <line x1={PAD.left} x2={width - PAD.right} y1={y(tv)} y2={y(tv)} className="chart-grid" />
              <text x={PAD.left - 6} y={y(tv) + 3.5} textAnchor="end" className="chart-axis">
                {fmtCompact(tv)}
              </text>
            </g>
          ))}
          {data.map((d, i) =>
            i % labelEvery === 0 ? (
              <text key={d.date} x={x(i)} y={height - 6} textAnchor="middle" className="chart-axis">
                {fmtDay(d.date)}
              </text>
            ) : null,
          )}
          {kind === "bar" &&
            data.map((d, i) => {
              const v = d.value ?? 0;
              const bw = Math.max(1, Math.min(18, step * 0.68));
              return (
                <rect
                  key={d.date}
                  x={x(i) - bw / 2}
                  y={y(v)}
                  width={bw}
                  height={Math.max(0, PAD.top + h - y(v))}
                  rx={Math.min(3, bw / 2)}
                  fill={color}
                  opacity={hover === null || hover === i ? 1 : 0.45}
                />
              );
            })}
          {kind === "line" && linePath && (
            <>
              <path
                d={`M${x(0)},${PAD.top + h} L${linePath} L${x(n - 1)},${PAD.top + h} Z`}
                fill={color}
                opacity={0.12}
              />
              <path d={`M${linePath}`} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              {hover !== null && data[hover].value !== null && (
                <circle cx={x(hover)} cy={y(data[hover].value ?? 0)} r={4} fill={color} stroke="var(--pane)" strokeWidth={2} />
              )}
            </>
          )}
          {/* Hover targets: one column per day. */}
          {data.map((d, i) => (
            <rect
              key={`h${d.date}`}
              x={PAD.left + i * step}
              y={PAD.top}
              width={step}
              height={h}
              fill="transparent"
              onMouseEnter={() => setHover(i)}
            />
          ))}
        </svg>
      )}
      {hovered && hover !== null && (
        <div
          className="chart-tip"
          style={{ left: Math.min(Math.max(x(hover), 50), width - 50), top: 0 }}
        >
          <b>{fmtNum(hovered.value)}</b>
          <span>{fmtDay(hovered.date)}</span>
        </div>
      )}
    </div>
  );
}
