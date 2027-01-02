import type {
  Author,
  BibliographyStyle,
  ExtractedReference,
  GraphEdge,
  NotesReportSummary,
  Paper,
  TopicFolder,
} from '../types/scholar';

const DOI_REGEX = /\b(10\.\d{4,9}\/[-._;()/:A-Z0-9]+)\b/i;

export function detectQueryType(rawQuery: string): {
  type: 'doi' | 'author' | 'keywords';
  normalizedQuery: string;
  doi?: string;
} {
  const trimmed = rawQuery.trim();
  const strippedUrl = trimmed
    .replace(/^https?:\/\/(dx\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '');

  const match = strippedUrl.match(DOI_REGEX);
  if (match && (strippedUrl === match[1] || strippedUrl.length <= match[1].length + 6)) {
    return {
      type: 'doi',
      normalizedQuery: match[1].replace(/[.,;]+$/, ''),
      doi: match[1].replace(/[.,;]+$/, '').toLowerCase(),
    };
  }

  if (
    /^author:\s*/i.test(trimmed) ||
    /^[A-Z][a-z]+,\s*[A-Z]\.?/.test(trimmed)
  ) {
    return {
      type: 'author',
      normalizedQuery: trimmed.replace(/^author:\s*/i, '').trim(),
    };
  }

  return {
    type: 'keywords',
    normalizedQuery: trimmed,
  };
}

export function normalizeDoi(doi?: string): string | undefined {
  if (!doi) return undefined;
  const cleaned = doi
    .trim()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '')
    .replace(/[.,;]+$/, '')
    .toLowerCase();
  return DOI_REGEX.test(cleaned) ? cleaned : undefined;
}

export function buildGoogleScholarUrl(paper: Pick<Paper, 'title' | 'doi'>): string {
  const query = paper.doi ? `"${paper.doi}"` : paper.title;
  return `https://scholar.google.com/scholar?q=${encodeURIComponent(query)}`;
}

export function buildResearchGateUrl(paper: Pick<Paper, 'title' | 'authors'>): string {
  const firstAuthor = paper.authors[0]?.name ? ` ${paper.authors[0].name}` : '';
  return `https://www.researchgate.net/search/publication?q=${encodeURIComponent(
    `${paper.title}${firstAuthor}`
  )}`;
}

export function splitAuthorName(name: string): { first: string; last: string } {
  const clean = name.trim();
  if (!clean) return { first: '', last: 'Unknown' };
  if (clean.includes(',')) {
    const [last, first] = clean.split(',').map((s) => s.trim());
    return { first: first || '', last: last || 'Unknown' };
  }
  const parts = clean.split(/\s+/);
  if (parts.length === 1) return { first: '', last: parts[0] };
  return {
    first: parts.slice(0, -1).join(' '),
    last: parts[parts.length - 1],
  };
}

function getInitials(firstName: string): string {
  return firstName
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => `${p[0].toUpperCase()}.`)
    .join(' ');
}

function getInitialsCompact(firstName: string): string {
  return firstName
    .split(/\s+/)
    .filter(Boolean)
    .map((p) => `${p[0].toUpperCase()}.`)
    .join('');
}

export function formatAuthorsShort(authors: Author[]): string {
  if (!authors || authors.length === 0) return 'Unknown Author';
  const first = splitAuthorName(authors[0].name).last;
  if (authors.length === 1) return first;
  if (authors.length === 2) {
    return `${first} & ${splitAuthorName(authors[1].name).last}`;
  }
  return `${first} et al.`;
}

function formatAuthorsAPA(authors: Author[]): string {
  if (!authors.length) return 'Unknown Author.';
  const formatted = authors.map((a) => {
    const { first, last } = splitAuthorName(a.name);
    const initials = getInitials(first);
    return initials ? `${last}, ${initials}` : last;
  });
  if (formatted.length === 1) return formatted[0];
  if (formatted.length <= 20) {
    return `${formatted.slice(0, -1).join(', ')}, & ${formatted[formatted.length - 1]}`;
  }
  return `${formatted.slice(0, 19).join(', ')}, ... ${formatted[formatted.length - 1]}`;
}

function formatAuthorsMLA(authors: Author[]): string {
  if (!authors.length) return 'Unknown Author.';
  if (authors.length === 1) {
    const { first, last } = splitAuthorName(authors[0].name);
    return first ? `${last}, ${first}.` : `${last}.`;
  }
  if (authors.length === 2) {
    const a1 = splitAuthorName(authors[0].name);
    const a2 = splitAuthorName(authors[1].name);
    return `${a1.last}, ${a1.first}, and ${a2.first} ${a2.last}.`;
  }
  const a1 = splitAuthorName(authors[0].name);
  return `${a1.last}, ${a1.first}, et al.`;
}

function formatAuthorsChicago(authors: Author[]): string {
  if (!authors.length) return 'Unknown Author.';
  if (authors.length === 1) {
    const { first, last } = splitAuthorName(authors[0].name);
    return first ? `${last}, ${first}.` : `${last}.`;
  }
  const firstAuthor = splitAuthorName(authors[0].name);
  const rest = authors.slice(1).map((a) => a.name.trim());
  if (rest.length === 1) {
    return `${firstAuthor.last}, ${firstAuthor.first}, and ${rest[0]}.`;
  }
  if (authors.length <= 10) {
    return `${firstAuthor.last}, ${firstAuthor.first}, ${rest
      .slice(0, -1)
      .join(', ')}, and ${rest[rest.length - 1]}.`;
  }
  return `${firstAuthor.last}, ${firstAuthor.first}, ${rest.slice(0, 6).join(', ')}, et al.`;
}

function formatAuthorsIEEE(authors: Author[]): string {
  if (!authors.length) return 'Unknown Author';
  const formatted = authors.map((a) => {
    const { first, last } = splitAuthorName(a.name);
    const initials = getInitials(first);
    return initials ? `${initials} ${last}` : last;
  });
  if (formatted.length === 1) return formatted[0];
  if (formatted.length === 2) return `${formatted[0]} and ${formatted[1]}`;
  if (formatted.length > 6) return `${formatted[0]} et al.`;
  return `${formatted.slice(0, -1).join(', ')}, and ${formatted[formatted.length - 1]}`;
}

function formatAuthorsHarvard(authors: Author[]): string {
  if (!authors.length) return 'Unknown Author';
  const formatted = authors.map((a) => {
    const { first, last } = splitAuthorName(a.name);
    const initials = getInitialsCompact(first);
    return initials ? `${last}, ${initials}` : last;
  });
  if (formatted.length === 1) return formatted[0];
  if (formatted.length === 2) return `${formatted[0]} and ${formatted[1]}`;
  if (formatted.length === 3) return `${formatted[0]}, ${formatted[1]} and ${formatted[2]}`;
  return `${formatted[0]} et al.`;
}

function formatAuthorsMDPI(authors: Author[]): string {
  if (!authors.length) return 'Unknown Author';
  return authors
    .map((a) => {
      const { first, last } = splitAuthorName(a.name);
      const initials = getInitialsCompact(first);
      return initials ? `${last}, ${initials}` : last;
    })
    .join('; ');
}

