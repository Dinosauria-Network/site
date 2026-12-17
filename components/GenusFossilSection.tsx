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

  const totalOccurrences =
    regions?.totalOccurrences ?? locations.reduce((n, loc) => n + (loc.count ?? 1), 0);

  return (
    <div className="genus-fossil-section">
      <h2 id="fossil-heading" className="genus-heading">
        Where fossils have been found
      </h2>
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
          <h3 className="genus-subheading">Most reported regions</h3>
          <p className="genus-regions-summary">
            {totalOccurrences.toLocaleString("en-US")}{" "}
            {totalOccurrences === 1 ? "occurrence" : "occurrences"} in the database, most reported
            from:
          </p>
          <ul className="genus-region-list">
            {regions.shown.map(([region, count]) => (
              <li key={region}>
                <span className="genus-region-name">{region}</span>
                <span className="genus-region-leader" aria-hidden="true" />
                <span
                  className="genus-region-count"
                  aria-label={`${count} ${count === 1 ? "occurrence" : "occurrences"}`}
                >
                  {count.toLocaleString("en-US")}
                </span>
              </li>
            ))}
          </ul>
          {regions.hiddenRegions > 0 && (
            <p className="genus-regions-more">
              +{regions.hiddenRegions} more {regions.hiddenRegions === 1 ? "region" : "regions"} on
              the map
            </p>
          )}
        </div>
      )}
    </div>
  );
}
