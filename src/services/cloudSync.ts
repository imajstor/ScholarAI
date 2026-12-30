import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type {
  AISummary,
  AppSettings,
  GraphEdge,
  Paper,
  SearchSource,
  TopicFolder,
} from '../types/scholar';
import { dedupeById, stableShortHash } from '../utils/academicUtils';
import { OperationType, db, handleFirestoreError } from './firebase';

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const VALID_HEX_REGEX = /^#[0-9A-Fa-f]{3,8}$/;
const VALID_SEARCH_SOURCES = new Set<SearchSource>([
  'openalex',
  'crossref',
  'europepmc',
  'semanticscholar',
  'scopus',
  'wos',
]);
const VALID_PAPER_SOURCES = new Set<Paper['source']>([
  'openalex',
  'crossref',
  'europepmc',
  'semanticscholar',
  'scopus',
  'wos',
  'bibtex',
  'pdf',
  'manual',
]);
const VALID_BIB_STYLES = new Set(['apa7', 'mla9', 'chicago', 'ieee', 'harvard', 'mdpi']);

export function toFirestoreDocId(rawId: string): string {
  const trimmed = (rawId || '').trim();
  if (trimmed && trimmed.length <= 128 && VALID_ID_REGEX.test(trimmed)) {
    return trimmed;
  }
  const cleaned = trimmed.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_').slice(0, 96);
  const hash = stableShortHash(trimmed || String(Date.now()));
  return `${cleaned || 'doc'}_${hash}`.slice(0, 128);
}

function clampStr(val: string | undefined | null, maxLen: number): string {
  return (val ?? '').toString().slice(0, maxLen);
}

function sanitizeSummary(summary: AISummary): Record<string, unknown> {
  return {
    tldr: clampStr(summary.tldr, 3000),
    researchProblem: clampStr(summary.researchProblem, 3000),
    methodology: clampStr(summary.methodology, 3000),
    keyFindings: (summary.keyFindings || []).slice(0, 25).map((f) => clampStr(f, 500)),
    limitationsAndFutureWork: clampStr(summary.limitationsAndFutureWork, 3000),
    extractedCitations: (summary.extractedCitations || []).slice(0, 50).map((c) => ({
      title: clampStr(c.title, 400),
      authors: (c.authors || []).slice(0, 20).map((a) => clampStr(a, 120)),
      ...(typeof c.year === 'number' && Number.isFinite(c.year) ? { year: Math.round(c.year) } : {}),
      ...(c.doi ? { doi: clampStr(c.doi, 200) } : {}),
    })),
    generatedAt: clampStr(summary.generatedAt || new Date().toISOString(), 64),
    model: clampStr(summary.model || 'gemini-helium', 120),
  };
}

function buildFolderData(folder: TopicFolder, uid: string) {
  const safeId = toFirestoreDocId(folder.id);
  const safeParent = folder.parentId ? toFirestoreDocId(folder.parentId) : '';
  const color = VALID_HEX_REGEX.test(folder.color) ? folder.color : '#2563EB';
  return {
    docId: safeId,
    data: {
      id: safeId,
      ownerId: uid,
      name: clampStr(folder.name.trim() || 'Untitled Folder', 120),
      parentId: safeParent,
      color,
    },
  };
}

function buildPaperData(paper: Paper, uid: string) {
  const safeId = toFirestoreDocId(paper.id);
  const safeFolderId = toFirestoreDocId(paper.folderId || 'folder-inbox');
  const source: Paper['source'] = VALID_PAPER_SOURCES.has(paper.source) ? paper.source : 'manual';
  const yearNum = Number.isFinite(paper.year) ? Math.min(2100, Math.max(1000, Math.round(paper.year))) : new Date().getFullYear();
  const citNum = Number.isFinite(paper.citationCount) ? Math.max(0, Math.round(paper.citationCount)) : 0;
  const authors = (paper.authors || []).slice(0, 50).map((a) => ({
    name: clampStr(a.name || 'Unknown Author', 120),
    ...(a.orcid ? { orcid: clampStr(a.orcid, 64) } : {}),
  }));
  const tags = Array.from(new Set((paper.tags || []).map((t) => clampStr(t.trim(), 120)).filter(Boolean))).slice(0, 25);
  const concepts = Array.from(new Set((paper.concepts || []).map((c) => clampStr(c.trim(), 120)).filter(Boolean))).slice(0, 25);

  const data: Record<string, unknown> = {
    id: safeId,
    ownerId: uid,
    folderId: safeFolderId,
    title: clampStr(paper.title.trim() || 'Untitled Publication', 500),
    authors,
    year: yearNum,
    venue: clampStr(paper.venue || '', 300),
    abstract: clampStr(paper.abstract || '', 12000),
    citationCount: citNum,
    source,
    tags,
    addedAt: clampStr(paper.addedAt || new Date().toISOString(), 64),
  };

  if (paper.doi) data.doi = clampStr(paper.doi, 200);
  if (paper.volume) data.volume = clampStr(paper.volume, 64);
  if (paper.issue) data.issue = clampStr(paper.issue, 64);
  if (paper.pages) data.pages = clampStr(paper.pages, 64);
  if (paper.pdfUrl) data.pdfUrl = clampStr(paper.pdfUrl, 1000);
  if (paper.url) data.url = clampStr(paper.url, 1000);
  if (typeof paper.isOpenAccess === 'boolean') data.isOpenAccess = paper.isOpenAccess;
  if (typeof paper.isNew === 'boolean') data.isNew = paper.isNew;
  if (concepts.length > 0) data.concepts = concepts;
  if (typeof paper.notes === 'string') data.notes = clampStr(paper.notes, 10000);
  if (typeof paper.crawlDepth === 'number' && Number.isFinite(paper.crawlDepth)) {
    data.crawlDepth = Math.min(5, Math.max(0, Math.round(paper.crawlDepth)));
  }
  if (paper.summary) data.summary = sanitizeSummary(paper.summary);

  return { docId: safeId, data };
}

