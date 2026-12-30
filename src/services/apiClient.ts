import JSZip from 'jszip';
import type {
  AISummary,
  AppSettings,
  Author,
  ExtractedReference,
  NotesReportEntry,
  NotesReportSummary,
  Paper,
  SearchQueryResult,
  SearchSource,
  TopicFolder,
} from '../types/scholar';
import {
  detectQueryType,
  getFolderPath,
  normalizeDoi,
  reconstructOpenAlexAbstract,
  sanitizeFolderSlug,
  stableShortHash,
} from '../utils/academicUtils';
import { blobToBase64, getPdfBlob } from './storage';

type SearchCandidate = Omit<Paper, 'folderId' | 'addedAt'>;

interface OpenAlexWork {
  id?: string;
  doi?: string;
  title?: string;
  publication_year?: number;
  cited_by_count?: number;
  referenced_works?: string[];
  abstract_inverted_index?: Record<string, number[]>;
  authorships?: { author?: { display_name?: string; orcid?: string } }[];
  primary_location?: {
    source?: { display_name?: string };
    pdf_url?: string;
  };
  open_access?: { is_oa?: boolean; oa_url?: string };
  concepts?: { display_name?: string }[];
  biblio?: { volume?: string; issue?: string; first_page?: string; last_page?: string };
}

function mapOpenAlexWork(work: OpenAlexWork): SearchCandidate | null {
  if (!work.title) return null;
  const oaId = work.id ? work.id.replace('https://openalex.org/', '') : undefined;
  const pages =
    work.biblio?.first_page && work.biblio?.last_page
      ? `${work.biblio.first_page}-${work.biblio.last_page}`
      : work.biblio?.first_page || undefined;
  return {
    id: `oa-${oaId || Math.random().toString(36).slice(2, 10)}`,
    title: work.title.replace(/\s+/g, ' ').trim(),
    authors: (work.authorships || [])
      .slice(0, 12)
      .map((a) => ({
        name: a.author?.display_name || 'Unknown Author',
        orcid: a.author?.orcid,
      })),
    year: work.publication_year || new Date().getFullYear(),
    venue: work.primary_location?.source?.display_name || 'OpenAlex Indexed Work',
    doi: normalizeDoi(work.doi),
    abstract:
      reconstructOpenAlexAbstract(work.abstract_inverted_index) ||
      'No abstract provided by OpenAlex for this record.',
    citationCount: work.cited_by_count || 0,
    referenceCount: work.referenced_works?.length || 0,
    referencedWorks: (work.referenced_works || [])
      .map((id) => id.replace('https://openalex.org/', ''))
      .slice(0, 40),
    source: 'openalex',
    openAlexId: oaId,
    pdfUrl: work.primary_location?.pdf_url || work.open_access?.oa_url || undefined,
    isOpenAccess: Boolean(work.open_access?.is_oa || work.primary_location?.pdf_url),
    tags: [],
    concepts: (work.concepts || [])
      .slice(0, 5)
      .map((c) => c.display_name || '')
      .filter(Boolean),
    volume: work.biblio?.volume,
    issue: work.biblio?.issue,
    pages,
    url: work.id,
  };
}

async function searchOpenAlex(
  query: string,
  detectedType: 'doi' | 'author' | 'keywords',
  doi?: string
): Promise<SearchCandidate[]> {
  let url = '';
  if (detectedType === 'doi' && doi) {
    url = `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(doi)}`;
  } else {
    const param =
      detectedType === 'author'
        ? `filter=raw_author_name.search:${encodeURIComponent(query)}`
        : `search=${encodeURIComponent(query)}`;
    url = `https://api.openalex.org/works?${param}&per-page=10&sort=cited_by_count:desc`;
  }

  const res = await fetch(url);
  if (!res.ok) throw new Error(`OpenAlex returned HTTP ${res.status}`);
  const data = await res.json();
  const list: OpenAlexWork[] = detectedType === 'doi' ? [data] : data.results || [];
  return list.map(mapOpenAlexWork).filter((p): p is SearchCandidate => Boolean(p));
}

