import { notFound } from "next/navigation";
import Link from "next/link";
import {
  getGenusBySlug,
  getAllGenera,
  getGenusPeriodLabel,
} from "@/lib/genus-data";
import { getModelsForGenus } from "@/lib/fossil-models";
import { getGenusHistory } from "@/lib/genus-history";
import {
  buildFieldGuide,
  buildGenusIntro,
  buildGenusMetaDescription,
  buildGenusOverview,
} from "@/lib/genus-summary";
import {
  classificationLineage,
  getClassification,
  getImmediateParent,
  rankLabel,
} from "@/lib/genus-taxonomy";
import { pageTitle, SITE_NAME, SITE_URL } from "@/lib/site";
import GenusFossilSection from "@/components/GenusFossilSection";
import GenusModelViewer from "@/components/GenusModelViewer";
import GenusSpecimenCabinet from "@/components/GenusSpecimenCabinet";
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

interface LedgerRow {
  rank: string;
  name: string;
  href?: string;
  current?: boolean;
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
  const models = getModelsForGenus(genus.post_name);
  const history = getGenusHistory(genus.post_name);
  const intro = buildGenusIntro(genus);
  const overview = buildGenusOverview(genus);
  const fieldGuide = buildFieldGuide(genus);
  const classification = getClassification(genus);
  const lineage = classificationLineage(classification?.chain ?? []);
  const parentTaxon = getImmediateParent(classification);
  const genusUrl = `${SITE_URL}/genus/${genus.post_name}`;
  const period = getGenusPeriodLabel(genus) ?? genus.taxonomy.map((t) => t.name).join(", ");
  const pbdbUrl = `https://paleobiodb.org/navigator/#taxa=${encodeURIComponent(genus.post_title)}`;

  const ledgerRows: LedgerRow[] = [
    ...lineage.map((node) => ({
      rank: rankLabel(node.rank),
      name: node.name,
      href: `/genera?clade=${encodeURIComponent(node.name)}`,
    })),
    { rank: "Genus", name: genus.post_title, current: true },
  ];
  const ledgerMid = Math.ceil(ledgerRows.length / 2);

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

  let nextSection = fossilLocations.length > 0 ? 3 : 2;
  const cabinetNo = models.length > 0 ? String(nextSection++).padStart(2, "0") : null;
  const referenceNo = String(nextSection).padStart(2, "0");
  const titleIsLong = genus.post_title.length > 17;
  const heroModel = models[0];
  // Wide skeleton scans sit behind the title with the copy tucked bottom-left;
  // centred specimens (skulls, claws) stack the copy below so it never covers them.
  const heroStacked = !heroModel || heroModel.element !== "skeleton";
  const kickerRight = [genus.post_title.toUpperCase(), genus.author?.toUpperCase()]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="genus-page">
      <JsonLd data={genusJsonLd} />

      <nav className="genus-crumbs" aria-label="Breadcrumb">
        <div className="genus-shell">
          <ol className="genus-crumbs-list">
            <li>
              <Link href="/">Home</Link>
            </li>
            <li className="genus-crumb-sep" aria-hidden="true">
              ›
            </li>
            <li>
              <Link href="/genera">Genera</Link>
            </li>
            <li className="genus-crumb-sep" aria-hidden="true">
              ›
            </li>
            <li aria-current="page">{genus.post_title}</li>
          </ol>
        </div>
      </nav>

      <header className="genus-hero">
        <div className="genus-shell genus-hero-shell">
          <h1
            className={`genus-hero-title${titleIsLong ? " genus-hero-title--long" : ""}`}
          >
            {genus.post_title}
          </h1>
          <div
            className={`genus-hero-body${
              heroStacked ? " genus-hero-body--stacked" : ""
            }${models.length === 0 ? " genus-hero-body--solo" : ""}`}
          >
            <div className="genus-hero-copy">
              <p className="genus-eyebrow">
                {genus.author && <span>{genus.author}</span>}
                {genus.author && period && <span aria-hidden="true"> · </span>}
                {period && <span>{period}</span>}
              </p>
              <p className="genus-hero-lede">{overview}</p>
            </div>
            {models.length > 0 && (
              <div className="genus-hero-viewer">
                <GenusModelViewer models={models} genusName={genus.post_title} />
              </div>
            )}
          </div>
        </div>
      </header>

