/**
 * JSON-LD structured data. Server component — renders a single
 * application/ld+json script. `<` is escaped so story/headline text can
 * never break out of the script element.
 */
export default function JsonLd({ data }: { data: Record<string, unknown> | Record<string, unknown>[] }) {
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: json }}
    />
  );
}