async function searchCrossref(
  query: string,
  detectedType: 'doi' | 'author' | 'keywords',
  doi?: string
): Promise<SearchCandidate[]> {
  const url =
    detectedType === 'doi' && doi
      ? `https://api.crossref.org/works/${encodeURIComponent(doi)}`
      : detectedType === 'author'
      ? `https://api.crossref.org/works?query.author=${encodeURIComponent(query)}&rows=8`
      : `https://api.crossref.org/works?query.bibliographic=${encodeURIComponent(query)}&rows=8`;

  const res = await fetch(url);
  if (!res.ok) throw new Error(`Crossref returned HTTP ${res.status}`);
  const json = await res.json();
  const items = detectedType === 'doi' ? [json.message] : json.message?.items || [];

  return items
    .filter((item: Record<string, unknown>) => item && Array.isArray(item.title) && item.title[0])
    .map((item: Record<string, unknown>): SearchCandidate => {
      const authorsRaw = (item.author as { given?: string; family?: string }[]) || [];
      const authors: Author[] = authorsRaw.slice(0, 12).map((a) => ({
        name: [a.given, a.family].filter(Boolean).join(' ') || 'Unknown Author',
      }));
      const issued = item.issued as { 'date-parts'?: number[][] } | undefined;
      const year = issued?.['date-parts']?.[0]?.[0] || new Date().getFullYear();
      const abstractRaw = typeof item.abstract === 'string' ? item.abstract : '';
      const abstractClean = abstractRaw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      const links = (item.link as { URL?: string; 'content-type'?: string }[]) || [];
      const pdfLink = links.find((l) => l['content-type']?.includes('pdf'))?.URL;
      const containerTitle = Array.isArray(item['container-title'])
        ? String(item['container-title'][0] || '')
        : undefined;

      return {
        id: `cr-${String(item.DOI || Math.random().toString(36).slice(2, 10)).replace(/[^a-zA-Z0-9]/g, '_')}`,
        title: String((item.title as string[])[0]).replace(/\s+/g, ' ').trim(),
        authors: authors.length ? authors : [{ name: 'Unknown Author' }],
        year,
        venue: containerTitle || 'Crossref Indexed Publication',
        doi: normalizeDoi(String(item.DOI || '')),
        abstract: abstractClean || 'No abstract deposited in Crossref metadata for this record.',
        citationCount: Number(item['is-referenced-by-count'] || 0),
        referenceCount: Number(item['references-count'] || 0),
        source: 'crossref',
        pdfUrl: pdfLink,
        isOpenAccess: Boolean(pdfLink),
        tags: [],
        volume: item.volume ? String(item.volume) : undefined,
        issue: item.issue ? String(item.issue) : undefined,
        pages: item.page ? String(item.page) : undefined,
        url: item.URL ? String(item.URL) : undefined,
      };
    });
}

async function searchEuropePMC(
  query: string,
  detectedType: 'doi' | 'author' | 'keywords',
  doi?: string
): Promise<SearchCandidate[]> {
  const q = detectedType === 'doi' && doi ? `DOI:"${doi}"` : query;
  const url = `https://www.ebi.ac.uk/europepmc/webservices/rest/search?query=${encodeURIComponent(
    q
  )}&format=json&pageSize=8&resultType=core`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Europe PMC returned HTTP ${res.status}`);
  const data = await res.json();
  const list = data?.resultList?.result || [];

  return list.map((item: Record<string, unknown>): SearchCandidate => {
    const authorStr = typeof item.authorString === 'string' ? item.authorString : '';
    const authors: Author[] = authorStr
      ? authorStr
          .split(',')
          .map((s) => ({ name: s.trim().replace(/\.$/, '') }))
          .filter((a) => a.name)
          .slice(0, 12)
      : [{ name: 'Unknown Author' }];
    const pmcid = item.pmcid ? String(item.pmcid) : undefined;
    const isOA = item.isOpenAccess === 'Y' || Boolean(pmcid);
    const pdfUrl = pmcid
      ? `https://europepmc.org/backend/ptpmcrender.fcgi?accid=${encodeURIComponent(pmcid)}&blobtype=pdf`
      : undefined;

    return {
      id: `epmc-${String(item.id || Math.random().toString(36).slice(2, 10))}`,
      title: String(item.title || 'Untitled').replace(/\.$/, '').trim(),
      authors,
      year: parseInt(String(item.pubYear || ''), 10) || new Date().getFullYear(),
      venue: String(item.journalTitle || 'Europe PMC'),
      doi: normalizeDoi(typeof item.doi === 'string' ? item.doi : undefined),
      abstract: String(item.abstractText || 'No abstract available from Europe PMC.').replace(/<[^>]+>/g, ''),
      citationCount: Number(item.citedByCount || 0),
      source: 'europepmc',
      pmcid,
      pdfUrl,
      isOpenAccess: isOA,
      tags: [],
      volume: item.journalVolume ? String(item.journalVolume) : undefined,
      issue: item.issue ? String(item.issue) : undefined,
      pages: item.pageInfo ? String(item.pageInfo) : undefined,
    };
  });
}

