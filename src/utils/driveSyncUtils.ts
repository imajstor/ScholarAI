import type { AppSettings, GraphEdge, Paper, TopicFolder } from '../types/scholar';
import { dedupeById, formatPdfFilename, getFolderPath, stableShortHash } from './academicUtils';

export type DriveAssetCategory = 'pdfs' | 'texts' | 'metadata' | 'summary' | 'notes';

export interface DriveFileRef {
  driveFileId: string;
  name: string;
  path?: string;
  size?: number;
  updatedAt: string;
}

export interface DriveTextRef {
  driveFileId: string;
  name?: string;
  path?: string;
  updatedAt: string;
}

export interface PaperFileLinks {
  baseName: string;
  pdf?: string;
  text?: string;
  metadata: string;
  summary?: string;
  notes?: string;
}

export type DrivePreferences = Partial<
  Pick<AppSettings, 'defaultBibStyle' | 'theme' | 'autoCategorizeOnIngest' | 'activeSources'>
>;

export interface DriveLibraryManifest {
  version: string;
  updatedAt: string;
  folders: TopicFolder[];
  papers: Paper[];
  edges: GraphEdge[];
  preferences?: DrivePreferences;
  pdfFiles: Record<string, DriveFileRef>;
  textFiles: Record<string, DriveTextRef>;
  metadataFiles: Record<string, DriveTextRef>;
  summaryFiles: Record<string, DriveTextRef>;
  notesFiles: Record<string, DriveTextRef>;
  fileIndex: Record<string, PaperFileLinks>;
}

export const DRIVE_MANIFEST_VERSION = '3.0-drive';

const VALID_SOURCES = new Set<Paper['source']>([
  'openalex',
  'crossref',
  'europepmc',
  'semanticscholar',
  'scopus',
  'wos',
  'bibtex',
  'pdf',
  'manual',
]);

/**
 * Computes a 60-char-capped companion filename base (no extension), so
 * `<base>.pdf` and `<base>.txt` share the exact same name and max 60 chars.
 * Example:
 *  "A Segment Level Risk-Based Model for Optimizing Track Geometry Inspection Intervals", 2026
 *  -> "A_Segment_Level_Risk_Based_Model_for_Optimizing_Tra_2026" (56 chars; + ".pdf"/".txt" = 60 chars)
 */
export function formatPaperAssetBaseName(
  title: string,
  year?: number | string,
  maxTotalLength = 60
): string {
  return formatPdfFilename(title, year, maxTotalLength).replace(/\.pdf$/i, '');
}

/**
 * Builds deterministic, collision-free <=60-char base names for all papers in a library.
 * If two papers share the same title prefix and year, a short hash suffix is inserted
 * before `_YYYY` while keeping `<base>.pdf` / `<base>.txt` <= 60 characters total.
 */
export function buildUniquePaperBaseNames(
  papers: Pick<Paper, 'id' | 'title' | 'year'>[],
  maxTotalLength = 60
): Map<string, string> {
  const map = new Map<string, string>();
  const used = new Set<string>();
  const maxBaseLen = Math.max(8, maxTotalLength - 4); // reserve 4 chars for ".pdf" / ".txt"

  for (const paper of papers) {
    let candidate = formatPaperAssetBaseName(paper.title, paper.year, maxTotalLength);
    if (used.has(candidate.toLowerCase())) {
      const hash = stableShortHash(paper.id).slice(0, 4);
      const rawYear = paper.year !== undefined && paper.year !== null ? String(paper.year).trim() : '';
      const validYear = /^\d{4}$/.test(rawYear) ? rawYear : '';
      const suffix = validYear ? `_${hash}_${validYear}` : `_${hash}`;
      const stemMax = Math.max(1, maxBaseLen - suffix.length);
      const cleanedTitle = (paper.title || '')
        .replace(/\.pdf$/i, '')
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-zA-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
      const stem = cleanedTitle.slice(0, stemMax).replace(/_+$/g, '') || 'paper';
      candidate = `${stem}${suffix}`;
    }
    used.add(candidate.toLowerCase());
    map.set(paper.id, candidate);
  }

  return map;
}