export function formatCitation(
  paper: Paper,
  style: BibliographyStyle,
  index?: number
): string {
  const year = paper.year || 'n.d.';
  const titleClean = paper.title.trim().replace(/\.$/, '');
  const venue = paper.venue?.trim() || 'Preprint / Working Paper';
  const doiLink = paper.doi ? `https://doi.org/${normalizeDoi(paper.doi) || paper.doi}` : '';
  const volIssue = paper.volume
    ? `${paper.volume}${paper.issue ? `(${paper.issue})` : ''}`
    : '';
  const pages = paper.pages ? paper.pages : '';

  switch (style) {
    case 'apa7': {
      const authors = formatAuthorsAPA(paper.authors);
      const loc = [volIssue, pages].filter(Boolean).join(', ');
      return `${authors} (${year}). ${titleClean}. ${venue}${loc ? `, ${loc}` : ''}.${
        doiLink ? ` ${doiLink}` : ''
      }`;
    }
    case 'mla9': {
      const authors = formatAuthorsMLA(paper.authors);
      const vol = paper.volume ? `vol. ${paper.volume}, ` : '';
      const no = paper.issue ? `no. ${paper.issue}, ` : '';
      const pp = pages ? `pp. ${pages}, ` : '';
      return `${authors} "${titleClean}." ${venue}, ${vol}${no}${year}, ${pp.replace(
        /,\s*$/,
        ''
      )}${pp ? '' : ''}${doiLink ? `, ${doiLink}` : ''}.`
        .replace(/,\s*\./g, '.')
        .replace(/\s+/g, ' ');
    }
    case 'chicago': {
      const authors = formatAuthorsChicago(paper.authors);
      const loc = volIssue ? ` ${volIssue}` : '';
      const pg = pages ? `: ${pages}` : '';
      return `${authors} "${titleClean}." ${venue}${loc} (${year})${pg}.${
        doiLink ? ` ${doiLink}.` : ''
      }`;
    }
    case 'ieee': {
      const prefix = index !== undefined ? `[${index + 1}] ` : '';
      const authors = formatAuthorsIEEE(paper.authors);
      const vol = paper.volume ? `, vol. ${paper.volume}` : '';
      const no = paper.issue ? `, no. ${paper.issue}` : '';
      const pp = pages ? `, pp. ${pages}` : '';
      const doiPart = paper.doi ? `, doi: ${normalizeDoi(paper.doi) || paper.doi}` : '';
      return `${prefix}${authors}, "${titleClean}," ${venue}${vol}${no}${pp}, ${year}${doiPart}.`;
    }
    case 'harvard': {
      const authors = formatAuthorsHarvard(paper.authors);
      const loc = volIssue ? `, ${volIssue}` : '';
      const pg = pages ? `, pp. ${pages}` : '';
      return `${authors} (${year}) '${titleClean}', ${venue}${loc}${pg}.${
        doiLink ? ` Available at: ${doiLink}.` : ''
      }`;
    }
    case 'mdpi': {
      const prefix = index !== undefined ? `${index + 1}. ` : '';
      const authors = formatAuthorsMDPI(paper.authors);
      const vol = paper.volume ? `, ${paper.volume}` : '';
      const pg = pages ? `, ${pages}` : '';
      const doiPart = doiLink ? ` ${doiLink}` : '';
      return `${prefix}${authors} ${titleClean}. ${venue} ${year}${vol}${pg}.${doiPart}`;
    }
  }
}

export function generateCiteKey(paper: Pick<Paper, 'authors' | 'year' | 'title'>): string {
  const firstLast = splitAuthorName(paper.authors[0]?.name || 'anon')
    .last.toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  const year = paper.year || 'nd';
  const word = (paper.title || 'paper')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .split(/\s+/)
    .find((w) => w.length > 3 && !['with', 'from', 'that', 'this', 'using', 'into', 'over'].includes(w)) || 'study';
  return `${firstLast || 'anon'}${year}${word}`;
}

export function exportToBibTeX(papers: Paper[]): string {
  return papers
    .map((paper) => {
      const key = generateCiteKey(paper);
      const authorStr = paper.authors.map((a) => a.name).join(' and ');
      const fields: string[] = [
        `  title = {${paper.title.replace(/[{}]/g, '')}}`,
        `  author = {${authorStr}}`,
        `  year = {${paper.year}}`,
      ];
      if (paper.venue) fields.push(`  journal = {${paper.venue}}`);
      if (paper.volume) fields.push(`  volume = {${paper.volume}}`);
      if (paper.issue) fields.push(`  number = {${paper.issue}}`);
      if (paper.pages) fields.push(`  pages = {${paper.pages}}`);
      if (paper.doi) fields.push(`  doi = {${normalizeDoi(paper.doi) || paper.doi}}`);
      if (paper.url || paper.pdfUrl) fields.push(`  url = {${paper.url || paper.pdfUrl}}`);
      if (paper.abstract) {
        fields.push(`  abstract = {${paper.abstract.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim()}}`);
      }
      if (paper.tags.length > 0) fields.push(`  keywords = {${paper.tags.join(', ')}}`);
      return `@article{${key},\n${fields.join(',\n')}\n}`;
    })
    .join('\n\n');
}

export function parseBibTeX(bibtex: string): Omit<Paper, 'id' | 'folderId' | 'addedAt'>[] {
  const entries: Omit<Paper, 'id' | 'folderId' | 'addedAt'>[] = [];
  const rawEntries = bibtex.split(/@(?=[a-zA-Z]+\s*\{)/).filter((e) => e.trim().length > 0);

  for (const raw of rawEntries) {
    const headerMatch = raw.match(/^[a-zA-Z]+\s*\{\s*([^,]*),([\s\S]*)\}\s*$/);
    if (!headerMatch) continue;
    const body = headerMatch[2];
    const fields: Record<string, string> = {};

    const fieldRegex = /([a-zA-Z_]+)\s*=\s*(?:\{((?:[^{}]|\{[^{}]*\})*)\}|"([^"]*)"|([0-9a-zA-Z]+))/g;
    let match: RegExpExecArray | null;
    while ((match = fieldRegex.exec(body)) !== null) {
      const key = match[1].toLowerCase();
      const val = (match[2] ?? match[3] ?? match[4] ?? '')
        .replace(/\s+/g, ' ')
        .trim();
      fields[key] = val;
    }

    if (!fields.title) continue;

    const authors: Author[] = (fields.author || 'Unknown Author')
      .split(/\s+and\s+/i)
      .map((name) => ({ name: name.trim() }))
      .filter((a) => a.name.length > 0);

    const yearNum = parseInt(fields.year || '', 10);
    const keywords = fields.keywords
      ? fields.keywords
          .split(/[,;]/)
          .map((t) => t.trim())
          .filter(Boolean)
      : [];

    entries.push({
      title: fields.title.replace(/^\{|\}$/g, ''),
      authors,
      year: Number.isFinite(yearNum) ? yearNum : new Date().getFullYear(),
      venue: fields.journal || fields.booktitle || fields.publisher || 'Imported BibTeX',
      doi: normalizeDoi(fields.doi),
      abstract: fields.abstract || 'Imported from BibTeX entry. Attach a PDF or scan to enrich this record.',
      citationCount: 0,
      source: 'bibtex',
      tags: keywords,
      volume: fields.volume,
      issue: fields.number,
      pages: fields.pages,
      url: fields.url,
    });
  }

  return entries;
}

export function exportToRIS(papers: Paper[]): string {
  return papers
    .map((paper) => {
      const lines = ['TY  - JOUR', `TI  - ${paper.title}`];
      paper.authors.forEach((a) => lines.push(`AU  - ${a.name}`));
      lines.push(`PY  - ${paper.year}`);
      if (paper.venue) lines.push(`JO  - ${paper.venue}`);
      if (paper.volume) lines.push(`VL  - ${paper.volume}`);
      if (paper.issue) lines.push(`IS  - ${paper.issue}`);
      if (paper.pages) {
        const [sp, ep] = paper.pages.split(/[-–]/).map((s) => s.trim());
        if (sp) lines.push(`SP  - ${sp}`);
        if (ep) lines.push(`EP  - ${ep}`);
      }
      if (paper.doi) lines.push(`DO  - ${normalizeDoi(paper.doi) || paper.doi}`);
      if (paper.abstract) lines.push(`AB  - ${paper.abstract.replace(/\s+/g, ' ').trim()}`);
      paper.tags.forEach((t) => lines.push(`KW  - ${t}`));
      if (paper.pdfUrl || paper.url) lines.push(`UR  - ${paper.pdfUrl || paper.url}`);
      lines.push('ER  - ');
      return lines.join('\n');
    })
    .join('\n\n');
}

