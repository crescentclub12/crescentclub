import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  Clock,
  ExternalLink,
  Eye,
  FolderOpen,
  History,
  Layout,
  Loader2,
  Palette,
  Plus,
  RotateCcw,
  Save,
  Search as SearchIcon,
  Settings as SettingsIcon,
  ShoppingBag,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { STOREFRONT_CONFIG } from '../config/storefrontConfig.ts';
import {
  ALL_HOMEPAGE_SECTIONS,
  computeSettingsDiffSummary,
  createDefaultSection,
  createDefaultWebsiteEditorConfig,
  normalizeWebsiteEditorConfig,
  type CustomCategoryItem,
  type CustomNavLink,
  type HomepageSectionKey,
  type ScheduledAnnouncementItem,
  type SocialLinkItem,
  type WebsiteEditorConfig,
  type WebsiteEditorSectionKey,
} from '../config/websiteEditorSchema.ts';
import {
  discardWebsiteEditorDraft,
  fetchWebsiteEditorState,
  publishWebsiteEditorChanges,
  restoreWebsiteEditorVersion,
  saveWebsiteEditorDraft,
} from '../lib/api.ts';
import { useClub } from '../lib/authContext.tsx';
import { DEFAULT_BRAND_LOGO_URL } from '../lib/clubData.ts';
import type { StoreSettings, WebsiteEditorVersion } from '../types.ts';
import { AssetLibraryModal } from './AssetLibraryModal.tsx';
import { StorefrontFeatureSettingsPanel } from './StorefrontFeatureSettingsPanel.tsx';
import { WebsiteLivePreview, type PreviewTargetTab } from './WebsiteLivePreview.tsx';

type EditorCategoryTab = WebsiteEditorSectionKey;

interface WebsiteEditorPanelProps {
  onShowToast: (msg: string) => void;
  onJumpToAdminTab?: (tab: 'settings' | 'early_access' | 'products' | 'orders' | 'integrations') => void;
}

const SECTION_META: Array<{
  id: EditorCategoryTab;
  code: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  previewTarget: PreviewTargetTab;
}> = [
  { id: 'homepage', code: 'A', label: 'Homepage', icon: Layout, previewTarget: 'homepage' },
  { id: 'design', code: 'B', label: 'Design & Theme', icon: Palette, previewTarget: 'homepage' },
  { id: 'boutique3d', code: 'C', label: '3D Boutique', icon: Sparkles, previewTarget: 'boutique3d' },
  { id: 'storefront', code: 'D', label: 'Storefront', icon: ShoppingBag, previewTarget: 'storefront' },
  { id: 'navigation', code: 'E', label: 'Nav & Footer', icon: Layout, previewTarget: 'storefront' },
  { id: 'branding', code: 'F', label: 'Branding & Icons', icon: Sparkles, previewTarget: 'homepage' },
  { id: 'promotions', code: 'G', label: 'Promotions', icon: Tag, previewTarget: 'banner_promo' },
  { id: 'seo', code: 'H', label: 'SEO & Sitemap', icon: SearchIcon, previewTarget: 'seo_head' },
  { id: 'checkoutAndStore', code: 'I', label: 'Store & Checkout', icon: SettingsIcon, previewTarget: 'storefront' },
];

const HOMEPAGE_SECTION_NAMES: Record<HomepageSectionKey, string> = {
  hero_logo: '3D Hero Logo & Brand Title',
  promo_banner: 'Homepage Promo Banner',
  countdown: 'Scheduled Drop Countdown',
  early_access: 'Early Access Request Form',
  gate_entry: 'Password Gate / Enter Store Buttons',
};

function stripOwnerFields(settings: StoreSettings): StoreSettings {
  const copy = { ...settings } as Record<string, unknown>;
  delete copy.storeOpen;
  delete copy.closedMessage;
  delete copy.ownerEmail;
  delete copy.supportEmail;
  return copy as unknown as StoreSettings;
}

function ImageAssetField({
  label,
  hint,
  value,
  onChange,
  onOpenAssetLibrary,
  onReset,
}: {
  label: string;
  hint?: string;
  value: string;
  onChange: (val: string) => void;
  onOpenAssetLibrary: () => void;
  onReset?: () => void;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label className="block text-[10px] uppercase tracking-[0.2em] text-[#8E8E99]">
          {label}
        </label>
        {onReset && value && (
          <button
            type="button"
            onClick={onReset}
            className="text-[9px] uppercase tracking-[0.16em] text-[#888892] hover:text-white cursor-pointer"
          >
            CLEAR
          </button>
        )}
      </div>
      {hint && <p className="text-[11px] text-[#7A7A86]">{hint}</p>}
      <div className="flex items-center gap-2">
        <div className="h-11 w-11 shrink-0 border border-[#24242C] bg-black flex items-center justify-center p-1 overflow-hidden">
          {value ? (
            <img src={value} alt={label} className="max-h-full max-w-full object-contain" />
          ) : (
            <span className="text-[8px] uppercase text-[#5A5A64]">NONE</span>
          )}
        </div>
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="/api/uploads/... or https://..."
          className="flex-1 bg-black border border-[#26262E] px-3 py-2 text-xs text-white focus:border-white focus:outline-none"
        />
        <button
          type="button"
          onClick={onOpenAssetLibrary}
          className="inline-flex items-center gap-1.5 border border-[#2E2E38] bg-[#0E0E13] hover:border-white px-3 py-2 text-[10px] uppercase tracking-[0.16em] text-white shrink-0 cursor-pointer"
        >
          <FolderOpen className="h-3.5 w-3.5" />
          <span>R2 / UPLOAD</span>
        </button>
      </div>
    </div>
  );
}

function ColorField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (val: string) => void;
}) {
  const safeHex = /^#[0-9a-fA-F]{6}$/.test(value) ? value : '#000000';
  return (
    <div className="space-y-1.5">
      <label className="block text-[10px] uppercase tracking-[0.18em] text-[#8E8E99]">
        {label}
      </label>
      <div className="flex items-center gap-2">
        <input
          type="color"
          value={safeHex}
          onChange={(e) => onChange(e.target.value)}
          className="h-9 w-10 bg-black border border-[#26262E] cursor-pointer p-0.5 shrink-0"
        />
        <input
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="w-full bg-black border border-[#26262E] px-2.5 py-2 text-xs text-white font-mono focus:border-white focus:outline-none"
        />
      </div>
    </div>
  );
}

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-4 border border-[#1E1E24] bg-black/60 px-3.5 py-2.5 cursor-pointer">
      <div>
        <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-white">{label}</p>
        {description && <p className="text-[11px] text-[#7E7E8A] mt-0.5">{description}</p>}
      </div>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-4 w-4 accent-white shrink-0"
      />
    </label>
  );
}