      <section className="genus-guide" aria-labelledby="guide-heading">
        <div className="genus-shell">
          <div className="genus-kicker-row">
            <span className="genus-kicker">01 / Field guide</span>
            <span className="genus-kicker genus-kicker--end">{kickerRight}</span>
          </div>

          <div className="genus-guide-grid">
            <div className="genus-guide-main">
              <h2 id="guide-heading" className="genus-guide-heading">
                {fieldGuide.heading}
              </h2>
              <p className="genus-guide-lead">{fieldGuide.lead}</p>
              {fieldGuide.body && <p className="genus-guide-body">{fieldGuide.body}</p>}

              {fieldGuide.facts.length > 0 && (
                <dl className="genus-facts">
                  {fieldGuide.facts.map((fact) => (
                    <div key={fact.label} className="genus-fact">
                      <dt>{fact.label}</dt>
                      <dd>{fact.value}</dd>
                    </div>
                  ))}
                </dl>
              )}
            </div>

            {fieldGuide.notes.length > 0 && (
              <div className="genus-guide-notes">
                {fieldGuide.notes.map((note) => (
                  <section key={note.title} className="genus-note">
                    <h3 className="genus-note-title">{note.title}</h3>
                    <p>{note.body}</p>
                  </section>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {fossilLocations.length > 0 && (
        <GenusFossilSection
          locations={fossilLocations}
          genusName={genus.post_title}
          initialHighlightMa={initialMa}
        />
      )}

      {models.length > 0 && (
        <section className="genus-cabinet" aria-labelledby="cabinet-heading">
          <div className="genus-shell">
            <div className="genus-kicker-row">
              <span className="genus-kicker">{cabinetNo} / Specimen cabinet</span>
              <span className="genus-kicker genus-kicker--end">
                Casts, collections &amp; discovery
              </span>
            </div>
            <GenusSpecimenCabinet
              genusName={genus.post_title}
              models={models}
              history={history}
            />
          </div>
        </section>
      )}

      <section className="genus-reference" aria-labelledby="reference-heading">
        <div className="genus-shell">
          <div className="genus-kicker-row">
            <span className="genus-kicker">{referenceNo} / Reference</span>
            <span className="genus-kicker genus-kicker--end">Taxonomy &amp; sources</span>
          </div>

          <div className="genus-reference-grid">
            <div className="genus-reference-classification">
              {classification ? (
                <>
                  <h2 id="reference-heading" className="genus-reference-heading">
                    Classification
                  </h2>
                  <ol
                    className="genus-ledger"
                    aria-label="Classification hierarchy"
                    style={{ gridTemplateRows: `repeat(${ledgerMid}, auto)` }}
                  >
                    {ledgerRows.map((row) => (
                      <li
                        key={`${row.rank}-${row.name}`}
                        className={`genus-ledger-row${
                          row.current ? " genus-ledger-row--current" : ""
                        }`}
                        aria-current={row.current ? "true" : undefined}
                      >
                        <span className="genus-ledger-rank">{row.rank}</span>
                        {row.href ? (
                          <Link className="genus-ledger-name" href={row.href}>
                            {row.name}
                          </Link>
                        ) : (
                          <span className="genus-ledger-name">{row.name}</span>
                        )}
                      </li>
                    ))}
                  </ol>
                  {classification.status && (
                    <p className="genus-taxonomic-note">
                      <span className="genus-taxonomic-note-label">Taxonomic note</span>
                      {classification.status}
                    </p>
                  )}
                  <p className="genus-source">Source: {classification.source}</p>
                </>
              ) : (
                <>
                  <h2 id="reference-heading" className="genus-reference-heading">
                    References
                  </h2>
                  <p className="genus-reference-missing">
                    No classification record is attached to this genus yet.
                  </p>
                </>
              )}
            </div>

            <div className="genus-reference-reading">
              <h2 className="genus-reference-heading">Further reading</h2>
              <ul className="genus-reading-list">
                <li>
                  <a href={pbdbUrl} target="_blank" rel="noopener noreferrer">
                    Occurrence and taxonomy records
                  </a>
                  <span>Paleobiology Database</span>
                </li>
                <li>
                  <Link href="/models">3D specimen scans</Link>
                  <span>Dinosauria Network models</span>
                </li>
                <li>
                  <Link href="/genera">Genus index</Link>
                  <span>Browse all dinosaur genera</span>
                </li>
                <li>
                  <Link href="/mesozoic">Mesozoic time scale</Link>
                  <span>Periods, epochs and ages</span>
                </li>
              </ul>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