function buildEdgeData(edge: GraphEdge, uid: string) {
  const safeId = toFirestoreDocId(edge.id);
  const safeSource = toFirestoreDocId(edge.source);
  const safeTarget = toFirestoreDocId(edge.target);
  const weight = Number.isFinite(edge.weight) ? Math.min(100, Math.max(0, edge.weight)) : 1;
  const data: Record<string, unknown> = {
    id: safeId,
    ownerId: uid,
    source: safeSource,
    target: safeTarget,
    type: edge.type === 'similarity' ? 'similarity' : 'citation',
    weight,
  };
  if (edge.label) data.label = clampStr(edge.label, 64);
  return { docId: safeId, data };
}

function buildPrefsData(settings: AppSettings, uid: string) {
  return {
    ownerId: uid,
    defaultBibStyle: VALID_BIB_STYLES.has(settings.defaultBibStyle) ? settings.defaultBibStyle : 'apa7',
    theme: settings.theme === 'dark' ? 'dark' : 'light',
    demoMode: Boolean(settings.demoMode),
    autoCategorizeOnIngest: Boolean(settings.autoCategorizeOnIngest),
    activeSources: (settings.activeSources || []).filter((s) => VALID_SEARCH_SOURCES.has(s)).slice(0, 10),
  };
}

