import React, { useEffect, useMemo, useState } from 'react';
import {
  CalendarClock,
  Check,
  Globe,
  Lock,
  Save,
  Search,
  Share2,
  Unlock,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  SOCIAL_PLATFORM_CATALOG,
  SOUND_PRESET_CATALOG,
  getPreOrderAvailability,
  normalizeOwnerNotificationPrefs,
  normalizeOwnerPreOrderSettings,
  normalizeOwnerSocialLinks,
  normalizeProductPreOrderConfig,
  sanitizeOwnerSocialUrl,
} from '../config/ownerControlsSchema.ts';
import { useClub } from '../lib/authContext.tsx';
import { playPresetSound, unlockAudioContext } from '../lib/soundEngine.ts';
import type {
  ClubProduct,
  OwnerNotificationPreferences,
  OwnerPreOrderSettings,
  OwnerSocialLinkEntry,
  ProductPreOrderConfig,
  SoundPresetId,
} from '../types.ts';

interface OwnerPanelProps {
  onToast: (msg: string) => void;
}

export function OwnerProductPreOrdersPanel({ onToast }: OwnerPanelProps) {
  const { state, updateOwnerSettings, updateOwnerProductPreOrder } = useClub();

  const [policyDraft, setPolicyDraft] = useState<OwnerPreOrderSettings>(() =>
    normalizeOwnerPreOrderSettings(state.settings.ownerPreOrderSettings)
  );
  const [savingPolicy, setSavingPolicy] = useState(false);

  const [productQuery, setProductQuery] = useState('');
  const [draftConfigs, setDraftConfigs] = useState<Record<string, ProductPreOrderConfig>>({});
  const [savingProductId, setSavingProductId] = useState<string | null>(null);

  useEffect(() => {
    setPolicyDraft(normalizeOwnerPreOrderSettings(state.settings.ownerPreOrderSettings));
  }, [state.settings.ownerPreOrderSettings]);

  const savedPolicy = useMemo(
    () => normalizeOwnerPreOrderSettings(state.settings.ownerPreOrderSettings),
    [state.settings.ownerPreOrderSettings]
  );

  const policyDirty =
    JSON.stringify(policyDraft) !== JSON.stringify(savedPolicy);

  const getProductDraft = (product: ClubProduct): ProductPreOrderConfig => {
    return (
      draftConfigs[product.id] || normalizeProductPreOrderConfig(product.preOrder)
    );
  };

  const setProductDraft = (
    product: ClubProduct,
    updater: (curr: ProductPreOrderConfig) => ProductPreOrderConfig
  ) => {
    setDraftConfigs((prev) => {
      const base = prev[product.id] || normalizeProductPreOrderConfig(product.preOrder);
      return {
        ...prev,
        [product.id]: updater(base),
      };
    });
  };

  const filteredProducts = useMemo(() => {
    const q = productQuery.trim().toLowerCase();
    if (!q) return state.products;
    return state.products.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
    );
  }, [productQuery, state.products]);

  const handleSaveGlobalPolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPolicy(true);
    try {
      const res = await updateOwnerSettings({
        ownerPreOrderSettings: policyDraft,
      });
      if (!res.ok) {
        onToast(res.error || 'Could not save Owner pre-order policy.');
        return;
      }
      onToast('Owner global pre-order policy saved.');
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleSaveProductPreOrder = async (product: ClubProduct) => {
    const draft = getProductDraft(product);
    setSavingProductId(product.id);
    try {
      const res = await updateOwnerProductPreOrder(product.id, draft);
      if (!res.ok) {
        onToast(res.error || 'Could not save product pre-order configuration.');
        return;
      }
      setDraftConfigs((prev) => {
        const next = { ...prev };
        delete next[product.id];
        return next;
      });
      onToast(`Pre-order settings updated for ${product.title}.`);
    } finally {
      setSavingProductId(null);
    }
  };

  return (
    <section
      id="owner-preorder-products-section"
      className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-6"
    >
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#1D1D24] pb-4">
        <div>
          <div className="flex items-center gap-2">
            <CalendarClock className="h-4 w-4 text-[#fbb03b]" />
            <h2 className="font-editorial text-2xl text-white">
              Owner Product Pre-Order Controls
            </h2>
          </div>
          <p className="text-xs text-[#8E8E99] mt-1">
            Enable per-product pre-orders, cap allocations, set shipping windows, and lock configurations from Admin overrides.
          </p>
        </div>

        <div className="relative min-w-[230px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#7A7A86]" />
          <input
            type="text"
            value={productQuery}
            onChange={(e) => setProductQuery(e.target.value)}
            placeholder="Filter products..."
            className="w-full bg-black border border-[#26262E] pl-9 pr-3 py-2 text-xs text-white placeholder:text-[#60606B] focus:border-white focus:outline-none"
          />
        </div>
      </div>

      {/* Global Pre-Order Policy (Owner Only) */}
      <form
        onSubmit={handleSaveGlobalPolicy}
        className="bg-black border border-[#1E1E26] p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-[#fbb03b]">
            GLOBAL PRE-ORDER POLICY (OWNER EXCLUSIVE)
          </p>
          <button
            type="submit"
            disabled={savingPolicy}
            className={`inline-flex items-center gap-1.5 px-4 py-2 text-[10px] font-semibold uppercase tracking-[0.18em] cursor-pointer disabled:opacity-50 ${
              policyDirty
                ? 'bg-[#fbb03b] text-white hover:bg-[#f6be61]'
                : 'bg-white text-black hover:bg-[#E5E5E5]'
            }`}
          >
            <Save className="h-3.5 w-3.5" />
            <span>{savingPolicy ? 'SAVING...' : 'SAVE POLICY'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label className="flex items-center justify-between gap-3 border border-[#1E1E26] bg-[#08080B] px-3.5 py-2.5 cursor-pointer">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-white">
                Pre-Orders Enabled Globally
              </p>
              <p className="text-[10px] text-[#888892]">
                Master switch to allow or pause all pre-order checkouts across storefront.
              </p>
            </div>
            <input
              type="checkbox"
              checked={policyDraft.preOrdersEnabledGlobally}
              onChange={(e) =>
                setPolicyDraft((prev) => ({
                  ...prev,
                  preOrdersEnabledGlobally: e.target.checked,
                }))
              }
              className="h-4 w-4 accent-white shrink-0"
            />
          </label>

          <label className="flex items-center justify-between gap-3 border border-[#1E1E26] bg-[#08080B] px-3.5 py-2.5 cursor-pointer">
            <div>
              <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-white">
                Lock All Product Pre-Order Edits from Admin
              </p>
              <p className="text-[10px] text-[#888892]">
                Prevents Admin dashboard product saves from changing any product&apos;s pre-order settings.
              </p>
            </div>
            <input
              type="checkbox"
              checked={policyDraft.ownerLockProductPreOrderEdits}
              onChange={(e) =>
                setPolicyDraft((prev) => ({
                  ...prev,
                  ownerLockProductPreOrderEdits: e.target.checked,
                }))
              }
              className="h-4 w-4 accent-white shrink-0"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1">
            <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
              UPFRONT PAYMENT NOTICE (SHOWN TO CUSTOMERS)
            </label>
            <input
              type="text"
              value={policyDraft.upfrontPaymentNotice}
              onChange={(e) =>
                setPolicyDraft((prev) => ({
                  ...prev,
                  upfrontPaymentNotice: e.target.value,
                }))
              }
              className="w-full bg-[#09090C] border border-[#26262E] px-3 py-2 text-xs text-white focus:border-white focus:outline-none"
            />
          </div>
          <div className="space-y-1">
            <label className="block text-[10px] uppercase tracking-[0.18em] text-[#888892]">
              WHATSAPP BANK TRANSFER VERIFICATION NOTICE
            </label>
            <input
              type="text"
              value={policyDraft.bankTransferNotice}
              onChange={(e) =>
                setPolicyDraft((prev) => ({
                  ...prev,
                  bankTransferNotice: e.target.value,
                }))
              }
              className="w-full bg-[#09090C] border border-[#26262E] px-3 py-2 text-xs text-white focus:border-white focus:outline-none"
            />
          </div>
        </div>
      </form>

      {/* Per-Product Pre-Order Table / Cards */}
      <div className="space-y-3 max-h-[620px] overflow-y-auto pr-1">
        {filteredProducts.map((product) => {
          const draft = getProductDraft(product);
          const serverCfg = normalizeProductPreOrderConfig(product.preOrder);
          const isDirty = Boolean(draftConfigs[product.id]) &&
            JSON.stringify(draft) !== JSON.stringify(serverCfg);
          const avail = getPreOrderAvailability(
            { ...draft, reservedCount: serverCfg.reservedCount },
            policyDraft.preOrdersEnabledGlobally
          );

          return (
            <div
              key={product.id}
              className="bg-black border border-[#1E1E26] p-4 space-y-3"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <img
                    src={product.imageUrl}
                    alt={product.title}
                    className="h-12 w-12 object-contain bg-[#09090C] border border-[#22222A] shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-xs font-semibold uppercase tracking-[0.12em] text-white truncate">
                        {product.title}
                      </p>
                      {draft.enabled && (
                        <span className="bg-white text-black px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.16em]">
                          PRE-ORDER ACTIVE
                        </span>
                      )}
                      {draft.ownerLocked && (
                        <span className="inline-flex items-center gap-1 border border-[#fbb03b]/50 px-1.5 py-0.5 text-[9px] uppercase tracking-[0.14em] text-[#fbb03b]">
                          <Lock className="h-2.5 w-2.5" />
                          OWNER LOCKED
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[#8E8E99] tabular-nums">
                      Shelf Stock: {product.stock} • Reserved: {serverCfg.reservedCount} /{' '}
                      {draft.maxPreOrders} • Available Slots:{' '}
                      <strong className="text-white">{avail.remaining}</strong>
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <label className="inline-flex items-center gap-2 border border-[#282834] px-3 py-1.5 text-[10px] uppercase tracking-[0.16em] text-white cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.enabled}
                      onChange={(e) =>
                        setProductDraft(product, (curr) => ({
                          ...curr,
                          enabled: e.target.checked,
                        }))
                      }
                      className="h-3.5 w-3.5 accent-white"
                    />
                    <span>ENABLE PRE-ORDER</span>
                  </label>

                  <button
                    type="button"
                    onClick={() =>
                      setProductDraft(product, (curr) => ({
                        ...curr,
                        ownerLocked: !curr.ownerLocked,
                      }))
                    }
                    className={`inline-flex items-center gap-1 border px-2.5 py-1.5 text-[10px] uppercase tracking-[0.15em] cursor-pointer ${
                      draft.ownerLocked
                        ? 'border-[#fbb03b] text-[#fbb03b]'
                        : 'border-[#282834] text-[#8E8E99] hover:text-white'
                    }`}
                  >
                    {draft.ownerLocked ? (
                      <Lock className="h-3 w-3" />
                    ) : (
                      <Unlock className="h-3 w-3" />
                    )}
                    <span>{draft.ownerLocked ? 'LOCKED' : 'UNLOCKED'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={savingProductId !== null}
                    onClick={() => void handleSaveProductPreOrder(product)}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] cursor-pointer disabled:opacity-50 ${
                      isDirty
                        ? 'bg-[#fbb03b] text-white hover:bg-[#f6be61]'
                        : 'border border-white text-white hover:bg-white hover:text-black'
                    }`}
                  >
                    <Save className="h-3 w-3" />
                    <span>
                      {savingProductId === product.id ? 'SAVING...' : 'SAVE PRODUCT'}
                    </span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-2 border-t border-[#16161C]">
                <div className="space-y-1">
                  <label className="block text-[9px] uppercase tracking-[0.18em] text-[#888892]">
                    MAX PRE-ORDER CAP
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={draft.maxPreOrders}
                    onChange={(e) =>
                      setProductDraft(product, (curr) => ({
                        ...curr,
                        maxPreOrders: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                      }))
                    }
                    className="w-full bg-[#09090C] border border-[#26262E] px-2.5 py-1.5 text-xs text-white tabular-nums focus:border-white focus:outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[9px] uppercase tracking-[0.18em] text-[#888892]">
                    AVAILABLE QTY (AUTO)
                  </label>
                  <div className="bg-[#09090C] border border-[#1E1E24] px-2.5 py-1.5 text-xs text-white tabular-nums">
                    {Math.max(0, draft.maxPreOrders - serverCfg.reservedCount)} left
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="block text-[9px] uppercase tracking-[0.18em] text-[#888892]">
                    START DATE
                  </label>
                  <input
                    type="date"
                    value={(draft.startDate || '').slice(0, 10)}
                    onChange={(e) =>
                      setProductDraft(product, (curr) => ({
                        ...curr,
                        startDate: e.target.value,
                      }))
                    }
                    className="w-full bg-[#09090C] border border-[#26262E] px-2.5 py-1.5 text-xs text-white focus:border-white focus:outline-none"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-[9px] uppercase tracking-[0.18em] text-[#888892]">
                    CLOSING DATE
                  </label>
                  <input
                    type="date"
                    value={(draft.endDate || '').slice(0, 10)}
                    onChange={(e) =>
                      setProductDraft(product, (curr) => ({
                        ...curr,
                        endDate: e.target.value,
                      }))
                    }
                    className="w-full bg-[#09090C] border border-[#26262E] px-2.5 py-1.5 text-xs text-white focus:border-white focus:outline-none"
                  />
                </div>

                <div className="space-y-1 col-span-2 sm:col-span-1">
                  <label className="block text-[9px] uppercase tracking-[0.18em] text-[#888892]">
                    EXPECTED SHIP DATE
                  </label>
                  <input
                    type="date"
                    value={(draft.expectedShippingDate || '').slice(0, 10)}
                    onChange={(e) =>
                      setProductDraft(product, (curr) => ({
                        ...curr,
                        expectedShippingDate: e.target.value,
                      }))
                    }
                    className="w-full bg-[#09090C] border border-[#26262E] px-2.5 py-1.5 text-xs text-white focus:border-white focus:outline-none"
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function OwnerSocialAndSoundsPanel({ onToast }: OwnerPanelProps) {
  const { state, updateOwnerSettings } = useClub();

  const [socialDraft, setSocialDraft] = useState<OwnerSocialLinkEntry[]>(() =>
    normalizeOwnerSocialLinks(state.settings.ownerSocialLinks)
  );
  const [savingSocial, setSavingSocial] = useState(false);

  const [soundDraft, setSoundDraft] = useState<OwnerNotificationPreferences>(() =>
    normalizeOwnerNotificationPrefs(state.settings.ownerNotificationPrefs)
  );
  const [savingSound, setSavingSound] = useState(false);

  useEffect(() => {
    setSocialDraft(normalizeOwnerSocialLinks(state.settings.ownerSocialLinks));
  }, [state.settings.ownerSocialLinks]);

  useEffect(() => {
    setSoundDraft(normalizeOwnerNotificationPrefs(state.settings.ownerNotificationPrefs));
  }, [state.settings.ownerNotificationPrefs]);

  const socialDirty = useMemo(
    () =>
      JSON.stringify(socialDraft) !==
      JSON.stringify(normalizeOwnerSocialLinks(state.settings.ownerSocialLinks)),
    [socialDraft, state.settings.ownerSocialLinks]
  );

  const soundDirty = useMemo(
    () =>
      JSON.stringify(soundDraft) !==
      JSON.stringify(normalizeOwnerNotificationPrefs(state.settings.ownerNotificationPrefs)),
    [soundDraft, state.settings.ownerNotificationPrefs]
  );

  const handleSaveSocial = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSocial(true);
    try {
      const cleaned = socialDraft.map((item) => ({
        ...item,
        url: item.url ? sanitizeOwnerSocialUrl(item.url, item.platform) : '',
      }));
      const res = await updateOwnerSettings({ ownerSocialLinks: cleaned });
      if (!res.ok) {
        onToast(res.error || 'Could not save social links.');
        return;
      }
      setSocialDraft(normalizeOwnerSocialLinks(cleaned));
      onToast('Storefront social media links saved.');
    } finally {
      setSavingSocial(false);
    }
  };

  const handleSaveSound = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSound(true);
    try {
      const normalized = normalizeOwnerNotificationPrefs({
        ...soundDraft,
        alerts: {
          newOrder: soundDraft.newOrderSoundEnabled,
          preOrder: soundDraft.preOrderSoundEnabled,
          payment: soundDraft.paymentSoundEnabled,
          earlyAccess: soundDraft.customerActivitySoundEnabled,
          lowStock: soundDraft.importantAlertsSoundEnabled,
          emailFailure: soundDraft.importantAlertsSoundEnabled,
        },
      });
      const res = await updateOwnerSettings({ ownerNotificationPrefs: normalized });
      if (!res.ok) {
        onToast(res.error || 'Could not save sound preferences.');
        return;
      }
      onToast('Dashboard sound & alert preferences saved.');
    } finally {
      setSavingSound(false);
    }
  };

  const handleTestPreset = async (presetId: SoundPresetId) => {
    await unlockAudioContext();
    const res = await playPresetSound(presetId, soundDraft.volume);
    if (!res.played && res.reason) {
      onToast(res.reason);
    }
  };

  return (
    <section
      id="owner-social-sounds-section"
      className="grid grid-cols-1 lg:grid-cols-2 gap-6"
    >
      {/* 13-Platform Social Media Manager */}
      <form
        onSubmit={handleSaveSocial}
        className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1D1D24] pb-4">
          <div>
            <div className="flex items-center gap-2">
              <Share2 className="h-4 w-4 text-white" />
              <h2 className="font-editorial text-2xl text-white">
                Social Media Links (13 Platforms)
              </h2>
            </div>
            <p className="text-xs text-[#8E8E99] mt-0.5">
              Enabled valid links appear in the public Storefront footer automatically.
            </p>
          </div>
          <button
            type="submit"
            disabled={savingSocial}
            className={`inline-flex items-center gap-1.5 px-4 py-2 text-[10px] font-semibold uppercase tracking-[0.18em] cursor-pointer disabled:opacity-50 ${
              socialDirty
                ? 'bg-[#fbb03b] text-white hover:bg-[#f6be61]'
                : 'bg-white text-black hover:bg-[#E5E5E5]'
            }`}
          >
            <Save className="h-3.5 w-3.5" />
            <span>{savingSocial ? 'SAVING...' : 'SAVE SOCIALS'}</span>
          </button>
        </div>

        <div className="space-y-2.5 max-h-[540px] overflow-y-auto pr-1">
          {SOCIAL_PLATFORM_CATALOG.map((meta) => {
            const entry = socialDraft.find((s) => s.platform === meta.platform) || {
              platform: meta.platform,
              label: meta.label,
              url: '',
              enabled: false,
            };
            const sanitized = entry.url
              ? sanitizeOwnerSocialUrl(entry.url, meta.platform)
              : '';
            const hasInvalidProtocol = Boolean(entry.url.trim()) && !sanitized;

            return (
              <div
                key={meta.platform}
                className="bg-black border border-[#1E1E26] p-3 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Globe className="h-3.5 w-3.5 text-[#888892]" />
                    <span className="text-xs font-semibold uppercase tracking-[0.14em] text-white">
                      {meta.label}
                    </span>
                  </div>
                  <label className="inline-flex items-center gap-2 text-[10px] uppercase tracking-[0.16em] text-[#D4D4DC] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={entry.enabled}
                      onChange={(e) =>
                        setSocialDraft((prev) =>
                          prev.map((item) =>
                            item.platform === meta.platform
                              ? { ...item, enabled: e.target.checked }
                              : item
                          )
                        )
                      }
                      className="h-3.5 w-3.5 accent-white"
                    />
                    <span>{entry.enabled ? 'ENABLED' : 'HIDDEN'}</span>
                  </label>
                </div>

                <input
                  type="text"
                  value={entry.url}
                  onChange={(e) =>
                    setSocialDraft((prev) =>
                      prev.map((item) =>
                        item.platform === meta.platform
                          ? { ...item, url: e.target.value }
                          : item
                      )
                    )
                  }
                  placeholder={meta.placeholder}
                  className="w-full bg-[#09090C] border border-[#26262E] px-3 py-2 text-xs text-white placeholder:text-[#555562] focus:border-white focus:outline-none"
                />
                {hasInvalidProtocol && (
                  <p className="text-[10px] text-red-400">
                    Enter a valid https:// URL (or WhatsApp phone number). Unsafe schemes are rejected.
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </form>

      {/* Dashboard Notification Sounds & Preferences */}
      <form
        onSubmit={handleSaveSound}
        className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-5 flex flex-col justify-between"
      >
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1D1D24] pb-4">
            <div>
              <div className="flex items-center gap-2">
                {soundDraft.soundEnabled ? (
                  <Volume2 className="h-4 w-4 text-emerald-400" />
                ) : (
                  <VolumeX className="h-4 w-4 text-[#888892]" />
                )}
                <h2 className="font-editorial text-2xl text-white">
                  Notification Sounds & Alerts
                </h2>
              </div>
              <p className="text-xs text-[#8E8E99] mt-0.5">
                Configure Web Audio chimes and live alert triggers for Owner & Admin dashboards.
              </p>
            </div>
            <button
              type="submit"
              disabled={savingSound}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-[10px] font-semibold uppercase tracking-[0.18em] cursor-pointer disabled:opacity-50 ${
                soundDirty
                  ? 'bg-[#fbb03b] text-white hover:bg-[#f6be61]'
                  : 'bg-white text-black hover:bg-[#E5E5E5]'
              }`}
            >
              <Save className="h-3.5 w-3.5" />
              <span>{savingSound ? 'SAVING...' : 'SAVE SOUNDS'}</span>
            </button>
          </div>

          <label className="flex items-center justify-between gap-4 bg-black border border-[#1E1E26] px-4 py-3 cursor-pointer">
            <div>
              <p className="text-xs font-medium uppercase tracking-[0.14em] text-white">
                Master Dashboard Sound Alerts
              </p>
              <p className="text-[11px] text-[#8E8E99] mt-0.5">
                Play subtle studio chime when new orders, pre-orders, or payment updates arrive.
              </p>
            </div>
            <input
              type="checkbox"
              checked={soundDraft.soundEnabled}
              onChange={(e) =>
                setSoundDraft((prev) => ({
                  ...prev,
                  soundEnabled: e.target.checked,
                }))
              }
              className="h-4 w-4 accent-white shrink-0"
            />
          </label>

          {/* Volume Slider */}
          <div className="bg-black border border-[#1E1E26] p-4 space-y-2">
            <div className="flex items-center justify-between text-[10px] uppercase tracking-[0.2em] text-[#888892]">
              <span>CHIME VOLUME</span>
              <span className="text-white tabular-nums">
                {Math.round((soundDraft.volume ?? 0.78) * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={soundDraft.volume ?? 0.78}
              onChange={(e) =>
                setSoundDraft((prev) => ({
                  ...prev,
                  volume: Number(e.target.value),
                }))
              }
              className="w-full accent-white cursor-pointer"
            />
          </div>

          {/* 4 Studio Sound Presets */}
          <div className="space-y-2">
            <p className="text-[10px] uppercase tracking-[0.2em] text-[#888892]">
              SELECT AUDIO PRESET
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {SOUND_PRESET_CATALOG.map((preset) => {
                const selected = soundDraft.selectedSoundId === preset.id;
                return (
                  <div
                    key={preset.id}
                    className={`bg-black border p-3 flex flex-col justify-between gap-2 ${
                      selected ? 'border-white' : 'border-[#1E1E26]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setSoundDraft((prev) => ({
                          ...prev,
                          selectedSoundId: preset.id,
                        }))
                      }
                      className="text-left space-y-0.5 cursor-pointer"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold uppercase tracking-[0.14em] text-white">
                          {preset.label}
                        </span>
                        {selected && <Check className="h-3.5 w-3.5 text-emerald-400" />}
                      </div>
                      <p className="text-[10px] text-[#888892]">{preset.description}</p>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleTestPreset(preset.id)}
                      className="self-start inline-flex items-center gap-1 border border-[#2C2C38] hover:border-white px-2.5 py-1 text-[9px] uppercase tracking-[0.16em] text-[#D4D4DC] hover:text-white cursor-pointer"
                    >
                      <Volume2 className="h-3 w-3" />
                      <span>TEST SOUND</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Category Toggles */}
          <div className="space-y-2">
            <p className="text-[10px] uppercase tracking-[0.2em] text-[#888892]">
              SOUND TRIGGERS BY EVENT TYPE
            </p>
            <div className="bg-black border border-[#1E1E26] divide-y divide-[#16161C]">
              {(
                [
                  { key: 'newOrderSoundEnabled', label: 'New Regular Orders' },
                  { key: 'preOrderSoundEnabled', label: 'New Pre-Orders & Shipments' },
                  { key: 'paymentSoundEnabled', label: 'Payment Submissions, Verifications & Rejections' },
                  { key: 'customerActivitySoundEnabled', label: 'Early Access Signups & Customer Activity' },
                  { key: 'importantAlertsSoundEnabled', label: 'Low Stock, Email Failures & Critical Alerts' },
                ] as const
              ).map((item) => (
                <label
                  key={item.key}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 cursor-pointer"
                >
                  <span className="text-xs text-[#D4D4DC]">{item.label}</span>
                  <input
                    type="checkbox"
                    checked={Boolean(soundDraft[item.key])}
                    onChange={(e) =>
                      setSoundDraft((prev) => ({
                        ...prev,
                        [item.key]: e.target.checked,
                      }))
                    }
                    className="h-3.5 w-3.5 accent-white shrink-0"
                  />
                </label>
              ))}
            </div>
          </div>
        </div>
      </form>
    </section>
  );
}