export function exportToCSLJSON(papers: Paper[]): string {
  const cslItems = papers.map((paper) => ({
    id: paper.id,
    type: 'article-journal',
    title: paper.title,
    author: paper.authors.map((a) => {
      const { first, last } = splitAuthorName(a.name);
      return { family: last, given: first };
    }),
    issued: { 'date-parts': [[paper.year]] },
    'container-title': paper.venue || undefined,
    DOI: normalizeDoi(paper.doi),
    volume: paper.volume || undefined,
    issue: paper.issue || undefined,
    page: paper.pages || undefined,
    abstract: paper.abstract || undefined,
    URL: paper.url || paper.pdfUrl || undefined,
    keyword: paper.tags.join(', ') || undefined,
  }));
  return JSON.stringify(cslItems, null, 2);
}

function escapeCsvCell(value: string | number | undefined): string {
  const str = value === undefined || value === null ? '' : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportToCSV(papers: Paper[], folders: TopicFolder[]): string {
  const folderMap = new Map(folders.map((f) => [f.id, f.name]));
  const header = [
    'Title',
    'Authors',
    'Year',
    'Venue',
    'DOI',
    'Citations',
    'Topic Folder',
    'Tags',
    'Open Access PDF',
    'TL;DR Summary',
    'Research Problem',
    'Methodology',
    'Key Findings',
  ];

  const rows = papers.map((paper) => [
    paper.title,
    paper.authors.map((a) => a.name).join('; '),
    paper.year,
    paper.venue || '',
    paper.doi || '',
    paper.citationCount,
    folderMap.get(paper.folderId) || 'Unfiled',
    paper.tags.join('; '),
    paper.pdfUrl || (paper.localPdfName ? `Local: ${paper.localPdfName}` : ''),
    paper.summary?.tldr || '',
    paper.summary?.researchProblem || '',
    paper.summary?.methodology || '',
    paper.summary?.keyFindings?.join(' | ') || '',
  ]);

  return [header, ...rows]
    .map((row) => row.map(escapeCsvCell).join(','))
    .join('\n');
}

const KEYWORD_BUCKET_RULES: { keywords: string[]; targetMatch: string[] }[] = [
  {
    keywords: ['transformer', 'attention', 'llm', 'language model', 'gpt', 'bert', 'pretrain', 'token', 'scaling'],
    targetMatch: ['transformer', 'foundation', 'language', 'llm', 'attention'],
  },
  {
    keywords: ['rlhf', 'alignment', 'safety', 'preference', 'reward', 'constitutional', 'hallucination', 'instruct'],
    targetMatch: ['alignment', 'rlhf', 'safety'],
  },
  {
    keywords: ['graph', 'knowledge graph', 'rag', 'retrieval', 'citation', 'gnn', 'kg', 'semantic', 'vector'],
    targetMatch: ['knowledge', 'retrieval', 'graph', 'rag'],
  },
  {
    keywords: ['protein', 'alphafold', 'biology', 'molecule', 'drug', 'genomic', 'bio', 'clinical', 'structure'],
    targetMatch: ['protein', 'bio', 'scientific', 'discovery'],
  },
];

export function categorizePaperFallback(
  paper: Pick<Paper, 'title' | 'abstract' | 'concepts' | 'tags'>,
  folders: TopicFolder[]
): { folderId: string; suggestedTags: string[] } {
  const haystack = [
    paper.title,
    paper.abstract,
    ...(paper.concepts || []),
    ...(paper.tags || []),
  ]
    .join(' ')
    .toLowerCase();

  let bestFolder = folders[0];
  let bestScore = -1;

  for (const folder of folders) {
    const fName = folder.name.toLowerCase();
    const tokens = fName.split(/[\s&/,-]+/).filter((t) => t.length > 2);
    let score = 0;

    for (const token of tokens) {
      if (haystack.includes(token)) score += 3;
    }

    for (const rule of KEYWORD_BUCKET_RULES) {
      const folderMatchesRule = rule.targetMatch.some((m) => fName.includes(m));
      if (folderMatchesRule) {
        for (const kw of rule.keywords) {
          if (haystack.includes(kw)) score += 2;
        }
      }
    }

    if (folder.parentId !== null && score > 0) {
      score += 0.5;
    }

    if (score > bestScore) {
      bestScore = score;
      bestFolder = folder;
    }
  }

  const suggestedTags = (paper.concepts || [])
    .slice(0, 3)
    .map((c) => c.trim())
    .filter(Boolean);

  return {
    folderId: bestFolder?.id || 'folder-inbox',
    suggestedTags,
  };
}

export function extractTopicTokens(paper: Pick<Paper, 'title' | 'abstract' | 'tags' | 'concepts'>): Set<string> {
  const stopwords = new Set([
    'this', 'that', 'with', 'from', 'into', 'over', 'using', 'based', 'approach',
    'paper', 'model', 'models', 'method', 'methods', 'results', 'show', 'shows',
    'demonstrate', 'large', 'scale', 'high', 'data', 'system', 'systems', 'work',
    'study', 'have', 'been', 'their', 'which', 'than', 'more', 'also', 'such',
    'across', 'through', 'between', 'these', 'those', 'both', 'each', 'only',
    'new', 'novel', 'proposed', 'present', 'evaluate', 'performance', 'tasks',
  ]);

  const raw = [
    paper.title,
    ...(paper.tags || []),
    ...(paper.concepts || []),
    paper.abstract.slice(0, 260),
  ]
    .join(' ')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ');

  const tokens = raw
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !stopwords.has(w));
  return new Set(tokens);
}

export function buildSimilarityEdges(papers: Paper[], existingEdges: GraphEdge[]): GraphEdge[] {
  const tokenMap = new Map<string, Set<string>>();
  for (const p of papers) {
    tokenMap.set(p.id, extractTopicTokens(p));
  }

  const existingPairs = new Set(
    existingEdges.map((e) => [e.source, e.target].sort().join('::'))
  );

  const simEdges: GraphEdge[] = [];

  for (let i = 0; i < papers.length; i++) {
    for (let j = i + 1; j < papers.length; j++) {
      const a = papers[i];
      const b = papers[j];
      const pairKey = [a.id, b.id].sort().join('::');
      if (existingPairs.has(pairKey)) continue;

      const setA = tokenMap.get(a.id) || new Set<string>();
      const setB = tokenMap.get(b.id) || new Set<string>();
      let intersection = 0;
      for (const tok of setA) {
        if (setB.has(tok)) intersection++;
      }
      const union = setA.size + setB.size - intersection;
      const jaccard = union > 0 ? intersection / union : 0;

      const sameFolderBonus = a.folderId === b.folderId ? 0.08 : 0;
      const sharedTags = a.tags.filter((t) =>
        b.tags.some((bt) => bt.toLowerCase() === t.toLowerCase())
      ).length;
      const score = jaccard + sameFolderBonus + Math.min(sharedTags * 0.06, 0.18);

      if (score >= 0.22) {
        simEdges.push({
          id: `sim-${a.id}-${b.id}`,
          source: a.id,
          target: b.id,
          type: 'similarity',
          weight: Number(Math.min(score, 1).toFixed(2)),
          label: sharedTags > 0 ? `${sharedTags} shared tag${sharedTags > 1 ? 's' : ''}` : 'Topic overlap',
        });
      }
    }
  }

  return simEdges;
}

export function sanitizeFolderSlug(name: string): string {
  return name
    .trim()
    .replace(/[^a-zA-Z0-9\s_-]/g, '')
    .replace(/\s+/g, '_')
    .slice(0, 48) || 'Folder';
}

/**
 * Formats a PDF filename capped at `maxLength` (default 60) total characters,
 * preserving the start of the paper title, the publication year, and `.pdf`.
 */
export function formatPdfFilename(
  title: string,
  year?: number | string,
  maxLength = 60
): string {
  const ext = '.pdf';
  const rawYear = year !== undefined && year !== null ? String(year).trim() : '';
  const validYear = /^\d{4}$/.test(rawYear) ? rawYear : '';
  const suffix = validYear ? `_${validYear}${ext}` : ext;
  const maxTitleLen = Math.max(1, maxLength - suffix.length);

  const cleanedTitle = (title || '')
    .replace(/\.pdf$/i, '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

  const truncated = cleanedTitle.slice(0, maxTitleLen).replace(/_+$/g, '') || 'paper';
  return `${truncated}${suffix}`;
}

export function getFolderPath(folderId: string, folders: TopicFolder[]): string[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const parts: string[] = [];
  let current = byId.get(folderId);
  let guard = 0;
  while (current && guard < 10) {
    parts.unshift(sanitizeFolderSlug(current.name));
    current = current.parentId ? byId.get(current.parentId) : undefined;
    guard++;
  }
  return parts.length > 0 ? parts : ['Unfiled'];
}

export function reconstructOpenAlexAbstract(
  invertedIndex?: Record<string, number[]> | null
): string {
  if (!invertedIndex || typeof invertedIndex !== 'object') return '';
  const words: string[] = [];
  for (const [word, positions] of Object.entries(invertedIndex)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      words[pos] = word;
    }
  }
  return words.filter(Boolean).join(' ').trim();
}

