import React, { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { AlertCircle, Cloud, CloudOff, HardDrive, LogIn, LogOut, RefreshCw, Upload } from 'lucide-react';

interface AccountMenuProps {
  user: User | null;
  authReady: boolean;
  syncing: boolean;
  needsInitialUpload: boolean;
  driveNeedsReconnect: boolean;
  lastSyncedAt: string | null;
  onSignIn: () => void;
  onReconnectDrive: () => void;
  onSignOut: () => void;
  onSyncNow: () => void;
}

export const AccountMenu: React.FC<AccountMenuProps> = ({
  user,
  authReady,
  syncing,
  needsInitialUpload,
  driveNeedsReconnect,
  lastSyncedAt,
  onSignIn,
  onReconnectDrive,
  onSignOut,
  onSyncNow,
}) => {
  const [open, setOpen] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setAvatarFailed(false);
  }, [user?.photoURL]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onEsc);
    };
  }, [open]);

  if (!authReady) {
    return (
      <div
        aria-hidden="true"
        className="w-20 h-8 rounded-md bg-slate-100 dark:bg-slate-800 animate-pulse"
      />
    );
  }

  if (!user) {
    return (
      <button
        type="button"
        onClick={onSignIn}
        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-slate-900 text-white hover:bg-slate-800 dark:bg-slate-100 dark:text-slate-900 dark:hover:bg-white transition-colors whitespace-nowrap"
      >
        <LogIn className="w-3.5 h-3.5" />
        <span className="hidden sm:inline">Sign in</span>
      </button>
    );
  }

  const label = user.displayName || user.email?.split('@')[0] || 'Account';
  const initial = label.charAt(0).toUpperCase();

  return (
    <div ref={menuRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Open account menu"
        className="inline-flex items-center gap-2 pl-1 pr-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors max-w-[170px]"
      >
        {user.photoURL && !avatarFailed ? (
          <img
            src={user.photoURL}
            alt={label}
            onError={() => setAvatarFailed(true)}
            className="w-6 h-6 rounded-full object-cover shrink-0"
          />
        ) : (
          <span className="w-6 h-6 rounded-full bg-blue-700 text-white text-[11px] font-semibold flex items-center justify-center shrink-0">
            {initial}
          </span>
        )}
        <span className="hidden sm:inline text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
          {label.split(' ')[0]}
        </span>
        {driveNeedsReconnect && (
          <span
            aria-label="Google Drive reconnect required"
            className="w-2 h-2 rounded-full bg-amber-500 shrink-0"
          />
        )}
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 mt-1.5 w-64 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#131822] shadow-lg z-40 overflow-hidden"
        >
          <div className="p-3 border-b border-slate-100 dark:border-slate-800">
            <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
              {label}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
              {user.email}
            </p>
            <div className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400">
              {driveNeedsReconnect ? (
                <>
                  <AlertCircle className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>Drive session expired</span>
                </>
              ) : syncing ? (
                <>
                  <RefreshCw className="w-3 h-3 animate-spin shrink-0" />
                  <span>Syncing with Google Drive…</span>
                </>
              ) : needsInitialUpload ? (
                <>
                  <CloudOff className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>Drive folder empty — ready to upload</span>
                </>
              ) : (
                <>
                  <Cloud className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>
                    {lastSyncedAt
                      ? `Drive synced ${new Date(lastSyncedAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}`
                      : 'Google Drive connected'}
                  </span>
                </>
              )}
            </div>
            <p className="mt-1 flex items-center gap-1 text-[10.5px] text-slate-400 dark:text-slate-500">
              <HardDrive className="w-3 h-3 shrink-0" />
              <span>IndexedDB + My Drive / ScholarGraph</span>
            </p>
          </div>

          <div className="p-1.5 space-y-0.5">
            {driveNeedsReconnect ? (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onReconnectDrive();
                  setOpen(false);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded text-xs font-medium text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 text-left"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Reconnect Google Drive
              </button>
            ) : (
              <button
                type="button"
                role="menuitem"
                disabled={syncing}
                onClick={() => {
                  onSyncNow();
                  setOpen(false);
                }}
                className="w-full flex items-center gap-2 px-2.5 py-2 rounded text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-left"
              >
                {needsInitialUpload ? (
                  <Upload className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                {needsInitialUpload ? 'Upload Library to Drive' : 'Sync Drive Now'}
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onSignOut();
                setOpen(false);
              }}
              className="w-full flex items-center gap-2 px-2.5 py-2 rounded text-xs font-medium text-rose-700 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-left"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign out
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
