"use client";

import { useState, useCallback } from "react";
import type { FossilLocation } from "@/lib/genus-data";
import GenusFossilMap from "@/components/GenusFossilMap";
import GeologicTimeBar from "@/components/GeologicTimeBar";

interface GenusFossilSectionProps {
  locations: FossilLocation[];
  genusName: string;
  activePeriods?: string[];
  regions: {
    shown: [string, number][];
    hiddenRegions: number;
    totalOccurrences: number;
  } | null;
  initialHighlightMa?: number | undefined;
}

/** Compact "78–69 Ma" span across the mapped bubbles, when ages are present. */
function ageSpanMa(locations: FossilLocation[]): string | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (const loc of locations) {
    const a = loc.minMa ?? loc.maxMa;
    const b = loc.maxMa ?? loc.minMa;
    if (a === undefined || b === undefined) continue;
    lo = Math.min(lo, a, b);
    hi = Math.max(hi, a, b);
  }
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return null;
  const fmt = (ma: number) => (ma >= 10 ? String(Math.round(ma)) : String(Math.round(ma * 10) / 10));
  return fmt(hi) === fmt(lo) ? `${fmt(lo)} Ma` : `${fmt(hi)}–${fmt(lo)} Ma`;
}

export default function GenusFossilSection({
  locations,
  genusName,
  activePeriods,
  regions,
  initialHighlightMa,
}: GenusFossilSectionProps) {
  // Highlight state shared between the map and the geologic time bar.
  const [highlightMa, setHighlightMa] = useState<number | undefined>(initialHighlightMa);
  const [highlightAgeRange, setHighlightAgeRange] = useState<[number, number] | undefined>(
    initialHighlightMa !== undefined ? [initialHighlightMa, initialHighlightMa] : undefined
  );

  // Hovering a map marker -> light up the matching point on the time scale.
  const handleMarkerHover = useCallback(
    (info?: { ma?: number; period?: string; location?: FossilLocation }) => {
      setHighlightMa(info?.ma);
      setHighlightAgeRange(undefined);
    },
    []
  );

  // Clicking a map marker -> drive the time bar to that fossil find.
  const handleMarkerClick = useCallback(
    (info?: { ma?: number; period?: string; location?: FossilLocation }) => {
      if (info?.ma === undefined) return;
      setHighlightMa(info.ma);
      const loc = info.location;
      const lo = loc?.minMa ?? loc?.maxMa;
      const hi = loc?.maxMa ?? loc?.minMa;
      setHighlightAgeRange(lo !== undefined && hi !== undefined ? [lo, hi] : [info.ma, info.ma]);
    },
    []
  );

  // Hovering / clicking a period/epoch/age bar -> highlight map markers in that age range.
  const handleHighlightAge = useCallback((range?: [number, number]) => {
    setHighlightAgeRange(range);
    setHighlightMa(range ? (range[0] + range[1]) / 2 : undefined);
  }, []);

  const occurrences =
    regions?.totalOccurrences ?? locations.reduce((n, loc) => n + (loc.count ?? 1), 0);
  const regionCount = regions ? regions.shown.length + regions.hiddenRegions : 0;
  const span = ageSpanMa(locations);

  const stats: { label: string; value: string }[] = [
    { label: "Occurrences", value: occurrences.toLocaleString("en-US") },
    { label: "Mapped clusters", value: locations.length.toLocaleString("en-US") },
  ];
  if (regionCount > 0) {
    stats.push({ label: "Regions", value: regionCount.toLocaleString("en-US") });
  }
  if (span) stats.push({ label: "Age span", value: span });

  return (
    <section className="genus-fossil-section" aria-labelledby="fossil-heading">
      <div className="genus-section-head">
        <p className="genus-eyebrow">Distribution</p>
        <h2 id="fossil-heading">Where fossils have been found</h2>
        <p className="genus-fossil-note">
          Occurrence localities from the{" "}
          <a
            href={`https://paleobiodb.org/navigator/#taxa=${encodeURIComponent(genusName)}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Paleobiology Database
          </a>
          .
        </p>
      </div>

      <dl className="genus-stats">
        {stats.map((s) => (
          <div key={s.label} className="genus-stat">
            <dt>{s.label}</dt>
            <dd>
              <span className="genus-stat-value">{s.value}</span>
            </dd>
          </div>
        ))}
      </dl>

      {/* Interactive Map */}
      <GenusFossilMap
        locations={locations}
        genusName={genusName}
        highlightAgeRange={highlightAgeRange}
        onMarkerHover={handleMarkerHover}
        onMarkerClick={handleMarkerClick}
      />

      {/* Geologic Time Scale (periods derived from the locations) */}
      <GeologicTimeBar
        locations={locations}
        periods={activePeriods}
        highlightMa={highlightMa}
        onHighlightAge={handleHighlightAge}
      />

      {regions && regions.shown.length > 0 && (
        <div className="genus-regions">
          <h3 className="genus-regions-title">Most reported regions</h3>
          <ul className="genus-fossil-list">
            {regions.shown.map(([region, count]) => (
              <li key={region}>
                <span className="genus-region-name">{region}</span>
                {count > 1 && (
                  <span
                    className="genus-region-count"
                    aria-label={`${count} occurrences`}
                  >
                    {count}
                  </span>
                )}
              </li>
            ))}
            {regions.hiddenRegions > 0 && (
              <li className="genus-fossil-more">
                +{regions.hiddenRegions} more{" "}
                {regions.hiddenRegions === 1 ? "region" : "regions"} on the map
              </li>
            )}
          </ul>
        </div>
      )}
    </section>
  );
}
