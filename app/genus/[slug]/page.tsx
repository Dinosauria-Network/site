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
  buildGenusOverview,
  buildGenusMetaDescription,
  summarizeRegions,
} from "@/lib/genus-summary";
import {
  getClassification,
  getImmediateParent,
  classificationLineage,
  rankLabel,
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
  const overview = buildGenusOverview(genus);
  const classification = getClassification(genus);
  const lineage = classificationLineage(classification?.chain ?? []);
  const parentTaxon = getImmediateParent(classification);
  const genusUrl = `${SITE_URL}/genus/${genus.post_name}`;
  const period = getGenusPeriodLabel(genus) ?? genus.taxonomy.map((t) => t.name).join(", ");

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

  return (
    <div className="genus-page" style={{ "--period-color": pc } as CSSProperties}>
      <JsonLd data={genusJsonLd} />

      {/* Hero: a title-page masthead. The 3D viewer below owns the imagery and
          provenance, so the hero stays purely typographic. */}
      <header className="genus-hero">
        <div className="genus-hero-inner">
          <h1 className="genus-hero-title">{genus.post_title}</h1>
          <dl className="genus-hero-meta">
            <div className="genus-hero-fact">
              <dt className="genus-meta-label">Authority</dt>
              <dd className="genus-hero-authority">{genus.author || "not recorded"}</dd>
            </div>
            {period && (
              <div className="genus-hero-fact">
                <dt className="genus-meta-label">Period</dt>
                <dd className="genus-hero-period">
                  <span className="genus-period-mark" aria-hidden="true" />
                  {period}
                </dd>
              </div>
            )}
          </dl>
        </div>
      </header>

      <div className="genus-body">
        <section className="genus-overview" aria-labelledby="overview-heading">
          <h2 id="overview-heading" className="genus-heading">
            Overview
          </h2>
          <p className="genus-lead">{genus.post_content || genus.post_excerpt || overview}</p>
        </section>

        {models.length > 0 && (
          <section className="genus-section" aria-labelledby="genus-model-heading">
            <GenusModelViewer models={models} genusName={genus.post_title} />
          </section>
        )}

        {classification && (
          <section className="genus-section" aria-labelledby="classification-heading">
            <h2 id="classification-heading" className="genus-heading">
              Classification
            </h2>
            <ol className="genus-taxonomy" aria-label="Classification hierarchy">
              {lineage.map((node) => (
                <li key={`${node.rank}-${node.name}`} className="genus-taxonomy-row">
                  <span className="genus-taxonomy-rank">{rankLabel(node.rank)}</span>
                  <Link
                    className="genus-taxonomy-name"
                    href={`/genera?clade=${encodeURIComponent(node.name)}`}
                  >
                    {node.name}
                  </Link>
                </li>
              ))}
              <li className="genus-taxonomy-row genus-taxonomy-row--current" aria-current="true">
                <span className="genus-taxonomy-rank">Genus</span>
                <span className="genus-taxonomy-name">{genus.post_title}</span>
              </li>
            </ol>
            {classification.status && (
              <p className="genus-taxonomic-note">
                <span className="genus-taxonomic-note-label">Taxonomic note</span>
                {classification.status}
              </p>
            )}
            <p className="genus-source">Source: {classification.source}</p>
          </section>
        )}

        {fossilLocations.length > 0 && (
          <section className="genus-section" aria-labelledby="fossil-heading">
            <GenusFossilSection
              locations={fossilLocations}
              genusName={genus.post_title}
              activePeriods={undefined}
              regions={regions}
              initialHighlightMa={initialMa}
            />
          </section>
        )}
      </div>
    </div>
  );
}