async function searchBackendConnector(
  source: 'semanticscholar' | 'scopus' | 'wos',
  query: string,
  doi: string | undefined,
  apiKey: string
): Promise<SearchCandidate[]> {
  const res = await fetch('/api/search/connector', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ source, query, doi, apiKey, limit: 8 }),
  });
  const payload = await res.json();
  if (!res.ok) {
    throw new Error(payload.error || `${source} search failed`);
  }

  if (source === 'semanticscholar') {
    const items = payload.data?.data || [];
    return items
      .filter((item: Record<string, unknown>) => item && item.title)
      .map((item: Record<string, unknown>): SearchCandidate => {
        const ext = (item.externalIds as { DOI?: string }) || {};
        const oa = (item.openAccessPdf as { url?: string }) || {};
        const authors = ((item.authors as { name?: string }[]) || []).map((a) => ({
          name: a.name || 'Unknown Author',
        }));
        return {
          id: `s2-${String(item.paperId || Math.random().toString(36).slice(2, 9))}`,
          title: String(item.title),
          authors: authors.length ? authors : [{ name: 'Unknown Author' }],
          year: Number(item.year) || new Date().getFullYear(),
          venue: String(item.venue || 'Semantic Scholar'),
          doi: normalizeDoi(ext.DOI),
          abstract: String(item.abstract || 'No abstract available from Semantic Scholar.'),
          citationCount: Number(item.citationCount || 0),
          referenceCount: Number(item.referenceCount || 0),
          source: 'semanticscholar',
          pdfUrl: oa.url,
          isOpenAccess: Boolean(oa.url),
          tags: [],
          url: item.url ? String(item.url) : undefined,
        };
      });
  }

  if (source === 'scopus') {
    const entries = payload.data?.['search-results']?.entry || [];
    return entries
      .filter((e: Record<string, unknown>) => e && e['dc:title'])
      .map((e: Record<string, unknown>): SearchCandidate => {
        const dateStr = String(e['prism:coverDate'] || '');
        const year = parseInt(dateStr.slice(0, 4), 10) || new Date().getFullYear();
        return {
          id: `scopus-${String(e['dc:identifier'] || Math.random().toString(36).slice(2, 9)).replace(/[^a-zA-Z0-9]/g, '_')}`,
          title: String(e['dc:title']),
          authors: [{ name: String(e['dc:creator'] || 'Unknown Author') }],
          year,
          venue: String(e['prism:publicationName'] || 'Scopus'),
          doi: normalizeDoi(e['prism:doi'] ? String(e['prism:doi']) : undefined),
          abstract: String(e['dc:description'] || 'Abstract requires Scopus institutional entitlement.'),
          citationCount: Number(e['citedby-count'] || 0),
          source: 'scopus',
          isOpenAccess: e.openaccessFlag === true || e.openaccessFlag === 'true',
          tags: [],
          volume: e['prism:volume'] ? String(e['prism:volume']) : undefined,
          pages: e['prism:pageRange'] ? String(e['prism:pageRange']) : undefined,
        };
      });
  }

  if (source === 'wos') {
    const hits = payload.data?.hits || [];
    return hits.map((h: Record<string, unknown>): SearchCandidate => {
      const names = h.names as { authors?: { displayName?: string }[] } | undefined;
      const src = h.source as { sourceTitle?: string; publishYear?: number; volume?: string } | undefined;
      const ids = h.identifiers as { doi?: string } | undefined;
      const citations = h.citations as { count?: number }[] | undefined;
      return {
        id: `wos-${String(h.uid || Math.random().toString(36).slice(2, 9)).replace(/[^a-zA-Z0-9]/g, '_')}`,
        title: String(h.title || 'Untitled Web of Science Record'),
        authors: (names?.authors || []).map((a) => ({ name: a.displayName || 'Unknown Author' })),
        year: Number(src?.publishYear) || new Date().getFullYear(),
        venue: String(src?.sourceTitle || 'Web of Science'),
        doi: normalizeDoi(ids?.doi),
        abstract: 'Retrieved from Web of Science Starter API.',
        citationCount: Number(citations?.[0]?.count || 0),
        source: 'wos',
        tags: [],
        volume: src?.volume,
      };
    });
  }

  return [];
}

export async function runAcademicSearch(
  rawQuery: string,
  sources: SearchSource[],
  settings: AppSettings
): Promise<SearchQueryResult> {
  const { type, normalizedQuery, doi } = detectQueryType(rawQuery);
  const errors: { source: SearchSource; message: string }[] = [];

  const tasks = sources.map(async (src) => {
    try {
      if (src === 'openalex') return await searchOpenAlex(normalizedQuery, type, doi);
      if (src === 'crossref') return await searchCrossref(normalizedQuery, type, doi);
      if (src === 'europepmc') return await searchEuropePMC(normalizedQuery, type, doi);
      if (src === 'semanticscholar') {
        return await searchBackendConnector(
          'semanticscholar',
          normalizedQuery,
          doi,
          settings.apiKeys.semanticScholarApiKey
        );
      }
      if (src === 'scopus') {
        return await searchBackendConnector(
          'scopus',
          normalizedQuery,
          doi,
          settings.apiKeys.scopusApiKey
        );
      }
      if (src === 'wos') {
        return await searchBackendConnector(
          'wos',
          normalizedQuery,
          doi,
          settings.apiKeys.wosApiKey
        );
      }
      return [];
    } catch (err: unknown) {
      errors.push({
        source: src,
        message: err instanceof Error ? err.message : `${src} request failed`,
      });
      return [];
    }
  });

  const results = await Promise.all(tasks);
  const flat = results.flat();

  // Deduplicate by normalized DOI or lowercase title
  const seen = new Set<string>();
  const deduped: SearchCandidate[] = [];
  for (const item of flat) {
    const key = normalizeDoi(item.doi) || item.title.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }

  return {
    papers: deduped,
    errors,
    detectedType: type,
    detectedDoi: doi,
  };
}

