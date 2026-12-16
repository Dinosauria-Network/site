"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { FossilModel } from "@/lib/fossil-models";
import styles from "./genusModelViewer.module.scss";

interface GenusModelViewerProps {
  models: FossilModel[];
  genusName: string;
}

/**
 * Rotatable specimen viewer for genus pages.
 *
 * `<model-viewer>` (Google's web component) is imported dynamically only once
 * the section approaches the viewport: it is ~400 kB and most genus pages have
 * no model at all, so it must never land in the initial bundle. The poster JPEG
 * (rendered from the same decimated mesh at import time) holds the frame until
 * the GLB takes over.
 */
export default function GenusModelViewer({ models, genusName }: GenusModelViewerProps) {
  const [active, setActive] = useState(0);
  // Browsers without IntersectionObserver (rare, old) load eagerly.
  const [shouldLoad, setShouldLoad] = useState(
    () => typeof window !== "undefined" && !("IntersectionObserver" in window)
  );
  const [elementReady, setElementReady] = useState(false);
  // Off by default: rotating a one-sided surface scan shows its hollow interior
  // half the time, and a still model is easier to read. Users can start it.
  const [autoRotate, setAutoRotate] = useState(false);
  // Honour reduced-motion: no animated drag prompt (spinning stays opt-in).
  const [reducedMotion] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
  const stageRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<HTMLElement | null>(null);

  const model = models[active];

  // Defer the 400 kB component until the viewer is nearly on screen.
  useEffect(() => {
    const node = stageRef.current;
    if (!node || shouldLoad) return;
    if (!("IntersectionObserver" in window)) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setShouldLoad(true);
          observer.disconnect();
        }
      },
      { rootMargin: "400px 0px" }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [shouldLoad]);

  useEffect(() => {
    if (!shouldLoad) return;
    let cancelled = false;
    import("@google/model-viewer")
      .then(() => {
        if (!cancelled) setElementReady(true);
      })
      .catch(() => {
        // Poster stays visible — a failed chunk load must not blank the section.
      });
    return () => {
      cancelled = true;
    };
  }, [shouldLoad]);

  const orbit = model.cameraOrbit ?? "35deg 72deg 85%";

  function resetView() {
    const viewer = viewerRef.current as (HTMLElement & { cameraOrbit?: string; jumpCameraToGoal?: () => void }) | null;
    if (!viewer) return;
    viewer.cameraOrbit = orbit;
    viewer.jumpCameraToGoal?.();
  }

  // APG tabs pattern: ←/→ move between specimens (automatic activation),
  // Home/End jump to the ends. Focus follows selection.
  function onTabKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (models.length < 2) return;
    if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    let next = active;
    if (e.key === "ArrowRight") next = (active + 1) % models.length;
    if (e.key === "ArrowLeft") next = (active - 1 + models.length) % models.length;
    if (e.key === "Home") next = 0;
    if (e.key === "End") next = models.length - 1;
    setActive(next);
    document.getElementById(`genus-model-tab-${models[next].id}`)?.focus();
  }

  const modelAlt = `Interactive 3D scan of the ${model.label.toLowerCase()} of ${genusName} (${model.specimen}). Drag to orbit, or focus the viewer and use the arrow keys.`;

  const technical = [
    model.triangles ? `${model.triangles.toLocaleString("en-US")} triangles` : null,
    model.scanMethod && model.scanMethod !== "unknown" ? `${model.scanMethod.toUpperCase()} scan` : null,
    model.realLengthMm ? `${model.realLengthMm.toLocaleString("en-US")} mm long` : null,
  ].filter(Boolean) as string[];

  return (
    <section className={styles.section} aria-labelledby="genus-model-heading">
      <div className={styles.header}>
        <div>
          <p className={styles.eyebrow}>Interactive</p>
          <h2 id="genus-model-heading" className={styles.heading}>
            3D specimen
          </h2>
        </div>

        {models.length > 1 && (
          <div
            className={styles.tabs}
            role="tablist"
            aria-label="Specimens"
            onKeyDown={onTabKeyDown}
          >
            {models.map((m, i) => (
              <button
                key={m.id}
                id={`genus-model-tab-${m.id}`}
                type="button"
                role="tab"
                aria-selected={i === active}
                aria-controls="genus-model-panel"
                tabIndex={i === active ? 0 : -1}
                className={i === active ? styles.tabActive : styles.tab}
                onClick={() => setActive(i)}
              >
                {m.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <figure
        className={styles.figure}
        {...(models.length > 1
          ? {
              role: "tabpanel" as const,
              id: "genus-model-panel",
              "aria-labelledby": `genus-model-tab-${model.id}`,
            }
          : {})}
      >
        <div className={styles.stage} ref={stageRef}>
          {elementReady ? (
            <model-viewer
              ref={viewerRef as never}
              src={model.file}
              poster={model.poster}
              alt={modelAlt}
              camera-controls=""
              camera-orbit={orbit}
              auto-rotate={autoRotate ? "" : undefined}
              auto-rotate-delay={1200}
              rotation-per-second="14deg"
              interaction-prompt={reducedMotion ? "none" : "auto"}
              touch-action="pan-y"
              shadow-intensity={0.55}
              shadow-softness={0.8}
              exposure={2.4}
              environment-image="/models/environment.jpg"
              loading="lazy"
              reveal="auto"
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={model.poster} alt={modelAlt} width={1200} height={800} />
          )}

          <span className={styles.hint} aria-hidden="true">
            Drag to orbit · Scroll to zoom
          </span>

          <div className={styles.controls}>
            <button
              type="button"
              className={styles.control}
              aria-pressed={autoRotate}
              onClick={() => setAutoRotate((v) => !v)}
            >
              {autoRotate ? "Pause spin" : "Spin"}
            </button>
            <button type="button" className={styles.control} onClick={resetView}>
              Reset view
            </button>
          </div>
        </div>

        <figcaption className={styles.caption}>
          <div className={styles.captionMain}>
            <p className={styles.note}>
              A rotatable scan of {models.length === 1 ? "a specimen" : "specimens"} referred to{" "}
              <em>{genusName}</em>. Drag to orbit, scroll or pinch to zoom — keyboard users can
              focus the viewer and use the arrow keys.{" "}
              <Link href="/models">How these models are sourced</Link>.
            </p>

            {model.notes?.map((note) => (
              <p key={note} className={styles.note}>
                {note}
              </p>
            ))}
          </div>

          <dl className={styles.facts}>
            <div className={styles.fact}>
              <dt>Specimen</dt>
              <dd>{model.specimen}</dd>
            </div>
            {technical.length > 0 && (
              <div className={styles.fact}>
                <dt>Model</dt>
                <dd>{technical.join(" · ")}</dd>
              </div>
            )}
            <div className={styles.fact}>
              <dt>Credit</dt>
              <dd>
                {model.credit}.{" "}
                <a href={model.licence.url} rel="license noopener noreferrer" target="_blank">
                  {model.licence.name}
                </a>
                .
              </dd>
            </div>
            <div className={styles.fact}>
              <dt>Source</dt>
              <dd>
                <a href={model.source.url} rel="noopener noreferrer" target="_blank">
                  {model.source.name}
                </a>
              </dd>
            </div>
          </dl>

          {/* Announce specimen changes when switching tabs. */}
          <span role="status" className={styles.visuallyHidden}>
            Showing {model.label}, {model.specimen}
          </span>
        </figcaption>
      </figure>
    </section>
  );
}
