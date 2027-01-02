import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ExternalLink,
  FilePlus2,
  FileText,
  Plus,
  Search,
  Settings2,
  Upload,
} from 'lucide-react';
import type { AppSettings, Paper, SearchSource } from '../types/scholar';
import {
  buildGoogleScholarUrl,
  buildResearchGateUrl,
  detectQueryType,
  formatAuthorsShort,
  normalizeDoi,
} from '../utils/academicUtils';
import { runAcademicSearch } from '../services/apiClient';

interface SearchViewProps {
  settings: AppSettings;
  libraryPapers: Paper[];
  onToggleSource: (source: SearchSource) => void;
  onAddPaper: (paper: Omit<Paper, 'folderId' | 'addedAt'>) => Promise<void>;
  onOpenSettings: () => void;
  onOpenImport: () => void;
  initialQuery?: { text: string; nonce: number } | null;
}

const SOURCE_META: { id: SearchSource; label: string; liveFree: boolean; hint?: string }[] = [
  { id: 'openalex', label: 'OpenAlex', liveFree: true },
  { id: 'crossref', label: 'Crossref', liveFree: true },
  { id: 'europepmc', label: 'Europe PMC', liveFree: true },
  { id: 'semanticscholar', label: 'Semantic Scholar', liveFree: false, hint: 'Optional API key' },
  { id: 'scopus', label: 'Scopus', liveFree: false, hint: 'Elsevier key required' },
  { id: 'wos', label: 'Web of Science', liveFree: false, hint: 'Clarivate key required' },
];

const QUICK_QUERIES = [
  'transformer attention',
  'knowledge graph retrieval',
  'protein structure prediction',
  '10.1038/s41586-021-03819-2',
];

