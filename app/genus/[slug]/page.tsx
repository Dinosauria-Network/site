import { notFound } from "next/navigation";
import Link from "next/link";
import { getGenusBySlug, getAllGenera, getGenusPeriodLabel } from "@/lib/genus-data";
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
  rankLabel,
  splitClassification,
} from "@/lib/genus-taxonomy";
import { pageTitle, SITE_NAME, SITE_URL } from "@/lib/site";
import PageHeader from "@/components/PageHeader";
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
  const { above: classificationAbove, main: classificationMain } = splitClassification(
    classification?.chain ?? [],
  );
  const parentTaxon = getImmediateParent(classification);
  const genusUrl = `${SITE_URL}/genus/${genus.post_name}`;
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

  // Derive which Mesozoic periods this genus is actually found in.
  // Primary: the `period` field on each bubble. Fallback: infer from maxMa.
  const activePeriods = fossilLocations.length
    ? Array.from(
        new Set(
          fossilLocations.map((loc) => {
            if (loc.period) return loc.period;
            const ma = loc.maxMa ?? loc.minMa;
            if (ma == null) return null;
            if (ma >= 201.4) return "Triassic";
            if (ma >= 143.1) return "Jurassic";
            return "Cretaceous";
          }).filter((p): p is string => p !== null)
        )
      )
    : undefined;

  return (
    <div className="genus-page">
      <JsonLd data={genusJsonLd} />
      <PageHeader title={genus.post_title}>
        <p className="genus-subtitle">
          {genus.author || "Unknown author"} &nbsp;|&nbsp;
          {getGenusPeriodLabel(genus) ?? genus.taxonomy.map((t) => t.name).join(", ")}
        </p>
      </PageHeader>

      <main className="genus-content">
        {models.length > 0 && <GenusModelViewer models={models} genusName={genus.post_title} />}

        <article className="genus-article">
          <p>{genus.post_content || genus.post_excerpt || intro}</p>
        </article>

        <aside className="genus-meta">
          <dl>
            <dt>Period</dt>
            <dd>{getGenusPeriodLabel(genus) ?? genus.taxonomy.map((t) => t.name).join(", ")}</dd>
            <dt>Authority</dt>
            <dd>{genus.author || "Unknown"}</dd>
            {ageRange && (
              <>
                <dt>Age range</dt>
                <dd>{ageRange}</dd>
              </>
            )}
          </dl>
        </aside>

        {classification && (
          <section className="genus-classification">
            <h2>Classification</h2>
            {classificationAbove.length > 0 && (
              <p className="genus-classification-broad">
                <span className="genus-classification-broad-label">Broader classification:</span>{" "}
                {classificationAbove.map((node, i) => (
                  <span key={`${node.rank}-${node.name}`}>
                    {i > 0 && <span aria-hidden="true"> › </span>}
                    {node.name}
                  </span>
                ))}
              </p>
            )}
            <ol className="genus-classification-chain">
              {classificationMain.map((node) => (
                <li key={`${node.rank}-${node.name}`}>
                  <Link href={`/genera?clade=${encodeURIComponent(node.name)}`}>
                    <span className="genus-rank">{rankLabel(node.rank)}</span>
                    {node.name}
                  </Link>
                </li>
              ))}
            </ol>
            <p className="genus-classification-source">
              Source: {classification.source}
              {classification.status ? ` (${classification.status})` : ""}
            </p>
          </section>
        )}

        {fossilLocations.length > 0 && (
          <GenusFossilSection
            locations={fossilLocations}
            genusName={genus.post_title}
            activePeriods={activePeriods}
            regions={regions}
            initialHighlightMa={initialMa}
          />
        )}
      </main>
    </div>
  );
}
