import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileText,
  FolderInput,
  GitBranch,
  GripVertical,
  Link2,
  NotebookPen,
  Network,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { GraphEdge, Paper, TopicFolder } from '../types/scholar';
import {
  buildGoogleScholarUrl,
  buildResearchGateUrl,
  formatAuthorsShort,
  formatCitation,
  normalizeDoi,
} from '../utils/academicUtils';

interface LibraryViewProps {
  papers: Paper[];
  folders: TopicFolder[];
  edges: GraphEdge[];
  selectedFolderId: string | 'all';
  selectedTag: string | null;
  libraryFilter: 'all' | 'summarized' | 'new';
  selectedPaperId: string | null;
  onSelectPaper: (id: string | null) => void;
  onMovePaper: (paperId: string, folderId: string) => void;
  onMovePapers: (paperIds: string[], folderId: string) => void;
  onDeletePaper: (paperId: string) => void;
  onDeletePapers: (paperIds: string[]) => void;
  onUpdateTags: (paperId: string, tags: string[]) => void;
  onUpdateNotes: (paperId: string, notes: string) => void;
  onAttachPdf: (paperId: string, file: File) => Promise<void>;
  onDownloadPdf: (paper: Paper) => Promise<void>;
  onViewPdf: (paper: Paper, mode?: 'pdf' | 'text') => void;
  onSummarizePaper: (paper: Paper) => Promise<void>;
  onOpenCrawl: (paperId: string) => void;
  onAddExtractedRef: (
    title: string,
    authors: string[],
    year?: number,
    doi?: string,
    parentPaperId?: string,
    targetFolderId?: string,
    openInReader?: boolean,
    direction?: 'cites' | 'citedBy',
    venue?: string,
    openAlexId?: string
  ) => void;
  onFetchFromDoi: (paper: Paper) => Promise<void>;
  onFetchAbstractFromDoi: (paper: Paper, customDoi?: string) => Promise<boolean>;
  onUpdateAbstract: (paperId: string, abstract: string, doi?: string) => void;
  onUpdateMetadata: (
    paperId: string,
    updates: Partial<
      Pick<Paper, 'title' | 'authors' | 'year' | 'venue' | 'volume' | 'issue' | 'pages' | 'doi' | 'pdfUrl' | 'abstract'>
    > & { plainText?: string }
  ) => void;
  onExtractRefsFromPdf: (paper: Paper, file?: File) => Promise<void>;
  onViewInGraph: (paperId: string) => void;
  pdfTexts: Record<string, string>;
  fetchingDoiId: string | null;
  fetchingAbstractId: string | null;
  extractingRefsId: string | null;
  onSearchAuthor: (authorName: string) => void;
  onOpenImport: () => void;
  onOpenNotesReport: () => void;
  summarizingId: string | null;
  summarizeError: string | null;
}