export async function fetchOpenAlexReferences(
  paper: Paper,
  maxCount: number,
  signal?: AbortSignal
): Promise<SearchCandidate[]> {
  let refIds: string[] = (paper.referencedWorks || []).slice(0, maxCount);

  if (refIds.length === 0 && (paper.openAlexId || paper.doi)) {
    const lookup = paper.openAlexId
      ? `https://api.openalex.org/works/${encodeURIComponent(paper.openAlexId)}`
      : `https://api.openalex.org/works/https://doi.org/${encodeURIComponent(
          normalizeDoi(paper.doi) || paper.doi || ''
        )}`;
    const res = await fetch(lookup, { signal });
    if (res.ok) {
      const work: OpenAlexWork = await res.json();
      refIds = (work.referenced_works || [])
        .map((id) => id.replace('https://openalex.org/', ''))
        .slice(0, maxCount);
    }
  }

  if (refIds.length === 0) return [];

  const filter = refIds.join('|');
  const batchUrl = `https://api.openalex.org/works?filter=openalex:${encodeURIComponent(
    filter
  )}&per-page=${Math.min(maxCount, 20)}`;
  const batchRes = await fetch(batchUrl, { signal });
  if (!batchRes.ok) {
    throw new Error(`OpenAlex batch references returned HTTP ${batchRes.status}`);
  }
  const data = await batchRes.json();
  return ((data.results || []) as OpenAlexWork[])
    .map(mapOpenAlexWork)
    .filter((p): p is SearchCandidate => Boolean(p));
}

export async function fetchSemanticScholarReferences(
  paper: Paper,
  maxCount: number,
  apiKey: string,
  signal?: AbortSignal
): Promise<SearchCandidate[]> {
  if (!paper.doi) return [];
  const res = await fetch('/api/crawl/semanticscholar', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ doi: normalizeDoi(paper.doi), apiKey, limit: maxCount }),
    signal,
  });
  if (!res.ok) return [];
  const payload = await res.json();
  const list = payload.data || [];
  return list
    .map((entry: { citedPaper?: Record<string, unknown> }) => entry.citedPaper)
    .filter((c: Record<string, unknown> | undefined): c is Record<string, unknown> =>
      Boolean(c && c.title)
    )
    .map((c: Record<string, unknown>): SearchCandidate => {
      const ext = (c.externalIds as { DOI?: string }) || {};
      const oa = (c.openAccessPdf as { url?: string }) || {};
      return {
        id: `s2-${String(c.paperId || Math.random().toString(36).slice(2, 9))}`,
        title: String(c.title),
        authors: ((c.authors as { name?: string }[]) || []).map((a) => ({
          name: a.name || 'Unknown Author',
        })),
        year: Number(c.year) || new Date().getFullYear(),
        venue: String(c.venue || 'Semantic Scholar'),
        doi: normalizeDoi(ext.DOI),
        abstract: String(c.abstract || 'Referenced work discovered via citation crawler.'),
        citationCount: Number(c.citationCount || 0),
        source: 'semanticscholar',
        pdfUrl: oa.url,
        isOpenAccess: Boolean(oa.url),
        tags: [],
      };
    });
}

function parseCrossrefReferences(
  refs: Record<string, unknown>[],
  maxCount: number,
  fallbackYear: number
): SearchCandidate[] {
  const candidates: SearchCandidate[] = [];
  const seenIds = new Set<string>();
  for (const r of refs.slice(0, maxCount)) {
    const title = String(r['article-title'] || r['volume-title'] || r.unstructured || '').trim();
    if (!title) continue;
    const authorName = typeof r.author === 'string' ? r.author : 'Unknown Author';
    const yearNum = parseInt(String(r.year || ''), 10);
    const rawKey = String(r.DOI || `${title}|${authorName}|${r.year || ''}|${r.key || ''}`);
    const slug = rawKey.replace(/[^a-zA-Z0-9]/g, '_').slice(0, 24);
    const baseId = `cr-ref-${slug}_${stableShortHash(rawKey)}`;
    let uniqueId = baseId;
    let suffix = 1;
    while (seenIds.has(uniqueId)) {
      uniqueId = `${baseId}_${suffix++}`;
    }
    seenIds.add(uniqueId);
    candidates.push({
      id: uniqueId,
      title: title.slice(0, 180),
      authors: [{ name: authorName }],
      year: Number.isFinite(yearNum) ? yearNum : fallbackYear,
      venue: String(r['journal-title'] || 'Crossref Reference'),
      doi: normalizeDoi(typeof r.DOI === 'string' ? r.DOI : undefined),
      abstract: 'Discovered via Crossref reference graph traversal.',
      citationCount: 0,
      source: 'crossref',
      tags: [],
    });
  }
  return candidates;
}

export async function fetchCrossrefReferences(
  paper: Paper,
  maxCount: number,
  signal?: AbortSignal
): Promise<SearchCandidate[]> {
  const doi = normalizeDoi(paper.doi);
  if (!doi) return [];
  const res = await fetch(`https://api.crossref.org/works/${encodeURIComponent(doi)}`, {
    signal,
  });
  if (!res.ok) return [];
  const data = await res.json();
  const refs = (data?.message?.reference || []) as Record<string, unknown>[];
  return parseCrossrefReferences(refs, maxCount, paper.year - 1);
}

export interface DoiEnrichmentResult {
  doi: string;
  paper: SearchCandidate;
  references: SearchCandidate[];
  sourcesUsed: string[];
}

export function isPlaceholderAbstract(text?: string): boolean {
  if (!text) return true;
  const trimmed = text.trim().toLowerCase();
  return (
    trimmed.length < 25 ||
    trimmed.includes('no abstract') ||
    trimmed.includes('added from structured ai citation extraction') ||
    trimmed.includes('discovered via crossref reference graph') ||
    trimmed.includes('referenced work discovered via citation crawler') ||
    trimmed.includes('imported from bibtex entry')
  );
}

