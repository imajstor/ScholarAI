import React, { useState } from 'react';
import {
  AlertTriangle,
  Database,
  Download,
  Loader2,
  Sparkles,
  Square,
  Upload,
  X,
} from 'lucide-react';
import type { AppSettings } from '../types/scholar';

export interface BatchSummarizeState {
  running: boolean;
  processed: number;
  total: number;
  currentTitle: string;
  succeeded: number;
  failed: number;
  error: string | null;
}

export interface WorkspaceStats {
  papers: number;
  folders: number;
  edges: number;
  missingSummaries: number;
  attachedPdfs: number;
  indexedPdfTexts: number;
}

interface SettingsModalProps {
  open: boolean;
  settings: AppSettings;
  stats: WorkspaceStats;
  batchState: BatchSummarizeState;
  includePdfsInBackup: boolean;
  onChangeIncludePdfsInBackup: (val: boolean) => void;
  onStartBatchSummarize: () => void;
  onStopBatchSummarize: () => void;
  onClose: () => void;
  onSave: (next: AppSettings) => void;
  onExportBackup: () => void;
  onImportBackupClick: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  settings,
  stats,
  batchState,
  includePdfsInBackup,
  onChangeIncludePdfsInBackup,
  onStartBatchSummarize,
  onStopBatchSummarize,
  onClose,
  onSave,
  onExportBackup,
  onImportBackupClick,
}) => {
  const [draft, setDraft] = useState<AppSettings>(settings);

  React.useEffect(() => {
    if (open) setDraft(settings);
  }, [open, settings]);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({ ...draft, demoMode: false });
    onClose();
  };

  const progressPct =
    batchState.total > 0 ? Math.min(100, Math.round((batchState.processed / batchState.total) * 100)) : 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
    >
      <div className="w-full max-w-xl rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#151a23] shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 id="settings-modal-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Settings, Batch AI &amp; Database Backup
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings modal"
            className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-5 max-h-[82vh] overflow-y-auto">
          {/* Batch Scan & Summarize by AI */}
          <section className="rounded-md border border-blue-200/80 dark:border-blue-900/70 bg-blue-50/50 dark:bg-blue-950/25 p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-blue-900 dark:text-blue-200 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  Batch Scan &amp; Summarize by AI
                </h3>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                  {stats.missingSummaries === 0
                    ? 'All papers in your library already have an AI summary.'
                    : `${stats.missingSummaries} of ${stats.papers} paper${
                        stats.papers === 1 ? '' : 's'
                      } do not have an AI summary yet.`}
                </p>
              </div>
              {batchState.running ? (
                <button
                  type="button"
                  onClick={onStopBatchSummarize}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium bg-rose-600 text-white hover:bg-rose-700 whitespace-nowrap"
                >
                  <Square className="w-3 h-3 fill-current" />
                  Stop
                </button>
              ) : (
                <button
                  type="button"
                  disabled={stats.missingSummaries === 0}
                  onClick={onStartBatchSummarize}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Scan &amp; Summarize Missing ({stats.missingSummaries})
                </button>
              )}
            </div>

            {(batchState.running || batchState.total > 0) && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11.5px] font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                  <span className="flex items-center gap-1.5 truncate pr-2">
                    {batchState.running && <Loader2 className="w-3 h-3 animate-spin shrink-0 text-blue-600" />}
                    <span className="truncate">
                      {batchState.running
                        ? batchState.currentTitle || 'Processing…'
                        : `Done: ${batchState.succeeded} summarized${
                            batchState.failed ? `, ${batchState.failed} failed` : ''
                          }`}
                    </span>
                  </span>
                  <span className="shrink-0">
                    {batchState.processed}/{batchState.total}
                  </span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-blue-100 dark:bg-blue-950 overflow-hidden">
                  <div
                    className="h-full bg-blue-600 transition-all duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
            )}

            {batchState.error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-[11.5px] text-amber-900 dark:text-amber-200"
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{batchState.error}</span>
              </div>
            )}
          </section>

          {/* Database Export / Import Backup */}
          <section className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-4 space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
              <Database className="w-3.5 h-3.5" />
              Complete Database Backup &amp; Restore
            </h3>
            <p className="text-[11.5px] text-slate-600 dark:text-slate-400 font-mono tabular-nums">
              {stats.papers} papers · {stats.folders} folders · {stats.edges} edges · {stats.attachedPdfs} attached PDFs · {stats.indexedPdfTexts} indexed texts
            </p>
            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includePdfsInBackup}
                onChange={(e) => onChangeIncludePdfsInBackup(e.target.checked)}
                className="rounded border-slate-300 text-blue-600"
              />
              <span>Include attached PDF files in backup (.json may be larger)</span>
            </label>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={onExportBackup}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white"
              >
                <Download className="w-3.5 h-3.5" />
                Export Complete Backup
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onImportBackupClick();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800"
              >
                <Upload className="w-3.5 h-3.5" />
                Import Backup (.json)
              </button>
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Secret API keys are never included in exported backup files. Restoring a backup syncs metadata to your signed-in cloud account.
            </p>
          </section>

          {/* Optional API Keys */}
          <div className="space-y-3 pt-1 border-t border-slate-200 dark:border-slate-800">
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              OpenAlex, Crossref, and Europe PMC work live without any API key. Configure optional keys below for Semantic Scholar, Scopus, or Web of Science.
            </p>

            <div>
              <label htmlFor="key-s2" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Semantic Scholar API Key (Optional)
              </label>
              <input
                id="key-s2"
                type="password"
                value={draft.apiKeys.semanticScholarApiKey}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    apiKeys: { ...draft.apiKeys, semanticScholarApiKey: e.target.value },
                  })
                }
                placeholder="Enter Semantic Scholar key…"
                className="w-full px-3 py-2 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label htmlFor="key-scopus" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Scopus / Elsevier API Key (Optional)
              </label>
              <input
                id="key-scopus"
                type="password"
                value={draft.apiKeys.scopusApiKey}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    apiKeys: { ...draft.apiKeys, scopusApiKey: e.target.value },
                  })
                }
                placeholder="Enter Elsevier X-ELS-APIKey…"
                className="w-full px-3 py-2 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label htmlFor="key-wos" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Web of Science Starter API Key (Optional)
              </label>
              <input
                id="key-wos"
                type="password"
                value={draft.apiKeys.wosApiKey}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    apiKeys: { ...draft.apiKeys, wosApiKey: e.target.value },
                  })
                }
                placeholder="Enter Clarivate API key…"
                className="w-full px-3 py-2 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <div className="space-y-2.5 pt-2 border-t border-slate-200 dark:border-slate-800">
            <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <span>Auto-categorize papers into topic folders on ingest</span>
              <input
                type="checkbox"
                checked={draft.autoCategorizeOnIngest}
                onChange={(e) => setDraft({ ...draft, autoCategorizeOnIngest: e.target.checked })}
                className="rounded border-slate-300 text-blue-600"
              />
            </label>
          </div>

          <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded text-xs font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-4 py-1.5 rounded text-xs font-medium bg-blue-700 text-white hover:bg-blue-800"
            >
              Save Settings
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