export const LibraryView: React.FC<LibraryViewProps> = ({
  papers,
  folders,
  edges,
  selectedFolderId,
  selectedTag,
  libraryFilter,
  selectedPaperId,
  onSelectPaper,
  onMovePaper,
  onMovePapers,
  onDeletePaper,
  onDeletePapers,
  onUpdateTags,
  onUpdateNotes,
  onAttachPdf,
  onDownloadPdf,
  onViewPdf,
  onSummarizePaper,
  onOpenCrawl,
  onAddExtractedRef,
  onFetchFromDoi,
  onFetchAbstractFromDoi,
  onUpdateAbstract,
  onUpdateMetadata,
  onExtractRefsFromPdf,
  onViewInGraph,
  pdfTexts,
  fetchingDoiId,
  fetchingAbstractId,
  extractingRefsId,
  onSearchAuthor,
  onOpenImport,
  onOpenNotesReport,
  summarizingId,
  summarizeError,
}) => {
  const [filterText, setFilterText] = useState('');
  const [sortBy, setSortBy] = useState<'year' | 'citations' | 'title' | 'added'>('citations');
  const [newTag, setNewTag] = useState('');
  const [editingAbstract, setEditingAbstract] = useState(false);
  const [abstractDraft, setAbstractDraft] = useState('');
  const [editingMetadata, setEditingMetadata] = useState(false);
  const [metaDraft, setMetaDraft] = useState({
    title: '',
    authors: '',
    year: '',
    venue: '',
    volume: '',
    issue: '',
    pages: '',
    doi: '',
    pdfUrl: '',
    abstract: '',
    plainText: '',
  });
  const [showDoiPrompt, setShowDoiPrompt] = useState(false);
  const [doiInputDraft, setDoiInputDraft] = useState('');
  const [showAttachDoi, setShowAttachDoi] = useState(false);
  const [attachDoiDraft, setAttachDoiDraft] = useState('');
  const [attachDoiError, setAttachDoiError] = useState<string | null>(null);
  const [notesCopyFeedback, setNotesCopyFeedback] = useState<'abstract' | 'summary' | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkTargetFolderId, setBulkTargetFolderId] = useState<string>('');
  const selectAllRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const refPdfInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const validIds = new Set(papers.map((p) => p.id));
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (validIds.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [papers]);

  useEffect(() => {
    if (!folders.some((f) => f.id === bulkTargetFolderId)) {
      setBulkTargetFolderId(folders[0]?.id || '');
    }
  }, [folders, bulkTargetFolderId]);

  useEffect(() => {
    setEditingAbstract(false);
    setEditingMetadata(false);
    setShowDoiPrompt(false);
    setShowAttachDoi(false);
    setAttachDoiDraft('');
    setAttachDoiError(null);
    setNotesCopyFeedback(null);
  }, [selectedPaperId]);

  const folderMap = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);

  const getDescendantIds = (rootId: string): Set<string> => {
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
  };

  const visiblePapers = useMemo(() => {
    const folderScope = selectedFolderId === 'all' ? null : getDescendantIds(selectedFolderId);
    const q = filterText.trim().toLowerCase();

    return papers
      .filter((p) => {
        if (libraryFilter === 'summarized' && !p.summary) return false;
        if (libraryFilter === 'new' && !p.isNew) return false;
        if (folderScope && !folderScope.has(p.folderId)) return false;
        if (selectedTag && !p.tags.includes(selectedTag)) return false;
        if (q) {
          const fullText = (pdfTexts[p.id] || '').toLowerCase();
          const hay = `${p.title} ${p.authors.map((a) => a.name).join(' ')} ${p.doi || ''} ${p.venue || ''} ${p.tags.join(' ')} ${p.abstract || ''} ${fullText}`;
          if (!hay.toLowerCase().includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'citations') return b.citationCount - a.citationCount;
        if (sortBy === 'year') return b.year - a.year;
        if (sortBy === 'title') return a.title.localeCompare(b.title);
        return b.addedAt.localeCompare(a.addedAt);
      });
  }, [papers, folders, selectedFolderId, selectedTag, libraryFilter, filterText, sortBy, pdfTexts]);

  const visibleIds = useMemo(() => visiblePapers.map((p) => p.id), [visiblePapers]);
  const selectedVisibleCount = useMemo(
    () => visibleIds.reduce((count, id) => count + (selectedIds.has(id) ? 1 : 0), 0),
    [visibleIds, selectedIds]
  );
  const allVisibleSelected = visibleIds.length > 0 && selectedVisibleCount === visibleIds.length;
  const someVisibleSelected = selectedVisibleCount > 0 && !allVisibleSelected;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someVisibleSelected;
    }
  }, [someVisibleSelected]);

  const togglePaperSelection = (paperId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(paperId)) next.delete(paperId);
      else next.add(paperId);
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        visibleIds.forEach((id) => next.delete(id));
      } else {
        visibleIds.forEach((id) => next.add(id));
      }
      return next;
    });
  };

  const handleBulkMove = () => {
    if (selectedIds.size === 0 || !bulkTargetFolderId) return;
    onMovePapers(Array.from(selectedIds), bulkTargetFolderId);
    setSelectedIds(new Set());
  };

  const handleBulkDelete = () => {
    if (selectedIds.size === 0) return;
    onDeletePapers(Array.from(selectedIds));
  };

  const activePaper = useMemo(() => {
    const found = papers.find((p) => p.id === selectedPaperId);
    if (found) return found;
    return visiblePapers[0] ?? null;
  }, [papers, selectedPaperId, visiblePapers]);

  const connectedRefs = useMemo(() => {
    if (!activePaper) return { cites: [] as Paper[], citedBy: [] as Paper[] };
    const byId = new Map(papers.map((p) => [p.id, p]));
    const cites: Paper[] = [];
    const citedBy: Paper[] = [];
    const seenCites = new Set<string>();
    const seenCitedBy = new Set<string>();
    for (const e of edges) {
      if (e.type !== 'citation') continue;
      if (e.source === activePaper.id && !seenCites.has(e.target)) {
        const target = byId.get(e.target);
        if (target) {
          seenCites.add(e.target);
          cites.push(target);
        }
      }
      if (e.target === activePaper.id && !seenCitedBy.has(e.source)) {
        const source = byId.get(e.source);
        if (source) {
          seenCitedBy.add(e.source);
          citedBy.push(source);
        }
      }
    }
    return { cites, citedBy };
  }, [activePaper, edges, papers]);

  const findExistingRefPaper = (title: string, doi?: string, openAlexId?: string): Paper | undefined => {
    const norm = normalizeDoi(doi);
    const cleanOa = openAlexId ? openAlexId.replace('https://openalex.org/', '').trim() : '';
    const titleLower = title.toLowerCase().trim();
    return papers.find(
      (p) =>
        (cleanOa && p.openAlexId?.replace('https://openalex.org/', '') === cleanOa) ||
        (norm && normalizeDoi(p.doi) === norm) ||
        p.title.toLowerCase().trim() === titleLower
    );
  };

  const unlinkedCites = useMemo(() => {
    const combined = [
      ...(activePaper?.citedRefs || []),
      ...(activePaper?.summary?.extractedCitations || []),
    ];
    if (combined.length === 0) return [];
    const linkedKeys = new Set<string>();
    for (const p of connectedRefs.cites) {
      const oa = p.openAlexId?.replace('https://openalex.org/', '');
      if (oa) linkedKeys.add(`oa:${oa}`);
      const nd = normalizeDoi(p.doi);
      if (nd) linkedKeys.add(`doi:${nd}`);
      linkedKeys.add(`title:${p.title.toLowerCase().replace(/[^a-z0-9]/g, '')}`);
    }
    const seen = new Set<string>();
    return combined.filter((ref) => {
      const oa = ref.openAlexId?.replace('https://openalex.org/', '');
      const nd = normalizeDoi(ref.doi);
      const tKey = `title:${ref.title.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
      if (oa && (linkedKeys.has(`oa:${oa}`) || seen.has(`oa:${oa}`))) return false;
      if (nd && (linkedKeys.has(`doi:${nd}`) || seen.has(`doi:${nd}`))) return false;
      if (linkedKeys.has(tKey) || seen.has(tKey)) return false;
      if (oa) seen.add(`oa:${oa}`);
      if (nd) seen.add(`doi:${nd}`);
      seen.add(tKey);
      return true;
    });
  }, [activePaper, connectedRefs.cites]);

  const unlinkedCitedBy = useMemo(() => {
    const list = activePaper?.citingRefs || [];
    if (list.length === 0) return [];
    const linkedKeys = new Set<string>();
    for (const p of connectedRefs.citedBy) {
      const oa = p.openAlexId?.replace('https://openalex.org/', '');
      if (oa) linkedKeys.add(`oa:${oa}`);
      const nd = normalizeDoi(p.doi);
      if (nd) linkedKeys.add(`doi:${nd}`);
      linkedKeys.add(`title:${p.title.toLowerCase().replace(/[^a-z0-9]/g, '')}`);
    }
    const seen = new Set<string>();
    return list.filter((ref) => {
      const oa = ref.openAlexId?.replace('https://openalex.org/', '');
      const nd = normalizeDoi(ref.doi);
      const tKey = `title:${ref.title.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
      if (oa && (linkedKeys.has(`oa:${oa}`) || seen.has(`oa:${oa}`))) return false;
      if (nd && (linkedKeys.has(`doi:${nd}`) || seen.has(`doi:${nd}`))) return false;
      if (linkedKeys.has(tKey) || seen.has(tKey)) return false;
      if (oa) seen.add(`oa:${oa}`);
      if (nd) seen.add(`doi:${nd}`);
      seen.add(tKey);
      return true;
    });
  }, [activePaper, connectedRefs.citedBy]);

  const totalCitesCount = connectedRefs.cites.length + unlinkedCites.length;
  const totalCitedByCount = connectedRefs.citedBy.length + unlinkedCitedBy.length;

  const currentFolderName = selectedTag
    ? `Tag: ${selectedTag}`
    : libraryFilter === 'summarized'
    ? 'AI Summarized'
    : libraryFilter === 'new'
    ? 'New Publications'
    : selectedFolderId === 'all'
    ? 'All Publications'
    : folderMap.get(selectedFolderId)?.name || 'Library';

  const handleAddTag = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activePaper || !newTag.trim()) return;
    const cleaned = newTag.trim();
    if (!activePaper.tags.some((t) => t.toLowerCase() === cleaned.toLowerCase())) {
      onUpdateTags(activePaper.id, [...activePaper.tags, cleaned]);
    }
    setNewTag('');
  };

  const handleRemoveTag = (tag: string) => {
    if (!activePaper) return;
    onUpdateTags(
      activePaper.id,
      activePaper.tags.filter((t) => t !== tag)
    );
  };

  const handlePdfChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file && activePaper) {
      await onAttachPdf(activePaper.id, file);
    }
    e.target.value = '';
  };

  return (
    <div className="h-full flex flex-col lg:flex-row overflow-hidden">
      {/* Left Pane: Dense Paper List */}
      <div className="w-full lg:w-[370px] xl:w-[390px] shrink-0 h-[42%] lg:h-full flex flex-col border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131822]">
        <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              {currentFolderName}
              <span className="ml-2 font-mono text-xs font-normal tabular-nums text-slate-500">
                {visiblePapers.length}
              </span>
            </h2>
            <button
              type="button"
              onClick={onOpenImport}
              className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
            >
              <Upload className="w-3 h-3" />
              Import
            </button>
          </div>
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                aria-label="Filter library papers"
                placeholder="Filter title, author, DOI, PDF text…"
                className="w-full pl-8 pr-2.5 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 outline-none focus:border-blue-500"
              />
            </div>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
              aria-label="Sort papers"
              className="px-2 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-300 outline-none"
            >
              <option value="citations">Citations</option>
              <option value="year">Year</option>
              <option value="title">Title</option>
              <option value="added">Recent</option>
            </select>
          </div>

          {visiblePapers.length > 0 && (
            <div className="pt-0.5 space-y-2">
              <div className="flex items-center justify-between gap-2 text-[11.5px] text-slate-600 dark:text-slate-400">
                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    ref={selectAllRef}
                    type="checkbox"
                    checked={allVisibleSelected}
                    onChange={toggleSelectAllVisible}
                    aria-label="Select all visible publications"
                    className="w-3.5 h-3.5 rounded border-slate-300 dark:border-slate-600 text-blue-700 accent-blue-700 cursor-pointer"
                  />
                  <span>
                    {selectedIds.size > 0
                      ? `${selectedIds.size} selected`
                      : `Select all (${visiblePapers.length})`}
                  </span>
                </label>
                {selectedIds.size > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedIds(new Set())}
                    className="inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 transition-colors"
                  >
                    <X className="w-3 h-3" />
                    Clear
                  </button>
                )}
              </div>

              {selectedIds.size > 0 && (
                <div
                  role="toolbar"
                  aria-label="Bulk actions for selected publications"
                  className="flex items-center gap-1.5 p-2 rounded-md border border-blue-200 dark:border-blue-900 bg-blue-50/75 dark:bg-blue-950/40"
                >
                  <select
                    value={bulkTargetFolderId}
                    onChange={(e) => setBulkTargetFolderId(e.target.value)}
                    aria-label="Target topic for selected publications"
                    className="flex-1 min-w-0 px-2 py-1 text-[11.5px] rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 outline-none"
                  >
                    {folders.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleBulkMove}
                    disabled={!bulkTargetFolderId}
                    title="Move selected publications to chosen topic"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11.5px] font-medium bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                  >
                    <FolderInput className="w-3 h-3" />
                    Move
                  </button>
                  <button
                    type="button"
                    onClick={handleBulkDelete}
                    title="Delete selected publications"
                    aria-label={`Delete ${selectedIds.size} selected publications`}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11.5px] font-medium border border-rose-300 dark:border-rose-800 bg-white dark:bg-slate-900 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Trash2 className="w-3 h-3" />
                    Delete
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/80">
          {visiblePapers.length === 0 ? (
            <div className="p-8 text-center">
              <BookOpen className="w-6 h-6 text-slate-400 mx-auto mb-2" />
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                No papers match this view.
              </p>
              <p className="mt-1 text-[11.5px] text-slate-500 dark:text-slate-400">
                Search databases or import BibTeX / PDF files to add entries.
              </p>
            </div>
          ) : (
            visiblePapers.map((paper) => {
              const isSelected = activePaper?.id === paper.id;
              const isChecked = selectedIds.has(paper.id);
              const folder = folderMap.get(paper.folderId);
              return (
                <div
                  key={paper.id}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData('text/scholargraph-paper', paper.id);
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                  className={`group flex items-start gap-1.5 px-3 py-3 transition-colors ${
                    isSelected
                      ? 'bg-blue-50/75 dark:bg-blue-950/35'
                      : isChecked
                      ? 'bg-blue-50/40 dark:bg-blue-950/20'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={isChecked}
                    onChange={() => togglePaperSelection(paper.id)}
                    onClick={(e) => e.stopPropagation()}
                    aria-label={`Select ${paper.title}`}
                    className="w-3.5 h-3.5 mt-1 shrink-0 rounded border-slate-300 dark:border-slate-600 text-blue-700 accent-blue-700 cursor-pointer"
                  />
                  <GripVertical
                    aria-hidden="true"
                    className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 mt-1 shrink-0 cursor-grab group-hover:text-slate-500"
                  />
                  <button
                    type="button"
                    onClick={() => onSelectPaper(paper.id)}
                    className="flex-1 min-w-0 text-left space-y-1 focus-visible:outline-none"
                  >
                    <h3
                      className={`text-[13px] leading-snug line-clamp-2 ${
                        isSelected
                          ? 'font-semibold text-blue-950 dark:text-blue-100'
                          : 'font-medium text-slate-900 dark:text-slate-100'
                      }`}
                    >
                      {paper.isNew && (
                        <span
                          data-testid="paper-new-badge"
                          className="inline-flex items-center mr-1.5 px-1.5 py-0.5 rounded text-[9.5px] font-semibold tracking-wider uppercase align-middle bg-amber-100 text-amber-800 dark:bg-amber-900/60 dark:text-amber-200"
                        >
                          NEW
                        </span>
                      )}
                      {paper.title}
                    </h3>
                    <p className="text-[11.5px] text-slate-600 dark:text-slate-400 truncate">
                      {formatAuthorsShort(paper.authors)} · <span className="font-mono tabular-nums">{paper.year}</span>
                      {paper.citationCount > 0 && (
                        <>
                          {' '}· <span className="font-mono tabular-nums">{paper.citationCount.toLocaleString()}</span> cit.
                        </>
                      )}
                    </p>
                    <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-500 truncate">
                      <span style={{ color: folder?.color }}>{folder?.name || 'Unfiled'}</span>
                      {paper.summary && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-blue-700 dark:text-blue-400">Summarized</span>
                        </>
                      )}
                      {(paper.localPdfId || paper.pdfUrl || paper.isOpenAccess) && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span
                            data-testid="pdf-status-badge"
                            title={
                              paper.localPdfId
                                ? 'PDF attached in library database'
                                : 'PDF available online (not yet attached)'
                            }
                            className={`inline-flex items-center px-1.5 py-0.5 rounded border text-[9.5px] font-mono font-semibold uppercase leading-none ${
                              paper.localPdfId
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                                : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700'
                            }`}
                          >
                            PDF
                          </span>
                        </>
                      )}
                      {Boolean(pdfTexts[paper.id]) && (
                        <span
                          title="Full text extracted from PDF and searchable"
                          className="text-[10px] text-emerald-700 dark:text-emerald-400 font-mono"
                        >
                          TXT
                        </span>
                      )}
                    </div>
                  </button>
                  <div
                    className={`mt-0.5 flex items-center gap-0.5 shrink-0 transition-opacity ${
                      fetchingDoiId === paper.id
                        ? 'opacity-100'
                        : 'sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100'
                    }`}
                  >
                    {paper.doi && (
                      <button
                        type="button"
                        disabled={fetchingDoiId === paper.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          onFetchFromDoi(paper);
                        }}
                        title="Refresh metadata & references from DOI"
                        aria-label={`Refresh data for ${paper.title}`}
                        className="p-1 rounded text-slate-400 hover:text-blue-700 hover:bg-blue-50 dark:text-slate-500 dark:hover:text-blue-400 dark:hover:bg-blue-950/40 disabled:opacity-60 transition-colors"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${
                            fetchingDoiId === paper.id ? 'animate-spin text-blue-600 dark:text-blue-400' : ''
                          }`}
                        />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeletePaper(paper.id);
                      }}
                      title="Delete paper"
                      aria-label={`Delete ${paper.title}`}
                      className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:text-slate-500 dark:hover:text-rose-400 dark:hover:bg-rose-950/40 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Right Pane: Serif Paper Reader & AI Summary Workspace */}
      <div className="flex-1 h-full overflow-y-auto bg-[#f7f8fa] dark:bg-[#0e1117]">
        {!activePaper ? (
          <div className="h-full flex items-center justify-center p-8 text-center">
            <div className="max-w-sm">
              <BookOpen className="w-8 h-8 text-slate-400 mx-auto mb-3" />
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                Select a publication to read
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Inspect abstracts, attach PDFs, run structured AI summarization, or launch reference crawling.
              </p>
            </div>
          </div>
        ) : (
          <div className="max-w-4xl mx-auto px-6 sm:px-8 py-7 space-y-7">
            {/* Paper Header */}
            <header className="space-y-3 border-b border-slate-200 dark:border-slate-800 pb-6">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="uppercase tracking-wider text-[11px] font-medium">
                    {activePaper.source}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{activePaper.year}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {activePaper.citationCount.toLocaleString()} citations
                  </span>
                  {activePaper.crawlDepth !== undefined && activePaper.crawlDepth > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>Crawl hop {activePaper.crawlDepth}</span>
                    </>
                  )}
                </div>

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      if (!editingMetadata) {
                        setMetaDraft({
                          title: activePaper.title || '',
                          authors: activePaper.authors.map((a) => a.name).join(', '),
                          year: String(activePaper.year || ''),
                          venue: activePaper.venue || '',
                          volume: activePaper.volume || '',
                          issue: activePaper.issue || '',
                          pages: activePaper.pages || '',
                          doi: activePaper.doi || '',
                          pdfUrl: activePaper.pdfUrl || '',
                          abstract: activePaper.abstract || '',
                          plainText: pdfTexts[activePaper.id] || '',
                        });
                      }
                      setEditingMetadata((v) => !v);
                    }}
                    className="inline-flex items-center gap-1 text-xs text-slate-600 hover:text-blue-700 dark:text-slate-400 dark:hover:text-blue-400 transition-colors"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    {editingMetadata ? 'Close Editor' : 'Edit Metadata'}
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeletePaper(activePaper.id)}
                    aria-label={`Remove ${activePaper.title} from library`}
                    className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Remove
                  </button>
                </div>
              </div>

              <h1 className="font-scholar-serif text-2xl sm:text-[26px] font-semibold leading-tight text-slate-950 dark:text-slate-50 text-balance">
                {activePaper.title}
              </h1>

              <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                {activePaper.authors.map((a, idx) => {
                  const isUnknown = !a.name || a.name.toLowerCase() === 'unknown author';
                  return (
                    <React.Fragment key={`${a.name}-${idx}`}>
                      {idx > 0 && <span className="text-slate-400 dark:text-slate-500">, </span>}
                      {isUnknown ? (
                        <span>{a.name || 'Unknown Author'}</span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onSearchAuthor(a.name)}
                          title={`Search publications by ${a.name}`}
                          aria-label={`Search publications by ${a.name}`}
                          className="text-left hover:text-blue-700 dark:hover:text-blue-400 hover:underline decoration-blue-400/70 underline-offset-2 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-500 rounded-sm cursor-pointer"
                        >
                          {a.name}
                        </button>
                      )}
                    </React.Fragment>
                  );
                })}
              </p>

              <p className="text-xs text-slate-500 dark:text-slate-400">
                {activePaper.venue}
                {activePaper.volume ? `, vol. ${activePaper.volume}` : ''}
                {activePaper.issue ? `(${activePaper.issue})` : ''}
                {activePaper.pages ? `, pp. ${activePaper.pages}` : ''}
                {activePaper.doi && (
                  <>
                    {' · '}
                    <a
                      href={`https://doi.org/${activePaper.doi}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-mono text-blue-700 dark:text-blue-400 hover:underline"
                    >
                      https://doi.org/{activePaper.doi}
                    </a>
                  </>
                )}
              </p>

              {/* Primary Action Row */}
              <div className="flex flex-wrap items-center gap-1.5 pt-3">
                <button
                  type="button"
                  onClick={() => onSummarizePaper(activePaper)}
                  disabled={summarizingId === activePaper.id}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {summarizingId === activePaper.id
                    ? 'Scanning…'
                    : activePaper.summary
                    ? 'Re-scan AI'
                    : 'Scan & Summarize'}
                </button>

                <button
                  type="button"
                  onClick={() => onOpenCrawl(activePaper.id)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                >
                  <GitBranch className="w-3.5 h-3.5" />
                  Crawl Refs
                </button>

                <button
                  type="button"
                  onClick={() => onViewInGraph(activePaper.id)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                >
                  <Network className="w-3.5 h-3.5" />
                  View in Graph
                </button>

                {activePaper.doi ? (
                  <button
                    type="button"
                    disabled={fetchingDoiId === activePaper.id}
                    onClick={() => onFetchFromDoi(activePaper)}
                    title="Load abstract, metadata, and references from DOI"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${fetchingDoiId === activePaper.id ? 'animate-spin' : ''}`} />
                    {fetchingDoiId === activePaper.id ? 'Loading DOI…' : 'Fetch DOI'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setAttachDoiError(null);
                      setAttachDoiDraft('');
                      setShowAttachDoi((v) => !v);
                    }}
                    title="Attach a DOI to this paper so you can fetch its metadata and references"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border border-blue-300 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-colors whitespace-nowrap"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    Attach DOI
                  </button>
                )}

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/pdf,.pdf"
                  onChange={handlePdfChange}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {activePaper.localPdfId ? 'Replace PDF' : 'Attach PDF'}
                </button>

                {(activePaper.localPdfId || activePaper.pdfUrl) && (
                  <>
                    <button
                      type="button"
                      onClick={() => onViewPdf(activePaper, 'pdf')}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      View PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => onDownloadPdf(activePaper)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition-colors whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download PDF
                    </button>
                  </>
                )}

                {(activePaper.localPdfId || activePaper.pdfUrl || Boolean(pdfTexts[activePaper.id])) && (
                  <button
                    type="button"
                    onClick={() => onViewPdf(activePaper, 'text')}
                    title="View extracted plain-text version of the PDF"
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    View Text
                  </button>
                )}
              </div>

              {showAttachDoi && !activePaper.doi && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const normalized = normalizeDoi(attachDoiDraft);
                    if (!normalized) {
                      setAttachDoiError('Enter a valid DOI (e.g. 10.1038/s41586-021-03819-2 or https://doi.org/...).');
                      return;
                    }
                    onUpdateMetadata(activePaper.id, { doi: normalized });
                    setShowAttachDoi(false);
                    setAttachDoiDraft('');
                    setAttachDoiError(null);
                  }}
                  className="mt-2 p-2.5 rounded-md border border-blue-200 dark:border-blue-900 bg-blue-50/50 dark:bg-blue-950/30 space-y-1.5"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      autoFocus
                      type="text"
                      value={attachDoiDraft}
                      onChange={(e) => {
                        setAttachDoiDraft(e.target.value);
                        if (attachDoiError) setAttachDoiError(null);
                      }}
                      placeholder="10.xxxx/... or https://doi.org/..."
                      aria-label="Attach DOI"
                      className="flex-1 min-w-[200px] px-2.5 py-1.5 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 outline-none focus:border-blue-500"
                    />
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-medium bg-blue-700 text-white hover:bg-blue-800 whitespace-nowrap"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Save DOI
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const normalized = normalizeDoi(attachDoiDraft);
                        if (!normalized) {
                          setAttachDoiError('Enter a valid DOI (e.g. 10.1038/s41586-021-03819-2).');
                          return;
                        }
                        const updatedPaper = { ...activePaper, doi: normalized };
                        onUpdateMetadata(activePaper.id, { doi: normalized });
                        setShowAttachDoi(false);
                        setAttachDoiDraft('');
                        setAttachDoiError(null);
                        void onFetchFromDoi(updatedPaper);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-xs font-medium border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 hover:bg-blue-50 dark:hover:bg-blue-950/60 whitespace-nowrap"
                    >
                      <RefreshCw className="w-3 h-3" />
                      Save & Fetch
                    </button>
                    <button
                      type="button"
                      aria-label="Cancel attach DOI"
                      onClick={() => {
                        setShowAttachDoi(false);
                        setAttachDoiError(null);
                      }}
                      className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {attachDoiError && (
                    <p className="text-[11px] text-rose-600 dark:text-rose-400">{attachDoiError}</p>
                  )}
                </form>
              )}

              {/* Deep links & Folder selector */}
              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 text-xs">
                <div className="flex items-center gap-2">
                  <FolderInput className="w-3.5 h-3.5 text-slate-400" />
                  <label htmlFor="reader-folder-select" className="text-slate-500 dark:text-slate-400">
                    Folder:
                  </label>
                  <select
                    id="reader-folder-select"
                    value={activePaper.folderId}
                    onChange={(e) => onMovePaper(activePaper.id, e.target.value)}
                    className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 outline-none text-xs"
                  >
                    {folders.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-4">
                  <a
                    href={buildGoogleScholarUrl(activePaper)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-slate-600 hover:text-blue-700 dark:text-slate-400 dark:hover:text-blue-400"
                  >
                    Google Scholar <ExternalLink className="w-3 h-3" />
                  </a>
                  <a
                    href={buildResearchGateUrl(activePaper)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-slate-600 hover:text-blue-700 dark:text-slate-400 dark:hover:text-blue-400"
                  >
                    ResearchGate <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>

              {activePaper.localPdfName && (
                <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 pt-1">
                  <FileText className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  Attached file: <span className="font-mono">{activePaper.localPdfName}</span>
                  {activePaper.localPdfSize
                    ? ` (${(activePaper.localPdfSize / 1024).toFixed(0)} KB)`
                    : ''}
                  {pdfTexts[activePaper.id] && (
                    <button
                      type="button"
                      onClick={() => onViewPdf(activePaper, 'text')}
                      className="ml-1 font-mono text-[10.5px] text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                    >
                      · view extracted text ({pdfTexts[activePaper.id].length.toLocaleString()} chars)
                    </button>
                  )}
                </p>
              )}

              {editingMetadata && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const parsedAuthors = metaDraft.authors
                      .split(/,|;|\band\b/i)
                      .map((n) => ({ name: n.trim() }))
                      .filter((a) => a.name);
                    onUpdateMetadata(activePaper.id, {
                      title: metaDraft.title.trim() || activePaper.title,
                      authors: parsedAuthors.length ? parsedAuthors : activePaper.authors,
                      year: parseInt(metaDraft.year, 10) || activePaper.year,
                      venue: metaDraft.venue.trim(),
                      volume: metaDraft.volume.trim() || undefined,
                      issue: metaDraft.issue.trim() || undefined,
                      pages: metaDraft.pages.trim() || undefined,
                      doi: normalizeDoi(metaDraft.doi) || undefined,
                      pdfUrl: metaDraft.pdfUrl.trim() || undefined,
                      abstract: metaDraft.abstract.trim(),
                      plainText: metaDraft.plainText,
                    });
                    setEditingMetadata(false);
                  }}
                  className="mt-4 p-4 rounded-md border border-blue-200 dark:border-blue-900 bg-white dark:bg-slate-900 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-blue-800 dark:text-blue-300">
                      Edit Paper Metadata
                    </h3>
                    <button
                      type="button"
                      onClick={() => setEditingMetadata(false)}
                      className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Title
                    </label>
                    <input
                      type="text"
                      required
                      value={metaDraft.title}
                      onChange={(e) => setMetaDraft({ ...metaDraft, title: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 outline-none focus:border-blue-500"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Authors (comma-separated)
                      </label>
                      <input
                        type="text"
                        value={metaDraft.authors}
                        onChange={(e) => setMetaDraft({ ...metaDraft, authors: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Year
                      </label>
                      <input
                        type="number"
                        value={metaDraft.year}
                        onChange={(e) => setMetaDraft({ ...metaDraft, year: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Journal / Venue
                      </label>
                      <input
                        type="text"
                        value={metaDraft.venue}
                        onChange={(e) => setMetaDraft({ ...metaDraft, venue: e.target.value })}
                        className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                        DOI / Link
                      </label>
                      <input
                        type="text"
                        value={metaDraft.doi}
                        onChange={(e) => setMetaDraft({ ...metaDraft, doi: e.target.value })}
                        placeholder="10.xxxx/..."
                        className="w-full px-2.5 py-1.5 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Volume
                      </label>
                      <input
                        type="text"
                        value={metaDraft.volume}
                        onChange={(e) => setMetaDraft({ ...metaDraft, volume: e.target.value })}
                        className="w-full px-2 py-1.5 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Issue
                      </label>
                      <input
                        type="text"
                        value={metaDraft.issue}
                        onChange={(e) => setMetaDraft({ ...metaDraft, issue: e.target.value })}
                        className="w-full px-2 py-1.5 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Pages
                      </label>
                      <input
                        type="text"
                        value={metaDraft.pages}
                        onChange={(e) => setMetaDraft({ ...metaDraft, pages: e.target.value })}
                        className="w-full px-2 py-1.5 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                        PDF URL
                      </label>
                      <input
                        type="url"
                        value={metaDraft.pdfUrl}
                        onChange={(e) => setMetaDraft({ ...metaDraft, pdfUrl: e.target.value })}
                        placeholder="https://..."
                        className="w-full px-2 py-1.5 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                      Abstract
                    </label>
                    <textarea
                      rows={4}
                      value={metaDraft.abstract}
                      onChange={(e) => setMetaDraft({ ...metaDraft, abstract: e.target.value })}
                      className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label
                        htmlFor="meta-plain-text"
                        className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                      >
                        Article Text (Plain Text / Searchable)
                      </label>
                      <span className="font-mono text-[10.5px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {metaDraft.plainText.length.toLocaleString()} chars
                      </span>
                    </div>
                    <textarea
                      id="meta-plain-text"
                      rows={8}
                      value={metaDraft.plainText}
                      onChange={(e) => setMetaDraft({ ...metaDraft, plainText: e.target.value })}
                      placeholder="Paste or edit the full article text in plain-text format. Saved locally for search, View Text, and AI summarization."
                      className="w-full px-2.5 py-2 text-xs font-scholar-serif leading-relaxed rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 outline-none focus:border-blue-500"
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingMetadata(false)}
                      className="px-3 py-1.5 rounded text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded text-xs font-medium bg-blue-700 text-white hover:bg-blue-800"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Save Metadata
                    </button>
                  </div>
                </form>
              )}
            </header>

            {summarizeError && (
              <div
                role="alert"
                className="flex items-start gap-2.5 p-3.5 rounded-md border border-rose-200 dark:border-rose-900 bg-rose-50/70 dark:bg-rose-950/30 text-xs text-rose-800 dark:text-rose-200"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{summarizeError}</span>
              </div>
            )}

            {/* Structured AI Summary Panel */}
            {activePaper.summary && (
              <section className="rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
                <div className="flex items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-800 pb-3">
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Structured Literature Brief
                  </h2>
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    {activePaper.summary.model} · {new Date(activePaper.summary.generatedAt).toLocaleDateString()}
                  </span>
                </div>

                <div>
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                    3-Sentence TL;DR
                  </h3>
                  <p className="font-scholar-serif text-[15px] leading-relaxed text-slate-900 dark:text-slate-100">
                    {activePaper.summary.tldr}
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-1">
                  <div>
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                      Research Problem / Hypothesis
                    </h3>
                    <p className="text-[13.5px] leading-relaxed text-slate-700 dark:text-slate-300">
                      {activePaper.summary.researchProblem}
                    </p>
                  </div>
                  <div>
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                      Methodology
                    </h3>
                    <p className="text-[13.5px] leading-relaxed text-slate-700 dark:text-slate-300">
                      {activePaper.summary.methodology}
                    </p>
                  </div>
                </div>

                <div>
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                    Key Findings
                  </h3>
                  <ul className="space-y-1.5 list-disc pl-5 text-[13.5px] leading-relaxed text-slate-700 dark:text-slate-300">
                    {activePaper.summary.keyFindings.map((finding, i) => (
                      <li key={i}>{finding}</li>
                    ))}
                  </ul>
                </div>

                <div>
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                    Limitations & Future Work
                  </h3>
                  <p className="text-[13.5px] leading-relaxed text-slate-700 dark:text-slate-300">
                    {activePaper.summary.limitationsAndFutureWork}
                  </p>
                </div>

              </section>
            )}

            {/* Abstract */}
            <section className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Abstract
                </h2>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={fetchingAbstractId === activePaper.id}
                    onClick={() => {
                      if (activePaper.doi) {
                        void onFetchAbstractFromDoi(activePaper);
                      } else {
                        setDoiInputDraft('');
                        setShowDoiPrompt((v) => !v);
                      }
                    }}
                    title={
                      activePaper.doi
                        ? `Fetch latest abstract from OpenAlex, Crossref, Europe PMC, or Semantic Scholar (${activePaper.doi})`
                        : 'Enter a DOI to load the abstract automatically'
                    }
                    className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11.5px] font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-blue-500 hover:text-blue-700 dark:hover:text-blue-400 disabled:opacity-50 transition-colors whitespace-nowrap"
                  >
                    <RefreshCw
                      className={`w-3 h-3 ${fetchingAbstractId === activePaper.id ? 'animate-spin' : ''}`}
                    />
                    {fetchingAbstractId === activePaper.id
                      ? 'Fetching…'
                      : activePaper.doi
                      ? 'Update from DOI'
                      : 'Fetch from DOI'}
                  </button>
                  {activePaper.doi && (
                    <button
                      type="button"
                      onClick={() => {
                        setDoiInputDraft(activePaper.doi || '');
                        setShowDoiPrompt((v) => !v);
                      }}
                      title="Change DOI source link for abstract lookup"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11.5px] font-medium text-slate-500 hover:text-slate-800 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-200 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                    >
                      Change DOI
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (editingAbstract) {
                        setEditingAbstract(false);
                      } else {
                        setAbstractDraft(activePaper.abstract || '');
                        setEditingAbstract(true);
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11.5px] font-medium text-slate-600 hover:text-blue-700 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-blue-400 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                  >
                    <Pencil className="w-3 h-3" />
                    {editingAbstract ? 'Cancel' : 'Edit'}
                  </button>
                </div>
              </div>

              {showDoiPrompt && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!doiInputDraft.trim()) return;
                    const ok = await onFetchAbstractFromDoi(activePaper, doiInputDraft.trim());
                    if (ok) {
                      setShowDoiPrompt(false);
                      setDoiInputDraft('');
                    }
                  }}
                  className="flex items-center gap-2 p-2.5 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/70"
                >
                  <input
                    type="text"
                    value={doiInputDraft}
                    onChange={(e) => setDoiInputDraft(e.target.value)}
                    placeholder="Paste DOI or https://doi.org/... link"
                    aria-label="DOI for abstract lookup"
                    className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 outline-none focus:border-blue-500"
                  />
                  <button
                    type="submit"
                    disabled={!doiInputDraft.trim() || fetchingAbstractId === activePaper.id}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded text-xs font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
                  >
                    {fetchingAbstractId === activePaper.id ? (
                      <RefreshCw className="w-3 h-3 animate-spin" />
                    ) : (
                      <Check className="w-3 h-3" />
                    )}
                    Load Abstract
                  </button>
                  <button
                    type="button"
                    aria-label="Close DOI input"
                    onClick={() => setShowDoiPrompt(false)}
                    className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </form>
              )}

              {editingAbstract ? (
                <div className="space-y-2">
                  <textarea
                    rows={6}
                    value={abstractDraft}
                    onChange={(e) => setAbstractDraft(e.target.value)}
                    aria-label="Edit paper abstract"
                    placeholder="Paste or edit the paper abstract…"
                    className="w-full p-3.5 rounded-md border border-blue-400 dark:border-blue-600 bg-white dark:bg-slate-900 font-scholar-serif text-[14.5px] leading-relaxed text-slate-800 dark:text-slate-100 outline-none focus:ring-1 focus:ring-blue-500"
                  />
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingAbstract(false)}
                      className="px-3 py-1.5 rounded text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onUpdateAbstract(activePaper.id, abstractDraft.trim());
                        setEditingAbstract(false);
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded text-xs font-medium bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
                    >
                      <Check className="w-3 h-3" />
                      Save Abstract
                    </button>
                  </div>
                </div>
              ) : (
                <p className="font-scholar-serif text-[15.5px] leading-[1.7] text-slate-800 dark:text-slate-200">
                  {activePaper.abstract}
                </p>
              )}
            </section>

            {/* Quick APA 7th Citation */}
            <section className="space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Formatted Reference (APA 7th)
              </h2>
              <p className="font-scholar-serif text-[14px] leading-relaxed text-slate-700 dark:text-slate-300 p-4 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                {formatCitation(activePaper, 'apa7')}
              </p>
            </section>

            {/* Custom Tags */}
            <section className="space-y-2.5">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                <Tag className="w-3.5 h-3.5" />
                Custom Tags
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                {activePaper.tags.map((tag) => (
                  <span
                    key={tag}
                    className="inline-flex items-center gap-1 text-xs text-slate-700 dark:text-slate-300 bg-slate-200/70 dark:bg-slate-800 px-2 py-0.5 rounded"
                  >
                    {tag}
                    <button
                      type="button"
                      onClick={() => handleRemoveTag(tag)}
                      aria-label={`Remove tag ${tag}`}
                      className="text-slate-500 hover:text-rose-600"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
                <form onSubmit={handleAddTag} className="inline-flex items-center gap-1">
                  <input
                    type="text"
                    value={newTag}
                    onChange={(e) => setNewTag(e.target.value)}
                    placeholder="Add tag…"
                    aria-label="Add custom tag"
                    className="w-28 px-2 py-0.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 outline-none focus:border-blue-500"
                  />
                  <button
                    type="submit"
                    className="px-2 py-0.5 text-xs rounded border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800"
                  >
                    Add
                  </button>
                </form>
              </div>
            </section>

            {/* References — Clickable & Draggable */}
            <section className="space-y-3" data-testid="reader-references-section">
              <input
                ref={refPdfInputRef}
                type="file"
                accept="application/pdf,.pdf"
                className="hidden"
                aria-label="Upload PDF to extract references"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file && activePaper) {
                    void onExtractRefsFromPdf(activePaper, file);
                  }
                  e.target.value = '';
                }}
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                  <GitBranch className="w-3.5 h-3.5" />
                  References
                  <span className="font-mono font-normal tabular-nums text-slate-400 dark:text-slate-500">
                    ({totalCitesCount + totalCitedByCount})
                  </span>
                </h2>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(activePaper.doi || activePaper.openAlexId) && (
                    <button
                      type="button"
                      disabled={fetchingDoiId === activePaper.id}
                      onClick={() => void onFetchFromDoi(activePaper)}
                      title="Read Cites and Cited by works from OpenAlex / Crossref without auto-importing"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11.5px] font-medium border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50 disabled:opacity-50 transition-colors whitespace-nowrap"
                    >
                      <RefreshCw className={`w-3 h-3 ${fetchingDoiId === activePaper.id ? 'animate-spin' : ''}`} />
                      {fetchingDoiId === activePaper.id ? 'Reading…' : 'Read Cites & Cited by'}
                    </button>
                  )}
                  {(activePaper.localPdfId || activePaper.pdfUrl) && (
                    <button
                      type="button"
                      disabled={extractingRefsId === activePaper.id}
                      onClick={() => void onExtractRefsFromPdf(activePaper)}
                      title="Extract references from the attached or open-access PDF into Cites"
                      className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11.5px] font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-blue-500 hover:text-blue-700 dark:hover:text-blue-400 disabled:opacity-50 transition-colors whitespace-nowrap"
                    >
                      {extractingRefsId === activePaper.id ? (
                        <RefreshCw className="w-3 h-3 animate-spin" />
                      ) : (
                        <FileText className="w-3 h-3" />
                      )}
                      {extractingRefsId === activePaper.id ? 'Extracting…' : 'Load from PDF'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={extractingRefsId === activePaper.id}
                    onClick={() => refPdfInputRef.current?.click()}
                    title="Upload a PDF file to extract its References / Bibliography into Cites"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11.5px] font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-blue-500 hover:text-blue-700 dark:hover:text-blue-400 disabled:opacity-50 transition-colors whitespace-nowrap"
                  >
                    <Upload className="w-3 h-3" />
                    {activePaper.localPdfId || activePaper.pdfUrl ? 'Upload PDF' : 'Load from PDF'}
                  </button>
                </div>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                References are read without auto-importing new papers · Click <strong>Add</strong> only for works you want in your library
              </p>

              {totalCitesCount === 0 && totalCitedByCount === 0 ? (
                <div className="p-4 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    No Cites or Cited by entries loaded yet for this paper.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    {(activePaper.doi || activePaper.openAlexId) && (
                      <button
                        type="button"
                        disabled={fetchingDoiId === activePaper.id}
                        onClick={() => void onFetchFromDoi(activePaper)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
                      >
                        <RefreshCw className={`w-3 h-3 ${fetchingDoiId === activePaper.id ? 'animate-spin' : ''}`} />
                        Read Cites &amp; Cited by
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={extractingRefsId === activePaper.id}
                      onClick={() => refPdfInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
                    >
                      <Upload className="w-3 h-3" />
                      Upload PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenCrawl(activePaper.id)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      <GitBranch className="w-3 h-3" />
                      Crawl References
                    </button>
                  </div>
                </div>
              ) : (
                <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
                  {/* Cites Section */}
                  <div className="p-4 space-y-2">
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Cites ({totalCitesCount})
                    </h3>
                    {totalCitesCount === 0 ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        No outgoing references linked yet.
                      </p>
                    ) : (
                      <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {connectedRefs.cites.map((refPaper) => {
                          const refFolder = folderMap.get(refPaper.folderId);
                          return (
                            <li
                              key={refPaper.id}
                              draggable
                              onDragStart={(e) => {
                                e.dataTransfer.setData('text/scholargraph-paper', refPaper.id);
                                e.dataTransfer.effectAllowed = 'move';
                              }}
                              className="group py-2 flex items-start justify-between gap-2 rounded px-1 -mx-1 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                            >
                              <div className="flex items-start gap-2 min-w-0 flex-1">
                                <GripVertical
                                  aria-hidden="true"
                                  className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 mt-1 shrink-0 cursor-grab group-hover:text-slate-500"
                                />
                                <button
                                  type="button"
                                  onClick={() => onSelectPaper(refPaper.id)}
                                  className="flex-1 min-w-0 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-500 rounded"
                                >
                                  <p className="font-scholar-serif text-[13.5px] font-medium text-slate-900 dark:text-slate-100 group-hover:text-blue-700 dark:group-hover:text-blue-400 transition-colors">
                                    {refPaper.title}
                                  </p>
                                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                                    {formatAuthorsShort(refPaper.authors)} ·{' '}
                                    <span className="font-mono tabular-nums">{refPaper.year}</span>
                                    {refFolder && (
                                      <>
                                        {' · '}
                                        <span style={{ color: refFolder.color }}>{refFolder.name}</span>
                                      </>
                                    )}
                                  </p>
                                </button>
                              </div>
                              <button
                                type="button"
                                onClick={() => onSelectPaper(refPaper.id)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11.5px] font-medium border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-blue-500 hover:text-blue-700 dark:hover:text-blue-400 whitespace-nowrap shrink-0"
                              >
                                Open
                              </button>
                            </li>
                          );
                        })}

                        {unlinkedCites.map((ref, idx) => {
                          const existing = findExistingRefPaper(ref.title, ref.doi, ref.openAlexId);
                          const extUrl = ref.doi
                            ? `https://doi.org/${normalizeDoi(ref.doi) || ref.doi}`
                            : buildGoogleScholarUrl({
                                title: ref.title,
                                authors: ref.authors.map((name) => ({ name })),
                                year: ref.year || 0,
                              } as Paper);
                          const dragPayload = JSON.stringify({
                            title: ref.title,
                            authors: ref.authors,
                            year: ref.year,
                            doi: ref.doi,
                            parentPaperId: activePaper.id,
                          });
                          return (
                            <li
                              key={`${activePaper.id}-ext-${idx}-${ref.openAlexId || ref.doi || ref.title.slice(0, 16)}`}
                              draggable
                              onDragStart={(e) => {
                                if (existing) {
                                  e.dataTransfer.setData('text/scholargraph-paper', existing.id);
                                }
                                e.dataTransfer.setData('text/scholargraph-extracted-ref', dragPayload);
                                e.dataTransfer.effectAllowed = 'copyMove';
                              }}
                              className="group py-2 flex items-start justify-between gap-2 rounded px-1 -mx-1 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                            >
                              <div className="flex items-start gap-2 min-w-0 flex-1">
                                <GripVertical
                                  aria-hidden="true"
                                  className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 mt-1 shrink-0 cursor-grab group-hover:text-slate-500"
                                />
                                {existing ? (
                                  <button
                                    type="button"
                                    onClick={() => onSelectPaper(existing.id)}
                                    className="flex-1 min-w-0 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-500 rounded"
                                  >
                                    <p className="font-scholar-serif text-[13.5px] font-medium text-slate-900 dark:text-slate-100 group-hover:text-blue-700 dark:group-hover:text-blue-400 transition-colors">
                                      {ref.title}
                                    </p>
                                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                                      {ref.authors.join(', ')}
                                      {ref.year ? ` · ${ref.year}` : ''}
                                      {ref.venue ? ` · ${ref.venue}` : ''}
                                      {ref.doi ? <span className="font-mono ml-1.5">DOI: {ref.doi}</span> : ''}
                                    </p>
                                  </button>
                                ) : (
                                  <a
                                    href={extUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="flex-1 min-w-0 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-500 rounded"
                                  >
                                    <p className="font-scholar-serif text-[13.5px] font-medium text-slate-900 dark:text-slate-100 group-hover:text-blue-700 dark:group-hover:text-blue-400 transition-colors">
                                      {ref.title}
                                    </p>
                                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                                      {ref.authors.join(', ')}
                                      {ref.year ? ` · ${ref.year}` : ''}
                                      {ref.venue ? ` · ${ref.venue}` : ''}
                                      {ref.doi ? <span className="font-mono ml-1.5">DOI: {ref.doi}</span> : ''}
                                    </p>
                                  </a>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  if (existing) {
                                    onSelectPaper(existing.id);
                                  } else {
                                    onAddExtractedRef(
                                      ref.title,
                                      ref.authors,
                                      ref.year,
                                      ref.doi,
                                      activePaper.id,
                                      undefined,
                                      false,
                                      'cites',
                                      ref.venue,
                                      ref.openAlexId
                                    );
                                  }
                                }}
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11.5px] font-medium border whitespace-nowrap shrink-0 transition-colors ${
                                  existing
                                    ? 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-blue-500 hover:text-blue-700 dark:hover:text-blue-400'
                                    : 'border-blue-300 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50'
                                }`}
                              >
                                {existing ? (
                                  'Open'
                                ) : (
                                  <>
                                    <Plus className="w-3 h-3" />
                                    Add
                                  </>
                                )}
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>

                  {/* Cited By Section */}
                  <div className="p-4 space-y-2">
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Cited by ({totalCitedByCount})
                    </h3>
                    {totalCitedByCount === 0 ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        No citing papers read yet. Click <strong>Read Cites &amp; Cited by</strong> to fetch from OpenAlex.
                      </p>
                    ) : (
                      <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {connectedRefs.citedBy.map((refPaper) => {
                          const refFolder = folderMap.get(refPaper.folderId);
                          return (
                            <li
                              key={refPaper.id}
                              draggable
                              onDragStart={(e) => {
                                e.dataTransfer.setData('text/scholargraph-paper', refPaper.id);
                                e.dataTransfer.effectAllowed = 'move';
                              }}
                              className="group py-2 flex items-start justify-between gap-2 rounded px-1 -mx-1 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                            >
                              <div className="flex items-start gap-2 min-w-0 flex-1">
                                <GripVertical
                                  aria-hidden="true"
                                  className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 mt-1 shrink-0 cursor-grab group-hover:text-slate-500"
                                />
                                <button
                                  type="button"
                                  onClick={() => onSelectPaper(refPaper.id)}
                                  className="flex-1 min-w-0 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-500 rounded"
                                >
                                  <p className="font-scholar-serif text-[13.5px] font-medium text-slate-900 dark:text-slate-100 group-hover:text-blue-700 dark:group-hover:text-blue-400 transition-colors">
                                    {refPaper.title}
                                  </p>
                                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                                    {formatAuthorsShort(refPaper.authors)} ·{' '}
                                    <span className="font-mono tabular-nums">{refPaper.year}</span>
                                    {refFolder && (
                                      <>
                                        {' · '}
                                        <span style={{ color: refFolder.color }}>{refFolder.name}</span>
                                      </>
                                    )}
                                  </p>
                                </button>
                              </div>
                              <button
                                type="button"
                                onClick={() => onSelectPaper(refPaper.id)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11.5px] font-medium border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-blue-500 hover:text-blue-700 dark:hover:text-blue-400 whitespace-nowrap shrink-0"
                              >
                                Open
                              </button>
                            </li>
                          );
                        })}

                        {unlinkedCitedBy.map((ref, idx) => {
                          const existing = findExistingRefPaper(ref.title, ref.doi, ref.openAlexId);
                          const extUrl = ref.doi
                            ? `https://doi.org/${normalizeDoi(ref.doi) || ref.doi}`
                            : buildGoogleScholarUrl({
                                title: ref.title,
                                authors: ref.authors.map((name) => ({ name })),
                                year: ref.year || 0,
                              } as Paper);
                          return (
                            <li
                              key={`${activePaper.id}-cby-${idx}-${ref.openAlexId || ref.doi || ref.title.slice(0, 16)}`}
                              className="group py-2 flex items-start justify-between gap-2 rounded px-1 -mx-1 hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                            >
                              <div className="flex items-start gap-2 min-w-0 flex-1">
                                <ExternalLink
                                  aria-hidden="true"
                                  className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 mt-1 shrink-0"
                                />
                                {existing ? (
                                  <button
                                    type="button"
                                    onClick={() => onSelectPaper(existing.id)}
                                    className="flex-1 min-w-0 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-500 rounded"
                                  >
                                    <p className="font-scholar-serif text-[13.5px] font-medium text-slate-900 dark:text-slate-100 group-hover:text-blue-700 dark:group-hover:text-blue-400 transition-colors">
                                      {ref.title}
                                    </p>
                                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                                      {ref.authors.join(', ')}
                                      {ref.year ? ` · ${ref.year}` : ''}
                                      {ref.venue ? ` · ${ref.venue}` : ''}
                                      {ref.doi ? <span className="font-mono ml-1.5">DOI: {ref.doi}</span> : ''}
                                    </p>
                                  </button>
                                ) : (
                                  <a
                                    href={extUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="flex-1 min-w-0 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-500 rounded"
                                  >
                                    <p className="font-scholar-serif text-[13.5px] font-medium text-slate-900 dark:text-slate-100 group-hover:text-blue-700 dark:group-hover:text-blue-400 transition-colors">
                                      {ref.title}
                                    </p>
                                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                                      {ref.authors.join(', ')}
                                      {ref.year ? ` · ${ref.year}` : ''}
                                      {ref.venue ? ` · ${ref.venue}` : ''}
                                      {ref.doi ? <span className="font-mono ml-1.5">DOI: {ref.doi}</span> : ''}
                                    </p>
                                  </a>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  if (existing) {
                                    onSelectPaper(existing.id);
                                  } else {
                                    onAddExtractedRef(
                                      ref.title,
                                      ref.authors,
                                      ref.year,
                                      ref.doi,
                                      activePaper.id,
                                      undefined,
                                      false,
                                      'citedBy',
                                      ref.venue,
                                      ref.openAlexId
                                    );
                                  }
                                }}
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11.5px] font-medium border whitespace-nowrap shrink-0 transition-colors ${
                                  existing
                                    ? 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-blue-500 hover:text-blue-700 dark:hover:text-blue-400'
                                    : 'border-blue-300 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50'
                                }`}
                              >
                                {existing ? (
                                  'Open'
                                ) : (
                                  <>
                                    <Plus className="w-3 h-3" />
                                    Add
                                  </>
                                )}
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </section>

            {/* Research Notes */}
            <section className="space-y-2 pb-6">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="paper-research-notes"
                  className="block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400"
                >
                  Personal Reading Notes
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!activePaper.abstract || !activePaper.abstract.trim()}
                    onClick={() => {
                      const snippet = `Abstract:\n${activePaper.abstract.trim()}`;
                      const current = (activePaper.notes || '').trim();
                      onUpdateNotes(activePaper.id, current ? `${current}\n\n${snippet}` : snippet);
                      setNotesCopyFeedback('abstract');
                      setTimeout(() => setNotesCopyFeedback(null), 1600);
                    }}
                    title="Copy abstract into Personal Reading Notes"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11.5px] font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-blue-500 hover:text-blue-700 dark:hover:text-blue-400 disabled:opacity-40 transition-colors whitespace-nowrap"
                  >
                    {notesCopyFeedback === 'abstract' ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-600" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        From Abstract
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={!activePaper.summary}
                    onClick={() => {
                      if (!activePaper.summary) return;
                      const s = activePaper.summary;
                      const formatted = [
                        'AI Summary:',
                        `TL;DR: ${s.tldr}`,
                        s.researchProblem ? `Research Problem: ${s.researchProblem}` : '',
                        s.methodology ? `Methodology: ${s.methodology}` : '',
                        s.keyFindings?.length
                          ? `Key Findings:\n${s.keyFindings.map((f) => `- ${f}`).join('\n')}`
                          : '',
                        s.limitationsAndFutureWork
                          ? `Limitations & Future Work: ${s.limitationsAndFutureWork}`
                          : '',
                      ]
                        .filter(Boolean)
                        .join('\n\n');
                      const current = (activePaper.notes || '').trim();
                      onUpdateNotes(activePaper.id, current ? `${current}\n\n${formatted}` : formatted);
                      setNotesCopyFeedback('summary');
                      setTimeout(() => setNotesCopyFeedback(null), 1600);
                    }}
                    title="Copy AI Summary into Personal Reading Notes"
                    className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11.5px] font-medium border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-blue-500 hover:text-blue-700 dark:hover:text-blue-400 disabled:opacity-40 transition-colors whitespace-nowrap"
                  >
                    {notesCopyFeedback === 'summary' ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-600" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                        From AI Summary
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={onOpenNotesReport}
                    className="inline-flex items-center gap-1.5 px-2 py-1 rounded text-[11.5px] font-medium text-slate-600 hover:text-blue-700 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-blue-400 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                  >
                    <NotebookPen className="w-3 h-3" />
                    Notes Report
                  </button>
                </div>
              </div>
              <textarea
                id="paper-research-notes"
                rows={5}
                value={activePaper.notes || ''}
                onChange={(e) => onUpdateNotes(activePaper.id, e.target.value)}
                placeholder="Capture observations, critiques, or connections to your manuscript…"
                className="w-full p-3.5 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-sm text-slate-800 dark:text-slate-200 outline-none focus:border-blue-500 leading-relaxed"
              />
            </section>
          </div>
        )}
      </div>
    </div>
  );
};
