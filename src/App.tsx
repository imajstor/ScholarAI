import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  Cloud,
  FileText,
  HardDrive,
  Moon,
  Network,
  PanelLeft,
  PanelLeftClose,
  RefreshCw,
  Search,
  Settings,
  Sparkles,
  Sun,
  Upload,
  X,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type {
  AppSettings,
  BibliographyStyle,
  CrawlConfig,
  CrawlProgress,
  ExtractedReference,
  GraphEdge,
  Paper,
  SearchSource,
  TopicFolder,
  WorkspaceTab,
} from './types/scholar';
import {
  INBOX_FOLDER,
  deletePdfBlob,
  deletePdfText,
  getAllPdfBlobs,
  getAllPdfTexts,
  getPdfBlob,
  loadSettings,
  loadWorkspaceState,
  savePdfBlob,
  savePdfText,
  saveSettings,
  saveWorkspaceState,
} from './services/storage';
import {
  downloadOaPdfBlob,
  downloadSinglePdf,
  enrichPaperFromDoi,
  exportDatabaseArchiveZip,
  extractReferencesFromPdf,
  fetchAbstractFromDoi,
  fetchCrossrefReferences,
  fetchOpenAlexReferences,
  fetchSemanticScholarReferences,
  importDatabaseArchiveZip,
  isPlaceholderAbstract,
  isValidPdfBlob,
  readPdfWithGemini,
  refreshCitedByForPaper,
  requestGeminiCategorization,
  requestGeminiSummary,
  type DoiEnrichmentResult,
} from './services/apiClient';
import {
  candidateToExtractedReference,
  categorizePaperFallback,
  dedupeById,
  formatPdfFilename,
  mergeExtractedReferences,
  normalizeDoi,
} from './utils/academicUtils';
import {
  clearAccessToken,
  getAccessToken,
  initAuth,
  signInWithGoogle,
  signOutUser,
} from './services/firebase';
import {
  DriveAuthError,
  deleteDriveFile,
  downloadPdfFromDrive,
  downloadTextFromDrive,
  loadDriveWorkspace,
  renameDriveFile,
  resetDriveSessionCache,
  saveDriveLibrary,
  uploadCompanionTextToDrive,
  uploadPdfToDrive,
  uploadTextToDrive,
} from './services/googleDriveSync';
import {
  buildFileIndex,
  buildUniquePaperBaseNames,
  formatPaperAssetBaseName,
  formatPaperMetadataText,
  formatPaperNotesText,
  formatPaperSummaryText,
  isRemoteNewer,
  mergePapersWithDriveAndLocal,
  type DriveFileRef,
  type DriveTextRef,
} from './utils/driveSyncUtils';
import { AccountMenu } from './components/AccountMenu';
import { Sidebar } from './components/Sidebar';
import { SearchView } from './components/SearchView';
import { LibraryView } from './components/LibraryView';
import { KnowledgeGraphView } from './components/KnowledgeGraphView';
import { BibliographyView } from './components/BibliographyView';
import {
  SettingsModal,
  type BatchSummarizeState,
  type RefreshCitedByState,
  type ReorganizeProgressState,
} from './components/SettingsModal';
import { ImportModal } from './components/ImportModal';
import { CrawlModal } from './components/CrawlModal';
import { PdfViewerModal } from './components/PdfViewerModal';
import { NotesReportModal } from './components/NotesReportModal';
import { SummaryReportModal } from './components/SummaryReportModal';

const FOLDER_PALETTE = ['#2563EB', '#0F766E', '#B45309', '#7C3AED', '#BE123C', '#475569'];

const INITIAL_CRAWL_PROGRESS: CrawlProgress = {
  running: false,
  currentHop: 0,
  totalHops: 1,
  processedSeeds: 0,
  totalSeeds: 0,
  addedPapers: 0,
  addedEdges: 0,
  statusMessage: '',
  logs: [],
};

const NAV_TABS: { id: WorkspaceTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'search', label: 'Search', icon: Search },
  { id: 'library', label: 'Library & Reader', icon: BookOpen },
  { id: 'graph', label: 'Knowledge Graph', icon: Network },
  { id: 'bibliography', label: 'Bibliography', icon: FileText },
];

const INITIAL_BATCH_STATE: BatchSummarizeState = {
  running: false,
  processed: 0,
  total: 0,
  currentTitle: '',
  succeeded: 0,
  failed: 0,
  error: null,
};

const INITIAL_CITED_BY_STATE: RefreshCitedByState = {
  running: false,
  processed: 0,
  total: 0,
  currentTitle: '',
  updatedPapers: 0,
  newLinks: 0,
  failed: 0,
  error: null,
};

