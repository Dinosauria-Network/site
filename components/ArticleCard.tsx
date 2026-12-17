import { NewsPost } from "@/lib/genus-data";
import { isNewsStorageUrl } from "@/lib/storage-url";
import { getStoryImageVariants, storyImageMimeType } from "@/lib/story-image-variants";
import EntryMeta from "./EntryMeta";

interface ArticleCardProps {
  post: NewsPost;
  index: number;
  /** When set (preview mode), detail links keep ?preview=<value> so drafts stay reachable. */
  preview?: string;
}

export default function ArticleCard({ post, index, preview }: ArticleCardProps) {
  const isFirst = index === 0;
  const isFirstEven = index % 2 === 0; // 0-based: first card is even // 0-based: 0 is odd (1st), 1 is even (2nd)

  const articleClasses = [
    `post-${post.id}`,
    "post",
    "type-post",
    "hentry",
    isFirst ? "first" : "",
    isFirstEven ? "even" : "odd",
  ]
    .filter(Boolean)
    .join(" ");

  const postHref = preview ? `/news/${post.id}?preview=${encodeURIComponent(preview)}` : `/news/${post.id}`;

  // Estimated reading time from the excerpt text (~200 wpm).
  const readMinutes = Math.max(
    1,
    Math.round(
      (post.excerpt || post.title || "")
        .trim()
        .split(/\s+/)
        .filter(Boolean).length / 200
    )
  );

  const rawImage = post.image || '';
  // No image on the story → render no image at all. Never substitute a
  // generic photo: a story must carry its own licensed image or none.
  const hasImage = Boolean(rawImage);
  // Admin-attached images live in Supabase Storage (absolute public URLs) —
  // render them directly; rewriting them to /images/news/ would break them.
  // Derivatives (jpg/webp/avif per width) sit alongside the base as
  // <stem>-<width>.<fmt> — storyImageVariantUrl knows both URL forms.
  const storageImage = hasImage && isNewsStorageUrl(rawImage);
  const basename = hasImage
    ? rawImage.replace('/images/news/', '').replace(/\.(jpg|jpeg|png|gif|webp|avif)$/i, '')
    : '';
  const ext = hasImage ? (rawImage.match(/\.([^.\/]+)$/)?.[1] || 'jpg') : 'jpg';
  const imgSrc = storageImage ? rawImage : hasImage ? `/images/news/${basename}.${ext}` : '';
  // Only reference derivatives that actually exist on disk. <picture> does
  // not fall through on a 404, so emitting missing AVIF/WebP sources would
  // break legacy images that only have JPEG derivatives (and Storage images,
  // whose derivatives can't be verified here).
  const variants = hasImage ? getStoryImageVariants(rawImage) : [];
  // CC BY/BY-SA images legally require attribution — it travels with the
  // image everywhere the card renders (homepage masonry, /news archive).
  const credit = (() => {
    const a = post.imageAttribution?.trim();
    const lic = post.imageLicense?.trim();
    if (!a && !lic) return null;
    const isUrl = a ? /^https?:\/\//i.test(a) : false;
    let label = a ?? '';
    if (a && isUrl) {
      try { label = new URL(a).hostname.replace(/^www\./, ''); } catch { console.warn('ArticleCard: unparseable imageAttribution URL, keeping full string:', a.slice(0, 120)); }
    } else if (label.length > 80) {
      label = label.slice(0, 77) + '…';
    }
    return { a, lic, isUrl, label };
  })();

  return (
    <article className={articleClasses}>
      {hasImage && (
        <div className="post-image">
          <a className="responsive-image" href={postHref} title={post.title}>
            <picture>
              {variants.map((v) => (
                <source
                  key={`${v.format}-${v.width}`}
                  type={storyImageMimeType(v.format)}
                  srcSet={v.url}
                  media={`(min-width: ${v.width}px)`}
                />
              ))}
              <img
                className="wp-post-image"
                src={imgSrc}
                alt={post.title}
                loading="lazy"
                width={1024}
                height={633}
              />
            </picture>
          </a>
          {credit && (
            <div className="card-image-credit">
              Image:{" "}
              {credit.isUrl && credit.a ? (
                <a href={credit.a} target="_blank" rel="noopener">{credit.label}</a>
              ) : (
                credit.label
              )}
              {credit.a && credit.lic ? " · " : ""}
              {credit.lic}
            </div>
          )}
        </div>
      )}
      <header className="entry-header">
        <h2 className="summary-title">
          <a href={postHref}>{post.title}</a>
        </h2>
        <EntryMeta post={post} href={postHref} />
      </header>
      <div className="entry-summary">
        <p>{post.excerpt}</p>
        <div className="btn-group" role="group">
          <button
            className="btn btn-primary btn-sm disabled"
            disabled
            aria-label="Estimated reading time"
          >
            <span
              className="glyphicon glyphicon-time"
              aria-hidden="true"
            ></span>
            <span className="sr-only">Estimated reading time: </span>
            {readMinutes} min
          </button>
          <a className="btn btn-sm btn-primary" href={postHref}>
            Read more
          </a>
        </div>
      </div>
    </article>
  );
}
