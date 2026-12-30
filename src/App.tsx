import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  FileText,
  LogIn,
  Moon,
  Network,
  PanelLeft,
  PanelLeftClose,
  Search,
  Settings,
  Sparkles,
  Sun,
  Upload,
  X,
} from 'lucide-react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import type {
  AppSettings,
  BackupPdfFile,
  BibliographyStyle,
  CrawlConfig,
  CrawlProgress,
  GraphEdge,
  Paper,
  SearchSource,
  TopicFolder,
  WorkspaceBackup,
  WorkspaceTab,
} from './types/scholar';
import {
  INBOX_FOLDER,
  base64ToBlob,
  blobToBase64,
  deletePdfBlob,
  deletePdfText,
  getAllPdfBlobs,
  getAllPdfTexts,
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
  exportLibraryAsCategorizedZip,
  extractReferencesFromPdf,
  fetchAbstractFromDoi,
  fetchCrossrefReferences,
  fetchOpenAlexReferences,
  fetchSemanticScholarReferences,
  isPlaceholderAbstract,
  readPdfWithGemini,
  requestGeminiCategorization,
  requestGeminiSummary,
  triggerFileDownload,
  type DoiEnrichmentResult,
} from './services/apiClient';
import {
  categorizePaperFallback,
  dedupeById,
  normalizeDoi,
  stableShortHash,
} from './utils/academicUtils';
import { auth, signInWithGoogle, signOutUser } from './services/firebase';
import {
  deleteCloudEdge,
  deleteCloudFolder,
  deleteCloudPaper,
  ensureUserProfile,
  loadCloudWorkspace,
  saveCloudPreferences,
  uploadWorkspaceToCloud,
  upsertCloudEdge,
  upsertCloudFolder,
  upsertCloudPaper,
} from './services/cloudSync';
import { AccountMenu } from './components/AccountMenu';
import { Sidebar } from './components/Sidebar';
import { SearchView } from './components/SearchView';
import { LibraryView } from './components/LibraryView';
import { KnowledgeGraphView } from './components/KnowledgeGraphView';
import { BibliographyView } from './components/BibliographyView';
import {
  SettingsModal,
  type BatchSummarizeState,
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
  const [selectedPaperId, setSelectedPaperId] = useState<string | null>(null);
  const [graphFocusPaperId, setGraphFocusPaperId] = useState<string | null>(null);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [notesReportOpen, setNotesReportOpen] = useState(false);
  const [summaryReportOpen, setSummaryReportOpen] = useState(false);
  const [includePdfsInBackup, setIncludePdfsInBackup] = useState(true);
  const [batchState, setBatchState] = useState<BatchSummarizeState>(INITIAL_BATCH_STATE);
  const [crawlSeedId, setCrawlSeedId] = useState<string | null>(null);
  const [crawlProgress, setCrawlProgress] = useState<CrawlProgress>(INITIAL_CRAWL_PROGRESS);
  const [viewerPaper, setViewerPaper] = useState<Paper | null>(null);

  const [summarizingId, setSummarizingId] = useState<string | null>(null);
  const [fetchingDoiId, setFetchingDoiId] = useState<string | null>(null);
  const [fetchingAbstractId, setFetchingAbstractId] = useState<string | null>(null);
  const [extractingRefsId, setExtractingRefsId] = useState<string | null>(null);
  const [pendingAuthorSearch, setPendingAuthorSearch] = useState<{ text: string; nonce: number } | null>(null);
  const [summarizeError, setSummarizeError] = useState<string | null>(null);
  const [zipProgress, setZipProgress] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; kind: 'info' | 'error' } | null>(null);

  const [authReady, setAuthReady] = useState(false);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [cloudHydrated, setCloudHydrated] = useState(false);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [needsInitialUpload, setNeedsInitialUpload] = useState(false);
  const [uploadBannerDismissed, setUploadBannerDismissed] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const knownCloudIdsRef = useRef<{
    folders: Set<string>;
    papers: Set<string>;
    edges: Set<string>;
    hasPrefs: boolean;
  }>({
    folders: new Set(),
    papers: new Set(),
    edges: new Set(),
    hasPrefs: false,
  });
  const noteSyncTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const prefsSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const skipNextPrefsSyncRef = useRef(false);

  const crawlAbortRef = useRef<AbortController | null>(null);
  const batchAbortRef = useRef<AbortController | null>(null);
  const backupInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = useCallback((message: string, kind: 'info' | 'error' = 'info') => {
    setToast({ message, kind });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 3600);
  }, []);

  // Hydrate indexed PDF texts from IndexedDB once on mount
  useEffect(() => {
    getAllPdfTexts().then((texts) => setPdfTexts(texts));
    loadWorkspaceState().then((state) => {
      // Keep local workspace available for signed-in users with empty cloud libraries
      setPapers((prev) => (prev.length === 0 ? state.papers : prev));
      setFolders((prev) => (prev.length <= 1 && state.folders.length > 0 ? state.folders : prev));
      setEdges((prev) => (prev.length === 0 ? state.edges : prev));
      setHydrated(true);
    });
  }, []);

  // Persist workspace to IndexedDB only when signed in and hydrated
  useEffect(() => {
    if (!hydrated || !authUser) return;
    saveWorkspaceState(papers, folders, edges);
  }, [papers, folders, edges, hydrated, authUser]);

  // Persist settings and sync .dark class on <html>
  useEffect(() => {
    saveSettings(settings);
    const root = document.documentElement;
    if (settings.theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }

    if (!authUser || !authReady || !cloudHydrated || needsInitialUpload) return;
    if (skipNextPrefsSyncRef.current) {
      skipNextPrefsSyncRef.current = false;
      return;
    }
    if (prefsSyncTimerRef.current) clearTimeout(prefsSyncTimerRef.current);
    prefsSyncTimerRef.current = setTimeout(() => {
      void saveCloudPreferences(authUser.uid, settings, knownCloudIdsRef.current)
        .then(() => setLastSyncedAt(new Date().toISOString()))
        .catch(() => {
          // structured error already logged in handleFirestoreError
        });
    }, 1000);
    return () => {
      if (prefsSyncTimerRef.current) clearTimeout(prefsSyncTimerRef.current);
    };
  }, [settings, authUser, authReady, cloudHydrated, needsInitialUpload]);

  // Listen to Firebase Auth state & hydrate user's cloud library once on sign-in
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
      setAuthReady(true);
      if (!user) {
        knownCloudIdsRef.current = {
          folders: new Set(),
          papers: new Set(),
          edges: new Set(),
          hasPrefs: false,
        };
        setPapers([]);
        setFolders([INBOX_FOLDER]);
        setEdges([]);
        setSelectedPaperId(null);
        setGraphFocusPaperId(null);
        setCloudHydrated(false);
        setNeedsInitialUpload(false);
        setUploadBannerDismissed(false);
        setLastSyncedAt(null);
        return;
      }

      setCloudHydrated(false);
      setCloudSyncing(true);
      void (async () => {
        try {
          await ensureUserProfile(user);
          const snapshot = await loadCloudWorkspace(user.uid);
          knownCloudIdsRef.current = {
            folders: snapshot.knownFolderIds,
            papers: snapshot.knownPaperIds,
            edges: snapshot.knownEdgeIds,
            hasPrefs: snapshot.hasPrefsDoc,
          };
          if (snapshot.hasCloudData) {
            setFolders(snapshot.folders.length ? snapshot.folders : [INBOX_FOLDER]);
            setPapers(snapshot.papers);
            setEdges(snapshot.edges);
            setSelectedPaperId(snapshot.papers[0]?.id || null);
            setGraphFocusPaperId(snapshot.papers[0]?.id || null);
            if (snapshot.preferences) {
              skipNextPrefsSyncRef.current = true;
              setSettings((prev) => ({
                ...prev,
                ...snapshot.preferences,
                demoMode: false,
                apiKeys: prev.apiKeys,
              }));
            }
            setNeedsInitialUpload(false);
            setLastSyncedAt(new Date().toISOString());
          } else {
            // Check local IndexedDB state in case the user has imported backups locally
            const local = await loadWorkspaceState();
            if (local.papers.length > 0) {
              setPapers(local.papers);
              setFolders(local.folders.length ? local.folders : [INBOX_FOLDER]);
              setEdges(local.edges);
              setSelectedPaperId(local.papers[0]?.id || null);
              setGraphFocusPaperId(local.papers[0]?.id || null);
              setNeedsInitialUpload(true);
              setUploadBannerDismissed(false);
            } else {
              setPapers([]);
              setFolders([INBOX_FOLDER]);
              setEdges([]);
              setSelectedPaperId(null);
              setGraphFocusPaperId(null);
              setNeedsInitialUpload(false);
            }
          }
          setCloudHydrated(true);
        } catch (err: unknown) {
          setCloudHydrated(false);
          showToast(
            err instanceof Error ? 'Could not sync cloud workspace.' : 'Cloud sync error.',
            'error'
          );
        } finally {
          setCloudSyncing(false);
        }
      })();
    });
    return () => unsubscribe();
  }, [showToast]);

  const handleSignIn = async () => {
    try {
      await signInWithGoogle();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Sign-in cancelled or failed.';
      if (!msg.includes('popup-closed-by-user')) {
        showToast(msg, 'error');
      }
    }
  };

  const handleSignOut = async () => {
    try {
      batchAbortRef.current?.abort();
      crawlAbortRef.current?.abort();
      await signOutUser();
      showToast('Signed out.');
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Sign-out failed.', 'error');
    }
  };

  const handleCloudSyncNow = async () => {
    if (!authUser) return;
    setCloudSyncing(true);
    try {
      await uploadWorkspaceToCloud(
        authUser.uid,
        papers,
        folders,
        edges,
        settings,
        knownCloudIdsRef.current
      );
      setNeedsInitialUpload(false);
      setLastSyncedAt(new Date().toISOString());
      showToast('Library synced to your cloud account.');
    } catch {
      showToast('Cloud sync failed. Check console for details.', 'error');
    } finally {
      setCloudSyncing(false);
    }
  };

  const syncPaperIfSignedIn = useCallback(
    (paper: Paper) => {
      if (!authUser || !cloudHydrated || needsInitialUpload) return;
      void upsertCloudPaper(authUser.uid, paper, knownCloudIdsRef.current.papers)
        .then(() => setLastSyncedAt(new Date().toISOString()))
        .catch(() => {});
    },
    [authUser, cloudHydrated, needsInitialUpload]
  );

  const syncFolderIfSignedIn = useCallback(
    (folder: TopicFolder) => {
      if (!authUser || !cloudHydrated || needsInitialUpload) return;
      void upsertCloudFolder(authUser.uid, folder, knownCloudIdsRef.current.folders)
        .then(() => setLastSyncedAt(new Date().toISOString()))
        .catch(() => {});
    },
    [authUser, cloudHydrated, needsInitialUpload]
  );

  const syncEdgeIfSignedIn = useCallback(
    (edge: GraphEdge) => {
      if (!authUser || !cloudHydrated || needsInitialUpload) return;
      void upsertCloudEdge(authUser.uid, edge, knownCloudIdsRef.current.edges)
        .then(() => setLastSyncedAt(new Date().toISOString()))
        .catch(() => {});
    },
    [authUser, cloudHydrated, needsInitialUpload]
  );

  // Automatically download & attach available OA PDF, and index searchable plain text in IndexedDB
  const indexPdfTextInBackground = useCallback(
    async (paperId: string, source: { file?: File; localPdfId?: string; fileName?: string }) => {
      try {
        const result = await readPdfWithGemini(source);
        if (result.plainText && result.plainText.trim().length > 0) {
          await savePdfText(paperId, result.plainText);
          setPdfTexts((prev) => ({ ...prev, [paperId]: result.plainText }));
          return true;
        }
      } catch {
        // Swallow 429 or publisher/size errors silently so paper actions never break
      }
      return false;
    },
    []
  );

  const autoAttachAndIndexPdf = useCallback(
    async (paper: Paper) => {
      if (!paper.pdfUrl || paper.localPdfId) return;
      try {
        const downloaded = await downloadOaPdfBlob(paper.pdfUrl);
        if (!downloaded) return;
        const pdfId = `pdf-${paper.id}-${Date.now()}`;
        const safeName = `${paper.title.replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 48) || paper.id}.pdf`;
        await savePdfBlob(pdfId, downloaded.blob, safeName);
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
    [indexPdfTextInBackground, showToast, syncPaperIfSignedIn]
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
      setPapers((prev) => [newPaper, ...prev]);
      syncPaperIfSignedIn(newPaper);
      setGraphFocusPaperId((prev) => prev || newPaper.id);
      const folderName = folders.find((f) => f.id === cat.folderId)?.name || 'Library';
      showToast(`Added to "${folderName}" (${cat.via}).`);
      if (newPaper.pdfUrl && !newPaper.localPdfId) {
        void autoAttachAndIndexPdf(newPaper);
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
      for (const fid of removedFolderIds) {
        void deleteCloudFolder(authUser.uid, fid, knownCloudIdsRef.current.folders).catch(() => {});
      }
      for (const mp of movedPapers) {
        syncPaperIfSignedIn(mp);
      }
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
    if (updated) syncPaperIfSignedIn(updated);
    const name = folders.find((f) => f.id === folderId)?.name || 'folder';
    showToast(`Moved paper to "${name}".`);
  };

  const handleDeletePaper = (paperId: string) => {
    const target = papers.find((p) => p.id === paperId);
    const removedEdges = edges.filter((e) => e.source === paperId || e.target === paperId);
    if (target?.localPdfId) deletePdfBlob(target.localPdfId);
    void deletePdfText(paperId);
    setPdfTexts((prev) => {
      if (!(paperId in prev)) return prev;
      const next = { ...prev };
      delete next[paperId];
      return next;
    });
    setPapers((prev) => prev.filter((p) => p.id !== paperId));
    setEdges((prev) => prev.filter((e) => e.source !== paperId && e.target !== paperId));
    if (authUser && !needsInitialUpload) {
      void deleteCloudPaper(authUser.uid, paperId, knownCloudIdsRef.current.papers).catch(() => {});
      for (const re of removedEdges) {
        void deleteCloudEdge(authUser.uid, re.id, knownCloudIdsRef.current.edges).catch(() => {});
      }
    }
    if (selectedPaperId === paperId) setSelectedPaperId(null);
    if (graphFocusPaperId === paperId) setGraphFocusPaperId(null);
    showToast('Removed publication from library.');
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
      const prevTimer = noteSyncTimersRef.current.get(paperId);
      if (prevTimer) clearTimeout(prevTimer);
      const snapshotPaper = updated;
      noteSyncTimersRef.current.set(
        paperId,
        setTimeout(() => {
          noteSyncTimersRef.current.delete(paperId);
          syncPaperIfSignedIn(snapshotPaper);
        }, 1500)
      );
    }
  };

  const handleAttachPdf = async (paperId: string, file: File) => {
    const pdfId = `pdf-${paperId}-${Date.now()}`;
    await savePdfBlob(pdfId, file, file.name);
    let updated: Paper | undefined;
    setPapers((prev) =>
      prev.map((p) => {
        if (p.id === paperId) {
          updated = {
            ...p,
            localPdfId: pdfId,
            localPdfName: file.name,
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
    showToast(`Attached "${file.name}" — indexing searchable text…`);
    void indexPdfTextInBackground(paperId, { file, fileName: file.name }).then((ok) => {
      if (ok) showToast(`Extracted searchable plain text from "${file.name}".`);
    });
  };

  const handleDownloadPdf = async (paper: Paper) => {
    try {
      await downloadSinglePdf(paper);
      showToast('PDF download started.');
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

  const handleUpdateMetadata = (
    paperId: string,
    updates: Partial<
      Pick<Paper, 'title' | 'authors' | 'year' | 'venue' | 'volume' | 'issue' | 'pages' | 'doi' | 'pdfUrl' | 'abstract'>
    >
  ) => {
    let updated: Paper | undefined;
    setPapers((prev) =>
      prev.map((p) => {
        if (p.id === paperId) {
          updated = {
            ...p,
            ...updates,
            doi: updates.doi !== undefined ? normalizeDoi(updates.doi) : p.doi,
            updatedAt: new Date().toISOString(),
          };
          return updated;
        }
        return p;
      })
    );
    if (updated) {
      syncPaperIfSignedIn(updated);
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
    setPapers((prev) => [...created, ...prev]);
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
  };

  const handleImportPdfPaper = async (
    paperData: Omit<Paper, 'id' | 'addedAt'>,
    file: File,
    extractedText?: string
  ) => {
    const id = `pdfpaper-${Date.now().toString(36)}`;
    const pdfId = `blob-${id}`;
    await savePdfBlob(pdfId, file, file.name);
    const created: Paper = {
      ...paperData,
      id,
      localPdfId: pdfId,
      localPdfName: file.name,
      localPdfSize: file.size,
      isOpenAccess: true,
      addedAt: new Date().toISOString(),
      isNew: true,
    };
    setPapers((prev) => [created, ...prev]);
    setSelectedPaperId(created.id);
    setGraphFocusPaperId((prev) => prev || created.id);
    syncPaperIfSignedIn(created);
    if (extractedText && extractedText.trim().length > 0) {
      await savePdfText(id, extractedText);
      setPdfTexts((prev) => ({ ...prev, [id]: extractedText }));
    } else {
      void indexPdfTextInBackground(id, { file, fileName: file.name });
    }
    setActiveTab('library');
    showToast(`Added "${file.name}" to library.`);
  };

  const mergeReferencesForPaper = useCallback(
    (
      parentPaper: Paper,
      refCandidates: Omit<Paper, 'folderId' | 'addedAt'>[],
      currentList: Paper[]
    ) => {
      const doiToId = new Map<string, string>();
      const titleToId = new Map<string, string>();
      const usedIds = new Set<string>();
      for (const p of currentList) {
        usedIds.add(p.id);
        const d = normalizeDoi(p.doi);
        if (d) doiToId.set(d, p.id);
        titleToId.set(p.title.toLowerCase().replace(/[^a-z0-9]/g, ''), p.id);
      }

      const existingEdgeKeys = new Set(edges.map((e) => `${e.source}->${e.target}`));
      const newPapersBatch: Paper[] = [];
      const newEdgesBatch: GraphEdge[] = [];

      for (const candidate of refCandidates) {
        const normDoi = normalizeDoi(candidate.doi);
        const titleKey = candidate.title.toLowerCase().replace(/[^a-z0-9]/g, '');
        let targetId = (normDoi && doiToId.get(normDoi)) || titleToId.get(titleKey);

        if (!targetId) {
          const cat = categorizePaperFallback(candidate, folders);
          targetId = candidate.id;
          let suffix = 1;
          while (usedIds.has(targetId)) {
            targetId = `${candidate.id}_${suffix++}`;
          }
          usedIds.add(targetId);
          const refPaper: Paper = {
            ...candidate,
            id: targetId,
            folderId: cat.folderId,
            tags: Array.from(new Set([...candidate.tags, ...cat.suggestedTags])).slice(0, 5),
            addedAt: new Date().toISOString(),
            crawlDepth: (parentPaper.crawlDepth || 0) + 1,
            isNew: true,
          };
          if (normDoi) doiToId.set(normDoi, targetId);
          titleToId.set(titleKey, targetId);
          newPapersBatch.push(refPaper);
        }

        if (targetId && targetId !== parentPaper.id) {
          const edgeKey = `${parentPaper.id}->${targetId}`;
          if (!existingEdgeKeys.has(edgeKey)) {
            existingEdgeKeys.add(edgeKey);
            newEdgesBatch.push({
              id: `cit-${parentPaper.id}-${targetId}`,
              source: parentPaper.id,
              target: targetId,
              type: 'citation',
              weight: 1,
              label: 'cites',
            });
          }
        }
      }

      return { newPapersBatch, newEdgesBatch };
    },
    [edges, folders]
  );

  const handleImportFromDoi = (
    result: DoiEnrichmentResult,
    targetFolderId: string,
    includeRefs: boolean
  ) => {
    const norm = normalizeDoi(result.doi);
    const existing = papers.find((p) => norm && normalizeDoi(p.doi) === norm);
    const now = new Date().toISOString();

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
        folderId: targetFolderId || 'folder-inbox',
        addedAt: now,
        crawlDepth: 0,
        isNew: true,
      };
      baseList = [primaryPaper, ...papers];
    }

    const { newPapersBatch, newEdgesBatch } = includeRefs
      ? mergeReferencesForPaper(primaryPaper, result.references, baseList)
      : { newPapersBatch: [] as Paper[], newEdgesBatch: [] as GraphEdge[] };

    setPapers(dedupeById([...baseList, ...newPapersBatch]));
    if (newEdgesBatch.length > 0) {
      setEdges((prev) => dedupeById([...prev, ...newEdgesBatch]));
    }
    syncPaperIfSignedIn(primaryPaper);
    newPapersBatch.forEach((p) => syncPaperIfSignedIn(p));
    newEdgesBatch.forEach((e) => syncEdgeIfSignedIn(e));
    setSelectedPaperId(primaryPaper.id);
    setGraphFocusPaperId(primaryPaper.id);
    setActiveTab('library');
    if (primaryPaper.pdfUrl && !primaryPaper.localPdfId) {
      void autoAttachAndIndexPdf(primaryPaper);
    }
    showToast(
      `${existing ? 'Updated' : 'Imported'} DOI record${
        includeRefs ? ` and linked ${newEdgesBatch.length} references` : ''
      }.`
    );
  };

  const handleFetchFromDoi = async (paper: Paper) => {
    if (!paper.doi) return;
    setFetchingDoiId(paper.id);
    try {
      const result = await enrichPaperFromDoi(
        paper.doi,
        15,
        undefined,
        settings.apiKeys.semanticScholarApiKey
      );
      const updatedPaper: Paper = {
        ...paper,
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
        updatedAt: new Date().toISOString(),
      };

      const nextList = papers.map((p) => (p.id === paper.id ? updatedPaper : p));
      const { newPapersBatch, newEdgesBatch } = mergeReferencesForPaper(
        updatedPaper,
        result.references,
        nextList
      );

      setPapers(dedupeById([...nextList, ...newPapersBatch]));
      if (newEdgesBatch.length > 0) {
        setEdges((prev) => dedupeById([...prev, ...newEdgesBatch]));
      }
      syncPaperIfSignedIn(updatedPaper);
      newPapersBatch.forEach((p) => syncPaperIfSignedIn(p));
      newEdgesBatch.forEach((e) => syncEdgeIfSignedIn(e));
      if (updatedPaper.pdfUrl && !updatedPaper.localPdfId) {
        void autoAttachAndIndexPdf(updatedPaper);
      }
      showToast(
        `Loaded metadata (${result.sourcesUsed.join(' + ')}): ${newPapersBatch.length} new references, ${newEdgesBatch.length} links.`
      );
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Could not load DOI metadata.', 'error');
    } finally {
      setFetchingDoiId(null);
    }
  };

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

      const refCandidates: Omit<Paper, 'folderId' | 'addedAt'>[] = result.references.map((ref, idx) => {
        const normDoi = normalizeDoi(ref.doi);
        const rawKey = normDoi || `${ref.title}|${ref.authors.join(',')}|${ref.year || ''}|${idx}`;
        const slug = rawKey.replace(/[^a-zA-Z0-9]/g, '_').slice(0, 22);
        return {
          id: `pdf-ref-${slug}_${stableShortHash(rawKey)}`,
          title: ref.title,
          authors: ref.authors.length
            ? ref.authors.map((name) => ({ name }))
            : [{ name: 'Unknown Author' }],
          year: ref.year || paper.year || new Date().getFullYear(),
          venue: ref.venue || 'Extracted from PDF',
          doi: normDoi,
          abstract: 'Extracted from PDF bibliography. Use "Fetch from DOI" or Search to load the full abstract.',
          citationCount: 0,
          source: 'pdf',
          tags: ['PDF Reference'],
        };
      });

      // Optionally also attach the uploaded PDF if this paper didn't have a local PDF yet
      let updatedParent = paper;
      if (uploadedFile && !paper.localPdfId) {
        const pdfId = `pdf-${paper.id}-${Date.now()}`;
        await savePdfBlob(pdfId, uploadedFile, uploadedFile.name);
        updatedParent = {
          ...paper,
          localPdfId: pdfId,
          localPdfName: uploadedFile.name,
          localPdfSize: uploadedFile.size,
          isOpenAccess: true,
          updatedAt: new Date().toISOString(),
        };
      }

      // Keep summary.extractedCitations synced if paper already has a summary
      if (updatedParent.summary) {
        const existingKeys = new Set(
          (updatedParent.summary.extractedCitations || []).map(
            (c) => normalizeDoi(c.doi) || c.title.toLowerCase().replace(/[^a-z0-9]/g, '')
          )
        );
        const extraCitations = result.references.filter((c) => {
          const key = normalizeDoi(c.doi) || c.title.toLowerCase().replace(/[^a-z0-9]/g, '');
          if (!key || existingKeys.has(key)) return false;
          existingKeys.add(key);
          return true;
        });
        if (extraCitations.length > 0) {
          updatedParent = {
            ...updatedParent,
            summary: {
              ...updatedParent.summary,
              extractedCitations: [
                ...(updatedParent.summary.extractedCitations || []),
                ...extraCitations,
              ],
            },
          };
        }
      }

      const nextList = papers.map((p) => (p.id === paper.id ? updatedParent : p));
      const { newPapersBatch, newEdgesBatch } = mergeReferencesForPaper(
        updatedParent,
        refCandidates,
        nextList
      );

      setPapers(dedupeById([...nextList, ...newPapersBatch]));
      if (newEdgesBatch.length > 0) {
        setEdges((prev) => dedupeById([...prev, ...newEdgesBatch]));
      }
      syncPaperIfSignedIn(updatedParent);
      newPapersBatch.forEach((p) => syncPaperIfSignedIn(p));
      newEdgesBatch.forEach((e) => syncEdgeIfSignedIn(e));
      showToast(
        `Extracted ${result.references.length} references from PDF (${newPapersBatch.length} new, ${newEdgesBatch.length} citation links added).`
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
    openInReader = false
  ) => {
    const validTargetFolder =
      targetFolderId && folders.some((f) => f.id === targetFolderId) ? targetFolderId : undefined;
    const norm = normalizeDoi(doi);
    const existing = papers.find(
      (p) =>
        (norm && normalizeDoi(p.doi) === norm) ||
        p.title.toLowerCase().trim() === title.toLowerCase().trim()
    );
    if (existing) {
      if (parentPaperId && parentPaperId !== existing.id) {
        const edgeId = `cit-${parentPaperId}-${existing.id}`;
        const newEdge: GraphEdge = {
          id: edgeId,
          source: parentPaperId,
          target: existing.id,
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
    const newId = `ref-${Date.now().toString(36)}`;
    const newPaper: Paper = {
      id: newId,
      title,
      authors: authors.length ? authors.map((name) => ({ name })) : [{ name: 'Unknown Author' }],
      year: year || new Date().getFullYear(),
      doi: norm,
      venue: 'Extracted Reference',
      abstract: 'Added from structured AI citation extraction. Run Search or Crawl to enrich metadata.',
      citationCount: 0,
      source: 'manual',
      folderId: cat.folderId,
      tags: ['Extracted Reference'],
      addedAt: new Date().toISOString(),
      crawlDepth: 1,
      isNew: !openInReader,
    };
    setPapers((prev) => dedupeById([...prev, newPaper]));
    syncPaperIfSignedIn(newPaper);
    if (parentPaperId) {
      const newEdge: GraphEdge = {
        id: `cit-${parentPaperId}-${newId}`,
        source: parentPaperId,
        target: newId,
        type: 'citation',
        weight: 1,
        label: 'cites',
      };
      setEdges((prev) => dedupeById([...prev, newEdge]));
      syncEdgeIfSignedIn(newEdge);
    }
    if (openInReader) handleSelectPaper(newId);
    const folderName = folders.find((f) => f.id === cat.folderId)?.name || 'folder';
    showToast(`Added extracted reference to "${folderName}" and linked citation edge.`);
  };

  const handleDownloadZip = async () => {
    setZipProgress('Preparing categorized library archive…');
    try {
      const result = await exportLibraryAsCategorizedZip(papers, folders, (msg) =>
        setZipProgress(msg)
      );
      showToast(
        `ZIP ready: ${result.attachedCount} local + ${result.downloadedCount} OA PDFs packaged${
          result.failedCount ? ` (${result.failedCount} publisher-blocked; metadata saved)` : ''
        }.`
      );
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'ZIP export failed.', 'error');
    } finally {
      setZipProgress(null);
    }
  };

  const handleExportBackup = async () => {
    try {
      const storedTexts = await getAllPdfTexts();
      let localPdfs: BackupPdfFile[] | undefined;
      if (includePdfsInBackup) {
        const blobs = await getAllPdfBlobs();
        localPdfs = [];
        for (const item of blobs) {
          const base64 = await blobToBase64(item.blob);
          localPdfs.push({
            id: item.id,
            name: item.name,
            mimeType: item.blob.type || 'application/pdf',
            base64,
          });
        }
      }
      const backup: WorkspaceBackup = {
        version: '2.0.0',
        exportedAt: new Date().toISOString(),
        papers,
        folders,
        edges,
        pdfTexts: storedTexts,
        ...(localPdfs ? { localPdfs } : {}),
        settings: {
          demoMode: false,
          activeSources: settings.activeSources,
          defaultBibStyle: settings.defaultBibStyle,
          theme: settings.theme,
          autoCategorizeOnIngest: settings.autoCategorizeOnIngest,
        },
      };
      triggerFileDownload(
        JSON.stringify(backup),
        `ScholarGraph_Backup_${new Date().toISOString().slice(0, 10)}.json`,
        'application/json'
      );
      showToast(
        `Backup exported: ${papers.length} papers, ${Object.keys(storedTexts).length} PDF texts${
          localPdfs ? `, ${localPdfs.length} PDFs` : ''
        }.`
      );
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Backup export failed.', 'error');
    }
  };

  const handleImportBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as WorkspaceBackup;
      if (!Array.isArray(parsed.papers) || !Array.isArray(parsed.folders)) {
        throw new Error('Invalid backup JSON structure.');
      }
      const cleanPapers = dedupeById(parsed.papers);
      const cleanFolders = parsed.folders.length > 0 ? dedupeById(parsed.folders) : [INBOX_FOLDER];
      const cleanEdges = Array.isArray(parsed.edges) ? dedupeById(parsed.edges) : [];

      setPapers(cleanPapers);
      setFolders(cleanFolders);
      setEdges(cleanEdges);
      setSelectedPaperId(cleanPapers[0]?.id || null);
      setGraphFocusPaperId(cleanPapers[0]?.id || null);

      const nextSettings: AppSettings = parsed.settings
        ? { ...settings, ...parsed.settings, demoMode: false, apiKeys: settings.apiKeys }
        : { ...settings, demoMode: false };
      setSettings(nextSettings);

      let restoredTexts = 0;
      if (parsed.pdfTexts && typeof parsed.pdfTexts === 'object') {
        const entries = Object.entries(parsed.pdfTexts);
        const textMap: Record<string, string> = {};
        for (const [paperId, content] of entries) {
          if (typeof content === 'string' && content.length > 0) {
            await savePdfText(paperId, content);
            textMap[paperId] = content;
            restoredTexts++;
          }
        }
        setPdfTexts((prev) => ({ ...prev, ...textMap }));
      }

      let restoredPdfs = 0;
      if (Array.isArray(parsed.localPdfs)) {
        for (const pdf of parsed.localPdfs) {
          if (pdf?.id && pdf?.base64) {
            const blob = base64ToBlob(pdf.base64, pdf.mimeType || 'application/pdf');
            await savePdfBlob(pdf.id, blob, pdf.name || `${pdf.id}.pdf`);
            restoredPdfs++;
          }
        }
      }

      await saveWorkspaceState(cleanPapers, cleanFolders, cleanEdges);

      if (authUser) {
        setCloudSyncing(true);
        try {
          await uploadWorkspaceToCloud(
            authUser.uid,
            cleanPapers,
            cleanFolders,
            cleanEdges,
            nextSettings,
            knownCloudIdsRef.current
          );
          setNeedsInitialUpload(false);
          setLastSyncedAt(new Date().toISOString());
        } finally {
          setCloudSyncing(false);
        }
      }

      showToast(
        `Restored ${cleanPapers.length} papers${restoredPdfs ? `, ${restoredPdfs} PDFs` : ''}${
          restoredTexts ? `, ${restoredTexts} PDF texts` : ''
        }.`
      );
    } catch (err: unknown) {
      showToast(err instanceof Error ? err.message : 'Could not import backup.', 'error');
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
              Sign in to access your personal research library. There is no predefined demo database — every paper, attached PDF, extracted full text, summary, and citation edge belongs exclusively to your account.
            </p>

            <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs text-slate-600 dark:text-slate-300">
              <div className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
                <Search className="w-4 h-4 text-blue-700 dark:text-blue-400 mb-1.5" />
                <p className="font-medium text-slate-900 dark:text-slate-100">DOI &amp; PDF Import</p>
                <p className="mt-0.5 text-[11.5px] text-slate-500 dark:text-slate-400">OpenAlex, Crossref, AI extraction</p>
              </div>
              <div className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
                <Sparkles className="w-4 h-4 text-blue-700 dark:text-blue-400 mb-1.5" />
                <p className="font-medium text-slate-900 dark:text-slate-100">AI Summaries</p>
                <p className="mt-0.5 text-[11.5px] text-slate-500 dark:text-slate-400">Batch briefs &amp; topic reports</p>
              </div>
              <div className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50">
                <Network className="w-4 h-4 text-blue-700 dark:text-blue-400 mb-1.5" />
                <p className="font-medium text-slate-900 dark:text-slate-100">Ego Graph</p>
                <p className="mt-0.5 text-[11.5px] text-slate-500 dark:text-slate-400">Focused n-hop citation map</p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleSignIn}
              data-testid="signin-gate-button"
              className="mt-7 w-full inline-flex items-center justify-center gap-2.5 px-4 py-3 rounded-lg text-sm font-medium bg-slate-950 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-950 dark:hover:bg-white transition-colors"
            >
              <LogIn className="w-4 h-4" />
              <span>Sign in with Google</span>
              <ArrowRight className="w-4 h-4 ml-1" />
            </button>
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
      {/* Hidden Backup Import Input */}
      <input
        ref={backupInputRef}
        type="file"
        accept=".json,application/json"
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
            syncing={cloudSyncing}
            needsInitialUpload={needsInitialUpload}
            lastSyncedAt={lastSyncedAt}
            onSignIn={handleSignIn}
            onSignOut={handleSignOut}
            onSyncNow={handleCloudSyncNow}
          />
        </div>
      </header>

      {/* Initial Cloud Upload Prompt (shown once when signed in to an empty cloud account) */}
      {authUser && needsInitialUpload && !uploadBannerDismissed && (
        <div className="shrink-0 px-4 py-2 bg-blue-50 dark:bg-blue-950/50 border-b border-blue-200 dark:border-blue-900 flex flex-wrap items-center justify-between gap-2 text-xs text-blue-950 dark:text-blue-100">
          <span>
            Signed in as <strong>{authUser.email}</strong>. Your cloud library is currently empty — upload your {papers.length} local papers and {folders.length} folders?
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={cloudSyncing}
              onClick={handleCloudSyncNow}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-blue-700 text-white hover:bg-blue-800 disabled:opacity-60 font-medium whitespace-nowrap"
            >
              <Upload className="w-3 h-3" />
              {cloudSyncing ? 'Uploading…' : 'Upload to Cloud'}
            </button>
            <button
              type="button"
              aria-label="Dismiss cloud upload banner"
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
          onSelectFolder={(id) => {
            setSelectedFolderId(id);
            if (activeTab === 'search') setActiveTab('library');
          }}
          onSelectTag={(tag) => {
            setSelectedTag(tag);
            if (tag && activeTab === 'search') setActiveTab('library');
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
          onDownloadZip={handleDownloadZip}
          onExportBackup={handleExportBackup}
          onImportBackupClick={() => backupInputRef.current?.click()}
          onOpenNotesReport={() => setNotesReportOpen(true)}
          onOpenSummaryReport={() => setSummaryReportOpen(true)}
          zipProgress={zipProgress}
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
              selectedPaperId={selectedPaperId}
              onSelectPaper={handleSelectPaper}
              onMovePaper={handleMovePaper}
              onDeletePaper={handleDeletePaper}
              onUpdateTags={handleUpdateTags}
              onUpdateNotes={handleUpdateNotes}
              onAttachPdf={handleAttachPdf}
              onDownloadPdf={handleDownloadPdf}
              onViewPdf={(p) => setViewerPaper(p)}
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
        }}
        batchState={batchState}
        includePdfsInBackup={includePdfsInBackup}
        onChangeIncludePdfsInBackup={setIncludePdfsInBackup}
        onStartBatchSummarize={handleStartBatchSummarize}
        onStopBatchSummarize={handleStopBatchSummarize}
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