export async function ensureUserProfile(user: User): Promise<void> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  const email = user.email || '';
  if (!email) return;
  const displayName = clampStr(user.displayName || email.split('@')[0] || 'Scholar', 120);
  const photoURL = user.photoURL ? clampStr(user.photoURL, 500) : undefined;

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        displayName,
        email: clampStr(email, 254),
        ...(photoURL ? { photoURL } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existing = snap.data();
      const changed =
        existing.displayName !== displayName ||
        existing.email !== email ||
        (photoURL && existing.photoURL !== photoURL);
      if (changed) {
        await updateDoc(ref, {
          displayName,
          email: clampStr(email, 254),
          ...(photoURL ? { photoURL } : {}),
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export interface CloudWorkspaceSnapshot {
  hasCloudData: boolean;
  folders: TopicFolder[];
  papers: Paper[];
  edges: GraphEdge[];
  preferences: Partial<Pick<AppSettings, 'defaultBibStyle' | 'theme' | 'demoMode' | 'autoCategorizeOnIngest' | 'activeSources'>> | null;
  knownFolderIds: Set<string>;
  knownPaperIds: Set<string>;
  knownEdgeIds: Set<string>;
  hasPrefsDoc: boolean;
}

export async function loadCloudWorkspace(uid: string): Promise<CloudWorkspaceSnapshot> {
  const foldersPath = `users/${uid}/folders`;
  const papersPath = `users/${uid}/papers`;
  const edgesPath = `users/${uid}/edges`;
  const prefsPath = `users/${uid}/preferences/workspace`;

  let foldersSnap;
  let papersSnap;
  let edgesSnap;
  let prefsSnap;

  try {
    foldersSnap = await getDocs(
      query(collection(db, foldersPath), where('ownerId', '==', uid), limit(200))
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, foldersPath);
  }

  try {
    papersSnap = await getDocs(
      query(collection(db, papersPath), where('ownerId', '==', uid), limit(200))
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, papersPath);
  }

  try {
    edgesSnap = await getDocs(
      query(collection(db, edgesPath), where('ownerId', '==', uid), limit(400))
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, edgesPath);
  }

  try {
    prefsSnap = await getDoc(doc(db, 'users', uid, 'preferences', 'workspace'));
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, prefsPath);
  }

  const folders: TopicFolder[] = dedupeById(
    foldersSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        name: String(data.name || 'Untitled'),
        parentId: data.parentId ? String(data.parentId) : null,
        color: String(data.color || '#2563EB'),
        createdAt:
          data.createdAt && typeof data.createdAt.toDate === 'function'
            ? data.createdAt.toDate().toISOString()
            : new Date().toISOString(),
      };
    })
  );

  const papers: Paper[] = dedupeById(
    papersSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        title: String(data.title || 'Untitled'),
        authors: Array.isArray(data.authors) ? data.authors : [],
        year: typeof data.year === 'number' ? data.year : new Date().getFullYear(),
        venue: String(data.venue || ''),
        doi: data.doi ? String(data.doi) : undefined,
        volume: data.volume ? String(data.volume) : undefined,
        issue: data.issue ? String(data.issue) : undefined,
        pages: data.pages ? String(data.pages) : undefined,
        abstract: String(data.abstract || ''),
        citationCount: typeof data.citationCount === 'number' ? data.citationCount : 0,
        source: VALID_PAPER_SOURCES.has(data.source) ? (data.source as Paper['source']) : 'manual',
        pdfUrl: data.pdfUrl ? String(data.pdfUrl) : undefined,
        url: data.url ? String(data.url) : undefined,
        isOpenAccess: typeof data.isOpenAccess === 'boolean' ? data.isOpenAccess : undefined,
        isNew: typeof data.isNew === 'boolean' ? data.isNew : undefined,
        folderId: String(data.folderId || 'folder-inbox'),
        tags: Array.isArray(data.tags) ? data.tags : [],
        concepts: Array.isArray(data.concepts) ? data.concepts : undefined,
        notes: typeof data.notes === 'string' ? data.notes : undefined,
        crawlDepth: typeof data.crawlDepth === 'number' ? data.crawlDepth : undefined,
        addedAt: String(data.addedAt || new Date().toISOString()),
        summary: data.summary && typeof data.summary === 'object' ? (data.summary as AISummary) : undefined,
      };
    })
  );

  const edges: GraphEdge[] = dedupeById(
    edgesSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        source: String(data.source),
        target: String(data.target),
        type: data.type === 'similarity' ? 'similarity' : 'citation',
        weight: typeof data.weight === 'number' ? data.weight : 1,
        label: data.label ? String(data.label) : undefined,
      };
    })
  );

  const preferences = prefsSnap.exists()
    ? (prefsSnap.data() as CloudWorkspaceSnapshot['preferences'])
    : null;

  return {
    hasCloudData: folders.length > 0 || papers.length > 0,
    folders,
    papers,
    edges,
    preferences,
    knownFolderIds: new Set(folders.map((f) => f.id)),
    knownPaperIds: new Set(papers.map((p) => p.id)),
    knownEdgeIds: new Set(edges.map((e) => e.id)),
    hasPrefsDoc: prefsSnap.exists(),
  };
}

