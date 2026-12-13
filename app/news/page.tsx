import { getPublishedStoriesPaginated } from "@/lib/db/stories";
import { previewValue } from "@/lib/preview";
import ArticleCard from "@/components/ArticleCard";
import MasonryGrid from "@/components/MasonryGrid";
import PostsPagination from "@/components/PostsPagination";
import { pageTitle, SITE_NAME } from "@/lib/site";

export const revalidate = 3600;

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const sp = await searchParams;
  const page = Math.max(1, parseInt(String(sp.page || "1"), 10) || 1);
  return {
    title: page === 1 ? pageTitle("News Archive") : pageTitle(`News Archive - Page ${page}`),
    description: `Archive of dinosaur news and paleontology discoveries - ${SITE_NAME}`,
    alternates: {
      canonical: page === 1 ? "/news" : `/news?page=${page}`,
    },
  };
}

const PER_PAGE = 10;

export default async function NewsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const sp = await searchParams;
  const page = Math.max(1, parseInt(String(sp.page || "1"), 10) || 1);
  const preview = previewValue(sp);
  const { posts, totalPages, currentPage } = await getPublishedStoriesPaginated(
    page,
    PER_PAGE,
    { includeDrafts: preview !== null }
  );

  return (
    <MasonryGrid>
      <div className="page-header" />

      {posts.map((post, index) => (
        <ArticleCard key={post.id} post={post} index={index} preview={preview ?? undefined} />
      ))}

      <PostsPagination
        basePath="/news"
        currentPage={currentPage}
        totalPages={totalPages}
      />
    </MasonryGrid>
  );
}