async function fetchCrossrefWorkRaw(
  doi: string,
  signal?: AbortSignal
): Promise<{ candidate: SearchCandidate | undefined; rawRefs: Record<string, unknown>[] }> {
  const res = await fetch(`https://api.crossref.org/works/${encodeURIComponent(doi)}`, { signal });
  if (!res.ok) return { candidate: undefined, rawRefs: [] };
  const json = await res.json();
  const item = json?.message as Record<string, unknown> | undefined;
  if (!item || !Array.isArray(item.title) || !item.title[0]) {
    return { candidate: undefined, rawRefs: [] };
  }
  const authorsRaw = (item.author as { given?: string; family?: string }[]) || [];
  const authors: Author[] = authorsRaw.slice(0, 12).map((a) => ({
    name: [a.given, a.family].filter(Boolean).join(' ') || 'Unknown Author',
  }));
  const issued = item.issued as { 'date-parts'?: number[][] } | undefined;
  const year = issued?.['date-parts']?.[0]?.[0] || new Date().getFullYear();
  const abstractRaw = typeof item.abstract === 'string' ? item.abstract : '';
  const abstractClean = abstractRaw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const links = (item.link as { URL?: string; 'content-type'?: string }[]) || [];
  const pdfLink = links.find((l) => l['content-type']?.includes('pdf'))?.URL;
  const containerTitle = Array.isArray(item['container-title'])
    ? String(item['container-title'][0] || '')
    : undefined;

  const candidate: SearchCandidate = {
    id: `cr-${String(item.DOI || doi).replace(/[^a-zA-Z0-9]/g, '_')}`,
    title: String((item.title as string[])[0]).replace(/\s+/g, ' ').trim(),
    authors: authors.length ? authors : [{ name: 'Unknown Author' }],
    year,
    venue: containerTitle || 'Crossref Indexed Publication',
    doi: normalizeDoi(String(item.DOI || doi)),
    abstract: abstractClean || 'No abstract deposited in Crossref metadata for this record.',
    citationCount: Number(item['is-referenced-by-count'] || 0),
    referenceCount: Number(item['references-count'] || 0),
    source: 'crossref',
    pdfUrl: pdfLink,
    isOpenAccess: Boolean(pdfLink),
    tags: [],
    volume: item.volume ? String(item.volume) : undefined,
    issue: item.issue ? String(item.issue) : undefined,
    pages: item.page ? String(item.page) : undefined,
    url: item.URL ? String(item.URL) : undefined,
  };
  const rawRefs = (item.reference || []) as Record<string, unknown>[];
  return { candidate, rawRefs };
}

export interface DoiAbstractResult {
  doi: string;
  abstract: string;
  source: string;
}

export async function fetchAbstractFromDoi(
  rawDoiOrUrl: string,
  semanticScholarApiKey = '',
  signal?: AbortSignal
): Promise<DoiAbstractResult> {
  const doi = normalizeDoi(rawDoiOrUrl);
  if (!doi) {
    throw new Error('Invalid DOI format. Use a DOI like 10.1038/s41586-021-03819-2 or https://doi.org/...');
  }

  try {
    const oaList = await searchOpenAlex(doi, 'doi', doi);
    const oaPaper = oaList[0];
    if (oaPaper && !isPlaceholderAbstract(oaPaper.abstract)) {
      return { doi, abstract: oaPaper.abstract, source: 'OpenAlex' };
    }
  } catch {
    // try Crossref next
  }

  try {
    const crRes = await fetchCrossrefWorkRaw(doi, signal);
    const crPaper = crRes.candidate;
    if (crPaper && !isPlaceholderAbstract(crPaper.abstract)) {
      return { doi, abstract: crPaper.abstract, source: 'Crossref' };
    }
  } catch {
    // try Europe PMC next
  }

  try {
    const epmcList = await searchEuropePMC(doi, 'doi', doi);
    const epmcPaper = epmcList[0];
    if (epmcPaper && !isPlaceholderAbstract(epmcPaper.abstract)) {
      return { doi, abstract: epmcPaper.abstract, source: 'Europe PMC' };
    }
  } catch {
    // try next source
  }

  try {
    const s2List = await searchBackendConnector(
      'semanticscholar',
      doi,
      doi,
      semanticScholarApiKey
    );
    const s2Paper = s2List[0];
    if (s2Paper && !isPlaceholderAbstract(s2Paper.abstract)) {
      return { doi, abstract: s2Paper.abstract, source: 'Semantic Scholar' };
    }
  } catch {
    // ignore optional fallback error
  }

  throw new Error(
    `No abstract found for DOI "${doi}" across OpenAlex, Crossref, Europe PMC, or Semantic Scholar.`
  );
}