export async function uploadWorkspaceToCloud(
  uid: string,
  papers: Paper[],
  folders: TopicFolder[],
  edges: GraphEdge[],
  settings: AppSettings,
  knownIds: { folders: Set<string>; papers: Set<string>; edges: Set<string>; hasPrefs: boolean }
): Promise<void> {
  const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

  const pendingFolders: string[] = [];
  const pendingPapers: string[] = [];
  const pendingEdges: string[] = [];
  let pendingPrefs = false;

  for (const folder of folders) {
    const { docId, data } = buildFolderData(folder, uid);
    const ref = doc(db, 'users', uid, 'folders', docId);
    if (knownIds.folders.has(docId)) {
      ops.push((b) =>
        b.update(ref, {
          name: data.name,
          parentId: data.parentId,
          color: data.color,
          updatedAt: serverTimestamp(),
        })
      );
    } else {
      ops.push((b) =>
        b.set(ref, {
          ...data,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
      pendingFolders.push(docId);
    }
  }

  for (const paper of papers) {
    const { docId, data } = buildPaperData(paper, uid);
    const ref = doc(db, 'users', uid, 'papers', docId);
    if (knownIds.papers.has(docId)) {
      const { id: _i, ownerId: _o, addedAt: _a, ...updatable } = data;
      ops.push((b) => b.update(ref, { ...updatable, updatedAt: serverTimestamp() }));
    } else {
      ops.push((b) =>
        b.set(ref, {
          ...data,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
      pendingPapers.push(docId);
    }
  }

  for (const edge of edges) {
    const { docId, data } = buildEdgeData(edge, uid);
    const ref = doc(db, 'users', uid, 'edges', docId);
    if (knownIds.edges.has(docId)) {
      const { id: _i, ownerId: _o, ...updatable } = data;
      ops.push((b) => b.update(ref, { ...updatable, updatedAt: serverTimestamp() }));
    } else {
      ops.push((b) =>
        b.set(ref, {
          ...data,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
      pendingEdges.push(docId);
    }
  }

  const prefsRef = doc(db, 'users', uid, 'preferences', 'workspace');
  const prefsData = buildPrefsData(settings, uid);
  if (knownIds.hasPrefs) {
    const { ownerId: _o, ...updatable } = prefsData;
    ops.push((b) => b.update(prefsRef, { ...updatable, updatedAt: serverTimestamp() }));
  } else {
    ops.push((b) =>
      b.set(prefsRef, {
        ...prefsData,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    pendingPrefs = true;
  }

  const CHUNK = 350;
  for (let i = 0; i < ops.length; i += CHUNK) {
    const batch = writeBatch(db);
    for (const apply of ops.slice(i, i + CHUNK)) {
      apply(batch);
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
    }
  }

  pendingFolders.forEach((id) => knownIds.folders.add(id));
  pendingPapers.forEach((id) => knownIds.papers.add(id));
  pendingEdges.forEach((id) => knownIds.edges.add(id));
  if (pendingPrefs) knownIds.hasPrefs = true;
}

export async function upsertCloudFolder(
  uid: string,
  folder: TopicFolder,
  knownFolderIds: Set<string>
): Promise<void> {
  const { docId, data } = buildFolderData(folder, uid);
  const path = `users/${uid}/folders/${docId}`;
  const ref = doc(db, 'users', uid, 'folders', docId);
  try {
    if (knownFolderIds.has(docId)) {
      await updateDoc(ref, {
        name: data.name,
        parentId: data.parentId,
        color: data.color,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...data,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      knownFolderIds.add(docId);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCloudFolder(
  uid: string,
  folderId: string,
  knownFolderIds: Set<string>
): Promise<void> {
  const docId = toFirestoreDocId(folderId);
  const path = `users/${uid}/folders/${docId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'folders', docId));
    knownFolderIds.delete(docId);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function upsertCloudPaper(
  uid: string,
  paper: Paper,
  knownPaperIds: Set<string>
): Promise<void> {
  const { docId, data } = buildPaperData(paper, uid);
  const path = `users/${uid}/papers/${docId}`;
  const ref = doc(db, 'users', uid, 'papers', docId);
  try {
    if (knownPaperIds.has(docId)) {
      const { id: _i, ownerId: _o, addedAt: _a, ...updatable } = data;
      await updateDoc(ref, { ...updatable, updatedAt: serverTimestamp() });
    } else {
      await setDoc(ref, {
        ...data,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      knownPaperIds.add(docId);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCloudPaper(
  uid: string,
  paperId: string,
  knownPaperIds: Set<string>
): Promise<void> {
  const docId = toFirestoreDocId(paperId);
  const path = `users/${uid}/papers/${docId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'papers', docId));
    knownPaperIds.delete(docId);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function upsertCloudEdge(
  uid: string,
  edge: GraphEdge,
  knownEdgeIds: Set<string>
): Promise<void> {
  const { docId, data } = buildEdgeData(edge, uid);
  const path = `users/${uid}/edges/${docId}`;
  const ref = doc(db, 'users', uid, 'edges', docId);
  try {
    if (knownEdgeIds.has(docId)) {
      const { id: _i, ownerId: _o, ...updatable } = data;
      await updateDoc(ref, { ...updatable, updatedAt: serverTimestamp() });
    } else {
      await setDoc(ref, {
        ...data,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      knownEdgeIds.add(docId);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCloudEdge(
  uid: string,
  edgeId: string,
  knownEdgeIds: Set<string>
): Promise<void> {
  const docId = toFirestoreDocId(edgeId);
  const path = `users/${uid}/edges/${docId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'edges', docId));
    knownEdgeIds.delete(docId);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveCloudPreferences(
  uid: string,
  settings: AppSettings,
  knownIds: { hasPrefs: boolean }
): Promise<void> {
  const path = `users/${uid}/preferences/workspace`;
  const ref = doc(db, 'users', uid, 'preferences', 'workspace');
  const prefsData = buildPrefsData(settings, uid);
  const { ownerId: _o, ...updatable } = prefsData;
  try {
    if (knownIds.hasPrefs) {
      await updateDoc(ref, { ...updatable, updatedAt: serverTimestamp() });
    } else {
      try {
        await setDoc(ref, {
          ...prefsData,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        knownIds.hasPrefs = true;
      } catch (setErr) {
        const snap = await getDoc(ref).catch(() => null);
        if (snap && snap.exists()) {
          knownIds.hasPrefs = true;
          await updateDoc(ref, { ...updatable, updatedAt: serverTimestamp() });
        } else {
          throw setErr;
        }
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
