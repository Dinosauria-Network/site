import { db } from '../lib/db/client';
import { ingestionRuns, sourceCursors, researchPapers, authors, paperAuthors } from '../lib/db/schema';
import { eq } from 'drizzle-orm';
import { parseSinceArg } from '../lib/ingestion/crossref-adapter';
import { classifyDinosaur, extractDinosaurProbability } from '../lib/ai/jev-style';
import { europePmcAdapter } from '../lib/ingestion/europe-pmc';
import { arxivAdapter } from '../lib/ingestion/arxiv';
import { crossrefAdapter } from '../lib/ingestion/crossref-adapter';
import { journalCrossrefAdapter } from '../lib/ingestion/crossref-journals';
import { rssAdapter } from '../lib/ingestion/rss';
import { resolveAbstract, abstractOutcomeMetadata } from '../lib/ingestion/abstracts';
import { stripTags } from '../lib/license';

const adapters = [europePmcAdapter, arxivAdapter, crossrefAdapter, journalCrossrefAdapter, rssAdapter];

/**
 * --adapter europe-pmc|arxiv|crossref|crossref-journals|rss   run just one source
 * default (no flag)                                       run all four
 * --limit N                                               max NEW papers per adapter (default 5)
 * Names are case-insensitive.
 */
const adapterArg = (() => {
  const i = process.argv.indexOf('--adapter');
  if (i < 0) return null;
  const name = (process.argv[i + 1] || '').toLowerCase().replace(/[^a-z]/g, '');
  const key = { europepmc: 'europe-pmc', europe: 'europe-pmc', arxiv: 'arxiv', crossref: 'crossref', crossrefjournals: 'crossref-journals', journals: 'crossref-journals', rss: 'rss' }[name];
  if (!key) { console.error('bad --adapter value:', process.argv[i + 1], '(expected europe-pmc, arxiv, crossref, crossref-journals or rss)'); process.exit(1); }
  return key;
})();
const selected = adapterArg
  ? adapters.filter((a) => a.sourceName.toLowerCase().replace(/[^a-z]/g, '') === adapterArg.replace(/[^a-z]/g, ''))
  : adapters;
if (!selected.length) { console.error('no adapter matched', adapterArg); process.exit(1); }

