import { cn } from "@/lib/utils";

const WIDTH = 180;
const HEIGHT = 32;
const TOP = 4;
const BOTTOM = 28;

/**
 * Tiny trend line for a stat card (inline SVG, no chart library). Values are
 * spread over the full width in order; `null` days (no data yet) leave a gap,
 * so a short history only draws on the right. The stroke uses currentColor:
 * set the color with a text-* class.
 */
export function Sparkline({
  values,
  label,
  className,
}: {
  values: ReadonlyArray<number | null>;
  /** Accessible summary, e.g. "In pipeline, Nov 1 to 23: from 8 to 9". */
  label: string;
  className?: string;
}) {
  const known = values.filter((value): value is number => value !== null);
  const count = values.length;
  const min = known.length ? Math.min(...known) : 0;
  const max = known.length ? Math.max(...known) : 0;
  const span = max - min;
  const x = (index: number) => (count <= 1 ? WIDTH : (index * WIDTH) / (count - 1));
  const y = (value: number) =>
    span === 0 ? (TOP + BOTTOM) / 2 : BOTTOM - ((value - min) / span) * (BOTTOM - TOP);

  // Consecutive known points form one segment.
  const segments: Array<Array<[number, number]>> = [];
  let current: Array<[number, number]> = [];
  values.forEach((value, index) => {
    if (value === null) {
      if (current.length) segments.push(current);
      current = [];
    } else {
      current.push([x(index), y(value)]);
    }
  });
  if (current.length) segments.push(current);

  let lastIndex = -1;
  values.forEach((value, index) => {
    if (value !== null) lastIndex = index;
  });
  const lastValue = lastIndex >= 0 ? values[lastIndex] : null;

  return (
    <div role="img" aria-label={label} className={cn("relative h-8 w-full", className)}>
      <svg
        aria-hidden="true"
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        preserveAspectRatio="none"
        className="absolute inset-0 h-full w-full overflow-visible"
      >
        {segments.map((points, index) => {
          const line = points.map(([px, py]) => `${px.toFixed(1)},${py.toFixed(1)}`).join(" ");
          const first = points[0];
          const last = points[points.length - 1];
          if (!first || !last) return null;
          if (points.length === 1) return null;
          return (
            <g key={index}>
              <polygon
                points={`${first[0].toFixed(1)},${HEIGHT} ${line} ${last[0].toFixed(1)},${HEIGHT}`}
                fill="currentColor"
                fillOpacity={0.08}
              />
              <polyline
                points={line}
                fill="none"
                stroke="currentColor"
                strokeWidth={1.75}
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            </g>
          );
        })}
      </svg>
      {lastValue !== null && lastValue !== undefined && (
        // Drawn in HTML so it stays round while the SVG stretches.
        <span
          aria-hidden="true"
          className="absolute size-[5px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-current"
          style={{
            left: `${(x(lastIndex) / WIDTH) * 100}%`,
            top: `${(y(lastValue) / HEIGHT) * 100}%`,
          }}
        />
      )}
    </div>
  );
}
