import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Loader2,
  NotebookPen,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type {
  NotesReportEntry,
  NotesReportSummary,
  Paper,
  TopicFolder,
} from '../types/scholar';
import {
  buildNotesReportCsv,
  buildNotesReportHtml,
  buildNotesReportMarkdown,
  buildNotesReportText,
  formatCitation,
  getPapersWithNotes,
  normalizeDoi,
} from '../utils/academicUtils';
import { requestGeminiNotesReport, triggerFileDownload } from '../services/apiClient';

interface NotesReportModalProps {
  open: boolean;
  papers: Paper[];
  folders: TopicFolder[];
  selectedFolderId: string | 'all';
  onClose: () => void;
  onOpenPaperInReader: (paperId: string) => void;
  onNotify: (message: string, kind?: 'info' | 'error') => void;
}

const LAST_REPORT_STORAGE_KEY = 'scholargraph_last_notes_report_v1';

interface CachedNotesReport {
  scopeKey: string;
  summary: NotesReportSummary;
}

function loadCachedReport(): CachedNotesReport | null {
  try {
    const raw = localStorage.getItem(LAST_REPORT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedNotesReport;
    return parsed?.summary && typeof parsed.scopeKey === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

export const NotesReportModal: React.FC<NotesReportModalProps> = ({
  open,
  papers,
  folders,
  selectedFolderId,
  onClose,
  onOpenPaperInReader,
  onNotify,
}) => {
  const [scope, setScope] = useState<'all' | 'folder'>('all');
  const [filterText, setFilterText] = useState('');
  const [topic, setTopic] = useState(() => loadCachedReport()?.summary.topic || '');
  const [mode, setMode] = useState<'state_of_art' | 'summary'>(
    () => loadCachedReport()?.summary.mode || 'state_of_art'
  );
  const [language, setLanguage] = useState<'auto' | 'hr' | 'en'>('auto');
  const [includeAbstracts, setIncludeAbstracts] = useState(
    () => Boolean(loadCachedReport()?.summary.usedAbstracts)
  );

  const [aiSummary, setAiSummary] = useState<NotesReportSummary | null>(
    () => loadCachedReport()?.summary || null
  );
  const [summaryScopeKey, setSummaryScopeKey] = useState<string>(
    () => loadCachedReport()?.scopeKey || ''
  );
  const [summarizing, setSummarizing] = useState(false);
  const [summarizeError, setSummarizeError] = useState<string | null>(null);
  const [isRateLimited, setIsRateLimited] = useState(false);
  const [copied, setCopied] = useState(false);

  const folderMap = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);

  const effectiveScope: 'all' | 'folder' =
    selectedFolderId !== 'all' && scope === 'folder' ? 'folder' : 'all';

  const activeFolderName =
    selectedFolderId !== 'all'
      ? folderMap.get(selectedFolderId)?.name || 'Selected Folder'
      : 'All Publications';

  const scopeLabel =
    effectiveScope === 'folder' ? activeFolderName : 'All Publications';

  const scopedPapers = useMemo(
    () =>
      getPapersWithNotes(
        papers,
        folders,
        effectiveScope === 'folder' ? selectedFolderId : 'all'
      ),
    [papers, folders, effectiveScope, selectedFolderId]
  );

  // When "Include abstracts" is on, AI can also draw context from papers in the scope that lack notes
  const aiSourcePapers = useMemo(() => {
    if (!includeAbstracts) return scopedPapers;
    const notedIds = new Set(scopedPapers.map((p) => p.id));
    const extras = papers.filter((p) => {
      if (notedIds.has(p.id)) return false;
      if (effectiveScope === 'folder') {
        const descendants = new Set<string>([selectedFolderId]);
        let changed = true;
        while (changed) {
          changed = false;
          for (const f of folders) {
            if (f.parentId && descendants.has(f.parentId) && !descendants.has(f.id)) {
              descendants.add(f.id);
              changed = true;
            }
          }
        }
        if (!descendants.has(p.folderId)) return false;
      }
      return Boolean(p.abstract && p.abstract.trim().length > 20);
    });
    return [...scopedPapers, ...extras];
  }, [includeAbstracts, scopedPapers, papers, effectiveScope, selectedFolderId, folders]);

  const filteredPapers = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return scopedPapers;
    return scopedPapers.filter((p) => {
      const folderName = folderMap.get(p.folderId)?.name || '';
      const hay = `${p.title} ${p.authors.map((a) => a.name).join(' ')} ${folderName} ${p.doi || ''} ${p.notes || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [scopedPapers, filterText, folderMap]);

  const currentScopeKey = `${effectiveScope}:${selectedFolderId}:${includeAbstracts}:${filteredPapers
    .map((p) => `${p.id}:${(p.notes || '').length}`)
    .join('|')}`;

  const activeAiSummary =
    aiSummary && summaryScopeKey === currentScopeKey ? aiSummary : null;

  if (!open) return null;

  const dateStamp = new Date().toISOString().slice(0, 10);
  const topicSlug = topic
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  const fileBase = topicSlug
    ? `ScholarGraph_Report_${topicSlug}_${dateStamp}`
    : `ScholarGraph_StateOfArt_Notes_${dateStamp}`;

  const handleSummarize = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const candidates = filterText.trim() ? filteredPapers : aiSourcePapers;
    if (candidates.length === 0) return;
    setSummarizing(true);
    setSummarizeError(null);
    setIsRateLimited(false);
    try {
      const entries: NotesReportEntry[] = candidates.map((p) => ({
        paperId: p.id,
        title: p.title,
        authors: p.authors.map((a) => a.name).join(', '),
        year: p.year,
        venue: p.venue,
        doi: normalizeDoi(p.doi) || p.doi,
        folderName: folderMap.get(p.folderId)?.name || 'Unfiled',
        notes: (p.notes || '').trim(),
        abstract: includeAbstracts ? p.abstract : undefined,
      }));
      const result = await requestGeminiNotesReport(entries, {
        topic: topic.trim(),
        mode,
        language,
        includeAbstracts,
      });
      setAiSummary(result);
      setSummaryScopeKey(currentScopeKey);
      try {
        localStorage.setItem(
          LAST_REPORT_STORAGE_KEY,
          JSON.stringify({ scopeKey: currentScopeKey, summary: result })
        );
      } catch {
        // ignore storage quota errors
      }
      onNotify(
        topic.trim()
          ? `Generated report for "${topic.trim()}" (${result.paperCount} sources).`
          : `State-of-the-Art report generated (${result.paperCount} sources).`
      );
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Failed to generate AI report.';
      const rateHit = /quota|rate limit|429/i.test(message);
      setIsRateLimited(rateHit);
      setSummarizeError(message);
    } finally {
      setSummarizing(false);
    }
  };

  const handleCopyMarkdown = async () => {
    const md = buildNotesReportMarkdown(filteredPapers, folders, activeAiSummary, scopeLabel);
    try {
      await navigator.clipboard.writeText(md);
      setCopied(true);
      onNotify('Final report copied to clipboard (Markdown).');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify('Could not copy report to clipboard.', 'error');
    }
  };

  const handleDownloadHtml = () => {
    const html = buildNotesReportHtml(filteredPapers, folders, activeAiSummary, scopeLabel);
    triggerFileDownload(html, `${fileBase}.html`, 'text/html;charset=utf-8');
    onNotify('Downloaded printable final report (.html).');
  };

  const handleDownloadMarkdown = () => {
    const md = buildNotesReportMarkdown(filteredPapers, folders, activeAiSummary, scopeLabel);
    triggerFileDownload(md, `${fileBase}.md`, 'text/markdown;charset=utf-8');
    onNotify('Downloaded final report (.md).');
  };

  const handleDownloadText = () => {
    const txt = buildNotesReportText(filteredPapers, folders, activeAiSummary, scopeLabel);
    triggerFileDownload(txt, `${fileBase}.txt`, 'text/plain;charset=utf-8');
    onNotify('Downloaded final report (.txt).');
  };

  const handleDownloadCsv = () => {
    const csv = buildNotesReportCsv(filteredPapers, folders, activeAiSummary);
    triggerFileDownload(csv, `${fileBase}.csv`, 'text/csv;charset=utf-8');
    onNotify('Downloaded reading notes table (.csv).');
  };

  const canGenerate = (filterText.trim() ? filteredPapers : aiSourcePapers).length > 0;
  const canExport = filteredPapers.length > 0 || Boolean(activeAiSummary);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 backdrop-blur-[2px] p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="notes-report-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131822] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <header className="shrink-0 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <NotebookPen className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <h2
                id="notes-report-modal-title"
                className="font-scholar-serif text-xl font-semibold text-slate-950 dark:text-slate-50 truncate"
              >
                Final Report — State of the Art &amp; Reading Notes
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              {filteredPapers.length} {filteredPapers.length === 1 ? 'paper' : 'papers'} with notes in{' '}
              <span className="font-medium text-slate-700 dark:text-slate-200">{scopeLabel}</span>
              {includeAbstracts && aiSourcePapers.length > scopedPapers.length
                ? ` (+${aiSourcePapers.length - scopedPapers.length} abstracts for AI context)`
                : ''}
              {' · '}Synthesize on any topic, review, or download as HTML, MD, TXT, or CSV.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close notes report"
            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </header>

        {/* AI Topic Synthesis Form */}
        <form
          onSubmit={handleSummarize}
          className="shrink-0 px-5 py-3 border-b border-slate-200/90 dark:border-slate-800/90 bg-slate-50/90 dark:bg-[#0f141c] space-y-2.5"
        >
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <div className="relative flex-1 min-w-0">
              <Sparkles className="w-3.5 h-3.5 text-blue-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="Focus topic for AI summary (optional — e.g. Efficiency of attention mechanisms)…"
                aria-label="Topic for AI summary"
                className="w-full pl-9 pr-3 py-2 text-xs rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 outline-none focus:border-blue-500"
              />
            </div>
            <button
              type="submit"
              disabled={summarizing || !canGenerate}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-medium bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              {summarizing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              {summarizing
                ? 'Generating Report…'
                : topic.trim()
                ? 'Summarize Topic with AI'
                : activeAiSummary
                ? 'Regenerate AI Report'
                : 'Generate State-of-the-Art'}
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Report format"
                value={mode}
                onChange={(e) => setMode(e.target.value as 'state_of_art' | 'summary')}
                className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 outline-none focus:border-blue-500 text-xs"
              >
                <option value="state_of_art">State of the Art Report</option>
                <option value="summary">Concise Topic Summary</option>
              </select>

              <select
                aria-label="Report language"
                value={language}
                onChange={(e) => setLanguage(e.target.value as 'auto' | 'hr' | 'en')}
                className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 outline-none focus:border-blue-500 text-xs"
              >
                <option value="auto">Language: Auto</option>
                <option value="hr">Hrvatski</option>
                <option value="en">English</option>
              </select>

              <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 cursor-pointer select-none px-1">
                <input
                  type="checkbox"
                  checked={includeAbstracts}
                  onChange={(e) => setIncludeAbstracts(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-600 accent-blue-600"
                />
                <span>Include abstracts as context</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={handleCopyMarkdown}
                disabled={!canExport}
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                {copied ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
              <button
                type="button"
                onClick={handleDownloadHtml}
                disabled={!canExport}
                title="Download standalone printable HTML report"
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                <FileCode2 className="w-3 h-3" />
                .html
              </button>
              <button
                type="button"
                onClick={handleDownloadMarkdown}
                disabled={!canExport}
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                <Download className="w-3 h-3" />
                .md
              </button>
              <button
                type="button"
                onClick={handleDownloadText}
                disabled={!canExport}
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                <FileText className="w-3 h-3" />
                .txt
              </button>
              <button
                type="button"
                onClick={handleDownloadCsv}
                disabled={filteredPapers.length === 0}
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3 h-3" />
                .csv
              </button>
            </div>
          </div>
        </form>

        {/* Secondary Scope & Filter Strip */}
        <div className="shrink-0 px-5 py-2 border-b border-slate-200/70 dark:border-slate-800/70 bg-white dark:bg-[#131822] flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[200px]">
            {selectedFolderId !== 'all' && (
              <div className="inline-flex rounded border border-slate-200 dark:border-slate-700 overflow-hidden bg-white dark:bg-slate-900 text-[11.5px]">
                <button
                  type="button"
                  onClick={() => setScope('all')}
                  className={`px-2 py-1 font-medium transition-colors whitespace-nowrap ${
                    effectiveScope === 'all'
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  All Notes
                </button>
                <button
                  type="button"
                  onClick={() => setScope('folder')}
                  className={`px-2 py-1 font-medium transition-colors whitespace-nowrap ${
                    effectiveScope === 'folder'
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  Folder Only
                </button>
              </div>
            )}
            <div className="relative flex-1 min-w-[180px] max-w-xs">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="Filter displayed notes…"
                aria-label="Filter reading notes"
                className="w-full pl-8 pr-3 py-1 text-xs rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 outline-none focus:border-blue-500"
              />
            </div>
          </div>
          {activeAiSummary && (
            <div className="flex items-center gap-3 text-[11px] font-medium text-slate-500 dark:text-slate-400">
              <a href="#report-synthesis" className="hover:text-blue-600 dark:hover:text-blue-400">
                Synthesis
              </a>
              <a href="#report-notes" className="hover:text-blue-600 dark:hover:text-blue-400">
                Notes ({filteredPapers.length})
              </a>
              {filteredPapers.length > 0 && (
                <a href="#report-references" className="hover:text-blue-600 dark:hover:text-blue-400">
                  References
                </a>
              )}
            </div>
          )}
        </div>

        {/* Report Body */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
          {summarizeError && (
            <div
              role="alert"
              className={`flex items-start gap-2.5 rounded-md border px-3.5 py-3 text-xs ${
                isRateLimited
                  ? 'border-amber-200 dark:border-amber-900/70 bg-amber-50 dark:bg-amber-950/35 text-amber-900 dark:text-amber-200'
                  : 'border-rose-200 dark:border-rose-900/70 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200'
              }`}
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p>{summarizeError}</p>
                {isRateLimited && (
                  <p className="opacity-85">
                    You can still review, copy, and download all Personal Reading Notes as .html, .md, .txt, or .csv right now.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* AI Final Report Preview */}
          {activeAiSummary && (
            <section
              id="report-synthesis"
              aria-label="AI State of the Art Report"
              className="rounded-md border border-blue-200/85 dark:border-blue-900/70 bg-blue-50/40 dark:bg-blue-950/20 p-5 space-y-5"
            >
              <div className="border-b border-blue-200/60 dark:border-blue-900/60 pb-3 flex items-start justify-between gap-3">
                <div>
                  <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-blue-700 dark:text-blue-300">
                    <Sparkles className="w-3.5 h-3.5" />
                    {activeAiSummary.mode === 'summary'
                      ? 'Topic Summary'
                      : 'State-of-the-Art Review (Pregled stanja područja)'}
                  </p>
                  <h3 className="mt-1 font-scholar-serif text-xl font-semibold text-slate-950 dark:text-slate-50 leading-snug">
                    {activeAiSummary.reportTitle || 'Final Literature Report'}
                  </h3>
                  {activeAiSummary.topic && (
                    <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">
                      Focus topic: <span className="font-medium">{activeAiSummary.topic}</span>
                    </p>
                  )}
                </div>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 shrink-0 text-right">
                  {activeAiSummary.generatedAt.slice(0, 10)}
                  <br />
                  {activeAiSummary.paperCount} {activeAiSummary.paperCount === 1 ? 'source' : 'sources'}
                </span>
              </div>

              {/* 1. Executive Summary */}
              <div className="space-y-1.5">
                <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                  1. Executive Summary
                </h4>
                <p className="font-scholar-serif text-[15px] leading-relaxed text-slate-900 dark:text-slate-100">
                  {activeAiSummary.executiveSummary}
                </p>
              </div>

              {/* 2. Current State of the Art */}
              {activeAiSummary.currentStateOfArt && (
                <div className="space-y-1.5">
                  <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                    2. State of the Art (Pregled stanja područja)
                  </h4>
                  <p className="font-scholar-serif text-[14.5px] leading-relaxed text-slate-800 dark:text-slate-200 whitespace-pre-wrap">
                    {activeAiSummary.currentStateOfArt}
                  </p>
                </div>
              )}

              {/* 3. Thematic Synthesis */}
              {activeAiSummary.keyThemes.length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                    3. Thematic Synthesis
                  </h4>
                  <ul className="space-y-2">
                    {activeAiSummary.keyThemes.map((t, idx) => (
                      <li
                        key={`${t.theme}-${idx}`}
                        className="rounded border border-slate-200/80 dark:border-slate-800 bg-white/90 dark:bg-slate-900/75 px-3.5 py-2.5 text-xs"
                      >
                        <p className="font-semibold text-slate-900 dark:text-slate-100">{t.theme}</p>
                        <p className="mt-0.5 text-slate-700 dark:text-slate-300 leading-relaxed">
                          {t.summary}
                        </p>
                        {t.papers.length > 0 && (
                          <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                            Sources: {t.papers.join(' · ')}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* 4. Consensus & Divergences */}
              {(activeAiSummary.agreementsAndContradictions?.length || 0) > 0 && (
                <div className="space-y-1.5">
                  <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                    4. Consensus &amp; Divergences
                  </h4>
                  <ul className="list-disc pl-5 space-y-1 text-xs text-slate-700 dark:text-slate-300">
                    {activeAiSummary.agreementsAndContradictions?.map((item, idx) => (
                      <li key={idx} className="leading-relaxed">
                        {item}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* 5 & 6. Gaps and Future Directions */}
              {((activeAiSummary.researchGaps?.length || 0) > 0 ||
                (activeAiSummary.futureDirections?.length || 0) > 0) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {(activeAiSummary.researchGaps?.length || 0) > 0 && (
                    <div className="space-y-1.5 rounded border border-slate-200/70 dark:border-slate-800 bg-white/75 dark:bg-slate-900/60 p-3">
                      <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                        5. Research Gaps &amp; Limitations
                      </h4>
                      <ul className="list-disc pl-4 space-y-1 text-xs text-slate-700 dark:text-slate-300">
                        {activeAiSummary.researchGaps?.map((gap, idx) => (
                          <li key={idx} className="leading-relaxed">
                            {gap}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {(activeAiSummary.futureDirections?.length || 0) > 0 && (
                    <div className="space-y-1.5 rounded border border-slate-200/70 dark:border-slate-800 bg-white/75 dark:bg-slate-900/60 p-3">
                      <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                        6. Future Directions
                      </h4>
                      <ul className="list-disc pl-4 space-y-1 text-xs text-slate-700 dark:text-slate-300">
                        {activeAiSummary.futureDirections?.map((dir, idx) => (
                          <li key={idx} className="leading-relaxed">
                            {dir}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {/* Open Questions */}
              {activeAiSummary.openQuestions.length > 0 && (
                <div className="space-y-1.5">
                  <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                    Open Questions &amp; Follow-ups
                  </h4>
                  <ul className="list-disc pl-5 space-y-1 text-xs text-slate-700 dark:text-slate-300">
                    {activeAiSummary.openQuestions.map((q, idx) => (
                      <li key={idx} className="leading-relaxed">
                        {q}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Per-Paper Relevance & Takeaways */}
              {activeAiSummary.paperHighlights.length > 0 && (
                <div className="space-y-1.5">
                  <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                    Per-Paper Relevance &amp; Takeaways
                  </h4>
                  <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300">
                    {activeAiSummary.paperHighlights.map((h, idx) => (
                      <li key={`${h.title}-${idx}`} className="leading-relaxed">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {h.title}
                        </span>
                        {h.relevance && (
                          <span className="ml-1.5 font-mono text-[10.5px] text-blue-700 dark:text-blue-400">
                            [{h.relevance}]
                          </span>
                        )}
                        : {h.takeaway}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Conclusion */}
              {activeAiSummary.conclusion && (
                <div className="pt-2 border-t border-blue-200/60 dark:border-blue-900/60 space-y-1">
                  <h4 className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                    Conclusion
                  </h4>
                  <p className="font-scholar-serif text-[14.5px] leading-relaxed text-slate-900 dark:text-slate-100">
                    {activeAiSummary.conclusion}
                  </p>
                </div>
              )}
            </section>
          )}

          {/* Reading Notes List */}
          {filteredPapers.length === 0 ? (
            <div className="py-14 text-center space-y-2">
              <NotebookPen className="w-8 h-8 mx-auto text-slate-300 dark:text-slate-600" />
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                {scopedPapers.length === 0
                  ? 'No Personal Reading Notes recorded yet'
                  : 'No notes match your filter'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                {scopedPapers.length === 0
                  ? 'Write observations in Personal Reading Notes inside the Reader, or enable “Include abstracts as context” above to synthesize a topic-based state-of-the-art report from your saved abstracts.'
                  : 'Try clearing the filter box or switching scope back to All Notes.'}
              </p>
            </div>
          ) : (
            <section id="report-notes" aria-label="Reading Notes by Paper" className="space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Reading Notes by Paper
              </h3>
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden bg-white dark:bg-slate-900/50">
                {filteredPapers.map((paper, idx) => {
                  const folder = folderMap.get(paper.folderId);
                  const normDoi = normalizeDoi(paper.doi);
                  return (
                    <article key={paper.id} className="p-4 space-y-2">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <button
                            type="button"
                            onClick={() => onOpenPaperInReader(paper.id)}
                            className="text-left group inline-flex items-baseline gap-1.5 focus-visible:outline-none focus-visible:underline"
                          >
                            <span className="font-mono text-xs text-slate-400 dark:text-slate-500 shrink-0">
                              {idx + 1}.
                            </span>
                            <span className="font-scholar-serif text-[15px] font-semibold text-slate-900 dark:text-slate-50 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors">
                              {paper.title}
                            </span>
                            <ExternalLink className="w-3 h-3 shrink-0 self-center text-slate-400 opacity-0 group-hover:opacity-100 transition-opacity" />
                          </button>
                          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                            {paper.authors.map((a) => a.name).join(', ') || 'Unknown Author'}
                            {paper.year ? ` · ${paper.year}` : ''}
                            {paper.venue ? ` · ${paper.venue}` : ''}
                            {folder ? ` · ${folder.name}` : ''}
                          </p>
                          {normDoi && (
                            <p className="mt-0.5 font-mono text-[11px] text-slate-400 dark:text-slate-500">
                              DOI: {normDoi}
                            </p>
                          )}
                        </div>
                      </div>
                      <div className="pl-4 border-l-2 border-slate-200 dark:border-slate-700 text-[13.5px] leading-relaxed text-slate-800 dark:text-slate-200 whitespace-pre-wrap">
                        {(paper.notes || '').trim()}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {/* Formatted References Section */}
          {filteredPapers.length > 0 && (
            <section id="report-references" aria-label="References" className="space-y-2 pb-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                References (APA 7th)
              </h3>
              <ol className="list-decimal pl-5 space-y-1.5 font-scholar-serif text-[13px] leading-relaxed text-slate-700 dark:text-slate-300">
                {filteredPapers.map((paper) => (
                  <li key={`ref-${paper.id}`}>{formatCitation(paper, 'apa7')}</li>
                ))}
              </ol>
            </section>
          )}
        </div>
      </div>
    </div>
  );
};