export function buildPaperFileLinks(
  paper: Paper,
  baseName: string,
  options: {
    hasPdf: boolean;
    hasText: boolean;
    hasSummary: boolean;
    hasNotes: boolean;
  }
): PaperFileLinks {
  return {
    baseName,
    ...(options.hasPdf ? { pdf: `pdfs/${baseName}.pdf` } : {}),
    ...(options.hasText ? { text: `texts/${baseName}.txt` } : {}),
    metadata: `metadata/${baseName}.txt`,
    ...(options.hasSummary ? { summary: `summary/${baseName}.txt` } : {}),
    ...(options.hasNotes ? { notes: `notes/${baseName}.txt` } : {}),
  };
}

export function buildFileIndex(
  papers: Paper[],
  baseNames: Map<string, string>,
  pdfTexts: Record<string, string>,
  pdfFiles?: Record<string, DriveFileRef>,
  textFiles?: Record<string, DriveTextRef>
): Record<string, PaperFileLinks> {
  const index: Record<string, PaperFileLinks> = {};
  for (const paper of papers) {
    const baseName = baseNames.get(paper.id) || formatPaperAssetBaseName(paper.title, paper.year);
    const hasPdf = Boolean(
      paper.localPdfId && (!pdfFiles || pdfFiles[paper.localPdfId] || paper.localPdfName)
    );
    const hasText = Boolean(
      (pdfTexts[paper.id] && pdfTexts[paper.id].trim().length > 0) ||
        (textFiles && textFiles[paper.id])
    );
    const hasSummary = Boolean(paper.summary);
    const hasNotes = Boolean(paper.notes && paper.notes.trim().length > 0);
    index[paper.id] = buildPaperFileLinks(paper, baseName, {
      hasPdf,
      hasText,
      hasSummary,
      hasNotes,
    });
  }
  return index;
}

export function formatPaperMetadataText(
  paper: Paper,
  folders: TopicFolder[],
  links?: PaperFileLinks
): string {
  const authors = (paper.authors || []).map((a) => a.name).filter(Boolean).join(', ') || 'Unknown Author';
  const folderPath = getFolderPath(paper.folderId, folders).join(' / ');
  const lines: string[] = [
    `Title: ${paper.title}`,
    `Authors: ${authors}`,
    `Year: ${paper.year}`,
    paper.venue ? `Venue: ${paper.venue}` : '',
    paper.volume ? `Volume: ${paper.volume}` : '',
    paper.issue ? `Issue: ${paper.issue}` : '',
    paper.pages ? `Pages: ${paper.pages}` : '',
    paper.doi ? `DOI: ${paper.doi}` : '',
    paper.doi ? `DOI URL: https://doi.org/${paper.doi}` : '',
    paper.openAlexId ? `OpenAlex ID: ${paper.openAlexId}` : '',
    paper.pmcid ? `PMCID: ${paper.pmcid}` : '',
    paper.url ? `URL: ${paper.url}` : '',
    paper.pdfUrl ? `PDF URL: ${paper.pdfUrl}` : '',
    `Citation Count: ${paper.citationCount ?? 0}`,
    `Source: ${paper.source}`,
    `Folder: ${folderPath}`,
    paper.tags?.length ? `Tags: ${paper.tags.join(', ')}` : '',
    paper.concepts?.length ? `Concepts: ${paper.concepts.join(', ')}` : '',
    `Paper ID: ${paper.id}`,
    `Added At: ${paper.addedAt}`,
    paper.updatedAt ? `Updated At: ${paper.updatedAt}` : '',
  ].filter(Boolean);

  if (links) {
    lines.push('', 'Linked Files:');
    if (links.pdf) lines.push(`- PDF: ${links.pdf}`);
    if (links.text) lines.push(`- Full Text: ${links.text}`);
    lines.push(`- Metadata: ${links.metadata}`);
    if (links.summary) lines.push(`- AI Summary: ${links.summary}`);
    if (links.notes) lines.push(`- Notes: ${links.notes}`);
  }

  lines.push('', 'Abstract:', paper.abstract?.trim() || '(No abstract recorded)');
  return lines.join('\n');
}

