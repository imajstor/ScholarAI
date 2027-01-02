import React, { useMemo, useState } from 'react';
import { FileText, Link2, Loader2, Search, Sparkles, Upload, X } from 'lucide-react';
import type { Paper, TopicFolder } from '../types/scholar';
import { normalizeDoi, parseBibTeX } from '../utils/academicUtils';
import {
  enrichPaperFromDoi,
  isPlaceholderAbstract,
  isValidPdfBlob,
  readPdfWithGemini,
  searchOpenAlexByQuery,
  type DoiEnrichmentResult,
} from '../services/apiClient';

interface ImportModalProps {
  open: boolean;
  folders: TopicFolder[];
  onClose: () => void;
  onImportPapers: (entries: Omit<Paper, 'id' | 'addedAt'>[]) => void;
  onImportPdfPaper: (
    paper: Omit<Paper, 'id' | 'addedAt'>,
    file: File,
    extractedText?: string
  ) => Promise<void>;
  onImportFromDoi: (result: DoiEnrichmentResult, folderId: string, includeRefs: boolean) => void;
}

const SAMPLE_BIBTEX = `@article{hinton2015distilling,
  title = {Distilling the Knowledge in a Neural Network},
  author = {Geoffrey Hinton and Oriol Vinyals and Jeff Dean},
  journal = {arXiv Preprint},
  year = {2015},
  doi = {10.48550/arXiv.1503.02531},
  abstract = {A very simple way to improve the performance of almost any machine learning algorithm is to train many different models on the same data and then to average their predictions.}
}`;

