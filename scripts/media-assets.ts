import fs from 'fs';
import path from 'path';
import { db } from '../lib/db/client';
import { eq } from 'drizzle-orm';
import { mediaAssets, editorialStories, researchPapers } from '../lib/db/schema';

// Parse arguments
const args = process.argv.slice(2);
const idArgIdx = args.indexOf('--id');
const id = idArgIdx === -1 ? undefined : args[idArgIdx + 1];
const setArgIdx = args.indexOf('--set');
const setValue = setArgIdx === -1 ? undefined : args[setArgIdx + 1];

const run = async () => {
  const withPaperAndStory = async (a: typeof mediaAssets.$inferSelect) => {
    let paper: any = null;
    if (a.paperId) {
      try {
        const rows = await db.select().from(researchPapers).where(eq(researchPapers.id, a.paperId)).limit(1);
        paper = rows[0] ?? null;
      } catch {}
    }
    let story: any = null;
    if (a.paperId && paper) {
      try {
        const rows = await db.select().from(editorialStories).where(eq(editorialStories.paperId, a.paperId)).limit(1);
        story = rows[0] ?? null;
      } catch {}
    }
    return { paper, story };
  };

  const localFileExists = (storagePath?: string | null) => {
    if (!storagePath || !storagePath.startsWith('/images/news/')) return null;
    try {
      return fs.existsSync(path.join('public', storagePath));
    } catch {
      return null;
    }
  };

  const summaryLine = (a: typeof mediaAssets.$inferSelect, paper: any | null, story: any | null) => {
    const licence = a.licenseName ?? 'unknown';
    const lp = localFileExists(a.storagePath);
    const headline = story?.headline ? story.headline.slice(0, 60) : '';
    const status = story?.status ?? 'NO STORY';
    const slug = story?.slug ?? 'NO STORY';
    const pubDate = paper ? new Date(paper.publicationDate).toISOString().slice(0, 10) : 'N/A';
    const ptitle = paper?.title ?? 'NO PAPER';
    const journal = paper?.journalName ?? 'N/A';
    const doi = paper?.doi ?? 'N/A';
    return `=== id ${a.id} | status=${a.reuseStatus} | license=${licence}\n`
      + `  paper: ${ptitle} | journal: ${journal} | doi: ${doi} | pubDate: ${pubDate}\n`
      + `  story: ${slug} | storyStatus=${status}\n`
      + `  headline: ${headline}\n`
      + `  originalUrl: ${a.originalUrl}\n`
      + `  storagePath: ${a.storagePath}\n`
      + `  caption: ${a.caption ?? ''}\n`
      + `  attribution: ${a.attribution ?? ''}\n`
      + `  copyrightHolder: ${a.copyrightHolder ?? ''}\n`
      + `  licenseUrl: ${a.licenseUrl ?? ''}\n`
      + `  localFileExists: ${lp ? 'YES' : 'NO'}`;
  };

  if (id) {
    const asset = await db.select().from(mediaAssets).where(eq(mediaAssets.id, id)).limit(1);
    if (!asset || asset.length === 0) {
      console.error(`Asset with id ${id} not found`);
      process.exit(1);
    }
    const { paper, story } = await withPaperAndStory(asset[0]);
    console.log(summaryLine(asset[0], paper, story));
    if (setValue) {
      await db.update(mediaAssets).set({ reuseStatus: setValue }).where(eq(mediaAssets.id, id));
      console.log(`\n-- Set ${id} reuseStatus -> ${setValue}`);
    }
  } else {
    // List all pending_verification assets
    const assets = await db.select().from(mediaAssets)
      .where(eq(mediaAssets.reuseStatus, 'pending_verification'));
    console.log(`pending_verification count: ${assets.length}\n`);
    for (const a of assets) {
      const { paper, story } = await withPaperAndStory(a);
      console.log(summaryLine(a, paper, story));
      console.log('---');
    }
  }
};

run().catch(e => { console.error(e); process.exit(1); });