export function formatPaperSummaryText(paper: Paper): string | null {
  if (!paper.summary) return null;
  const s = paper.summary;
  const authors = (paper.authors || []).map((a) => a.name).filter(Boolean).join(', ');
  const lines: string[] = [
    `Title: ${paper.title}`,
    authors ? `Authors: ${authors}` : '',
    `Year: ${paper.year}`,
    paper.doi ? `DOI: ${paper.doi}` : '',
    `Model: ${s.model || 'AI'}`,
    `Generated At: ${s.generatedAt || ''}`,
    '',
    'TL;DR:',
    s.tldr || '(empty)',
    '',
    'Research Problem:',
    s.researchProblem || '(empty)',
    '',
    'Methodology:',
    s.methodology || '(empty)',
    '',
    'Key Findings:',
    ...(s.keyFindings && s.keyFindings.length > 0
      ? s.keyFindings.map((f) => `- ${f}`)
      : ['(none)']),
    '',
    'Limitations & Future Work:',
    s.limitationsAndFutureWork || '(empty)',
  ].filter((l, idx) => l !== '' || idx > 0);

  if (s.extractedCitations && s.extractedCitations.length > 0) {
    lines.push('', 'Extracted References:');
    s.extractedCitations.forEach((c, idx) => {
      const cAuthors = (c.authors || []).join(', ');
      const parts = [
        `${idx + 1}.`,
        cAuthors ? `${cAuthors}.` : '',
        c.year ? `(${c.year}).` : '',
        c.title,
        c.doi ? `[DOI: ${c.doi}]` : '',
      ].filter(Boolean);
      lines.push(parts.join(' '));
    });
  }

  return lines.join('\n');
}

export function formatPaperNotesText(paper: Paper): string | null {
  const cleaned = (paper.notes || '').trim();
  if (!cleaned) return null;
  const authors = (paper.authors || []).map((a) => a.name).filter(Boolean).join(', ');
  const lines: string[] = [
    `Title: ${paper.title}`,
    authors ? `Authors: ${authors}` : '',
    `Year: ${paper.year}`,
    paper.doi ? `DOI: ${paper.doi}` : '',
    '',
    'Personal Reading Notes:',
    cleaned,
  ].filter((l, idx) => l !== '' || idx > 0);
  return lines.join('\n');
}

export function buildDriveManifest(
  papers: Paper[],
  folders: TopicFolder[],
  edges: GraphEdge[],
  settings: AppSettings,
  pdfFiles: Record<string, DriveFileRef>,
  textFiles: Record<string, DriveTextRef>,
  updatedAt: string = new Date().toISOString(),
  extra?: {
    metadataFiles?: Record<string, DriveTextRef>;
    summaryFiles?: Record<string, DriveTextRef>;
    notesFiles?: Record<string, DriveTextRef>;
    fileIndex?: Record<string, PaperFileLinks>;
  }
): DriveLibraryManifest {
  const safePapers = dedupeById(papers);
  const safeFolders = dedupeById(folders);
  const safeEdges = dedupeById(edges);

  const preferences: DrivePreferences = {
    defaultBibStyle: settings.defaultBibStyle,
    theme: settings.theme,
    autoCategorizeOnIngest: settings.autoCategorizeOnIngest,
    activeSources: settings.activeSources,
  };

  const metadataFiles = { ...(extra?.metadataFiles || {}) };
  const summaryFiles = { ...(extra?.summaryFiles || {}) };
  const notesFiles = { ...(extra?.notesFiles || {}) };

  const baseNames = buildUniquePaperBaseNames(safePapers);
  const fileIndex: Record<string, PaperFileLinks> =
    extra?.fileIndex ||
    buildFileIndex(
      safePapers,
      baseNames,
      Object.fromEntries(Object.keys(textFiles).map((id) => [id, '1'])),
      pdfFiles,
      textFiles
    );

  return {
    version: DRIVE_MANIFEST_VERSION,
    updatedAt,
    folders: safeFolders,
    papers: safePapers,
    edges: safeEdges,
    preferences,
    pdfFiles: { ...pdfFiles },
    textFiles: { ...textFiles },
    metadataFiles,
    summaryFiles,
    notesFiles,
    fileIndex,
  };
}

