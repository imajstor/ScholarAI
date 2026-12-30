import type { AppSettings, GraphEdge, Paper, TopicFolder } from '../types/scholar';
import { dedupeById } from '../utils/academicUtils';
import { DEFAULT_SETTINGS } from '../data/demoLibrary';

const DB_NAME = 'scholargraph-db';
const DB_VERSION = 2;
const STORE_STATE = 'workspace_state';
const STORE_PDFS = 'local_pdfs';
const STORE_PDF_TEXTS = 'pdf_texts';

const LOCAL_STORAGE_SETTINGS_KEY = 'scholargraph_settings_v1';

export const INBOX_FOLDER: TopicFolder = {
  id: 'folder-inbox',
  name: 'Unfiled / Inbox',
  parentId: null,
  color: '#64748B',
  description: 'Newly imported papers awaiting categorization.',
  createdAt: '2026-01-01T00:00:00.000Z',
};

interface StoredWorkspace {
  papers: Paper[];
  folders: TopicFolder[];
  edges: GraphEdge[];
  updatedAt: string;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_STATE)) {
        db.createObjectStore(STORE_STATE);
      }
      if (!db.objectStoreNames.contains(STORE_PDFS)) {
        db.createObjectStore(STORE_PDFS);
      }
      if (!db.objectStoreNames.contains(STORE_PDF_TEXTS)) {
        db.createObjectStore(STORE_PDF_TEXTS);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function loadWorkspaceState(): Promise<{
  papers: Paper[];
  folders: TopicFolder[];
  edges: GraphEdge[];
  updatedAt: string | null;
}> {
  try {
    const db = await openDatabase();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_STATE, 'readonly');
      const store = tx.objectStore(STORE_STATE);
      const req = store.get('main');
      req.onsuccess = () => {
        const result = req.result as StoredWorkspace | undefined;
        if (result && Array.isArray(result.papers) && Array.isArray(result.folders)) {
          resolve({
            papers: dedupeById(result.papers),
            folders: result.folders.length > 0 ? dedupeById(result.folders) : [INBOX_FOLDER],
            edges: Array.isArray(result.edges) ? dedupeById(result.edges) : [],
            updatedAt: typeof result.updatedAt === 'string' ? result.updatedAt : null,
          });
        } else {
          resolve({
            papers: [],
            folders: [INBOX_FOLDER],
            edges: [],
            updatedAt: null,
          });
        }
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return {
      papers: [],
      folders: [INBOX_FOLDER],
      edges: [],
      updatedAt: null,
    };
  }
}

export async function saveWorkspaceState(
  papers: Paper[],
  folders: TopicFolder[],
  edges: GraphEdge[]
): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_STATE, 'readwrite');
      const store = tx.objectStore(STORE_STATE);
      const payload: StoredWorkspace = {
        papers,
        folders,
        edges,
        updatedAt: new Date().toISOString(),
      };
      const req = store.put(payload, 'main');
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('Could not persist workspace state to IndexedDB:', err);
  }
}

export async function savePdfBlob(id: string, blob: Blob, name: string): Promise<void> {
  const db = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_PDFS, 'readwrite');
    const store = tx.objectStore(STORE_PDFS);
    const req = store.put({ blob, name, savedAt: new Date().toISOString() }, id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function getPdfBlob(id: string): Promise<{ blob: Blob; name: string } | null> {
  try {
    const db = await openDatabase();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PDFS, 'readonly');
      const store = tx.objectStore(STORE_PDFS);
      const req = store.get(id);
      req.onsuccess = () => {
        const res = req.result as { blob: Blob; name: string } | undefined;
        resolve(res ?? null);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function getAllPdfBlobs(): Promise<{ id: string; blob: Blob; name: string }[]> {
  try {
    const db = await openDatabase();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PDFS, 'readonly');
      const store = tx.objectStore(STORE_PDFS);
      const items: { id: string; blob: Blob; name: string }[] = [];
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          const val = cursor.value as { blob?: Blob; name?: string } | undefined;
          if (val?.blob) {
            items.push({
              id: String(cursor.key),
              blob: val.blob,
              name: val.name || `${String(cursor.key)}.pdf`,
            });
          }
          cursor.continue();
        } else {
          resolve(items);
        }
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function deletePdfBlob(id: string): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PDFS, 'readwrite');
      const req = tx.objectStore(STORE_PDFS).delete(id);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // ignore cleanup failures
  }
}

export async function savePdfText(paperId: string, text: string): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PDF_TEXTS, 'readwrite');
      const req = tx
        .objectStore(STORE_PDF_TEXTS)
        .put({ text: text.slice(0, 60000), updatedAt: new Date().toISOString() }, paperId);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn('Could not persist extracted PDF text:', err);
  }
}

export async function getPdfText(paperId: string): Promise<string | null> {
  try {
    const db = await openDatabase();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PDF_TEXTS, 'readonly');
      const req = tx.objectStore(STORE_PDF_TEXTS).get(paperId);
      req.onsuccess = () => {
        const res = req.result as { text?: string } | undefined;
        resolve(typeof res?.text === 'string' ? res.text : null);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function getAllPdfTexts(): Promise<Record<string, string>> {
  try {
    const db = await openDatabase();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_PDF_TEXTS, 'readonly');
      const store = tx.objectStore(STORE_PDF_TEXTS);
      const map: Record<string, string> = {};
      const req = store.openCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (cursor) {
          const val = cursor.value as { text?: string } | undefined;
          if (typeof val?.text === 'string' && val.text.length > 0) {
            map[String(cursor.key)] = val.text;
          }
          cursor.continue();
        } else {
          resolve(map);
        }
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return {};
  }
}

export async function deletePdfText(paperId: string): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PDF_TEXTS, 'readwrite');
      const req = tx.objectStore(STORE_PDF_TEXTS).delete(paperId);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // ignore cleanup failures
  }
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS, demoMode: false };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      demoMode: false,
      apiKeys: {
        ...DEFAULT_SETTINGS.apiKeys,
        ...(parsed.apiKeys || {}),
      },
    };
  } catch {
    return { ...DEFAULT_SETTINGS, demoMode: false };
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(LOCAL_STORAGE_SETTINGS_KEY, JSON.stringify({ ...settings, demoMode: false }));
  } catch {
    // ignore storage quota errors
  }
}

export async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      resolve(base64);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export function base64ToBlob(base64: string, mimeType = 'application/pdf'): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export async function clearLocalWorkspaceCache(): Promise<void> {
  try {
    const db = await openDatabase();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_STATE, STORE_PDFS, STORE_PDF_TEXTS], 'readwrite');
      tx.objectStore(STORE_STATE).clear();
      tx.objectStore(STORE_PDFS).clear();
      tx.objectStore(STORE_PDF_TEXTS).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore cleanup failures
  }
}