export async function enrichPaperFromDoi(
  rawDoiOrUrl: string,
  maxRefs = 15,
  signal?: AbortSignal,
  semanticScholarApiKey = ''
): Promise<DoiEnrichmentResult> {
  const doi = normalizeDoi(rawDoiOrUrl);
  if (!doi) {
    throw new Error('Invalid DOI format. Paste a DOI like 10.1038/s41586-021-03819-2 or its https://doi.org/... link.');
  }

  const [oaRes, crRes] = await Promise.allSettled([
    searchOpenAlex(doi, 'doi', doi),
    fetchCrossrefWorkRaw(doi, signal),
  ]);

  const oaPaper = oaRes.status === 'fulfilled' ? oaRes.value[0] : undefined;
  const crPaper = crRes.status === 'fulfilled' ? crRes.value.candidate : undefined;
  const crRawRefs = crRes.status === 'fulfilled' ? crRes.value.rawRefs : [];

  if (!oaPaper && !crPaper) {
    throw new Error(`No metadata found for DOI "${doi}" on OpenAlex or Crossref.`);
  }

  const sourcesUsed: string[] = [];
  if (oaPaper) sourcesUsed.push('OpenAlex');
  if (crPaper) sourcesUsed.push('Crossref');

  // Choose best abstract across OpenAlex, Crossref, Europe PMC, and Semantic Scholar
  let abstract = '';
  if (oaPaper && !isPlaceholderAbstract(oaPaper.abstract)) {
    abstract = oaPaper.abstract;
  } else if (crPaper && !isPlaceholderAbstract(crPaper.abstract)) {
    abstract = crPaper.abstract;
  } else {
    try {
      const epmcList = await searchEuropePMC(doi, 'doi', doi);
      const epmcPaper = epmcList[0];
      if (epmcPaper && !isPlaceholderAbstract(epmcPaper.abstract)) {
        abstract = epmcPaper.abstract;
        sourcesUsed.push('Europe PMC');
      }
    } catch {
      // ignore optional fallback failure
    }
    if (!abstract) {
      try {
        const s2List = await searchBackendConnector(
          'semanticscholar',
          doi,
          doi,
          semanticScholarApiKey
        );
        const s2Paper = s2List[0];
        if (s2Paper && !isPlaceholderAbstract(s2Paper.abstract)) {
          abstract = s2Paper.abstract;
          sourcesUsed.push('Semantic Scholar');
        }
      } catch {
        // ignore optional fallback failure
      }
    }
  }

  const base = oaPaper || crPaper!;
  const merged: SearchCandidate = {
    ...base,
    doi,
    title: oaPaper?.title || crPaper?.title || base.title,
    authors: oaPaper?.authors?.length ? oaPaper.authors : crPaper?.authors || base.authors,
    year: oaPaper?.year || crPaper?.year || base.year,
    venue: oaPaper?.venue || crPaper?.venue || base.venue,
    volume: oaPaper?.volume || crPaper?.volume,
    issue: oaPaper?.issue || crPaper?.issue,
    pages: oaPaper?.pages || crPaper?.pages,
    citationCount: Math.max(oaPaper?.citationCount || 0, crPaper?.citationCount || 0),
    referenceCount: Math.max(oaPaper?.referenceCount || 0, crPaper?.referenceCount || 0),
    pdfUrl: oaPaper?.pdfUrl || crPaper?.pdfUrl,
    isOpenAccess: Boolean(oaPaper?.isOpenAccess || crPaper?.isOpenAccess || oaPaper?.pdfUrl || crPaper?.pdfUrl),
    abstract:
      abstract ||
      oaPaper?.abstract ||
      crPaper?.abstract ||
      'No abstract deposited in OpenAlex, Crossref, or Europe PMC for this DOI.',
    concepts: oaPaper?.concepts || [],
    openAlexId: oaPaper?.openAlexId,
    referencedWorks: oaPaper?.referencedWorks || [],
    url: `https://doi.org/${doi}`,
  };

  // Fetch richer reference records from OpenAlex when available, reusing Crossref refs directly
  const crRefs = parseCrossrefReferences(crRawRefs, maxRefs, merged.year - 1);
  let oaRefs: SearchCandidate[] = [];
  if ((merged.referencedWorks?.length || 0) > 0) {
    try {
      const dummyPaper: Paper = {
        ...merged,
        folderId: 'folder-inbox',
        addedAt: new Date().toISOString(),
      };
      oaRefs = await fetchOpenAlexReferences(dummyPaper, maxRefs, signal);
    } catch {
      // OpenAlex may rate-limit batch calls; fall back cleanly to Crossref references
      oaRefs = [];
    }
  }

  const rawRefs: SearchCandidate[] = [...oaRefs, ...crRefs];

  const seenKeys = new Set<string>();
  const references: SearchCandidate[] = [];
  for (const ref of rawRefs) {
    const key = normalizeDoi(ref.doi) || ref.title.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    references.push(ref);
    if (references.length >= maxRefs) break;
  }

  return { doi, paper: merged, references, sourcesUsed };
}

