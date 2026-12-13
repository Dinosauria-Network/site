import Link from "next/link";
import PageHeader from "@/components/PageHeader";
import { getAllModels } from "@/lib/fossil-models";
import { getGenusBySlug } from "@/lib/genus-data";
import { pageTitle, SITE_NAME } from "@/lib/site";

export const metadata = {
  title: pageTitle("3D specimen models"),
  description: `Rotatable 3D scans of dinosaur fossils on ${SITE_NAME}, with the specimen, provenance and licence for each model.`,
  alternates: { canonical: "/models" },
};

export const revalidate = 86400;

export default function ModelsPage() {
  const models = getAllModels();

  return (
    <div className="about-page">
      <PageHeader title="3D specimen models" />

      <main className="about-content">
        <p>
          Every rotatable model on this site is a scan of a real specimen, published by
          the researchers or institution that holds it. We do not commission
          reconstructions for this section. Meshes are decimated for the web, which
          changes their file size, not their shape.
        </p>
        <p>
          Each entry lists the specimen number, the scan method and the licence it is
          reused under. If a model is not listed here, no reusable scan of a specimen
          referred to that genus has been published.
        </p>

        {models.length === 0 && <p>No 3D models have been published yet.</p>}

        <ul className="models-credits">
          {models.map(({ slug, model }) => {
            const genus = getGenusBySlug(slug);
            return (
              <li key={`${slug}/${model.id}`}>
                <Link href={`/genus/${slug}`}>
                  <strong>{genus?.post_title ?? slug}</strong>
                </Link>{" "}
                — {model.label}, {model.specimen}. {model.credit}.{" "}
                <a href={model.licence.url} rel="license noopener noreferrer" target="_blank">
                  {model.licence.name}
                </a>
                .{" "}
                <a href={model.source.url} rel="noopener noreferrer" target="_blank">
                  Source
                </a>
              </li>
            );
          })}
        </ul>
      </main>
    </div>
  );
}
