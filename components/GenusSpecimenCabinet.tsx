import Link from "next/link";
import type { FossilModel } from "@/lib/fossil-models";
import type { GenusHistory } from "@/lib/genus-history";
import {
  captionLabel,
  creditAuthor,
  featuredModel,
  featuredModelIndex,
  modelTechnicalLine,
  plateNumber,
  shortSpecimen,
} from "@/lib/genus-cabinet";

interface GenusSpecimenCabinetProps {
  genusName: string;
  models: FossilModel[];
  history?: GenusHistory;
}

/**
 * Specimen Cabinet: a cream plate showing a verified model's poster, the
 * specimen's discovery timeline (real, Wikipedia-verified events), and the
 * concise provenance record for every verified scan.
 */
export default function GenusSpecimenCabinet({
  genusName,
  models,
  history,
}: GenusSpecimenCabinetProps) {
  const featured = featuredModel(models);
  if (!featured) return null;
  const featuredIndex = featuredModelIndex(models);
  const plateLabel = captionLabel(featured.label);
  const plateNote = featured.notes?.[0] ?? featured.specimen;

  return (
    <div className="genus-cabinet-grid">
      <figure className="genus-plate">
        <div className="genus-plate-meta">
          <span>{plateNumber(featuredIndex)}</span>
          <span className="genus-plate-specimen">{shortSpecimen(featured.specimen)}</span>
        </div>
        <div className="genus-plate-image">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={featured.poster}
            alt={`${genusName} ${plateLabel} (${featured.specimen})`}
            width={1200}
            height={800}
          />
        </div>
        <figcaption className="genus-plate-caption">
          <span className="genus-plate-title">
            {genusName} {plateLabel}
          </span>
          <span className="genus-plate-note">{plateNote}</span>
        </figcaption>
      </figure>

      <div className="genus-cabinet-record">
        <h2 id="cabinet-heading" className="genus-cabinet-heading">
          From quarry to collection
        </h2>

        {history && history.events.length > 0 && (
          <ol className="genus-history">
            {history.events.map((event) => (
              <li key={`${event.year}-${event.title}`} className="genus-history-row">
                <span className="genus-history-year">{event.year}</span>
                <div className="genus-history-entry">
                  <h3 className="genus-history-title">{event.title}</h3>
                  <p className="genus-history-body">{event.body}</p>
                </div>
              </li>
            ))}
          </ol>
        )}

        <ul className="genus-specimen-list">
          {models.map((model) => {
            const tech = modelTechnicalLine(model);
            return (
              <li key={model.id} className="genus-specimen-row">
                <h3 className="genus-specimen-label">{model.label}</h3>
                <p className="genus-specimen-meta">
                  {model.specimen}
                  {tech ? `. ${tech}.` : "."}
                </p>
                {model.notes?.map((note) => (
                  <p key={note} className="genus-specimen-note">
                    {note}
                  </p>
                ))}
                <p className="genus-specimen-credit">
                  <a href={model.source.url} target="_blank" rel="noopener noreferrer">
                    {creditAuthor(model.credit)}
                  </a>
                  <span aria-hidden="true"> · </span>
                  <a href={model.licence.url} target="_blank" rel="license noopener noreferrer">
                    {model.licence.name} ↗
                  </a>
                </p>
              </li>
            );
          })}
        </ul>

        <p className="genus-cabinet-source">
          <Link href="/models">How these models are sourced ↗</Link>
          {history?.sourceUrl && (
            <>
              <span aria-hidden="true"> · </span>
              <a href={history.sourceUrl} target="_blank" rel="noopener noreferrer">
                {history.source} ↗
              </a>
            </>
          )}
        </p>
      </div>
    </div>
  );
}