export const ImportModal: React.FC<ImportModalProps> = ({
  open,
  folders,
  onClose,
  onImportPapers,
  onImportPdfPaper,
  onImportFromDoi,
}) => {
  const [mode, setMode] = useState<'doi' | 'bibtex' | 'pdf'>('doi');
  const [bibtexText, setBibtexText] = useState('');
  const [folderId, setFolderId] = useState(folders[0]?.id || 'folder-inbox');
  const [doiInput, setDoiInput] = useState('');
  const [doiLoading, setDoiLoading] = useState(false);
  const [doiError, setDoiError] = useState<string | null>(null);
  const [doiPreview, setDoiPreview] = useState<DoiEnrichmentResult | null>(null);
  const [includeRefs, setIncludeRefs] = useState(true);
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pdfTitle, setPdfTitle] = useState('');
  const [pdfAuthors, setPdfAuthors] = useState('');
  const [pdfYear, setPdfYear] = useState(String(new Date().getFullYear()));
  const [pdfVenue, setPdfVenue] = useState('');
  const [pdfVolume, setPdfVolume] = useState('');
  const [pdfIssue, setPdfIssue] = useState('');
  const [pdfPages, setPdfPages] = useState('');
  const [pdfDoi, setPdfDoi] = useState('');
  const [pdfAbstract, setPdfAbstract] = useState('');
  const [pdfExtractedText, setPdfExtractedText] = useState<string>('');
  const [pdfAutofillBusy, setPdfAutofillBusy] = useState<'ai' | 'doi' | 'openalex' | null>(null);
  const [pdfAutofillMessage, setPdfAutofillMessage] = useState<{ text: string; kind: 'info' | 'error' } | null>(null);
  const [openAlexMatches, setOpenAlexMatches] = useState<Omit<Paper, 'folderId' | 'addedAt'>[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const parsedPreview = useMemo(() => parseBibTeX(bibtexText), [bibtexText]);

  if (!open) return null;

  const handleBibFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setBibtexText(text);
    e.target.value = '';
  };

  const handleImportBib = (e: React.FormEvent) => {
    e.preventDefault();
    if (parsedPreview.length === 0) return;
    onImportPapers(parsedPreview.map((p) => ({ ...p, folderId })));
    setBibtexText('');
    onClose();
  };

  const handlePdfPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    const valid = await isValidPdfBlob(file);
    if (!valid) {
      setPdfFile(null);
      setPdfAutofillMessage({
        text: 'This file is empty, corrupted, or not a valid PDF document (missing %PDF header).',
        kind: 'error',
      });
      return;
    }
    setPdfFile(file);
    setPdfAutofillMessage(null);
    setOpenAlexMatches([]);
    setPdfExtractedText('');
    if (!pdfTitle) {
      setPdfTitle(file.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim());
    }
  };

  const applyCandidateToPdfForm = (cand: Omit<Paper, 'folderId' | 'addedAt'>, sourceLabel: string) => {
    if (cand.title) setPdfTitle(cand.title);
    if (cand.authors?.length) setPdfAuthors(cand.authors.map((a) => a.name).join(', '));
    if (cand.year) setPdfYear(String(cand.year));
    if (cand.venue) setPdfVenue(cand.venue);
    if (cand.volume) setPdfVolume(cand.volume);
    if (cand.issue) setPdfIssue(cand.issue);
    if (cand.pages) setPdfPages(cand.pages);
    if (cand.doi) setPdfDoi(cand.doi);
    if (cand.abstract && !isPlaceholderAbstract(cand.abstract)) {
      setPdfAbstract(cand.abstract);
    }
    setOpenAlexMatches([]);
    setPdfAutofillMessage({
      text: `Fields populated from ${sourceLabel}. Review or edit any field before saving.`,
      kind: 'info',
    });
  };

  const handleExtractPdfMetadata = async () => {
    if (!pdfFile) return;
    setPdfAutofillBusy('ai');
    setPdfAutofillMessage(null);
    setOpenAlexMatches([]);
    try {
      const result = await readPdfWithGemini({ file: pdfFile, fileName: pdfFile.name });
      const m = result.metadata;
      if (m.title) setPdfTitle(m.title);
      if (m.authors?.length) setPdfAuthors(m.authors.join(', '));
      if (m.year) setPdfYear(String(m.year));
      if (m.venue) setPdfVenue(m.venue);
      if (m.volume) setPdfVolume(m.volume);
      if (m.issue) setPdfIssue(m.issue);
      if (m.pages) setPdfPages(m.pages);
      if (m.doi) setPdfDoi(normalizeDoi(m.doi) || m.doi);
      if (m.abstract) setPdfAbstract(m.abstract);
      if (result.plainText) setPdfExtractedText(result.plainText);
      setPdfAutofillMessage({
        text: `Extracted metadata & ${result.plainText.length.toLocaleString()} chars of searchable text from PDF (${result.model}).`,
        kind: 'info',
      });
    } catch (err: unknown) {
      setPdfAutofillMessage({
        text: err instanceof Error ? err.message : 'Could not extract metadata from PDF.',
        kind: 'error',
      });
    } finally {
      setPdfAutofillBusy(null);
    }
  };

  const handleAutofillPdfFromDoi = async () => {
    const raw = pdfDoi.trim();
    if (!raw) {
      setPdfAutofillMessage({ text: 'Enter a DOI or https://doi.org/... link first.', kind: 'error' });
      return;
    }
    setPdfAutofillBusy('doi');
    setPdfAutofillMessage(null);
    setOpenAlexMatches([]);
    try {
      const result = await enrichPaperFromDoi(raw, 5);
      applyCandidateToPdfForm(result.paper, result.sourcesUsed.join(' + ') || 'DOI');
    } catch (err: unknown) {
      setPdfAutofillMessage({
        text: err instanceof Error ? err.message : 'Could not fetch metadata from DOI.',
        kind: 'error',
      });
    } finally {
      setPdfAutofillBusy(null);
    }
  };

  const handleAutofillPdfFromOpenAlex = async () => {
    const query = pdfDoi.trim() || pdfTitle.trim() || pdfFile?.name.replace(/\.pdf$/i, '') || '';
    if (!query) {
      setPdfAutofillMessage({ text: 'Enter a title or DOI to search OpenAlex.', kind: 'error' });
      return;
    }
    setPdfAutofillBusy('openalex');
    setPdfAutofillMessage(null);
    setOpenAlexMatches([]);
    try {
      const matches = await searchOpenAlexByQuery(query);
      if (matches.length === 0) {
        setPdfAutofillMessage({ text: 'No matching OpenAlex records found.', kind: 'error' });
      } else if (matches.length === 1) {
        applyCandidateToPdfForm(matches[0], 'OpenAlex');
      } else {
        setOpenAlexMatches(matches.slice(0, 5));
        setPdfAutofillMessage({
          text: `Found ${matches.length} matches on OpenAlex — pick one to autofill.`,
          kind: 'info',
        });
      }
    } catch (err: unknown) {
      setPdfAutofillMessage({
        text: err instanceof Error ? err.message : 'OpenAlex lookup failed.',
        kind: 'error',
      });
    } finally {
      setPdfAutofillBusy(null);
    }
  };

  const resetPdfForm = () => {
    setPdfFile(null);
    setPdfTitle('');
    setPdfAuthors('');
    setPdfYear(String(new Date().getFullYear()));
    setPdfVenue('');
    setPdfVolume('');
    setPdfIssue('');
    setPdfPages('');
    setPdfDoi('');
    setPdfAbstract('');
    setPdfExtractedText('');
    setPdfAutofillMessage(null);
    setOpenAlexMatches([]);
  };

  const handleImportPdf = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pdfFile || !pdfTitle.trim()) return;
    setSubmitting(true);
    try {
      const authors = (pdfAuthors || 'Unknown Author')
        .split(/,|;|\band\b/i)
        .map((n) => ({ name: n.trim() }))
        .filter((a) => a.name);
      await onImportPdfPaper(
        {
          title: pdfTitle.trim(),
          authors: authors.length ? authors : [{ name: 'Unknown Author' }],
          year: parseInt(pdfYear, 10) || new Date().getFullYear(),
          venue: pdfVenue.trim() || 'Uploaded Local PDF',
          volume: pdfVolume.trim() || undefined,
          issue: pdfIssue.trim() || undefined,
          pages: pdfPages.trim() || undefined,
          doi: normalizeDoi(pdfDoi),
          abstract:
            pdfAbstract.trim() ||
            'Local PDF attached. Use Scan & Summarize to extract structured findings directly from the document.',
          citationCount: 0,
          source: 'pdf',
          folderId,
          tags: ['Uploaded PDF'],
        },
        pdfFile,
        pdfExtractedText || undefined
      );
      resetPdfForm();
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const handleLookupDoi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!doiInput.trim()) return;
    setDoiLoading(true);
    setDoiError(null);
    setDoiPreview(null);
    try {
      const result = await enrichPaperFromDoi(doiInput.trim(), 15);
      setDoiPreview(result);
    } catch (err: unknown) {
      setDoiError(err instanceof Error ? err.message : 'Could not fetch DOI metadata.');
    } finally {
      setDoiLoading(false);
    }
  };

  const handleConfirmDoiImport = () => {
    if (!doiPreview) return;
    onImportFromDoi(doiPreview, folderId, includeRefs);
    setDoiInput('');
    setDoiPreview(null);
    setDoiError(null);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 backdrop-blur-[2px] p-4"
    >
      <div className="w-full max-w-xl rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#151a23] shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 id="import-modal-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Import from DOI, BibTeX or PDF
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close import modal"
            className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pt-4 flex items-center gap-2 border-b border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setMode('doi')}
            className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors ${
              mode === 'doi'
                ? 'border-blue-600 text-blue-700 dark:text-blue-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            From DOI Link
          </button>
          <button
            type="button"
            onClick={() => setMode('bibtex')}
            className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors ${
              mode === 'bibtex'
                ? 'border-blue-600 text-blue-700 dark:text-blue-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            Paste / Upload BibTeX
          </button>
          <button
            type="button"
            onClick={() => setMode('pdf')}
            className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors ${
              mode === 'pdf'
                ? 'border-blue-600 text-blue-700 dark:text-blue-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            Upload Local PDF
          </button>
        </div>

        {mode === 'doi' ? (
          <div className="p-5 space-y-4">
            <form onSubmit={handleLookupDoi} className="flex items-center gap-2">
              <div className="relative flex-1">
                <Link2 className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={doiInput}
                  onChange={(e) => setDoiInput(e.target.value)}
                  aria-label="DOI or DOI link"
                  placeholder="https://doi.org/10.1038/s41586-021-03819-2"
                  className="w-full pl-8 pr-3 py-2 font-mono text-xs rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 outline-none focus:border-blue-500"
                />
              </div>
              <button
                type="submit"
                disabled={doiLoading || !doiInput.trim()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded text-xs font-medium bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
              >
                {doiLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {doiLoading ? 'Fetching…' : 'Fetch Metadata'}
              </button>
            </form>

            {doiError && (
              <p className="text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 rounded p-2.5">
                {doiError}
              </p>
            )}

            {doiPreview ? (
              <div className="space-y-3 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/60 p-4">
                <div className="space-y-1">
                  <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    {doiPreview.sourcesUsed.join(' + ')} · DOI: {doiPreview.doi}
                  </p>
                  <h3 className="font-scholar-serif text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                    {doiPreview.paper.title}
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    {doiPreview.paper.authors.slice(0, 6).map((a) => a.name).join(', ')}
                    {doiPreview.paper.authors.length > 6 ? ' et al.' : ''} · {doiPreview.paper.year}
                  </p>
                </div>

                <p className="text-xs font-scholar-serif text-slate-700 dark:text-slate-300 line-clamp-4 leading-relaxed">
                  {doiPreview.paper.abstract}
                </p>

                <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeRefs}
                    onChange={(e) => setIncludeRefs(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  <span>
                    Save <strong className="font-mono tabular-nums">{doiPreview.references.length}</strong> referenced works under <strong>Cites</strong> (no new papers auto-imported)
                  </span>
                </label>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                    Target folder:
                    <select
                      value={folderId}
                      onChange={(e) => setFolderId(e.target.value)}
                      className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-xs"
                    >
                      {folders.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={onClose}
                      className="px-3 py-1.5 rounded text-xs font-medium text-slate-600 hover:bg-slate-200/70 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmDoiImport}
                      className="px-4 py-1.5 rounded text-xs font-medium bg-blue-700 text-white hover:bg-blue-800"
                    >
                      Add to Library
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Paste any DOI or <span className="font-mono">https://doi.org/...</span> URL to automatically retrieve the title, authors, abstract, open-access PDF link, and referenced works from OpenAlex, Crossref, and Europe PMC.
              </p>
            )}
          </div>
        ) : mode === 'bibtex' ? (
          <form onSubmit={handleImportBib} className="p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300">
                  <Upload className="w-3.5 h-3.5" />
                  Load .bib file
                  <input type="file" accept=".bib,.txt" onChange={handleBibFile} className="hidden" />
                </label>
                <button
                  type="button"
                  onClick={() => setBibtexText(SAMPLE_BIBTEX)}
                  className="text-blue-700 dark:text-blue-400 hover:underline"
                >
                  Insert sample
                </button>
              </div>
              <span className="font-mono text-slate-500 tabular-nums">
                {parsedPreview.length} valid entr{parsedPreview.length === 1 ? 'y' : 'ies'}
              </span>
            </div>

            <textarea
              rows={7}
              value={bibtexText}
              onChange={(e) => setBibtexText(e.target.value)}
              aria-label="BibTeX content"
              placeholder="@article{key, title = {...}, author = {...}, year = {2025}}"
              className="w-full p-3 font-mono text-xs rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 outline-none focus:border-blue-500"
            />

            <div className="flex items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                Target folder:
                <select
                  value={folderId}
                  onChange={(e) => setFolderId(e.target.value)}
                  className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 text-xs"
                >
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </label>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-1.5 rounded text-xs font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={parsedPreview.length === 0}
                  className="px-4 py-1.5 rounded text-xs font-medium bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  Import {parsedPreview.length || ''} Paper{parsedPreview.length === 1 ? '' : 's'}
                </button>
              </div>
            </div>
          </form>
        ) : (
          <form onSubmit={handleImportPdf} className="p-5 space-y-3 max-h-[76vh] overflow-y-auto">
            <label className="flex items-center justify-center gap-2 py-4 px-4 rounded-md border border-dashed border-slate-300 dark:border-slate-700 hover:border-blue-500 cursor-pointer text-xs text-slate-600 dark:text-slate-300 bg-slate-50/70 dark:bg-slate-900/60">
              <FileText className="w-4 h-4 text-blue-600" />
              <span>
                {pdfFile
                  ? `${pdfFile.name} (${(pdfFile.size / 1024).toFixed(0)} KB)`
                  : 'Select a local PDF file (stored in IndexedDB)'}
              </span>
              <input type="file" accept="application/pdf,.pdf" onChange={handlePdfPick} className="hidden" />
            </label>

            {/* 3-source Autofill bar */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={!pdfFile || Boolean(pdfAutofillBusy)}
                onClick={() => void handleExtractPdfMetadata()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-[11.5px] font-medium border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-200 hover:bg-blue-100 disabled:opacity-45"
              >
                {pdfAutofillBusy === 'ai' ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Sparkles className="w-3 h-3" />
                )}
                Extract from PDF (AI)
              </button>
              <button
                type="button"
                disabled={!pdfDoi.trim() || Boolean(pdfAutofillBusy)}
                onClick={() => void handleAutofillPdfFromDoi()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-[11.5px] font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45"
              >
                {pdfAutofillBusy === 'doi' ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Link2 className="w-3 h-3" />
                )}
                Fetch from DOI
              </button>
              <button
                type="button"
                disabled={Boolean(pdfAutofillBusy) || (!pdfTitle.trim() && !pdfDoi.trim() && !pdfFile)}
                onClick={() => void handleAutofillPdfFromOpenAlex()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded text-[11.5px] font-medium border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-45"
              >
                {pdfAutofillBusy === 'openalex' ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Search className="w-3 h-3" />
                )}
                Search OpenAlex
              </button>
            </div>

            {pdfAutofillMessage && (
              <p
                className={`text-[11.5px] px-2.5 py-1.5 rounded border ${
                  pdfAutofillMessage.kind === 'error'
                    ? 'bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-950/40 dark:text-rose-200 dark:border-rose-900'
                    : 'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-200 dark:border-emerald-900'
                }`}
              >
                {pdfAutofillMessage.text}
              </p>
            )}

            {openAlexMatches.length > 0 && (
              <div className="rounded border border-slate-200 dark:border-slate-700 divide-y divide-slate-100 dark:divide-slate-800 bg-slate-50 dark:bg-slate-900 max-h-40 overflow-y-auto">
                {openAlexMatches.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => applyCandidateToPdfForm(m, 'OpenAlex')}
                    className="w-full text-left px-3 py-2 hover:bg-blue-50 dark:hover:bg-blue-950/40 transition-colors"
                  >
                    <p className="text-xs font-medium text-slate-900 dark:text-slate-100 line-clamp-1">
                      {m.title}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {m.authors.slice(0, 3).map((a) => a.name).join(', ')} · {m.year}
                      {m.doi ? ` · ${m.doi}` : ''}
                    </p>
                  </button>
                ))}
              </div>
            )}

            <div>
              <label htmlFor="pdf-title" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Title *
              </label>
              <input
                id="pdf-title"
                required
                value={pdfTitle}
                onChange={(e) => setPdfTitle(e.target.value)}
                className="w-full px-3 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 outline-none focus:border-blue-500"
              />
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div className="col-span-2">
                <label htmlFor="pdf-authors" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Authors (comma-separated)
                </label>
                <input
                  id="pdf-authors"
                  value={pdfAuthors}
                  onChange={(e) => setPdfAuthors(e.target.value)}
                  placeholder="Jane Doe, John Smith"
                  className="w-full px-3 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label htmlFor="pdf-year" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Year
                </label>
                <input
                  id="pdf-year"
                  type="number"
                  value={pdfYear}
                  onChange={(e) => setPdfYear(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="pdf-venue" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Journal / Venue
                </label>
                <input
                  id="pdf-venue"
                  value={pdfVenue}
                  onChange={(e) => setPdfVenue(e.target.value)}
                  placeholder="Nature, IEEE, arXiv…"
                  className="w-full px-3 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label htmlFor="pdf-doi" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  DOI / Link
                </label>
                <input
                  id="pdf-doi"
                  value={pdfDoi}
                  onChange={(e) => setPdfDoi(e.target.value)}
                  placeholder="10.xxxx/... or https://doi.org/..."
                  className="w-full px-3 py-1.5 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-4 gap-2">
              <div>
                <label htmlFor="pdf-volume" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Vol
                </label>
                <input
                  id="pdf-volume"
                  value={pdfVolume}
                  onChange={(e) => setPdfVolume(e.target.value)}
                  className="w-full px-2 py-1.5 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label htmlFor="pdf-issue" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Issue
                </label>
                <input
                  id="pdf-issue"
                  value={pdfIssue}
                  onChange={(e) => setPdfIssue(e.target.value)}
                  className="w-full px-2 py-1.5 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label htmlFor="pdf-pages" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Pages
                </label>
                <input
                  id="pdf-pages"
                  value={pdfPages}
                  onChange={(e) => setPdfPages(e.target.value)}
                  placeholder="1-12"
                  className="w-full px-2 py-1.5 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label htmlFor="pdf-folder" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Folder
                </label>
                <select
                  id="pdf-folder"
                  value={folderId}
                  onChange={(e) => setFolderId(e.target.value)}
                  className="w-full px-2 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 outline-none"
                >
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="pdf-abstract" className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                Abstract
              </label>
              <textarea
                id="pdf-abstract"
                rows={3}
                value={pdfAbstract}
                onChange={(e) => setPdfAbstract(e.target.value)}
                className="w-full px-3 py-1.5 text-xs rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 outline-none focus:border-blue-500"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 rounded text-xs font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!pdfFile || !pdfTitle.trim() || submitting}
                className="px-4 py-1.5 rounded text-xs font-medium bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-50"
              >
                {submitting ? 'Saving PDF…' : 'Add PDF Paper'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
