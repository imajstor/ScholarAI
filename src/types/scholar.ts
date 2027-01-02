export type SearchSource =
  | 'openalex'
  | 'crossref'
  | 'europepmc'
  | 'semanticscholar'
  | 'scopus'
  | 'wos';

export type WorkspaceTab = 'search' | 'library' | 'graph' | 'bibliography';

export type BibliographyStyle = 'apa7' | 'mla9' | 'chicago' | 'ieee' | 'harvard' | 'mdpi';

export interface Author {
  name: string;
  orcid?: string;
  affiliation?: string;
}

export interface ExtractedReference {
  title: string;
  authors: string[];
  year?: number;
  doi?: string;
  venue?: string;
  openAlexId?: string;
}

export interface AISummary {
  tldr: string;
  researchProblem: string;
  methodology: string;
  keyFindings: string[];
  limitationsAndFutureWork: string;
  extractedCitations: ExtractedReference[];
  generatedAt: string;
  model: string;
}

export interface NotesReportTheme {
  theme: string;
  summary: string;
  papers: string[];
}

export interface NotesReportHighlight {
  title: string;
  relevance?: string;
  takeaway: string;
}

export interface NotesReportSummary {
  reportTitle?: string;
  topic?: string;
  mode?: 'state_of_art' | 'summary';
  executiveSummary: string;
  currentStateOfArt?: string;
  keyThemes: NotesReportTheme[];
  agreementsAndContradictions?: string[];
  researchGaps?: string[];
  futureDirections?: string[];
  openQuestions: string[];
  paperHighlights: NotesReportHighlight[];
  conclusion?: string;
  paperCount: number;
  usedAbstracts?: boolean;
  generatedAt: string;
  model: string;
}

export interface NotesReportEntry {
  paperId: string;
  title: string;
  authors: string;
  year: number;
  venue?: string;
  doi?: string;
  folderName: string;
  notes: string;
  abstract?: string;
}

export interface Paper {
  id: string;
  title: string;
  authors: Author[];
  year: number;
  venue?: string;
  doi?: string;
  abstract: string;
  citationCount: number;
  referenceCount?: number;
  source: SearchSource | 'bibtex' | 'pdf' | 'manual';
  openAlexId?: string;
  pmcid?: string;
  pdfUrl?: string;
  isOpenAccess?: boolean;
  localPdfId?: string;
  localPdfName?: string;
  localPdfSize?: number;
  folderId: string;
  tags: string[];
  concepts?: string[];
  referencedWorks?: string[];
  citedRefs?: ExtractedReference[];
  citingRefs?: ExtractedReference[];
  summary?: AISummary;
  addedAt: string;
  updatedAt?: string;
  notes?: string;
  crawlDepth?: number;
  volume?: string;
  issue?: string;
  pages?: string;
  url?: string;
  isNew?: boolean;
}

export interface TopicFolder {
  id: string;
  name: string;
  parentId: string | null;
  color: string;
  description?: string;
  createdAt: string;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  type: 'citation' | 'similarity';
  weight: number;
  label?: string;
}

export interface ApiKeySettings {
  semanticScholarApiKey: string;
  scopusApiKey: string;
  wosApiKey: string;
}

export interface AppSettings {
  demoMode: boolean;
  activeSources: SearchSource[];
  apiKeys: ApiKeySettings;
  defaultBibStyle: BibliographyStyle;
  theme: 'light' | 'dark';
  autoCategorizeOnIngest: boolean;
}

export interface CrawlConfig {
  seedPaperId: string;
  depth: 1 | 2;
  maxPerHop: number;
  source: 'openalex' | 'crossref' | 'semanticscholar';
}

export interface CrawlProgress {
  running: boolean;
  currentHop: number;
  totalHops: number;
  processedSeeds: number;
  totalSeeds: number;
  addedPapers: number;
  addedEdges: number;
  statusMessage: string;
  logs: string[];
  stopped?: boolean;
  error?: string;
}

export interface BackupPdfFile {
  id: string;
  name: string;
  mimeType: string;
  base64: string;
}

export interface WorkspaceBackup {
  version: string;
  exportedAt: string;
  papers: Paper[];
  folders: TopicFolder[];
  edges: GraphEdge[];
  settings: Omit<AppSettings, 'apiKeys'>;
  pdfTexts?: Record<string, string>;
  localPdfs?: BackupPdfFile[];
}

export interface SearchQueryResult {
  papers: Omit<Paper, 'folderId' | 'addedAt'>[];
  errors: { source: SearchSource; message: string }[];
  detectedType: 'doi' | 'author' | 'keywords';
  detectedDoi?: string;
}
