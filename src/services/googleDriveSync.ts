import type { AppSettings, GraphEdge, Paper, TopicFolder } from '../types/scholar';
import { isLikelyValidPdfBytes } from '../utils/academicUtils';
import {
  type DriveFileRef,
  type DriveLibraryManifest,
  type DriveTextRef,
  type PaperFileLinks,
  buildDriveManifest,
  parseDriveManifest,
} from '../utils/driveSyncUtils';

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';

const ROOT_FOLDER_NAME = 'ScholarGraph';
const PDFS_FOLDER_NAME = 'pdfs';
const TEXTS_FOLDER_NAME = 'texts';
const METADATA_FOLDER_NAME = 'metadata';
const SUMMARY_FOLDER_NAME = 'summary';
const NOTES_FOLDER_NAME = 'notes';
const LIBRARY_FILE_NAME = 'library.json';

export type DriveTextCategory = 'texts' | 'metadata' | 'summary' | 'notes';

export class DriveAuthError extends Error {
  constructor(message = 'Google Drive session expired. Please reconnect.') {
    super(message);
    this.name = 'DriveAuthError';
  }
}

export interface DriveFolderIds {
  rootId: string;
  pdfsId: string;
  textsId: string;
  metadataId: string;
  summaryId: string;
  notesId: string;
}

let cachedFolders: DriveFolderIds | null = null;
let cachedLibraryFileId: string | null = null;

export function resetDriveSessionCache(): void {
  cachedFolders = null;
  cachedLibraryFileId = null;
}

function escapeDriveQuery(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function driveFetch(url: string, accessToken: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${accessToken}`);
  const res = await fetch(url, { ...init, headers });
  if (res.status === 401) {
    throw new DriveAuthError();
  }
  return res;
}

async function findFolderByName(
  accessToken: string,
  name: string,
  parentId?: string
): Promise<string | null> {
  const clauses = [
    `mimeType = 'application/vnd.google-apps.folder'`,
    `name = '${escapeDriveQuery(name)}'`,
    `trashed = false`,
  ];
  if (parentId) {
    clauses.push(`'${escapeDriveQuery(parentId)}' in parents`);
  } else {
    clauses.push(`'root' in parents`);
  }
  const url = `${DRIVE_API}/files?q=${encodeURIComponent(clauses.join(' and '))}&fields=files(id,name)&pageSize=10`;
  const res = await driveFetch(url, accessToken);
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Drive folder lookup failed (${res.status}): ${errText.slice(0, 160)}`);
  }
  const data = (await res.json()) as { files?: { id: string; name: string }[] };
  return data.files?.[0]?.id || null;
}