function parseTextRefMap(raw: unknown): Record<string, DriveTextRef> {
  const out: Record<string, DriveTextRef> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (val && typeof val === 'object' && typeof (val as { driveFileId?: unknown }).driveFileId === 'string') {
      const ref = val as Record<string, unknown>;
      out[key] = {
        driveFileId: String(ref.driveFileId),
        ...(typeof ref.name === 'string' ? { name: ref.name } : {}),
        ...(typeof ref.path === 'string' ? { path: ref.path } : {}),
        updatedAt: typeof ref.updatedAt === 'string' ? ref.updatedAt : new Date().toISOString(),
      };
    }
  }
  return out;
}

export function parseDriveManifest(raw: unknown): DriveLibraryManifest | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  const rawFolders = Array.isArray(obj.folders) ? obj.folders : [];
  const rawPapers = Array.isArray(obj.papers) ? obj.papers : [];
  const rawEdges = Array.isArray(obj.edges) ? obj.edges : [];

  const folders: TopicFolder[] = dedupeById(
    rawFolders
      .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object' && (f as { id?: unknown }).id))
      .map((f) => ({
        id: String(f.id),
        name: String(f.name || 'Untitled Folder'),
        parentId: f.parentId ? String(f.parentId) : null,
        color: typeof f.color === 'string' && f.color.trim() ? f.color : '#2563EB',
        description: typeof f.description === 'string' ? f.description : undefined,
        createdAt: typeof f.createdAt === 'string' ? f.createdAt : new Date().toISOString(),
      }))
  );

  const papers: Paper[] = dedupeById(
    rawPapers
      .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object' && (p as { id?: unknown }).id))
      .map((p) => ({
        ...(p as unknown as Paper),
        id: String(p.id),
        title: String(p.title || 'Untitled Publication'),
        authors: Array.isArray(p.authors) ? (p.authors as Paper['authors']) : [],
        year: typeof p.year === 'number' && Number.isFinite(p.year) ? p.year : new Date().getFullYear(),
        abstract: typeof p.abstract === 'string' ? p.abstract : '',
        citationCount: typeof p.citationCount === 'number' && Number.isFinite(p.citationCount) ? p.citationCount : 0,
        source: VALID_SOURCES.has(p.source as Paper['source']) ? (p.source as Paper['source']) : 'manual',
        folderId: typeof p.folderId === 'string' && p.folderId ? p.folderId : 'folder-inbox',
        tags: Array.isArray(p.tags) ? (p.tags as string[]).map(String) : [],
        addedAt: typeof p.addedAt === 'string' ? p.addedAt : new Date().toISOString(),
      }))
  );

  const edges: GraphEdge[] = dedupeById(
    rawEdges
      .filter(
        (e): e is Record<string, unknown> =>
          Boolean(
            e &&
              typeof e === 'object' &&
              (e as { id?: unknown }).id &&
              (e as { source?: unknown }).source &&
              (e as { target?: unknown }).target
          )
      )
      .map((e) => ({
        id: String(e.id),
        source: String(e.source),
        target: String(e.target),
        type: e.type === 'similarity' ? 'similarity' : 'citation',
        weight: typeof e.weight === 'number' && Number.isFinite(e.weight) ? e.weight : 1,
        label: typeof e.label === 'string' ? e.label : undefined,
      }))
  );

  const pdfFiles: Record<string, DriveFileRef> = {};
  if (obj.pdfFiles && typeof obj.pdfFiles === 'object') {
    for (const [key, val] of Object.entries(obj.pdfFiles as Record<string, unknown>)) {
      if (val && typeof val === 'object' && typeof (val as { driveFileId?: unknown }).driveFileId === 'string') {
        const ref = val as Record<string, unknown>;
        pdfFiles[key] = {
          driveFileId: String(ref.driveFileId),
          name: typeof ref.name === 'string' ? ref.name : `${key}.pdf`,
          ...(typeof ref.path === 'string' ? { path: ref.path } : {}),
          size: typeof ref.size === 'number' ? ref.size : undefined,
          updatedAt: typeof ref.updatedAt === 'string' ? ref.updatedAt : new Date().toISOString(),
        };
      }
    }
  }

  const textFiles = parseTextRefMap(obj.textFiles);
  const metadataFiles = parseTextRefMap(obj.metadataFiles);
  const summaryFiles = parseTextRefMap(obj.summaryFiles);
  const notesFiles = parseTextRefMap(obj.notesFiles);

  const fileIndex: Record<string, PaperFileLinks> = {};
  if (obj.fileIndex && typeof obj.fileIndex === 'object') {
    for (const [paperId, val] of Object.entries(obj.fileIndex as Record<string, unknown>)) {
      if (val && typeof val === 'object') {
        const entry = val as Record<string, unknown>;
        if (typeof entry.baseName === 'string' && typeof entry.metadata === 'string') {
          fileIndex[paperId] = {
            baseName: entry.baseName,
            metadata: entry.metadata,
            ...(typeof entry.pdf === 'string' ? { pdf: entry.pdf } : {}),
            ...(typeof entry.text === 'string' ? { text: entry.text } : {}),
            ...(typeof entry.summary === 'string' ? { summary: entry.summary } : {}),
            ...(typeof entry.notes === 'string' ? { notes: entry.notes } : {}),
          };
        }
      }
    }
  }

  const preferences =
    obj.preferences && typeof obj.preferences === 'object'
      ? (obj.preferences as DrivePreferences)
      : undefined;

  return {
    version: typeof obj.version === 'string' ? obj.version : DRIVE_MANIFEST_VERSION,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : new Date(0).toISOString(),
    folders,
    papers,
    edges,
    preferences,
    pdfFiles,
    textFiles,
    metadataFiles,
    summaryFiles,
    notesFiles,
    fileIndex,
  };
}