export async function requestGeminiSummary(paper: Paper, fullText?: string): Promise<AISummary> {
  let pdfBase64: string | undefined;
  let pdfMimeType: string | undefined;

  if (paper.localPdfId) {
    const stored = await getPdfBlob(paper.localPdfId);
    if (stored && stored.blob.size < 10 * 1024 * 1024) {
      pdfBase64 = await blobToBase64(stored.blob);
      pdfMimeType = stored.blob.type || 'application/pdf';
    }
  }

  const res = await fetch('/api/ai/summarize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: paper.title,
      authors: paper.authors.map((a) => a.name).join(', '),
      year: paper.year,
      venue: paper.venue,
      abstract: paper.abstract,
      fullText,
      pdfBase64,
      pdfMimeType,
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Summarization failed with HTTP ${res.status}`);
  }
  return data.summary as AISummary;
}

export async function requestGeminiCategorization(
  paper: Pick<Paper, 'title' | 'abstract' | 'concepts'>,
  folders: TopicFolder[]
): Promise<{ folderId: string; suggestedTags: string[]; rationale?: string }> {
  const res = await fetch('/api/ai/categorize', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: paper.title,
      abstract: paper.abstract,
      concepts: paper.concepts,
      folders: folders.map((f) => ({ id: f.id, name: f.name, parentId: f.parentId })),
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Gemini categorization unavailable');
  }
  return data;
}

export interface NotesReportOptions {
  topic?: string;
  mode?: 'state_of_art' | 'summary';
  language?: 'auto' | 'hr' | 'en';
  includeAbstracts?: boolean;
}

export async function requestGeminiNotesReport(
  entries: NotesReportEntry[],
  options: NotesReportOptions = {}
): Promise<NotesReportSummary> {
  const res = await fetch('/api/ai/summarize-notes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      entries,
      topic: options.topic || '',
      mode: options.mode || 'state_of_art',
      language: options.language || 'auto',
      includeAbstracts: Boolean(options.includeAbstracts),
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Notes summarization failed with HTTP ${res.status}`);
  }
  return data.summary as NotesReportSummary;
}

export async function extractReferencesFromPdf(
  paper: Paper,
  uploadedFile?: File
): Promise<{ references: ExtractedReference[]; count: number; model: string }> {
  let pdfBase64: string | undefined;
  let pdfMimeType = 'application/pdf';
  let pdfUrl: string | undefined;

  if (uploadedFile) {
    if (uploadedFile.size > 12 * 1024 * 1024) {
      throw new Error('Selected PDF exceeds the 12 MB limit for reference extraction.');
    }
    pdfBase64 = await blobToBase64(uploadedFile);
    pdfMimeType = uploadedFile.type || 'application/pdf';
  } else if (paper.localPdfId) {
    const stored = await getPdfBlob(paper.localPdfId);
    if (stored) {
      if (stored.blob.size > 12 * 1024 * 1024) {
        throw new Error('Attached PDF exceeds the 12 MB limit for reference extraction.');
      }
      pdfBase64 = await blobToBase64(stored.blob);
      pdfMimeType = stored.blob.type || 'application/pdf';
    }
  } else if (paper.pdfUrl) {
    pdfUrl = paper.pdfUrl;
  }

  if (!pdfBase64 && !pdfUrl) {
    throw new Error('No PDF attached to this paper. Upload a PDF file to extract references.');
  }

  const res = await fetch('/api/ai/extract-references', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pdfBase64,
      pdfMimeType,
      pdfUrl,
      paperTitle: paper.title,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `PDF reference extraction failed with HTTP ${res.status}`);
  }
  return {
    references: Array.isArray(data.references) ? (data.references as ExtractedReference[]) : [],
    count: Number(data.count || 0),
    model: String(data.model || 'gemini-helium'),
  };
}

export interface PdfReadResult {
  metadata: {
    title: string;
    authors: string[];
    year?: number;
    venue: string;
    doi: string;
    volume: string;
    issue: string;
    pages: string;
    abstract: string;
  };
  plainText: string;
  model: string;
}

export async function readPdfWithGemini(
  source: { file?: File; localPdfId?: string; pdfUrl?: string; fileName?: string }
): Promise<PdfReadResult> {
  let pdfBase64: string | undefined;
  let pdfMimeType = 'application/pdf';
  let pdfUrl: string | undefined;

  if (source.file) {
    if (source.file.size > 12 * 1024 * 1024) {
      throw new Error('Selected PDF exceeds the 12 MB limit for AI text extraction.');
    }
    pdfBase64 = await blobToBase64(source.file);
    pdfMimeType = source.file.type || 'application/pdf';
  } else if (source.localPdfId) {
    const stored = await getPdfBlob(source.localPdfId);
    if (stored) {
      if (stored.blob.size > 12 * 1024 * 1024) {
        throw new Error('Attached PDF exceeds the 12 MB limit for AI text extraction.');
      }
      pdfBase64 = await blobToBase64(stored.blob);
      pdfMimeType = stored.blob.type || 'application/pdf';
    }
  } else if (source.pdfUrl) {
    pdfUrl = source.pdfUrl;
  }

  if (!pdfBase64 && !pdfUrl) {
    throw new Error('No PDF source available for text extraction.');
  }

  const res = await fetch('/api/ai/read-pdf', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pdfBase64,
      pdfMimeType,
      pdfUrl,
      fileName: source.fileName || source.file?.name,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `PDF read failed with HTTP ${res.status}`);
  }
  return {
    metadata: data.metadata,
    plainText: String(data.plainText || ''),
    model: String(data.model || 'gemini-helium'),
  };
}