async function createFolder(
  accessToken: string,
  name: string,
  parentId?: string,
  appProperties?: Record<string, string>
): Promise<string> {
  const metadata: Record<string, unknown> = {
    name,
    mimeType: 'application/vnd.google-apps.folder',
  };
  if (parentId) metadata.parents = [parentId];
  if (appProperties) metadata.appProperties = appProperties;

  const res = await driveFetch(`${DRIVE_API}/files?fields=id`, accessToken, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(metadata),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Drive folder creation failed (${res.status}): ${errText.slice(0, 160)}`);
  }
  const data = (await res.json()) as { id: string };
  return data.id;
}

async function ensureSubfolder(
  accessToken: string,
  name: string,
  parentId: string,
  tag: string
): Promise<string> {
  const existing = await findFolderByName(accessToken, name, parentId);
  if (existing) return existing;
  return createFolder(accessToken, name, parentId, { scholargraph: tag });
}

export async function ensureDriveFolders(accessToken: string): Promise<DriveFolderIds> {
  if (cachedFolders) return cachedFolders;

  let rootId = await findFolderByName(accessToken, ROOT_FOLDER_NAME);
  if (!rootId) {
    rootId = await createFolder(accessToken, ROOT_FOLDER_NAME, undefined, {
      scholargraph: 'root',
    });
  }

  const [pdfsId, textsId, metadataId, summaryId, notesId] = await Promise.all([
    ensureSubfolder(accessToken, PDFS_FOLDER_NAME, rootId, 'pdfs'),
    ensureSubfolder(accessToken, TEXTS_FOLDER_NAME, rootId, 'texts'),
    ensureSubfolder(accessToken, METADATA_FOLDER_NAME, rootId, 'metadata'),
    ensureSubfolder(accessToken, SUMMARY_FOLDER_NAME, rootId, 'summary'),
    ensureSubfolder(accessToken, NOTES_FOLDER_NAME, rootId, 'notes'),
  ]);

  cachedFolders = { rootId, pdfsId, textsId, metadataId, summaryId, notesId };
  return cachedFolders;
}

function getFolderIdForCategory(folders: DriveFolderIds, category: DriveTextCategory): string {
  switch (category) {
    case 'texts':
      return folders.textsId;
    case 'metadata':
      return folders.metadataId;
    case 'summary':
      return folders.summaryId;
    case 'notes':
      return folders.notesId;
  }
}

async function findFileInFolder(
  accessToken: string,
  name: string,
  parentId: string
): Promise<string | null> {
  const q = `name = '${escapeDriveQuery(name)}' and '${escapeDriveQuery(parentId)}' in parents and trashed = false`;
  const url = `${DRIVE_API}/files?q=${encodeURIComponent(q)}&fields=files(id,name,modifiedTime)&pageSize=5`;
  const res = await driveFetch(url, accessToken);
  if (!res.ok) return null;
  const data = (await res.json()) as { files?: { id: string }[] };
  return data.files?.[0]?.id || null;
}

async function uploadMultipartFile(
  accessToken: string,
  params: {
    existingFileId?: string | null;
    name: string;
    mimeType: string;
    parentId: string;
    bodyBlob: Blob;
    appProperties?: Record<string, string>;
  }
): Promise<{ id: string; size?: number }> {
  const boundary = `-------scholargraph-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const metadata: Record<string, unknown> = {
    name: params.name,
    mimeType: params.mimeType,
  };
  if (!params.existingFileId) {
    metadata.parents = [params.parentId];
  }
  if (params.appProperties) {
    metadata.appProperties = params.appProperties;
  }

  const headerPart =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: ${params.mimeType}\r\n\r\n`;
  const footerPart = `\r\n--${boundary}--`;

  const multipartBody = new Blob([headerPart, params.bodyBlob, footerPart], {
    type: `multipart/related; boundary=${boundary}`,
  });

  const isUpdate = Boolean(params.existingFileId);
  const url = isUpdate
    ? `${DRIVE_UPLOAD_API}/files/${encodeURIComponent(params.existingFileId!)}?uploadType=multipart&fields=id,size`
    : `${DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id,size`;

  const res = await driveFetch(url, accessToken, {
    method: isUpdate ? 'PATCH' : 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body: multipartBody,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Drive upload failed (${res.status}): ${errText.slice(0, 180)}`);
  }

  const data = (await res.json()) as { id: string; size?: string };
  return {
    id: data.id,
    size: data.size ? Number(data.size) : params.bodyBlob.size,
  };
}

export async function renameDriveFile(
  accessToken: string,
  driveFileId: string,
  newName: string
): Promise<boolean> {
  const res = await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(driveFileId)}?fields=id,name`, accessToken, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: newName }),
  });
  if (res.status === 404) return false;
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Drive rename failed (${res.status}): ${errText.slice(0, 160)}`);
  }
  return true;
}

export interface LoadedDriveWorkspace {
  hasDriveData: boolean;
  manifest: DriveLibraryManifest | null;
  libraryFileId: string | null;
}

export async function loadDriveWorkspace(accessToken: string): Promise<LoadedDriveWorkspace> {
  const folders = await ensureDriveFolders(accessToken);
  const fileId = cachedLibraryFileId || (await findFileInFolder(accessToken, LIBRARY_FILE_NAME, folders.rootId));
  if (!fileId) {
    cachedLibraryFileId = null;
    return { hasDriveData: false, manifest: null, libraryFileId: null };
  }

  const res = await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`, accessToken);
  if (res.status === 404) {
    cachedLibraryFileId = null;
    return { hasDriveData: false, manifest: null, libraryFileId: null };
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Could not read Drive library (${res.status}): ${errText.slice(0, 160)}`);
  }

  const text = await res.text();
  if (!text.trim()) {
    cachedLibraryFileId = fileId;
    return { hasDriveData: false, manifest: null, libraryFileId: fileId };
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('Drive library.json is malformed.');
  }

  const manifest = parseDriveManifest(raw);
  cachedLibraryFileId = fileId;
  if (!manifest) {
    return { hasDriveData: false, manifest: null, libraryFileId: fileId };
  }

  const hasDriveData = manifest.papers.length > 0 || manifest.folders.length > 0;
  return { hasDriveData, manifest, libraryFileId: fileId };
}