export function mergePapersWithDriveAndLocal(
  drivePapers: Paper[],
  localPapers: Paper[],
  drivePdfFiles: Record<string, DriveFileRef>
): Paper[] {
  const localById = new Map(localPapers.map((p) => [p.id, p]));
  return drivePapers.map((dp) => {
    const localMatch = localById.get(dp.id);
    if (dp.localPdfId && drivePdfFiles[dp.localPdfId]) {
      return {
        ...dp,
        isOpenAccess: true,
      };
    }
    if (localMatch?.localPdfId) {
      return {
        ...dp,
        localPdfId: localMatch.localPdfId,
        localPdfName: localMatch.localPdfName,
        localPdfSize: localMatch.localPdfSize,
        isOpenAccess: true,
      };
    }
    return dp;
  });
}

export function isRemoteNewer(remoteUpdatedAt?: string | null, localUpdatedAt?: string | null): boolean {
  const remoteMs = remoteUpdatedAt ? Date.parse(remoteUpdatedAt) : 0;
  const localMs = localUpdatedAt ? Date.parse(localUpdatedAt) : 0;
  if (!Number.isFinite(remoteMs) || remoteMs <= 0) return false;
  if (!Number.isFinite(localMs) || localMs <= 0) return true;
  return remoteMs > localMs;
}
