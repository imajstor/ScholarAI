import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, FileSpreadsheet, FileText } from 'lucide-react';
import type { BibliographyStyle, Paper, TopicFolder } from '../types/scholar';
import {
  exportToBibTeX,
  exportToCSLJSON,
  exportToCSV,
  exportToRIS,
  formatCitation,
  splitAuthorName,
} from '../utils/academicUtils';
import { triggerFileDownload } from '../services/apiClient';

interface BibliographyViewProps {
  papers: Paper[];
  folders: TopicFolder[];
  selectedFolderId: string | 'all';
  selectedTag: string | null;
  defaultStyle: BibliographyStyle;
  onChangeDefaultStyle: (style: BibliographyStyle) => void;
}

const STYLE_LABELS: { id: BibliographyStyle; label: string }[] = [
  { id: 'apa7', label: 'APA 7th' },
  { id: 'mla9', label: 'MLA 9th' },
  { id: 'chicago', label: 'Chicago' },
  { id: 'ieee', label: 'IEEE' },
  { id: 'harvard', label: 'Harvard' },
  { id: 'mdpi', label: 'MDPI' },
];

export const BibliographyView: React.FC<BibliographyViewProps> = ({
  papers,
  folders,
  selectedFolderId,
  selectedTag,
  defaultStyle,
  onChangeDefaultStyle,
}) => {
  const [scope, setScope] = useState<'active' | 'all'>(
    selectedFolderId === 'all' && !selectedTag ? 'all' : 'active'
  );
  const [copied, setCopied] = useState(false);

  const folderMap = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);

  const scopedPapers = useMemo(() => {
    const base =
      scope === 'all'
        ? papers
        : papers.filter((p) => {
            if (selectedTag) return p.tags.includes(selectedTag);
            if (selectedFolderId !== 'all') {
              const ids = new Set<string>([selectedFolderId]);
              folders.forEach((f) => {
                if (f.parentId && ids.has(f.parentId)) ids.add(f.id);
              });
              return ids.has(p.folderId);
            }
            return true;
          });

    return [...base].sort((a, b) => {
      if (defaultStyle === 'ieee' || defaultStyle === 'mdpi') return b.citationCount - a.citationCount;
      const lastA = splitAuthorName(a.authors[0]?.name || '').last;
      const lastB = splitAuthorName(b.authors[0]?.name || '').last;
      return lastA.localeCompare(lastB) || b.year - a.year;
    });
  }, [papers, folders, scope, selectedFolderId, selectedTag, defaultStyle]);

  const formattedEntries = useMemo(
    () => scopedPapers.map((p, i) => formatCitation(p, defaultStyle, i)),
    [scopedPapers, defaultStyle]
  );

  const handleCopyAll = async () => {
    const text = formattedEntries.join('\n\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard blocked in sandbox
    }
  };

  const slug =
    scope === 'all'
      ? 'all_library'
      : (selectedTag || folderMap.get(selectedFolderId)?.name || 'folder')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_');

  const handleExport = (format: 'bib' | 'ris' | 'json' | 'csv') => {
    if (format === 'bib') {
      triggerFileDownload(exportToBibTeX(scopedPapers), `scholargraph_${slug}.bib`, 'application/x-bibtex');
    } else if (format === 'ris') {
      triggerFileDownload(exportToRIS(scopedPapers), `scholargraph_${slug}.ris`, 'application/x-research-info-systems');
    } else if (format === 'json') {
      triggerFileDownload(exportToCSLJSON(scopedPapers), `scholargraph_${slug}_csl.json`, 'application/json');
    } else {
      triggerFileDownload(exportToCSV(scopedPapers, folders), `scholargraph_${slug}.csv`, 'text/csv;charset=utf-8');
    }
  };

  const activeScopeLabel = selectedTag
    ? `Tag: ${selectedTag}`
    : selectedFolderId === 'all'
    ? 'All Publications'
    : folderMap.get(selectedFolderId)?.name || 'Active Folder';

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-4xl mx-auto px-6 py-7 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
              Bibliography & Exports
            </h1>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Generate formatted references or export structured library files for Zotero, EndNote, Mendeley, JabRef, and LaTeX.
            </p>
          </div>

          {selectedFolderId !== 'all' || selectedTag ? (
            <div className="inline-flex rounded-md border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 p-0.5 text-xs shrink-0">
              <button
                type="button"
                onClick={() => setScope('active')}
                className={`px-3 py-1.5 rounded font-medium transition-colors whitespace-nowrap ${
                  scope === 'active'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                }`}
              >
                {activeScopeLabel}
              </button>
              <button
                type="button"
                onClick={() => setScope('all')}
                className={`px-3 py-1.5 rounded font-medium transition-colors whitespace-nowrap ${
                  scope === 'all'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900'
                }`}
              >
                Entire Library ({papers.length})
              </button>
            </div>
          ) : (
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
              Scope: Entire Library ({papers.length})
            </span>
          )}
        </div>

        {/* One-Click Export Bar */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <button
            type="button"
            disabled={scopedPapers.length === 0}
            onClick={() => handleExport('bib')}
            className="flex flex-col items-start gap-1 p-3.5 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-blue-500 dark:hover:border-blue-500 disabled:opacity-50 transition-colors text-left"
          >
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
              <FileText className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              BibTeX (.bib)
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">LaTeX · JabRef · Zotero</span>
          </button>

          <button
            type="button"
            disabled={scopedPapers.length === 0}
            onClick={() => handleExport('ris')}
            className="flex flex-col items-start gap-1 p-3.5 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-blue-500 dark:hover:border-blue-500 disabled:opacity-50 transition-colors text-left"
          >
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
              <Download className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              RIS (.ris)
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">EndNote · Mendeley · Zotero</span>
          </button>

          <button
            type="button"
            disabled={scopedPapers.length === 0}
            onClick={() => handleExport('json')}
            className="flex flex-col items-start gap-1 p-3.5 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-blue-500 dark:hover:border-blue-500 disabled:opacity-50 transition-colors text-left"
          >
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
              <Download className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              CSL-JSON (.json)
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">Pandoc · Citation.js</span>
          </button>

          <button
            type="button"
            disabled={scopedPapers.length === 0}
            onClick={() => handleExport('csv')}
            className="flex flex-col items-start gap-1 p-3.5 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-blue-500 dark:hover:border-blue-500 disabled:opacity-50 transition-colors text-left"
          >
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              CSV Table (.csv)
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400">Includes AI summaries</span>
          </button>
        </div>

        {/* Style Selector & Copy */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-1 p-0.5 rounded-md bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800" role="tablist" aria-label="Citation styles">
            {STYLE_LABELS.map((st) => (
              <button
                key={st.id}
                role="tab"
                type="button"
                aria-selected={defaultStyle === st.id}
                onClick={() => onChangeDefaultStyle(st.id)}
                className={`px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                  defaultStyle === st.id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={scopedPapers.length === 0}
            onClick={handleCopyAll}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md text-xs font-medium bg-slate-900 text-white hover:bg-blue-700 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-blue-400 transition-colors whitespace-nowrap"
          >
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : `Copy ${scopedPapers.length} References`}
          </button>
        </div>

        {/* Formatted Serif Bibliography List */}
        <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8">
          {scopedPapers.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400 text-center py-8">
              No references in this scope yet. Add papers from Search or switch to Entire Library.
            </p>
          ) : (
            <div className="space-y-4">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-slate-800 pb-3">
                <span className="font-medium">
                  References ({STYLE_LABELS.find((s) => s.id === defaultStyle)?.label})
                </span>
                <span className="font-mono tabular-nums">{scopedPapers.length} entries</span>
              </div>
              <ol className="space-y-4 list-none p-0">
                {formattedEntries.map((entry, idx) => (
                  <li
                    key={scopedPapers[idx].id}
                    className={`font-scholar-serif text-[15px] leading-[1.68] text-slate-800 dark:text-slate-200 ${
                      defaultStyle !== 'ieee' && defaultStyle !== 'mdpi' ? 'pl-8 -indent-8' : ''
                    }`}
                  >
                    {entry}
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
