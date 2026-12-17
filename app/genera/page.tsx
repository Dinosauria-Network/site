import {
  getGenusPeriodLabel,
  getGeneraByPeriod,
  getBrowseGenera,
  getGeneraByClade,
  getUniquePeriods,
} from "@/lib/genus-data";
import { countGeneraByClade } from "@/lib/genus-taxonomy";
import Link from "next/link";
import PageHeader from "@/components/PageHeader";
import { SITE_NAME } from "@/lib/site";

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ period?: string; clade?: string }>;
}) {
  const sp = await searchParams;
  const period = getUniquePeriods().find((p) => p.slug === sp.period);
  const clade = sp.clade?.trim();
  // Combined filters are a distinct page (e.g. theropods of the Late
  // Cretaceous), so the canonical must carry both params — dropping one would
  // point Google at a page listing different genera.
  const params = new URLSearchParams();
  if (period) params.set("period", period.slug);
  if (clade) params.set("clade", clade);
  const query = params.toString();
  const canonical = query ? `/genera?${query}` : "/genera";

  return {
    title: clade
      ? `${clade} Dinosaurs${period ? ` of the ${period.name}` : ""} - ${SITE_NAME}`
      : period
        ? `${period.name} Dinosaurs - ${SITE_NAME}`
        : "Dinosaur Genera Database",
    description: clade
      ? `Browse dinosaur genera classified under ${clade}${period ? ` from the ${period.name}` : ""} - ${SITE_NAME}`
      : period
        ? `Browse dinosaur genera from the ${period.name} - ${SITE_NAME}`
        : `Browse the complete database of dinosaur genera - ${SITE_NAME}`,
    alternates: { canonical },
  };
}

export default async function GeneraPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string; clade?: string }>;
}) {
  const sp = await searchParams;
  const clade = sp.clade?.trim();
  const byPeriod = sp.period ? getGeneraByPeriod(sp.period) : null;
  const byClade = clade ? getGeneraByClade(clade) : null;
  // Both filters may be combined; either one alone narrows the list.
  const genera = byPeriod && byClade
    ? byClade.filter((g) => byPeriod.some((p) => p.post_name === g.post_name))
    : (byClade ?? byPeriod ?? getBrowseGenera());

  const majorClades = countGeneraByClade(getBrowseGenera());

  return (
    <div className="genera-page">
      <PageHeader title="Dinosaur Genera Database">
        <p>
          Browse {genera.length} dinosaur genus
          {genera.length === 1 ? "" : "es"}
          {clade ? ` in ${clade}` : ""}
          {sp.period ? " organized by geological period" : ""}.
        </p>
      </PageHeader>

      <section className="period-filters">
        <h2>Filter by Period</h2>
        <div className="period-list">
          {getUniquePeriods().map((period) => (
            <a
              key={period.slug}
              href={`/genera?period=${period.slug}`}
              className={"period-link" + (period.slug === sp.period ? " active" : "")}
            >
              {period.name}
            </a>
          ))}
        </div>
      </section>

      {majorClades.length > 0 && (
        <section className="period-filters">
          <h2>Filter by Clade</h2>
          <div className="period-list">
            {clade && (
              <Link href={sp.period ? `/genera?period=${sp.period}` : "/genera"} className="period-link">
                All clades
              </Link>
            )}
            {majorClades.map(({ name, count }) => (
              <Link
                key={name}
                href={`/genera?clade=${encodeURIComponent(name)}${sp.period ? `&period=${sp.period}` : ""}`}
                className={"period-link" + (name.toLowerCase() === clade?.toLowerCase() ? " active" : "")}
              >
                {name} ({count})
              </Link>
            ))}
          </div>
        </section>
      )}

      <section className="genera-grid">
        {genera.length === 0 && (
          <p>No genera match that filter yet.</p>
        )}
        {genera.map((genus) => (
          <article key={genus.id} className="genus-card">
            <h3>
              <Link href={`/genus/${genus.post_name}`}>{genus.post_title}</Link>
            </h3>
            <p className="genus-period">
              {getGenusPeriodLabel(genus) ?? genus.taxonomy.map((t) => t.name).join(", ")}
            </p>
            <p className="genus-author">
              {genus.author || "Unknown author"}
            </p>
          </article>
        ))}
      </section>
    </div>
  );
}