export function stableShortHash(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function dedupeById<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

export const TAG_COLOR_PALETTE = [
  '#2563EB', // sapphire
  '#0F766E', // teal
  '#B45309', // ochre
  '#7C3AED', // plum
  '#BE123C', // crimson
  '#0369A1', // cerulean
  '#4D7C0F', // olive
  '#C2410C', // rust
  '#6D28D9', // violet
  '#334155', // slate
];

export function getTagColorMap(tags: string[]): Map<string, string> {
  const map = new Map<string, string>();
  const uniqueSorted = Array.from(new Set(tags)).sort((a, b) => a.localeCompare(b));
  uniqueSorted.forEach((tag, idx) => {
    map.set(tag, TAG_COLOR_PALETTE[idx % TAG_COLOR_PALETTE.length]);
  });
  return map;
}

function getFolderAndDescendantIds(rootId: string, folders: TopicFolder[]): Set<string> {
  const result = new Set<string>([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const f of folders) {
      if (f.parentId && result.has(f.parentId) && !result.has(f.id)) {
        result.add(f.id);
        changed = true;
      }
    }
  }
  return result;
}

export function getPapersWithNotes(
  papers: Paper[],
  folders: TopicFolder[],
  folderId: string | 'all' = 'all'
): Paper[] {
  const scope = folderId === 'all' ? null : getFolderAndDescendantIds(folderId, folders);
  return papers
    .filter((p) => Boolean(p.notes && p.notes.trim().length > 0))
    .filter((p) => !scope || scope.has(p.folderId))
    .sort((a, b) => {
      const timeA = new Date(a.updatedAt || a.addedAt).getTime() || 0;
      const timeB = new Date(b.updatedAt || b.addedAt).getTime() || 0;
      return timeB - timeA;
    });
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildNotesReportMarkdown(
  papers: Paper[],
  folders: TopicFolder[],
  aiSummary?: NotesReportSummary | null,
  scopeLabel = 'All Publications'
): string {
  const folderMap = new Map(folders.map((f) => [f.id, f.name]));
  const heading = aiSummary?.reportTitle?.trim() || 'ScholarGraph — Final Literature & Reading Notes Report';
  const lines: string[] = [
    `# ${heading}`,
    '',
    `- **Report Type:** ${aiSummary?.mode === 'summary' ? 'Topic Summary' : 'State-of-the-Art Review (Pregled stanja područja)'}`,
    aiSummary?.topic ? `- **Focus Topic:** ${aiSummary.topic}` : '',
    `- **Scope:** ${scopeLabel}`,
    `- **Sources with notes:** ${papers.length}`,
    `- **Generated:** ${new Date().toISOString().slice(0, 10)}`,
    '',
  ].filter((l) => l !== '');

  // Ensure blank line before next section
  lines.push('');

  if (aiSummary) {
    lines.push('## 1. Executive Summary');
    lines.push('');
    lines.push(aiSummary.executiveSummary);
    lines.push('');

    if (aiSummary.currentStateOfArt) {
      lines.push('## 2. State of the Art (Pregled stanja područja)');
      lines.push('');
      lines.push(aiSummary.currentStateOfArt);
      lines.push('');
    }

    if (aiSummary.keyThemes.length > 0) {
      lines.push('## 3. Thematic Synthesis');
      lines.push('');
      for (const theme of aiSummary.keyThemes) {
        const refs = theme.papers.length > 0 ? ` _(${theme.papers.join('; ')})_` : '';
        lines.push(`- **${theme.theme}:** ${theme.summary}${refs}`);
      }
      lines.push('');
    }

    if ((aiSummary.agreementsAndContradictions?.length || 0) > 0) {
      lines.push('## 4. Consensus & Divergences');
      lines.push('');
      for (const item of aiSummary.agreementsAndContradictions || []) {
        lines.push(`- ${item}`);
      }
      lines.push('');
    }

    if ((aiSummary.researchGaps?.length || 0) > 0) {
      lines.push('## 5. Research Gaps & Limitations');
      lines.push('');
      for (const gap of aiSummary.researchGaps || []) {
        lines.push(`- ${gap}`);
      }
      lines.push('');
    }

    if ((aiSummary.futureDirections?.length || 0) > 0) {
      lines.push('## 6. Future Directions');
      lines.push('');
      for (const dir of aiSummary.futureDirections || []) {
        lines.push(`- ${dir}`);
      }
      lines.push('');
    }

    if (aiSummary.openQuestions.length > 0) {
      lines.push('### Open Questions & Follow-ups');
      lines.push('');
      for (const q of aiSummary.openQuestions) {
        lines.push(`- ${q}`);
      }
      lines.push('');
    }

    if (aiSummary.paperHighlights.length > 0) {
      lines.push('### Per-Paper Relevance & Takeaways');
      lines.push('');
      for (const h of aiSummary.paperHighlights) {
        const rel = h.relevance ? ` [${h.relevance}]` : '';
        lines.push(`- **${h.title}**${rel}: ${h.takeaway}`);
      }
      lines.push('');
    }

    if (aiSummary.conclusion) {
      lines.push('## Conclusion');
      lines.push('');
      lines.push(aiSummary.conclusion);
      lines.push('');
    }
  }

  lines.push('## Reading Notes by Paper');
  lines.push('');

  if (papers.length === 0) {
    lines.push('_No Personal Reading Notes recorded in this scope._');
  } else {
    papers.forEach((paper, idx) => {
      const authors = paper.authors.map((a) => a.name).join(', ') || 'Unknown Author';
      const folderName = folderMap.get(paper.folderId) || 'Unfiled';
      const meta = [
        authors,
        paper.year ? String(paper.year) : '',
        paper.venue || '',
        `Folder: ${folderName}`,
      ]
        .filter(Boolean)
        .join(' · ');

      lines.push(`### ${idx + 1}. ${paper.title}`);
      lines.push('');
      lines.push(`*${meta}*`);
      if (paper.doi) {
        lines.push(`DOI: https://doi.org/${normalizeDoi(paper.doi) || paper.doi}`);
      }
      lines.push('');
      lines.push((paper.notes || '').trim());
      lines.push('');
      lines.push('---');
      lines.push('');
    });

    lines.push('## References');
    lines.push('');
    papers.forEach((paper, idx) => {
      lines.push(`${idx + 1}. ${formatCitation(paper, 'apa7')}`);
    });
    lines.push('');
  }

  return lines.join('\n').trim() + '\n';
}

export function buildNotesReportText(
  papers: Paper[],
  folders: TopicFolder[],
  aiSummary?: NotesReportSummary | null,
  scopeLabel = 'All Publications'
): string {
  const folderMap = new Map(folders.map((f) => [f.id, f.name]));
  const heading = (
    aiSummary?.reportTitle?.trim() || 'SCHOLARGRAPH — FINAL LITERATURE & READING NOTES REPORT'
  ).toUpperCase();
  const lines: string[] = [
    heading,
    '='.repeat(56),
    `Report Type: ${aiSummary?.mode === 'summary' ? 'Topic Summary' : 'State-of-the-Art Review (Pregled stanja područja)'}`,
  ];
  if (aiSummary?.topic) {
    lines.push(`Focus Topic: ${aiSummary.topic}`);
  }
  lines.push(`Scope: ${scopeLabel}`);
  lines.push(`Papers with notes: ${papers.length}`);
  lines.push(`Generated: ${new Date().toISOString().slice(0, 10)}`);
  lines.push('');

  if (aiSummary) {
    lines.push('1. EXECUTIVE SUMMARY');
    lines.push('-'.repeat(28));
    lines.push(aiSummary.executiveSummary);
    lines.push('');

    if (aiSummary.currentStateOfArt) {
      lines.push('2. STATE OF THE ART (PREGLED STANJA PODRUČJA)');
      lines.push('-'.repeat(28));
      lines.push(aiSummary.currentStateOfArt);
      lines.push('');
    }

    if (aiSummary.keyThemes.length > 0) {
      lines.push('3. THEMATIC SYNTHESIS');
      lines.push('-'.repeat(28));
      for (const theme of aiSummary.keyThemes) {
        const refs = theme.papers.length > 0 ? ` [${theme.papers.join('; ')}]` : '';
        lines.push(`  * ${theme.theme}: ${theme.summary}${refs}`);
      }
      lines.push('');
    }

    if ((aiSummary.agreementsAndContradictions?.length || 0) > 0) {
      lines.push('4. CONSENSUS & DIVERGENCES');
      lines.push('-'.repeat(28));
      for (const item of aiSummary.agreementsAndContradictions || []) {
        lines.push(`  * ${item}`);
      }
      lines.push('');
    }

    if ((aiSummary.researchGaps?.length || 0) > 0) {
      lines.push('5. RESEARCH GAPS & LIMITATIONS');
      lines.push('-'.repeat(28));
      for (const gap of aiSummary.researchGaps || []) {
        lines.push(`  * ${gap}`);
      }
      lines.push('');
    }

    if ((aiSummary.futureDirections?.length || 0) > 0) {
      lines.push('6. FUTURE DIRECTIONS');
      lines.push('-'.repeat(28));
      for (const dir of aiSummary.futureDirections || []) {
        lines.push(`  * ${dir}`);
      }
      lines.push('');
    }

    if (aiSummary.openQuestions.length > 0) {
      lines.push('OPEN QUESTIONS & FOLLOW-UPS');
      lines.push('-'.repeat(28));
      for (const q of aiSummary.openQuestions) {
        lines.push(`  * ${q}`);
      }
      lines.push('');
    }

    if (aiSummary.paperHighlights.length > 0) {
      lines.push('PER-PAPER RELEVANCE & TAKEAWAYS');
      lines.push('-'.repeat(28));
      for (const h of aiSummary.paperHighlights) {
        const rel = h.relevance ? ` [${h.relevance}]` : '';
        lines.push(`  * ${h.title}${rel}: ${h.takeaway}`);
      }
      lines.push('');
    }

    if (aiSummary.conclusion) {
      lines.push('CONCLUSION');
      lines.push('-'.repeat(28));
      lines.push(aiSummary.conclusion);
      lines.push('');
    }
  }

  lines.push('READING NOTES BY PAPER');
  lines.push('-'.repeat(28));
  lines.push('');

  if (papers.length === 0) {
    lines.push('No Personal Reading Notes recorded in this scope.');
  } else {
    papers.forEach((paper, idx) => {
      const authors = paper.authors.map((a) => a.name).join(', ') || 'Unknown Author';
      const folderName = folderMap.get(paper.folderId) || 'Unfiled';
      lines.push(`${idx + 1}. ${paper.title}`);
      lines.push(`   Authors: ${authors}`);
      lines.push(`   Year / Venue: ${paper.year || 'n.d.'}${paper.venue ? ` — ${paper.venue}` : ''}`);
      lines.push(`   Folder: ${folderName}`);
      if (paper.doi) {
        lines.push(`   DOI: https://doi.org/${normalizeDoi(paper.doi) || paper.doi}`);
      }
      lines.push('');
      lines.push((paper.notes || '').trim());
      lines.push('');
      lines.push('-'.repeat(56));
      lines.push('');
    });

    lines.push('REFERENCES');
    lines.push('-'.repeat(28));
    papers.forEach((paper, idx) => {
      lines.push(`[${idx + 1}] ${formatCitation(paper, 'apa7')}`);
    });
    lines.push('');
  }

  return lines.join('\n').trim() + '\n';
}

export function buildNotesReportCsv(
  papers: Paper[],
  folders: TopicFolder[],
  aiSummary?: NotesReportSummary | null
): string {
  const folderMap = new Map(folders.map((f) => [f.id, f.name]));
  const highlightMap = new Map(
    (aiSummary?.paperHighlights || []).map((h) => [h.title.trim().toLowerCase(), h])
  );
  const header = [
    'Paper Title',
    'Authors',
    'Year',
    'Venue',
    'Folder',
    'DOI',
    'Tags',
    'Topic Relevance',
    'Personal Reading Notes',
    'AI Takeaway',
  ];
  const rows = papers.map((paper) => {
    const hl = highlightMap.get(paper.title.trim().toLowerCase());
    return [
      paper.title,
      paper.authors.map((a) => a.name).join('; '),
      paper.year,
      paper.venue || '',
      folderMap.get(paper.folderId) || 'Unfiled',
      paper.doi || '',
      paper.tags.join('; '),
      hl?.relevance || '',
      (paper.notes || '').trim(),
      hl?.takeaway || '',
    ];
  });
  return [header, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\n');
}

export function buildNotesReportHtml(
  papers: Paper[],
  folders: TopicFolder[],
  aiSummary?: NotesReportSummary | null,
  scopeLabel = 'All Publications'
): string {
  const folderMap = new Map(folders.map((f) => [f.id, f.name]));
  const heading = aiSummary?.reportTitle?.trim() || 'Final Literature & Personal Reading Notes Report';
  const dateStr = new Date().toISOString().slice(0, 10);

  const listHtml = (items?: string[]) =>
    items && items.length > 0
      ? `<ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`
      : '';

  const aiHtml = aiSummary
    ? `
      <section class="synthesis">
        <h2>1. Executive Summary</h2>
        <p>${escapeHtml(aiSummary.executiveSummary)}</p>

        ${
          aiSummary.currentStateOfArt
            ? `<h2>2. State of the Art (Pregled stanja područja)</h2>
               <p class="pre">${escapeHtml(aiSummary.currentStateOfArt)}</p>`
            : ''
        }

        ${
          aiSummary.keyThemes.length > 0
            ? `<h2>3. Thematic Synthesis</h2>
               <div class="themes">${aiSummary.keyThemes
                 .map(
                   (t) => `<div class="theme-card">
                     <strong>${escapeHtml(t.theme)}</strong>
                     <p>${escapeHtml(t.summary)}</p>
                     ${
                       t.papers.length > 0
                         ? `<p class="meta">Papers: ${escapeHtml(t.papers.join(' · '))}</p>`
                         : ''
                     }
                   </div>`
                 )
                 .join('')}</div>`
            : ''
        }

        ${
          aiSummary.agreementsAndContradictions?.length
            ? `<h2>4. Consensus &amp; Divergences</h2>${listHtml(aiSummary.agreementsAndContradictions)}`
            : ''
        }

        ${
          aiSummary.researchGaps?.length
            ? `<h2>5. Research Gaps &amp; Limitations</h2>${listHtml(aiSummary.researchGaps)}`
            : ''
        }

        ${
          aiSummary.futureDirections?.length
            ? `<h2>6. Future Directions</h2>${listHtml(aiSummary.futureDirections)}`
            : ''
        }

        ${
          aiSummary.openQuestions.length > 0
            ? `<h3>Open Questions &amp; Follow-ups</h3>${listHtml(aiSummary.openQuestions)}`
            : ''
        }

        ${
          aiSummary.paperHighlights.length > 0
            ? `<h3>Per-Paper Relevance &amp; Takeaways</h3>
               <ul>${aiSummary.paperHighlights
                 .map(
                   (h) =>
                     `<li><strong>${escapeHtml(h.title)}</strong>${
                       h.relevance ? ` <span class="rel">[${escapeHtml(h.relevance)}]</span>` : ''
                     }: ${escapeHtml(h.takeaway)}</li>`
                 )
                 .join('')}</ul>`
            : ''
        }

        ${
          aiSummary.conclusion
            ? `<h2>Conclusion</h2><p>${escapeHtml(aiSummary.conclusion)}</p>`
            : ''
        }
      </section>
    `
    : '';

  const notesHtml = papers
    .map((paper, idx) => {
      const authors = paper.authors.map((a) => a.name).join(', ') || 'Unknown Author';
      const folderName = folderMap.get(paper.folderId) || 'Unfiled';
      const doi = normalizeDoi(paper.doi);
      return `<article class="note-card">
        <h3>${idx + 1}. ${escapeHtml(paper.title)}</h3>
        <p class="meta">${escapeHtml(authors)}${paper.year ? ` · ${paper.year}` : ''}${
        paper.venue ? ` · ${escapeHtml(paper.venue)}` : ''
      } · ${escapeHtml(folderName)}</p>
        ${
          doi
            ? `<p class="doi">DOI: <a href="https://doi.org/${escapeHtml(doi)}">https://doi.org/${escapeHtml(doi)}</a></p>`
            : ''
        }
        <blockquote>${escapeHtml((paper.notes || '').trim())}</blockquote>
      </article>`;
    })
    .join('');

  const refsHtml = papers
    .map((paper) => `<li>${escapeHtml(formatCitation(paper, 'apa7'))}</li>`)
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(heading)}</title>
  <style>
    body { font-family: Georgia, "Times New Roman", serif; color: #111827; max-width: 820px; margin: 0 auto; padding: 48px 28px; line-height: 1.65; background: #fff; }
    header { border-bottom: 2px solid #111827; padding-bottom: 18px; margin-bottom: 28px; }
    h1 { font-size: 28px; line-height: 1.25; margin: 0 0 10px; }
    h2 { font-size: 18px; margin: 28px 0 10px; border-bottom: 1px solid #e5e7eb; padding-bottom: 4px; color: #0f172a; }
    h3 { font-size: 15px; margin: 18px 0 6px; color: #1e293b; }
    .subtitle { font-family: system-ui, -apple-system, sans-serif; font-size: 12px; color: #475569; margin: 0; }
    .meta { font-family: system-ui, -apple-system, sans-serif; font-size: 12px; color: #475569; margin: 2px 0 6px; }
    .doi { font-family: ui-monospace, SFMono-Regular, monospace; font-size: 11px; color: #64748b; margin: 0 0 8px; }
    .doi a { color: #1d4ed8; text-decoration: none; }
    .pre { white-space: pre-wrap; }
    .themes { display: grid; gap: 10px; margin-top: 10px; }
    .theme-card { border: 1px solid #e2e8f0; border-radius: 6px; padding: 12px 14px; background: #f8fafc; }
    .theme-card p { margin: 4px 0 0; font-size: 14px; }
    .rel { font-family: system-ui, sans-serif; font-size: 11px; color: #1d4ed8; }
    .note-card { margin-bottom: 20px; padding-bottom: 16px; border-bottom: 1px solid #e5e7eb; break-inside: avoid; }
    blockquote { margin: 8px 0 0; padding: 8px 14px; border-left: 3px solid #2563eb; background: #f8fafc; white-space: pre-wrap; font-size: 14px; }
    ol.refs { padding-left: 22px; font-size: 13.5px; }
    ol.refs li { margin-bottom: 8px; }
    @media print { body { padding: 16px; max-width: none; } }
  </style>
</head>
<body>
  <header>
    <h1>${escapeHtml(heading)}</h1>
    <p class="subtitle">
      ${escapeHtml(aiSummary?.mode === 'summary' ? 'Topic Summary' : 'State-of-the-Art Review (Pregled stanja područja)')}
      ${aiSummary?.topic ? ` · Topic: ${escapeHtml(aiSummary.topic)}` : ''}
      · Scope: ${escapeHtml(scopeLabel)} · ${papers.length} ${papers.length === 1 ? 'paper' : 'papers'} · ${dateStr}
    </p>
  </header>
  ${aiHtml}
  <section>
    <h2>Reading Notes by Paper</h2>
    ${notesHtml || '<p><em>No Personal Reading Notes recorded in this scope.</em></p>'}
  </section>
  ${papers.length > 0 ? `<section><h2>References</h2><ol class="refs">${refsHtml}</ol></section>` : ''}
</body>
</html>`;
}

export interface EgoSubgraphResult {
  focusPaperId: string | null;
  nodes: Paper[];
  distances: Map<string, number>;
  edges: GraphEdge[];
}

export function computeEgoSubgraph(
  focusPaperId: string | null,
  papers: Paper[],
  edges: GraphEdge[],
  maxHops = 1,
  includeSimilarity = false
): EgoSubgraphResult {
  const safeMaxHops = Math.max(0, Math.min(8, Math.floor(maxHops)));
  const empty: EgoSubgraphResult = {
    focusPaperId,
    nodes: [],
    distances: new Map(),
    edges: [],
  };
  if (!focusPaperId || papers.length === 0) return empty;

  const paperMap = new Map(papers.map((p) => [p.id, p]));
  if (!paperMap.has(focusPaperId)) return empty;

  const eligibleEdges = edges.filter(
    (e) =>
      (includeSimilarity || e.type === 'citation') &&
      paperMap.has(e.source) &&
      paperMap.has(e.target) &&
      e.source !== e.target
  );

  // Build undirected adjacency list for BFS distance calculation
  const adjacency = new Map<string, Set<string>>();
  const addAdj = (u: string, v: string) => {
    let set = adjacency.get(u);
    if (!set) {
      set = new Set();
      adjacency.set(u, set);
    }
    set.add(v);
  };
  for (const e of eligibleEdges) {
    addAdj(e.source, e.target);
    addAdj(e.target, e.source);
  }

  const distances = new Map<string, number>();
  const queue: string[] = [focusPaperId];
  distances.set(focusPaperId, 0);

  while (queue.length > 0) {
    const current = queue.shift()!;
    const dist = distances.get(current)!;
    if (dist >= safeMaxHops) continue;
    const neighbors = adjacency.get(current);
    if (!neighbors) continue;
    for (const next of neighbors) {
      if (!distances.has(next)) {
        distances.set(next, dist + 1);
        queue.push(next);
      }
    }
  }

  const nodes = Array.from(distances.keys())
    .map((id) => paperMap.get(id)!)
    .filter(Boolean);
  const includedIds = new Set(distances.keys());
  const subgraphEdges = eligibleEdges.filter(
    (e) => includedIds.has(e.source) && includedIds.has(e.target)
  );

  return {
    focusPaperId,
    nodes,
    distances,
    edges: subgraphEdges,
  };
}

export function groupPapersByTopicFolder(
  papers: Paper[],
  folders: TopicFolder[]
): { folderId: string; folderName: string; color: string; papers: Paper[] }[] {
  const folderMap = new Map(folders.map((f) => [f.id, f]));
  const buckets = new Map<string, Paper[]>();
  for (const p of papers) {
    const fid = folderMap.has(p.folderId) ? p.folderId : 'folder-inbox';
    const arr = buckets.get(fid) || [];
    arr.push(p);
    buckets.set(fid, arr);
  }
  return Array.from(buckets.entries())
    .map(([folderId, groupPapers]) => {
      const folder = folderMap.get(folderId);
      return {
        folderId,
        folderName: folder?.name || 'Unfiled / Inbox',
        color: folder?.color || '#64748B',
        papers: [...groupPapers].sort((a, b) => b.year - a.year || a.title.localeCompare(b.title)),
      };
    })
    .sort((a, b) => b.papers.length - a.papers.length || a.folderName.localeCompare(b.folderName));
}

function formatSummaryBlockMd(paper: Paper, idx: number, folderName?: string): string[] {
  const authors = paper.authors.map((a) => a.name).join(', ') || 'Unknown Author';
  const meta = [authors, paper.year ? String(paper.year) : '', paper.venue || '', folderName ? `Topic: ${folderName}` : '']
    .filter(Boolean)
    .join(' · ');
  const lines = [`### ${idx}. ${paper.title}`, '', `*${meta}*`];
  const doi = normalizeDoi(paper.doi);
  if (doi) lines.push(`DOI: https://doi.org/${doi}`);
  lines.push('');
  if (paper.summary) {
    lines.push(`**TL;DR:** ${paper.summary.tldr}`);
    lines.push('');
    if (paper.summary.researchProblem) {
      lines.push(`- **Research Problem:** ${paper.summary.researchProblem}`);
    }
    if (paper.summary.methodology) {
      lines.push(`- **Methodology:** ${paper.summary.methodology}`);
    }
    if (paper.summary.keyFindings?.length) {
      lines.push(`- **Key Findings:**`);
      for (const f of paper.summary.keyFindings) {
        lines.push(`  - ${f}`);
      }
    }
    if (paper.summary.limitationsAndFutureWork) {
      lines.push(`- **Limitations & Future Work:** ${paper.summary.limitationsAndFutureWork}`);
    }
  } else {
    lines.push(`_No AI summary generated yet._`);
    if (paper.abstract) {
      lines.push('');
      lines.push(`**Abstract:** ${paper.abstract}`);
    }
  }
  lines.push('');
  return lines;
}

export function buildSummaryReportMarkdown(
  papers: Paper[],
  folders: TopicFolder[],
  groupBy: 'paper' | 'topic',
  scopeLabel = 'All Publications'
): string {
  const folderMap = new Map(folders.map((f) => [f.id, f.name]));
  const summarizedCount = papers.filter((p) => Boolean(p.summary)).length;
  const lines: string[] = [
    '# ScholarGraph — AI Summary Report',
    '',
    `- **View:** ${groupBy === 'topic' ? 'Grouped by Topic' : 'By Paper'}`,
    `- **Scope:** ${scopeLabel}`,
    `- **Papers:** ${papers.length} (${summarizedCount} with AI summary)`,
    `- **Generated:** ${new Date().toISOString().slice(0, 10)}`,
    '',
    '---',
    '',
  ];

  if (papers.length === 0) {
    lines.push('_No papers match the current report filters._');
    return lines.join('\n') + '\n';
  }

  if (groupBy === 'topic') {
    const groups = groupPapersByTopicFolder(papers, folders);
    for (const g of groups) {
      const sumInGroup = g.papers.filter((p) => Boolean(p.summary)).length;
      lines.push(`## ${g.folderName} (${g.papers.length} papers, ${sumInGroup} summarized)`);
      lines.push('');
      g.papers.forEach((p, idx) => {
        lines.push(...formatSummaryBlockMd(p, idx + 1));
      });
      lines.push('---');
      lines.push('');
    }
  } else {
    papers.forEach((p, idx) => {
      lines.push(...formatSummaryBlockMd(p, idx + 1, folderMap.get(p.folderId) || 'Unfiled'));
      lines.push('---');
      lines.push('');
    });
  }

  lines.push('## References');
  lines.push('');
  papers.forEach((p, idx) => {
    lines.push(`${idx + 1}. ${formatCitation(p, 'apa7')}`);
  });
  return lines.join('\n').trim() + '\n';
}

export function buildSummaryReportText(
  papers: Paper[],
  folders: TopicFolder[],
  groupBy: 'paper' | 'topic',
  scopeLabel = 'All Publications'
): string {
  const folderMap = new Map(folders.map((f) => [f.id, f.name]));
  const summarizedCount = papers.filter((p) => Boolean(p.summary)).length;
  const lines: string[] = [
    'SCHOLARGRAPH — AI SUMMARY REPORT',
    '='.repeat(56),
    `View: ${groupBy === 'topic' ? 'Grouped by Topic' : 'By Paper'}`,
    `Scope: ${scopeLabel}`,
    `Papers: ${papers.length} (${summarizedCount} with AI summary)`,
    `Generated: ${new Date().toISOString().slice(0, 10)}`,
    '',
  ];

  const writePaper = (p: Paper, idx: number, topic?: string) => {
    const authors = p.authors.map((a) => a.name).join(', ') || 'Unknown Author';
    lines.push(`${idx}. ${p.title}`);
    lines.push(`   Authors: ${authors} (${p.year || 'n.d.'})`);
    if (topic) lines.push(`   Topic: ${topic}`);
    if (p.venue) lines.push(`   Venue: ${p.venue}`);
    const doi = normalizeDoi(p.doi);
    if (doi) lines.push(`   DOI: https://doi.org/${doi}`);
    if (p.summary) {
      lines.push(`   TL;DR: ${p.summary.tldr}`);
      if (p.summary.researchProblem) lines.push(`   Problem: ${p.summary.researchProblem}`);
      if (p.summary.methodology) lines.push(`   Methodology: ${p.summary.methodology}`);
      if (p.summary.keyFindings?.length) {
        lines.push(`   Findings:`);
        for (const f of p.summary.keyFindings) lines.push(`     - ${f}`);
      }
      if (p.summary.limitationsAndFutureWork) {
        lines.push(`   Limitations: ${p.summary.limitationsAndFutureWork}`);
      }
    } else {
      lines.push(`   [No AI summary generated yet]`);
      if (p.abstract) lines.push(`   Abstract: ${p.abstract}`);
    }
    lines.push('');
  };

  if (papers.length === 0) {
    lines.push('No papers match the current report filters.');
  } else if (groupBy === 'topic') {
    for (const g of groupPapersByTopicFolder(papers, folders)) {
      lines.push(`TOPIC: ${g.folderName.toUpperCase()} (${g.papers.length})`);
      lines.push('-'.repeat(40));
      g.papers.forEach((p, i) => writePaper(p, i + 1));
    }
  } else {
    papers.forEach((p, i) => writePaper(p, i + 1, folderMap.get(p.folderId) || 'Unfiled'));
  }

  return lines.join('\n').trim() + '\n';
}

export function buildSummaryReportCsv(papers: Paper[], folders: TopicFolder[]): string {
  const folderMap = new Map(folders.map((f) => [f.id, f.name]));
  const header = [
    'Topic',
    'Title',
    'Authors',
    'Year',
    'Venue',
    'DOI',
    'Has AI Summary',
    'TL;DR',
    'Research Problem',
    'Methodology',
    'Key Findings',
    'Limitations & Future Work',
  ];
  const rows = papers.map((p) => [
    folderMap.get(p.folderId) || 'Unfiled',
    p.title,
    p.authors.map((a) => a.name).join('; '),
    p.year,
    p.venue || '',
    p.doi || '',
    p.summary ? 'Yes' : 'No',
    p.summary?.tldr || '',
    p.summary?.researchProblem || '',
    p.summary?.methodology || '',
    p.summary?.keyFindings?.join(' | ') || '',
    p.summary?.limitationsAndFutureWork || '',
  ]);
  return [header, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\n');
}

export function buildSummaryReportHtml(
  papers: Paper[],
  folders: TopicFolder[],
  groupBy: 'paper' | 'topic',
  scopeLabel = 'All Publications'
): string {
  const folderMap = new Map(folders.map((f) => [f.id, f.name]));
  const summarizedCount = papers.filter((p) => Boolean(p.summary)).length;
  const dateStr = new Date().toISOString().slice(0, 10);

  const renderCard = (p: Paper, idx: number, topic?: string) => {
    const authors = p.authors.map((a) => a.name).join(', ') || 'Unknown Author';
    const doi = normalizeDoi(p.doi);
    const body = p.summary
      ? `<p><strong>TL;DR:</strong> ${escapeHtml(p.summary.tldr)}</p>
         ${p.summary.researchProblem ? `<p><strong>Research Problem:</strong> ${escapeHtml(p.summary.researchProblem)}</p>` : ''}
         ${p.summary.methodology ? `<p><strong>Methodology:</strong> ${escapeHtml(p.summary.methodology)}</p>` : ''}
         ${
           p.summary.keyFindings?.length
             ? `<div><strong>Key Findings:</strong><ul>${p.summary.keyFindings.map((f) => `<li>${escapeHtml(f)}</li>`).join('')}</ul></div>`
             : ''
         }
         ${p.summary.limitationsAndFutureWork ? `<p><strong>Limitations &amp; Future Work:</strong> ${escapeHtml(p.summary.limitationsAndFutureWork)}</p>` : ''}`
      : `<p class="muted"><em>No AI summary generated yet.</em></p>${
          p.abstract ? `<p><strong>Abstract:</strong> ${escapeHtml(p.abstract)}</p>` : ''
        }`;

    return `<article class="card">
      <h3>${idx}. ${escapeHtml(p.title)}</h3>
      <p class="meta">${escapeHtml(authors)} · ${p.year || 'n.d.'}${p.venue ? ` · ${escapeHtml(p.venue)}` : ''}${
      topic ? ` · ${escapeHtml(topic)}` : ''
    }</p>
      ${doi ? `<p class="doi"><a href="https://doi.org/${escapeHtml(doi)}">https://doi.org/${escapeHtml(doi)}</a></p>` : ''}
      ${body}
    </article>`;
  };

  let contentHtml = '';
  if (papers.length === 0) {
    contentHtml = '<p><em>No papers match the current report filters.</em></p>';
  } else if (groupBy === 'topic') {
    contentHtml = groupPapersByTopicFolder(papers, folders)
      .map(
        (g) => `<section class="topic-section">
          <h2><span class="dot" style="background:${escapeHtml(g.color)}"></span>${escapeHtml(g.folderName)} <span class="count">(${g.papers.length})</span></h2>
          ${g.papers.map((p, i) => renderCard(p, i + 1)).join('')}
        </section>`
      )
      .join('');
  } else {
    contentHtml = papers
      .map((p, i) => renderCard(p, i + 1, folderMap.get(p.folderId) || 'Unfiled'))
      .join('');
  }

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>ScholarGraph — AI Summary Report</title>
  <style>
    body { font-family: Georgia, "Times New Roman", serif; color: #111827; max-width: 860px; margin: 0 auto; padding: 48px 28px; line-height: 1.6; background: #fff; }
    header { border-bottom: 2px solid #111827; padding-bottom: 16px; margin-bottom: 28px; }
    h1 { font-size: 28px; margin: 0 0 8px; }
    h2 { font-size: 19px; margin: 28px 0 12px; border-bottom: 1px solid #cbd5e1; padding-bottom: 6px; display: flex; align-items: center; gap: 8px; }
    h3 { font-size: 16px; margin: 0 0 6px; color: #0f172a; }
    .subtitle, .meta { font-family: system-ui, -apple-system, sans-serif; font-size: 12px; color: #475569; margin: 2px 0; }
    .doi { font-family: ui-monospace, monospace; font-size: 11px; margin: 2px 0 8px; }
    .doi a { color: #1d4ed8; text-decoration: none; }
    .dot { width: 10px; height: 10px; border-radius: 999px; display: inline-block; }
    .count { font-family: ui-monospace, monospace; font-size: 13px; color: #64748b; font-weight: normal; }
    .card { border: 1px solid #e2e8f0; border-radius: 6px; padding: 16px 18px; margin-bottom: 14px; background: #f8fafc; break-inside: avoid; }
    .card p { margin: 6px 0; font-size: 14px; }
    .card ul { margin: 4px 0 8px; padding-left: 20px; font-size: 14px; }
    .muted { color: #64748b; }
    @media print { body { padding: 16px; max-width: none; } }
  </style>
</head>
<body>
  <header>
    <h1>ScholarGraph — AI Summary Report</h1>
    <p class="subtitle">${groupBy === 'topic' ? 'Grouped by Topic' : 'By Paper'} · Scope: ${escapeHtml(scopeLabel)} · ${papers.length} papers (${summarizedCount} summarized) · ${dateStr}</p>
  </header>
  ${contentHtml}
</body>
</html>`;
}

/**
 * Strips an optional `data:<mime>;base64,` URI prefix and whitespace from a base64 string.
 */
export function stripDataUrlPrefix(raw: string): string {
  const trimmed = raw.trim();
  const commaIdx = trimmed.indexOf(',');
  const payload =
    trimmed.startsWith('data:') && commaIdx !== -1 ? trimmed.slice(commaIdx + 1) : trimmed;
  return payload.replace(/\s+/g, '');
}

/**
 * Checks for the `%PDF-` signature within the first 1024 bytes (ISO 32000 permits leading preamble).
 */
export function hasPdfMagicHeader(bytes: Uint8Array): boolean {
  const limit = Math.min(bytes.byteLength, 1024);
  if (limit < 5) return false;
  for (let i = 0; i <= limit - 5; i++) {
    if (
      bytes[i] === 0x25 && // %
      bytes[i + 1] === 0x50 && // P
      bytes[i + 2] === 0x44 && // D
      bytes[i + 3] === 0x46 && // F
      bytes[i + 4] === 0x2d // -
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true if the byte buffer is large enough to be a PDF and starts with a `%PDF-` header.
 */
export function isLikelyValidPdfBytes(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 100 && hasPdfMagicHeader(bytes);
}

/**
 * Converts a paper or search candidate into a lightweight reference entry
 * suitable for storing under Cites / Cited by without importing it into the library.
 */
export function candidateToExtractedReference(
  item: Pick<Paper, 'title' | 'authors' | 'year' | 'doi' | 'venue' | 'openAlexId'>
): ExtractedReference {
  const cleanOa = item.openAlexId ? item.openAlexId.replace('https://openalex.org/', '') : undefined;
  return {
    title: item.title.replace(/\s+/g, ' ').trim(),
    authors: (item.authors || []).map((a) => a.name).filter(Boolean).slice(0, 12),
    year: item.year || undefined,
    doi: normalizeDoi(item.doi),
    venue: item.venue || undefined,
    openAlexId: cleanOa || undefined,
  };
}

/**
 * Deduplicates and merges reference entries by DOI, OpenAlex ID, or normalized title,
 * enriching missing metadata fields when a richer entry arrives.
 */
export function mergeExtractedReferences(
  existing: ExtractedReference[] = [],
  incoming: ExtractedReference[] = [],
  maxItems = 150
): ExtractedReference[] {
  const result: ExtractedReference[] = [];
  const byKey = new Map<string, number>();

  const getKeys = (ref: ExtractedReference): string[] => {
    const keys: string[] = [];
    const nd = normalizeDoi(ref.doi);
    if (nd) keys.push(`doi:${nd}`);
    const oa = ref.openAlexId ? ref.openAlexId.replace('https://openalex.org/', '').trim() : '';
    if (oa) keys.push(`oa:${oa}`);
    const tKey = (ref.title || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (tKey) keys.push(`title:${tKey}`);
    return keys;
  };

  const upsert = (raw: ExtractedReference) => {
    const title = (raw.title || '').replace(/\s+/g, ' ').trim();
    if (title.length < 2) return;
    const cleanRef: ExtractedReference = {
      title,
      authors: Array.isArray(raw.authors) ? raw.authors.map((a) => String(a || '').trim()).filter(Boolean) : [],
      year: raw.year && Number.isFinite(raw.year) ? raw.year : undefined,
      doi: normalizeDoi(raw.doi),
      venue: raw.venue?.trim() || undefined,
      openAlexId: raw.openAlexId ? raw.openAlexId.replace('https://openalex.org/', '').trim() || undefined : undefined,
    };
    const keys = getKeys(cleanRef);
    let existingIdx: number | undefined;
    for (const k of keys) {
      if (byKey.has(k)) {
        existingIdx = byKey.get(k);
        break;
      }
    }
    if (existingIdx !== undefined) {
      const prev = result[existingIdx];
      const merged: ExtractedReference = {
        title: prev.title || cleanRef.title,
        authors: prev.authors.length >= cleanRef.authors.length ? prev.authors : cleanRef.authors,
        year: prev.year || cleanRef.year,
        doi: prev.doi || cleanRef.doi,
        venue: prev.venue || cleanRef.venue,
        openAlexId: prev.openAlexId || cleanRef.openAlexId,
      };
      result[existingIdx] = merged;
      for (const k of [...getKeys(merged), ...keys]) {
        byKey.set(k, existingIdx);
      }
    } else if (result.length < maxItems) {
      const idx = result.length;
      result.push(cleanRef);
      for (const k of keys) {
        byKey.set(k, idx);
      }
    }
  };

  existing.forEach(upsert);
  incoming.forEach(upsert);
  return result;
}



