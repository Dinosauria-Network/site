import React from "react";
import type { FossilLocation } from "@/lib/genus-data";
import type { FossilTimeScale } from "@/lib/genus-fossil";
import { buildFossilTimeScale, formatMa, markerShapePath } from "@/lib/genus-fossil";

interface GeologicTimeBarProps {
  locations: FossilLocation[];
  highlightMa?: number | undefined;
  onHighlightAge?: (range?: [number, number] | undefined) => void;
  /** Unused legacy prop kept so callers can keep passing it harmlessly. */
  periods?: string[] | undefined;
}

const VIEW_W = 1000;
const BAND_Y = 10;
const BAND_H = 26;
const MARKER_Y = 66;
const AXIS_Y = 112;
const TICK_LABEL_Y = 130;
const VIEW_H = 144;
const EXACT_AGE_TOLERANCE = 0.06;

function bandLabelX(x: number): number {
  return Math.min(Math.max(x, 1), VIEW_W - 1);
}

function rangeForAge(ma: number): [number, number] {
  return [ma - 0.05, ma + 0.05];
}

/**
 * Compact stage timeline for the fossil atlas.
 *
 * Shows the stages that hold mapped occurrences (oldest left → youngest
 * right), one marker per rounded occurrence age in the same brand colour and
 * shape used on the map, and the stage-boundary ticks beneath. Hovering or
 * clicking a marker or stage band highlights the matching map markers via
 * `onHighlightAge`; `highlightMa` (driven by map hover/click) highlights the
 * matching marker or stage here.
 */
