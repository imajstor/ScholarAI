import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileText,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import type { Paper } from '../types/scholar';
import { getPdfBlob } from '../services/storage';

interface PdfViewerModalProps {
  paper: Paper | null;
  plainText?: string;
  initialMode?: 'pdf' | 'text';
  extractingText?: boolean;
  onExtractText?: (paper: Paper) => Promise<void>;
  onFetchDrivePdf?: (paper: Paper) => Promise<Blob | null>;
  onClose: () => void;
  onDownloadPdf: (paper: Paper) => Promise<void>;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export const PdfViewerModal: React.FC<PdfViewerModalProps> = ({
  paper,
  plainText,
  initialMode = 'pdf',
  extractingText = false,
  onExtractText,
  onFetchDrivePdf,
  onClose,
  onDownloadPdf,
}) => {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [loadingDrivePdf, setLoadingDrivePdf] = useState(false);
  const [mode, setMode] = useState<'pdf' | 'text'>(initialMode);
  const [searchQuery, setSearchQuery] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setMode(initialMode);
    setSearchQuery('');
    setCopied(false);
  }, [paper?.id, initialMode]);

  useEffect(() => {
    let created: string | null = null;
    let cancelled = false;
    if (paper?.localPdfId) {
      getPdfBlob(paper.localPdfId).then(async (res) => {
        if (cancelled) return;
        if (res) {
          created = URL.createObjectURL(res.blob);
          setObjectUrl(created);
          return;
        }
        if (onFetchDrivePdf) {
          setLoadingDrivePdf(true);
          try {
            const driveBlob = await onFetchDrivePdf(paper);
            if (!cancelled && driveBlob) {
              created = URL.createObjectURL(driveBlob);
              setObjectUrl(created);
            }
          } finally {
            if (!cancelled) setLoadingDrivePdf(false);
          }
        }
      });
    } else {
      setObjectUrl(null);
      setLoadingDrivePdf(false);
    }
    return () => {
      cancelled = true;
      if (created) URL.revokeObjectURL(created);
    };
  }, [paper, onFetchDrivePdf]);

  const matchCount = useMemo(() => {
    const q = searchQuery.trim();
    if (!plainText || !q) return 0;
    const regex = new RegExp(escapeRegExp(q), 'gi');
    return (plainText.match(regex) || []).length;
  }, [plainText, searchQuery]);

  const renderedTextNodes = useMemo(() => {
    if (!plainText) return null;
    const q = searchQuery.trim();
    if (!q) return plainText;
    const parts = plainText.split(new RegExp(`(${escapeRegExp(q)})`, 'gi'));
    const lowerQ = q.toLowerCase();
    return parts.map((part, i) =>
      part.toLowerCase() === lowerQ ? (
        <mark
          key={i}
          className="bg-amber-200 text-slate-950 dark:bg-amber-500/40 dark:text-amber-100 rounded-[2px] px-0.5"
        >
          {part}
        </mark>
      ) : (
        <React.Fragment key={i}>{part}</React.Fragment>
      )
    );
  }, [plainText, searchQuery]);

  if (!paper) return null;

  const src = objectUrl || paper.pdfUrl;

  const handleCopyText = async () => {
    if (!plainText) return;
    try {
      await navigator.clipboard.writeText(plainText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`PDF Viewer: ${paper.title}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-[2px] p-4"
    >
      <div className="w-full max-w-5xl h-[86vh] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#151a23] shadow-2xl flex flex-col overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-b border-slate-200 dark:border-slate-800">
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              {paper.title}
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {paper.localPdfId ? `Local PDF · ${paper.localPdfName}` : 'Open Access External PDF'}
              {plainText ? ` · ${plainText.length.toLocaleString()} chars extracted` : ''}
            </p>
          </div>

          {/* Mode Toggle: PDF Preview vs Extracted Text */}
          <div
            role="tablist"
            aria-label="PDF viewer mode"
            className="inline-flex items-center rounded-md border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 p-0.5 shrink-0"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'pdf'}
              onClick={() => setMode('pdf')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                mode === 'pdf'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              PDF
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'text'}
              onClick={() => setMode('text')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                mode === 'text'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              Text
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {(paper.localPdfId || paper.pdfUrl) && (
              <button
                type="button"
                onClick={() => onDownloadPdf(paper)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium bg-emerald-700 text-white hover:bg-emerald-800 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                Download
              </button>
            )}
            {paper.pdfUrl && (
              <a
                href={paper.pdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
              >
                Open Tab
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close PDF viewer"
              className="p-1.5 rounded text-slate-400 hover:text-slate-800 dark:hover:text-slate-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {mode === 'pdf' ? (
          <div className="flex-1 bg-slate-100 dark:bg-slate-950 relative">
            {loadingDrivePdf ? (
              <div className="h-full flex flex-col items-center justify-center gap-2 text-sm text-slate-600 dark:text-slate-300">
                <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
                <span>Downloading PDF from Google Drive…</span>
              </div>
            ) : src ? (
              <iframe src={src} title={paper.title} className="w-full h-full border-0" />
            ) : (
              <div className="h-full flex items-center justify-center text-sm text-slate-500">
                No PDF preview available. Use Download or Open Tab if publisher blocks embedding.
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 flex flex-col min-h-0 bg-[#f7f8fa] dark:bg-[#0e1117]">
            {plainText && plainText.trim().length > 0 ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131822]">
                  <div className="relative flex-1 min-w-[200px] max-w-md">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search inside extracted text…"
                      aria-label="Search inside extracted PDF text"
                      className="w-full pl-8 pr-20 py-1.5 text-xs rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-slate-100 outline-none focus:border-blue-500"
                    />
                    {searchQuery.trim() && (
                      <span className="font-mono text-[10.5px] text-slate-500 dark:text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 tabular-nums">
                        {matchCount} {matchCount === 1 ? 'match' : 'matches'}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopyText()}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded text-xs font-medium border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      {copied ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copy Text
                        </>
                      )}
                    </button>
                  </div>
                </div>
                <div className="flex-1 overflow-y-auto px-6 sm:px-10 py-6">
                  <div className="max-w-3xl mx-auto rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 shadow-sm">
                    <pre className="whitespace-pre-wrap break-words font-scholar-serif text-[14.5px] leading-[1.75] text-slate-800 dark:text-slate-200 selection:bg-blue-200 dark:selection:bg-blue-900">
                      {renderedTextNodes}
                    </pre>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center p-8 text-center">
                <div className="max-w-sm space-y-3">
                  <FileText className="w-8 h-8 text-slate-400 mx-auto" />
                  <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                    No extracted text yet for this PDF.
                  </p>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Extract clean searchable plain text from the attached or open-access PDF to read, search, and copy it here.
                  </p>
                  {onExtractText && (paper.localPdfId || paper.pdfUrl) && (
                    <button
                      type="button"
                      disabled={extractingText}
                      onClick={() => void onExtractText(paper)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-medium bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-60"
                    >
                      {extractingText ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          Extracting text…
                        </>
                      ) : (
                        <>
                          <FileText className="w-3.5 h-3.5" />
                          Extract Text from PDF
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
