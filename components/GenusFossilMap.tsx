"use client";

import { useEffect, useRef, useState } from "react";
import type { FossilLocation } from "@/lib/genus-data";
import {
  buildAgeGroups,
  markerShapePath,
  markerStyleForLocation,
} from "@/lib/genus-fossil";

const MAP_INK = "#1a1612";
const MAP_ACCENT = "#8f3f2a";
const MAP_BORDER = "#b8b6ad";
const MAP_LAND = "#e7e6e3";
const MAP_OCEAN = "#f8f5ec";

interface GenusFossilMapProps {
  locations: FossilLocation[];
  genusName: string;
  highlightAgeRange?: [number, number] | undefined;
  onMarkerHover?: (info?: { ma?: number; period?: string; location?: FossilLocation }) => void;
  onMarkerClick?: (info?: { ma?: number; period?: string; location?: FossilLocation }) => void;
}

// Bundled low-res atlas for instant first paint. Failed loads are dropped from
// the cache slot so a later mount can retry instead of pinning a dead promise.
let atlas110Promise: Promise<any> | null = null;
function loadAtlas110(): Promise<any> {
  if (!atlas110Promise) {
    atlas110Promise = import("@/lib/data/world-110m.json")
      .then((m: any) => m.default ?? m)
      .catch((e: unknown) => {
        atlas110Promise = null;
        throw e;
      });
  }
  return atlas110Promise;
}

// Global 50m admin-1 (state/province) borders fetched on demand. Retries on next call after failure.
let admin50Promise: Promise<any> | null = null;
function loadAdmin50(): Promise<any> {
  if (!admin50Promise) {
    admin50Promise = fetch("https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_1_states_provinces.geojson")
      .then((r) => {
        if (!r.ok) throw new Error(`admin-1 50m HTTP ${r.status}`);
        return r.json();
      })
      .catch((e: unknown) => {
        admin50Promise = null;
        throw e;
      });
  }
  return admin50Promise;
}

// 50m country outlines (more detailed than the bundled 110m atlas), fetched on
// demand and cached. Retries on next call after failure.
let countries50Promise: Promise<any> | null = null;
function loadCountries50(): Promise<any> {
  if (!countries50Promise) {
    countries50Promise = fetch("https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson")
      .then((r) => {
        if (!r.ok) throw new Error(`countries 50m HTTP ${r.status}`);
        return r.json();
      })
      .catch((e: unknown) => {
        countries50Promise = null;
        throw e;
      });
  }
  return countries50Promise;
}

// Per-country 10m admin-1 index (bounding boxes). Retries on next call after failure.
let admin10IndexPromise: Promise<Record<string, [number, number, number, number]>> | null = null;
function loadAdmin10Index(): Promise<Record<string, [number, number, number, number]>> {
  if (!admin10IndexPromise) {
    admin10IndexPromise = fetch("/data/admin1/index.json")
      .then((r) => {
        if (!r.ok) throw new Error(`admin1 index HTTP ${r.status}`);
        return r.json();
      })
      .catch((e: unknown) => {
        admin10IndexPromise = null;
        throw e;
      });
  }
  return admin10IndexPromise;
}

// Per-country 10m cache. Failed loads are dropped so the country retries later.
const admin10Cache: Record<string, Promise<any>> = {};
function loadCountry10(code: string): Promise<any> {
  if (!admin10Cache[code]) {
    admin10Cache[code] = fetch(`/data/admin1/${code}.json`)
      .then((r) => {
        if (!r.ok) throw new Error(`admin1 ${code} HTTP ${r.status}`);
        return r.json();
      })
      .catch((e: unknown) => {
        delete admin10Cache[code];
        throw e;
      });
  }
  return admin10Cache[code];
}

