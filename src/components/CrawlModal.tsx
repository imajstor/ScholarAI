import React, { useState } from 'react';
import { GitBranch, Square, X } from 'lucide-react';
import type { CrawlConfig, CrawlProgress, Paper } from '../types/scholar';

interface CrawlModalProps {
  open: boolean;
  seedPaper: Paper | null;
  progress: CrawlProgress;
  onClose: () => void;
  onStartCrawl: (config: CrawlConfig) => void;
  onStopCrawl: () => void;
}

export const CrawlModal: React.FC<CrawlModalProps> = ({
  open,
  seedPaper,
  progress,
  onClose,
  onStartCrawl,
  onStopCrawl,
}) => {
  const [depth, setDepth] = useState<1 | 2>(1);
  const [maxPerHop, setMaxPerHop] = useState(5);
  const [source, setSource] = useState<'openalex' | 'crossref' | 'semanticscholar'>('openalex');

  if (!open || !seedPaper) return null;

  const pct =
    progress.totalSeeds > 0
      ? Math.min(100, Math.round((progress.processedSeeds / progress.totalSeeds) * 100))
      : 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="crawl-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
    >
      <div className="w-full max-w-lg rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#151a23] shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <h2 id="crawl-modal-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Recursive Reference Scanner
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close reference scanner"
            className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div>
            <p className="text-[11px] uppercase tracking-wider font-semibold text-slate-500 dark:text-slate-400">
              Seed Publication
            </p>
            <p className="mt-1 font-scholar-serif text-sm font-medium text-slate-900 dark:text-slate-100 leading-snug">
              {seedPaper.title}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="crawl-depth" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Traversal Depth
              </label>
              <select
                id="crawl-depth"
                disabled={progress.running}
                value={depth}
                onChange={(e) => setDepth(Number(e.target.value) as 1 | 2)}
                className="w-full px-2.5 py-2 text-xs rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 outline-none"
              >
                <option value={1}>1 hop (direct references)</option>
                <option value={2}>2 hops (references of references)</option>
              </select>
            </div>

            <div>
              <label htmlFor="crawl-source" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Citation Source
              </label>
              <select
                id="crawl-source"
                disabled={progress.running}
                value={source}
                onChange={(e) => setSource(e.target.value as typeof source)}
                className="w-full px-2.5 py-2 text-xs rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 outline-none"
              >
                <option value="openalex">OpenAlex (live)</option>
                <option value="crossref">Crossref (live)</option>
                <option value="semanticscholar">Semantic Scholar</option>
              </select>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between text-xs mb-1">
              <label htmlFor="crawl-limit" className="font-medium text-slate-700 dark:text-slate-300">
                Max Papers per Hop
              </label>
              <span className="font-mono tabular-nums text-slate-900 dark:text-slate-100">{maxPerHop}</span>
            </div>
            <input
              id="crawl-limit"
              type="range"
              min={3}
              max={15}
              disabled={progress.running}
              value={maxPerHop}
              onChange={(e) => setMaxPerHop(Number(e.target.value))}
              className="w-full accent-blue-600"
            />
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Kept conservative (5–10 recommended) to respect public API rate limits. Discovered papers are auto-categorized and added to the Knowledge Graph in real time.
            </p>
          </div>

          {(progress.running || progress.logs.length > 0) && (
            <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-700 dark:text-slate-300 font-medium truncate">
                  {progress.statusMessage}
                </span>
                <span className="font-mono tabular-nums text-slate-500 shrink-0 ml-2">
                  +{progress.addedPapers} papers · +{progress.addedEdges} edges
                </span>
              </div>
              <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-blue-600 transition-all duration-200"
                  style={{ width: `${progress.running ? Math.max(pct, 8) : 100}%` }}
                />
              </div>
              <div className="max-h-32 overflow-y-auto rounded bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-2.5 font-mono text-[11px] text-slate-600 dark:text-slate-400 space-y-1">
                {progress.logs.slice(-8).map((line, i) => (
                  <p key={i} className="leading-snug">{line}</p>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            {progress.running ? (
              <button
                type="button"
                onClick={onStopCrawl}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md text-xs font-medium bg-rose-600 text-white hover:bg-rose-700"
              >
                <Square className="w-3 h-3 fill-current" />
                Stop Crawl
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-2 rounded-md text-xs font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onStartCrawl({
                      seedPaperId: seedPaper.id,
                      depth,
                      maxPerHop,
                      source,
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md text-xs font-medium bg-blue-700 text-white hover:bg-blue-800"
                >
                  <GitBranch className="w-3.5 h-3.5" />
                  Start Crawl
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