export async function saveDriveLibrary(
  accessToken: string,
  papers: Paper[],
  folders: TopicFolder[],
  edges: GraphEdge[],
  settings: AppSettings,
  pdfFiles: Record<string, DriveFileRef>,
  textFiles: Record<string, DriveTextRef>,
  updatedAt: string = new Date().toISOString(),
  extra?: {
    metadataFiles?: Record<string, DriveTextRef>;
    summaryFiles?: Record<string, DriveTextRef>;
    notesFiles?: Record<string, DriveTextRef>;
    fileIndex?: Record<string, PaperFileLinks>;
  }
): Promise<{ fileId: string; updatedAt: string }> {
  const driveFolders = await ensureDriveFolders(accessToken);
  const manifest = buildDriveManifest(
    papers,
    folders,
    edges,
    settings,
    pdfFiles,
    textFiles,
    updatedAt,
    extra
  );
  const jsonBlob = new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' });

  let targetId = cachedLibraryFileId;
  if (!targetId) {
    targetId = await findFileInFolder(accessToken, LIBRARY_FILE_NAME, driveFolders.rootId);
  }

  const result = await uploadMultipartFile(accessToken, {
    existingFileId: targetId,
    name: LIBRARY_FILE_NAME,
    mimeType: 'application/json',
    parentId: driveFolders.rootId,
    bodyBlob: jsonBlob,
    appProperties: { scholargraphType: 'library' },
  });

  cachedLibraryFileId = result.id;
  return { fileId: result.id, updatedAt };
}

export async function uploadPdfToDrive(
  accessToken: string,
  localPdfId: string,
  paperId: string,
  blob: Blob,
  filename: string,
  existingDriveFileId?: string
): Promise<DriveFileRef> {
  const folders = await ensureDriveFolders(accessToken);
  const uploaded = await uploadMultipartFile(accessToken, {
    existingFileId: existingDriveFileId,
    name: filename,
    mimeType: 'application/pdf',
    parentId: folders.pdfsId,
    bodyBlob: blob,
    appProperties: {
      scholargraphType: 'pdf',
      localPdfId,
      paperId,
    },
  });
  return {
    driveFileId: uploaded.id,
    name: filename,
    path: `${PDFS_FOLDER_NAME}/${filename}`,
    size: uploaded.size ?? blob.size,
    updatedAt: new Date().toISOString(),
  };
}

export async function downloadPdfFromDrive(
  accessToken: string,
  driveFileId: string
): Promise<Blob | null> {
  const res = await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(driveFileId)}?alt=media`, accessToken);
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`Could not download PDF from Google Drive (${res.status}).`);
  }
  const blob = await res.blob();
  const sample = new Uint8Array(await blob.slice(0, 128).arrayBuffer());
  if (!isLikelyValidPdfBytes(sample) || blob.size < 100) {
    return null;
  }
  return new Blob([blob], { type: 'application/pdf' });
}

export async function uploadCompanionTextToDrive(
  accessToken: string,
  category: DriveTextCategory,
  paperId: string,
  text: string,
  filename: string,
  existingDriveFileId?: string
): Promise<DriveTextRef> {
  const folders = await ensureDriveFolders(accessToken);
  const parentId = getFolderIdForCategory(folders, category);
  const maxChars = category === 'texts' ? 60000 : 40000;
  const textBlob = new Blob([text.slice(0, maxChars)], { type: 'text/plain;charset=UTF-8' });

  const uploaded = await uploadMultipartFile(accessToken, {
    existingFileId: existingDriveFileId,
    name: filename,
    mimeType: 'text/plain',
    parentId,
    bodyBlob: textBlob,
    appProperties: {
      scholargraphType: category,
      paperId,
    },
  });

  return {
    driveFileId: uploaded.id,
    name: filename,
    path: `${category}/${filename}`,
    updatedAt: new Date().toISOString(),
  };
}

export async function uploadTextToDrive(
  accessToken: string,
  paperId: string,
  text: string,
  filename: string,
  existingDriveFileId?: string
): Promise<DriveTextRef> {
  return uploadCompanionTextToDrive(accessToken, 'texts', paperId, text, filename, existingDriveFileId);
}

export async function downloadTextFromDrive(
  accessToken: string,
  driveFileId: string
): Promise<string | null> {
  const res = await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(driveFileId)}?alt=media`, accessToken);
  if (res.status === 404) return null;
  if (!res.ok) return null;
  const text = await res.text();
  return text.trim().length > 0 ? text : null;
}

export async function deleteDriveFile(accessToken: string, driveFileId: string): Promise<void> {
  if (!driveFileId) return;
  const res = await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(driveFileId)}`, accessToken, {
    method: 'DELETE',
  });
  if (res.status === 404) return;
  if (!res.ok) {
    console.warn(`Failed to delete Drive file ${driveFileId}: ${res.status}`);
  }
}