export default function App() {
  const [hydrated, setHydrated] = useState(false);
  const [papers, setPapers] = useState<Paper[]>([]);
  const [folders, setFolders] = useState<TopicFolder[]>([INBOX_FOLDER]);
  const [edges, setEdges] = useState<GraphEdge[]>([]);
  const [pdfTexts, setPdfTexts] = useState<Record<string, string>>({});
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('library');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [selectedFolderId, setSelectedFolderId] = useState<string | 'all'>('all');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [libraryFilter, setLibraryFilter] = useState<'all' | 'summarized' | 'new'>('all');
  const [selectedPaperId, setSelectedPaperId] = useState<string | null>(null);
  const [graphFocusPaperId, setGraphFocusPaperId] = useState<string | null>(null);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [notesReportOpen, setNotesReportOpen] = useState(false);
  const [summaryReportOpen, setSummaryReportOpen] = useState(false);
  const [includePdfsInBackup, setIncludePdfsInBackup] = useState(true);
  const [batchState, setBatchState] = useState<BatchSummarizeState>(INITIAL_BATCH_STATE);
  const [citedByState, setCitedByState] = useState<RefreshCitedByState>(INITIAL_CITED_BY_STATE);
  const [crawlSeedId, setCrawlSeedId] = useState<string | null>(null);
  const [crawlProgress, setCrawlProgress] = useState<CrawlProgress>(INITIAL_CRAWL_PROGRESS);
  const [viewerPaper, setViewerPaper] = useState<Paper | null>(null);
  const [viewerMode, setViewerMode] = useState<'pdf' | 'text'>('pdf');

  const [summarizingId, setSummarizingId] = useState<string | null>(null);
  const [fetchingDoiId, setFetchingDoiId] = useState<string | null>(null);
  const [fetchingAbstractId, setFetchingAbstractId] = useState<string | null>(null);
  const [extractingRefsId, setExtractingRefsId] = useState<string | null>(null);
  const [extractingTextId, setExtractingTextId] = useState<string | null>(null);
  const [pendingAuthorSearch, setPendingAuthorSearch] = useState<{ text: string; nonce: number } | null>(null);
  const [summarizeError, setSummarizeError] = useState<string | null>(null);
  const [zipProgress, setZipProgress] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; kind: 'info' | 'error' } | null>(null);

  const [authReady, setAuthReady] = useState(false);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [driveAccessToken, setDriveAccessToken] = useState<string | null>(null);
  const [rememberedUserEmail, setRememberedUserEmail] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [driveHydrated, setDriveHydrated] = useState(false);
  const [driveSyncing, setDriveSyncing] = useState(false);
  const [driveNeedsReconnect, setDriveNeedsReconnect] = useState(false);
  const [driveStatusMsg, setDriveStatusMsg] = useState<string | null>(null);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [needsInitialUpload, setNeedsInitialUpload] = useState(false);
  const [uploadBannerDismissed, setUploadBannerDismissed] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [driveAssetCounts, setDriveAssetCounts] = useState<{
    pdfs: number;
    texts: number;
    metadata: number;
    summary: number;
    notes: number;
  }>({
    pdfs: 0,
    texts: 0,
    metadata: 0,
    summary: 0,
    notes: 0,
  });
  const [reorganizeState, setReorganizeState] = useState<ReorganizeProgressState>({
    running: false,
    processed: 0,
    total: 0,
    currentTitle: '',
    renamedPdfs: 0,
    syncedFiles: 0,
  });
  const [confirmDialog, setConfirmDialog] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    destructive?: boolean;
    onConfirm: () => void | Promise<void>;
  } | null>(null);

  const drivePdfFilesRef = useRef<Record<string, DriveFileRef>>({});
  const driveTextFilesRef = useRef<Record<string, DriveTextRef>>({});
  const driveMetadataFilesRef = useRef<Record<string, DriveTextRef>>({});
  const driveSummaryFilesRef = useRef<Record<string, DriveTextRef>>({});
  const driveNotesFilesRef = useRef<Record<string, DriveTextRef>>({});
  const companionSyncTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const driveSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const skipNextDriveSaveRef = useRef(false);
  const skipNextPrefsDriveSaveRef = useRef(false);
  const hasDriveDataRef = useRef(false);

  const latestStateRef = useRef({
    papers,
    folders,
    edges,
    settings,
    pdfTexts,
  });
  useEffect(() => {
    latestStateRef.current = { papers, folders, edges, settings, pdfTexts };
  }, [papers, folders, edges, settings, pdfTexts]);

  const crawlAbortRef = useRef<AbortController | null>(null);
  const batchAbortRef = useRef<AbortController | null>(null);
  const citedByAbortRef = useRef<AbortController | null>(null);
  const fetchDoiRef = useRef<
    ((paper: Paper, options?: { silent?: boolean; onlyCitedBy?: boolean }) => Promise<void>) | null
  >(null);
  const backupInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = useCallback((message: string, kind: 'info' | 'error' = 'info') => {
    setToast({ message, kind });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 3600);
  }, []);

  const refreshDriveAssetCounts = useCallback(() => {
    setDriveAssetCounts({
      pdfs: Object.keys(drivePdfFilesRef.current).length,
      texts: Object.keys(driveTextFilesRef.current).length,
      metadata: Object.keys(driveMetadataFilesRef.current).length,
      summary: Object.keys(driveSummaryFilesRef.current).length,
      notes: Object.keys(driveNotesFilesRef.current).length,
    });
  }, []);

  const handleDriveAuthFailure = useCallback((err?: unknown) => {
    if (err instanceof DriveAuthError) {
      clearAccessToken();
      setDriveAccessToken(null);
      setDriveNeedsReconnect(true);
      setDriveError('Google Drive session expired. Reconnect to resume syncing.');
      setDriveStatusMsg(null);
    }
  }, []);

  const flushDriveLibrarySave = useCallback(async () => {
    const token = getAccessToken();
    if (!token) return;
    const {
      papers: curPapers,
      folders: curFolders,
      edges: curEdges,
      settings: curSettings,
      pdfTexts: curTexts,
    } = latestStateRef.current;
    try {
      setDriveSyncing(true);
      const baseNames = buildUniquePaperBaseNames(curPapers);
      const fileIndex = buildFileIndex(
        curPapers,
        baseNames,
        curTexts,
        drivePdfFilesRef.current,
        driveTextFilesRef.current
      );
      const saved = await saveDriveLibrary(
        token,
        curPapers,
        curFolders,
        curEdges,
        curSettings,
        drivePdfFilesRef.current,
        driveTextFilesRef.current,
        new Date().toISOString(),
        {
          metadataFiles: driveMetadataFilesRef.current,
          summaryFiles: driveSummaryFilesRef.current,
          notesFiles: driveNotesFilesRef.current,
          fileIndex,
        }
      );
      hasDriveDataRef.current = curPapers.length > 0 || curFolders.length > 0;
      setLastSyncedAt(saved.updatedAt);
      setDriveError(null);
      setDriveStatusMsg(null);
      setDriveNeedsReconnect(false);
    } catch (err) {
      if (err instanceof DriveAuthError) {
        handleDriveAuthFailure(err);
      } else {
        setDriveError(err instanceof Error ? err.message : 'Google Drive sync failed.');
      }
    } finally {
      setDriveSyncing(false);
    }
  }, [handleDriveAuthFailure]);

  const scheduleDriveSave = useCallback(() => {
    if (!driveHydrated || needsInitialUpload || !getAccessToken()) return;
    if (driveSaveTimerRef.current) clearTimeout(driveSaveTimerRef.current);
    driveSaveTimerRef.current = setTimeout(() => {
      driveSaveTimerRef.current = null;
      void flushDriveLibrarySave();
    }, 1500);
  }, [driveHydrated, needsInitialUpload, flushDriveLibrarySave]);

  const uploadPdfToDriveBg = useCallback(
    async (localPdfId: string, paperId: string, blob: Blob, filename: string) => {
      const token = getAccessToken();
      if (!token || needsInitialUpload) return;
      try {
        const existing = drivePdfFilesRef.current[localPdfId];
        const ref = await uploadPdfToDrive(token, localPdfId, paperId, blob, filename, existing?.driveFileId);
        drivePdfFilesRef.current[localPdfId] = ref;
        refreshDriveAssetCounts();
        scheduleDriveSave();
      } catch (err) {
        if (err instanceof DriveAuthError) {
          handleDriveAuthFailure(err);
        }
      }
    },
    [needsInitialUpload, refreshDriveAssetCounts, scheduleDriveSave, handleDriveAuthFailure]
  );

  const uploadTextToDriveBg = useCallback(
    async (paperId: string, text: string) => {
      const token = getAccessToken();
      if (!token || needsInitialUpload || !text.trim()) return;
      try {
        const { papers: curPapers } = latestStateRef.current;
        const baseNames = buildUniquePaperBaseNames(curPapers);
        const paper = curPapers.find((p) => p.id === paperId);
        const baseName =
          baseNames.get(paperId) || formatPaperAssetBaseName(paper?.title || paperId, paper?.year);
        const filename = `${baseName}.txt`;
        const existing = driveTextFilesRef.current[paperId];
        const ref = await uploadTextToDrive(token, paperId, text, filename, existing?.driveFileId);
        driveTextFilesRef.current[paperId] = ref;
        refreshDriveAssetCounts();
        scheduleDriveSave();
      } catch (err) {
        if (err instanceof DriveAuthError) {
          handleDriveAuthFailure(err);
        }
      }
    },
    [needsInitialUpload, refreshDriveAssetCounts, scheduleDriveSave, handleDriveAuthFailure]
  );

  const syncCompanionTextsForPaper = useCallback(
    async (paper: Paper, opts: { metadata?: boolean; summary?: boolean; notes?: boolean }) => {
      const token = getAccessToken();
      if (!token || needsInitialUpload) return;
      const { papers: curPapers, folders: curFolders, pdfTexts: curTexts } = latestStateRef.current;
      const baseNames = buildUniquePaperBaseNames(curPapers);
      const baseName = baseNames.get(paper.id) || formatPaperAssetBaseName(paper.title, paper.year);
      const filename = `${baseName}.txt`;
      const links = buildFileIndex([paper], new Map([[paper.id, baseName]]), curTexts)[paper.id];

      try {
        let changed = false;
        if (opts.metadata) {
          const metaTxt = formatPaperMetadataText(paper, curFolders, links);
          const existing = driveMetadataFilesRef.current[paper.id];
          driveMetadataFilesRef.current[paper.id] = await uploadCompanionTextToDrive(
            token,
            'metadata',
            paper.id,
            metaTxt,
            filename,
            existing?.driveFileId
          );
          changed = true;
        }
        if (opts.summary) {
          const sumTxt = formatPaperSummaryText(paper);
          if (sumTxt) {
            const existing = driveSummaryFilesRef.current[paper.id];
            driveSummaryFilesRef.current[paper.id] = await uploadCompanionTextToDrive(
              token,
              'summary',
              paper.id,
              sumTxt,
              filename,
              existing?.driveFileId
            );
            changed = true;
          }
        }
        if (opts.notes) {
          const notesTxt = formatPaperNotesText(paper);
          if (notesTxt) {
            const existing = driveNotesFilesRef.current[paper.id];
            driveNotesFilesRef.current[paper.id] = await uploadCompanionTextToDrive(
              token,
              'notes',
              paper.id,
              notesTxt,
              filename,
              existing?.driveFileId
            );
            changed = true;
          } else if (driveNotesFilesRef.current[paper.id]) {
            const stale = driveNotesFilesRef.current[paper.id];
            delete driveNotesFilesRef.current[paper.id];
            void deleteDriveFile(token, stale.driveFileId).catch(() => {});
            changed = true;
          }
        }
        if (changed) {
          refreshDriveAssetCounts();
          scheduleDriveSave();
        }
      } catch (err) {
        if (err instanceof DriveAuthError) {
          handleDriveAuthFailure(err);
        }
      }
    },
    [needsInitialUpload, refreshDriveAssetCounts, scheduleDriveSave, handleDriveAuthFailure]
  );

  const scheduleCompanionSync = useCallback(
    (paper: Paper, opts: { metadata?: boolean; summary?: boolean; notes?: boolean }) => {
      if (!getAccessToken() || needsInitialUpload) return;
      const prev = companionSyncTimersRef.current.get(paper.id);
      if (prev) clearTimeout(prev);
      companionSyncTimersRef.current.set(
        paper.id,
        setTimeout(() => {
          companionSyncTimersRef.current.delete(paper.id);
          void syncCompanionTextsForPaper(paper, opts);
        }, 1600)
      );
    },
    [needsInitialUpload, syncCompanionTextsForPaper]
  );

  const hydrateDriveWorkspace = useCallback(
    async (accessToken: string) => {
      setDriveHydrated(false);
      setDriveSyncing(true);
      setDriveError(null);
      setDriveStatusMsg('Checking My Drive / ScholarGraph…');
      try {
        const local = await loadWorkspaceState();
        const localTexts = await getAllPdfTexts();
        const loaded = await loadDriveWorkspace(accessToken);

        if (loaded.hasDriveData && loaded.manifest) {
          hasDriveDataRef.current = true;
          drivePdfFilesRef.current = { ...loaded.manifest.pdfFiles };
          driveTextFilesRef.current = { ...loaded.manifest.textFiles };
          driveMetadataFilesRef.current = { ...loaded.manifest.metadataFiles };
          driveSummaryFilesRef.current = { ...loaded.manifest.summaryFiles };
          driveNotesFilesRef.current = { ...loaded.manifest.notesFiles };
          refreshDriveAssetCounts();

          const mergedPapers = mergePapersWithDriveAndLocal(
            loaded.manifest.papers,
            local.papers,
            drivePdfFilesRef.current
          );
          const mergedFolders =
            loaded.manifest.folders.length > 0 ? loaded.manifest.folders : [INBOX_FOLDER];

          skipNextDriveSaveRef.current = true;
          setFolders(mergedFolders);
          setPapers(mergedPapers);
          setEdges(loaded.manifest.edges);
          setSelectedPaperId(mergedPapers[0]?.id || null);
          setGraphFocusPaperId(mergedPapers[0]?.id || null);
          setPdfTexts(localTexts);

          if (loaded.manifest.preferences) {
            skipNextPrefsDriveSaveRef.current = true;
            setSettings((prev) => ({
              ...prev,
              ...loaded.manifest!.preferences,
              demoMode: false,
              apiKeys: prev.apiKeys,
            }));
          }

          await saveWorkspaceState(mergedPapers, mergedFolders, loaded.manifest.edges);
          setNeedsInitialUpload(false);
          setLastSyncedAt(loaded.manifest.updatedAt || new Date().toISOString());
          setDriveStatusMsg(null);

          if (isRemoteNewer(local.updatedAt, loaded.manifest.updatedAt) && local.papers.length > mergedPapers.length) {
            setDriveStatusMsg('Loaded Drive library. Click Sync Drive Now if you have newer local changes.');
          }

          // Background-fetch any plain texts stored on Drive that are not yet cached in IndexedDB
          const missingTexts = Object.entries(driveTextFilesRef.current).filter(
            ([paperId]) => !localTexts[paperId]
          );
          if (missingTexts.length > 0) {
            void (async () => {
              const fetched: Record<string, string> = {};
              for (const [paperId, ref] of missingTexts.slice(0, 40)) {
                const tok = getAccessToken();
                if (!tok) break;
                try {
                  const content = await downloadTextFromDrive(tok, ref.driveFileId);
                  if (content) {
                    await savePdfText(paperId, content);
                    fetched[paperId] = content;
                  }
                } catch (err) {
                  if (err instanceof DriveAuthError) {
                    handleDriveAuthFailure(err);
                    break;
                  }
                }
              }
              if (Object.keys(fetched).length > 0) {
                setPdfTexts((prev) => ({ ...prev, ...fetched }));
              }
            })();
          }
        } else if (local.papers.length > 0) {
          hasDriveDataRef.current = false;
          drivePdfFilesRef.current = {};
          driveTextFilesRef.current = {};
          driveMetadataFilesRef.current = {};
          driveSummaryFilesRef.current = {};
          driveNotesFilesRef.current = {};
          refreshDriveAssetCounts();
          skipNextDriveSaveRef.current = true;
          setPapers(local.papers);
          setFolders(local.folders.length ? local.folders : [INBOX_FOLDER]);
          setEdges(local.edges);
          setPdfTexts(localTexts);
          setSelectedPaperId(local.papers[0]?.id || null);
          setGraphFocusPaperId(local.papers[0]?.id || null);
          setNeedsInitialUpload(true);
          setUploadBannerDismissed(false);
          setDriveStatusMsg('Local library found — ready to upload to Google Drive.');
        } else {
          hasDriveDataRef.current = false;
          drivePdfFilesRef.current = {};
          driveTextFilesRef.current = {};
          driveMetadataFilesRef.current = {};
          driveSummaryFilesRef.current = {};
          driveNotesFilesRef.current = {};
          refreshDriveAssetCounts();
          setPapers([]);
          setFolders([INBOX_FOLDER]);
          setEdges([]);
          setPdfTexts({});
          setSelectedPaperId(null);
          setGraphFocusPaperId(null);
          setNeedsInitialUpload(false);
          setDriveStatusMsg(null);
        }

        skipNextPrefsDriveSaveRef.current = true;
        setDriveHydrated(true);
        setDriveNeedsReconnect(false);
      } catch (err: unknown) {
        if (err instanceof DriveAuthError) {
          handleDriveAuthFailure(err);
        } else {
          setDriveHydrated(true);
          const msg = err instanceof Error ? err.message : 'Could not reach Google Drive.';
          setDriveError(`${msg} Working locally with IndexedDB.`);
          setDriveStatusMsg(null);
          showToast('Working offline from local IndexedDB cache.', 'error');
        }
      } finally {
        setDriveSyncing(false);
      }
    },
    [refreshDriveAssetCounts, handleDriveAuthFailure, showToast]
  );

  // Hydrate indexed PDF texts & local workspace from IndexedDB once on mount
  useEffect(() => {
    getAllPdfTexts().then((texts) => setPdfTexts(texts));
    loadWorkspaceState().then((state) => {
      setPapers((prev) => (prev.length === 0 ? state.papers : prev));
      setFolders((prev) => (prev.length <= 1 && state.folders.length > 0 ? state.folders : prev));
      setEdges((prev) => (prev.length === 0 ? state.edges : prev));
      setHydrated(true);
    });
  }, []);

  // Persist workspace to IndexedDB immediately on changes, and debounce-sync to Google Drive
  useEffect(() => {
    if (!hydrated || !authUser) return;
    void saveWorkspaceState(papers, folders, edges);

    if (!driveHydrated || needsInitialUpload || !driveAccessToken) return;
    if (skipNextDriveSaveRef.current) {
      skipNextDriveSaveRef.current = false;
      return;
    }
    scheduleDriveSave();
  }, [papers, folders, edges, hydrated, authUser, driveHydrated, needsInitialUpload, driveAccessToken, scheduleDriveSave]);

  // Persist settings locally, sync .dark class on <html>, and debounce-sync prefs to Drive
  useEffect(() => {
    saveSettings(settings);
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }

    if (!authUser || !authReady || !driveHydrated || needsInitialUpload || !driveAccessToken) return;
    if (skipNextPrefsDriveSaveRef.current) {
      skipNextPrefsDriveSaveRef.current = false;
      return;
    }
    scheduleDriveSave();
  }, [settings, authUser, authReady, driveHydrated, needsInitialUpload, driveAccessToken, scheduleDriveSave]);

  // Cleanup pending save timer on unmount
  useEffect(() => {
    return () => {
      if (driveSaveTimerRef.current) clearTimeout(driveSaveTimerRef.current);
    };
  }, []);

  // Listen to Firebase Auth state (for identity + strictly in-memory Google Drive token)
  useEffect(() => {
    const unsubscribe = initAuth(
      (user, accessToken) => {
        setAuthUser(user);
        setRememberedUserEmail(user.email || null);
        setDriveAccessToken(accessToken);
        setDriveNeedsReconnect(false);
        setAuthReady(true);
        void hydrateDriveWorkspace(accessToken);
      },
      (signedInWithoutToken) => {
        setAuthReady(true);
        setDriveAccessToken(null);
        setRememberedUserEmail(signedInWithoutToken?.email || null);
        setAuthUser(null);
        setDriveHydrated(false);
        setNeedsInitialUpload(false);
        setUploadBannerDismissed(false);
        setDriveNeedsReconnect(Boolean(signedInWithoutToken));
        if (!signedInWithoutToken) {
          resetDriveSessionCache();
          drivePdfFilesRef.current = {};
          driveTextFilesRef.current = {};
          driveMetadataFilesRef.current = {};
          driveSummaryFilesRef.current = {};
          driveNotesFilesRef.current = {};
          refreshDriveAssetCounts();
          setPapers([]);
          setFolders([INBOX_FOLDER]);
          setEdges([]);
          setSelectedPaperId(null);
          setGraphFocusPaperId(null);
          setLastSyncedAt(null);
        }
      }
    );
    return () => unsubscribe();
  }, [hydrateDriveWorkspace, refreshDriveAssetCounts]);

  const handleSignIn = async () => {
    setIsSigningIn(true);
    setAuthNotice(null);
    try {
      const { user, accessToken } = await signInWithGoogle();
      setAuthUser(user);
      setRememberedUserEmail(user.email || null);
      setDriveAccessToken(accessToken);
      setDriveNeedsReconnect(false);
      await hydrateDriveWorkspace(accessToken);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Sign-in cancelled or failed.';
      if (!msg.includes('popup-closed-by-user')) {
        setAuthNotice(msg);
        showToast(msg, 'error');
      }
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleReconnectDrive = async () => {
    setIsSigningIn(true);
    try {
      const { user, accessToken } = await signInWithGoogle();
      setAuthUser(user);
      setDriveAccessToken(accessToken);
      setDriveNeedsReconnect(false);
      setDriveError(null);
      showToast('Google Drive reconnected.');
      await flushDriveLibrarySave();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not reconnect Google Drive.';
      if (!msg.includes('popup-closed-by-user')) {
        showToast(msg, 'error');
      }
    } finally {
      setIsSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    try {
      batchAbortRef.current?.abort();
      crawlAbortRef.current?.abort();
      citedByAbortRef.current?.abort();
      if (driveSaveTimerRef.current) clearTimeout(driveSaveTimerRef.current);
      resetDriveSessionCache();
      await signOutUser();
      setDriveAccessToken(null);
      setAuthUser(null);
      setDriveHydrated(false);
      setDriveNeedsReconnect(false);
      setRememberedUserEmail(null);
      showToast('Signed out.');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Sign-out failed.', 'error');
    }
  };

  const runFullDriveSync = useCallback(
    async (
      targetPapers: Paper[],
      targetFolders: TopicFolder[],
      targetEdges: GraphEdge[],
      targetSettings: AppSettings,
      targetTexts: Record<string, string>,
      options?: { reorganizeAll?: boolean }
    ) => {
      const token = getAccessToken();
      const reorganizeAll = Boolean(options?.reorganizeAll);
      if (!token && !reorganizeAll) {
        setDriveNeedsReconnect(true);
        showToast('Please reconnect Google Drive to sync.', 'error');
        return;
      }

      setDriveSyncing(true);
      setDriveError(null);
      setDriveStatusMsg(
        reorganizeAll
          ? 'Reorganizing existing library into 60-char linked files…'
          : 'Syncing library, PDFs, and companion text files to Google Drive…'
      );

      const baseNames = buildUniquePaperBaseNames(targetPapers);
      const localPdfs = await getAllPdfBlobs();
      const localPdfById = new Map(localPdfs.map((p) => [p.id, p]));
      const updatedPapers = [...targetPapers];
      let renamedPdfs = 0;
      let syncedFiles = 0;

      if (reorganizeAll) {
        setReorganizeState({
          running: true,
          processed: 0,
          total: targetPapers.length,
          currentTitle: targetPapers[0]?.title || '',
          renamedPdfs: 0,
          syncedFiles: 0,
        });
      }

      try {
        // Rename local PDF blobs + organize/sync all 5 Drive folders per paper
        for (let i = 0; i < updatedPapers.length; i++) {
          const paper = updatedPapers[i];
          const baseName = baseNames.get(paper.id) || formatPaperAssetBaseName(paper.title, paper.year);
          const expectedPdfName = `${baseName}.pdf`;
          const expectedTxtName = `${baseName}.txt`;

          if (reorganizeAll) {
            setReorganizeState((prev) => ({
              ...prev,
              processed: i,
              currentTitle: paper.title,
              renamedPdfs,
              syncedFiles,
            }));
          }

          // 1. PDF rename (IndexedDB + Google Drive) or upload if missing on Drive
          if (paper.localPdfId) {
            const localBlobEntry = localPdfById.get(paper.localPdfId);
            if (localBlobEntry && localBlobEntry.name !== expectedPdfName) {
              await savePdfBlob(localBlobEntry.id, localBlobEntry.blob, expectedPdfName);
              renamedPdfs++;
            }
            if (paper.localPdfName !== expectedPdfName) {
              updatedPapers[i] = { ...paper, localPdfName: expectedPdfName };
            }

            if (token) {
              const existingPdfRef = drivePdfFilesRef.current[paper.localPdfId];
              if (existingPdfRef) {
                if (existingPdfRef.name !== expectedPdfName || !existingPdfRef.path) {
                  const ok = await renameDriveFile(token, existingPdfRef.driveFileId, expectedPdfName);
                  if (ok) {
                    drivePdfFilesRef.current[paper.localPdfId] = {
                      ...existingPdfRef,
                      name: expectedPdfName,
                      path: `pdfs/${expectedPdfName}`,
                      updatedAt: new Date().toISOString(),
                    };
                    syncedFiles++;
                  } else if (localBlobEntry) {
                    drivePdfFilesRef.current[paper.localPdfId] = await uploadPdfToDrive(
                      token,
                      paper.localPdfId,
                      paper.id,
                      localBlobEntry.blob,
                      expectedPdfName
                    );
                    syncedFiles++;
                  }
                }
              } else if (localBlobEntry) {
                setDriveStatusMsg(`Uploading PDF: ${expectedPdfName}`);
                drivePdfFilesRef.current[paper.localPdfId] = await uploadPdfToDrive(
                  token,
                  paper.localPdfId,
                  paper.id,
                  localBlobEntry.blob,
                  expectedPdfName
                );
                syncedFiles++;
              }
            }
          }

          const currentPaper = updatedPapers[i];
          const links = buildFileIndex([currentPaper], new Map([[currentPaper.id, baseName]]), targetTexts)[
            currentPaper.id
          ];

          if (token) {
            // 2. texts/<baseName>.txt
            const articleText = targetTexts[currentPaper.id];
            const existingTextRef = driveTextFilesRef.current[currentPaper.id];
            if (articleText && articleText.trim().length > 0) {
              if (existingTextRef && !reorganizeAll) {
                if (existingTextRef.name !== expectedTxtName || !existingTextRef.path) {
                  const ok = await renameDriveFile(token, existingTextRef.driveFileId, expectedTxtName);
                  if (ok) {
                    driveTextFilesRef.current[currentPaper.id] = {
                      ...existingTextRef,
                      name: expectedTxtName,
                      path: `texts/${expectedTxtName}`,
                      updatedAt: new Date().toISOString(),
                    };
                    syncedFiles++;
                  }
                }
              } else if (existingTextRef && existingTextRef.name !== expectedTxtName) {
                const ok = await renameDriveFile(token, existingTextRef.driveFileId, expectedTxtName);
                if (ok) {
                  driveTextFilesRef.current[currentPaper.id] = {
                    ...existingTextRef,
                    name: expectedTxtName,
                    path: `texts/${expectedTxtName}`,
                    updatedAt: new Date().toISOString(),
                  };
                  syncedFiles++;
                } else {
                  driveTextFilesRef.current[currentPaper.id] = await uploadTextToDrive(
                    token,
                    currentPaper.id,
                    articleText,
                    expectedTxtName
                  );
                  syncedFiles++;
                }
              } else if (!existingTextRef) {
                driveTextFilesRef.current[currentPaper.id] = await uploadTextToDrive(
                  token,
                  currentPaper.id,
                  articleText,
                  expectedTxtName
                );
                syncedFiles++;
              }
            }

            // 3. metadata/<baseName>.txt
            const existingMetaRef = driveMetadataFilesRef.current[currentPaper.id];
            if (!existingMetaRef || reorganizeAll || existingMetaRef.name !== expectedTxtName) {
              const metaTxt = formatPaperMetadataText(currentPaper, targetFolders, links);
              driveMetadataFilesRef.current[currentPaper.id] = await uploadCompanionTextToDrive(
                token,
                'metadata',
                currentPaper.id,
                metaTxt,
                expectedTxtName,
                existingMetaRef?.driveFileId
              );
              syncedFiles++;
            }

            // 4. summary/<baseName>.txt
            const summaryTxt = formatPaperSummaryText(currentPaper);
            const existingSummaryRef = driveSummaryFilesRef.current[currentPaper.id];
            if (summaryTxt && (!existingSummaryRef || reorganizeAll || existingSummaryRef.name !== expectedTxtName)) {
              driveSummaryFilesRef.current[currentPaper.id] = await uploadCompanionTextToDrive(
                token,
                'summary',
                currentPaper.id,
                summaryTxt,
                expectedTxtName,
                existingSummaryRef?.driveFileId
              );
              syncedFiles++;
            }

            // 5. notes/<baseName>.txt
            const notesTxt = formatPaperNotesText(currentPaper);
            const existingNotesRef = driveNotesFilesRef.current[currentPaper.id];
            if (notesTxt && (!existingNotesRef || reorganizeAll || existingNotesRef.name !== expectedTxtName)) {
              driveNotesFilesRef.current[currentPaper.id] = await uploadCompanionTextToDrive(
                token,
                'notes',
                currentPaper.id,
                notesTxt,
                expectedTxtName,
                existingNotesRef?.driveFileId
              );
              syncedFiles++;
            }
          }

          if (reorganizeAll) {
            setReorganizeState({
              running: true,
              processed: i + 1,
              total: updatedPapers.length,
              currentTitle: currentPaper.title,
              renamedPdfs,
              syncedFiles,
            });
          }
        }

        // Persist updated localPdfName values to React state & IndexedDB
        if (renamedPdfs > 0 || updatedPapers.some((p, idx) => p.localPdfName !== targetPapers[idx].localPdfName)) {
          skipNextDriveSaveRef.current = true;
          setPapers(updatedPapers);
          await saveWorkspaceState(updatedPapers, targetFolders, targetEdges);
        }

        refreshDriveAssetCounts();

        if (token) {
          setDriveStatusMsg('Saving linked library.json to Google Drive…');
          const fileIndex = buildFileIndex(
            updatedPapers,
            baseNames,
            targetTexts,
            drivePdfFilesRef.current,
            driveTextFilesRef.current
          );
          const saved = await saveDriveLibrary(
            token,
            updatedPapers,
            targetFolders,
            targetEdges,
            targetSettings,
            drivePdfFilesRef.current,
            driveTextFilesRef.current,
            new Date().toISOString(),
            {
              metadataFiles: driveMetadataFilesRef.current,
              summaryFiles: driveSummaryFilesRef.current,
              notesFiles: driveNotesFilesRef.current,
              fileIndex,
            }
          );
          hasDriveDataRef.current = updatedPapers.length > 0 || targetFolders.length > 0;
          setNeedsInitialUpload(false);
          setLastSyncedAt(saved.updatedAt);
          setDriveStatusMsg(null);
          showToast(
            reorganizeAll
              ? `Library reorganized: ${renamedPdfs} PDFs renamed, ${syncedFiles} linked files updated on Google Drive.`
              : `Synced to Google Drive (${updatedPapers.length} papers, ${syncedFiles} files updated).`
          );
        } else {
          setDriveStatusMsg(null);
          showToast(`Local PDFs standardized: ${renamedPdfs} renamed. Reconnect Drive to sync folders.`);
        }
      } catch (err) {
        if (err instanceof DriveAuthError) {
          handleDriveAuthFailure(err);
          showToast('Google Drive session expired — please reconnect.', 'error');
        } else {
          const msg = err instanceof Error ? err.message : 'Google Drive sync failed.';
          setDriveError(msg);
          setDriveStatusMsg(null);
          showToast('Google Drive sync failed.', 'error');
        }
      } finally {
        setDriveSyncing(false);
        if (reorganizeAll) {
          setReorganizeState((prev) => ({
            ...prev,
            running: false,
            processed: prev.total,
            renamedPdfs,
            syncedFiles,
          }));
        }
      }
    },
    [refreshDriveAssetCounts, handleDriveAuthFailure, showToast]
  );

  const handleDriveSyncNow = async () => {
    if (!authUser) return;
    await runFullDriveSync(papers, folders, edges, settings, pdfTexts);
  };

  const handleReorganizeLibrary = () => {
    if (!papers.length) return;
    setConfirmDialog({
      title: 'Reorganize existing library?',
      message: `This will rename all local and Google Drive PDF/TXT files to standardized 60-character names (title start + year), generate/update metadata/, summary/, and notes/ files for all ${papers.length} papers, and relink everything inside ScholarGraph/library.json.`,
      confirmLabel: 'Reorganize Library',
      onConfirm: () => {
        void runFullDriveSync(papers, folders, edges, settings, pdfTexts, { reorganizeAll: true });
      },
    });
  };

  const handleFetchDrivePdf = useCallback(
    async (paper: Paper): Promise<Blob | null> => {
      if (!paper.localPdfId) return null;
      const driveRef = drivePdfFilesRef.current[paper.localPdfId];
      const token = getAccessToken();
      if (!driveRef || !token) return null;
      try {
        const blob = await downloadPdfFromDrive(token, driveRef.driveFileId);
        if (!blob) return null;
        await savePdfBlob(paper.localPdfId, blob, paper.localPdfName || driveRef.name);
        return blob;
      } catch (err) {
        if (err instanceof DriveAuthError) {
          handleDriveAuthFailure(err);
          showToast('Reconnect Google Drive to download this PDF.', 'error');
        }
        return null;
      }
    },
    [handleDriveAuthFailure, showToast]
  );

  const syncPaperIfSignedIn = useCallback(
    (_paper: Paper) => {
      scheduleDriveSave();
    },
    [scheduleDriveSave]
  );

  const syncFolderIfSignedIn = useCallback(
    (_folder: TopicFolder) => {
      scheduleDriveSave();
    },
    [scheduleDriveSave]
  );

  const syncEdgeIfSignedIn = useCallback(
    (_edge: GraphEdge) => {
      scheduleDriveSave();
    },
    [scheduleDriveSave]
  );

  // Automatically download & attach available OA PDF, and index searchable plain text in IndexedDB + Drive
  const indexPdfTextInBackground = useCallback(
    async (paperId: string, source: { file?: File; localPdfId?: string; fileName?: string }) => {
      try {
        const result = await readPdfWithGemini(source);
        if (result.plainText && result.plainText.trim().length > 0) {
          await savePdfText(paperId, result.plainText);
          setPdfTexts((prev) => ({ ...prev, [paperId]: result.plainText }));
          void uploadTextToDriveBg(paperId, result.plainText);
          return true;
        }
      } catch {
        // Swallow 429 or publisher/size errors silently so paper actions never break
      }
      return false;
    },
    [uploadTextToDriveBg]
  );

  const autoAttachAndIndexPdf = useCallback(
    async (paper: Paper) => {
      if (!paper.pdfUrl || paper.localPdfId) return;
      try {
        const downloaded = await downloadOaPdfBlob(paper.pdfUrl);
        if (!downloaded) return;
        const pdfId = `pdf-${paper.id}-${Date.now()}`;
        const safeName = formatPdfFilename(paper.title, paper.year);
        await savePdfBlob(pdfId, downloaded.blob, safeName);
        void uploadPdfToDriveBg(pdfId, paper.id, downloaded.blob, safeName);
        let updated: Paper | undefined;
        setPapers((prev) =>
          prev.map((p) => {
            if (p.id === paper.id) {
              updated = {
                ...p,
                localPdfId: pdfId,
                localPdfName: safeName,
                localPdfSize: downloaded.size,
                isOpenAccess: true,
                updatedAt: new Date().toISOString(),
              };
              return updated;
            }
            return p;
          })
        );
        if (updated) syncPaperIfSignedIn(updated);
        showToast(`PDF automatically attached to "${paper.title.slice(0, 36)}…".`);
        const file = new File([downloaded.blob], safeName, { type: 'application/pdf' });
        const indexed = await indexPdfTextInBackground(paper.id, { file, fileName: safeName });
        if (indexed) {
          showToast(`Indexed full PDF text for "${paper.title.slice(0, 32)}…".`);
        }
      } catch {
        // Publisher blocked or offline — leave gray PDF link intact
      }
    },
    [indexPdfTextInBackground, showToast, syncPaperIfSignedIn, uploadPdfToDriveBg]
  );

  // Automatically categorize a paper (tries Gemini if enabled, else OpenAlex/keyword fallback)
  const resolveCategory = useCallback(
    async (candidate: Pick<Paper, 'title' | 'abstract' | 'concepts' | 'tags'>) => {
      if (!settings.autoCategorizeOnIngest) {
        return { folderId: folders[0]?.id || 'folder-inbox', suggestedTags: [] as string[], via: 'default' };
      }
      try {
        const aiCat = await requestGeminiCategorization(candidate, folders);
        const validFolder = folders.some((f) => f.id === aiCat.folderId);
        if (validFolder) {
          return {
            folderId: aiCat.folderId,
            suggestedTags: (aiCat.suggestedTags || []).slice(0, 3),
            via: 'AI',
          };
        }
      } catch {
        // explicit deterministic fallback when Gemini is unavailable
      }
      const fallback = categorizePaperFallback(candidate, folders);
      return { ...fallback, via: 'keyword rules' };
    },
    [folders, settings.autoCategorizeOnIngest]
  );

  const handleAddPaperFromSearch = useCallback(
    async (candidate: Omit<Paper, 'folderId' | 'addedAt'>) => {
      const cat = await resolveCategory(candidate);
      const mergedTags = Array.from(new Set([...candidate.tags, ...cat.suggestedTags])).slice(0, 6);
      const newPaper: Paper = {
        ...candidate,
        folderId: cat.folderId,
        tags: mergedTags,
        addedAt: new Date().toISOString(),
        crawlDepth: 0,
        isNew: true,
      };
      if (latestStateRef.current.papers.some((p) => p.id === newPaper.id)) {
        showToast('Paper is already in your library.', 'info');
        return;
      }
      setPapers((prev) => dedupeById([newPaper, ...prev]));
      syncPaperIfSignedIn(newPaper);
      setGraphFocusPaperId((prev) => prev || newPaper.id);
      const folderName = folders.find((f) => f.id === cat.folderId)?.name || 'Library';
      showToast(`Added to "${folderName}" (${cat.via}).`);
      if (newPaper.pdfUrl && !newPaper.localPdfId) {
        void autoAttachAndIndexPdf(newPaper);
      }
      if (normalizeDoi(newPaper.doi)) {
        void fetchDoiRef.current?.(newPaper, { silent: true });
      }
    },
    [autoAttachAndIndexPdf, folders, resolveCategory, showToast, syncPaperIfSignedIn]
  );

  const handleSelectPaper = useCallback(
    (paperId: string | null) => {
      setSelectedPaperId(paperId);
      if (!paperId) return;
      let cleared: Paper | undefined;
      setPapers((prev) =>
        prev.map((p) => {
          if (p.id === paperId && p.isNew) {
            cleared = { ...p, isNew: false };
            return cleared;
          }
          return p;
        })
      );
      if (cleared) syncPaperIfSignedIn(cleared);
    },
    [syncPaperIfSignedIn]
  );

  const handleToggleSource = (source: SearchSource) => {
    setSettings((prev) => {
      const exists = prev.activeSources.includes(source);
      const next = exists
        ? prev.activeSources.filter((s) => s !== source)
        : [...prev.activeSources, source];
      return { ...prev, activeSources: next };
    });
  };

  const handleCreateFolder = (name: string, parentId: string | null) => {
    const newFolder: TopicFolder = {
      id: `folder-${Date.now().toString(36)}`,
      name,
      parentId,
      color: FOLDER_PALETTE[folders.length % FOLDER_PALETTE.length],
      createdAt: new Date().toISOString(),
    };
    setFolders((prev) => [...prev, newFolder]);
    syncFolderIfSignedIn(newFolder);
    showToast(`Created folder "${name}".`);
  };

  const handleRenameFolder = (id: string, name: string) => {
    let updated: TopicFolder | undefined;
    setFolders((prev) =>
      prev.map((f) => {
        if (f.id === id) {
          updated = { ...f, name };
          return updated;
        }
        return f;
      })
    );
    if (updated) syncFolderIfSignedIn(updated);
  };

  const handleDeleteFolder = (id: string) => {
    const fallbackId = 'folder-inbox';
    const removedFolderIds = folders.filter((f) => f.id === id || f.parentId === id).map((f) => f.id);
    const movedPapers: Paper[] = [];
    setFolders((prev) => {
      const hasInbox = prev.some((f) => f.id === fallbackId);
      const next = prev.filter((f) => f.id !== id && f.parentId !== id);
      if (!hasInbox) {
        const inbox: TopicFolder = {
          id: fallbackId,
          name: 'Unfiled / Inbox',
          parentId: null,
          color: '#64748B',
          createdAt: new Date().toISOString(),
        };
        next.push(inbox);
        syncFolderIfSignedIn(inbox);
      }
      return next;
    });
    setPapers((prev) =>
      prev.map((p) => {
        if (removedFolderIds.includes(p.folderId)) {
          const moved = { ...p, folderId: fallbackId };
          movedPapers.push(moved);
          return moved;
        }
        return p;
      })
    );
    if (authUser && !needsInitialUpload) {
      scheduleDriveSave();
    }
    if (selectedFolderId === id) setSelectedFolderId('all');
    showToast('Folder deleted; papers moved to Unfiled / Inbox.');
  };

  const handleMovePaper = (paperId: string, folderId: string) => {
    let updated: Paper | undefined;
    setPapers((prev) =>
      prev.map((p) => {
        if (p.id === paperId) {
          updated = { ...p, folderId };
          return updated;
        }
        return p;
      })
    );
    if (updated) {
      syncPaperIfSignedIn(updated);
      scheduleCompanionSync(updated, { metadata: true });
    }
    const name = folders.find((f) => f.id === folderId)?.name || 'folder';
    showToast(`Moved paper to "${name}".`);
  };

  const handleMovePapers = (paperIds: string[], folderId: string) => {
    const uniqueIds = new Set(paperIds);
    if (uniqueIds.size === 0) return;
    const movedPapers: Paper[] = [];
    setPapers((prev) =>
      prev.map((p) => {
        if (uniqueIds.has(p.id) && p.folderId !== folderId) {
          const updated = { ...p, folderId };
          movedPapers.push(updated);
          return updated;
        }
        return p;
      })
    );
    const name = folders.find((f) => f.id === folderId)?.name || 'topic';
    if (movedPapers.length === 0) {
      showToast(`Selected publications are already in "${name}".`);
      return;
    }
    if (authUser && !needsInitialUpload) {
      scheduleDriveSave();
      movedPapers.forEach((p) => scheduleCompanionSync(p, { metadata: true }));
    }
    showToast(
      `Moved ${movedPapers.length} publication${movedPapers.length === 1 ? '' : 's'} to "${name}".`
    );
  };

  const handleDeletePapers = (paperIds: string[]) => {
    const uniqueIds = Array.from(new Set(paperIds));
    if (uniqueIds.length === 0) return;
    if (uniqueIds.length === 1) {
      handleDeletePaper(uniqueIds[0]);
      return;
    }

    const idSet = new Set(uniqueIds);
    const targets = papers.filter((p) => idSet.has(p.id));
    if (targets.length === 0) return;

    const driveRefs: Array<DriveFileRef | DriveTextRef> = [];
    for (const target of targets) {
      const pdfDriveRef = target.localPdfId ? drivePdfFilesRef.current[target.localPdfId] : undefined;
      const textDriveRef = driveTextFilesRef.current[target.id];
      const metaDriveRef = driveMetadataFilesRef.current[target.id];
      const summaryDriveRef = driveSummaryFilesRef.current[target.id];
      const notesDriveRef = driveNotesFilesRef.current[target.id];
      for (const ref of [pdfDriveRef, textDriveRef, metaDriveRef, summaryDriveRef, notesDriveRef]) {
        if (ref) driveRefs.push(ref);
      }
    }

    const performBulkDelete = () => {
      for (const target of targets) {
        if (target.localPdfId) {
          deletePdfBlob(target.localPdfId);
          delete drivePdfFilesRef.current[target.localPdfId];
        }
        void deletePdfText(target.id);
        delete driveTextFilesRef.current[target.id];
        delete driveMetadataFilesRef.current[target.id];
        delete driveSummaryFilesRef.current[target.id];
        delete driveNotesFilesRef.current[target.id];
      }
      refreshDriveAssetCounts();

      const token = getAccessToken();
      if (token) {
        for (const ref of driveRefs) {
          void deleteDriveFile(token, ref.driveFileId).catch((err) => handleDriveAuthFailure(err));
        }
      }

      setPdfTexts((prev) => {
        let changed = false;
        const next = { ...prev };
        for (const id of idSet) {
          if (id in next) {
            delete next[id];
            changed = true;
          }
        }
        return changed ? next : prev;
      });
      setPapers((prev) => prev.filter((p) => !idSet.has(p.id)));
      setEdges((prev) => prev.filter((e) => !idSet.has(e.source) && !idSet.has(e.target)));
      if (authUser && !needsInitialUpload) {
        scheduleDriveSave();
      }
      if (selectedPaperId && idSet.has(selectedPaperId)) setSelectedPaperId(null);
      if (graphFocusPaperId && idSet.has(graphFocusPaperId)) setGraphFocusPaperId(null);
      showToast(`Removed ${targets.length} publications from library.`);
    };

    setConfirmDialog({
      title: `Delete ${targets.length} publications?`,
      message:
        driveRefs.length > 0
          ? `Remove ${targets.length} selected publications from your library and permanently delete ${driveRefs.length} linked file${driveRefs.length === 1 ? '' : 's'} (PDF/text/metadata/summary/notes) from your Google Drive?`
          : `Remove ${targets.length} selected publications from your library? This cannot be undone.`,
      confirmLabel: `Delete ${targets.length} Papers`,
      destructive: true,
      onConfirm: performBulkDelete,
    });
  };

  const handleDeletePaper = (paperId: string) => {
    const target = papers.find((p) => p.id === paperId);
    const pdfDriveRef = target?.localPdfId ? drivePdfFilesRef.current[target.localPdfId] : undefined;
    const textDriveRef = driveTextFilesRef.current[paperId];
    const metaDriveRef = driveMetadataFilesRef.current[paperId];
    const summaryDriveRef = driveSummaryFilesRef.current[paperId];
    const notesDriveRef = driveNotesFilesRef.current[paperId];
    const driveRefs = [pdfDriveRef, textDriveRef, metaDriveRef, summaryDriveRef, notesDriveRef].filter(
      (r): r is DriveFileRef | DriveTextRef => Boolean(r)
    );

    const performDelete = () => {
      if (target?.localPdfId) {
        deletePdfBlob(target.localPdfId);
        delete drivePdfFilesRef.current[target.localPdfId];
      }
      void deletePdfText(paperId);
      delete driveTextFilesRef.current[paperId];
      delete driveMetadataFilesRef.current[paperId];
      delete driveSummaryFilesRef.current[paperId];
      delete driveNotesFilesRef.current[paperId];
      refreshDriveAssetCounts();

      const token = getAccessToken();
      if (token) {
        for (const ref of driveRefs) {
          void deleteDriveFile(token, ref.driveFileId).catch((err) => handleDriveAuthFailure(err));
        }
      }

      setPdfTexts((prev) => {
        if (!(paperId in prev)) return prev;
        const next = { ...prev };
        delete next[paperId];
        return next;
      });
      setPapers((prev) => prev.filter((p) => p.id !== paperId));
      setEdges((prev) => prev.filter((e) => e.source !== paperId && e.target !== paperId));
      if (authUser && !needsInitialUpload) {
        scheduleDriveSave();
      }
      if (selectedPaperId === paperId) setSelectedPaperId(null);
      if (graphFocusPaperId === paperId) setGraphFocusPaperId(null);
      showToast('Removed publication from library.');
    };

    if (driveRefs.length > 0) {
      setConfirmDialog({
        title: 'Delete paper & Google Drive files?',
        message: `Remove "${target?.title || 'this publication'}" from your library and permanently delete ${driveRefs.length} linked file${driveRefs.length === 1 ? '' : 's'} (PDF/text/metadata/summary/notes) from your Google Drive?`,
        confirmLabel: 'Delete Paper',
        destructive: true,
        onConfirm: performDelete,
      });
      return;
    }

    performDelete();
  };

  const handleUpdateTags = (paperId: string, tags: string[]) => {
    let updated: Paper | undefined;
    setPapers((prev) =>
      prev.map((p) => {
        if (p.id === paperId) {
          updated = { ...p, tags };
          return updated;
        }
        return p;
      })
    );
    if (updated) syncPaperIfSignedIn(updated);
  };

  const handleUpdateNotes = (paperId: string, notes: string) => {
    let updated: Paper | undefined;
    setPapers((prev) =>
      prev.map((p) => {
        if (p.id === paperId) {
          updated = { ...p, notes };
          return updated;
        }
        return p;
      })
    );
    if (updated && authUser && !needsInitialUpload) {
      scheduleDriveSave();
      scheduleCompanionSync(updated, { notes: true });
    }
  };

  const handleAttachPdf = async (paperId: string, file: File) => {
    if (!(await isValidPdfBlob(file))) {
      showToast('The selected file is empty, corrupted, or not a valid PDF document.', 'error');
      return;
    }
    const targetPaper = papers.find((p) => p.id === paperId);
    const pdfName = formatPdfFilename(targetPaper?.title || file.name, targetPaper?.year);
    const pdfId = `pdf-${paperId}-${Date.now()}`;
    await savePdfBlob(pdfId, file, pdfName);
    void uploadPdfToDriveBg(pdfId, paperId, file, pdfName);
    let updated: Paper | undefined;
    setPapers((prev) =>
      prev.map((p) => {
        if (p.id === paperId) {
          updated = {
            ...p,
            localPdfId: pdfId,
            localPdfName: pdfName,
            localPdfSize: file.size,
            isOpenAccess: true,
            updatedAt: new Date().toISOString(),
          };
          return updated;
        }
        return p;
      })
    );
    if (updated) syncPaperIfSignedIn(updated);
    showToast(`Attached "${pdfName}" — indexing searchable text…`);
    void indexPdfTextInBackground(paperId, { file, fileName: pdfName }).then((ok) => {
      if (ok) showToast(`Extracted searchable plain text from "${pdfName}".`);
    });
  };

  const handleDownloadPdf = async (paper: Paper) => {
    try {
      const result = await downloadSinglePdf(paper);
      if (result.fromWeb && !paper.localPdfId) {
        const pdfId = `pdf-${paper.id}-${Date.now()}`;
        await savePdfBlob(pdfId, result.blob, result.filename);
        void uploadPdfToDriveBg(pdfId, paper.id, result.blob, result.filename);
        let updated: Paper | undefined;
        setPapers((prev) =>
          prev.map((p) => {
            if (p.id === paper.id) {
              updated = {
                ...p,
                localPdfId: pdfId,
                localPdfName: result.filename,
                localPdfSize: result.blob.size,
                isOpenAccess: true,
                updatedAt: new Date().toISOString(),
              };
              return updated;
            }
            return p;
          })
        );
        if (updated) {
          syncPaperIfSignedIn(updated);
          setViewerPaper((curr) => (curr && curr.id === paper.id ? updated! : curr));
        }
        showToast(`PDF downloaded & saved to library ("${result.filename}").`);
        const file = new File([result.blob], result.filename, { type: 'application/pdf' });
        void indexPdfTextInBackground(paper.id, { file, fileName: result.filename }).then((ok) => {
          if (ok) showToast(`Indexed searchable text from "${result.filename}".`);
        });
      } else if (paper.localPdfId && !(await getPdfBlob(paper.localPdfId))) {
        const driveBlob = await handleFetchDrivePdf(paper);
        if (driveBlob) {
          const url = URL.createObjectURL(driveBlob);
          const a = document.createElement('a');
          a.href = url;
          a.download = formatPdfFilename(paper.title, paper.year);
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 2000);
          showToast('PDF downloaded from Google Drive.');
          return;
        }
        showToast('PDF download started.');
      } else {
        showToast('PDF download started.');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'PDF download failed.';
      showToast(msg, 'error');
      if (paper.pdfUrl) {
        setViewerPaper(paper);
      }
    }
  };

  const handleSummarizePaper = async (paper: Paper) => {
    setSummarizingId(paper.id);
    setSummarizeError(null);
    try {
      const summary = await requestGeminiSummary(paper, pdfTexts[paper.id]);
      const updatedPaper: Paper = { ...paper, summary, updatedAt: new Date().toISOString() };
      setPapers((prev) =>
        prev.map((p) => (p.id === paper.id ? updatedPaper : p))
      );
      syncPaperIfSignedIn(updatedPaper);
      scheduleCompanionSync(updatedPaper, { summary: true });
      showToast('Structured AI literature brief generated.');
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Summarization failed.';
      setSummarizeError(message);
      showToast(message, 'error');
    } finally {
      setSummarizingId(null);
    }
  };

  const handleStartBatchSummarize = async () => {
    if (batchState.running) return;
    const targets = papers.filter((p) => !p.summary);
    if (targets.length === 0) {
      showToast('Every paper in your library already has an AI summary.');
      return;
    }

    const abortController = new AbortController();
    batchAbortRef.current = abortController;
    setBatchState({
      running: true,
      processed: 0,
      total: targets.length,
      currentTitle: targets[0].title,
      succeeded: 0,
      failed: 0,
      error: null,
    });

    let succeeded = 0;
    let failed = 0;
    let stopError: string | null = null;

    for (let i = 0; i < targets.length; i++) {
      if (abortController.signal.aborted) break;
      const target = targets[i];
      setBatchState((prev) => ({
        ...prev,
        processed: i,
        currentTitle: target.title,
      }));
      try {
        const summary = await requestGeminiSummary(target, pdfTexts[target.id]);
        const updatedPaper: Paper = { ...target, summary, updatedAt: new Date().toISOString() };
        setPapers((prev) => prev.map((p) => (p.id === target.id ? updatedPaper : p)));
        syncPaperIfSignedIn(updatedPaper);
        void syncCompanionTextsForPaper(updatedPaper, { summary: true });
        succeeded++;
        setBatchState((prev) => ({
          ...prev,
          processed: i + 1,
          succeeded,
        }));
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Summarization failed.';
        failed++;
        if (msg.includes('429') || /rate limit|quota/i.test(msg)) {
          stopError = msg;
          setBatchState((prev) => ({
            ...prev,
            processed: i + 1,
            failed,
            error: stopError,
          }));
          break;
        }
        setBatchState((prev) => ({
          ...prev,
          processed: i + 1,
          failed,
        }));
      }
      if (i < targets.length - 1 && !abortController.signal.aborted) {
        await new Promise((r) => setTimeout(r, 1200));
      }
    }

    batchAbortRef.current = null;
    setBatchState((prev) => ({
      ...prev,
      running: false,
      currentTitle: '',
      error: stopError,
    }));

    if (stopError) {
      showToast('Batch summarize paused due to API rate limit.', 'error');
    } else if (abortController.signal.aborted) {
      showToast(`Batch summarize stopped (${succeeded} completed).`);
    } else {
      showToast(`Batch summarize complete: ${succeeded} summarized${failed ? `, ${failed} failed` : ''}.`);
    }
  };

  const handleStopBatchSummarize = () => {
    batchAbortRef.current?.abort();
  };

  const handleStartRefreshCitedBy = async () => {
    if (citedByState.running) return;
    const abortController = new AbortController();
    citedByAbortRef.current = abortController;

    const currentPapers = [...papers];
    const existingEdgeKeys = new Set(
      edges.filter((e) => e.type === 'citation').map((e) => `${e.source}->${e.target}`)
    );
    const byOpenAlex = new Map<string, Paper>();
    const byDoi = new Map<string, Paper>();
    const byTitle = new Map<string, Paper>();

    const registerPaper = (p: Paper) => {
      if (p.openAlexId) byOpenAlex.set(p.openAlexId.replace('https://openalex.org/', ''), p);
      const nd = normalizeDoi(p.doi);
      if (nd) byDoi.set(nd, p);
      const tKey = p.title.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (tKey) byTitle.set(tKey, p);
    };
    currentPapers.forEach(registerPaper);

    const newEdges: GraphEdge[] = [];

    const addCitationEdge = (sourceId: string, targetId: string): boolean => {
      if (!sourceId || !targetId || sourceId === targetId) return false;
      const key = `${sourceId}->${targetId}`;
      if (existingEdgeKeys.has(key)) return false;
      existingEdgeKeys.add(key);
      const edge: GraphEdge = {
        id: `cit-${sourceId}-${targetId}`,
        source: sourceId,
        target: targetId,
        type: 'citation',
        weight: 1,
      };
      newEdges.push(edge);
      syncEdgeIfSignedIn(edge);
      return true;
    };

    // Step 1: Rebuild internal Cites / Cited by edges across the current library
    for (const p of currentPapers) {
      for (const rawRefId of p.referencedWorks || []) {
        const cleanRef = rawRefId.replace('https://openalex.org/', '');
        const match = byOpenAlex.get(cleanRef);
        if (match) addCitationEdge(p.id, match.id);
      }
      for (const ext of [...(p.citedRefs || []), ...(p.summary?.extractedCitations || [])]) {
        const nd = normalizeDoi(ext.doi);
        const oa = ext.openAlexId?.replace('https://openalex.org/', '');
        const tKey = ext.title.toLowerCase().replace(/[^a-z0-9]/g, '');
        const match =
          (oa ? byOpenAlex.get(oa) : undefined) ||
          (nd ? byDoi.get(nd) : undefined) ||
          (tKey ? byTitle.get(tKey) : undefined);
        if (match) addCitationEdge(p.id, match.id);
      }
      for (const ext of p.citingRefs || []) {
        const nd = normalizeDoi(ext.doi);
        const oa = ext.openAlexId?.replace('https://openalex.org/', '');
        const tKey = ext.title.toLowerCase().replace(/[^a-z0-9]/g, '');
        const match =
          (oa ? byOpenAlex.get(oa) : undefined) ||
          (nd ? byDoi.get(nd) : undefined) ||
          (tKey ? byTitle.get(tKey) : undefined);
        if (match) addCitationEdge(match.id, p.id);
      }
    }

    const targets = currentPapers.filter((p) => Boolean(p.openAlexId || normalizeDoi(p.doi)));
    setCitedByState({
      running: true,
      processed: 0,
      total: targets.length,
      currentTitle: targets[0]?.title || 'Rebuilding library links…',
      updatedPapers: 0,
      newLinks: newEdges.length,
      failed: 0,
      error: null,
    });

    let updatedPapersCount = 0;
    let failedCount = 0;
    let stopError: string | null = null;
    const updatedPaperMap = new Map<string, Paper>();

    // Step 2: Query OpenAlex for fresh citation counts, Cites, and Cited by metadata (no auto-import)
    for (let i = 0; i < targets.length; i++) {
      if (abortController.signal.aborted) break;
      const target = targets[i];
      setCitedByState((prev) => ({
        ...prev,
        processed: i,
        currentTitle: target.title,
      }));

      try {
        const [citedByRes, refsRes] = await Promise.allSettled([
          refreshCitedByForPaper(target, 30, abortController.signal),
          fetchOpenAlexReferences(target, 30, abortController.signal),
        ]);
        const result = citedByRes.status === 'fulfilled' ? citedByRes.value : null;
        const outgoingCandidates = refsRes.status === 'fulfilled' ? refsRes.value : [];

        if (citedByRes.status === 'rejected' && refsRes.status === 'rejected') {
          throw citedByRes.reason;
        }

        if (result || outgoingCandidates.length > 0) {
          const nextCitationCount = result
            ? Math.max(target.citationCount, result.citationCount)
            : target.citationCount;
          const mergedRefIds =
            result && result.referencedWorks.length >= (target.referencedWorks?.length || 0)
              ? result.referencedWorks
              : target.referencedWorks;
          const mergedCitingRefs = result
            ? mergeExtractedReferences(
                target.citingRefs,
                result.citingWorks.map(candidateToExtractedReference)
              )
            : target.citingRefs;
          const mergedCitedRefs =
            outgoingCandidates.length > 0
              ? mergeExtractedReferences(
                  target.citedRefs,
                  outgoingCandidates.map(candidateToExtractedReference)
                )
              : target.citedRefs;

          const updatedTarget: Paper = {
            ...target,
            openAlexId: target.openAlexId || result?.openAlexId,
            citationCount: nextCitationCount,
            referencedWorks: mergedRefIds,
            citedRefs: mergedCitedRefs,
            citingRefs: mergedCitingRefs,
            updatedAt: new Date().toISOString(),
          };
          updatedPaperMap.set(target.id, updatedTarget);
          registerPaper(updatedTarget);
          syncPaperIfSignedIn(updatedTarget);
          updatedPapersCount++;

          // Link ONLY papers already in the library
          for (const rawRefId of mergedRefIds || []) {
            const match = byOpenAlex.get(rawRefId.replace('https://openalex.org/', ''));
            if (match) addCitationEdge(target.id, match.id);
          }
          for (const outRef of outgoingCandidates) {
            const cleanOa = outRef.openAlexId?.replace('https://openalex.org/', '');
            const nd = normalizeDoi(outRef.doi);
            const tKey = outRef.title.toLowerCase().replace(/[^a-z0-9]/g, '');
            const existing =
              (cleanOa ? byOpenAlex.get(cleanOa) : undefined) ||
              (nd ? byDoi.get(nd) : undefined) ||
              (tKey ? byTitle.get(tKey) : undefined);
            if (existing) addCitationEdge(target.id, existing.id);
          }
          for (const citing of result?.citingWorks || []) {
            const cleanOa = citing.openAlexId?.replace('https://openalex.org/', '');
            const nd = normalizeDoi(citing.doi);
            const tKey = citing.title.toLowerCase().replace(/[^a-z0-9]/g, '');
            const existing =
              (cleanOa ? byOpenAlex.get(cleanOa) : undefined) ||
              (nd ? byDoi.get(nd) : undefined) ||
              (tKey ? byTitle.get(tKey) : undefined);
            if (existing) addCitationEdge(existing.id, target.id);
          }
        }
      } catch (err: unknown) {
        if (abortController.signal.aborted) break;
        failedCount++;
        const msg = err instanceof Error ? err.message : 'OpenAlex request failed.';
        if (msg.includes('429')) {
          stopError = 'OpenAlex rate limit reached (429). Wait a moment and retry.';
          break;
        }
      }

      setCitedByState((prev) => ({
        ...prev,
        processed: i + 1,
        updatedPapers: updatedPapersCount,
        newLinks: newEdges.length,
        failed: failedCount,
        error: stopError,
      }));

      if (i < targets.length - 1 && !abortController.signal.aborted) {
        await new Promise((r) => setTimeout(r, 250));
      }
    }

    if (updatedPaperMap.size > 0) {
      setPapers((prev) => prev.map((p) => updatedPaperMap.get(p.id) || p));
    }
    if (newEdges.length > 0) {
      setEdges((prev) => dedupeById([...prev, ...newEdges]));
    }

    citedByAbortRef.current = null;
    setCitedByState((prev) => ({
      ...prev,
      running: false,
      currentTitle: '',
      updatedPapers: updatedPapersCount,
      newLinks: newEdges.length,
      failed: failedCount,
      error: stopError,
    }));

    if (stopError) {
      showToast(stopError, 'error');
    } else if (abortController.signal.aborted) {
      showToast(
        `Cited by refresh stopped (${updatedPapersCount} updated, ${newEdges.length} links matched).`
      );
    } else {
      showToast(
        `Cites & Cited by refreshed for ${updatedPapersCount} papers (${newEdges.length} library links matched).`
      );
    }
  };

  const handleStopRefreshCitedBy = () => {
    citedByAbortRef.current?.abort();
  };

  const handleUpdateMetadata = (
    paperId: string,
    updates: Partial<
      Pick<Paper, 'title' | 'authors' | 'year' | 'venue' | 'volume' | 'issue' | 'pages' | 'doi' | 'pdfUrl' | 'abstract'>
    > & { plainText?: string }
  ) => {
    const { plainText, ...paperUpdates } = updates;
    let updated: Paper | undefined;
    setPapers((prev) =>
      prev.map((p) => {
        if (p.id === paperId) {
          updated = {
            ...p,
            ...paperUpdates,
            doi: paperUpdates.doi !== undefined ? normalizeDoi(paperUpdates.doi) : p.doi,
            updatedAt: new Date().toISOString(),
          };
          return updated;
        }
        return p;
      })
    );
    if (plainText !== undefined) {
      const cleaned = plainText.trim();
      if (cleaned.length > 0) {
        void savePdfText(paperId, cleaned);
        void uploadTextToDriveBg(paperId, cleaned);
        setPdfTexts((prev) => ({ ...prev, [paperId]: cleaned }));
      } else {
        void deletePdfText(paperId);
        const existingTextRef = driveTextFilesRef.current[paperId];
        delete driveTextFilesRef.current[paperId];
        refreshDriveAssetCounts();
        const token = getAccessToken();
        if (token && existingTextRef) {
          void deleteDriveFile(token, existingTextRef.driveFileId).catch((err) => handleDriveAuthFailure(err));
        }
        setPdfTexts((prev) => {
          const next = { ...prev };
          delete next[paperId];
          return next;
        });
      }
    }
    if (updated) {
      syncPaperIfSignedIn(updated);
      scheduleCompanionSync(updated, { metadata: true });
      if (updated.pdfUrl && !updated.localPdfId) {
        void autoAttachAndIndexPdf(updated);
      }
    }
    showToast('Metadata updated.');
  };

  const handleImportBibPapers = (entries: Omit<Paper, 'id' | 'addedAt'>[]) => {
    const now = new Date().toISOString();
    const created: Paper[] = entries.map((entry, idx) => ({
      ...entry,
      id: `bib-${Date.now().toString(36)}-${idx}`,
      addedAt: now,
      isNew: true,
    }));
    setPapers((prev) => dedupeById([...created, ...prev]));
    created.forEach((p) => {
      syncPaperIfSignedIn(p);
      if (p.pdfUrl && !p.localPdfId) void autoAttachAndIndexPdf(p);
    });
    if (created[0]) {
      setSelectedPaperId(created[0].id);
      setGraphFocusPaperId((prev) => prev || created[0].id);
    }
    setActiveTab('library');
    showToast(`Imported ${created.length} publication${created.length === 1 ? '' : 's'} from BibTeX.`);
    const withDoi = created.filter((p) => Boolean(normalizeDoi(p.doi)));
    if (withDoi.length > 0) {
      void (async () => {
        for (const p of withDoi) {
          await fetchDoiRef.current?.(p, { silent: true });
        }
      })();
    }
  };

  const handleImportPdfPaper = async (
    paperData: Omit<Paper, 'id' | 'addedAt'>,
    file: File,
    extractedText?: string
  ) => {
    const id = `pdfpaper-${Date.now().toString(36)}`;
    const pdfId = `blob-${id}`;
    const pdfName = formatPdfFilename(paperData.title || file.name, paperData.year);
    await savePdfBlob(pdfId, file, pdfName);
    void uploadPdfToDriveBg(pdfId, id, file, pdfName);
    const created: Paper = {
      ...paperData,
      id,
      localPdfId: pdfId,
      localPdfName: pdfName,
      localPdfSize: file.size,
      isOpenAccess: true,
      addedAt: new Date().toISOString(),
      isNew: true,
    };
    setPapers((prev) => dedupeById([created, ...prev]));
    setSelectedPaperId(created.id);
    setGraphFocusPaperId((prev) => prev || created.id);
    syncPaperIfSignedIn(created);
    if (extractedText && extractedText.trim().length > 0) {
      await savePdfText(id, extractedText);
      void uploadTextToDriveBg(id, extractedText);
      setPdfTexts((prev) => ({ ...prev, [id]: extractedText }));
    } else {
      void indexPdfTextInBackground(id, { file, fileName: pdfName });
    }
    setActiveTab('library');
    showToast(`Added "${pdfName}" to library.`);
    if (normalizeDoi(created.doi)) {
      void fetchDoiRef.current?.(created, { silent: true });
    }
  };

  const linkExistingReferencesForPaper = useCallback(
    (
      parentPaper: Paper,
      refEntries: ExtractedReference[],
      currentList: Paper[],
      direction: 'cites' | 'citedBy' = 'cites'
    ): GraphEdge[] => {
      const oaToId = new Map<string, string>();
      const doiToId = new Map<string, string>();
      const titleToId = new Map<string, string>();
      for (const p of currentList) {
        if (p.openAlexId) oaToId.set(p.openAlexId.replace('https://openalex.org/', ''), p.id);
        const d = normalizeDoi(p.doi);
        if (d) doiToId.set(d, p.id);
        const tKey = p.title.toLowerCase().replace(/[^a-z0-9]/g, '');
        if (tKey) titleToId.set(tKey, p.id);
      }

      const existingEdgeKeys = new Set(
        latestStateRef.current.edges.map((e) => `${e.source}->${e.target}`)
      );
      const newEdgesBatch: GraphEdge[] = [];

      for (const ref of refEntries) {
        const cleanOa = ref.openAlexId?.replace('https://openalex.org/', '');
        const normDoi = normalizeDoi(ref.doi);
        const titleKey = ref.title.toLowerCase().replace(/[^a-z0-9]/g, '');
        const matchId =
          (cleanOa && oaToId.get(cleanOa)) ||
          (normDoi && doiToId.get(normDoi)) ||
          (titleKey && titleToId.get(titleKey));

        if (!matchId || matchId === parentPaper.id) continue;

        const sourceId = direction === 'cites' ? parentPaper.id : matchId;
        const targetId = direction === 'cites' ? matchId : parentPaper.id;
        const edgeKey = `${sourceId}->${targetId}`;
        if (!existingEdgeKeys.has(edgeKey)) {
          existingEdgeKeys.add(edgeKey);
          newEdgesBatch.push({
            id: `cit-${sourceId}-${targetId}`,
            source: sourceId,
            target: targetId,
            type: 'citation',
            weight: 1,
            label: 'cites',
          });
        }
      }

      return newEdgesBatch;
    },
    []
  );

  const handleImportFromDoi = (
    result: DoiEnrichmentResult,
    targetFolderId: string,
    includeRefs: boolean
  ) => {
    const norm = normalizeDoi(result.doi);
    const existing = papers.find((p) => norm && normalizeDoi(p.doi) === norm);
    const now = new Date().toISOString();
    const extractedRefs = includeRefs
      ? result.references.map(candidateToExtractedReference)
      : [];

    let primaryPaper: Paper;
    let baseList = papers;

    if (existing) {
      primaryPaper = {
        ...existing,
        ...result.paper,
        id: existing.id,
        folderId: targetFolderId || existing.folderId,
        tags: existing.tags.length ? existing.tags : result.paper.tags,
        notes: existing.notes,
        summary: existing.summary,
        citedRefs: includeRefs
          ? mergeExtractedReferences(existing.citedRefs, extractedRefs)
          : existing.citedRefs,
        citingRefs: existing.citingRefs,
        localPdfId: existing.localPdfId,
        localPdfName: existing.localPdfName,
        localPdfSize: existing.localPdfSize,
        addedAt: existing.addedAt,
        updatedAt: now,
      };
      baseList = papers.map((p) => (p.id === existing.id ? primaryPaper : p));
    } else {
      primaryPaper = {
        ...result.paper,
        citedRefs: includeRefs ? mergeExtractedReferences([], extractedRefs) : undefined,
        folderId: targetFolderId || 'folder-inbox',
        addedAt: now,
        crawlDepth: 0,
        isNew: true,
      };
      baseList = [primaryPaper, ...papers];
    }

    const newEdgesBatch = includeRefs
      ? linkExistingReferencesForPaper(primaryPaper, extractedRefs, baseList, 'cites')
      : [];

    setPapers(dedupeById(baseList));
    if (newEdgesBatch.length > 0) {
      setEdges((prev) => dedupeById([...prev, ...newEdgesBatch]));
    }
    syncPaperIfSignedIn(primaryPaper);
    newEdgesBatch.forEach((e) => syncEdgeIfSignedIn(e));
    setSelectedPaperId(primaryPaper.id);
    setGraphFocusPaperId(primaryPaper.id);
    setActiveTab('library');
    if (primaryPaper.pdfUrl && !primaryPaper.localPdfId) {
      void autoAttachAndIndexPdf(primaryPaper);
    }
    showToast(
      `${existing ? 'Updated' : 'Imported'} DOI record${
        includeRefs
          ? ` (${extractedRefs.length} references saved under Cites, ${newEdgesBatch.length} library links matched)`
          : ''
      }.`
    );
    if (normalizeDoi(primaryPaper.doi)) {
      void fetchDoiRef.current?.(primaryPaper, { silent: true, onlyCitedBy: true });
    }
  };

  const handleFetchFromDoi = async (
    paper: Paper,
    options?: { silent?: boolean; onlyCitedBy?: boolean }
  ) => {
    const silent = Boolean(options?.silent);
    const onlyCitedBy = Boolean(options?.onlyCitedBy);
    const hasDoi = Boolean(normalizeDoi(paper.doi));
    const hasOa = Boolean(paper.openAlexId);
    if (!hasDoi && !hasOa) return;
    setFetchingDoiId(paper.id);
    try {
      let enrichedFields: Partial<Paper> = {};
      let citesEntries: ExtractedReference[] = [];
      let citingEntries: ExtractedReference[] = [];
      const sourcesUsed: string[] = [];

      if (hasDoi && paper.doi && !onlyCitedBy) {
        const result = await enrichPaperFromDoi(
          paper.doi,
          40,
          undefined,
          settings.apiKeys.semanticScholarApiKey
        );
        citesEntries = result.references.map(candidateToExtractedReference);
        sourcesUsed.push(...result.sourcesUsed);
        enrichedFields = {
          title: result.paper.title || paper.title,
          authors: result.paper.authors.length ? result.paper.authors : paper.authors,
          year: result.paper.year || paper.year,
          venue: result.paper.venue || paper.venue,
          volume: result.paper.volume || paper.volume,
          issue: result.paper.issue || paper.issue,
          pages: result.paper.pages || paper.pages,
          citationCount: Math.max(paper.citationCount, result.paper.citationCount),
          referenceCount: Math.max(paper.referenceCount || 0, result.paper.referenceCount || 0),
          pdfUrl: paper.pdfUrl || result.paper.pdfUrl,
          isOpenAccess: Boolean(paper.isOpenAccess || result.paper.isOpenAccess),
          openAlexId: paper.openAlexId || result.paper.openAlexId,
          referencedWorks: result.paper.referencedWorks?.length
            ? result.paper.referencedWorks
            : paper.referencedWorks,
          concepts: result.paper.concepts?.length ? result.paper.concepts : paper.concepts,
          abstract: !isPlaceholderAbstract(result.paper.abstract)
            ? result.paper.abstract
            : paper.abstract,
        };
      }

      const probePaper: Paper = { ...paper, ...enrichedFields };

      // Also fetch incoming "Cited by" works (and outgoing OpenAlex refs if DOI was missing)
      try {
        const citedByRes = await refreshCitedByForPaper(probePaper, 40);
        if (citedByRes) {
          citingEntries = citedByRes.citingWorks.map(candidateToExtractedReference);
          enrichedFields = {
            ...enrichedFields,
            openAlexId: enrichedFields.openAlexId || paper.openAlexId || citedByRes.openAlexId,
            citationCount: Math.max(
              paper.citationCount,
              enrichedFields.citationCount || 0,
              citedByRes.citationCount
            ),
            referencedWorks:
              citedByRes.referencedWorks.length >=
              (enrichedFields.referencedWorks?.length || paper.referencedWorks?.length || 0)
                ? citedByRes.referencedWorks
                : enrichedFields.referencedWorks || paper.referencedWorks,
          };
          if (!sourcesUsed.includes('OpenAlex')) sourcesUsed.push('OpenAlex');
        }
        if (
          !onlyCitedBy &&
          citesEntries.length === 0 &&
          (enrichedFields.openAlexId || paper.openAlexId || paper.doi)
        ) {
          const oaRefs = await fetchOpenAlexReferences({ ...probePaper, ...enrichedFields }, 40);
          citesEntries = oaRefs.map(candidateToExtractedReference);
        }
      } catch {
        // Non-fatal: still keep metadata / Cites obtained above
      }

      let finalUpdated: Paper | undefined;
      const nowIso = new Date().toISOString();
      const applyMerge = (base: Paper): Paper => ({
        ...base,
        ...enrichedFields,
        // Preserve fields that may have been updated concurrently since fetch began
        folderId: base.folderId,
        notes: base.notes,
        summary: base.summary,
        tags: base.tags,
        isNew: base.isNew,
        localPdfId: base.localPdfId || enrichedFields.localPdfId,
        localPdfName: base.localPdfName || enrichedFields.localPdfName,
        localPdfSize: base.localPdfSize || enrichedFields.localPdfSize,
        pdfUrl: base.pdfUrl || enrichedFields.pdfUrl,
        isOpenAccess: Boolean(base.isOpenAccess || enrichedFields.isOpenAccess),
        citationCount: Math.max(base.citationCount, enrichedFields.citationCount || 0),
        referenceCount: Math.max(base.referenceCount || 0, enrichedFields.referenceCount || 0),
        abstract:
          enrichedFields.abstract && !isPlaceholderAbstract(enrichedFields.abstract)
            ? enrichedFields.abstract
            : base.abstract,
        citedRefs:
          citesEntries.length > 0
            ? mergeExtractedReferences(base.citedRefs, citesEntries)
            : base.citedRefs,
        citingRefs:
          citingEntries.length > 0
            ? mergeExtractedReferences(base.citingRefs, citingEntries)
            : base.citingRefs,
        updatedAt: nowIso,
      });

      const currentLatest = latestStateRef.current.papers;
      const hasInLatest = currentLatest.some((p) => p.id === paper.id);
      const nextSnapshot = hasInLatest
        ? currentLatest.map((p) => {
            if (p.id === paper.id) {
              finalUpdated = applyMerge(p);
              return finalUpdated;
            }
            return p;
          })
        : (() => {
            finalUpdated = applyMerge(paper);
            return dedupeById([finalUpdated, ...currentLatest]);
          })();

      setPapers((prev) => {
        if (prev.some((p) => p.id === paper.id)) {
          return prev.map((p) => (p.id === paper.id ? applyMerge(p) : p));
        }
        return prev;
      });

      const resolvedPaper = finalUpdated || applyMerge(paper);
      const newCitesEdges = linkExistingReferencesForPaper(
        resolvedPaper,
        resolvedPaper.citedRefs || [],
        nextSnapshot,
        'cites'
      );
      const newCitedByEdges = linkExistingReferencesForPaper(
        resolvedPaper,
        resolvedPaper.citingRefs || [],
        nextSnapshot,
        'citedBy'
      );
      const newEdgesBatch = dedupeById([...newCitesEdges, ...newCitedByEdges]);

      if (newEdgesBatch.length > 0) {
        setEdges((prev) => dedupeById([...prev, ...newEdgesBatch]));
      }
      syncPaperIfSignedIn(resolvedPaper);
      newEdgesBatch.forEach((e) => syncEdgeIfSignedIn(e));
      if (!onlyCitedBy && resolvedPaper.pdfUrl && !resolvedPaper.localPdfId) {
        void autoAttachAndIndexPdf(resolvedPaper);
      }
      if (!silent) {
        showToast(
          `Read citations (${sourcesUsed.join(' + ') || 'OpenAlex'}): ${citesEntries.length} Cites, ${citingEntries.length} Cited by (${newEdgesBatch.length} library links matched).`
        );
      } else if (citesEntries.length > 0 || citingEntries.length > 0) {
        showToast(
          `Auto-fetched DOI: ${citesEntries.length} Cites, ${citingEntries.length} Cited by${
            newEdgesBatch.length > 0 ? ` (${newEdgesBatch.length} linked)` : ''
          }.`
        );
      }
    } catch (err: unknown) {
      if (!silent) {
        showToast(err instanceof Error ? err.message : 'Could not load citation metadata.', 'error');
      }
    } finally {
      setFetchingDoiId((prev) => (prev === paper.id ? null : prev));
    }
  };
  fetchDoiRef.current = handleFetchFromDoi;

  const handleFetchAbstractFromDoi = async (paper: Paper, customDoi?: string): Promise<boolean> => {
    const rawDoi = (customDoi ?? paper.doi ?? '').trim();
    if (!rawDoi) {
      showToast('Enter a valid DOI to load the abstract.', 'error');
      return false;
    }
    setFetchingAbstractId(paper.id);
    try {
      const result = await fetchAbstractFromDoi(
        rawDoi,
        settings.apiKeys.semanticScholarApiKey
      );
      const updatedPaper: Paper = {
        ...paper,
        doi: result.doi,
        url: paper.url || `https://doi.org/${result.doi}`,
        abstract: result.abstract,
        updatedAt: new Date().toISOString(),
      };
      setPapers((prev) => prev.map((p) => (p.id === paper.id ? updatedPaper : p)));
      syncPaperIfSignedIn(updatedPaper);
      showToast(`Abstract updated from ${result.source} (${result.doi}).`);
      return true;
    } catch (err: unknown) {
      showToast(
        err instanceof Error ? err.message : 'Could not load abstract from DOI.',
        'error'
      );
      return false;
    } finally {
      setFetchingAbstractId(null);
    }
  };

  const handleUpdateAbstract = (paperId: string, abstract: string, doi?: string) => {
    let updated: Paper | undefined;
    setPapers((prev) =>
      prev.map((p) => {
        if (p.id === paperId) {
          updated = {
            ...p,
            abstract,
            ...(doi !== undefined ? { doi: normalizeDoi(doi) || p.doi } : {}),
            updatedAt: new Date().toISOString(),
          };
          return updated;
        }
        return p;
      })
    );
    if (updated) syncPaperIfSignedIn(updated);
    showToast('Abstract saved.');
  };

  const handleExtractRefsFromPdf = async (paper: Paper, uploadedFile?: File) => {
    setExtractingRefsId(paper.id);
    try {
      const result = await extractReferencesFromPdf(paper, uploadedFile);
      if (result.references.length === 0) {
        showToast('No bibliography entries were detected in this PDF.', 'error');
        return;
      }

      // Optionally also attach the uploaded PDF if this paper didn't have a local PDF yet
      let updatedParent: Paper = paper;
      if (uploadedFile && !paper.localPdfId) {
        const pdfId = `pdf-${paper.id}-${Date.now()}`;
        const pdfName = formatPdfFilename(paper.title || uploadedFile.name, paper.year);
        await savePdfBlob(pdfId, uploadedFile, pdfName);
        void uploadPdfToDriveBg(pdfId, paper.id, uploadedFile, pdfName);
        updatedParent = {
          ...paper,
          localPdfId: pdfId,
          localPdfName: pdfName,
          localPdfSize: uploadedFile.size,
          isOpenAccess: true,
        };
      }

      const mergedCitedRefs = mergeExtractedReferences(updatedParent.citedRefs, result.references);
      updatedParent = {
        ...updatedParent,
        citedRefs: mergedCitedRefs,
        updatedAt: new Date().toISOString(),
        ...(updatedParent.summary
          ? {
              summary: {
                ...updatedParent.summary,
                extractedCitations: mergeExtractedReferences(
                  updatedParent.summary.extractedCitations,
                  result.references
                ),
              },
            }
          : {}),
      };

      const nextList = papers.map((p) => (p.id === paper.id ? updatedParent : p));
      const newEdgesBatch = linkExistingReferencesForPaper(
        updatedParent,
        result.references,
        nextList,
        'cites'
      );

      setPapers(nextList);
      if (newEdgesBatch.length > 0) {
        setEdges((prev) => dedupeById([...prev, ...newEdgesBatch]));
      }
      syncPaperIfSignedIn(updatedParent);
      newEdgesBatch.forEach((e) => syncEdgeIfSignedIn(e));
      showToast(
        `Read ${result.references.length} references from PDF into Cites (${newEdgesBatch.length} library links matched; no papers auto-imported).`
      );
    } catch (err: unknown) {
      showToast(
        err instanceof Error ? err.message : 'Could not extract references from PDF.',
        'error'
      );
    } finally {
      setExtractingRefsId(null);
    }
  };

  const handleAddExtractedRef = (
    title: string,
    authors: string[],
    year?: number,
    doi?: string,
    parentPaperId?: string,
    targetFolderId?: string,
    openInReader = false,
    direction: 'cites' | 'citedBy' = 'cites',
    venue?: string,
    openAlexId?: string
  ) => {
    const validTargetFolder =
      targetFolderId && folders.some((f) => f.id === targetFolderId) ? targetFolderId : undefined;
    const norm = normalizeDoi(doi);
    const cleanOa = openAlexId ? openAlexId.replace('https://openalex.org/', '').trim() : undefined;
    const existing = papers.find(
      (p) =>
        (cleanOa && p.openAlexId?.replace('https://openalex.org/', '') === cleanOa) ||
        (norm && normalizeDoi(p.doi) === norm) ||
        p.title.toLowerCase().trim() === title.toLowerCase().trim()
    );
    if (existing) {
      if (parentPaperId && parentPaperId !== existing.id) {
        const sourceId = direction === 'cites' ? parentPaperId : existing.id;
        const targetId = direction === 'cites' ? existing.id : parentPaperId;
        const edgeId = `cit-${sourceId}-${targetId}`;
        const newEdge: GraphEdge = {
          id: edgeId,
          source: sourceId,
          target: targetId,
          type: 'citation',
          weight: 1,
          label: 'cites',
        };
        setEdges((prev) => (prev.some((e) => e.id === edgeId) ? prev : [...prev, newEdge]));
        syncEdgeIfSignedIn(newEdge);
      }
      if (validTargetFolder && existing.folderId !== validTargetFolder) {
        const moved = { ...existing, folderId: validTargetFolder };
        setPapers((prev) => prev.map((p) => (p.id === existing.id ? moved : p)));
        syncPaperIfSignedIn(moved);
        const name = folders.find((f) => f.id === validTargetFolder)?.name || 'folder';
        showToast(`Moved existing reference to "${name}".`);
      } else {
        showToast('Already in library — citation edge linked.');
      }
      if (openInReader) setSelectedPaperId(existing.id);
      return;
    }

    const cat = validTargetFolder
      ? { folderId: validTargetFolder }
      : categorizePaperFallback({ title, abstract: '', tags: [] }, folders);
    const newId = cleanOa ? `oa-${cleanOa}` : `ref-${Date.now().toString(36)}`;
    const newPaper: Paper = {
      id: newId,
      title,
      authors: authors.length ? authors.map((name) => ({ name })) : [{ name: 'Unknown Author' }],
      year: year || new Date().getFullYear(),
      doi: norm,
      openAlexId: cleanOa,
      venue: venue || (direction === 'citedBy' ? 'Citing Paper' : 'Referenced Work'),
      abstract: 'Added manually from Cites / Cited by list. Click "Fetch DOI" to load full metadata and abstract.',
      citationCount: 0,
      source: cleanOa ? 'openalex' : 'manual',
      folderId: cat.folderId,
      tags: [direction === 'citedBy' ? 'Cited By' : 'Reference'],
      addedAt: new Date().toISOString(),
      crawlDepth: 1,
      isNew: !openInReader,
    };
    setPapers((prev) => dedupeById([...prev, newPaper]));
    syncPaperIfSignedIn(newPaper);
    if (parentPaperId) {
      const sourceId = direction === 'cites' ? parentPaperId : newId;
      const targetId = direction === 'cites' ? newId : parentPaperId;
      const newEdge: GraphEdge = {
        id: `cit-${sourceId}-${targetId}`,
        source: sourceId,
        target: targetId,
        type: 'citation',
        weight: 1,
        label: 'cites',
      };
      setEdges((prev) => dedupeById([...prev, newEdge]));
      syncEdgeIfSignedIn(newEdge);
    }
    if (openInReader) handleSelectPaper(newId);
    const folderName = folders.find((f) => f.id === cat.folderId)?.name || 'folder';
    showToast(`Added "${title.slice(0, 40)}" to "${folderName}" and linked citation edge.`);
    if (normalizeDoi(newPaper.doi)) {
      void fetchDoiRef.current?.(newPaper, { silent: true });
    }
  };

  const handleExportBackup = async () => {
    setZipProgress('Preparing database ZIP archive…');
    try {
      const result = await exportDatabaseArchiveZip(
        papers,
        folders,
        edges,
        settings,
        includePdfsInBackup,
        (msg) => setZipProgress(msg)
      );
      showToast(
        `Database ZIP exported: ${result.paperCount} papers, ${result.metadataCount} metadata, ${result.pdfTextCount} texts, ${result.summaryCount} summaries, ${result.notesCount} notes${
          includePdfsInBackup ? `, ${result.pdfCount} PDFs` : ''
        }.`
      );
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Database ZIP export failed.', 'error');
    } finally {
      setZipProgress(null);
    }
  };

  const handleImportBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setZipProgress('Importing database archive…');
    try {
      const archive = await importDatabaseArchiveZip(file);
      const cleanPapers = dedupeById(archive.papers);
      const cleanFolders = archive.folders.length > 0 ? dedupeById(archive.folders) : [INBOX_FOLDER];
      const cleanEdges = dedupeById(archive.edges);

      setPapers(cleanPapers);
      setFolders(cleanFolders);
      setEdges(cleanEdges);
      setSelectedPaperId(cleanPapers[0]?.id || null);
      setGraphFocusPaperId(cleanPapers[0]?.id || null);

      const nextSettings: AppSettings = archive.settings
        ? { ...settings, ...archive.settings, demoMode: false, apiKeys: settings.apiKeys }
        : { ...settings, demoMode: false };
      setSettings(nextSettings);

      let restoredTexts = 0;
      const textMap: Record<string, string> = {};
      const textEntries = Object.entries(archive.pdfTexts);
      if (textEntries.length > 0) {
        for (const [paperId, content] of textEntries) {
          if (typeof content === 'string' && content.length > 0) {
            await savePdfText(paperId, content);
            textMap[paperId] = content;
            restoredTexts++;
          }
        }
        setPdfTexts((prev) => ({ ...prev, ...textMap }));
      }

      let restoredPdfs = 0;
      for (const pdf of archive.localPdfs) {
        await savePdfBlob(pdf.id, pdf.blob, pdf.name);
        restoredPdfs++;
      }

      await saveWorkspaceState(cleanPapers, cleanFolders, cleanEdges);

      if (authUser && getAccessToken()) {
        const mergedTexts = { ...pdfTexts, ...textMap };
        if (hasDriveDataRef.current) {
          setConfirmDialog({
            title: 'Update Google Drive library?',
            message: `Restored ${cleanPapers.length} papers locally in IndexedDB. Overwrite your existing Google Drive library (ScholarGraph/library.json) with this imported archive and upload restored PDFs/texts?`,
            confirmLabel: 'Sync to Drive',
            onConfirm: () => {
              void runFullDriveSync(cleanPapers, cleanFolders, cleanEdges, nextSettings, mergedTexts);
            },
          });
        } else {
          await runFullDriveSync(cleanPapers, cleanFolders, cleanEdges, nextSettings, mergedTexts);
        }
      }

      showToast(
        `Restored ${cleanPapers.length} papers${restoredPdfs ? `, ${restoredPdfs} PDFs` : ''}${
          restoredTexts ? `, ${restoredTexts} PDF texts` : ''
        }.`
      );
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Could not import database archive.', 'error');
    } finally {
      setZipProgress(null);
    }
    e.target.value = '';
  };

  // Recursive Reference Crawler
  const handleStartCrawl = async (config: CrawlConfig) => {
    const seedPaper = papers.find((p) => p.id === config.seedPaperId);
    if (!seedPaper) return;

    const abortController = new AbortController();
    crawlAbortRef.current = abortController;

    const currentPapers = new Map<string, Paper>(papers.map((p) => [p.id, p]));
    const doiToId = new Map<string, string>();
    const titleToId = new Map<string, string>();
    for (const p of papers) {
      const d = normalizeDoi(p.doi);
      if (d) doiToId.set(d, p.id);
      titleToId.set(p.title.toLowerCase().replace(/[^a-z0-9]/g, ''), p.id);
    }

    const existingEdgeKeys = new Set(edges.map((e) => `${e.source}->${e.target}`));

    let frontier: Paper[] = [seedPaper];
    let addedPapers = 0;
    let addedEdges = 0;
    const logs: string[] = [`Starting ${config.depth}-hop crawl from "${seedPaper.title.slice(0, 48)}…" via ${config.source}`];

    setCrawlProgress({
      running: true,
      currentHop: 1,
      totalHops: config.depth,
      processedSeeds: 0,
      totalSeeds: 1,
      addedPapers: 0,
      addedEdges: 0,
      statusMessage: 'Scanning Hop 1 references…',
      logs: [...logs],
    });

    try {
      for (let hop = 1; hop <= config.depth; hop++) {
        if (abortController.signal.aborted) break;
        const nextFrontier: Paper[] = [];
        let processed = 0;

        for (const node of frontier) {
          if (abortController.signal.aborted) break;
          processed++;
          setCrawlProgress((prev) => ({
            ...prev,
            currentHop: hop,
            processedSeeds: processed,
            totalSeeds: frontier.length,
            statusMessage: `Hop ${hop}/${config.depth}: fetching references for ${node.title.slice(0, 36)}…`,
          }));

          let refs: Omit<Paper, 'folderId' | 'addedAt'>[] = [];
          try {
            if (config.source === 'openalex') {
              refs = await fetchOpenAlexReferences(node, config.maxPerHop, abortController.signal);
            } else if (config.source === 'semanticscholar') {
              refs = await fetchSemanticScholarReferences(
                node,
                config.maxPerHop,
                settings.apiKeys.semanticScholarApiKey,
                abortController.signal
              );
            } else {
              refs = await fetchCrossrefReferences(node, config.maxPerHop, abortController.signal);
            }
          } catch (err: unknown) {
            if (abortController.signal.aborted) break;
            logs.push(`Skipped "${node.title.slice(0, 32)}": ${err instanceof Error ? err.message : 'fetch error'}`);
            continue;
          }

          if (refs.length === 0) {
            logs.push(`No upstream references returned for "${node.title.slice(0, 38)}".`);
          }

          const newPapersBatch: Paper[] = [];
          const newEdgesBatch: GraphEdge[] = [];

          for (const candidate of refs.slice(0, config.maxPerHop)) {
            const normDoi = normalizeDoi(candidate.doi);
            const titleKey = candidate.title.toLowerCase().replace(/[^a-z0-9]/g, '');
            let targetId = (normDoi && doiToId.get(normDoi)) || titleToId.get(titleKey);

            if (!targetId) {
              const cat = categorizePaperFallback(candidate, folders);
              targetId = candidate.id;
              let suffix = 1;
              while (currentPapers.has(targetId)) {
                targetId = `${candidate.id}_${suffix++}`;
              }
              const newPaper: Paper = {
                ...candidate,
                id: targetId,
                folderId: cat.folderId,
                tags: Array.from(new Set([...candidate.tags, ...cat.suggestedTags])).slice(0, 5),
                addedAt: new Date().toISOString(),
                crawlDepth: hop,
                isNew: true,
              };
              currentPapers.set(targetId, newPaper);
              if (normDoi) doiToId.set(normDoi, targetId);
              titleToId.set(titleKey, targetId);
              newPapersBatch.push(newPaper);
              nextFrontier.push(newPaper);
              addedPapers++;
            }

            if (targetId && targetId !== node.id) {
              const key = `${node.id}->${targetId}`;
              if (!existingEdgeKeys.has(key)) {
                existingEdgeKeys.add(key);
                newEdgesBatch.push({
                  id: `cit-${node.id}-${targetId}`,
                  source: node.id,
                  target: targetId,
                  type: 'citation',
                  weight: 1,
                  label: 'cites',
                });
                addedEdges++;
              }
            }
          }

          if (newPapersBatch.length > 0) {
            setPapers((prev) => dedupeById([...prev, ...newPapersBatch]));
            newPapersBatch.forEach((p) => syncPaperIfSignedIn(p));
            logs.push(`Hop ${hop}: added ${newPapersBatch.length} papers from "${node.title.slice(0, 32)}".`);
          }
          if (newEdgesBatch.length > 0) {
            setEdges((prev) => dedupeById([...prev, ...newEdgesBatch]));
            newEdgesBatch.forEach((e) => syncEdgeIfSignedIn(e));
          }

          setCrawlProgress((prev) => ({
            ...prev,
            addedPapers,
            addedEdges,
            logs: [...logs],
          }));

          // Brief politeness delay to avoid hammering APIs
          await new Promise((r) => setTimeout(r, 250));
        }

        frontier = nextFrontier.slice(0, config.maxPerHop);
        if (frontier.length === 0) break;
      }

      const stopped = abortController.signal.aborted;
      const doneMsg = stopped
        ? `Crawl stopped by user (${addedPapers} papers, ${addedEdges} edges added).`
        : `Crawl complete: added ${addedPapers} papers and ${addedEdges} citation edges.`;
      logs.push(doneMsg);
      setCrawlProgress((prev) => ({
        ...prev,
        running: false,
        stopped,
        statusMessage: doneMsg,
        logs: [...logs],
      }));
      showToast(doneMsg);
      if (addedEdges > 0) setActiveTab('graph');
    } finally {
      crawlAbortRef.current = null;
    }
  };

  const handleStopCrawl = () => {
    crawlAbortRef.current?.abort();
  };

  const crawlSeedPaper = papers.find((p) => p.id === crawlSeedId) || null;
  const attachedPdfCount = papers.filter((p) => Boolean(p.localPdfId)).length;
  const missingSummariesCount = papers.filter((p) => !p.summary).length;

  // Mandatory authentication gate: no workspace or demo data before sign-in
  if (!authReady) {
    return (
      <div className="h-screen w-full flex items-center justify-center bg-[#f7f8fa] dark:bg-[#0e1117] text-slate-600 dark:text-slate-300">
        <div className="flex flex-col items-center gap-3">
          <div className="w-6 h-6 rounded-full border-2 border-slate-300 dark:border-slate-700 border-t-blue-600 animate-spin" />
          <p className="text-xs font-medium tracking-wide">Loading ScholarGraph…</p>
        </div>
      </div>
    );
  }

  if (!authUser) {
    return (
      <div className="min-h-screen w-full flex flex-col bg-[#f7f8fa] dark:bg-[#0e1117] text-slate-900 dark:text-slate-100">
        <header className="h-14 px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131822] flex items-center justify-between">
          <span className="font-scholar-serif text-lg font-semibold tracking-tight text-slate-950 dark:text-slate-50">
            ScholarGraph
          </span>
          <button
            type="button"
            onClick={() =>
              setSettings((prev) => ({ ...prev, theme: prev.theme === 'dark' ? 'light' : 'dark' }))
            }
            aria-label={`Switch to ${settings.theme === 'dark' ? 'light' : 'dark'} mode`}
            className="p-2 rounded-md text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-300 dark:hover:text-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            {settings.theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131822] p-8 sm:p-10 shadow-sm">
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-blue-700 dark:text-blue-400">
              Private Research Workspace
            </p>
            <h1 className="mt-2 font-scholar-serif text-3xl sm:text-4xl font-semibold tracking-tight text-slate-950 dark:text-slate-50 leading-tight">
              Literature Discovery &amp; Citation Knowledge Graph
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              Sign in with Google to open your personal research library. Your workspace runs locally in IndexedDB and syncs papers, attached PDFs, extracted full text, summaries, and citation edges automatically to your own Google Drive (<span className="font-mono text-xs">ScholarGraph/</span>) — no shared database or predefined demo data.
            </p>

            <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs text-slate-600 dark:text-slate-300">
              <div className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
                <HardDrive className="w-4 h-4 text-blue-700 dark:text-blue-400 mb-1.5" />
                <p className="font-medium text-slate-900 dark:text-slate-100">IndexedDB Cache</p>
                <p className="mt-0.5 text-[11.5px] text-slate-500 dark:text-slate-400">Fast offline-ready local storage</p>
              </div>
              <div className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
                <Cloud className="w-4 h-4 text-emerald-600 dark:text-emerald-400 mb-1.5" />
                <p className="font-medium text-slate-900 dark:text-slate-100">Your Google Drive</p>
                <p className="mt-0.5 text-[11.5px] text-slate-500 dark:text-slate-400">Auto-sync PDFs, texts &amp; library</p>
              </div>
              <div className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
                <Network className="w-4 h-4 text-blue-700 dark:text-blue-400 mb-1.5" />
                <p className="font-medium text-slate-900 dark:text-slate-100">Ego Graph</p>
                <p className="mt-0.5 text-[11.5px] text-slate-500 dark:text-slate-400">Focused n-hop citation map</p>
              </div>
            </div>

            {rememberedUserEmail && !authNotice && (
              <p className="mt-5 text-xs text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-md px-3 py-2">
                Reconnect <strong>{rememberedUserEmail}</strong> to resume syncing with Google Drive.
              </p>
            )}

            {authNotice && (
              <p
                role="alert"
                className="mt-5 text-xs text-rose-800 dark:text-rose-200 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 rounded-md px-3 py-2"
              >
                {authNotice}
              </p>
            )}

            <button
              type="button"
              disabled={isSigningIn}
              onClick={handleSignIn}
              data-testid="signin-gate-button"
              className="mt-7 w-full inline-flex items-center justify-center gap-3 px-4 py-3 rounded-lg text-sm font-medium bg-white text-slate-900 border border-slate-300 hover:bg-slate-50 dark:bg-slate-100 dark:text-slate-950 dark:border-slate-200 dark:hover:bg-white shadow-sm transition-colors disabled:opacity-60"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
              </svg>
              <span>{isSigningIn ? 'Connecting Google Drive…' : 'Sign in with Google'}</span>
              <ArrowRight className="w-4 h-4 ml-1 text-slate-500" />
            </button>
            <p className="mt-3 text-center text-[11px] text-slate-500 dark:text-slate-400">
              Uses app-scoped access (<span className="font-mono">drive.file</span>) — ScholarGraph only touches files it creates.
            </p>
          </div>
        </main>

        {toast && (
          <div
            role="status"
            aria-live="polite"
            className={`fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-md shadow-lg text-xs font-medium border ${
              toast.kind === 'error'
                ? 'bg-rose-950 text-rose-100 border-rose-800'
                : 'bg-slate-900 text-slate-50 border-slate-700 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-300'
            }`}
          >
            {toast.message}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="h-screen w-full flex flex-col overflow-hidden bg-[#f7f8fa] dark:bg-[#0e1117] text-slate-900 dark:text-slate-100">
      {/* Hidden Database Archive Import Input (.zip or legacy .json) */}
      <input
        ref={backupInputRef}
        type="file"
        accept=".zip,application/zip,.json,application/json"
        onChange={handleImportBackupFile}
        className="hidden"
      />

      {/* Top Bar — clean single-row 3-zone workspace header */}
      <header className="h-14 shrink-0 px-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131822] flex items-center justify-between gap-4 z-20">
        {/* Zone 1: Sidebar toggle + single-line Brand wordmark */}
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            aria-label={sidebarOpen ? 'Collapse folder sidebar' : 'Expand folder sidebar'}
            className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            {sidebarOpen ? <PanelLeftClose className="w-4 h-4" /> : <PanelLeft className="w-4 h-4" />}
          </button>
          <span className="font-scholar-serif text-lg font-semibold tracking-tight text-slate-950 dark:text-slate-50 whitespace-nowrap shrink-0">
            ScholarGraph
          </span>
        </div>

        {/* Zone 2: Central Workspace Tab Navigation (desktop) */}
        <nav
          aria-label="Workspace views"
          role="tablist"
          className="hidden md:flex items-center gap-1"
        >
          {NAV_TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Theme Toggle, Settings & Account */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() =>
              setSettings((prev) => ({ ...prev, theme: prev.theme === 'dark' ? 'light' : 'dark' }))
            }
            aria-label={`Switch to ${settings.theme === 'dark' ? 'light' : 'dark'} mode`}
            className="p-2 rounded-md text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-300 dark:hover:text-slate-50 dark:hover:bg-slate-800 transition-colors"
          >
            {settings.theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            aria-label="Open database settings"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <Settings className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Settings</span>
          </button>
          <AccountMenu
            user={authUser}
            authReady={authReady}
            syncing={driveSyncing}
            needsInitialUpload={needsInitialUpload}
            driveNeedsReconnect={driveNeedsReconnect}
            lastSyncedAt={lastSyncedAt}
            onSignIn={handleSignIn}
            onReconnectDrive={handleReconnectDrive}
            onSignOut={handleSignOut}
            onSyncNow={handleDriveSyncNow}
          />
        </div>
      </header>

      {/* Google Drive Reconnect Banner (shown if 1-hour OAuth token expires while working) */}
      {authUser && driveNeedsReconnect && (
        <div className="shrink-0 px-4 py-2 bg-amber-50 dark:bg-amber-950/50 border-b border-amber-200 dark:border-amber-900 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950 dark:text-amber-100">
          <span className="flex items-center gap-2">
            <AlertCircle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
            Google Drive session expired. Changes are saved safely in IndexedDB — reconnect to resume cloud sync.
          </span>
          <button
            type="button"
            disabled={isSigningIn}
            onClick={handleReconnectDrive}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-amber-600 text-white hover:bg-amber-700 disabled:opacity-60 font-medium whitespace-nowrap"
          >
            <RefreshCw className={`w-3 h-3 ${isSigningIn ? 'animate-spin' : ''}`} />
            {isSigningIn ? 'Reconnecting…' : 'Reconnect Google Drive'}
          </button>
        </div>
      )}

      {/* Initial Google Drive Upload Prompt (shown once when Drive folder is empty and local data exists) */}
      {authUser && needsInitialUpload && !uploadBannerDismissed && !driveNeedsReconnect && (
        <div className="shrink-0 px-4 py-2 bg-blue-50 dark:bg-blue-950/50 border-b border-blue-200 dark:border-blue-900 flex flex-wrap items-center justify-between gap-2 text-xs text-blue-950 dark:text-blue-100">
          <span>
            Signed in as <strong>{authUser.email}</strong>. Your <span className="font-mono">ScholarGraph/</span> Drive folder is empty — upload your {papers.length} local papers, {folders.length} folders, PDFs, and texts?
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={driveSyncing}
              onClick={handleDriveSyncNow}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-60 font-medium whitespace-nowrap"
            >
              <Upload className="w-3 h-3" />
              {driveSyncing ? 'Uploading…' : 'Upload to Google Drive'}
            </button>
            <button
              type="button"
              aria-label="Dismiss Drive upload banner"
              onClick={() => setUploadBannerDismissed(true)}
              className="p-1 rounded hover:bg-blue-100 dark:hover:bg-blue-900/60"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Mobile Tab Strip */}
      <nav
        aria-label="Mobile workspace views"
        className="flex md:hidden items-center gap-1 px-3 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131822] overflow-x-auto shrink-0"
      >
        {NAV_TABS.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Main Split Workspace */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        <Sidebar
          open={sidebarOpen}
          folders={folders}
          papers={papers}
          selectedFolderId={selectedFolderId}
          selectedTag={selectedTag}
          libraryFilter={libraryFilter}
          onSelectFolder={(id) => {
            setSelectedFolderId(id);
            if (activeTab === 'search') setActiveTab('library');
          }}
          onSelectTag={(tag) => {
            setSelectedTag(tag);
            if (tag) {
              setLibraryFilter('all');
              if (activeTab === 'search') setActiveTab('library');
            }
          }}
          onSelectLibraryFilter={(filter) => {
            setLibraryFilter(filter);
            if (activeTab === 'search') setActiveTab('library');
          }}
          onCreateFolder={handleCreateFolder}
          onRenameFolder={handleRenameFolder}
          onDeleteFolder={handleDeleteFolder}
          onDropPaperToFolder={handleMovePaper}
          onDropExtractedRefToFolder={(payload, folderId) =>
            handleAddExtractedRef(
              payload.title,
              payload.authors,
              payload.year,
              payload.doi,
              payload.parentPaperId,
              folderId,
              false
            )
          }
          onOpenNotesReport={() => setNotesReportOpen(true)}
          onOpenSummaryReport={() => setSummaryReportOpen(true)}
        />

        <main className="flex-1 min-w-0 h-full overflow-hidden">
          {activeTab === 'search' && (
            <SearchView
              settings={settings}
              libraryPapers={papers}
              onToggleSource={handleToggleSource}
              onAddPaper={handleAddPaperFromSearch}
              onOpenSettings={() => setSettingsOpen(true)}
              onOpenImport={() => setImportOpen(true)}
              initialQuery={pendingAuthorSearch}
            />
          )}

          {activeTab === 'library' && (
            <LibraryView
              papers={papers}
              folders={folders}
              edges={edges}
              selectedFolderId={selectedFolderId}
              selectedTag={selectedTag}
              libraryFilter={libraryFilter}
              selectedPaperId={selectedPaperId}
              onSelectPaper={handleSelectPaper}
              onMovePaper={handleMovePaper}
              onMovePapers={handleMovePapers}
              onDeletePaper={handleDeletePaper}
              onDeletePapers={handleDeletePapers}
              onUpdateTags={handleUpdateTags}
              onUpdateNotes={handleUpdateNotes}
              onAttachPdf={handleAttachPdf}
              onDownloadPdf={handleDownloadPdf}
              onViewPdf={(p, mode = 'pdf') => {
                setViewerMode(mode);
                setViewerPaper(p);
              }}
              onSummarizePaper={handleSummarizePaper}
              onOpenCrawl={(id) => {
                setCrawlSeedId(id);
                setCrawlProgress(INITIAL_CRAWL_PROGRESS);
              }}
              onAddExtractedRef={handleAddExtractedRef}
              onFetchFromDoi={handleFetchFromDoi}
              onFetchAbstractFromDoi={handleFetchAbstractFromDoi}
              onUpdateAbstract={handleUpdateAbstract}
              onUpdateMetadata={handleUpdateMetadata}
              onExtractRefsFromPdf={handleExtractRefsFromPdf}
              onViewInGraph={(paperId) => {
                setGraphFocusPaperId(paperId);
                setActiveTab('graph');
              }}
              pdfTexts={pdfTexts}
              fetchingDoiId={fetchingDoiId}
              fetchingAbstractId={fetchingAbstractId}
              extractingRefsId={extractingRefsId}
              onSearchAuthor={(authorName) => {
                setPendingAuthorSearch({ text: `author: ${authorName}`, nonce: Date.now() });
                setActiveTab('search');
              }}
              onOpenImport={() => setImportOpen(true)}
              onOpenNotesReport={() => setNotesReportOpen(true)}
              summarizingId={summarizingId}
              summarizeError={summarizeError}
            />
          )}

          {activeTab === 'graph' && (
            <KnowledgeGraphView
              papers={papers}
              folders={folders}
              edges={edges}
              isDark={settings.theme === 'dark'}
              focusPaperId={graphFocusPaperId}
              onFocusPaperChange={setGraphFocusPaperId}
              onOpenPaperInReader={(id) => {
                handleSelectPaper(id);
                setActiveTab('library');
              }}
              onOpenCrawl={(id) => {
                setCrawlSeedId(id);
                setCrawlProgress(INITIAL_CRAWL_PROGRESS);
              }}
              onSummarizePaper={handleSummarizePaper}
              summarizingId={summarizingId}
            />
          )}

          {activeTab === 'bibliography' && (
            <BibliographyView
              papers={papers}
              folders={folders}
              selectedFolderId={selectedFolderId}
              selectedTag={selectedTag}
              defaultStyle={settings.defaultBibStyle}
              onChangeDefaultStyle={(style: BibliographyStyle) =>
                setSettings((prev) => ({ ...prev, defaultBibStyle: style }))
              }
            />
          )}
        </main>
      </div>

      {/* Modals */}
      <SettingsModal
        open={settingsOpen}
        settings={settings}
        stats={{
          papers: papers.length,
          folders: folders.length,
          edges: edges.length,
          missingSummaries: missingSummariesCount,
          attachedPdfs: attachedPdfCount,
          indexedPdfTexts: Object.keys(pdfTexts).length,
          doiOrOpenAlexPapers: papers.filter((p) => Boolean(p.openAlexId || normalizeDoi(p.doi))).length,
          drivePdfs: driveAssetCounts.pdfs,
          driveTexts: driveAssetCounts.texts,
          driveMetadata: driveAssetCounts.metadata,
          driveSummaries: driveAssetCounts.summary,
          driveNotes: driveAssetCounts.notes,
        }}
        driveState={{
          syncing: driveSyncing,
          needsReconnect: driveNeedsReconnect,
          lastSyncedAt,
          statusMessage: driveStatusMsg,
          error: driveError,
          reorganize: reorganizeState,
        }}
        onSyncDriveNow={() => void handleDriveSyncNow()}
        onReorganizeLibrary={handleReorganizeLibrary}
        onReconnectDrive={() => void handleReconnectDrive()}
        batchState={batchState}
        citedByState={citedByState}
        includePdfsInBackup={includePdfsInBackup}
        onChangeIncludePdfsInBackup={setIncludePdfsInBackup}
        zipProgress={zipProgress}
        onStartBatchSummarize={handleStartBatchSummarize}
        onStopBatchSummarize={handleStopBatchSummarize}
        onStartRefreshCitedBy={handleStartRefreshCitedBy}
        onStopRefreshCitedBy={handleStopRefreshCitedBy}
        onClose={() => setSettingsOpen(false)}
        onSave={(next) => {
          setSettings(next);
          showToast('Settings saved.');
        }}
        onExportBackup={handleExportBackup}
        onImportBackupClick={() => backupInputRef.current?.click()}
      />

      <ImportModal
        open={importOpen}
        folders={folders}
        onClose={() => setImportOpen(false)}
        onImportPapers={handleImportBibPapers}
        onImportPdfPaper={handleImportPdfPaper}
        onImportFromDoi={handleImportFromDoi}
      />

      <CrawlModal
        open={Boolean(crawlSeedId)}
        seedPaper={crawlSeedPaper}
        progress={crawlProgress}
        onClose={() => {
          if (!crawlProgress.running) setCrawlSeedId(null);
        }}
        onStartCrawl={handleStartCrawl}
        onStopCrawl={handleStopCrawl}
      />

      <PdfViewerModal
        paper={viewerPaper}
        plainText={viewerPaper ? pdfTexts[viewerPaper.id] : undefined}
        initialMode={viewerMode}
        extractingText={Boolean(viewerPaper && extractingTextId === viewerPaper.id)}
        onFetchDrivePdf={handleFetchDrivePdf}
        onExtractText={async (paper) => {
          setExtractingTextId(paper.id);
          try {
            const result = await readPdfWithGemini({
              localPdfId: paper.localPdfId,
              pdfUrl: paper.pdfUrl,
              fileName: paper.localPdfName || paper.title,
            });
            if (result.plainText && result.plainText.trim().length > 0) {
              await savePdfText(paper.id, result.plainText);
              void uploadTextToDriveBg(paper.id, result.plainText);
              setPdfTexts((prev) => ({ ...prev, [paper.id]: result.plainText }));
              showToast(`Extracted ${result.plainText.length.toLocaleString()} chars of searchable text.`);
            } else {
              showToast('No readable text could be extracted from this PDF.', 'error');
            }
          } catch (err: unknown) {
            showToast(
              err instanceof Error ? err.message : 'Could not extract text from this PDF.',
              'error'
            );
          } finally {
            setExtractingTextId(null);
          }
        }}
        onClose={() => setViewerPaper(null)}
        onDownloadPdf={handleDownloadPdf}
      />

      <NotesReportModal
        open={notesReportOpen}
        papers={papers}
        folders={folders}
        selectedFolderId={selectedFolderId}
        onClose={() => setNotesReportOpen(false)}
        onOpenPaperInReader={(paperId) => {
          handleSelectPaper(paperId);
          setActiveTab('library');
          setNotesReportOpen(false);
        }}
        onNotify={showToast}
      />

      <SummaryReportModal
        open={summaryReportOpen}
        papers={papers}
        folders={folders}
        selectedFolderId={selectedFolderId}
        onClose={() => setSummaryReportOpen(false)}
        onOpenPaperInReader={(paperId) => {
          handleSelectPaper(paperId);
          setActiveTab('library');
          setSummaryReportOpen(false);
        }}
        onNotify={showToast}
      />

      {/* Confirmation Modal for Destructive / Overwrite Google Drive Operations */}
      {confirmDialog && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-dialog-title"
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/55 backdrop-blur-[2px] p-4"
        >
          <div className="w-full max-w-md rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#151a23] shadow-xl p-5 space-y-4">
            <h2 id="confirm-dialog-title" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {confirmDialog.title}
            </h2>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-300">
              {confirmDialog.message}
            </p>
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmDialog(null)}
                className="px-3 py-1.5 rounded text-xs font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const fn = confirmDialog.onConfirm;
                  setConfirmDialog(null);
                  void fn();
                }}
                className={`px-3.5 py-1.5 rounded text-xs font-medium text-white ${
                  confirmDialog.destructive
                    ? 'bg-rose-600 hover:bg-rose-700'
                    : 'bg-blue-700 hover:bg-blue-800'
                }`}
              >
                {confirmDialog.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-md shadow-lg text-xs font-medium border transition-opacity ${
            toast.kind === 'error'
              ? 'bg-rose-950 text-rose-100 border-rose-800'
              : 'bg-slate-900 text-slate-50 border-slate-700 dark:bg-slate-100 dark:text-slate-900 dark:border-slate-300'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}
