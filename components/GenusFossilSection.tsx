"use client";

import { useState, useCallback } from "react";
import type { FossilLocation } from "@/lib/genus-data";
import { summarizeCountryTotals, summarizeRegionBars } from "@/lib/genus-fossil";
import GenusFossilMap from "@/components/GenusFossilMap";
import GeologicTimeBar from "@/components/GeologicTimeBar";

interface GenusFossilSectionProps {
  locations: FossilLocation[];
  genusName: string;
  initialHighlightMa?: number;
}

/**
 * Fossil Atlas section: interactive distribution map, occurrence/region
 * breakdown and the compact stage timeline. Shared highlight state keeps the
 * map and timeline tied together.
 */
export default function GenusFossilSection({
  locations,
  genusName,
  initialHighlightMa,
}: GenusFossilSectionProps) {
  const [highlightMa, setHighlightMa] = useState<number | undefined>(initialHighlightMa);
  const [highlightAgeRange, setHighlightAgeRange] = useState<[number, number] | undefined>(
    initialHighlightMa !== undefined
      ? [initialHighlightMa - 0.05, initialHighlightMa + 0.05]
      : undefined,
  );

  // Hovering a map marker -> light up the matching point on the time scale.
  const handleMarkerHover = useCallback(
    (info?: { ma?: number; period?: string; location?: FossilLocation }) => {
      setHighlightMa(info?.ma);
      setHighlightAgeRange(undefined);
    },
    [],
  );

  // Clicking a map marker -> drive the time bar to that fossil find.
  const handleMarkerClick = useCallback(
    (info?: { ma?: number; period?: string; location?: FossilLocation }) => {
      if (info?.ma === undefined) return;
      setHighlightMa(info.ma);
      const loc = info.location;
      const lo = loc?.minMa ?? loc?.maxMa;
      const hi = loc?.maxMa ?? loc?.minMa;
      setHighlightAgeRange(
        lo !== undefined && hi !== undefined ? [lo, hi] : [info.ma, info.ma],
      );
    },
    [],
  );

  // Hovering / clicking a stage band or timeline marker -> highlight map markers.
  const handleHighlightAge = useCallback((range?: [number, number]) => {
    setHighlightAgeRange(range);
    setHighlightMa(range ? (range[0] + range[1]) / 2 : undefined);
  }, []);

  const bars = summarizeRegionBars(locations);
  const countries = summarizeCountryTotals(locations);
  const scopeLabel = countries
    .slice(0, 3)
    .map((c) => c.country)
    .join(" · ");
  const localityCount = locations.length;
  const totalOccurrences = bars.totalOccurrences;

  return (
    <section className="genus-atlas" aria-labelledby="fossil-heading">
      <div className="genus-shell">
        <div className="genus-kicker-row">
          <span className="genus-kicker">02 / Fossil atlas</span>
          {scopeLabel && <span className="genus-kicker genus-kicker--end">{scopeLabel}</span>}
        </div>

        <div className="genus-atlas-title">
          <h2 id="fossil-heading" className="genus-section-title">
            Where fossils have been found
          </h2>
          <p className="genus-atlas-desc">
            Modern find locations, grouped by the ages recorded in the source dataset.
          </p>
        </div>

        <div className="genus-atlas-grid">
          <figure className="genus-atlas-figure">
            <GenusFossilMap
              locations={locations}
              genusName={genusName}
              highlightAgeRange={highlightAgeRange}
              onMarkerHover={handleMarkerHover}
              onMarkerClick={handleMarkerClick}
            />
            <figcaption className="genus-atlas-caption">
              <span className="genus-fig-label">Fig. 01 / Reported localities</span>
              <span>Larger marks indicate more records at one locality.</span>
            </figcaption>
          </figure>

          <aside className="genus-atlas-stats" aria-label="Fossil occurrence summary">
            <div className="genus-atlas-count">
              <span className="genus-atlas-number">
                {totalOccurrences.toLocaleString("en-US")}
              </span>
              <span className="genus-atlas-count-meta">
                <strong>
                  {totalOccurrences === 1 ? "reported occurrence" : "reported occurrences"}
                </strong>
                <span>
                  {localityCount.toLocaleString("en-US")} mapped{" "}
                  {localityCount === 1 ? "locality" : "localities"}
                </span>
              </span>
            </div>

            {bars.rows.length > 0 && (
              <ul className="genus-region-bars">
                {bars.rows.map((row) => (
                  <li key={`${row.name}-${row.country}`}>
                    <span className="genus-region-name">{row.name}</span>
                    <span className="genus-region-code">{row.code}</span>
                    <span className="genus-region-track" aria-hidden="true">
                      <span
                        className="genus-region-fill"
                        style={{
                          width: `${Math.max(7, Math.round((row.count / Math.max(bars.max, 1)) * 100))}%`,
                        }}
                      />
                    </span>
                    <span className="genus-region-count">
                      {row.count.toLocaleString("en-US")}
                    </span>
                  </li>
                ))}
              </ul>
            )}

            {bars.hidden > 0 && (
              <p className="genus-regions-more">
                +{bars.hidden} more {bars.hidden === 1 ? "region" : "regions"} on the map
              </p>
            )}
          </aside>
        </div>

        <div className="genus-atlas-time">
          <div className="genus-atlas-time-head">
            <h3 className="genus-atlas-subtitle">Geologic time of fossil occurrences</h3>
            <span className="genus-kicker">Ma = million years ago</span>
          </div>
          <GeologicTimeBar
            locations={locations}
            highlightMa={highlightMa}
            onHighlightAge={handleHighlightAge}
          />
        </div>

        <div className="genus-atlas-foot">
          <a
            href={`https://paleobiodb.org/navigator/#taxa=${encodeURIComponent(genusName)}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Paleobiology Database ↗
          </a>
          <span>Basemap: Natural Earth</span>
        </div>
      </div>
    </section>
  );
}
