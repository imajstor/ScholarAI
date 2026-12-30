import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import type { Paper, TopicFolder } from '../types/scholar';
import {
  buildSummaryReportCsv,
  buildSummaryReportHtml,
  buildSummaryReportMarkdown,
  buildSummaryReportText,
  formatAuthorsShort,
  groupPapersByTopicFolder,
  normalizeDoi,
} from '../utils/academicUtils';
import { triggerFileDownload } from '../services/apiClient';

interface SummaryReportModalProps {
  open: boolean;
  papers: Paper[];
  folders: TopicFolder[];
  selectedFolderId: string | 'all';
  onClose: () => void;
  onOpenPaperInReader: (paperId: string) => void;
  onNotify: (msg: string, kind?: 'info' | 'error') => void;
}

function getFolderDescendantIds(rootId: string, folders: TopicFolder[]): Set<string> {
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

export const SummaryReportModal: React.FC<SummaryReportModalProps> = ({
  open,
  papers,
  folders,
  selectedFolderId,
  onClose,
  onOpenPaperInReader,
  onNotify,
}) => {
  const [groupBy, setGroupBy] = useState<'paper' | 'topic'>('paper');
  const [scope, setScope] = useState<string>(selectedFolderId);
  const [onlySummarized, setOnlySummarized] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [copied, setCopied] = useState(false);

  const folderMap = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);

  const scopeLabel = useMemo(() => {
    if (scope === 'all') return 'All Publications';
    return folderMap.get(scope)?.name || 'Selected Folder';
  }, [scope, folderMap]);

  const filteredPapers = useMemo(() => {
    const allowedFolders = scope === 'all' ? null : getFolderDescendantIds(scope, folders);
    const q = searchQuery.trim().toLowerCase();
    return papers
      .filter((p) => (!allowedFolders || allowedFolders.has(p.folderId)))
      .filter((p) => (!onlySummarized || Boolean(p.summary)))
      .filter((p) => {
        if (!q) return true;
        const hay = `${p.title} ${p.authors.map((a) => a.name).join(' ')} ${p.venue || ''} ${
          p.summary?.tldr || ''
        } ${p.summary?.methodology || ''} ${p.summary?.keyFindings?.join(' ') || ''} ${
          folderMap.get(p.folderId)?.name || ''
        }`.toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => b.year - a.year || a.title.localeCompare(b.title));
  }, [papers, folders, scope, onlySummarized, searchQuery, folderMap]);

  const topicGroups = useMemo(
    () => groupPapersByTopicFolder(filteredPapers, folders),
    [filteredPapers, folders]
  );

  const totalSummarized = useMemo(
    () => papers.filter((p) => Boolean(p.summary)).length,
    [papers]
  );

  if (!open) return null;

  const dateStamp = new Date().toISOString().slice(0, 10);
  const modeSlug = groupBy === 'topic' ? 'by_topic' : 'by_paper';

  const handleCopy = async () => {
    try {
      const md = buildSummaryReportMarkdown(filteredPapers, folders, groupBy, scopeLabel);
      await navigator.clipboard.writeText(md);
      setCopied(true);
      onNotify('Summary report copied to clipboard (Markdown).');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify('Could not copy report to clipboard.', 'error');
    }
  };

  const handleExport = (format: 'html' | 'md' | 'txt' | 'csv') => {
    if (format === 'html') {
      triggerFileDownload(
        buildSummaryReportHtml(filteredPapers, folders, groupBy, scopeLabel),
        `ScholarGraph_Summary_Report_${modeSlug}_${dateStamp}.html`,
        'text/html;charset=utf-8'
      );
    } else if (format === 'md') {
      triggerFileDownload(
        buildSummaryReportMarkdown(filteredPapers, folders, groupBy, scopeLabel),
        `ScholarGraph_Summary_Report_${modeSlug}_${dateStamp}.md`,
        'text/markdown;charset=utf-8'
      );
    } else if (format === 'txt') {
      triggerFileDownload(
        buildSummaryReportText(filteredPapers, folders, groupBy, scopeLabel),
        `ScholarGraph_Summary_Report_${modeSlug}_${dateStamp}.txt`,
        'text/plain;charset=utf-8'
      );
    } else {
      triggerFileDownload(
        buildSummaryReportCsv(filteredPapers, folders),
        `ScholarGraph_Summary_Report_${dateStamp}.csv`,
        'text/csv;charset=utf-8'
      );
    }
    onNotify(`Summary report exported (.${format}).`);
  };

  const renderPaperSummaryCard = (paper: Paper, idx: number, showFolderBadge: boolean) => {
    const folder = folderMap.get(paper.folderId);
    const doi = normalizeDoi(paper.doi);
    return (
      <article
        key={paper.id}
        className="rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1 space-y-1">
            <button
              type="button"
              onClick={() => onOpenPaperInReader(paper.id)}
              className="text-left font-scholar-serif text-[15.5px] font-semibold leading-snug text-slate-900 dark:text-slate-100 hover:text-blue-700 dark:hover:text-blue-400 transition-colors"
            >
              {idx}. {paper.title}
            </button>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {formatAuthorsShort(paper.authors)} · <span className="font-mono tabular-nums">{paper.year}</span>
              {paper.venue ? ` · ${paper.venue}` : ''}
              {showFolderBadge && folder && (
                <>
                  {' · '}
                  <span className="font-medium" style={{ color: folder.color }}>
                    {folder.name}
                  </span>
                </>
              )}
              {doi && (
                <>
                  {' · '}
                  <a
                    href={`https://doi.org/${doi}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-mono text-blue-700 dark:text-blue-400 hover:underline"
                  >
                    {doi}
                  </a>
                </>
              )}
            </p>
          </div>
          {paper.summary ? (
            <span className="shrink-0 font-mono text-[10.5px] px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800">
              AI Summary
            </span>
          ) : (
            <span className="shrink-0 font-mono text-[10.5px] px-2 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700">
              Abstract only
            </span>
          )}
        </div>

        {paper.summary ? (
          <div className="space-y-2.5 pt-1 text-[13px] leading-relaxed text-slate-700 dark:text-slate-300">
            <div>
              <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 block mb-0.5">
                TL;DR
              </span>
              <p className="font-scholar-serif text-[14px] text-slate-900 dark:text-slate-100">
                {paper.summary.tldr}
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
              {paper.summary.researchProblem && (
                <div>
                  <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 block mb-0.5">
                    Research Problem
                  </span>
                  <p>{paper.summary.researchProblem}</p>
                </div>
              )}
              {paper.summary.methodology && (
                <div>
                  <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 block mb-0.5">
                    Methodology
                  </span>
                  <p>{paper.summary.methodology}</p>
                </div>
              )}
            </div>
            {paper.summary.keyFindings?.length > 0 && (
              <div>
                <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 block mb-0.5">
                  Key Findings
                </span>
                <ul className="list-disc pl-5 space-y-0.5">
                  {paper.summary.keyFindings.map((finding, fIdx) => (
                    <li key={fIdx}>{finding}</li>
                  ))}
                </ul>
              </div>
            )}
            {paper.summary.limitationsAndFutureWork && (
              <div>
                <span className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 block mb-0.5">
                  Limitations &amp; Future Work
                </span>
                <p>{paper.summary.limitationsAndFutureWork}</p>
              </div>
            )}
          </div>
        ) : (
          <p className="font-scholar-serif text-[13px] leading-relaxed text-slate-600 dark:text-slate-400 italic">
            {paper.abstract || 'No AI summary or abstract available yet.'}
          </p>
        )}
      </article>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="summary-report-title"
    >
      <div className="w-full max-w-5xl max-h-[90vh] flex flex-col rounded-lg border border-slate-200 dark:border-slate-800 bg-[#f7f8fa] dark:bg-[#11151d] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131822] flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2
              id="summary-report-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2"
            >
              <Sparkles className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              AI Summary Report
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {filteredPapers.length} {filteredPapers.length === 1 ? 'paper' : 'papers'} shown · {totalSummarized} of {papers.length} summarized by AI
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close summary report"
            className="p-1.5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:text-slate-100 dark:hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Toolbar */}
        <div className="px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131822] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            {/* Grouping tabs */}
            <div
              role="tablist"
              aria-label="Report grouping"
              className="inline-flex rounded-md border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={groupBy === 'paper'}
                onClick={() => setGroupBy('paper')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                  groupBy === 'paper'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5" />
                By Paper
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={groupBy === 'topic'}
                onClick={() => setGroupBy('topic')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                  groupBy === 'topic'
                    ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-slate-100'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <FolderOpen className="w-3.5 h-3.5" />
                By Topic
              </button>
            </div>

            <select
              value={scope}
              onChange={(e) => setScope(e.target.value)}
              aria-label="Filter report by topic folder"
              className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-800 dark:text-slate-200 outline-none"
            >
              <option value="all">All Publications</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>

            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400 cursor-pointer select-none whitespace-nowrap">
              <input
                type="checkbox"
                checked={onlySummarized}
                onChange={(e) => setOnlySummarized(e.target.checked)}
                className="rounded border-slate-300 text-blue-600"
              />
              Summarized only
            </label>
          </div>

          <div className="relative w-full sm:w-60">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter summaries…"
              aria-label="Filter summaries"
              className="w-full pl-8 pr-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs outline-none focus:border-blue-500"
            />
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {filteredPapers.length === 0 ? (
            <div className="py-14 text-center rounded-md border border-dashed border-slate-300 dark:border-slate-800">
              <Sparkles className="w-7 h-7 text-slate-400 mx-auto mb-2.5" />
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                No summaries match this view.
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                {onlySummarized && totalSummarized === 0
                  ? 'Run "Scan & Summarize" on papers or use Batch Summarize in Settings.'
                  : 'Try clearing your search filter or unchecking "Summarized only".'}
              </p>
            </div>
          ) : groupBy === 'topic' ? (
            topicGroups.map((group) => (
              <section key={group.folderId} className="space-y-3">
                <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: group.color }}
                    />
                    {group.folderName}
                  </h3>
                  <span className="font-mono text-xs tabular-nums text-slate-500 dark:text-slate-400">
                    {group.papers.length} {group.papers.length === 1 ? 'paper' : 'papers'}
                  </span>
                </div>
                <div className="space-y-3">
                  {group.papers.map((p, idx) => renderPaperSummaryCard(p, idx + 1, false))}
                </div>
              </section>
            ))
          ) : (
            <div className="space-y-3">
              {filteredPapers.map((p, idx) => renderPaperSummaryCard(p, idx + 1, true))}
            </div>
          )}
        </div>

        {/* Footer Exports */}
        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131822] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleCopy}
              disabled={filteredPapers.length === 0}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy MD'}
            </button>
            <button
              type="button"
              onClick={() => handleExport('html')}
              disabled={filteredPapers.length === 0}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white disabled:opacity-40"
            >
              <Download className="w-3.5 h-3.5" />
              HTML
            </button>
            <button
              type="button"
              onClick={() => handleExport('md')}
              disabled={filteredPapers.length === 0}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
            >
              <FileText className="w-3.5 h-3.5" />
              .md
            </button>
            <button
              type="button"
              onClick={() => handleExport('txt')}
              disabled={filteredPapers.length === 0}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
            >
              <FileText className="w-3.5 h-3.5" />
              .txt
            </button>
            <button
              type="button"
              onClick={() => handleExport('csv')}
              disabled={filteredPapers.length === 0}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              .csv
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded text-xs font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
