import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ImagePlus,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  deleteAdminAsset,
  fetchAdminAssets,
  uploadAdminImage,
} from '../lib/api.ts';
import type { AssetLibraryItem, AssetUsageRef } from '../types.ts';

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface AssetLibraryModalProps {
  open: boolean;
  title?: string;
  currentUrl?: string;
  uploadPrefix?: string;
  onClose: () => void;
  onSelect: (url: string) => void;
}

export function AssetLibraryModal({
  open,
  title = 'R2 ASSET LIBRARY',
  currentUrl = '',
  uploadPrefix = 'site-asset',
  onClose,
  onSelect,
}: AssetLibraryModalProps) {
  const [assets, setAssets] = useState<AssetLibraryItem[]>([]);
  const [provider, setProvider] = useState<'r2' | 'local' | 'none'>('r2');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'in_use' | 'unused'>('all');

  const [uploading, setUploading] = useState(false);
  const [uploadPct, setUploadPct] = useState<number | null>(null);

  const [deletingTarget, setDeletingTarget] = useState<{
    item: AssetLibraryItem;
    usageRefs: AssetUsageRef[];
  } | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  const loadAssets = useCallback(async () => {
    setLoading(true);
    setError('');
    const res = await fetchAdminAssets();
    setLoading(false);
    if (!res.ok || !res.data?.ok) {
      setError(res.data?.error || 'Could not load uploaded assets.');
      return;
    }
    setProvider(res.data.provider || 'r2');
    setAssets(Array.isArray(res.data.assets) ? res.data.assets : []);
  }, []);

  useEffect(() => {
    if (open) {
      void loadAssets();
    }
  }, [loadAssets, open]);

  const filteredAssets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return assets.filter((item) => {
      if (filterMode === 'in_use' && !item.inUse) return false;
      if (filterMode === 'unused' && item.inUse) return false;
      if (!q) return true;
      const refsText = item.usageRefs.map((r) => r.label).join(' ').toLowerCase();
      return item.filename.toLowerCase().includes(q) || refsText.includes(q);
    });
  }, [assets, filterMode, search]);

  const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setUploading(true);
    setUploadPct(5);
    setError('');
    try {
      const dataUrl = await readFileAsDataUrl(file);
      const res = await uploadAdminImage(dataUrl, uploadPrefix, (pct) => setUploadPct(pct));
      if (!res.ok || !res.data.url) {
        setError(res.data?.error || 'Upload failed.');
        return;
      }
      await loadAssets();
      onSelect(res.data.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setUploading(false);
      setUploadPct(null);
    }
  };

  const handleDeleteAttempt = async (item: AssetLibraryItem, force = false) => {
    setDeletingBusy(true);
    setError('');
    const res = await deleteAdminAsset(item.filename, force);
    setDeletingBusy(false);

    if (res.status === 409 && res.data?.inUse) {
      setDeletingTarget({
        item,
        usageRefs: res.data.usageRefs || item.usageRefs || [],
      });
      return;
    }

    if (!res.ok) {
      setError(res.data?.error || 'Could not delete asset.');
      return;
    }

    setDeletingTarget(null);
    await loadAssets();
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-3 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="relative w-full max-w-4xl bg-[#09090C] border border-[#26262E] text-white my-auto flex flex-col max-h-[90vh]">
        <div className="px-5 py-4 border-b border-[#1E1E24] flex items-center justify-between gap-3">
          <div>
            <p className="text-[10px] uppercase tracking-[0.24em] text-[#888892]">
              CLOUDFLARE R2 / ASSET STORAGE ({provider.toUpperCase()})
            </p>
            <h3 className="font-editorial text-xl text-white mt-0.5">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close asset library"
            className="p-2 border border-[#24242A] text-[#A3A3AF] hover:text-white hover:border-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="px-5 py-3.5 border-b border-[#1A1A22] bg-black/50 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[220px]">
            <div className="relative flex-1 min-w-[180px] max-w-xs">
              <Search className="h-3.5 w-3.5 text-[#7A7A86] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search filenames or usage..."
                className="w-full bg-black border border-[#26262E] pl-8 pr-3 py-1.5 text-xs text-white focus:border-white focus:outline-none"
              />
            </div>

            {(['all', 'in_use', 'unused'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setFilterMode(mode)}
                className={`px-2.5 py-1.5 text-[10px] uppercase tracking-[0.16em] border cursor-pointer ${
                  filterMode === mode
                    ? 'bg-white text-black border-white font-semibold'
                    : 'bg-black text-[#8E8E99] border-[#24242A] hover:text-white'
                }`}
              >
                {mode === 'all' ? `ALL (${assets.length})` : mode === 'in_use' ? 'IN USE' : 'UNUSED'}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadAssets()}
              disabled={loading}
              className="inline-flex items-center gap-1.5 border border-[#26262E] hover:border-white px-3 py-1.5 text-[10px] uppercase tracking-[0.16em] text-[#D4D4DC] cursor-pointer"
            >
              <RefreshCw className={`h-3 w-3 ${loading ? 'animate-spin' : ''}`} />
              <span>REFRESH</span>
            </button>

            <label className="inline-flex items-center gap-1.5 bg-white text-black hover:bg-[#E5E5E5] px-3.5 py-1.5 text-[10px] font-semibold uppercase tracking-[0.18em] cursor-pointer">
              <ImagePlus className="h-3.5 w-3.5" />
              <span>{uploading ? `UPLOADING ${uploadPct ?? 0}%` : 'UPLOAD NEW'}</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleUploadFile}
                disabled={uploading}
                className="sr-only"
              />
            </label>
          </div>
        </div>

        {error && (
          <div className="mx-5 mt-3 border border-[#fbb03b]/60 bg-[#fbb03b]/10 px-3.5 py-2 text-xs text-[#F2B8BA]">
            {error}
          </div>
        )}

        {deletingTarget && (
          <div className="mx-5 mt-3 border border-[#fbb03b] bg-[#160A0B] p-4 space-y-2.5">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="h-4 w-4 text-[#fbb03b] shrink-0 mt-0.5" />
              <div className="space-y-1 flex-1">
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-white">
                  ASSET IN USE — DELETE CONFIRMATION REQUIRED
                </p>
                <p className="text-xs text-[#D4D4DC]">
                  <span className="font-mono text-white">{deletingTarget.item.filename}</span> is currently referenced by:
                </p>
                <ul className="list-disc pl-5 text-[11px] text-[#E5B8BA] space-y-0.5">
                  {deletingTarget.usageRefs.map((ref, idx) => (
                    <li key={`${ref.label}-${idx}`}>{ref.label}</li>
                  ))}
                </ul>
              </div>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeletingTarget(null)}
                className="border border-[#2E2E38] px-3 py-1.5 text-[10px] uppercase tracking-[0.16em] text-[#D4D4DC] hover:text-white cursor-pointer"
              >
                KEEP ASSET
              </button>
              <button
                type="button"
                disabled={deletingBusy}
                onClick={() => void handleDeleteAttempt(deletingTarget.item, true)}
                className="bg-[#fbb03b] text-white hover:bg-[#a9585b] px-3.5 py-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] cursor-pointer disabled:opacity-50"
              >
                {deletingBusy ? 'DELETING...' : 'FORCE DELETE ANYWAY'}
              </button>
            </div>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-5">
          {loading && assets.length === 0 ? (
            <div className="py-16 flex flex-col items-center justify-center gap-2 text-[#888892]">
              <Loader2 className="h-5 w-5 animate-spin" />
              <span className="text-[11px] uppercase tracking-[0.2em]">LOADING R2 ASSETS...</span>
            </div>
          ) : filteredAssets.length === 0 ? (
            <div className="py-16 text-center border border-[#1E1E24] bg-black/50 space-y-2">
              <p className="text-xs uppercase tracking-[0.2em] text-[#888892]">
                NO ASSETS MATCH YOUR FILTER
              </p>
              <p className="text-[11px] text-[#666670]">
                Upload a PNG, JPG, or WEBP image above to store it in Cloudflare R2 and reuse across the site.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3.5">
              {filteredAssets.map((item) => {
                const isSelected = Boolean(currentUrl && currentUrl === item.url);
                return (
                  <div
                    key={item.filename}
                    className={`border flex flex-col bg-black transition-colors ${
                      isSelected
                        ? 'border-white'
                        : 'border-[#1E1E24] hover:border-[#3A3A44]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelect(item.url);
                        onClose();
                      }}
                      className="relative aspect-square w-full bg-[#050507] p-2 flex items-center justify-center overflow-hidden cursor-pointer"
                    >
                      <img
                        src={item.url}
                        alt={item.filename}
                        loading="lazy"
                        className="max-h-full max-w-full object-contain"
                      />
                      {isSelected && (
                        <span className="absolute top-2 right-2 bg-white text-black p-1">
                          <Check className="h-3 w-3" />
                        </span>
                      )}
                      <span
                        className={`absolute top-2 left-2 px-1.5 py-0.5 text-[9px] uppercase tracking-[0.14em] border ${
                          item.inUse
                            ? 'bg-[#102218]/90 border-emerald-500/40 text-emerald-300'
                            : 'bg-black/80 border-[#2C2C34] text-[#888892]'
                        }`}
                      >
                        {item.inUse ? `USED (${item.usageRefs.length})` : 'UNUSED'}
                      </span>
                    </button>

                    <div className="p-2.5 border-t border-[#18181E] space-y-2 flex-1 flex flex-col justify-between">
                      <div className="space-y-0.5">
                        <p
                          className="text-[10px] font-mono text-white truncate"
                          title={item.filename}
                        >
                          {item.filename}
                        </p>
                        <p className="text-[9px] text-[#7A7A86] tabular-nums">
                          {formatBytes(item.size)}
                        </p>
                      </div>

                      <div className="flex items-center justify-between gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            onSelect(item.url);
                            onClose();
                          }}
                          className="flex-1 bg-white/10 hover:bg-white hover:text-black text-white py-1 px-2 text-[9px] font-semibold uppercase tracking-[0.16em] transition-colors cursor-pointer"
                        >
                          USE IMAGE
                        </button>
                        <button
                          type="button"
                          disabled={deletingBusy}
                          onClick={() => void handleDeleteAttempt(item, false)}
                          aria-label={`Delete ${item.filename}`}
                          className="p-1.5 border border-[#24242A] text-[#888892] hover:text-[#fbb03b] hover:border-[#fbb03b] cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