export const SearchView: React.FC<SearchViewProps> = ({
  settings,
  libraryPapers,
  onToggleSource,
  onAddPaper,
  onOpenSettings,
  onOpenImport,
  initialQuery,
}) => {
  const [query, setQuery] = useState(initialQuery?.text || '');
  const [loading, setLoading] = useState(false);
  const [hasSearched, setHasSearched] = useState(false);
  const [results, setResults] = useState<Omit<Paper, 'folderId' | 'addedAt'>[]>([]);
  const [errors, setErrors] = useState<{ source: SearchSource; message: string }[]>([]);
  const [addingIds, setAddingIds] = useState<Record<string, boolean>>({});
  const lastHandledNonceRef = useRef<number | null>(null);

  const detected = useMemo(() => detectQueryType(query), [query]);

  const libraryIdSet = useMemo(
    () => new Set(libraryPapers.map((p) => p.id)),
    [libraryPapers]
  );

  const libraryDoiSet = useMemo(() => {
    const s = new Set<string>();
    for (const p of libraryPapers) {
      const d = normalizeDoi(p.doi);
      if (d) s.add(d);
    }
    return s;
  }, [libraryPapers]);

  const libraryTitleSet = useMemo(() => {
    return new Set(libraryPapers.map((p) => p.title.toLowerCase().replace(/[^a-z0-9]/g, '')));
  }, [libraryPapers]);

  const isInLibrary = (candidate: Omit<Paper, 'folderId' | 'addedAt'>) => {
    if (libraryIdSet.has(candidate.id)) return true;
    const d = normalizeDoi(candidate.doi);
    if (d && libraryDoiSet.has(d)) return true;
    return libraryTitleSet.has(candidate.title.toLowerCase().replace(/[^a-z0-9]/g, ''));
  };

  const executeSearch = async (searchText?: string) => {
    const activeQuery = (searchText ?? query).trim();
    if (!activeQuery) return;
    if (settings.activeSources.length === 0) {
      setErrors([{ source: 'openalex', message: 'Select at least one academic database source.' }]);
      return;
    }
    setLoading(true);
    setHasSearched(true);
    setErrors([]);
    try {
      const response = await runAcademicSearch(
        activeQuery,
        settings.activeSources,
        settings
      );
      setResults(response.papers);
      setErrors(response.errors);
    } catch (err: unknown) {
      setErrors([
        {
          source: 'openalex',
          message: err instanceof Error ? err.message : 'Search request failed.',
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!initialQuery || initialQuery.nonce === lastHandledNonceRef.current) return;
    lastHandledNonceRef.current = initialQuery.nonce;
    setQuery(initialQuery.text);
    void executeSearch(initialQuery.text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuery?.nonce]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    executeSearch();
  };

  const handleAdd = async (paper: Omit<Paper, 'folderId' | 'addedAt'>) => {
    setAddingIds((prev) => ({ ...prev, [paper.id]: true }));
    try {
      await onAddPaper(paper);
    } finally {
      setAddingIds((prev) => ({ ...prev, [paper.id]: false }));
    }
  };

  const handleAddAllNew = async () => {
    for (const p of results) {
      if (!isInLibrary(p)) {
        await handleAdd(p);
      }
    }
  };

  const newResultsCount = results.filter((p) => !isInLibrary(p)).length;

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-5xl mx-auto px-6 py-7 space-y-6">
        {/* Heading & Fallback Import Action */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
              Literature Discovery
            </h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Query OpenAlex, Crossref, Europe PMC, and configured indexes by keywords, author, or DOI.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenImport}
              className="flex items-center gap-2 px-3 py-2 rounded-md text-xs font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5" />
              Import BibTeX / PDF
            </button>
          </div>
        </div>

        {/* Search Input Form */}
        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="flex flex-col sm:flex-row gap-2">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Search keywords, author name, or DOI"
                placeholder="Search keywords, author name (e.g. Vaswani, A.), or paste DOI…"
                className="w-full pl-10 pr-24 py-2.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 outline-none transition-shadow"
              />
              {query.trim().length > 0 && (
                <span className="absolute right-3 top-1/2 -translate-y-1/2 font-mono text-[11px] uppercase tracking-wider text-blue-700 dark:text-blue-400">
                  {detected.type === 'doi' ? 'DOI detected' : detected.type}
                </span>
              )}
            </div>
            <button
              type="submit"
              disabled={loading}
              className="px-5 py-2.5 rounded-md text-sm font-medium bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
            >
              {loading ? 'Searching…' : 'Search Databases'}
            </button>
          </div>

          {/* Interactive Database Selector Pills + Demo Toggle */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Database sources">
              {SOURCE_META.map((src) => {
                const active = settings.activeSources.includes(src.id);
                const needsKey =
                  (src.id === 'scopus' && !settings.apiKeys.scopusApiKey) ||
                  (src.id === 'wos' && !settings.apiKeys.wosApiKey);
                return (
                  <button
                    key={src.id}
                    type="button"
                    onClick={() => onToggleSource(src.id)}
                    title={src.hint || `Toggle ${src.label}`}
                    className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-slate-900 text-white border-slate-900 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-100'
                        : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400 dark:bg-slate-900 dark:text-slate-400 dark:border-slate-700 dark:hover:border-slate-500'
                    }`}
                  >
                    {src.label}
                    {needsKey && !active ? ' (key)' : ''}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={onOpenSettings}
                aria-label="Configure database API keys"
                className="flex items-center gap-1 px-2 py-1 rounded-md text-xs text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 transition-colors whitespace-nowrap"
              >
                <Settings2 className="w-3.5 h-3.5" />
                Keys
              </button>
            </div>
          </div>
        </form>

        {/* Note on Google Scholar & ResearchGate */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 border border-slate-200/80 dark:border-slate-800 bg-slate-100/60 dark:bg-slate-900/50 rounded-md px-3.5 py-2.5">
          <span>
            Google Scholar and ResearchGate do not provide public search APIs. Every record includes one-click deep links to open there, or use BibTeX/PDF import.
          </span>
        </div>

        {/* Error messages */}
        {errors.length > 0 && (
          <div className="space-y-1.5">
            {errors.map((err, i) => (
              <div
                key={`${err.source}-${i}`}
                role="alert"
                className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-md border border-rose-200 dark:border-rose-900/70 bg-rose-50/70 dark:bg-rose-950/30 text-xs text-rose-800 dark:text-rose-200"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <span className="font-semibold uppercase tracking-wide mr-1.5">{err.source}:</span>
                  <span>{err.message}</span>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Loading skeleton */}
        {loading && (
          <div className="space-y-3">
            {[1, 2, 3].map((idx) => (
              <div
                key={idx}
                className="p-5 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 animate-pulse space-y-3"
              >
                <div className="h-4 w-3/4 bg-slate-200 dark:bg-slate-800 rounded" />
                <div className="h-3 w-1/2 bg-slate-200 dark:bg-slate-800 rounded" />
                <div className="h-3 w-full bg-slate-100 dark:bg-slate-800/60 rounded" />
                <div className="h-3 w-5/6 bg-slate-100 dark:bg-slate-800/60 rounded" />
              </div>
            ))}
          </div>
        )}

        {/* Empty / Initial state */}
        {!loading && !hasSearched && (
          <div className="py-12 border border-dashed border-slate-300 dark:border-slate-800 rounded-md text-center px-6">
            <FilePlus2 className="w-8 h-8 text-slate-400 mx-auto mb-3" />
            <h2 className="text-base font-medium text-slate-800 dark:text-slate-200">
              Start a literature search
            </h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Enter keywords, an author name, or a DOI. Results are automatically categorized into your topic folders on ingest.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              {QUICK_QUERIES.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => {
                    setQuery(q);
                    executeSearch(q);
                  }}
                  className="px-3 py-1.5 rounded-md text-xs border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-blue-500 hover:text-blue-700 dark:hover:text-blue-400 transition-colors"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Results list */}
        {!loading && hasSearched && results.length === 0 && (
          <div className="py-12 text-center border border-slate-200 dark:border-slate-800 rounded-md bg-white dark:bg-slate-900">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              No matching records found.
            </p>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              Try broader keywords, switch on another live database, or import via BibTeX / PDF.
            </p>
          </div>
        )}

        {!loading && results.length > 0 && (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
              <span className="tabular-nums">
                Showing {results.length} result{results.length === 1 ? '' : 's'}
                {detected.doi ? ` for DOI ${detected.doi}` : ''}
              </span>
              {newResultsCount > 1 && (
                <button
                  type="button"
                  onClick={handleAddAllNew}
                  className="font-medium text-blue-700 dark:text-blue-400 hover:underline whitespace-nowrap"
                >
                  Add all {newResultsCount} new papers
                </button>
              )}
            </div>

            <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-md bg-white dark:bg-slate-900">
              {results.map((paper) => {
                const alreadyAdded = isInLibrary(paper);
                const busy = addingIds[paper.id];
                return (
                  <article key={paper.id} className="p-5 hover:bg-slate-50/70 dark:hover:bg-slate-800/30 transition-colors">
                    <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                      <div className="min-w-0 flex-1 space-y-1.5">
                        {/* Quiet unboxed metadata line */}
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                          <span className="uppercase tracking-wider font-medium text-[11px]">{paper.source}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{paper.year}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">
                            {paper.citationCount.toLocaleString()} citations
                          </span>
                          {(paper.localPdfId || paper.pdfUrl || paper.isOpenAccess) && (() => {
                            const libMatch = libraryPapers.find((lp) => {
                              const d = normalizeDoi(paper.doi);
                              return (d && normalizeDoi(lp.doi) === d) || lp.title.toLowerCase().replace(/[^a-z0-9]/g, '') === paper.title.toLowerCase().replace(/[^a-z0-9]/g, '');
                            });
                            const isAttached = Boolean(paper.localPdfId || libMatch?.localPdfId);
                            return (
                              <>
                                <span aria-hidden="true">·</span>
                                <span
                                  data-testid="pdf-status-badge"
                                  title={
                                    isAttached
                                      ? 'PDF attached in library database'
                                      : 'PDF available online (not yet attached)'
                                  }
                                  className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[10px] font-mono font-semibold uppercase leading-none ${
                                    isAttached
                                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                                      : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
                                  }`}
                                >
                                  PDF
                                </span>
                              </>
                            );
                          })()}
                        </div>

                        <h3 className="font-scholar-serif text-[17px] font-semibold leading-snug text-slate-900 dark:text-slate-100">
                          {paper.title}
                        </h3>

                        <p className="text-xs text-slate-600 dark:text-slate-400">
                          {formatAuthorsShort(paper.authors)}
                          {paper.venue ? ` · ${paper.venue}` : ''}
                          {paper.doi ? (
                            <span className="font-mono ml-2 text-slate-500 dark:text-slate-500">
                              DOI: {paper.doi}
                            </span>
                          ) : null}
                        </p>

                        <p className="font-scholar-serif text-[13.5px] leading-relaxed text-slate-700 dark:text-slate-300 line-clamp-3 pt-1">
                          {paper.abstract}
                        </p>

                        {/* External deep links */}
                        <div className="flex flex-wrap items-center gap-4 pt-2 text-xs">
                          <a
                            href={buildGoogleScholarUrl(paper)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-slate-600 hover:text-blue-700 dark:text-slate-400 dark:hover:text-blue-400 transition-colors"
                          >
                            Google Scholar
                            <ExternalLink className="w-3 h-3" />
                          </a>
                          <a
                            href={buildResearchGateUrl(paper)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-slate-600 hover:text-blue-700 dark:text-slate-400 dark:hover:text-blue-400 transition-colors"
                          >
                            ResearchGate
                            <ExternalLink className="w-3 h-3" />
                          </a>
                          {paper.pdfUrl && (
                            <a
                              href={paper.pdfUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-emerald-700 hover:underline dark:text-emerald-400"
                            >
                              <FileText className="w-3 h-3" />
                              PDF Link
                            </a>
                          )}
                        </div>
                      </div>

                      <div className="shrink-0 flex sm:flex-col items-end gap-2">
                        <button
                          type="button"
                          disabled={alreadyAdded || busy}
                          onClick={() => handleAdd(paper)}
                          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                            alreadyAdded
                              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900'
                              : 'bg-slate-900 text-white hover:bg-blue-700 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-blue-400'
                          }`}
                        >
                          {alreadyAdded ? (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              In Library
                            </>
                          ) : (
                            <>
                              <Plus className="w-3.5 h-3.5" />
                              {busy ? 'Adding…' : 'Add to Library'}
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