export async function downloadOaPdfBlob(
  pdfUrl: string
): Promise<{ blob: Blob; size: number } | null> {
  if (!pdfUrl || !/^https?:\/\//i.test(pdfUrl)) return null;
  try {
    const res = await fetch(`/api/pdf/proxy?url=${encodeURIComponent(pdfUrl)}`);
    if (!res.ok) return null;
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const blob = await res.blob();
    if (blob.size < 1024 || blob.size > 20 * 1024 * 1024) return null;
    const looksLikePdf = contentType.includes('pdf') || contentType.includes('octet-stream');
    if (!looksLikePdf) {
      // Quick magic byte check (%PDF)
      const head = await blob.slice(0, 5).text();
      if (!head.startsWith('%PDF')) return null;
    }
    return { blob: blob.type === 'application/pdf' ? blob : new Blob([blob], { type: 'application/pdf' }), size: blob.size };
  } catch {
    return null;
  }
}

export async function searchOpenAlexByQuery(query: string): Promise<SearchCandidate[]> {
  const cleaned = query.trim();
  if (!cleaned) return [];
  const { type, normalizedQuery, doi } = detectQueryType(cleaned);
  return searchOpenAlex(normalizedQuery, type, doi);
}

export function triggerFileDownload(content: string | Blob, filename: string, mimeType?: string): void {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType || 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadSinglePdf(paper: Paper): Promise<void> {
  const filename = `${sanitizeFolderSlug(paper.title)}_${paper.year}.pdf`;
  if (paper.localPdfId) {
    const stored = await getPdfBlob(paper.localPdfId);
    if (stored) {
      triggerFileDownload(stored.blob, stored.name || filename);
      return;
    }
  }
  if (!paper.pdfUrl) {
    throw new Error('No open-access or local PDF is attached to this paper.');
  }
  const proxyRes = await fetch(`/api/pdf/proxy?url=${encodeURIComponent(paper.pdfUrl)}`);
  if (!proxyRes.ok) {
    throw new Error('Direct download blocked by publisher. Opening PDF URL externally instead.');
  }
  const blob = await proxyRes.blob();
  triggerFileDownload(blob, filename, 'application/pdf');
}

export async function exportLibraryAsCategorizedZip(
  papers: Paper[],
  folders: TopicFolder[],
  onProgress?: (msg: string) => void
): Promise<{ attachedCount: number; downloadedCount: number; failedCount: number }> {
  const zip = new JSZip();
  let attachedCount = 0;
  let downloadedCount = 0;
  let failedCount = 0;

  const manifest = {
    exportedAt: new Date().toISOString(),
    totalPapers: papers.length,
    folders: folders.map((f) => ({
      id: f.id,
      name: f.name,
      parentId: f.parentId,
      path: getFolderPath(f.id, folders).join('/'),
    })),
    papers: papers.map((p) => ({
      id: p.id,
      title: p.title,
      authors: p.authors.map((a) => a.name),
      year: p.year,
      venue: p.venue,
      doi: p.doi,
      folderPath: getFolderPath(p.folderId, folders).join('/'),
      tags: p.tags,
      pdfUrl: p.pdfUrl,
      localPdfName: p.localPdfName,
      summary: p.summary?.tldr,
    })),
  };

  zip.file('metadata.json', JSON.stringify(manifest, null, 2));

  for (let i = 0; i < papers.length; i++) {
    const paper = papers[i];
    const folderParts = getFolderPath(paper.folderId, folders);
    const dir = folderParts.join('/');
    const baseName = `${sanitizeFolderSlug(paper.title)}_${paper.year}`;

    // Always include a lightweight record summary note inside the topic subfolder
    const noteText = [
      `# ${paper.title}`,
      `Authors: ${paper.authors.map((a) => a.name).join(', ')}`,
      `Year: ${paper.year}`,
      paper.venue ? `Venue: ${paper.venue}` : '',
      paper.doi ? `DOI: https://doi.org/${paper.doi}` : '',
      paper.pdfUrl ? `Open Access URL: ${paper.pdfUrl}` : '',
      '',
      '## Abstract',
      paper.abstract,
      paper.summary ? `\n## AI TL;DR\n${paper.summary.tldr}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    zip.file(`${dir}/${baseName}.txt`, noteText);

    if (paper.localPdfId) {
      onProgress?.(`Packaging attached PDF (${i + 1}/${papers.length}): ${paper.title.slice(0, 32)}…`);
      const stored = await getPdfBlob(paper.localPdfId);
      if (stored) {
        zip.file(`${dir}/${baseName}.pdf`, stored.blob);
        attachedCount++;
        continue;
      }
    }

    if (paper.pdfUrl && paper.isOpenAccess) {
      onProgress?.(`Fetching OA PDF (${i + 1}/${papers.length}): ${paper.title.slice(0, 32)}…`);
      try {
        const res = await fetch(`/api/pdf/proxy?url=${encodeURIComponent(paper.pdfUrl)}`);
        if (res.ok) {
          const contentType = res.headers.get('content-type') || '';
          if (contentType.includes('pdf') || contentType.includes('octet-stream')) {
            const blob = await res.blob();
            if (blob.size > 1000) {
              zip.file(`${dir}/${baseName}.pdf`, blob);
              downloadedCount++;
              continue;
            }
          }
        }
        failedCount++;
      } catch {
        failedCount++;
      }
    }
  }

  onProgress?.('Compressing categorized ZIP archive…');
  const zipBlob = await zip.generateAsync({ type: 'blob' });
  const dateStamp = new Date().toISOString().slice(0, 10);
  triggerFileDownload(zipBlob, `ScholarGraph_Library_${dateStamp}.zip`, 'application/zip');

  return { attachedCount, downloadedCount, failedCount };
}