const run = async () => {
  for (const adapter of selected) {
    const runId = (await db.insert(ingestionRuns).values({ source: adapter.sourceName, status: 'running', startedAt: new Date() }).returning({ id: ingestionRuns.id }))[0].id;
    try {
      const cursorRow = await db.select().from(sourceCursors).where(eq(sourceCursors.source, adapter.sourceName)).limit(1);
      const cursor = cursorRow[0]?.cursor || undefined;

      // Crossref keyword sweep: deposit-date window (default last 3 days).
      // --since YYYY-MM-DD (also YYYY / YYYY-MM accepted) · --since all to disable.
      const since = parseSinceArg(process.argv, 3);

      const { records, nextCursor, done } = await adapter.discover(cursor, since);

      // Dedup BEFORE capping — otherwise duplicate rows swallow the --limit budget.
      const capFlag = process.argv.indexOf('--limit');
      const cap = capFlag >= 0 ? Math.max(1, parseInt(process.argv[capFlag + 1], 10) || 5) : 5;
      const fresh: typeof records = [];
      for (const r of records) {
        if (fresh.length >= cap) break;
        const existing = await db.select().from(researchPapers).where(
          r.doi ? eq(researchPapers.doi, r.doi) : eq(researchPapers.title, (r.title || '').slice(0, 200))
        ).limit(1);
        if (existing.length) continue;
        fresh.push(r);
      }
      console.log(`${adapter.sourceName}: ${records.length} discovered, ${fresh.length} new (cap=${cap})`);

      // Insert papers — DB unique on DOI prevents duplicates.
      // Classification circuit-breaker: after 5 consecutive Jev-Style
      // failures assume an outage and stop calling it for this adapter run;
      // the skipped papers stay unscored for editorial:classify / next run.
      let classifyFailStreak = 0;
      let classifySkipped = 0;
      for (const r of fresh) {
        const inserted = await db.insert(researchPapers).values({
          title: r.title?.slice(0, 500) || 'Untitled',
          doi: r.doi || null,
          abstract: r.abstract ? r.abstract.slice(0, 4000) : null,
          publicationDate: r.publicationDate ?? null,
          journalName: r.journalName || null,
          publisher: r.publisher || null,
          peerReviewStatus: r.peerReviewStatus ?? 'unknown',
          studyType: null,
          metadata: (r.rawMetadata || {}) as any,
        }).onConflictDoNothing().returning({ id: researchPapers.id });

        // Resolve the paper id (inserted now, or pre-existing on conflict).
        let paperId = inserted[0]?.id;
        if (!paperId && r.doi) {
          const existing = await db.select({ id: researchPapers.id }).from(researchPapers).where(eq(researchPapers.doi, r.doi)).limit(1);
          paperId = existing[0]?.id;
        }
        if (!paperId) {
          const existing = await db.select({ id: researchPapers.id }).from(researchPapers).where(eq(researchPapers.title, (r.title || '').slice(0, 500))).limit(1);
          paperId = existing[0]?.id;
        }

        // Persist the ordered author list (authors + paperAuthors) so authors
        // can be looked up across papers in the future.
        if (paperId && Array.isArray(r.authors) && r.authors.length) {
          for (let i = 0; i < r.authors.length; i++) {
            const a = r.authors[i];
            if (!a?.fullName) continue;
            const matchCond = a.orcid ? eq(authors.orcid, a.orcid) : eq(authors.fullName, a.fullName);
            const existingAuthor = await db.select({ id: authors.id }).from(authors).where(matchCond).limit(1);
            let authorId = existingAuthor[0]?.id;
            if (!authorId) {
              const ins = await db.insert(authors).values({
                fullName: a.fullName,
                orcid: a.orcid || null,
                institution: a.institution || null,
              }).returning({ id: authors.id });
              authorId = ins[0]?.id;
            }
            if (authorId) {
              await db.insert(paperAuthors).values({
                paperId,
                authorId,
                authorOrder: i,
              }).onConflictDoNothing();
            }
          }
        }
        // Enrich a missing abstract — multi-provider resolver; a paywalled
        // publisher refusal (Elsevier 401/403) is recorded as
        // publisher-access-unavailable in metadata, never collapsed to "missing".
        let abstractText = r.abstract || '';
        if (r.doi && !r.abstract) {
          try {
            const result = await resolveAbstract(r.doi);
            const meta = abstractOutcomeMetadata(r.rawMetadata, result) as any;
            if (result.status === 'found') {
              abstractText = stripTags(result.abstract).slice(0, 4000);
              await db.update(researchPapers).set({ abstract: abstractText, metadata: meta }).where(eq(researchPapers.doi, r.doi));
              console.log(`  abstract: ${result.source} enriched`);
            } else {
              await db.update(researchPapers).set({ metadata: meta }).where(eq(researchPapers.doi, r.doi));
              const why = result.attempts.filter((a) => a.outcome !== 'skipped').map((a) => `${a.provider}:${a.outcome}`).join(', ');
              console.log(`  abstract: ${result.status} (${why})`);
            }
          } catch (e) {
            // Optional path, but failures must be visible (fail-loud).
            console.warn('  WARN abstract enrichment failed for', r.doi ?? r.title?.slice(0, 40) ?? '(untitled)', '—', String(e).slice(0, 160));
          }
        }
        // Jev-Style classification — PERSISTED to editorial_score. (This used
        // to only log the probability and discard it, so every fresh paper
        // needed a second call from editorial:classify to ever get scored.)
        // Optional path: a provider outage leaves the paper unscored for the
        // classify step / next run, and the failure stays visible in the log.
        if ((process.env.JEVSTYLE_API_KEY || process.env.OPENROUTER_API_KEY) && r.title) {
          if (classifyFailStreak >= 5) {
            classifySkipped++;
          } else {
            try {
              const cls = await classifyDinosaur(r.title + ' ' + abstractText, process.env.JEVSTYLE_API_KEY || '');
              const prob = extractDinosaurProbability(cls);
              if (prob === null) throw new Error('no numeric dinosaur probability in response');
              // Score provenance (fetch current metadata so we merge rather
              // than clobber the abstract-enrichment outcome written above).
              const classifier = {
                provider: typeof cls?.provider === 'string' ? cls.provider : 'JevStyle',
                model: typeof cls?.model === 'string' ? cls.model : null,
                at: new Date().toISOString(),
              };
              if (paperId) {
                const cur = await db.select({ metadata: researchPapers.metadata }).from(researchPapers).where(eq(researchPapers.id, paperId)).limit(1);
                const meta = (cur[0]?.metadata && typeof cur[0].metadata === 'object' && !Array.isArray(cur[0].metadata))
                  ? cur[0].metadata as Record<string, unknown>
                  : {};
                await db.update(researchPapers).set({ editorialScore: prob, metadata: { ...meta, classifier } }).where(eq(researchPapers.id, paperId));
              }
              classifyFailStreak = 0;
              console.log('  classified:', r.title?.slice(0, 40), 'dinosaur prob:', prob.toFixed(3), `(${classifier.provider}${classifier.model ? `/${classifier.model}` : ''})`);
            } catch (e) {
              classifyFailStreak++;
              // Optional path, but failures must be visible (fail-loud).
              console.warn('  WARN classification failed for', r.doi ?? r.title?.slice(0, 40) ?? '(untitled)', '—', String(e).slice(0, 200));
            }
          }
        }
      }

      if (classifySkipped) {
        console.warn(`  WARN Jev-Style classification skipped for ${classifySkipped} paper(s) — provider appears down; papers left unscored for editorial:classify`);
      }

      // Update cursor
      await db.insert(sourceCursors).values({ source: adapter.sourceName, cursor: nextCursor || null, updatedAt: new Date() }).onConflictDoNothing();
      await db.update(sourceCursors).set({ cursor: nextCursor || null, updatedAt: new Date() }).where(eq(sourceCursors.source, adapter.sourceName));

      await db.update(ingestionRuns).set({ status: done ? 'completed' : 'partial', recordsDiscovered: records.length, completedAt: new Date() }).where(eq(ingestionRuns.id, runId));
      console.log(adapter.sourceName, 'saved:', fresh.length, 'done=', done);
    } catch (e: any) {
      await db.update(ingestionRuns).set({ status: 'failed', errors: String(e).slice(0, 500), completedAt: new Date() }).where(eq(ingestionRuns.id, runId));
      console.error(adapter.sourceName, 'failed:', e.message || e);
    }
  }
};

run();