function escapeXml(s: string) {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

// Colour/shape markers whose age (midpoint Ma) falls inside the highlighted range.
function applyMarkerHighlight(markers: any, range?: [number, number]) {
  if (!markers) return;
  if (!range) {
    markers.transition().duration(200).attr("stroke", MAP_INK).attr("stroke-width", 1);
    return;
  }
  const [lo, hi] = range;
  const inRange = (d: any) => d.midMa !== undefined && d.midMa >= lo && d.midMa <= hi;
  markers
    .transition()
    .duration(200)
    .attr("stroke", (d: any) => (inRange(d) ? MAP_ACCENT : MAP_INK))
    .attr("stroke-width", (d: any) => (inRange(d) ? 2.5 : 1));
}

function visibleCountryCodes(
  projection: any,
  width: number,
  height: number,
  index: Record<string, [number, number, number, number]>,
  transform?: any,
  minScreenArea = 0
) {
  const corners = [[0, 0], [width, 0], [0, height], [width, height]];
  const lngs: number[] = [];
  const lats: number[] = [];
  for (const [sx, sy] of corners) {
    // Screen -> base projection coords, then base -> lon/lat.
    const [x, y] = transform ? transform.invert([sx, sy]) : [sx, sy];
    const inv = projection.invert([x, y]);
    if (inv) { lngs.push(inv[0]); lats.push(inv[1]); }
  }
  if (!lngs.length) return [];
  let minLng = Math.min(...lngs), maxLng = Math.max(...lngs);
  const minLat = Math.min(...lats), maxLat = Math.max(...lats);
  // Handle antimeridian wraparound.
  if (maxLng - minLng > 180) {
    // Viewport crosses the antimeridian; include all countries.
    return Object.keys(index);
  }
  const result: string[] = [];
  for (const [code, [cMinLng, cMinLat, cMaxLng, cMaxLat]] of Object.entries(index)) {
    if (cMaxLng < minLng || cMinLng > maxLng) continue;
    if (cMaxLat < minLat || cMinLat > maxLat) continue;
    // Skip countries whose projected screen area is too small to benefit
    // from (or even show) 10m detail at the current scale.
    if (minScreenArea > 0) {
      const pts = [
        [cMinLng, cMinLat], [cMaxLng, cMinLat],
        [cMaxLng, cMaxLat], [cMinLng, cMaxLat],
      ].map(([lng, lat]) => {
        const base = projection([lng, lat]);
        if (!base) return null;
        return transform ? transform.apply(base) : base;
      });
      if (pts.some((p) => !p)) continue;
      // Shoelace area.
      let area = 0;
      for (let i = 0; i < pts.length; i++) {
        const [x1, y1] = pts[i] as [number, number];
        const [x2, y2] = pts[(i + 1) % pts.length] as [number, number];
        area += x1 * y2 - x2 * y1;
      }
      area = Math.abs(area) / 2;
      if (area < minScreenArea) continue;
    }
    result.push(code);
  }
  return result;
}

/**
 * Client-only world map in the Natural Earth projection (d3.geoNaturalEarth1),
 * with one circle per fossil-find bubble. Supports pan and zoom via d3-zoom.
 * Sub-country borders: global 50m (on zoom >=2x), then per-country 10m
 * (on zoom >=4x, fetched in chunks for visible countries only).
 */
export default function GenusFossilMap({ locations, genusName, highlightAgeRange, onMarkerHover, onMarkerClick }: GenusFossilMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgHostRef = useRef<HTMLDivElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const tooltipPlaceRef = useRef<HTMLDivElement | null>(null);
  const tooltipCountRef = useRef<HTMLDivElement | null>(null);
  const tooltipTimeRef = useRef<HTMLDivElement | null>(null);
  const zoomRef = useRef<any>(null);
  const svgRef = useRef<any>(null);
  const markersRef = useRef<any>(null);
  const highlightRangeRef = useRef<[number, number] | undefined>(highlightAgeRange);
  const initialTransformRef = useRef<any>(null);
  const [scale, setScale] = useState(1);
  const [canZoomIn, setCanZoomIn] = useState(true);
  const [canZoomOut, setCanZoomOut] = useState(false);
  const [atResetView, setAtResetView] = useState(true);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let cancelled = false;
    let cleanupZoom: (() => void) | null = null;

    const build = async () => {
      if (svgHostRef.current) svgHostRef.current.innerHTML = "";
      setScale(1);

      try {
        const [d3geo, d3zoom, d3select, topo, atlas110] = await Promise.all([
          import("d3-geo"),
          import("d3-zoom"),
          import("d3-selection"),
          import("topojson-client"),
          loadAtlas110(),
        ]);
        if (cancelled || !svgHostRef.current) return;
        const node = svgHostRef.current;

        const width = Math.max(node.clientWidth || 640, 320);
        const height = Math.max(node.clientHeight || 380, 240);

        // Base projection always draws the whole world. The initial view is a
        // d3-zoom transform that fits the genus' fossil points, so zooming out
        // to k=1 reveals the entire globe (and reset returns to this fit).
        const projection = d3geo.geoNaturalEarth1();
        const path = d3geo.geoPath(projection);
        projection.fitExtent(
          [
            [0, 0],
            [width, height],
          ],
          { type: "Sphere" } as any
        );

        const pts = locations
          .map((l) => [l.lng, l.lat] as [number, number])
          .filter(([lng, lat]) => Number.isFinite(lng) && Number.isFinite(lat));

        let initialTransform = d3zoom.zoomIdentity;
        const projected = pts
          .map((p) => projection(p))
          .filter((p): p is [number, number] => Boolean(p));
        if (projected.length) {
          const xs = projected.map((p) => p[0]);
          const ys = projected.map((p) => p[1]);
          const minX = Math.min(...xs);
          const maxX = Math.max(...xs);
          const minY = Math.min(...ys);
          const maxY = Math.max(...ys);
          const pad = 40;
          const bboxW = Math.max(maxX - minX, 0.001);
          const bboxH = Math.max(maxY - minY, 0.001);
          let k = Math.min((width - 2 * pad) / bboxW, (height - 2 * pad) / bboxH);
          k = Math.max(1, Math.min(8, k));
          const cx = (minX + maxX) / 2;
          const cy = (minY + maxY) / 2;
          const tx = width / 2 - cx * k;
          const ty = height / 2 - cy * k;
          initialTransform = d3zoom.zoomIdentity.translate(tx, ty).scale(k);
        }
        initialTransformRef.current = initialTransform;

        const svg = d3select.select(node).append("svg")
          .attr("viewBox", `0 0 ${width} ${height}`)
          .attr("width", "100%")
          .attr("height", "100%")
          .attr("role", "img")
          .attr("tabindex", "0")
          .attr("aria-label", `Map of fossil find locations for ${genusName}`)
          .attr("aria-describedby", "genus-fossil-map-hint")
          .style("background", MAP_OCEAN)
          .style("font-family", 'system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif')
          .style("touch-action", "none")
          .style("outline", "none");

        const zoomLayer = svg.append("g").attr("class", "zoom-layer");

        // Sphere outline (ocean).
        zoomLayer.append("path")
          .attr("d", path({ type: "Sphere" } as any) || "")
          .attr("fill", MAP_OCEAN)
          .attr("stroke", MAP_BORDER)
          .attr("stroke-width", 0.8)
          .attr("vector-effect", "non-scaling-stroke");

        // Graticule (latitude/longitude lines), under the land.
        zoomLayer.append("path")
          .datum(d3geo.geoGraticule10())
          .attr("fill", "none")
          .attr("stroke", "#d5cfc0")
          .attr("stroke-width", 0.5)
          .attr("vector-effect", "non-scaling-stroke");

        // Countries.
        zoomLayer.selectAll("path.country")
          .data((topo as any).feature(atlas110, atlas110.objects.countries).features)
          .enter()
          .append("path")
          .attr("class", "country")
          .attr("d", (d: any) => path(d) || "")
          .attr("fill", MAP_LAND)
          .attr("stroke", MAP_BORDER)
          .attr("stroke-width", 0.6)
          .attr("vector-effect", "non-scaling-stroke");

        // Global 50m admin-1 (loaded on zoom >=2).
        const admin50Group: any = zoomLayer.append("g").attr("class", "admin50").style("display", "none");
        let admin50Loaded = false;

        // Per-country 10m admin-1 (loaded on zoom >=4).
        const admin10Group: any = zoomLayer.append("g").attr("class", "admin10").style("display", "none");
        const loaded10 = new Set<string>();
        let admin10PreWarmed = false;

        // 50m country outlines (more detailed than the bundled 110m atlas).
        const country50Group: any = zoomLayer.append("g").attr("class", "country50").style("display", "none");
        let country50Loaded = false;

        // Custom HTML tooltip that follows the pointer (no native title attr).
        const tooltip = tooltipRef.current;
        const tooltipPlace = tooltipPlaceRef.current;
        const tooltipCount = tooltipCountRef.current;
        const tooltipTime = tooltipTimeRef.current;

        function positionTooltip(event: any) {
          if (!tooltip || !containerRef.current) return;
          const rect = containerRef.current.getBoundingClientRect();
          const x = event.clientX - rect.left;
          const y = event.clientY - rect.top;
          tooltip.style.left = `${x}px`;
          tooltip.style.top = `${y}px`;
          tooltip.style.transform =
            y < 96 ? "translate(-50%, 14px)" : "translate(-50%, calc(-100% - 14px))";
        }

        function showTooltip(event: any, d: any) {
          if (!tooltip) return;
          if (tooltipPlace) tooltipPlace.textContent = d.place || genusName;
          if (tooltipCount) {
            tooltipCount.textContent = d.count > 1 ? `${d.count} occurrences` : "";
            tooltipCount.style.display = d.count > 1 ? "" : "none";
          }
          if (tooltipTime) {
            tooltipTime.textContent = d.timeLabel || "";
            tooltipTime.style.display = d.timeLabel ? "" : "none";
          }
          positionTooltip(event);
          tooltip.style.display = "block";
        }

        function hideTooltip() {
          if (tooltip) tooltip.style.display = "none";
        }

        // Markers — shape/colour match the age groups on the timeline.
        const ageGroups = buildAgeGroups(locations);
        const markerData = locations
          .map((loc) => {
            const lng = loc.lng;
            const lat = loc.lat;
            const weight = loc.count ?? 1;
            const r = Math.min(10, 4.5 + Math.sqrt(weight) * 1.5);
            const xy = projection([lng, lat]);
            const place = [loc.state, loc.country].filter(Boolean).join(", ");
            const lo = loc.minMa ?? loc.maxMa;
            const hi = loc.maxMa ?? loc.minMa;
            const mid = lo !== undefined && hi !== undefined ? (lo + hi) / 2 : undefined;
            let timeLabel = loc.period || "";
            if (lo !== undefined && hi !== undefined && mid !== undefined) {
              const range =
                Math.abs(hi - lo) > 2
                  ? `${Math.round(hi * 10) / 10}–${Math.round(lo * 10) / 10} Ma`
                  : `~${Math.round(mid * 10) / 10} Ma`;
              timeLabel = loc.period ? `${loc.period} · ${range}` : range;
            }
            const style = markerStyleForLocation(loc, ageGroups);
            return {
              lng,
              lat,
              x: xy ? xy[0] : 0,
              y: xy ? xy[1] : 0,
              r,
              shape: style.shape,
              color: style.color,
              place,
              count: weight,
              timeLabel,
              period: loc.period,
              midMa: mid,
              location: loc,
            };
          })
          .sort((a, b) => b.r - a.r);

        const markerTransform = (k: number) => (d: any) => {
          const radius = d.r / k;
          return `translate(${d.x} ${d.y}) scale(${radius})`;
        };

        const markers = zoomLayer.selectAll("path.marker")
          .data(markerData)
          .enter()
          .append("path")
          .attr("class", "marker")
          .attr("d", (d: any) => markerShapePath(d.shape))
          .attr("transform", markerTransform(1))
          .attr("fill", (d: any) => d.color)
          .attr("fill-opacity", 0.9)
          .attr("stroke", MAP_INK)
          .attr("stroke-width", 1)
          .attr("vector-effect", "non-scaling-stroke")
          .style("cursor", "pointer")
          .on("mouseenter", (event: any, d: any) => {
            showTooltip(event, d);
            const lo = d.location?.minMa ?? d.location?.maxMa;
            const hi = d.location?.maxMa ?? d.location?.minMa;
            onMarkerHover?.({
              ma: (lo !== undefined && hi !== undefined ? (lo + hi) / 2 : d.midMa) as number,
              period: d.location?.period || d.period,
              location: d.location,
            });
          })
          .on("mousemove", (event: any) => {
            positionTooltip(event);
          })
          .on("mouseleave", () => {
            hideTooltip();
            onMarkerHover?.(undefined);
          })
          .on("click", (event: any, d: any) => {
            const lo = d.location?.minMa ?? d.location?.maxMa;
            const hi = d.location?.maxMa ?? d.location?.minMa;
            onMarkerClick?.({
              ma: (lo !== undefined && hi !== undefined ? (lo + hi) / 2 : d.midMa) as number,
              period: d.location?.period || d.period,
              location: d.location,
            });
          });

        markersRef.current = markers;
        applyMarkerHighlight(markers, highlightRangeRef.current);

        // Labels — country names from the bundled 110m atlas; lazy-loaded cities at 4x.
        const labelLayer = zoomLayer.append("g").attr("class", "map-labels").style("pointer-events", "none");
        const cityLayer = zoomLayer.append("g").attr("class", "map-cities").style("pointer-events", "none");

        const countryFeatures = (topo as any).feature(atlas110, atlas110.objects.countries).features;
        const countryLabels = countryFeatures
          .map((f: any) => {
            const c = path.centroid(f);
            const area = Math.abs(path.area(f));
            return { name: String(f.properties?.name || ""), x: c[0], y: c[1], area, show: false };
          })
          .filter((d: any) => d.name && Number.isFinite(d.x) && Number.isFinite(d.y))
          .sort((a: any, b: any) => b.area - a.area);

        const countryText = labelLayer
          .selectAll("text.country-label")
          .data(countryLabels)
          .enter()
          .append("text")
          .attr("class", "country-label")
          .attr("x", (d: any) => d.x)
          .attr("y", (d: any) => d.y)
          .attr("text-anchor", "middle")
          .attr("font-size", 9.5)
          .attr("font-weight", 600)
          .attr("letter-spacing", "1.4px")
          .attr("fill", "#6b6257")
          .attr("stroke", MAP_OCEAN)
          .attr("stroke-width", 3)
          .attr("stroke-linejoin", "round")
          .attr("paint-order", "stroke")
          .style("display", "none")
          .text((d: any) => d.name.toUpperCase());

        let cityText: any = null;
        let cityData: any[] = [];
        let citiesRequested = false;

        let lastK = 1;
        let lastTransform: { x: number; y: number } = { x: 0, y: 0 };
        let rafPending = false;
        let lastScaleRef = 1;

        function overlaps(boxes: number[][], sx: number, sy: number, w: number) {
          for (const b of boxes) {
            if (!(sx + w < b[0] || sx > b[2] || sy - 6 > b[3] || sy < b[1])) return true;
          }
          return false;
        }

        function updateLabels(k: number, t: any) {
          lastK = k;
          lastTransform = t;
          const boxes: number[][] = [];

          // Country labels at the fitted view and above, largest first (pre-sorted once).
          const countries = countryLabels;
          for (const d of countries) {
            d.show = false;
            if (k < 1 || d.area * k * k < 900) continue;
            const sx = t.x + d.x * k;
            const sy = t.y + d.y * k;
            if (sx < 10 || sx > width - 10 || sy < 10 || sy > height - 6) continue;
            const tw = d.name.length * 6.9;
            if (overlaps(boxes, sx, sy, tw)) continue;
            boxes.push([sx - tw / 2, sy - 6, sx + tw / 2, sy + 6]);
            d.show = true;
          }
          countryText.style("display", (d: any) => (d.show ? null : "none"))
            .attr("font-size", 9.5 / k)
            .attr("stroke-width", 3 / k);

          // Cities at zoom >= 4x, lazy load.
          if (k >= 4 && !citiesRequested) {
            citiesRequested = true;
            fetch("/data/cities.json")
              .then((r) => {
                if (!r.ok) throw new Error(`cities HTTP ${r.status}`);
                return r.json();
              })
              .then((cities: any[]) => {
                if (cancelled) return;
                cityData = cities
                  .map((c: any) => {
                    const xy = projection([c.lng, c.lat]);
                    return xy ? { name: c.name, x: xy[0], y: xy[1], pop: c.pop, show: false } : null;
                  })
                  .filter(Boolean);
                cityText = cityLayer
                  .selectAll("text.city-label")
                  .data(cityData)
                  .enter()
                  .append("g")
                  .attr("class", "city")
                  .style("display", "none");
                cityText.append("circle")
                  .attr("r", 2.5)
                  .attr("fill", "#6b6257")
                  .attr("stroke", MAP_OCEAN)
                  .attr("stroke-width", 1);
                cityText.append("text")
                  .attr("x", 5)
                  .attr("y", 3.5)
                  .attr("font-size", 10)
                  .attr("font-weight", 500)
                  .attr("fill", "#6b6257")
                  .attr("stroke", MAP_OCEAN)
                  .attr("stroke-width", 3)
                  .attr("stroke-linejoin", "round")
                  .attr("paint-order", "stroke")
                  .text((d: any) => d.name);
                updateLabels(lastK, lastTransform);
              })
              .catch(() => { citiesRequested = false; });
          } else if (cityText) {
            const k = lastK;
            const t = lastTransform;
            const minPop = k >= 6.5 ? 800_000 : k >= 5 ? 2_500_000 : 5_000_000;
            const boxes: number[][] = [];
            const cities = cityData.slice().sort((a: any, b: any) => b.pop - a.pop);
            for (const c of cities) {
              c.show = false;
              if (c.pop < minPop) continue;
              const sx = t.x + c.x * k;
              const sy = t.y + c.y * k;
              if (sx < 10 || sx > width - 10 || sy < 8 || sy > height - 8) continue;
              const tw = 8 + c.name.length * 5.2;
              if (overlaps(boxes, sx, sy, tw)) continue;
              boxes.push([sx - 4, sy - 6, sx + tw, sy + 6]);
              c.show = true;
            }
            cityText.style("display", (d: any) => (d.show ? null : "none"));
            cityText.select("text")
              .attr("font-size", 10 / k)
              .attr("x", 5 / k)
              .attr("y", 3.5 / k)
              .attr("stroke-width", 3 / k);
            cityText.select("circle")
              .attr("r", 2.5 / k)
              .attr("stroke-width", 1 / k);
          }
        }
        const detailText = svg.append("text")
          .attr("x", width - 8)
          .attr("y", height - 8)
          .attr("text-anchor", "end")
          .attr("font-size", 9)
          .attr("fill", "#6b6257")
          .style("display", "none")
          .text("detail: 110m");

        // Pan & zoom. The translate extent is the whole-world sphere, so
        // zooming all the way out (k=1) locks to the centered full globe.
        const zoom = d3zoom.zoom()
          .scaleExtent([1, 16])
          .translateExtent([
            [0, 0],
            [width, height],
          ])
          .on("start", hideTooltip)
          .on("zoom", (event: any) => {
            zoomLayer.attr("transform", event.transform);
            const k = event.transform.k || 1;
            markers.attr("transform", markerTransform(k));

            // Coalesce heavy work (labels, admin loading, React state) to one
            // pass per animation frame to keep pan/zoom snappy.
            if (rafPending) return;
            rafPending = true;
            const ev = event;
            requestAnimationFrame(() => {
              rafPending = false;
              if (cancelled) return;
              const k2 = ev.transform.k || 1;
              if (Math.abs(k2 - lastScaleRef) > 0.02) {
                lastScaleRef = k2;
                setScale(k2);
              }
              // Disabled-state flags (updated every frame but React bails out
              // when the value is unchanged, so no extra re-renders).
              const maxScale = 16;
              setCanZoomIn(k2 < maxScale - 0.05);
              setCanZoomOut(k2 > 1 + 0.05);
              const init = initialTransformRef.current;
              const atReset = !!init &&
                Math.abs(k2 - init.k) < 0.05 &&
                Math.abs(ev.transform.x - init.x) < 0.5 &&
                Math.abs(ev.transform.y - init.y) < 0.5;
              setAtResetView(atReset);
              updateLabels(k2, ev.transform);

              // Global 50m admin-1 when zoomed in.
              if (k2 >= 2) {
                // Country outlines load FIRST (more detailed than the 110m atlas),
                // then the sub-country (admin-1) detail, so context appears first.
                country50Group.style("display", null).style("opacity", 0).transition().duration(250).style("opacity", 1);
                if (!country50Loaded) {
                  country50Loaded = true;
                  loadCountries50().then((geo) => {
                    if (cancelled) return;
                    country50Group.selectAll("path.country50")
                      .data(geo.features)
                      .enter()
                      .append("path")
                      .attr("class", "country50")
                      .attr("d", (d: any) => path(d) || "")
                      .attr("fill", "none")
                      .attr("stroke", "#807d76")
                      .attr("stroke-width", 0.5)
                      .attr("vector-effect", "non-scaling-stroke")
                      .attr("opacity", 0.9);
                    // 50m outline available: drop the crude 110m border.
                    zoomLayer.selectAll("path.country").attr("stroke", "none");
                    detailText.text("detail: 50m (outlines)");
                    // Then load the sub-country detail.
                    admin50Group.style("display", null).style("opacity", 0).transition().duration(250).style("opacity", 1);
                    if (!admin50Loaded) {
                      admin50Loaded = true;
                      detailText.text("loading regions…");
                      loadAdmin50().then((geo2) => {
                        if (cancelled) return;
                        const features = (geo2.features as any[]).filter((d: any) => path.area(d) > 2);
                        admin50Group.selectAll("path.region50")
                          .data(features)
                          .enter()
                          .append("path")
                          .attr("class", "region50")
                          .attr("d", (d: any) => path(d) || "")
                          .attr("fill", "none")
                          .attr("stroke", "#b8b6ad")
                          .attr("stroke-width", 0.3)
                          .attr("vector-effect", "non-scaling-stroke")
                          .attr("opacity", 0.75)
                          .attr("data-country", (d: any) => String(d.properties?.iso_a2 || "").toLowerCase());
                        detailText.text("detail: 50m");
                      }).catch(() => {
                        admin50Group.style("display", "none");
                        admin50Loaded = false;
                        detailText.text("detail: 50m (outlines)");
                      });
                    }
                  }).catch(() => {
                    country50Group.style("display", "none");
                    country50Loaded = false;
                    // Fall back to the 110m country border.
                    zoomLayer.selectAll("path.country").attr("stroke", "#b8b6ad").attr("stroke-width", 0.5);
                    detailText.text("detail: 110m");
                  });
                } else {
                  // Outlines already loaded: ensure sub-country detail loads.
                  admin50Group.style("display", null).style("opacity", 0).transition().duration(250).style("opacity", 1);
                  if (!admin50Loaded) {
                    admin50Loaded = true;
                    detailText.text("loading regions…");
                    loadAdmin50().then((geo2) => {
                      if (cancelled) return;
                      const features = (geo2.features as any[]).filter((d: any) => path.area(d) > 2);
                      admin50Group.selectAll("path.region50")
                        .data(features)
                        .enter()
                        .append("path")
                        .attr("class", "region50")
                        .attr("d", (d: any) => path(d) || "")
                        .attr("fill", "none")
                        .attr("stroke", "#b8b6ad")
                        .attr("stroke-width", 0.3)
                        .attr("vector-effect", "non-scaling-stroke")
                        .attr("opacity", 0.75)
                        .attr("data-country", (d: any) => String(d.properties?.iso_a2 || "").toLowerCase());
                      detailText.text("detail: 50m");
                    }).catch(() => {
                      admin50Group.style("display", "none");
                      admin50Loaded = false;
                      detailText.text("detail: 50m (outlines)");
                    });
                  }
                }
                zoomLayer.selectAll("path.country").attr("stroke", "none");

                // Pre-warm 10m data ahead of the 4x threshold so the transition
                // is effectively instant when the user reaches it.
                if (k2 >= 3 && !admin10PreWarmed) {
                  admin10PreWarmed = true;
                  loadAdmin10Index().then((index) => {
                    if (cancelled) return;
                    const codes = visibleCountryCodes(projection, width, height, index, ev.transform, 500);
                    for (const code of codes) {
                      if (!loaded10.has(code)) loadCountry10(code).catch(() => {});
                    }
                  }).catch(() => { admin10PreWarmed = false; });
                }
              } else {
                admin50Group.style("display", "none");
                country50Group.style("display", "none");
                zoomLayer.selectAll("path.country").attr("stroke", "#b8b6ad").attr("stroke-width", 0.5);
              }

            // Per-country 10m when zoomed in further: fetch visible countries only.
            if (k2 >= 4) {
              admin10Group.style("display", null).style("opacity", 0).transition().duration(250).style("opacity", 1);
              // Keep the 50m country outline visible alongside the 10m admin-1
              // detail so countries stay identifiable (admin-1 lines are finer).
              country50Group.style("display", null).style("opacity", 0).transition().duration(250).style("opacity", 1);
              loadAdmin10Index().then((index) => {
                if (cancelled) return;
                const codes = visibleCountryCodes(projection, width, height, index, event.transform, 200);
                const toLoad = codes.filter((c) => !loaded10.has(c));
                if (toLoad.length) {
                  detailText.text("loading detail…");
                }
                for (const code of toLoad) {
                  loaded10.add(code);
                  loadCountry10(code).then((geo) => {
                    if (cancelled) return;
                    const features = (geo.features as any[]).filter((d: any) => path.area(d) > 2);
                    admin10Group.selectAll(`path.region10-${code}`)
                      .data(features)
                      .enter()
                      .append("path")
                      .attr("class", `region10-${code}`)
                      .attr("d", (d: any) => path(d) || "")
                      .attr("fill", "none")
                      .attr("stroke", "#b8b6ad")
                      .attr("stroke-width", 0.25)
                      .attr("vector-effect", "non-scaling-stroke")
                      .attr("opacity", 0.7)
                      .attr("data-country", code);
                    // Hide the coarser 50m paths for this country.
                    admin50Group.selectAll("path.region50")
                      .filter((d: any) => String(d?.properties?.iso_a2 || "").toLowerCase() === code)
                      .style("display", "none");
                    detailText.text("detail: 10m");
                  }).catch(() => {
                    loaded10.delete(code);
                  });
                }
                if (!toLoad.length) {
                  detailText.text(loaded10.size ? "detail: 10m" : "detail: 50m");
                }
              }).catch(() => {
                // index failed; ignore
              });
            } else {
              admin10Group.style("display", "none");
              if (k2 >= 2) country50Group.style("display", null).style("opacity", 0).transition().duration(250).style("opacity", 1);
            }
            });
          });

        svg.call(zoom as any);
        svgRef.current = svg;
        zoomRef.current = zoom;

        // Start from the fitted view (k=1 remains the whole world).
        (svg as any).call(zoom.transform, initialTransform);

        // Warm the country-outline cache in the background so outlines are
        // ready (and render first) when the user zooms in.
        loadCountries50().catch(() => {});

        svg.append("text")
          .attr("id", "genus-fossil-map-hint")
          .attr("x", 8)
          .attr("y", height - 8)
          .attr("font-size", 10)
          .attr("fill", "#6b6257")
          .text("Drag to pan · scroll to zoom · arrow keys to pan");

        cleanupZoom = () => {
          svg.on(".zoom", null);
        };
      } catch (e) {
        if (cancelled || !svgHostRef.current) return;
        svgHostRef.current.innerHTML = `<p class="genus-fossil-map-error">Map unavailable: ${escapeXml(String(e).slice(0, 200))}</p>`;
      }
    };

    build();

    let resizeTimer: ReturnType<typeof setTimeout> | null = null;
    const onResize = () => {
      if (resizeTimer) clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (!cancelled) build();
      }, 200);
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(container);

    return () => {
      cancelled = true;
      ro.disconnect();
      if (resizeTimer) clearTimeout(resizeTimer);
      if (cleanupZoom) cleanupZoom();
      markersRef.current = null;
      if (tooltipRef.current) tooltipRef.current.style.display = "none";
      if (svgHostRef.current) svgHostRef.current.innerHTML = "";
    };
  }, [locations, genusName]);

  // Keep the map in sync when the time bar highlights an age range.
  useEffect(() => {
    highlightRangeRef.current = highlightAgeRange;
    applyMarkerHighlight(markersRef.current, highlightAgeRange);
  }, [highlightAgeRange]);

  return (
    <div
      ref={containerRef}
      className="genus-fossil-map"
      role="region"
      aria-label={`Map of fossil find locations for ${genusName}`}
    >
      <div ref={svgHostRef} style={{ width: "100%", height: "100%" }} />
      <p id="genus-fossil-map-hint" className="genus-sr-only">
        Drag to pan, scroll or pinch to zoom. Hover or click a marker to highlight its
        age on the timeline.
      </p>
      <div
        ref={tooltipRef}
        className="genus-fossil-map-tooltip"
        style={{ display: "none" }}
        aria-hidden="true"
      >
        <div ref={tooltipPlaceRef} className="genus-fossil-map-tooltip-place" />
        <div ref={tooltipCountRef} className="genus-fossil-map-tooltip-count" />
        <div ref={tooltipTimeRef} className="genus-fossil-map-tooltip-time" />
      </div>
      <div className="genus-fossil-map-controls">
        <button
          type="button"
          className="genus-fossil-map-btn"
          aria-label="Zoom in"
          disabled={!canZoomIn}
          onClick={() => {
            if (svgRef.current && zoomRef.current) {
              svgRef.current.transition().duration(400).call(zoomRef.current.scaleBy, 1.5);
            }
          }}
        >
          +
        </button>
        <button
          type="button"
          className="genus-fossil-map-btn"
          aria-label="Zoom out to whole world"
          disabled={!canZoomOut}
          onClick={() => {
            if (svgRef.current && zoomRef.current) {
              svgRef.current.transition().duration(400).call(zoomRef.current.scaleBy, 1 / 1.5);
            }
          }}
        >
          −
        </button>
        <button
          type="button"
          className="genus-fossil-map-btn genus-fossil-map-btn-reset"
          aria-label="Reset map view"
          title="Reset view"
          onClick={() => {
            if (svgRef.current && zoomRef.current && initialTransformRef.current) {
              svgRef.current
                .transition()
                .duration(400)
                .call(zoomRef.current.transform, initialTransformRef.current);
              setAtResetView(true);
            }
          }}
          disabled={atResetView}
        >
          ⌂
        </button>
      </div>
    </div>
  );
}
