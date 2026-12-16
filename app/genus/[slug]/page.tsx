import { notFound } from "next/navigation";
import Link from "next/link";
import type { CSSProperties } from "react";
import {
  getGenusBySlug,
  getAllGenera,
  getGenusPeriodLabel,
} from "@/lib/genus-data";
import { getModelsForGenus } from "@/lib/fossil-models";
import {
  buildGenusIntro,
  buildGenusMetaDescription,
  formatAgeRange,
  summarizeRegions,
} from "@/lib/genus-summary";
import {
  getClassification,
  getImmediateParent,
  classificationLineage,
  rankLabel,
  describeGenusGroup,
} from "@/lib/genus-taxonomy";
import { PERIODS } from "@/lib/geologic-time";
import { pageTitle, SITE_NAME, SITE_URL } from "@/lib/site";
import GenusFossilSection from "@/components/GenusFossilSection";
import GenusModelViewer from "@/components/GenusModelViewer";
import JsonLd from "@/components/JsonLd";

export async function generateStaticParams() {
  const genera = getAllGenera();
  return genera.map((genus) => ({
    slug: genus.post_name,
  }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const genus = getGenusBySlug(slug);
  if (!genus) {
    return { title: pageTitle("Genus Not Found") };
  }
  const description = buildGenusMetaDescription(genus);
  const poster = getModelsForGenus(genus.post_name)[0]?.poster;
  return {
    title: `${genus.post_title} - ${SITE_NAME}`,
    description,
    alternates: {
      canonical: `/genus/${genus.post_name}`,
    },
    openGraph: {
      type: "website",
      siteName: SITE_NAME,
      title: `${genus.post_title} - ${SITE_NAME}`,
      description,
      url: `/genus/${genus.post_name}`,
      ...(poster ? { images: [{ url: poster, alt: `${genus.post_title} fossil specimen` }] } : {}),
    },
  };
}

export default async function GenusPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { slug } = await params;
  const sp = (await searchParams) as { ma?: string | string[] };
  const maParam = Array.isArray(sp?.ma) ? sp?.ma[0] : sp?.ma;
  const initialHighlightMa = maParam ? Number(maParam) : NaN;
  const initialMa = Number.isFinite(initialHighlightMa) ? (initialHighlightMa as number) : undefined;
  const genus = getGenusBySlug(slug);

  if (!genus) {
    notFound();
  }

  const fossilLocations = genus.meta?.fossilLocations ?? [];
  const regions = fossilLocations.length ? summarizeRegions(fossilLocations) : null;
  const models = getModelsForGenus(genus.post_name);
  const intro = buildGenusIntro(genus);
  const ageRange = formatAgeRange(fossilLocations);
  const classification = getClassification(genus);
  const lineage = classificationLineage(classification?.chain ?? []);
  const parentTaxon = getImmediateParent(classification);
  const genusUrl = `${SITE_URL}/genus/${genus.post_name}`;
  const period = getGenusPeriodLabel(genus) ?? genus.taxonomy.map((t) => t.name).join(", ");
  const group = describeGenusGroup(genus);
  const poster = models[0]?.poster;

  const genusJsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Taxon",
        name: genus.post_title,
        url: genusUrl,
        description: intro,
        taxonRank: "genus",
        ...(parentTaxon
          ? { parentTaxon: { "@type": "Taxon", name: parentTaxon.name } }
          : {}),
      },
      {
        "@type": "BreadcrumbList",
        itemListElement: [
          { "@type": "ListItem", position: 1, name: "Home", item: SITE_URL },
          { "@type": "ListItem", position: 2, name: "Genera", item: `${SITE_URL}/genera` },
          { "@type": "ListItem", position: 3, name: genus.post_title, item: genusUrl },
        ],
      },
    ],
  };

  const periodColor = (label?: string | null): string => {
    if (!label) return "#8a877f";
    const match = PERIODS.find((p) => label.toLowerCase().includes(p.name.toLowerCase()));
    return match ? match.color : "#8a877f";
  };

  const pc = periodColor(period);
  const topRegion = regions?.shown[0]?.[0];

  return (
    <div className="genus-page">
      <JsonLd data={genusJsonLd} />

      {/* Hero: the genus name is the defining focal point. */}
      <header className="genus-hero" style={{ "--period-color": pc } as CSSProperties}>
        <div className={`genus-hero-inner${poster ? "" : " genus-hero--no-image"}`}>
          <div className="genus-hero-text">
            <p className="genus-hero-kicker">
              <span className="genus-hero-rule" aria-hidden="true" />
              Dinosauria Network · Genus
            </p>
            <h1 className="genus-hero-title">{genus.post_title}</h1>
            <p className="genus-hero-authority">
              {genus.author ? (
                <>
                  <span className="genus-hero-authority-label">Described by</span>{" "}
                  <span className="genus-hero-authority-name">{genus.author}</span>
                </>
              ) : (
                "Authority not recorded"
              )}
            </p>
            {(group || period) && (
              <p className="genus-hero-standfirst">
                {group ? (
                  <>
                    A genus of <em>{group}</em>
                  </>
                ) : (
                  "A dinosaur genus"
                )}
                {period ? ` from the ${period}` : ""}.
              </p>
            )}
            {period && (
              <span className="genus-hero-period">
                <span
                  className="genus-period-dot"
                  style={{ backgroundColor: pc }}
                  aria-hidden="true"
                />
                {period}
              </span>
            )}
          </div>
          {poster && (
            <figure className="genus-hero-figure">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={poster}
                alt={`${genus.post_title} fossil specimen`}
                width={640}
                height={427}
                loading="lazy"
                decoding="async"
              />
              <figcaption className="genus-hero-figcaption">
                <span className="genus-figcaption-label">Specimen</span>
                {models[0]?.specimen} · {models[0]?.credit}
              </figcaption>
            </figure>
          )}
        </div>
      </header>

      <div className="genus-body">
        {/* Overview (col 1 desktop) sits beside the at-a-glance panel (col 2). */}
        <section className="genus-intro" aria-label="Overview">
          <p className="genus-eyebrow">Overview</p>
          <p className="genus-lead">{genus.post_content || genus.post_excerpt || intro}</p>
        </section>

        <aside className="genus-meta-panel" aria-label="Key facts">
          <h2 className="genus-panel-title">At a glance</h2>
          <dl className="genus-meta-list">
            <div className="genus-meta-item">
              <dt>Authority</dt>
              <dd>{genus.author || "Not recorded"}</dd>
            </div>
            {period && (
              <div className="genus-meta-item">
                <dt>Period</dt>
                <dd>
                  <span className="genus-meta-period">
                    <span
                      className="genus-period-dot"
                      style={{ backgroundColor: pc }}
                      aria-hidden="true"
                    />
                    {period}
                  </span>
                </dd>
              </div>
            )}
            {ageRange && (
              <div className="genus-meta-item">
                <dt>Age range</dt>
                <dd>{ageRange}</dd>
              </div>
            )}
            {regions && (
              <div className="genus-meta-item">
                <dt>Occurrences</dt>
                <dd>
                  {regions.totalOccurrences.toLocaleString("en-US")} recorded
                  {topRegion ? `, most from ${topRegion}` : ""}
                </dd>
              </div>
            )}
          </dl>
        </aside>

        {models.length > 0 && (
          <div className="genus-row--full genus-model-row">
            <GenusModelViewer models={models} genusName={genus.post_title} />
          </div>
        )}

        {classification && (
          <div className="genus-row--full">
            <section className="genus-classification" aria-labelledby="classification-heading">
              <div className="genus-section-head">
                <p className="genus-eyebrow">Taxonomy</p>
                <h2 id="classification-heading">Classification</h2>
              </div>
              <ol className="genus-classification-chain" aria-label="Classification hierarchy">
                {lineage.map((node, i) => (
                  <li
                    key={`${node.rank}-${node.name}`}
                    className={
                      i === lineage.length - 1 ? "genus-classification-chain-item--final" : undefined
                    }
                  >
                    <Link href={`/genera?clade=${encodeURIComponent(node.name)}`}>
                      <span className="genus-rank">{rankLabel(node.rank)}</span>
                      {node.name}
                    </Link>
                  </li>
                ))}
                <li className="genus-classification-chain-current" aria-current="true">
                  <span className="genus-rank">Genus</span>
                  {genus.post_title}
                </li>
              </ol>
              {classification.status && (
                <p className="genus-classification-status">
                  <span className="genus-status-label">Taxonomic note</span>
                  {classification.status}
                </p>
              )}
              <p className="genus-classification-source">
                Source: {classification.source}
              </p>
            </section>
          </div>
        )}

        {fossilLocations.length > 0 && (
          <div className="genus-row--full">
            <GenusFossilSection
              locations={fossilLocations}
              genusName={genus.post_title}
              activePeriods={undefined}
              regions={regions}
              initialHighlightMa={initialMa}
            />
          </div>
        )}
      </div>
    </div>
  );
}