export function WebsiteEditorPanel({
  onShowToast,
  onJumpToAdminTab,
}: WebsiteEditorPanelProps) {
  const { state, refreshClubState } = useClub();

  const [activeCategory, setActiveCategory] = useState<EditorCategoryTab>('homepage');
  const [publishedSnapshot, setPublishedSnapshot] = useState<StoreSettings>(() =>
    stripOwnerFields({
      ...state.settings,
      siteEditor: normalizeWebsiteEditorConfig(state.settings.siteEditor),
    })
  );
  const [draftSettings, setDraftSettings] = useState<StoreSettings>(() =>
    stripOwnerFields({
      ...state.settings,
      siteEditor: normalizeWebsiteEditorConfig(state.settings.siteEditor),
    })
  );

  const [versions, setVersions] = useState<WebsiteEditorVersion[]>([]);
  const [serverDraftMeta, setServerDraftMeta] = useState<{
    hasDraft: boolean;
    updatedAt: string | null;
    updatedBy: string | null;
  }>({ hasDraft: false, updatedAt: null, updatedBy: null });

  const [loadingEditor, setLoadingEditor] = useState(true);
  const [savingDraft, setSavingDraft] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);

  const [previewOpen, setPreviewOpen] = useState(false);
  const [publishModalOpen, setPublishModalOpen] = useState(false);
  const [publishNote, setPublishNote] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);

  const [assetModal, setAssetModal] = useState<{
    open: boolean;
    title: string;
    currentUrl: string;
    uploadPrefix: string;
    onSelect: (url: string) => void;
  } | null>(null);

  const [newCategoryName, setNewCategoryName] = useState('');

  const loadEditorFromServer = useCallback(async () => {
    setLoadingEditor(true);
    const res = await fetchWebsiteEditorState();
    setLoadingEditor(false);
    if (!res.ok || !res.data?.ok) {
      return;
    }

    const baseLive: StoreSettings = stripOwnerFields({
      ...state.settings,
      ...(res.data.publishedSettings || {}),
      siteEditor: normalizeWebsiteEditorConfig(
        res.data.publishedSettings?.siteEditor || state.settings.siteEditor
      ),
    });
    setPublishedSnapshot(baseLive);

    if (res.data.hasDraft && res.data.draftSettings) {
      const mergedDraft: StoreSettings = stripOwnerFields({
        ...baseLive,
        ...res.data.draftSettings,
        siteEditor: normalizeWebsiteEditorConfig(
          res.data.draftSettings.siteEditor || baseLive.siteEditor
        ),
      });
      setDraftSettings(mergedDraft);
      setServerDraftMeta({
        hasDraft: true,
        updatedAt: res.data.updatedAt || null,
        updatedBy: res.data.updatedBy || null,
      });
    } else {
      setDraftSettings(baseLive);
      setServerDraftMeta({ hasDraft: false, updatedAt: null, updatedBy: null });
    }

    setVersions(Array.isArray(res.data.versions) ? res.data.versions : []);
  }, [state.settings]);

  useEffect(() => {
    void loadEditorFromServer();
    // Load initially on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const editor = useMemo(
    () => normalizeWebsiteEditorConfig(draftSettings.siteEditor),
    [draftSettings.siteEditor]
  );

  const diffSummary = useMemo(
    () => computeSettingsDiffSummary(publishedSnapshot, draftSettings),
    [publishedSnapshot, draftSettings]
  );

  const hasLocalDiff = diffSummary.length > 0;

  const updateSiteEditorSection = useCallback(
    <K extends WebsiteEditorSectionKey>(
      section: K,
      updater:
        | Partial<WebsiteEditorConfig[K]>
        | ((prev: WebsiteEditorConfig[K]) => WebsiteEditorConfig[K])
    ) => {
      setDraftSettings((prev) => {
        const currentEditor = normalizeWebsiteEditorConfig(prev.siteEditor);
        const currentSection = currentEditor[section];
        const nextSection =
          typeof updater === 'function'
            ? updater(currentSection)
            : { ...currentSection, ...updater };
        return {
          ...prev,
          siteEditor: {
            ...currentEditor,
            [section]: nextSection,
          },
        };
      });
    },
    []
  );

  const handleSaveDraft = async () => {
    setSavingDraft(true);
    const res = await saveWebsiteEditorDraft(stripOwnerFields(draftSettings));
    setSavingDraft(false);
    if (!res.ok) {
      onShowToast(res.data?.error || 'Could not save draft.');
      return;
    }
    setServerDraftMeta({
      hasDraft: true,
      updatedAt: res.data?.updatedAt || new Date().toISOString(),
      updatedBy: res.data?.updatedBy || 'admin',
    });
    onShowToast('Draft saved to Cloudflare D1. Public website remains unchanged until Publish.');
  };

  const handleConfirmPublish = async () => {
    setPublishing(true);
    const res = await publishWebsiteEditorChanges(stripOwnerFields(draftSettings), publishNote);
    setPublishing(false);
    if (!res.ok || !res.data?.ok) {
      onShowToast(res.data?.error || 'Failed to publish changes.');
      return;
    }
    const nextLive = stripOwnerFields(
      res.data.settings || draftSettings
    );
    setPublishedSnapshot(nextLive);
    setDraftSettings(nextLive);
    setServerDraftMeta({ hasDraft: false, updatedAt: null, updatedBy: null });
    if (Array.isArray(res.data.versions)) {
      setVersions(res.data.versions);
    }
    setPublishNote('');
    setPublishModalOpen(false);
    await refreshClubState();
    onShowToast(
      `Published v${res.data.version?.versionNumber || ''} live to the public website.`
    );
  };

  const handleDiscardDraft = async () => {
    setDiscarding(true);
    const res = await discardWebsiteEditorDraft();
    setDiscarding(false);
    if (!res.ok) {
      onShowToast(res.data?.error || 'Could not discard draft.');
      return;
    }
    setDraftSettings(publishedSnapshot);
    setServerDraftMeta({ hasDraft: false, updatedAt: null, updatedBy: null });
    onShowToast('Draft discarded. Reverted editor to current live settings.');
  };

  const handleRestoreVersion = async (
    version: WebsiteEditorVersion,
    mode: 'publish' | 'draft'
  ) => {
    setRestoringId(version.id);
    const res = await restoreWebsiteEditorVersion(version.id, mode);
    setRestoringId(null);
    if (!res.ok || !res.data?.ok) {
      onShowToast(res.data?.error || 'Could not restore version.');
      return;
    }
    if (mode === 'draft' && res.data.draftSettings) {
      const mergedDraft = stripOwnerFields({
        ...publishedSnapshot,
        ...res.data.draftSettings,
        siteEditor: normalizeWebsiteEditorConfig(
          res.data.draftSettings.siteEditor || publishedSnapshot.siteEditor
        ),
      });
      setDraftSettings(mergedDraft);
      setServerDraftMeta({
        hasDraft: true,
        updatedAt: new Date().toISOString(),
        updatedBy: 'admin',
      });
      setHistoryOpen(false);
      onShowToast(`Loaded v${version.versionNumber} into draft editor for review.`);
      return;
    }

    if (res.data.settings) {
      const nextLive = stripOwnerFields(res.data.settings);
      setPublishedSnapshot(nextLive);
      setDraftSettings(nextLive);
      setServerDraftMeta({ hasDraft: false, updatedAt: null, updatedBy: null });
      if (Array.isArray(res.data.versions)) {
        setVersions(res.data.versions);
      }
      setHistoryOpen(false);
      await refreshClubState();
      onShowToast(`Restored v${version.versionNumber} and published live.`);
    }
  };

  const handleResetSection = (section: WebsiteEditorSectionKey) => {
    const freshSection = createDefaultSection(section);
    updateSiteEditorSection(section, () => freshSection);
    if (section === 'branding') {
      setDraftSettings((prev) => ({
        ...prev,
        brandName: 'CRESCENT CLUB®',
        brandLogoUrl: DEFAULT_BRAND_LOGO_URL,
        brandTagline: 'NOT MADE TO BLEND.',
      }));
    } else if (section === 'promotions') {
      setDraftSettings((prev) => ({
        ...prev,
        announcementEnabled: STOREFRONT_CONFIG.announcementMarquee.enabled,
        announcementText: STOREFRONT_CONFIG.announcementMarquee.text,
        announcementSpeedSeconds: STOREFRONT_CONFIG.announcementMarquee.speedSeconds,
        discountShowcase: structuredClone(STOREFRONT_CONFIG.discountShowcase),
      }));
    }
    onShowToast(`Reset ${SECTION_META.find((s) => s.id === section)?.label || section} to defaults (in draft).`);
  };

  const openAssetPicker = (
    title: string,
    currentUrl: string,
    uploadPrefix: string,
    onSelect: (url: string) => void
  ) => {
    setAssetModal({
      open: true,
      title,
      currentUrl,
      uploadPrefix,
      onSelect,
    });
  };

  const activeMeta = SECTION_META.find((s) => s.id === activeCategory) || SECTION_META[0];

  const moveHomepageSection = (index: number, delta: -1 | 1) => {
    const nextOrder = [...editor.homepage.sectionOrder];
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= nextOrder.length) return;
    const [moved] = nextOrder.splice(index, 1);
    nextOrder.splice(targetIdx, 0, moved);
    updateSiteEditorSection('homepage', { sectionOrder: nextOrder });
  };

  return (
    <div className="space-y-6">
      {/* Sticky Top Workflow & Publishing Bar */}
      <section className="bg-[#09090C]/95 border border-[#26262E] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="font-editorial text-2xl sm:text-3xl text-white">
                WEBSITE EDITOR
              </h2>
              {hasLocalDiff || serverDraftMeta.hasDraft ? (
                <span className="border border-[#C26B6E]/60 bg-[#C26B6E]/15 px-2.5 py-0.5 text-[10px] uppercase tracking-[0.18em] text-[#F2B8BA]">
                  {hasLocalDiff ? `UNPUBLISHED CHANGES (${diffSummary.length})` : 'DRAFT SAVED'}
                </span>
              ) : (
                <span className="border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] uppercase tracking-[0.18em] text-emerald-300">
                  PUBLISHED LIVE
                </span>
              )}
              {loadingEditor && (
                <span className="inline-flex items-center gap-1 text-[10px] uppercase tracking-[0.16em] text-[#888892]">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  SYNCING...
                </span>
              )}
            </div>
            <p className="text-xs text-[#9A9AA6] mt-1">
              Customize homepage, colors, typography, 3D boutique, product cards, navigation, branding, promotions, and SEO. Drafts never appear to visitors until published.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setPreviewOpen(true)}
              className="inline-flex items-center gap-1.5 border border-white/30 bg-black hover:border-white px-3.5 py-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-white cursor-pointer"
            >
              <Eye className="h-3.5 w-3.5" />
              <span>PREVIEW WEBSITE</span>
            </button>

            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              className="inline-flex items-center gap-1.5 border border-[#2C2C34] bg-black hover:border-white px-3.5 py-2 text-[10px] uppercase tracking-[0.18em] text-[#D4D4DC] hover:text-white cursor-pointer"
            >
              <History className="h-3.5 w-3.5" />
              <span>VERSIONS ({versions.length})</span>
            </button>

            <button
              type="button"
              onClick={() =>
                openAssetPicker(
                  'GLOBAL R2 IMAGE & ASSET LIBRARY',
                  '',
                  'site-asset',
                  (url) => {
                    void navigator.clipboard?.writeText?.(url).catch(() => {});
                    onShowToast(`Asset URL copied: ${url}`);
                  }
                )
              }
              className="inline-flex items-center gap-1.5 border border-[#2C2C34] bg-black hover:border-white px-3.5 py-2 text-[10px] uppercase tracking-[0.18em] text-[#D4D4DC] hover:text-white cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>ASSETS (R2)</span>
            </button>

            {(hasLocalDiff || serverDraftMeta.hasDraft) && (
              <button
                type="button"
                disabled={discarding}
                onClick={handleDiscardDraft}
                className="inline-flex items-center gap-1.5 border border-[#2C2C34] bg-black hover:border-[#C26B6E] px-3.5 py-2 text-[10px] uppercase tracking-[0.18em] text-[#A3A3AF] hover:text-[#F2B8BA] cursor-pointer disabled:opacity-50"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>{discarding ? 'DISCARDING...' : 'DISCARD DRAFT'}</span>
              </button>
            )}

            <button
              type="button"
              disabled={savingDraft}
              onClick={handleSaveDraft}
              className="inline-flex items-center gap-1.5 border border-[#3A3A46] bg-[#14141A] hover:border-white px-4 py-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-white cursor-pointer disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{savingDraft ? 'SAVING DRAFT...' : 'SAVE DRAFT'}</span>
            </button>

            <button
              type="button"
              onClick={() => setPublishModalOpen(true)}
              className="inline-flex items-center gap-1.5 bg-white text-black hover:bg-[#E5E5E5] px-4 py-2 text-[10px] font-semibold uppercase tracking-[0.2em] cursor-pointer"
            >
              <Check className="h-3.5 w-3.5" />
              <span>PUBLISH CHANGES</span>
            </button>
          </div>
        </div>

        {/* Category A–I Tab Bar */}
        <div className="flex flex-wrap gap-1.5 pt-2 border-t border-[#1D1D24]">
          {SECTION_META.map((sec) => {
            const Icon = sec.icon;
            const active = activeCategory === sec.id;
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => setActiveCategory(sec.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-[10px] uppercase tracking-[0.18em] border transition-colors cursor-pointer ${
                  active
                    ? 'bg-white text-black border-white font-semibold'
                    : 'bg-black text-[#8E8E99] border-[#22222A] hover:text-white hover:border-[#3A3A44]'
                }`}
              >
                <span className="font-mono opacity-75">{sec.code}.</span>
                <Icon className="h-3 w-3" />
                <span>{sec.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Active Category Header with Section Reset */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-1">
        <div>
          <p className="text-[10px] uppercase tracking-[0.22em] text-[#888892]">
            CATEGORY {activeMeta.code}
          </p>
          <h3 className="font-editorial text-2xl text-white">{activeMeta.label} Editor</h3>
        </div>
        <button
          type="button"
          onClick={() => handleResetSection(activeCategory)}
          className="inline-flex items-center gap-1.5 border border-[#2C2C34] bg-black hover:border-white px-3 py-1.5 text-[10px] uppercase tracking-[0.18em] text-[#A3A3AF] hover:text-white cursor-pointer"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>RESET {activeMeta.label.toUpperCase()} TO DEFAULT</span>
        </button>
      </div>

      {/* ===================================================================== */}
      {/* A. HOMEPAGE EDITOR                                                    */}
      {/* ===================================================================== */}
      {activeCategory === 'homepage' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-4">
            <h4 className="font-editorial text-xl text-white">
              Section Visibility & Order
            </h4>
            <p className="text-[11px] text-[#8E8E99]">
              Show, hide, or reorder sections rendered on the homepage (/).
            </p>
            <div className="space-y-2">
              {editor.homepage.sectionOrder.map((key, idx) => (
                <div
                  key={key}
                  className="flex items-center justify-between gap-2 bg-black border border-[#1E1E24] px-3 py-2.5"
                >
                  <span className="text-xs uppercase tracking-[0.16em] text-white">
                    {idx + 1}. {HOMEPAGE_SECTION_NAMES[key]}
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveHomepageSection(idx, -1)}
                      aria-label={`Move ${key} up`}
                      className="p-1 border border-[#24242A] text-[#888892] hover:text-white disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowUp className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === editor.homepage.sectionOrder.length - 1}
                      onClick={() => moveHomepageSection(idx, 1)}
                      aria-label={`Move ${key} down`}
                      className="p-1 border border-[#24242A] text-[#888892] hover:text-white disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowDown className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2">
              <ToggleRow
                label="Show 3D Hero Logo"
                checked={editor.homepage.showHeroLogo && draftSettings.show3DHomeLogo}
                onChange={(v) => {
                  updateSiteEditorSection('homepage', { showHeroLogo: v });
                  setDraftSettings((prev) => ({ ...prev, show3DHomeLogo: v }));
                }}
              />
              <ToggleRow
                label="Show Brand Title"
                checked={editor.homepage.showBrandTitle}
                onChange={(v) => updateSiteEditorSection('homepage', { showBrandTitle: v })}
              />
              <ToggleRow
                label="Show Brand Tagline"
                checked={editor.homepage.showTagline}
                onChange={(v) => updateSiteEditorSection('homepage', { showTagline: v })}
              />
              <ToggleRow
                label="Show Skip Intro Button"
                checked={editor.homepage.showSkipIntroButton}
                onChange={(v) => updateSiteEditorSection('homepage', { showSkipIntroButton: v })}
              />
            </div>

            <div className="grid grid-cols-2 gap-3 pt-2">
              <div className="space-y-1.5">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  HERO SPACING
                </label>
                <select
                  value={editor.homepage.heroSpacing}
                  onChange={(e) =>
                    updateSiteEditorSection('homepage', {
                      heroSpacing: e.target.value as WebsiteEditorConfig['homepage']['heroSpacing'],
                    })
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                >
                  <option value="compact">COMPACT</option>
                  <option value="normal">NORMAL</option>
                  <option value="spacious">SPACIOUS</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  HERO ALIGNMENT
                </label>
                <select
                  value={editor.homepage.heroAlignment}
                  onChange={(e) =>
                    updateSiteEditorSection('homepage', {
                      heroAlignment: e.target.value as 'center' | 'left',
                    })
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                >
                  <option value="center">CENTER</option>
                  <option value="left">LEFT</option>
                </select>
              </div>
            </div>
          </section>

          <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-4">
            <h4 className="font-editorial text-xl text-white">
              Homepage Backgrounds & Hero Images (Desktop / Mobile)
            </h4>
            <ImageAssetField
              label="HERO IMAGE OVERRIDE (DESKTOP)"
              hint="Optional image shown below/with the homepage hero."
              value={editor.homepage.heroImageOverrideUrl}
              onChange={(v) => updateSiteEditorSection('homepage', { heroImageOverrideUrl: v })}
              onOpenAssetLibrary={() =>
                openAssetPicker('Desktop Hero Image', editor.homepage.heroImageOverrideUrl, 'hero-desktop', (v) =>
                  updateSiteEditorSection('homepage', { heroImageOverrideUrl: v })
                )
              }
              onReset={() => updateSiteEditorSection('homepage', { heroImageOverrideUrl: '' })}
            />
            <ImageAssetField
              label="HERO IMAGE OVERRIDE (MOBILE)"
              value={editor.homepage.heroMobileImageOverrideUrl}
              onChange={(v) =>
                updateSiteEditorSection('homepage', { heroMobileImageOverrideUrl: v })
              }
              onOpenAssetLibrary={() =>
                openAssetPicker(
                  'Mobile Hero Image',
                  editor.homepage.heroMobileImageOverrideUrl,
                  'hero-mobile',
                  (v) => updateSiteEditorSection('homepage', { heroMobileImageOverrideUrl: v })
                )
              }
              onReset={() =>
                updateSiteEditorSection('homepage', { heroMobileImageOverrideUrl: '' })
              }
            />
            <ImageAssetField
              label="DESKTOP BACKGROUND IMAGE"
              value={editor.homepage.desktopBackgroundUrl}
              onChange={(v) => updateSiteEditorSection('homepage', { desktopBackgroundUrl: v })}
              onOpenAssetLibrary={() =>
                openAssetPicker('Desktop Background', editor.homepage.desktopBackgroundUrl, 'bg-desktop', (v) =>
                  updateSiteEditorSection('homepage', { desktopBackgroundUrl: v })
                )
              }
              onReset={() => updateSiteEditorSection('homepage', { desktopBackgroundUrl: '' })}
            />
            <ImageAssetField
              label="MOBILE BACKGROUND IMAGE"
              value={editor.homepage.mobileBackgroundUrl}
              onChange={(v) => updateSiteEditorSection('homepage', { mobileBackgroundUrl: v })}
              onOpenAssetLibrary={() =>
                openAssetPicker('Mobile Background', editor.homepage.mobileBackgroundUrl, 'bg-mobile', (v) =>
                  updateSiteEditorSection('homepage', { mobileBackgroundUrl: v })
                )
              }
              onReset={() => updateSiteEditorSection('homepage', { mobileBackgroundUrl: '' })}
            />
            <div className="space-y-1">
              <div className="flex justify-between text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                <span>BACKGROUND OVERLAY DARKNESS</span>
                <span className="text-white tabular-nums">
                  {Math.round(editor.homepage.backgroundOverlayOpacity * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={0.95}
                step={0.05}
                value={editor.homepage.backgroundOverlayOpacity}
                onChange={(e) =>
                  updateSiteEditorSection('homepage', {
                    backgroundOverlayOpacity: Number(e.target.value),
                  })
                }
                className="w-full accent-white cursor-pointer"
              />
            </div>
          </section>

          <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-4">
            <h4 className="font-editorial text-xl text-white">
              Copy & CTA Buttons
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  EARLY ACCESS HEADING
                </label>
                <input
                  type="text"
                  value={editor.homepage.earlyAccessHeading}
                  onChange={(e) =>
                    updateSiteEditorSection('homepage', { earlyAccessHeading: e.target.value })
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  EARLY ACCESS SUBMIT BUTTON
                </label>
                <input
                  type="text"
                  value={editor.homepage.earlyAccessSubmitLabel}
                  onChange={(e) =>
                    updateSiteEditorSection('homepage', { earlyAccessSubmitLabel: e.target.value })
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
            </div>
            <div className="space-y-1">
              <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                EARLY ACCESS DESCRIPTION
              </label>
              <textarea
                rows={2}
                value={editor.homepage.earlyAccessDescription}
                onChange={(e) =>
                  updateSiteEditorSection('homepage', { earlyAccessDescription: e.target.value })
                }
                className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  COUNTDOWN TITLE
                </label>
                <input
                  type="text"
                  value={editor.homepage.countdownLabel}
                  onChange={(e) =>
                    updateSiteEditorSection('homepage', { countdownLabel: e.target.value })
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  GATE PASSWORD HEADING
                </label>
                <input
                  type="text"
                  value={editor.homepage.gateHeading}
                  onChange={(e) =>
                    updateSiteEditorSection('homepage', { gateHeading: e.target.value })
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  ENTER BOUTIQUE BUTTON TEXT
                </label>
                <input
                  type="text"
                  value={editor.homepage.enterBoutiqueButtonText}
                  onChange={(e) =>
                    updateSiteEditorSection('homepage', { enterBoutiqueButtonText: e.target.value })
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  ENTER STORE BUTTON TEXT
                </label>
                <input
                  type="text"
                  value={editor.homepage.enterStoreButtonText}
                  onChange={(e) =>
                    updateSiteEditorSection('homepage', { enterStoreButtonText: e.target.value })
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  SKIP INTRO BUTTON TEXT
                </label>
                <input
                  type="text"
                  value={editor.homepage.skipIntroButtonText}
                  onChange={(e) =>
                    updateSiteEditorSection('homepage', { skipIntroButtonText: e.target.value })
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  CUSTOM PRIMARY CTA LINK (OPTIONAL)
                </label>
                <input
                  type="text"
                  placeholder="Default (/boutique or /store)"
                  value={editor.homepage.ctaButtonUrl}
                  onChange={(e) =>
                    updateSiteEditorSection('homepage', { ctaButtonUrl: e.target.value })
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
              <ColorField
                label="PRIMARY BTN BG"
                value={editor.homepage.primaryButtonBgColor}
                onChange={(v) =>
                  updateSiteEditorSection('homepage', { primaryButtonBgColor: v })
                }
              />
              <ColorField
                label="PRIMARY BTN TEXT"
                value={editor.homepage.primaryButtonTextColor}
                onChange={(v) =>
                  updateSiteEditorSection('homepage', { primaryButtonTextColor: v })
                }
              />
              <ColorField
                label="SECONDARY BG"
                value={editor.homepage.secondaryButtonBgColor}
                onChange={(v) =>
                  updateSiteEditorSection('homepage', { secondaryButtonBgColor: v })
                }
              />
              <ColorField
                label="SECONDARY TEXT"
                value={editor.homepage.secondaryButtonTextColor}
                onChange={(v) =>
                  updateSiteEditorSection('homepage', { secondaryButtonTextColor: v })
                }
              />
            </div>
          </section>

          <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h4 className="font-editorial text-xl text-white">Homepage Promo Banner</h4>
              <label className="inline-flex items-center gap-2 text-[10px] uppercase tracking-[0.16em] cursor-pointer">
                <input
                  type="checkbox"
                  checked={editor.homepage.promoBanner.enabled}
                  onChange={(e) =>
                    updateSiteEditorSection('homepage', (prev) => ({
                      ...prev,
                      promoBanner: { ...prev.promoBanner, enabled: e.target.checked },
                    }))
                  }
                  className="h-4 w-4 accent-white"
                />
                <span>ENABLED</span>
              </label>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  BANNER TITLE
                </label>
                <input
                  type="text"
                  value={editor.homepage.promoBanner.title}
                  onChange={(e) =>
                    updateSiteEditorSection('homepage', (prev) => ({
                      ...prev,
                      promoBanner: { ...prev.promoBanner, title: e.target.value },
                    }))
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  CTA BUTTON LABEL
                </label>
                <input
                  type="text"
                  value={editor.homepage.promoBanner.ctaText}
                  onChange={(e) =>
                    updateSiteEditorSection('homepage', (prev) => ({
                      ...prev,
                      promoBanner: { ...prev.promoBanner, ctaText: e.target.value },
                    }))
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  BANNER SUBTITLE
                </label>
                <input
                  type="text"
                  value={editor.homepage.promoBanner.subtitle}
                  onChange={(e) =>
                    updateSiteEditorSection('homepage', (prev) => ({
                      ...prev,
                      promoBanner: { ...prev.promoBanner, subtitle: e.target.value },
                    }))
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  CTA DESTINATION LINK
                </label>
                <input
                  type="text"
                  value={editor.homepage.promoBanner.ctaUrl}
                  onChange={(e) =>
                    updateSiteEditorSection('homepage', (prev) => ({
                      ...prev,
                      promoBanner: { ...prev.promoBanner, ctaUrl: e.target.value },
                    }))
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <ColorField
                label="BANNER BACKGROUND"
                value={editor.homepage.promoBanner.backgroundColor}
                onChange={(v) =>
                  updateSiteEditorSection('homepage', (prev) => ({
                    ...prev,
                    promoBanner: { ...prev.promoBanner, backgroundColor: v },
                  }))
                }
              />
              <ColorField
                label="BANNER TEXT COLOR"
                value={editor.homepage.promoBanner.textColor}
                onChange={(v) =>
                  updateSiteEditorSection('homepage', (prev) => ({
                    ...prev,
                    promoBanner: { ...prev.promoBanner, textColor: v },
                  }))
                }
              />
            </div>
            <ImageAssetField
              label="BANNER BACKGROUND IMAGE (DESKTOP)"
              value={editor.homepage.promoBanner.imageUrl}
              onChange={(v) =>
                updateSiteEditorSection('homepage', (prev) => ({
                  ...prev,
                  promoBanner: { ...prev.promoBanner, imageUrl: v },
                }))
              }
              onOpenAssetLibrary={() =>
                openAssetPicker(
                  'Banner Desktop Image',
                  editor.homepage.promoBanner.imageUrl,
                  'banner-desktop',
                  (v) =>
                    updateSiteEditorSection('homepage', (prev) => ({
                      ...prev,
                      promoBanner: { ...prev.promoBanner, imageUrl: v },
                    }))
                )
              }
            />
          </section>
        </div>
      )}

      {/* ===================================================================== */}
      {/* B. DESIGN & APPEARANCE                                                */}
      {/* ===================================================================== */}
      {activeCategory === 'design' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-4">
            <h4 className="font-editorial text-xl text-white">Palette & Surfaces</h4>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <ColorField
                label="PRIMARY"
                value={editor.design.primaryColor}
                onChange={(v) => updateSiteEditorSection('design', { primaryColor: v })}
              />
              <ColorField
                label="SECONDARY"
                value={editor.design.secondaryColor}
                onChange={(v) => updateSiteEditorSection('design', { secondaryColor: v })}
              />
              <ColorField
                label="ACCENT (RED)"
                value={editor.design.accentColor}
                onChange={(v) => updateSiteEditorSection('design', { accentColor: v })}
              />
              <ColorField
                label="BACKGROUND"
                value={editor.design.backgroundColor}
                onChange={(v) => updateSiteEditorSection('design', { backgroundColor: v })}
              />
              <ColorField
                label="SURFACE / CARD"
                value={editor.design.surfaceColor}
                onChange={(v) => updateSiteEditorSection('design', { surfaceColor: v })}
              />
              <ColorField
                label="BORDER"
                value={editor.design.borderColor}
                onChange={(v) => updateSiteEditorSection('design', { borderColor: v })}
              />
              <ColorField
                label="TEXT"
                value={editor.design.textColor}
                onChange={(v) => updateSiteEditorSection('design', { textColor: v })}
              />
              <ColorField
                label="MUTED TEXT"
                value={editor.design.mutedTextColor}
                onChange={(v) => updateSiteEditorSection('design', { mutedTextColor: v })}
              />
            </div>

            <div className="grid grid-cols-2 gap-3 pt-2">
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  HEADING FONT
                </label>
                <select
                  value={editor.design.headingFont}
                  onChange={(e) =>
                    updateSiteEditorSection('design', {
                      headingFont: e.target.value as WebsiteEditorConfig['design']['headingFont'],
                    })
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                >
                  <option value="DM Sans">DM Sans</option>
                  <option value="Playfair Display">Playfair Display (Editorial)</option>
                  <option value="System Mono">JetBrains Mono</option>
                  <option value="Helvetica Neue">Helvetica Neue</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  BODY FONT
                </label>
                <select
                  value={editor.design.bodyFont}
                  onChange={(e) =>
                    updateSiteEditorSection('design', {
                      bodyFont: e.target.value as WebsiteEditorConfig['design']['bodyFont'],
                    })
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                >
                  <option value="DM Sans">DM Sans</option>
                  <option value="Playfair Display">Playfair Display</option>
                  <option value="System Mono">JetBrains Mono</option>
                  <option value="Helvetica Neue">Helvetica Neue</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  DESKTOP FONT SIZE ({editor.design.desktopBaseFontSizePx}px)
                </label>
                <input
                  type="range"
                  min={13}
                  max={20}
                  value={editor.design.desktopBaseFontSizePx}
                  onChange={(e) =>
                    updateSiteEditorSection('design', {
                      desktopBaseFontSizePx: Number(e.target.value),
                    })
                  }
                  className="w-full accent-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  MOBILE FONT SIZE ({editor.design.mobileBaseFontSizePx}px)
                </label>
                <input
                  type="range"
                  min={12}
                  max={19}
                  value={editor.design.mobileBaseFontSizePx}
                  onChange={(e) =>
                    updateSiteEditorSection('design', {
                      mobileBaseFontSizePx: Number(e.target.value),
                    })
                  }
                  className="w-full accent-white"
                />
              </div>
            </div>
          </section>

          <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-4">
            <h4 className="font-editorial text-xl text-white">
              Responsive Grid, Shapes & Background Texture
            </h4>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  DESKTOP COLUMNS
                </label>
                <select
                  value={editor.design.desktopGridColumns}
                  onChange={(e) =>
                    updateSiteEditorSection('design', {
                      desktopGridColumns: Number(e.target.value) as 2 | 3 | 4,
                    })
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                >
                  <option value={2}>2 Columns</option>
                  <option value={3}>3 Columns (Default)</option>
                  <option value={4}>4 Columns</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  MOBILE COLUMNS
                </label>
                <select
                  value={editor.design.mobileGridColumns}
                  onChange={(e) =>
                    updateSiteEditorSection('design', {
                      mobileGridColumns: Number(e.target.value) as 1 | 2,
                    })
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                >
                  <option value={1}>1 Column</option>
                  <option value={2}>2 Columns (Default)</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  BUTTON RADIUS
                </label>
                <select
                  value={editor.design.buttonRadius}
                  onChange={(e) =>
                    updateSiteEditorSection('design', {
                      buttonRadius: e.target.value as '0px' | '2px' | '6px',
                    })
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                >
                  <option value="0px">Sharp Architectural (0px)</option>
                  <option value="2px">Micro Bevel (2px)</option>
                  <option value="6px">Soft (6px)</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  DESKTOP GRID GAP ({editor.design.desktopGridGapPx}px)
                </label>
                <input
                  type="range"
                  min={12}
                  max={60}
                  value={editor.design.desktopGridGapPx}
                  onChange={(e) =>
                    updateSiteEditorSection('design', {
                      desktopGridGapPx: Number(e.target.value),
                    })
                  }
                  className="w-full accent-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  MOBILE GRID GAP ({editor.design.mobileGridGapPx}px)
                </label>
                <input
                  type="range"
                  min={8}
                  max={36}
                  value={editor.design.mobileGridGapPx}
                  onChange={(e) =>
                    updateSiteEditorSection('design', {
                      mobileGridGapPx: Number(e.target.value),
                    })
                  }
                  className="w-full accent-white"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                BACKGROUND TEXTURE MODE
              </label>
              <select
                value={editor.design.backgroundMode}
                onChange={(e) =>
                  updateSiteEditorSection('design', {
                    backgroundMode: e.target.value as WebsiteEditorConfig['design']['backgroundMode'],
                  })
                }
                className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
              >
                <option value="industrial_concrete">Industrial Concrete / Camo (Default)</option>
                <option value="solid">Solid Color Only</option>
                <option value="custom_image">Custom Uploaded Texture (Desktop / Mobile)</option>
              </select>
            </div>

            {editor.design.backgroundMode === 'custom_image' && (
              <div className="space-y-3 pt-1">
                <ImageAssetField
                  label="DESKTOP BACKGROUND TEXTURE"
                  value={editor.design.desktopTextureUrl}
                  onChange={(v) => updateSiteEditorSection('design', { desktopTextureUrl: v })}
                  onOpenAssetLibrary={() =>
                    openAssetPicker('Desktop Texture', editor.design.desktopTextureUrl, 'tex-desktop', (v) =>
                      updateSiteEditorSection('design', { desktopTextureUrl: v })
                    )
                  }
                />
                <ImageAssetField
                  label="MOBILE BACKGROUND TEXTURE"
                  value={editor.design.mobileTextureUrl}
                  onChange={(v) => updateSiteEditorSection('design', { mobileTextureUrl: v })}
                  onOpenAssetLibrary={() =>
                    openAssetPicker('Mobile Texture', editor.design.mobileTextureUrl, 'tex-mobile', (v) =>
                      updateSiteEditorSection('design', { mobileTextureUrl: v })
                    )
                  }
                />
              </div>
            )}

            <ToggleRow
              label="Enable Subtle Interface Animations"
              checked={editor.design.animationsEnabled}
              onChange={(v) => updateSiteEditorSection('design', { animationsEnabled: v })}
            />
          </section>
        </div>
      )}

      {/* ===================================================================== */}
      {/* C. 3D BOUTIQUE EDITOR                                                 */}
      {/* ===================================================================== */}
      {activeCategory === 'boutique3d' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-4">
            <h4 className="font-editorial text-xl text-white">
              Showroom Architecture & Lighting
            </h4>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <ColorField
                label="WALL TINT"
                value={editor.boutique3d.wallTintColor}
                onChange={(v) => updateSiteEditorSection('boutique3d', { wallTintColor: v })}
              />
              <ColorField
                label="FLOOR TINT"
                value={editor.boutique3d.floorTintColor}
                onChange={(v) => updateSiteEditorSection('boutique3d', { floorTintColor: v })}
              />
              <ColorField
                label="CAMO ALCOVE TINT"
                value={editor.boutique3d.alcoveTintColor}
                onChange={(v) => updateSiteEditorSection('boutique3d', { alcoveTintColor: v })}
              />
              <ColorField
                label="WARM SPOTLIGHT"
                value={editor.boutique3d.warmSpotColor}
                onChange={(v) => updateSiteEditorSection('boutique3d', { warmSpotColor: v })}
              />
              <ColorField
                label="COOL RIM LIGHT"
                value={editor.boutique3d.coolRimColor}
                onChange={(v) => updateSiteEditorSection('boutique3d', { coolRimColor: v })}
              />
            </div>

            <div className="grid grid-cols-2 gap-4 pt-1">
              <div className="space-y-1">
                <div className="flex justify-between text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  <span>AMBIENT INTENSITY</span>
                  <span className="text-white tabular-nums">{editor.boutique3d.ambientLightIntensity}</span>
                </div>
                <input
                  type="range"
                  min={0.2}
                  max={2}
                  step={0.05}
                  value={editor.boutique3d.ambientLightIntensity}
                  onChange={(e) =>
                    updateSiteEditorSection('boutique3d', {
                      ambientLightIntensity: Number(e.target.value),
                    })
                  }
                  className="w-full accent-white"
                />
              </div>
              <div className="space-y-1">
                <div className="flex justify-between text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  <span>WARM SPOT INTENSITY</span>
                  <span className="text-white tabular-nums">{editor.boutique3d.warmSpotIntensity}</span>
                </div>
                <input
                  type="range"
                  min={0.3}
                  max={3}
                  step={0.05}
                  value={editor.boutique3d.warmSpotIntensity}
                  onChange={(e) =>
                    updateSiteEditorSection('boutique3d', {
                      warmSpotIntensity: Number(e.target.value),
                    })
                  }
                  className="w-full accent-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <ToggleRow
                label="Entrance 3D Logo"
                checked={editor.boutique3d.showEntranceLogo}
                onChange={(v) => updateSiteEditorSection('boutique3d', { showEntranceLogo: v })}
              />
              <ToggleRow
                label="Main Wall 3D Logo"
                checked={editor.boutique3d.showMainWallLogo}
                onChange={(v) => updateSiteEditorSection('boutique3d', { showMainWallLogo: v })}
              />
              <ToggleRow
                label="Center Plinth"
                checked={editor.boutique3d.showCenterPlinth}
                onChange={(v) => updateSiteEditorSection('boutique3d', { showCenterPlinth: v })}
              />
              <ToggleRow
                label="Garment Racks"
                checked={editor.boutique3d.showGarmentRacks}
                onChange={(v) => updateSiteEditorSection('boutique3d', { showGarmentRacks: v })}
              />
              <ToggleRow
                label="Gallery Bench"
                checked={editor.boutique3d.showBench}
                onChange={(v) => updateSiteEditorSection('boutique3d', { showBench: v })}
              />
              <ToggleRow
                label="Floating Dust Motes"
                checked={editor.boutique3d.showDustMotes}
                onChange={(v) => updateSiteEditorSection('boutique3d', { showDustMotes: v })}
              />
              <ToggleRow
                label="Glass Vitrine Logo"
                checked={editor.boutique3d.showVitrineLogo}
                onChange={(v) => updateSiteEditorSection('boutique3d', { showVitrineLogo: v })}
              />
              <ToggleRow
                label="Side Wall Logos"
                checked={editor.boutique3d.showSideWallLogos}
                onChange={(v) => updateSiteEditorSection('boutique3d', { showSideWallLogos: v })}
              />
            </div>
          </section>

          <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-4">
            <h4 className="font-editorial text-xl text-white">
              Camera, Door Speed, Performance & Captions
            </h4>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  TOUR DURATION ({editor.boutique3d.tourDurationSeconds}s)
                </label>
                <input
                  type="range"
                  min={8}
                  max={32}
                  step={0.5}
                  value={editor.boutique3d.tourDurationSeconds}
                  onChange={(e) =>
                    updateSiteEditorSection('boutique3d', {
                      tourDurationSeconds: Number(e.target.value),
                    })
                  }
                  className="w-full accent-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  DOOR SPEED ({editor.boutique3d.doorOpenSpeed}×)
                </label>
                <input
                  type="range"
                  min={0.5}
                  max={2}
                  step={0.1}
                  value={editor.boutique3d.doorOpenSpeed}
                  onChange={(e) =>
                    updateSiteEditorSection('boutique3d', {
                      doorOpenSpeed: Number(e.target.value),
                    })
                  }
                  className="w-full accent-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  DESKTOP FOV ({editor.boutique3d.desktopFov}°)
                </label>
                <input
                  type="range"
                  min={34}
                  max={64}
                  value={editor.boutique3d.desktopFov}
                  onChange={(e) =>
                    updateSiteEditorSection('boutique3d', {
                      desktopFov: Number(e.target.value),
                    })
                  }
                  className="w-full accent-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  MOBILE FOV ({editor.boutique3d.mobileFov}°)
                </label>
                <input
                  type="range"
                  min={40}
                  max={72}
                  value={editor.boutique3d.mobileFov}
                  onChange={(e) =>
                    updateSiteEditorSection('boutique3d', {
                      mobileFov: Number(e.target.value),
                    })
                  }
                  className="w-full accent-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  3D LOGO SCALE ({editor.boutique3d.logoScale}×)
                </label>
                <input
                  type="range"
                  min={0.6}
                  max={1.5}
                  step={0.05}
                  value={editor.boutique3d.logoScale}
                  onChange={(e) =>
                    updateSiteEditorSection('boutique3d', {
                      logoScale: Number(e.target.value),
                    })
                  }
                  className="w-full accent-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  CAMERA ZOOM OFFSET ({editor.boutique3d.cameraZoomOffset})
                </label>
                <input
                  type="range"
                  min={-1.5}
                  max={1.5}
                  step={0.1}
                  value={editor.boutique3d.cameraZoomOffset}
                  onChange={(e) =>
                    updateSiteEditorSection('boutique3d', {
                      cameraZoomOffset: Number(e.target.value),
                    })
                  }
                  className="w-full accent-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  DESKTOP MAX DPR ({editor.boutique3d.desktopPixelRatioCap})
                </label>
                <input
                  type="range"
                  min={1}
                  max={2.5}
                  step={0.25}
                  value={editor.boutique3d.desktopPixelRatioCap}
                  onChange={(e) =>
                    updateSiteEditorSection('boutique3d', {
                      desktopPixelRatioCap: Number(e.target.value),
                    })
                  }
                  className="w-full accent-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  MOBILE MAX DPR ({editor.boutique3d.mobilePixelRatioCap})
                </label>
                <input
                  type="range"
                  min={1}
                  max={2}
                  step={0.25}
                  value={editor.boutique3d.mobilePixelRatioCap}
                  onChange={(e) =>
                    updateSiteEditorSection('boutique3d', {
                      mobilePixelRatioCap: Number(e.target.value),
                    })
                  }
                  className="w-full accent-white"
                />
              </div>
            </div>

            <ToggleRow
              label="Physical Glass Transmission"
              description="High-craft crystal refraction on vitrines (turn off to boost older mobile GPUs)."
              checked={editor.boutique3d.enableGlassTransmission}
              onChange={(v) =>
                updateSiteEditorSection('boutique3d', { enableGlassTransmission: v })
              }
            />

            <div className="space-y-1">
              <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                SKIP BUTTON TEXT
              </label>
              <input
                type="text"
                value={editor.boutique3d.skipButtonText}
                onChange={(e) =>
                  updateSiteEditorSection('boutique3d', { skipButtonText: e.target.value })
                }
                className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                STAGE TOUR CAPTIONS (4 PHASES)
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {editor.boutique3d.stageCaptions.map((cap, idx) => (
                  <input
                    key={idx}
                    type="text"
                    value={cap}
                    onChange={(e) => {
                      const next = [...editor.boutique3d.stageCaptions];
                      next[idx] = e.target.value;
                      updateSiteEditorSection('boutique3d', { stageCaptions: next });
                    }}
                    className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                  />
                ))}
              </div>
            </div>
          </section>
        </div>
      )}

      {/* ===================================================================== */}
      {/* D. STOREFRONT EDITOR                                                  */}
      {/* ===================================================================== */}
      {activeCategory === 'storefront' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-4">
            <h4 className="font-editorial text-xl text-white">
              Store Heading, Cards & Image Normalization
            </h4>
            <ToggleRow
              label="Show Optional Store Collection Header"
              checked={editor.storefront.showStoreHeaderBanner}
              onChange={(v) =>
                updateSiteEditorSection('storefront', { showStoreHeaderBanner: v })
              }
            />
            {editor.storefront.showStoreHeaderBanner && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  value={editor.storefront.storeHeading}
                  onChange={(e) =>
                    updateSiteEditorSection('storefront', { storeHeading: e.target.value })
                  }
                  placeholder="Collection Heading"
                  className="bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
                <input
                  type="text"
                  value={editor.storefront.storeSubtitle}
                  onChange={(e) =>
                    updateSiteEditorSection('storefront', { storeSubtitle: e.target.value })
                  }
                  placeholder="Subtitle"
                  className="bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  DEFAULT PRODUCT SCALE ({editor.storefront.defaultImageScale}×)
                </label>
                <input
                  type="range"
                  min={0.7}
                  max={1.2}
                  step={0.05}
                  value={editor.storefront.defaultImageScale}
                  onChange={(e) =>
                    updateSiteEditorSection('storefront', {
                      defaultImageScale: Number(e.target.value),
                    })
                  }
                  className="w-full accent-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  STAGE PADDING ({editor.storefront.cardStagePaddingPx}px)
                </label>
                <input
                  type="range"
                  min={8}
                  max={36}
                  value={editor.storefront.cardStagePaddingPx}
                  onChange={(e) =>
                    updateSiteEditorSection('storefront', {
                      cardStagePaddingPx: Number(e.target.value),
                    })
                  }
                  className="w-full accent-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  CARD ALIGNMENT
                </label>
                <select
                  value={editor.storefront.cardTextAlign}
                  onChange={(e) =>
                    updateSiteEditorSection('storefront', {
                      cardTextAlign: e.target.value as 'center' | 'left',
                    })
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                >
                  <option value="center">CENTER</option>
                  <option value="left">LEFT</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  DEFAULT SORT ORDER
                </label>
                <select
                  value={editor.storefront.defaultSort}
                  onChange={(e) =>
                    updateSiteEditorSection('storefront', {
                      defaultSort: e.target.value as WebsiteEditorConfig['storefront']['defaultSort'],
                    })
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                >
                  <option value="featured">FEATURED</option>
                  <option value="newest">NEWEST</option>
                  <option value="price-asc">PRICE: LOW TO HIGH</option>
                  <option value="price-desc">PRICE: HIGH TO LOW</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  CARD BACKGROUND
                </label>
                <input
                  type="text"
                  value={editor.storefront.cardBackgroundColor}
                  onChange={(e) =>
                    updateSiteEditorSection('storefront', {
                      cardBackgroundColor: e.target.value,
                    })
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  ADD TO CART TEXT
                </label>
                <input
                  type="text"
                  value={editor.storefront.addToCartButtonText}
                  onChange={(e) =>
                    updateSiteEditorSection('storefront', { addToCartButtonText: e.target.value })
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  SOLD OUT TEXT
                </label>
                <input
                  type="text"
                  value={editor.storefront.soldOutButtonText}
                  onChange={(e) =>
                    updateSiteEditorSection('storefront', { soldOutButtonText: e.target.value })
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  BUY NOW TEXT
                </label>
                <input
                  type="text"
                  value={editor.storefront.buyNowButtonText}
                  onChange={(e) =>
                    updateSiteEditorSection('storefront', { buyNowButtonText: e.target.value })
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <ToggleRow
                label="Modal: Category"
                checked={editor.storefront.showCategoryInModal}
                onChange={(v) =>
                  updateSiteEditorSection('storefront', { showCategoryInModal: v })
                }
              />
              <ToggleRow
                label="Modal: Stock"
                checked={editor.storefront.showStockCountInModal}
                onChange={(v) =>
                  updateSiteEditorSection('storefront', { showStockCountInModal: v })
                }
              />
              <ToggleRow
                label="Modal: Description"
                checked={editor.storefront.showDescriptionInModal}
                onChange={(v) =>
                  updateSiteEditorSection('storefront', { showDescriptionInModal: v })
                }
              />
            </div>
          </section>

          <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-4">
            <h4 className="font-editorial text-xl text-white">
              Categories, Sale Badges & Empty/Cart Copy
            </h4>
            <div className="space-y-2">
              <p className="text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                RENAME, REORDER OR HIDE STORE CATEGORIES
              </p>
              {editor.storefront.categories.map((cat, idx) => (
                <div
                  key={cat.id}
                  className="flex items-center gap-2 bg-black border border-[#1E1E24] px-3 py-2"
                >
                  <input
                    type="checkbox"
                    checked={cat.visible}
                    onChange={(e) => {
                      const next = editor.storefront.categories.map((c) =>
                        c.id === cat.id ? { ...c, visible: e.target.checked } : c
                      );
                      updateSiteEditorSection('storefront', { categories: next });
                    }}
                    className="h-4 w-4 accent-white shrink-0"
                  />
                  <span className="text-[10px] font-mono text-[#7A7A86] w-24 truncate">
                    {cat.key}
                  </span>
                  <input
                    type="text"
                    value={cat.label}
                    onChange={(e) => {
                      const next = editor.storefront.categories.map((c) =>
                        c.id === cat.id ? { ...c, label: e.target.value.toUpperCase() } : c
                      );
                      updateSiteEditorSection('storefront', { categories: next });
                    }}
                    className="flex-1 bg-[#09090C] border border-[#26262E] px-2.5 py-1 text-xs text-white uppercase"
                  />
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => {
                      const arr = [...editor.storefront.categories];
                      const [moved] = arr.splice(idx, 1);
                      arr.splice(idx - 1, 0, moved);
                      updateSiteEditorSection('storefront', {
                        categories: arr.map((c, i) => ({ ...c, order: i })),
                      });
                    }}
                    className="p-1 border border-[#24242A] text-[#888892] hover:text-white disabled:opacity-30 cursor-pointer"
                  >
                    <ArrowUp className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === editor.storefront.categories.length - 1}
                    onClick={() => {
                      const arr = [...editor.storefront.categories];
                      const [moved] = arr.splice(idx, 1);
                      arr.splice(idx + 1, 0, moved);
                      updateSiteEditorSection('storefront', {
                        categories: arr.map((c, i) => ({ ...c, order: i })),
                      });
                    }}
                    className="p-1 border border-[#24242A] text-[#888892] hover:text-white disabled:opacity-30 cursor-pointer"
                  >
                    <ArrowDown className="h-3 w-3" />
                  </button>
                </div>
              ))}
              <div className="flex gap-2 pt-1">
                <input
                  type="text"
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  placeholder="New category label (e.g. KNITWEAR)"
                  className="flex-1 bg-black border border-[#26262E] px-3 py-1.5 text-xs text-white uppercase"
                />
                <button
                  type="button"
                  onClick={() => {
                    const key = newCategoryName.trim().toUpperCase();
                    if (!key) return;
                    const item: CustomCategoryItem = {
                      id: `cat-${Date.now()}`,
                      key,
                      label: key,
                      visible: true,
                      order: editor.storefront.categories.length,
                    };
                    updateSiteEditorSection('storefront', {
                      categories: [...editor.storefront.categories, item],
                    });
                    setNewCategoryName('');
                  }}
                  className="inline-flex items-center gap-1 border border-[#2C2C34] hover:border-white px-3 py-1.5 text-[10px] uppercase tracking-[0.16em] text-white cursor-pointer"
                >
                  <Plus className="h-3 w-3" />
                  <span>ADD</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2">
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  SALE BADGE TEXT
                </label>
                <input
                  type="text"
                  value={editor.storefront.saleBadgeText}
                  onChange={(e) =>
                    updateSiteEditorSection('storefront', { saleBadgeText: e.target.value })
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
              <ColorField
                label="SALE BADGE BG"
                value={editor.storefront.saleBadgeBgColor}
                onChange={(v) =>
                  updateSiteEditorSection('storefront', { saleBadgeBgColor: v })
                }
              />
              <ColorField
                label="SALE BADGE TEXT COLOR"
                value={editor.storefront.saleBadgeTextColor}
                onChange={(v) =>
                  updateSiteEditorSection('storefront', { saleBadgeTextColor: v })
                }
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  EMPTY CATALOG MESSAGE
                </label>
                <input
                  type="text"
                  value={editor.storefront.emptyStateText}
                  onChange={(e) =>
                    updateSiteEditorSection('storefront', { emptyStateText: e.target.value })
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  CART DRAWER TITLE
                </label>
                <input
                  type="text"
                  value={editor.storefront.cartTitle}
                  onChange={(e) =>
                    updateSiteEditorSection('storefront', { cartTitle: e.target.value })
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
            </div>
          </section>
        </div>
      )}

      {/* ===================================================================== */}
      {/* E. NAVIGATION & FOOTER EDITOR                                         */}
      {/* ===================================================================== */}
      {activeCategory === 'navigation' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-4">
            <h4 className="font-editorial text-xl text-white">
              Store Header & Navigation Links
            </h4>
            <div className="grid grid-cols-2 gap-2.5">
              <ToggleRow
                label="Show Top Store Header"
                checked={editor.navigation.showHeader}
                onChange={(v) => updateSiteEditorSection('navigation', { showHeader: v })}
              />
              <ToggleRow
                label="Show Search Icon"
                checked={editor.navigation.showSearchIcon}
                onChange={(v) => updateSiteEditorSection('navigation', { showSearchIcon: v })}
              />
              <ToggleRow
                label="Show Shopping Bag Icon"
                checked={editor.navigation.showCartIcon}
                onChange={(v) => updateSiteEditorSection('navigation', { showCartIcon: v })}
              />
              <ToggleRow
                label="Show Filter & Sort Bar"
                checked={editor.navigation.showFilterBar}
                onChange={(v) => updateSiteEditorSection('navigation', { showFilterBar: v })}
              />
            </div>

            <div className="space-y-2 pt-2">
              <div className="flex items-center justify-between">
                <p className="text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  TOP NAVIGATION LINKS
                </p>
                <button
                  type="button"
                  onClick={() => {
                    const nextLink: CustomNavLink = {
                      id: `nav-${Date.now()}`,
                      label: 'NEW LINK',
                      destinationType: 'category',
                      target: 'ALL PIECES',
                      visible: true,
                      order: editor.navigation.headerNavLinks.length,
                    };
                    updateSiteEditorSection('navigation', {
                      headerNavLinks: [...editor.navigation.headerNavLinks, nextLink],
                    });
                  }}
                  className="inline-flex items-center gap-1 border border-[#2C2C34] hover:border-white px-2.5 py-1 text-[10px] uppercase tracking-[0.16em] text-white cursor-pointer"
                >
                  <Plus className="h-3 w-3" />
                  <span>ADD LINK</span>
                </button>
              </div>

              {editor.navigation.headerNavLinks.map((link, idx) => (
                <div
                  key={link.id}
                  className="bg-black border border-[#1E1E24] p-2.5 grid grid-cols-12 gap-2 items-center"
                >
                  <input
                    type="checkbox"
                    checked={link.visible}
                    onChange={(e) => {
                      const next = editor.navigation.headerNavLinks.map((l) =>
                        l.id === link.id ? { ...l, visible: e.target.checked } : l
                      );
                      updateSiteEditorSection('navigation', { headerNavLinks: next });
                    }}
                    className="col-span-1 h-4 w-4 accent-white"
                  />
                  <input
                    type="text"
                    value={link.label}
                    onChange={(e) => {
                      const next = editor.navigation.headerNavLinks.map((l) =>
                        l.id === link.id ? { ...l, label: e.target.value } : l
                      );
                      updateSiteEditorSection('navigation', { headerNavLinks: next });
                    }}
                    className="col-span-4 bg-[#09090C] border border-[#26262E] px-2 py-1 text-xs text-white uppercase"
                  />
                  <select
                    value={link.destinationType}
                    onChange={(e) => {
                      const next = editor.navigation.headerNavLinks.map((l) =>
                        l.id === link.id
                          ? {
                              ...l,
                              destinationType: e.target.value as CustomNavLink['destinationType'],
                            }
                          : l
                      );
                      updateSiteEditorSection('navigation', { headerNavLinks: next });
                    }}
                    className="col-span-3 bg-[#09090C] border border-[#26262E] px-2 py-1 text-[11px] text-white"
                  >
                    <option value="category">CATEGORY</option>
                    <option value="route">ROUTE</option>
                    <option value="url">URL</option>
                  </select>
                  <input
                    type="text"
                    value={link.target}
                    onChange={(e) => {
                      const next = editor.navigation.headerNavLinks.map((l) =>
                        l.id === link.id ? { ...l, target: e.target.value } : l
                      );
                      updateSiteEditorSection('navigation', { headerNavLinks: next });
                    }}
                    className="col-span-3 bg-[#09090C] border border-[#26262E] px-2 py-1 text-xs text-white"
                  />
                  <div className="col-span-1 flex justify-end gap-1">
                    {idx > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          const arr = [...editor.navigation.headerNavLinks];
                          const [m] = arr.splice(idx, 1);
                          arr.splice(idx - 1, 0, m);
                          updateSiteEditorSection('navigation', { headerNavLinks: arr });
                        }}
                        className="text-[#888892] hover:text-white cursor-pointer"
                      >
                        <ArrowUp className="h-3 w-3" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        updateSiteEditorSection('navigation', {
                          headerNavLinks: editor.navigation.headerNavLinks.filter(
                            (l) => l.id !== link.id
                          ),
                        })
                      }
                      className="text-[#888892] hover:text-[#C26B6E] cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-4">
            <h4 className="font-editorial text-xl text-white">
              Footer Text, Public Info & Social Links
            </h4>
            <ToggleRow
              label="Show Footer Copyright Line"
              checked={editor.navigation.footerShowCopyright}
              onChange={(v) =>
                updateSiteEditorSection('navigation', { footerShowCopyright: v })
              }
            />
            <div className="space-y-1">
              <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                CUSTOM FOOTER COPYRIGHT LINE (OPTIONAL)
              </label>
              <input
                type="text"
                placeholder="Auto: © Year Brand Name — Tagline"
                value={editor.navigation.footerCopyrightText}
                onChange={(e) =>
                  updateSiteEditorSection('navigation', { footerCopyrightText: e.target.value })
                }
                className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                PUBLIC HOUSE BIO / ABOUT TEXT
              </label>
              <textarea
                rows={2}
                value={editor.navigation.footerAboutText}
                onChange={(e) =>
                  updateSiteEditorSection('navigation', { footerAboutText: e.target.value })
                }
                placeholder="Optional short brand note shown in storefront footer..."
                className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  PUBLIC FOOTER EMAIL
                </label>
                <input
                  type="text"
                  value={editor.navigation.footerContactEmail}
                  onChange={(e) =>
                    updateSiteEditorSection('navigation', {
                      footerContactEmail: e.target.value,
                    })
                  }
                  placeholder="concierge@crescentclub.com"
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  PUBLIC PHONE
                </label>
                <input
                  type="text"
                  value={editor.navigation.footerContactPhone}
                  onChange={(e) =>
                    updateSiteEditorSection('navigation', {
                      footerContactPhone: e.target.value,
                    })
                  }
                  placeholder="+212 ..."
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  FLAGSHIP LOCATION
                </label>
                <input
                  type="text"
                  value={editor.navigation.footerLocation}
                  onChange={(e) =>
                    updateSiteEditorSection('navigation', { footerLocation: e.target.value })
                  }
                  placeholder="Casablanca, MA"
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
            </div>

            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between">
                <p className="text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  SOCIAL LINKS
                </p>
                <button
                  type="button"
                  onClick={() => {
                    const nextSoc: SocialLinkItem = {
                      id: `soc-${Date.now()}`,
                      platform: 'instagram',
                      label: 'INSTAGRAM',
                      url: 'https://instagram.com/',
                      visible: true,
                    };
                    updateSiteEditorSection('navigation', {
                      socialLinks: [...editor.navigation.socialLinks, nextSoc],
                    });
                  }}
                  className="inline-flex items-center gap-1 border border-[#2C2C34] hover:border-white px-2.5 py-1 text-[10px] uppercase tracking-[0.16em] text-white cursor-pointer"
                >
                  <Plus className="h-3 w-3" />
                  <span>ADD SOCIAL</span>
                </button>
              </div>
              {editor.navigation.socialLinks.map((soc) => (
                <div
                  key={soc.id}
                  className="flex items-center gap-2 bg-black border border-[#1E1E24] p-2"
                >
                  <input
                    type="checkbox"
                    checked={soc.visible}
                    onChange={(e) =>
                      updateSiteEditorSection('navigation', {
                        socialLinks: editor.navigation.socialLinks.map((s) =>
                          s.id === soc.id ? { ...s, visible: e.target.checked } : s
                        ),
                      })
                    }
                    className="h-4 w-4 accent-white shrink-0"
                  />
                  <input
                    type="text"
                    value={soc.label}
                    onChange={(e) =>
                      updateSiteEditorSection('navigation', {
                        socialLinks: editor.navigation.socialLinks.map((s) =>
                          s.id === soc.id ? { ...s, label: e.target.value.toUpperCase() } : s
                        ),
                      })
                    }
                    className="w-28 bg-[#09090C] border border-[#26262E] px-2 py-1 text-xs text-white"
                  />
                  <input
                    type="text"
                    value={soc.url}
                    placeholder="https://instagram.com/..."
                    onChange={(e) =>
                      updateSiteEditorSection('navigation', {
                        socialLinks: editor.navigation.socialLinks.map((s) =>
                          s.id === soc.id ? { ...s, url: e.target.value } : s
                        ),
                      })
                    }
                    className="flex-1 bg-[#09090C] border border-[#26262E] px-2 py-1 text-xs text-white"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      updateSiteEditorSection('navigation', {
                        socialLinks: editor.navigation.socialLinks.filter((s) => s.id !== soc.id),
                      })
                    }
                    className="text-[#888892] hover:text-[#C26B6E] cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* ===================================================================== */}
      {/* F. BRANDING EDITOR                                                    */}
      {/* ===================================================================== */}
      {activeCategory === 'branding' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-4">
            <h4 className="font-editorial text-xl text-white">
              Brand Identity & Browser Titles
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  STORE NAME
                </label>
                <input
                  type="text"
                  value={draftSettings.brandName}
                  onChange={(e) =>
                    setDraftSettings((prev) => ({ ...prev, brandName: e.target.value }))
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  BRAND TAGLINE
                </label>
                <input
                  type="text"
                  value={draftSettings.brandTagline}
                  onChange={(e) =>
                    setDraftSettings((prev) => ({ ...prev, brandTagline: e.target.value }))
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
            </div>
            <div className="space-y-1">
              <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                BRAND DESCRIPTION
              </label>
              <textarea
                rows={2}
                value={editor.branding.brandDescription}
                onChange={(e) =>
                  updateSiteEditorSection('branding', { brandDescription: e.target.value })
                }
                className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
              />
            </div>
            <ImageAssetField
              label="MAIN OFFICIAL LOGO"
              hint="CRESCENT calligraphy logo shown in drawers, closed screen & receipts."
              value={draftSettings.brandLogoUrl}
              onChange={(v) => setDraftSettings((prev) => ({ ...prev, brandLogoUrl: v }))}
              onOpenAssetLibrary={() =>
                openAssetPicker('Main Brand Logo', draftSettings.brandLogoUrl, 'logo', (v) =>
                  setDraftSettings((prev) => ({ ...prev, brandLogoUrl: v }))
                )
              }
              onReset={() =>
                setDraftSettings((prev) => ({ ...prev, brandLogoUrl: DEFAULT_BRAND_LOGO_URL }))
              }
            />
            <ToggleRow
              label="Clicking Small 3D Store Logo Reloads Products Page"
              checked={editor.branding.navLogoClickableReload}
              onChange={(v) =>
                updateSiteEditorSection('branding', { navLogoClickableReload: v })
              }
            />
          </section>

          <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-4">
            <h4 className="font-editorial text-xl text-white">
              Favicons, Touch Icons & PWA Icons
            </h4>
            <ImageAssetField
              label="PUBLIC FAVICON OVERRIDE"
              value={editor.branding.faviconUrl}
              onChange={(v) => updateSiteEditorSection('branding', { faviconUrl: v })}
              onOpenAssetLibrary={() =>
                openAssetPicker('Public Favicon', editor.branding.faviconUrl, 'favicon', (v) =>
                  updateSiteEditorSection('branding', { faviconUrl: v })
                )
              }
              onReset={() => updateSiteEditorSection('branding', { faviconUrl: '' })}
            />
            <ImageAssetField
              label="APPLE TOUCH ICON OVERRIDE (PUBLIC)"
              value={editor.branding.appleTouchIconUrl}
              onChange={(v) => updateSiteEditorSection('branding', { appleTouchIconUrl: v })}
              onOpenAssetLibrary={() =>
                openAssetPicker(
                  'Apple Touch Icon',
                  editor.branding.appleTouchIconUrl,
                  'touch-icon',
                  (v) => updateSiteEditorSection('branding', { appleTouchIconUrl: v })
                )
              }
              onReset={() => updateSiteEditorSection('branding', { appleTouchIconUrl: '' })}
            />
            <ImageAssetField
              label="SOCIAL SHARING IMAGE (DEFAULT)"
              value={editor.branding.socialShareImageUrl}
              onChange={(v) => updateSiteEditorSection('branding', { socialShareImageUrl: v })}
              onOpenAssetLibrary={() =>
                openAssetPicker(
                  'Social Sharing Image',
                  editor.branding.socialShareImageUrl,
                  'og-image',
                  (v) => updateSiteEditorSection('branding', { socialShareImageUrl: v })
                )
              }
              onReset={() => updateSiteEditorSection('branding', { socialShareImageUrl: '' })}
            />
            <div className="border border-[#1E1E24] bg-black/70 p-3.5 space-y-2">
              <p className="text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                INSTALLED ADMIN & OWNER APP ICONS (STATIC MANIFEST ASSETS)
              </p>
              <div className="flex items-center gap-4">
                <div className="flex items-center gap-2">
                  <img
                    src="/pwa-admin-192x192.png"
                    alt="Admin Icon"
                    className="h-9 w-9 border border-[#2C2C34] bg-black p-0.5"
                  />
                  <span className="text-[11px] text-[#D4D4DC]">Admin App Icon</span>
                </div>
                <div className="flex items-center gap-2">
                  <img
                    src="/pwa-owner-192x192.png"
                    alt="Owner Icon"
                    className="h-9 w-9 border border-[#2C2C34] bg-black p-0.5"
                  />
                  <span className="text-[11px] text-[#D4D4DC]">Owner App Icon</span>
                </div>
              </div>
              <p className="text-[10px] text-[#7A7A86]">
                Home-screen PWA manifest icons (`manifest-admin.json`, `manifest-owner.json`) remain statically pinned in `/public` for iOS/Android install integrity.
              </p>
            </div>
          </section>
        </div>
      )}

      {/* ===================================================================== */}
      {/* G. PROMOTIONS & ANNOUNCEMENTS                                         */}
      {/* ===================================================================== */}
      {activeCategory === 'promotions' && (
        <div className="space-y-6">
          <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1D1D24] pb-4">
              <div>
                <h4 className="font-editorial text-xl text-white">
                  Scheduled Promotional Announcements & Timed Banners
                </h4>
                <p className="text-[11px] text-[#8E8E99] mt-0.5">
                  Schedule time-windowed announcements that automatically activate and expire across the top marquee, homepage, or storefront.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  const item: ScheduledAnnouncementItem = {
                    id: `sched-ann-${Date.now()}`,
                    title: 'LIMITED DROP WINDOW',
                    message: 'ARCHIVE CAPSULE LIVE — EXPRESS DISPATCH ENABLED',
                    placement: 'homepage_banner',
                    ctaText: 'SHOP DROP',
                    ctaUrl: '/store',
                    backgroundColor: '#0C0C10',
                    textColor: '#FFFFFF',
                    startAt: '',
                    endAt: '',
                    enabled: true,
                  };
                  updateSiteEditorSection('promotions', {
                    scheduledAnnouncements: [...editor.promotions.scheduledAnnouncements, item],
                  });
                }}
                className="inline-flex items-center gap-1.5 bg-white text-black hover:bg-[#E5E5E5] px-3.5 py-2 text-[10px] font-semibold uppercase tracking-[0.18em] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>ADD SCHEDULED PROMO</span>
              </button>
            </div>

            {editor.promotions.scheduledAnnouncements.length === 0 ? (
              <div className="py-8 text-center border border-[#1E1E24] bg-black/50 text-xs text-[#888892] uppercase tracking-[0.18em]">
                NO SCHEDULED ANNOUNCEMENTS CREATED YET
              </div>
            ) : (
              <div className="space-y-3">
                {editor.promotions.scheduledAnnouncements.map((item) => (
                  <div
                    key={item.id}
                    className="border border-[#24242C] bg-black p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2 text-xs uppercase tracking-[0.16em] text-white cursor-pointer">
                        <input
                          type="checkbox"
                          checked={item.enabled}
                          onChange={(e) =>
                            updateSiteEditorSection('promotions', {
                              scheduledAnnouncements: editor.promotions.scheduledAnnouncements.map(
                                (p) => (p.id === item.id ? { ...p, enabled: e.target.checked } : p)
                              ),
                            })
                          }
                          className="h-4 w-4 accent-white"
                        />
                        <span>ACTIVE SCHEDULE</span>
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          updateSiteEditorSection('promotions', {
                            scheduledAnnouncements: editor.promotions.scheduledAnnouncements.filter(
                              (p) => p.id !== item.id
                            ),
                          })
                        }
                        className="inline-flex items-center gap-1 text-[10px] uppercase tracking-[0.16em] text-[#888892] hover:text-[#C26B6E] cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                        <span>REMOVE</span>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <input
                        type="text"
                        placeholder="Banner Title"
                        value={item.title}
                        onChange={(e) =>
                          updateSiteEditorSection('promotions', {
                            scheduledAnnouncements: editor.promotions.scheduledAnnouncements.map(
                              (p) => (p.id === item.id ? { ...p, title: e.target.value } : p)
                            ),
                          })
                        }
                        className="bg-[#09090C] border border-[#26262E] px-3 py-2 text-xs text-white"
                      />
                      <select
                        value={item.placement}
                        onChange={(e) =>
                          updateSiteEditorSection('promotions', {
                            scheduledAnnouncements: editor.promotions.scheduledAnnouncements.map(
                              (p) =>
                                p.id === item.id
                                  ? {
                                      ...p,
                                      placement: e.target.value as ScheduledAnnouncementItem['placement'],
                                    }
                                  : p
                            ),
                          })
                        }
                        className="bg-[#09090C] border border-[#26262E] px-3 py-2 text-xs text-white"
                      >
                        <option value="marquee">TOP MARQUEE OVERRIDE</option>
                        <option value="homepage_banner">HOMEPAGE BANNER</option>
                        <option value="store_banner">STOREFRONT BANNER</option>
                      </select>
                      <input
                        type="text"
                        placeholder="CTA Link (/store)"
                        value={item.ctaUrl}
                        onChange={(e) =>
                          updateSiteEditorSection('promotions', {
                            scheduledAnnouncements: editor.promotions.scheduledAnnouncements.map(
                              (p) => (p.id === item.id ? { ...p, ctaUrl: e.target.value } : p)
                            ),
                          })
                        }
                        className="bg-[#09090C] border border-[#26262E] px-3 py-2 text-xs text-white"
                      />
                    </div>

                    <input
                      type="text"
                      placeholder="Promotional message text..."
                      value={item.message}
                      onChange={(e) =>
                        updateSiteEditorSection('promotions', {
                          scheduledAnnouncements: editor.promotions.scheduledAnnouncements.map((p) =>
                            p.id === item.id ? { ...p, message: e.target.value } : p
                          ),
                        })
                      }
                      className="w-full bg-[#09090C] border border-[#26262E] px-3 py-2 text-xs text-white"
                    />

                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                      <div className="space-y-1">
                        <label className="block text-[9px] uppercase tracking-[0.16em] text-[#888892]">
                          START DATE/TIME (OPTIONAL)
                        </label>
                        <input
                          type="datetime-local"
                          value={item.startAt}
                          onChange={(e) =>
                            updateSiteEditorSection('promotions', {
                              scheduledAnnouncements: editor.promotions.scheduledAnnouncements.map(
                                (p) => (p.id === item.id ? { ...p, startAt: e.target.value } : p)
                              ),
                            })
                          }
                          className="w-full bg-[#09090C] border border-[#26262E] px-2.5 py-1.5 text-xs text-white"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[9px] uppercase tracking-[0.16em] text-[#888892]">
                          END DATE/TIME (OPTIONAL)
                        </label>
                        <input
                          type="datetime-local"
                          value={item.endAt}
                          onChange={(e) =>
                            updateSiteEditorSection('promotions', {
                              scheduledAnnouncements: editor.promotions.scheduledAnnouncements.map(
                                (p) => (p.id === item.id ? { ...p, endAt: e.target.value } : p)
                              ),
                            })
                          }
                          className="w-full bg-[#09090C] border border-[#26262E] px-2.5 py-1.5 text-xs text-white"
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="block text-[9px] uppercase tracking-[0.16em] text-[#888892]">
                          CTA LABEL
                        </label>
                        <input
                          type="text"
                          value={item.ctaText}
                          onChange={(e) =>
                            updateSiteEditorSection('promotions', {
                              scheduledAnnouncements: editor.promotions.scheduledAnnouncements.map(
                                (p) => (p.id === item.id ? { ...p, ctaText: e.target.value } : p)
                              ),
                            })
                          }
                          className="w-full bg-[#09090C] border border-[#26262E] px-2.5 py-1.5 text-xs text-white"
                        />
                      </div>
                      <ColorField
                        label="BANNER BG"
                        value={item.backgroundColor}
                        onChange={(v) =>
                          updateSiteEditorSection('promotions', {
                            scheduledAnnouncements: editor.promotions.scheduledAnnouncements.map(
                              (p) => (p.id === item.id ? { ...p, backgroundColor: v } : p)
                            ),
                          })
                        }
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <StorefrontFeatureSettingsPanel
            draftSettings={draftSettings}
            setDraftSettings={setDraftSettings}
            products={state.products}
          />
        </div>
      )}

      {/* ===================================================================== */}
      {/* H. SEO EDITOR                                                         */}
      {/* ===================================================================== */}
      {activeCategory === 'seo' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-4">
            <h4 className="font-editorial text-xl text-white">
              Search Engine Metadata & Indexing
            </h4>
            <div className="space-y-1">
              <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                SEO PAGE TITLE
              </label>
              <input
                type="text"
                value={editor.seo.metaTitle}
                onChange={(e) => updateSiteEditorSection('seo', { metaTitle: e.target.value })}
                className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                META DESCRIPTION
              </label>
              <textarea
                rows={3}
                value={editor.seo.metaDescription}
                onChange={(e) =>
                  updateSiteEditorSection('seo', { metaDescription: e.target.value })
                }
                className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                KEYWORDS (COMMA SEPARATED)
              </label>
              <input
                type="text"
                value={editor.seo.keywords}
                onChange={(e) => updateSiteEditorSection('seo', { keywords: e.target.value })}
                className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <ToggleRow
                label="Robots: INDEX"
                checked={editor.seo.robotsIndex}
                onChange={(v) => updateSiteEditorSection('seo', { robotsIndex: v })}
              />
              <ToggleRow
                label="Robots: FOLLOW"
                checked={editor.seo.robotsFollow}
                onChange={(v) => updateSiteEditorSection('seo', { robotsFollow: v })}
              />
            </div>
          </section>

          <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-4">
            <h4 className="font-editorial text-xl text-white">
              OpenGraph Social Card, Canonical & Dynamic Sitemap
            </h4>
            <div className="space-y-1">
              <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                OPENGRAPH TITLE
              </label>
              <input
                type="text"
                value={editor.seo.ogTitle}
                onChange={(e) => updateSiteEditorSection('seo', { ogTitle: e.target.value })}
                className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                OPENGRAPH DESCRIPTION
              </label>
              <textarea
                rows={2}
                value={editor.seo.ogDescription}
                onChange={(e) =>
                  updateSiteEditorSection('seo', { ogDescription: e.target.value })
                }
                className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
              />
            </div>
            <ImageAssetField
              label="OPENGRAPH SHARE IMAGE"
              value={editor.seo.ogImageUrl}
              onChange={(v) => updateSiteEditorSection('seo', { ogImageUrl: v })}
              onOpenAssetLibrary={() =>
                openAssetPicker('SEO Share Image', editor.seo.ogImageUrl, 'seo-og', (v) =>
                  updateSiteEditorSection('seo', { ogImageUrl: v })
                )
              }
              onReset={() => updateSiteEditorSection('seo', { ogImageUrl: '' })}
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  CANONICAL URL
                </label>
                <input
                  type="text"
                  placeholder="https://crescent-club.pages.dev"
                  value={editor.seo.canonicalUrl}
                  onChange={(e) => updateSiteEditorSection('seo', { canonicalUrl: e.target.value })}
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  SITEMAP BASE URL
                </label>
                <input
                  type="text"
                  placeholder="https://crescent-club.pages.dev"
                  value={editor.seo.sitemapBaseUrl}
                  onChange={(e) =>
                    updateSiteEditorSection('seo', { sitemapBaseUrl: e.target.value })
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
            </div>
            <div className="flex items-center justify-between border border-[#1E1E24] bg-black/70 px-3.5 py-2.5 text-xs">
              <span className="text-[#A3A3AF]">Dynamic XML Sitemap Endpoint:</span>
              <a
                href="/api/club/sitemap.xml"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-white hover:underline font-mono text-[11px]"
              >
                <span>/api/club/sitemap.xml</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </section>
        </div>
      )}

      {/* ===================================================================== */}
      {/* I. STORE SETTINGS & CHECKOUT CONTROLS                                 */}
      {/* ===================================================================== */}
      {activeCategory === 'checkoutAndStore' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-4">
            <h4 className="font-editorial text-xl text-white">
              Store Access, Currency & Countdown Connection
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <ToggleRow
                label="Lock Storefront (Early Access Gate)"
                checked={draftSettings.lockStorefront}
                onChange={(v) =>
                  setDraftSettings((prev) => ({ ...prev, lockStorefront: v }))
                }
              />
              <ToggleRow
                label="Show Early Access Request Form"
                checked={draftSettings.showEarlyAccessForm}
                onChange={(v) =>
                  setDraftSettings((prev) => ({ ...prev, showEarlyAccessForm: v }))
                }
              />
              <ToggleRow
                label="Show 3D Boutique Intro"
                checked={draftSettings.showBoutiqueIntro}
                onChange={(v) =>
                  setDraftSettings((prev) => ({ ...prev, showBoutiqueIntro: v }))
                }
              />
              <ToggleRow
                label="Show Drop Countdown"
                checked={draftSettings.showCountdown}
                onChange={(v) =>
                  setDraftSettings((prev) => ({ ...prev, showCountdown: v }))
                }
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  BASE CURRENCY
                </label>
                <input
                  type="text"
                  value={draftSettings.currency}
                  onChange={(e) =>
                    setDraftSettings((prev) => ({
                      ...prev,
                      currency: e.target.value.toUpperCase(),
                    }))
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white uppercase"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  COUNTDOWN TARGET
                </label>
                <input
                  type="datetime-local"
                  value={draftSettings.countdownTargetIso}
                  onChange={(e) =>
                    setDraftSettings((prev) => ({
                      ...prev,
                      countdownTargetIso: e.target.value,
                    }))
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  COUNTDOWN TIMEZONE
                </label>
                <input
                  type="text"
                  value={draftSettings.countdownTimezone}
                  onChange={(e) =>
                    setDraftSettings((prev) => ({
                      ...prev,
                      countdownTimezone: e.target.value,
                    }))
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
            </div>

            {onJumpToAdminTab && (
              <div className="pt-2 border-t border-[#1D1D24] flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => onJumpToAdminTab('early_access')}
                  className="border border-[#2C2C34] hover:border-white px-3 py-1.5 text-[10px] uppercase tracking-[0.16em] text-[#D4D4DC] hover:text-white cursor-pointer"
                >
                  MANAGE EARLY ACCESS PASSCODES →
                </button>
                <button
                  type="button"
                  onClick={() => onJumpToAdminTab('products')}
                  className="border border-[#2C2C34] hover:border-white px-3 py-1.5 text-[10px] uppercase tracking-[0.16em] text-[#D4D4DC] hover:text-white cursor-pointer"
                >
                  MANAGE PRODUCTS & INVENTORY →
                </button>
                <button
                  type="button"
                  onClick={() => onJumpToAdminTab('integrations')}
                  className="border border-[#2C2C34] hover:border-white px-3 py-1.5 text-[10px] uppercase tracking-[0.16em] text-[#D4D4DC] hover:text-white cursor-pointer"
                >
                  WHATSAPP / NARDOPAY / RESEND KEYS →
                </button>
              </div>
            )}
          </section>

          <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-4">
            <h4 className="font-editorial text-xl text-white">
              Checkout Copy & Payment Options
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  CHECKOUT MODAL HEADING
                </label>
                <input
                  type="text"
                  value={editor.checkoutAndStore.checkoutHeading}
                  onChange={(e) =>
                    updateSiteEditorSection('checkoutAndStore', {
                      checkoutHeading: e.target.value,
                    })
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  CHECKOUT SUBTITLE
                </label>
                <input
                  type="text"
                  value={editor.checkoutAndStore.checkoutSubtitle}
                  onChange={(e) =>
                    updateSiteEditorSection('checkoutAndStore', {
                      checkoutSubtitle: e.target.value,
                    })
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  NARDOPAY BUTTON LABEL
                </label>
                <input
                  type="text"
                  value={editor.checkoutAndStore.nardoPayButtonLabel}
                  onChange={(e) =>
                    updateSiteEditorSection('checkoutAndStore', {
                      nardoPayButtonLabel: e.target.value,
                    })
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                  WHATSAPP ORDER BUTTON LABEL
                </label>
                <input
                  type="text"
                  value={editor.checkoutAndStore.whatsappOrderButtonLabel}
                  onChange={(e) =>
                    updateSiteEditorSection('checkoutAndStore', {
                      whatsappOrderButtonLabel: e.target.value,
                    })
                  }
                  className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
                />
              </div>
            </div>
            <div className="space-y-1">
              <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                FREE SHIPPING NOTICE BADGE TEXT
              </label>
              <input
                type="text"
                value={editor.checkoutAndStore.freeShippingBadgeText}
                onChange={(e) =>
                  updateSiteEditorSection('checkoutAndStore', {
                    freeShippingBadgeText: e.target.value,
                  })
                }
                className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <ToggleRow
                label="Enable NardoPay Online Checkout"
                checked={editor.checkoutAndStore.enableNardoPay}
                onChange={(v) =>
                  updateSiteEditorSection('checkoutAndStore', { enableNardoPay: v })
                }
              />
              <ToggleRow
                label="Enable WhatsApp Concierge Orders"
                checked={editor.checkoutAndStore.enableWhatsAppOrdering}
                onChange={(v) =>
                  updateSiteEditorSection('checkoutAndStore', { enableWhatsAppOrdering: v })
                }
              />
            </div>
          </section>
        </div>
      )}

      {/* ===================================================================== */}
      {/* PUBLISH CONFIRMATION MODAL (WITH DIFF SUMMARY)                        */}
      {/* ===================================================================== */}
      {publishModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm Publish Changes"
        >
          <div className="w-full max-w-lg bg-[#09090C] border border-[#2C2C36] p-6 space-y-5 text-white">
            <div className="flex items-start justify-between gap-3 border-b border-[#1E1E24] pb-3">
              <div>
                <p className="text-[10px] uppercase tracking-[0.22em] text-[#888892]">
                  CLOUDFLARE D1 VERSIONED PUBLISH
                </p>
                <h3 className="font-editorial text-2xl text-white mt-0.5">
                  Publish Website Changes Live
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPublishModalOpen(false)}
                className="p-1.5 text-[#888892] hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-2 max-h-56 overflow-y-auto border border-[#1E1E24] bg-black p-3.5">
              <p className="text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                CHANGES GOING LIVE ({diffSummary.length})
              </p>
              {diffSummary.length === 0 ? (
                <p className="text-xs text-[#9A9AA6]">
                  No setting differences detected compared to current live configuration. Publishing will still create a clean restore snapshot.
                </p>
              ) : (
                <ul className="space-y-1 text-xs text-[#E4E4EC] list-disc pl-4">
                  {diffSummary.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                VERSION NOTE (OPTIONAL)
              </label>
              <input
                type="text"
                value={publishNote}
                onChange={(e) => setPublishNote(e.target.value)}
                placeholder="e.g. FW26 Drop Launch Theme & Banner"
                className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white focus:border-white focus:outline-none"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPublishModalOpen(false)}
                className="border border-[#2C2C34] px-4 py-2 text-[10px] uppercase tracking-[0.18em] text-[#A3A3AF] hover:text-white cursor-pointer"
              >
                CANCEL
              </button>
              <button
                type="button"
                disabled={publishing}
                onClick={handleConfirmPublish}
                className="inline-flex items-center gap-1.5 bg-white text-black hover:bg-[#E5E5E5] px-5 py-2 text-[10px] font-semibold uppercase tracking-[0.2em] cursor-pointer disabled:opacity-50"
              >
                <Check className="h-3.5 w-3.5" />
                <span>{publishing ? 'PUBLISHING...' : 'CONFIRM & PUBLISH LIVE'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* VERSION HISTORY DRAWER / MODAL                                        */}
      {/* ===================================================================== */}
      {historyOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Published Version History"
        >
          <div className="w-full max-w-2xl bg-[#09090C] border border-[#2C2C36] p-6 space-y-4 text-white max-h-[85vh] flex flex-col">
            <div className="flex items-start justify-between gap-3 border-b border-[#1E1E24] pb-3">
              <div>
                <p className="text-[10px] uppercase tracking-[0.22em] text-[#888892]">
                  ROLLBACK & AUDIT ARCHIVE
                </p>
                <h3 className="font-editorial text-2xl text-white mt-0.5">
                  Version History ({versions.length})
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                className="p-1.5 text-[#888892] hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-3 pr-1">
              {versions.length === 0 ? (
                <div className="py-12 text-center border border-[#1E1E24] bg-black/60 text-xs text-[#888892] uppercase tracking-[0.18em]">
                  NO PUBLISHED VERSIONS RECORDED YET. PUBLISH CHANGES TO CREATE V1.
                </div>
              ) : (
                versions.map((ver) => (
                  <div
                    key={ver.id}
                    className="border border-[#22222A] bg-black p-4 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="bg-white text-black px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.16em]">
                          V{ver.versionNumber}
                        </span>
                        <span className="text-xs font-medium text-white">{ver.note}</span>
                      </div>
                      <span className="inline-flex items-center gap-1 text-[10px] text-[#888892] font-mono">
                        <Clock className="h-3 w-3" />
                        {new Date(ver.publishedAt).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-[10px] text-[#7A7A86]">
                      Published by: {ver.publishedBy}
                    </p>
                    <ul className="text-[11px] text-[#C4C4CE] list-disc pl-4 space-y-0.5">
                      {ver.summary.slice(0, 5).map((line, i) => (
                        <li key={i}>{line}</li>
                      ))}
                    </ul>
                    <div className="flex flex-wrap justify-end gap-2 pt-1">
                      <button
                        type="button"
                        disabled={restoringId === ver.id}
                        onClick={() => void handleRestoreVersion(ver, 'draft')}
                        className="border border-[#2E2E38] hover:border-white px-3 py-1.5 text-[10px] uppercase tracking-[0.16em] text-[#D4D4DC] hover:text-white cursor-pointer disabled:opacity-50"
                      >
                        LOAD INTO DRAFT
                      </button>
                      <button
                        type="button"
                        disabled={restoringId === ver.id}
                        onClick={() => void handleRestoreVersion(ver, 'publish')}
                        className="bg-white text-black hover:bg-[#E5E5E5] px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] cursor-pointer disabled:opacity-50"
                      >
                        {restoringId === ver.id ? 'RESTORING...' : 'RESTORE LIVE'}
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* LIVE COMPONENT-BACKED PREVIEW MODAL                                   */}
      {/* ===================================================================== */}
      <WebsiteLivePreview
        open={previewOpen}
        draftSettings={draftSettings}
        publishedSettings={publishedSnapshot}
        initialTarget={activeMeta.previewTarget}
        onClose={() => setPreviewOpen(false)}
      />

      {/* ===================================================================== */}
      {/* R2 ASSET LIBRARY PICKER MODAL                                         */}
      {/* ===================================================================== */}
      {assetModal && (
        <AssetLibraryModal
          open={assetModal.open}
          title={assetModal.title}
          currentUrl={assetModal.currentUrl}
          uploadPrefix={assetModal.uploadPrefix}
          onClose={() => setAssetModal(null)}
          onSelect={(url) => {
            assetModal.onSelect(url);
            setAssetModal(null);
          }}
        />
      )}
    </div>
  );
}
