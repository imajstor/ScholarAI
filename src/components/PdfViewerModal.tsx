import React, { useEffect, useState } from 'react';
import { Download, ExternalLink, X } from 'lucide-react';
import type { Paper } from '../types/scholar';
import { getPdfBlob } from '../services/storage';

interface PdfViewerModalProps {
  paper: Paper | null;
  onClose: () => void;
  onDownloadPdf: (paper: Paper) => Promise<void>;
}

export const PdfViewerModal: React.FC<PdfViewerModalProps> = ({
  paper,
  onClose,
  onDownloadPdf,
}) => {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);

  useEffect(() => {
    let created: string | null = null;
    if (paper?.localPdfId) {
      getPdfBlob(paper.localPdfId).then((res) => {
        if (res) {
          created = URL.createObjectURL(res.blob);
          setObjectUrl(created);
        }
      });
    } else {
      setObjectUrl(null);
    }
    return () => {
      if (created) URL.revokeObjectURL(created);
    };
  }, [paper]);

  if (!paper) return null;

  const src = objectUrl || paper.pdfUrl;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`PDF Viewer: ${paper.title}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 backdrop-blur-[2px] p-4"
    >
      <div className="w-full max-w-5xl h-[86vh] rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#151a23] shadow-2xl flex flex-col overflow-hidden">
        <div className="flex items-center justify-between gap-4 px-5 py-3 border-b border-slate-200 dark:border-slate-800">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              {paper.title}
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {paper.localPdfId ? `Local PDF · ${paper.localPdfName}` : 'Open Access External PDF'}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onDownloadPdf(paper)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-medium bg-emerald-700 text-white hover:bg-emerald-800 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Download
            </button>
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
        <div className="flex-1 bg-slate-100 dark:bg-slate-950 relative">
          {src ? (
            <iframe
              src={src}
              title={paper.title}
              className="w-full h-full border-0"
            />
          ) : (
            <div className="h-full flex items-center justify-center text-sm text-slate-500">
              No PDF preview available. Use Download or Open Tab if publisher blocks embedding.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