export default function GeologicTimeBar({
  locations,
  highlightMa,
  onHighlightAge,
}: GeologicTimeBarProps) {
  const scale: FossilTimeScale | null = buildFossilTimeScale(locations);
  if (!scale) return null;

  const span = scale.start - scale.end;
  const xFor = (ma: number) => ((scale.start - ma) / span) * VIEW_W;

  const activeGroup =
    highlightMa === undefined
      ? undefined
      : scale.groups.find((g) => Math.abs(g.ma - highlightMa) <= EXACT_AGE_TOLERANCE);
  const activeBand =
    highlightMa === undefined
      ? undefined
      : scale.bands.find(
          (b) => highlightMa <= b.start + 1e-6 && highlightMa >= b.end - 1e-6,
        );

  // Thin the boundary labels when the window holds many narrow stages so the
  // axis stays legible; first and last (window bounds) always remain.
  const tickX = (ma: number) => xFor(ma);
  const tickLabelAnchor = (index: number) =>
    index === 0 ? "start" : index === scale.ticks.length - 1 ? "end" : "middle";
  const visibleTicks = scale.ticks.filter((tick, index) => {
    if (index === 0 || index === scale.ticks.length - 1) return true;
    const x = tickX(tick.ma);
    const prev = tickX(scale.ticks[index - 1].ma);
    const next = tickX(scale.ticks[index + 1].ma);
    const first = tickX(scale.ticks[0].ma);
    const last = tickX(scale.ticks[scale.ticks.length - 1].ma);
    return x - prev >= 78 && next - x >= 78 && x - first >= 60 && last - x >= 60;
  });

  const handleKey = (
    e: React.KeyboardEvent<SVGGElement | SVGRectElement>,
    range: [number, number],
  ) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onHighlightAge?.(range);
    }
    if (e.key === "Escape") {
      onHighlightAge?.(undefined);
    }
  };

  return (
    <div className="genus-timeline-panel">
      <svg
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        className="genus-timeline-svg"
        role="group"
        aria-label={`Geologic time of fossil occurrences, ${formatMa(scale.start)} to ${formatMa(scale.end)} million years ago`}
      >
        {/* Stage bands, oldest (left) to youngest (right). */}
        {scale.bands.map((band, index) => {
          const x0 = xFor(band.start);
          const x1 = xFor(band.end);
          const width = Math.max(1, x1 - x0);
          const isActive = activeBand?.name === band.name && activeBand?.start === band.start;
          const labelFits = width > band.name.length * 6.6 + 18;
          return (
            <g key={`${band.name}-${band.start}`}>
              <rect
                x={x0}
                y={BAND_Y}
                width={width}
                height={BAND_H}
                fill={index % 2 === 0 ? "#e7e6e3" : "#f1ecdf"}
                stroke={isActive ? "#8f3f2a" : "transparent"}
                strokeWidth={isActive ? 1.5 : 0}
                tabIndex={0}
                role="button"
                aria-label={`Highlight the ${band.name} stage (${formatMa(band.start)}–${formatMa(band.end)} Ma)`}
                style={{ cursor: "pointer", outline: "none" }}
                onMouseEnter={() => onHighlightAge?.([band.start, band.end])}
                onMouseLeave={() => onHighlightAge?.(undefined)}
                onClick={() => onHighlightAge?.([band.start, band.end])}
                onKeyDown={(e) => handleKey(e, [band.start, band.end])}
              />
              {labelFits && (
                <text
                  x={bandLabelX(x0 + 9)}
                  y={BAND_Y + BAND_H / 2 + 4}
                  fontSize={11}
                  fontWeight={600}
                  fill="#1a1612"
                  style={{ pointerEvents: "none", fontFamily: "inherit" }}
                >
                  {band.name}
                </text>
              )}
            </g>
          );
        })}

        {/* Stems and age-group markers, tied to the shapes/colours on the map. */}
        {scale.groups.map((group) => {
          const x = xFor(group.ma);
          const isActive = activeGroup?.ma === group.ma;
          const label = `${group.label} · ${group.count} ${group.count === 1 ? "record" : "records"}`;
          const placeLabelLeft = x > VIEW_W - 170;
          const labelX = placeLabelLeft ? x - 13 : x + 13;
          return (
            <g
              key={group.ma}
              className="genus-timeline-group"
              tabIndex={0}
              role="button"
              aria-label={`${label} (${group.localities} ${group.localities === 1 ? "locality" : "localities"})`}
              style={{ cursor: "pointer", outline: "none" }}
              onMouseEnter={() => onHighlightAge?.(rangeForAge(group.ma))}
              onMouseLeave={() => onHighlightAge?.(undefined)}
              onClick={() => onHighlightAge?.(rangeForAge(group.ma))}
              onKeyDown={(e) => handleKey(e, rangeForAge(group.ma))}
            >
              <line
                x1={x}
                x2={x}
                y1={MARKER_Y + 9}
                y2={AXIS_Y}
                stroke="#b8b0a0"
                strokeWidth={1}
              />
              <circle cx={x} cy={MARKER_Y} r={14} fill="transparent" />
              <path
                d={markerShapePath(group.shape)}
                transform={`translate(${x} ${MARKER_Y}) scale(6.2)`}
                fill={group.color}
                stroke={isActive ? "#8f3f2a" : "#1a1612"}
                strokeWidth={isActive ? 2.2 : 1}
                vectorEffect="non-scaling-stroke"
              />
              <text
                x={labelX}
                y={MARKER_Y + 4}
                textAnchor={placeLabelLeft ? "end" : "start"}
                fontSize={11.5}
                fontWeight={600}
                fill={group.color}
                style={{ fontFamily: "inherit" }}
              >
                {label}
              </text>
            </g>
          );
        })}

        {/* Boundary axis. */}
        <line
          x1={0}
          x2={VIEW_W}
          y1={AXIS_Y}
          y2={AXIS_Y}
          stroke="#6b6257"
          strokeWidth={1}
        />
        {scale.ticks.map((tick) => (
          <line
            key={`tick-${tick.ma}`}
            x1={tickX(tick.ma)}
            x2={tickX(tick.ma)}
            y1={AXIS_Y}
            y2={AXIS_Y + 5}
            stroke="#6b6257"
            strokeWidth={1}
          />
        ))}
        {visibleTicks.map((tick) => {
          const index = scale.ticks.indexOf(tick);
          return (
            <text
              key={`label-${tick.ma}`}
              x={tickX(tick.ma)}
              y={TICK_LABEL_Y}
              textAnchor={tickLabelAnchor(index)}
              fontSize={10.5}
              fill="#6b6257"
            >
              {tick.label}
            </text>
          );
        })}
      </svg>

      <div className="genus-timeline-foot">
        <p className="genus-timeline-tip">
          Match the shapes and colors on the timeline to the plotted localities.
        </p>
        <p className="genus-timeline-source">
          Ages and identifications follow the source records.
        </p>
      </div>
    </div>
  );
}
