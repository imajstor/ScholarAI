import React, { useState } from 'react';
import {
  Archive,
  BookMarked,
  ChevronDown,
  ChevronRight,
  Download,
  Folder,
  FolderOpen,
  FolderPlus,
  Library,
  NotebookPen,
  Pencil,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  Check,
  X,
} from 'lucide-react';
import type { Paper, TopicFolder } from '../types/scholar';

interface SidebarProps {
  open: boolean;
  folders: TopicFolder[];
  papers: Paper[];
  selectedFolderId: string | 'all';
  selectedTag: string | null;
  onSelectFolder: (folderId: string | 'all') => void;
  onSelectTag: (tag: string | null) => void;
  onCreateFolder: (name: string, parentId: string | null) => void;
  onRenameFolder: (id: string, name: string) => void;
  onDeleteFolder: (id: string) => void;
  onDropPaperToFolder: (paperId: string, folderId: string) => void;
  onDropExtractedRefToFolder?: (
    payload: { title: string; authors: string[]; year?: number; doi?: string; parentPaperId?: string },
    folderId: string
  ) => void;
  onDownloadZip: () => void;
  onExportBackup: () => void;
  onImportBackupClick: () => void;
  onOpenNotesReport: () => void;
  onOpenSummaryReport: () => void;
  zipProgress: string | null;
}

export const Sidebar: React.FC<SidebarProps> = ({
  open,
  folders,
  papers,
  selectedFolderId,
  selectedTag,
  onSelectFolder,
  onSelectTag,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onDropPaperToFolder,
  onDropExtractedRefToFolder,
  onDownloadZip,
  onExportBackup,
  onImportBackupClick,
  onOpenNotesReport,
  onOpenSummaryReport,
  zipProgress,
}) => {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({
    'folder-foundation': true,
  });
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [addingParentId, setAddingParentId] = useState<string | null | undefined>(undefined);
  const [newFolderName, setNewFolderName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');

  if (!open) return null;

  const rootFolders = folders.filter((f) => !f.parentId);
  const childrenOf = (id: string) => folders.filter((f) => f.parentId === id);

  const countInFolder = (folderId: string): number => {
    const direct = papers.filter((p) => p.folderId === folderId).length;
    const childSum = childrenOf(folderId).reduce((acc, child) => acc + countInFolder(child.id), 0);
    return direct + childSum;
  };

  // Compute unique custom tags with counts
  const tagCounts = new Map<string, number>();
  for (const p of papers) {
    for (const t of p.tags) {
      tagCounts.set(t, (tagCounts.get(t) || 0) + 1);
    }
  }
  const sortedTags = Array.from(tagCounts.entries()).sort((a, b) => b[1] - a[1]);

  const handleCreateSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    onCreateFolder(newFolderName.trim(), addingParentId ?? null);
    if (addingParentId) {
      setExpanded((prev) => ({ ...prev, [addingParentId]: true }));
    }
    setNewFolderName('');
    setAddingParentId(undefined);
  };

  const handleRenameSubmit = (e: React.FormEvent, id: string) => {
    e.preventDefault();
    if (editingName.trim()) {
      onRenameFolder(id, editingName.trim());
    }
    setEditingId(null);
  };

  const renderFolderRow = (folder: TopicFolder, depth: number) => {
    const kids = childrenOf(folder.id);
    const isExpanded = expanded[folder.id] ?? false;
    const isSelected = selectedFolderId === folder.id && !selectedTag;
    const isDragTarget = dragOverId === folder.id;
    const count = countInFolder(folder.id);
    const isEditing = editingId === folder.id;

    return (
      <div key={folder.id}>
        <div
          onDragOver={(e) => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            if (dragOverId !== folder.id) setDragOverId(folder.id);
          }}
          onDragLeave={() => {
            if (dragOverId === folder.id) setDragOverId(null);
          }}
          onDrop={(e) => {
            e.preventDefault();
            setDragOverId(null);
            const paperId = e.dataTransfer.getData('text/scholargraph-paper');
            if (paperId) {
              onDropPaperToFolder(paperId, folder.id);
              return;
            }
            const refJson = e.dataTransfer.getData('text/scholargraph-extracted-ref');
            if (refJson && onDropExtractedRefToFolder) {
              try {
                const parsed = JSON.parse(refJson) as {
                  title?: string;
                  authors?: string[];
                  year?: number;
                  doi?: string;
                  parentPaperId?: string;
                };
                if (parsed && typeof parsed.title === 'string' && parsed.title.trim()) {
                  onDropExtractedRefToFolder(
                    {
                      title: parsed.title,
                      authors: Array.isArray(parsed.authors) ? parsed.authors : [],
                      year: typeof parsed.year === 'number' ? parsed.year : undefined,
                      doi: typeof parsed.doi === 'string' ? parsed.doi : undefined,
                      parentPaperId:
                        typeof parsed.parentPaperId === 'string' ? parsed.parentPaperId : undefined,
                    },
                    folder.id
                  );
                }
              } catch {
                // ignore malformed drag payload
              }
            }
          }}
          className={`group flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[13px] transition-colors ${
            depth > 0 ? 'ml-4' : ''
          } ${
            isDragTarget
              ? 'bg-blue-50 ring-1 ring-blue-500 text-blue-900 dark:bg-blue-950/60 dark:text-blue-200'
              : isSelected
              ? 'bg-slate-200/75 text-slate-950 font-medium dark:bg-slate-800 dark:text-slate-50'
              : 'text-slate-700 hover:bg-slate-200/45 dark:text-slate-300 dark:hover:bg-slate-800/55'
          }`}
        >
          {kids.length > 0 ? (
            <button
              type="button"
              onClick={() => setExpanded((prev) => ({ ...prev, [folder.id]: !isExpanded }))}
              aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${folder.name}`}
              className="p-0.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 shrink-0"
            >
              {isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
            </button>
          ) : (
            <span className="w-4 shrink-0" />
          )}

          {isEditing ? (
            <form
              onSubmit={(e) => handleRenameSubmit(e, folder.id)}
              className="flex items-center gap-1 flex-1 min-w-0"
            >
              <input
                autoFocus
                type="text"
                value={editingName}
                onChange={(e) => setEditingName(e.target.value)}
                aria-label="Rename folder"
                className="w-full px-1.5 py-0.5 text-xs bg-white dark:bg-slate-950 border border-blue-500 rounded outline-none"
              />
              <button
                type="submit"
                aria-label="Save folder name"
                className="p-0.5 text-emerald-600 hover:text-emerald-700"
              >
                <Check className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                aria-label="Cancel rename"
                onClick={() => setEditingId(null)}
                className="p-0.5 text-slate-400 hover:text-slate-600"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </form>
          ) : (
            <>
              <button
                type="button"
                onClick={() => {
                  onSelectTag(null);
                  onSelectFolder(folder.id);
                }}
                className="flex items-center gap-2 flex-1 min-w-0 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-blue-500 rounded"
              >
                {isSelected ? (
                  <FolderOpen className="w-3.5 h-3.5 shrink-0" style={{ color: folder.color }} />
                ) : (
                  <Folder className="w-3.5 h-3.5 shrink-0" style={{ color: folder.color }} />
                )}
                <span className="truncate">{folder.name}</span>
              </button>

              <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400 shrink-0 group-hover:hidden">
                {count}
              </span>

              <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  title="Add subfolder"
                  aria-label={`Add subfolder inside ${folder.name}`}
                  onClick={() => {
                    setAddingParentId(folder.id);
                    setNewFolderName('');
                  }}
                  className="p-1 rounded text-slate-400 hover:text-slate-800 hover:bg-slate-300/50 dark:hover:text-slate-100 dark:hover:bg-slate-700/60"
                >
                  <FolderPlus className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  title="Rename folder"
                  aria-label={`Rename ${folder.name}`}
                  onClick={() => {
                    setEditingId(folder.id);
                    setEditingName(folder.name);
                  }}
                  className="p-1 rounded text-slate-400 hover:text-slate-800 hover:bg-slate-300/50 dark:hover:text-slate-100 dark:hover:bg-slate-700/60"
                >
                  <Pencil className="w-3 h-3" />
                </button>
                {folder.id !== 'folder-inbox' && (
                  <button
                    type="button"
                    title="Delete folder"
                    aria-label={`Delete ${folder.name}`}
                    onClick={() => onDeleteFolder(folder.id)}
                    className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-100/70 dark:hover:bg-rose-950/60"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                )}
              </div>
            </>
          )}
        </div>

        {addingParentId === folder.id && (
          <form onSubmit={handleCreateSubmit} className={`mt-1 mb-1 flex items-center gap-1 px-2 ${depth > 0 ? 'ml-8' : 'ml-6'}`}>
            <input
              autoFocus
              type="text"
              placeholder="Subfolder name…"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              className="flex-1 min-w-0 px-2 py-1 text-xs rounded bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-blue-500 outline-none"
            />
            <button
              type="submit"
              aria-label="Create subfolder"
              className="p-1 rounded bg-blue-600 text-white hover:bg-blue-700"
            >
              <Check className="w-3 h-3" />
            </button>
            <button
              type="button"
              aria-label="Cancel new subfolder"
              onClick={() => setAddingParentId(undefined)}
              className="p-1 rounded text-slate-500 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <X className="w-3 h-3" />
            </button>
          </form>
        )}

        {isExpanded && kids.length > 0 && (
          <div className="mt-0.5 space-y-0.5">
            {kids.map((child) => renderFolderRow(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <aside
      aria-label="Topic folders and tags"
      className="w-[284px] shrink-0 h-full flex flex-col bg-[#f1f3f6] dark:bg-[#11151d] border-r border-slate-200/90 dark:border-slate-800/90 select-none overflow-hidden"
    >
      {/* Collections */}
      <div className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
        <div>
          <div className="flex items-center justify-between px-2 mb-2">
            <span className="text-[11px] font-semibold tracking-wider uppercase text-slate-500 dark:text-slate-400">
              Library
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              onSelectTag(null);
              onSelectFolder('all');
            }}
            className={`w-full flex items-center justify-between rounded-md px-2 py-1.5 text-[13px] transition-colors ${
              selectedFolderId === 'all' && !selectedTag
                ? 'bg-slate-200/75 text-slate-950 font-medium dark:bg-slate-800 dark:text-slate-50'
                : 'text-slate-700 hover:bg-slate-200/45 dark:text-slate-300 dark:hover:bg-slate-800/55'
            }`}
          >
            <span className="flex items-center gap-2">
              <Library className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
              All Publications
            </span>
            <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
              {papers.length}
            </span>
          </button>
          <div className="mt-1 flex items-center justify-between px-2 py-1 text-[12px] text-slate-500 dark:text-slate-400">
            <span className="flex items-center gap-2">
              <BookMarked className="w-3.5 h-3.5" />
              AI Summarized
            </span>
            <span className="font-mono text-[11px] tabular-nums">
              {papers.filter((p) => Boolean(p.summary)).length}
            </span>
          </div>
          <button
            type="button"
            onClick={onOpenNotesReport}
            className="mt-0.5 w-full flex items-center justify-between rounded-md px-2 py-1.5 text-[12.5px] text-slate-700 hover:bg-slate-200/55 dark:text-slate-300 dark:hover:bg-slate-800/60 transition-colors"
          >
            <span className="flex items-center gap-2">
              <NotebookPen className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
              Reading Notes Report
            </span>
            <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
              {papers.filter((p) => Boolean(p.notes && p.notes.trim().length > 0)).length}
            </span>
          </button>
          <button
            type="button"
            onClick={onOpenSummaryReport}
            className="mt-0.5 w-full flex items-center justify-between rounded-md px-2 py-1.5 text-[12.5px] text-slate-700 hover:bg-slate-200/55 dark:text-slate-300 dark:hover:bg-slate-800/60 transition-colors"
          >
            <span className="flex items-center gap-2">
              <Sparkles className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              Summary Report
            </span>
            <span className="font-mono text-[11px] tabular-nums text-slate-500 dark:text-slate-400">
              {papers.filter((p) => Boolean(p.summary)).length}
            </span>
          </button>
        </div>

        {/* Virtual Topic Folders */}
        <div>
          <div className="flex items-center justify-between px-2 mb-2">
            <span className="text-[11px] font-semibold tracking-wider uppercase text-slate-500 dark:text-slate-400">
              Topic Folders
            </span>
            <button
              type="button"
              onClick={() => {
                setAddingParentId(null);
                setNewFolderName('');
              }}
              aria-label="New top-level folder"
              title="New topic folder"
              className="p-1 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-slate-800"
            >
              <FolderPlus className="w-3.5 h-3.5" />
            </button>
          </div>

          {addingParentId === null && (
            <form onSubmit={handleCreateSubmit} className="mb-2 flex items-center gap-1 px-1">
              <input
                autoFocus
                type="text"
                placeholder="New folder name…"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                className="flex-1 min-w-0 px-2 py-1 text-xs rounded bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 focus:border-blue-500 outline-none"
              />
              <button
                type="submit"
                aria-label="Confirm new folder"
                className="p-1 rounded bg-blue-600 text-white hover:bg-blue-700"
              >
                <Check className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                aria-label="Cancel new folder"
                onClick={() => setAddingParentId(undefined)}
                className="p-1 rounded text-slate-500 hover:text-slate-700"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </form>
          )}

          <div className="space-y-0.5">{rootFolders.map((f) => renderFolderRow(f, 0))}</div>
          <p className="mt-2.5 px-2 text-[11px] leading-snug text-slate-500 dark:text-slate-500">
            Drag any paper or reference onto a folder to organize it.
          </p>
        </div>

        {/* Custom Tags */}
        {sortedTags.length > 0 && (
          <div>
            <div className="flex items-center justify-between px-2 mb-2">
              <span className="text-[11px] font-semibold tracking-wider uppercase text-slate-500 dark:text-slate-400">
                Tags
              </span>
              {selectedTag && (
                <button
                  type="button"
                  onClick={() => onSelectTag(null)}
                  className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Clear
                </button>
              )}
            </div>
            <div className="space-y-0.5">
              {sortedTags.slice(0, 14).map(([tag, count]) => {
                const active = selectedTag === tag;
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => onSelectTag(active ? null : tag)}
                    className={`w-full flex items-center justify-between px-2 py-1 rounded-md text-[12.5px] transition-colors ${
                      active
                        ? 'bg-blue-100/80 text-blue-900 font-medium dark:bg-blue-950/70 dark:text-blue-200'
                        : 'text-slate-600 hover:bg-slate-200/45 dark:text-slate-400 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <span className="flex items-center gap-2 truncate">
                      <Tag className="w-3 h-3 shrink-0 opacity-60" />
                      <span className="truncate">{tag}</span>
                    </span>
                    <span className="font-mono text-[11px] tabular-nums opacity-70">{count}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Footer Utilities: Categorized ZIP & Workspace Backup */}
      <div className="p-3 border-t border-slate-200/90 dark:border-slate-800/90 space-y-1.5 bg-[#eceff3] dark:bg-[#0e1218]">
        <button
          type="button"
          onClick={onDownloadZip}
          disabled={Boolean(zipProgress) || papers.length === 0}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-md text-xs font-medium bg-slate-900 text-white hover:bg-slate-800 disabled:opacity-50 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white transition-colors whitespace-nowrap"
        >
          <Archive className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{zipProgress ? 'Packaging ZIP…' : 'Download Library ZIP'}</span>
        </button>
        {zipProgress && (
          <p className="text-[11px] text-slate-600 dark:text-slate-400 truncate px-1">{zipProgress}</p>
        )}
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={onExportBackup}
            className="flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-md text-[11.5px] font-medium border border-slate-300/80 text-slate-700 hover:bg-white dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <Download className="w-3 h-3" />
            Backup
          </button>
          <button
            type="button"
            onClick={onImportBackupClick}
            className="flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-md text-[11.5px] font-medium border border-slate-300/80 text-slate-700 hover:bg-white dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <Upload className="w-3 h-3" />
            Restore
          </button>
        </div>
      </div>
    </aside>
  );
};
