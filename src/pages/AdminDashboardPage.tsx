import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  Eye,
  FolderOpen,
  ImagePlus,
  KeyRound,
  Layout,
  Lock,
  LogOut,
  Mail,
  MessageCircle,
  Package,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  Settings,
  ShoppingBag,
  Sparkles,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { AssetLibraryModal } from '../components/AssetLibraryModal.tsx';
import { BrandLogo } from '../components/BrandLogo.tsx';
import { CrescentBackdrop } from '../components/CrescentBackdrop.tsx';
import { EarlyAccessSchedulerPanel } from '../components/EarlyAccessSchedulerPanel.tsx';
import { IosInstallNotice } from '../components/IosInstallNotice.tsx';
import {
  computeNormalizedStagePct,
  estimateInitialAspectRatio,
  resolveProductImageScale,
} from '../components/NormalizedProductStage.tsx';
import { NotificationCenter } from '../components/NotificationCenter.tsx';
import { OrderReceiptModal } from '../components/OrderReceiptModal.tsx';
import { PreOrdersManagerPanel } from '../components/PreOrdersManagerPanel.tsx';
import { StorefrontFeatureSettingsPanel } from '../components/StorefrontFeatureSettingsPanel.tsx';
import { WebsiteEditorPanel } from '../components/WebsiteEditorPanel.tsx';
import {
  getPreOrderAvailability,
  normalizeProductPreOrderConfig,
} from '../config/ownerControlsSchema.ts';
import {
  fetchAdminIntegrations,
  sendResendEmail,
  updateAdminCredentials,
  uploadAdminImage,
  type AdminIntegrationsStatusResponse,
} from '../lib/api.ts';
import {
  ALL_SIZES,
  DEFAULT_BRAND_LOGO_URL,
  PRODUCT_COLLECTIONS,
  formatMoney,
  getEffectivePrice,
  normalizeProductCategory,
  renderResendTemplateHtml,
} from '../lib/clubData.ts';
import { getCountryByCode } from '../lib/countries.ts';
import { useClub } from '../lib/authContext.tsx';
import { useRouter } from '../lib/router.tsx';
import type {
  ClubOrder,
  ClubProduct,
  IntegrationsConfig,
  OwnerNotification,
  SizeOption,
  StoreSettings,
} from '../types.ts';

type AdminTab =
  | 'settings'
  | 'website_editor'
  | 'early_access'
  | 'products'
  | 'orders'
  | 'preorders'
  | 'integrations';
type AdminOrderFilter =
  | 'all'
  | 'pending_verification'
  | 'verified_paid'
  | 'whatsapp_order'
  | 'confirmed'
  | 'cancelled'
  | 'receipt_failed';

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

function createEmptyProduct(): ClubProduct {
  return {
    id: `cc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: '',
    category: 'SHELLS',
    description: '',
    imageUrl: '/src/assets/images/product_camo_hoodie_1796081286664.jpg',
    backImageUrl: '',
    gallery: [],
    price: 950,
    onSale: false,
    oldPrice: 1200,
    salePrice: 950,
    sizes: ['S', 'M', 'L', 'XL'],
    stock: 10,
    featured: false,
    active: true,
    createdAt: new Date().toISOString(),
  };
}

export function AdminDashboardPage({ initialMode }: { initialMode?: 'login' | 'claim' } = {}) {
  const {
    state,
    adminStatus,
    activePasscode,
    claimAdmin,
    loginAdmin,
    logoutAdmin,
    refreshAdminStatus,
    updateSettings,
    updateIntegrations,
    createAccessPassword,
    toggleAccessPassword,
    regenerateAccessPassword,
    deleteAccessPassword,
    upsertProduct,
    deleteProduct,
    setSubscriberStatus,
    deleteSubscriber,
    sendCodeToSubscriber,
    sendCodeToAllEmailSubscribers,
    syncScheduleResults,
    verifyOrderPayment,
    resendCustomerReceipt,
    resendOwnerReceipt,
    updateOrderStatus,
    confirmOrder,
    cancelOrder,
    resetDemoCatalog,
    syncAllToD1,
  } = useClub();
  const { navigate, search } = useRouter();

  const [activeTab, setActiveTab] = useState<AdminTab>('settings');
  const [toast, setToast] = useState<string>('');

  // Admin Gmail + Password gate state
  const [userAuthMode, setUserAuthMode] = useState<'login' | 'claim' | null>(null);
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authConfirm, setAuthConfirm] = useState('');
  const [authError, setAuthError] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);

  // Early Access Password creation state
  const [customPassCode, setCustomPassCode] = useState('');
  const [customPassLabel, setCustomPassLabel] = useState('');
  const [customPassExpiry, setCustomPassExpiry] = useState('');
  const [selectedDispatchCode, setSelectedDispatchCode] = useState('');
  const [copiedCodeId, setCopiedCodeId] = useState<string | null>(null);

  // Server integration secrets status (configured via server Secrets / .env)
  const [secretStatus, setSecretStatus] = useState<AdminIntegrationsStatusResponse | null>(
    null
  );

  // Resend test send
  const [testEmail, setTestEmail] = useState('');
  const [testingEmail, setTestingEmail] = useState(false);

  // Admin Gmail + Password change
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminPass, setNewAdminPass] = useState('');
  const [confirmNewAdminPass, setConfirmNewAdminPass] = useState('');
  const [updatingPass, setUpdatingPass] = useState(false);

  // Products tab state
  const [productQuery, setProductQuery] = useState('');
  const [editingProduct, setEditingProduct] = useState<ClubProduct | null>(null);
  const [extraGalleryUrl, setExtraGalleryUrl] = useState('');
  const [previewPhotoIndex, setPreviewPhotoIndex] = useState(0);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState<string>('');
  const [productAssetTarget, setProductAssetTarget] = useState<'front' | 'back' | 'gallery' | null>(
    null
  );

  // Staged Store Settings & Integrations drafts with explicit Save Changes
  const [draftSettings, setDraftSettings] = useState<StoreSettings>(() => state.settings);
  const [settingsSavedFlash, setSettingsSavedFlash] = useState(false);
  const [draftIntegrations, setDraftIntegrations] = useState<IntegrationsConfig>(
    () => state.integrations
  );
  const [integrationsSavedFlash, setIntegrationsSavedFlash] = useState(false);

  useEffect(() => {
    setDraftSettings(state.settings);
  }, [state.settings]);

  useEffect(() => {
    setDraftIntegrations(state.integrations);
  }, [state.integrations]);

  const pickAdminEditableSettings = useCallback(
    (s: StoreSettings) => ({
      brandName: s.brandName,
      brandTagline: s.brandTagline,
      brandLogoUrl: s.brandLogoUrl,
      announcementText: s.announcementText,
      lockStorefront: s.lockStorefront,
      currency: s.currency,
      showEarlyAccessForm: s.showEarlyAccessForm,
      show3DHomeLogo: s.show3DHomeLogo,
      animate3DHomeLogo: s.animate3DHomeLogo,
      homeLogoRotationSpeed: s.homeLogoRotationSpeed,
      showBoutiqueIntro: s.showBoutiqueIntro,
      showCamoBackground: s.showCamoBackground,
      camoIntensity: s.camoIntensity,
      showCountdown: s.showCountdown,
      countdownTargetIso: s.countdownTargetIso,
      countdownTimezone: s.countdownTimezone,
      discountShowcase: s.discountShowcase,
      footerConfig: s.footerConfig,
    }),
    []
  );

  const hasUnsavedSettings = useMemo(
    () =>
      JSON.stringify(pickAdminEditableSettings(draftSettings)) !==
      JSON.stringify(pickAdminEditableSettings(state.settings)),
    [draftSettings, state.settings, pickAdminEditableSettings]
  );

  const hasUnsavedIntegrations = useMemo(
    () => JSON.stringify(draftIntegrations) !== JSON.stringify(state.integrations),
    [draftIntegrations, state.integrations]
  );

  // Subscribers & orders state
  const [approvingSubId, setApprovingSubId] = useState<string | null>(null);
  const [sendingSubId, setSendingSubId] = useState<string | null>(null);
  const [batchSending, setBatchSending] = useState(false);
  const [orderSearch, setOrderSearch] = useState('');
  const [orderFilter, setOrderFilter] = useState<AdminOrderFilter>('all');
  const [selectedReceiptId, setSelectedReceiptId] = useState<string | null>(null);
  const [cancelTargetId, setCancelTargetId] = useState<string | null>(null);
  const [cancelReasonText, setCancelReasonText] = useState('');
  const [showShippingSummary, setShowShippingSummary] = useState(false);
  const [busyOrderAction, setBusyOrderAction] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((current) => (current === msg ? '' : current));
    }, 3800);
  }, []);

  const loadIntegrationSecrets = useCallback(async () => {
    const res = await fetchAdminIntegrations();
    if (res.ok) {
      setSecretStatus(res.data);
    }
  }, []);

  useEffect(() => {
    if (adminStatus.authenticated) {
      void loadIntegrationSecrets();
      if (adminStatus.authenticatedEmail && !newAdminEmail) {
        setNewAdminEmail(adminStatus.authenticatedEmail);
      }
    }
  }, [adminStatus.authenticated, adminStatus.authenticatedEmail, loadIntegrationSecrets, newAdminEmail]);

  const adminDeepLinkRef = React.useRef<string>('');
  useEffect(() => {
    if (!adminStatus.authenticated) return;
    const params = new URLSearchParams(search || window.location.search);
    const tabParam = (params.get('tab') || '').trim();
    const orderParam = (params.get('order') || '').trim();
    const sig = `${tabParam}:${orderParam}`;
    if (!tabParam && !orderParam) return;
    if (adminDeepLinkRef.current === sig) return;

    if (
      tabParam === 'settings' ||
      tabParam === 'website_editor' ||
      tabParam === 'early_access' ||
      tabParam === 'products' ||
      tabParam === 'orders' ||
      tabParam === 'preorders' ||
      tabParam === 'integrations'
    ) {
      setActiveTab(tabParam);
    }
    if (orderParam) {
      setActiveTab(tabParam === 'preorders' ? 'preorders' : 'orders');
      if (state.orders.length > 0) {
        const found = state.orders.find(
          (o) => o.id === orderParam || o.orderNumber === orderParam
        );
        if (found) {
          if (tabParam === 'preorders' || found.isPreOrder) {
            setActiveTab('preorders');
          }
          setSelectedReceiptId(found.id);
          adminDeepLinkRef.current = sig;
        }
      }
    } else if (tabParam) {
      adminDeepLinkRef.current = sig;
    }
  }, [adminStatus.authenticated, search, state.orders]);

  const effectiveAuthMode: 'login' | 'claim' =
    userAuthMode ||
    (adminStatus.usingEnvPassword || adminStatus.hasPassword
      ? 'login'
      : initialMode || 'login');
  const isClaim = effectiveAuthMode === 'claim' && !adminStatus.usingEnvPassword;

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authSubmitting) return;
    setAuthError('');
    setAuthSubmitting(true);
    try {
      if (isClaim) {
        const res = await claimAdmin(authEmail, authPassword, authConfirm);
        if (!res.ok) {
          setAuthError(res.error || 'Could not configure Admin credentials.');
          if (
            res.error?.toLowerCase().includes('already') ||
            res.error?.toLowerCase().includes('managed')
          ) {
            setUserAuthMode('login');
          }
        } else {
          setAuthPassword('');
          setAuthConfirm('');
          setUserAuthMode(null);
          showToast('Admin access granted.');
        }
      } else {
        const res = await loginAdmin(authEmail, authPassword);
        if (!res.ok) {
          setAuthError(res.error || 'Incorrect Admin Gmail or password.');
          if (res.error?.toLowerCase().includes('not yet created')) {
            setUserAuthMode('claim');
          }
        } else {
          setAuthPassword('');
          setUserAuthMode(null);
          showToast('Admin session unlocked.');
        }
      }
    } finally {
      setAuthSubmitting(false);
    }
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingImage(true);
    setUploadProgress(0);
    setUploadError('');
    try {
      const dataUrl = await fileToDataUrl(file);
      const res = await uploadAdminImage(dataUrl, 'logo', (pct) => setUploadProgress(pct));
      if (res.ok && res.data.url) {
        setDraftSettings((prev) => ({ ...prev, brandLogoUrl: res.data.url! }));
        showToast('Brand logo uploaded to storage. Click Save Changes to apply.');
      } else {
        const msg = res.data.error || 'Logo upload failed.';
        setUploadError(msg);
        showToast(msg);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Logo upload failed.';
      setUploadError(msg);
      showToast(msg);
    } finally {
      setUploadingImage(false);
      setUploadProgress(null);
      e.target.value = '';
    }
  };

  const handleSaveSettings = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const res = await updateSettings(pickAdminEditableSettings(draftSettings));
    if (!res.ok) {
      showToast(res.error || 'Could not save settings to database.');
      return;
    }
    setSettingsSavedFlash(true);
    window.setTimeout(() => setSettingsSavedFlash(false), 2500);
    showToast('Store settings saved.');
  };

  const handleDiscardSettings = () => {
    setDraftSettings(state.settings);
    showToast('Reverted unsaved settings.');
  };

  const editorAllPhotos = useMemo(() => {
    if (!editingProduct) return [];
    return Array.from(
      new Set(
        [
          editingProduct.imageUrl,
          ...(editingProduct.backImageUrl ? [editingProduct.backImageUrl] : []),
          ...(editingProduct.gallery || []),
        ]
          .map((u) => u.trim())
          .filter(Boolean)
      )
    );
  }, [editingProduct]);

  const handleProductImageUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
    side: 'front' | 'back'
  ) => {
    const file = e.target.files?.[0];
    if (!file || !editingProduct) return;
    setUploadingImage(true);
    setUploadProgress(0);
    setUploadError('');
    try {
      const dataUrl = await fileToDataUrl(file);
      const res = await uploadAdminImage(dataUrl, `product-${side}`, (pct) =>
        setUploadProgress(pct)
      );
      if (res.ok && res.data.url) {
        const uploadedUrl = res.data.url;
        setEditingProduct((prev) => {
          if (!prev) return prev;
          if (side === 'front') {
            return {
              ...prev,
              imageUrl: uploadedUrl,
              gallery: Array.from(
                new Set([
                  uploadedUrl,
                  ...(prev.backImageUrl ? [prev.backImageUrl] : []),
                  ...prev.gallery.filter((g) => g !== prev.imageUrl && g !== uploadedUrl),
                ])
              ),
            };
          }
          return {
            ...prev,
            backImageUrl: uploadedUrl,
            gallery: Array.from(
              new Set([
                prev.imageUrl,
                uploadedUrl,
                ...prev.gallery.filter((g) => g !== prev.backImageUrl && g !== uploadedUrl),
              ])
            ),
          };
        });
        setPreviewPhotoIndex(side === 'front' ? 0 : 1);
        showToast(`Product ${side} photo uploaded. Click Save Product to publish.`);
      } else {
        const msg =
          res.data.error ||
          `Failed to upload ${side} photo. Please retry or check R2 storage configuration.`;
        setUploadError(msg);
        showToast(msg);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : `Failed to upload ${side} photo.`;
      setUploadError(msg);
      showToast(msg);
    } finally {
      setUploadingImage(false);
      setUploadProgress(null);
      e.target.value = '';
    }
  };

  const handleMultipleGalleryUpload = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    if (files.length === 0 || !editingProduct) return;
    setUploadingImage(true);
    setUploadProgress(0);
    setUploadError('');
    try {
      const uploadedUrls: string[] = [];
      const failedNames: string[] = [];
      for (let i = 0; i < files.length; i += 1) {
        const file = files[i];
        const dataUrl = await fileToDataUrl(file);
        const res = await uploadAdminImage(dataUrl, 'product-gallery', (pct) => {
          const overall = Math.round(((i + pct / 100) / files.length) * 100);
          setUploadProgress(overall);
        });
        if (res.ok && res.data.url) {
          uploadedUrls.push(res.data.url);
        } else {
          failedNames.push(file.name);
        }
      }
      if (failedNames.length > 0) {
        const msg = `Failed to upload: ${failedNames.join(', ')}.`;
        setUploadError(msg);
        showToast(msg);
      }
      if (uploadedUrls.length > 0) {
        setEditingProduct((prev) => {
          if (!prev) return prev;
          const merged = Array.from(
            new Set(
              [
                prev.imageUrl,
                ...(prev.backImageUrl ? [prev.backImageUrl] : []),
                ...(prev.gallery || []),
                ...uploadedUrls,
              ].filter(Boolean)
            )
          );
          return {
            ...prev,
            imageUrl: prev.imageUrl || uploadedUrls[0],
            gallery: merged,
          };
        });
        showToast(
          `Added ${uploadedUrls.length} photo${uploadedUrls.length > 1 ? 's' : ''} to product.`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gallery upload failed.';
      setUploadError(msg);
      showToast(msg);
    } finally {
      setUploadingImage(false);
      setUploadProgress(null);
      e.target.value = '';
    }
  };

  const handleAddExtraGalleryUrl = () => {
    const trimmed = extraGalleryUrl.trim();
    if (!trimmed || !editingProduct) return;
    setEditingProduct((prev) => {
      if (!prev) return prev;
      const merged = Array.from(
        new Set(
          [
            prev.imageUrl,
            ...(prev.backImageUrl ? [prev.backImageUrl] : []),
            ...(prev.gallery || []),
            trimmed,
          ].filter(Boolean)
        )
      );
      return {
        ...prev,
        imageUrl: prev.imageUrl || trimmed,
        gallery: merged,
      };
    });
    setExtraGalleryUrl('');
    showToast('Photo URL added to gallery.');
  };

  const handleSetCoverPhoto = (url: string) => {
    if (!editingProduct) return;
    setEditingProduct((prev) => {
      if (!prev) return prev;
      const allPhotos = Array.from(
        new Set(
          [
            url,
            prev.imageUrl,
            ...(prev.backImageUrl ? [prev.backImageUrl] : []),
            ...(prev.gallery || []),
          ].filter(Boolean)
        )
      );
      return {
        ...prev,
        imageUrl: url,
        backImageUrl: prev.backImageUrl === url ? '' : prev.backImageUrl,
        gallery: allPhotos,
      };
    });
    setPreviewPhotoIndex(0);
    showToast('Main cover photo updated.');
  };

  const handleRemoveGalleryPhoto = (url: string) => {
    if (!editingProduct) return;
    const remaining = editorAllPhotos.filter((u) => u !== url);
    if (remaining.length === 0) {
      showToast('Keep at least one product photo.');
      return;
    }
    setEditingProduct((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        imageUrl: prev.imageUrl === url ? remaining[0] : prev.imageUrl,
        backImageUrl: prev.backImageUrl === url ? '' : prev.backImageUrl,
        gallery: remaining,
      };
    });
    setPreviewPhotoIndex(0);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProduct) return;
    if (uploadingImage) {
      showToast('Please wait for image upload to finish.');
      return;
    }
    if (uploadError) {
      showToast('Resolve or dismiss the image upload error before saving.');
      return;
    }
    if (!editingProduct.title.trim()) {
      showToast('Product title is required.');
      return;
    }
    const front = editingProduct.imageUrl.trim();
    if (!front) {
      showToast('Front product photo URL is required.');
      return;
    }
    const back = (editingProduct.backImageUrl || '').trim();
    const cleanedGallery = Array.from(
      new Set(
        [
          front,
          ...(back ? [back] : []),
          ...(editingProduct.gallery || []).map((g) => g.trim()),
        ].filter(Boolean)
      )
    );

    const normalizedScale = resolveProductImageScale(editingProduct);
    const res = await upsertProduct({
      ...editingProduct,
      title: editingProduct.title.trim().toUpperCase(),
      category: normalizeProductCategory(editingProduct.category, editingProduct.title),
      imageUrl: front,
      backImageUrl: back || undefined,
      gallery: cleanedGallery,
      sizes: editingProduct.sizes.length > 0 ? editingProduct.sizes : ['M', 'L'],
      price: Math.max(0, Number(editingProduct.price) || 0),
      oldPrice: Math.max(0, Number(editingProduct.oldPrice) || 0),
      salePrice: Math.max(0, Number(editingProduct.salePrice) || 0),
      stock: Math.max(0, Math.floor(Number(editingProduct.stock) || 0)),
      imageScale: normalizedScale,
      mysteryConfig: {
        ...(editingProduct.mysteryConfig || {}),
        imageScale: normalizedScale,
      },
    });
    if (!res.ok) {
      showToast(res.error || 'Could not save product to database.');
      return;
    }
    setEditingProduct(null);
    setExtraGalleryUrl('');
    setUploadError('');
    setUploadProgress(null);
    setPreviewPhotoIndex(0);
    showToast('Product saved to database.');
  };

  const handleSaveAllIntegrations = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const res = await updateIntegrations(draftIntegrations);
    if (!res.ok) {
      showToast(res.error || 'Could not save integrations.');
      return;
    }
    setIntegrationsSavedFlash(true);
    window.setTimeout(() => setIntegrationsSavedFlash(false), 2500);
    showToast('Integration settings saved.');
  };

  const handleDiscardIntegrations = () => {
    setDraftIntegrations(state.integrations);
    showToast('Reverted unsaved integration changes.');
  };

  const handleSendTestResend = async () => {
    if (!testEmail.trim()) {
      showToast('Enter a recipient email to test.');
      return;
    }
    setTestingEmail(true);
    try {
      const code = selectedDispatchCode || activePasscode;
      const html = renderResendTemplateHtml(
        draftIntegrations.resendTemplate,
        code,
        draftSettings.brandName,
        draftSettings.brandTagline
      );
      const res = await sendResendEmail({
        to: testEmail.trim(),
        from: draftIntegrations.resendFromEmail,
        subject: draftIntegrations.resendSubject,
        html,
      });
      if (res.ok && res.data.sent) {
        showToast(`Test email sent (${res.data.id || 'OK'}).`);
      } else {
        showToast(res.data.reason || res.data.error || 'Resend test did not send.');
      }
    } finally {
      setTestingEmail(false);
    }
  };

  const handleCredentialsChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setUpdatingPass(true);
    try {
      const res = await updateAdminCredentials(
        newAdminEmail.trim(),
        newAdminPass,
        confirmNewAdminPass
      );
      if (res.ok) {
        setNewAdminPass('');
        setConfirmNewAdminPass('');
        await refreshAdminStatus();
        showToast('Admin Gmail & password updated.');
      } else {
        showToast(res.data.error || 'Could not update Admin credentials.');
      }
    } finally {
      setUpdatingPass(false);
    }
  };

  const handleCopyCode = async (id: string, code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCodeId(id);
      showToast(`Copied passcode: ${code}`);
      window.setTimeout(() => {
        setCopiedCodeId((curr) => (curr === id ? null : curr));
      }, 2000);
    } catch {
      showToast(`Passcode: ${code}`);
    }
  };

  const handleExportSubscribersCsv = () => {
    const header = [
      'Contact',
      'Type',
      'Country',
      'Dial Code',
      'Status',
      'Registered At',
      'Email Delivery',
      'Sent Code',
      'Last Note',
    ];
    const rows = state.subscribers.map((s) => [
      s.contact,
      s.type,
      s.countryName || '',
      s.dialCode || '',
      s.status,
      s.createdAt,
      s.emailStatus || 'not_sent',
      s.sentCode || '',
      (s.resendMessage || '').replace(/"/g, '""'),
    ]);
    const csv = [header, ...rows]
      .map((cols) => cols.map((c) => `"${c}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'crescent-club-early-access.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleVerifyOrder = async (orderId: string) => {
    setBusyOrderAction(`verify-${orderId}`);
    try {
      const res = await verifyOrderPayment(orderId);
      if (res.verified) {
        showToast(
          `Payment verified. Customer email: ${
            res.customerReceiptSent ? 'sent' : 'failed'
          } • Owner copy: ${res.ownerReceiptSent ? 'sent' : 'failed'}.`
        );
      } else {
        showToast(res.error || 'Could not verify payment.');
      }
    } finally {
      setBusyOrderAction(null);
    }
  };

  const handleConfirmOrder = async (orderId: string) => {
    setBusyOrderAction(`confirm-${orderId}`);
    try {
      const res = await confirmOrder(orderId);
      if (!res.ok) {
        showToast(res.error || 'Could not confirm order.');
        return;
      }
      showToast('Order confirmed for fulfillment.');
    } finally {
      setBusyOrderAction(null);
    }
  };

  const handleCancelOrder = async (orderId: string, reason = '') => {
    setBusyOrderAction(`cancel-${orderId}`);
    try {
      const res = await cancelOrder(orderId, reason);
      if (!res.ok) {
        showToast(res.error || 'Could not cancel order.');
        return;
      }
      setCancelTargetId(null);
      setCancelReasonText('');
      showToast(
        res.inventoryRestoredNow
          ? 'Order cancelled and deducted stock restored to inventory.'
          : 'Order cancelled.'
      );
    } finally {
      setBusyOrderAction(null);
    }
  };

  const handleSelectNotification = (notif: OwnerNotification) => {
    const isPreOrderNotif =
      notif.targetSection === 'preorders' ||
      notif.type === 'preorder_new' ||
      notif.type === 'preorder_shipped';

    if (notif.orderId || notif.orderNumber) {
      const found = state.orders.find(
        (o) =>
          (notif.orderId && o.id === notif.orderId) ||
          (notif.orderNumber && o.orderNumber === notif.orderNumber)
      );
      setActiveTab(isPreOrderNotif || found?.isPreOrder ? 'preorders' : 'orders');
      if (found) {
        setSelectedReceiptId(found.id);
      } else if (notif.orderNumber) {
        setOrderSearch(notif.orderNumber);
      }
      return;
    }
    if (isPreOrderNotif) {
      setActiveTab('preorders');
    } else if (notif.targetSection === 'early_access') {
      setActiveTab('early_access');
    } else if (notif.targetSection === 'products') {
      setActiveTab('products');
    } else if (notif.targetSection === 'settings') {
      setActiveTab('settings');
    } else if (notif.targetSection === 'orders') {
      setActiveTab('orders');
    }
  };

  const handleResendCustomer = async (orderId: string) => {
    setBusyOrderAction(`cust-${orderId}`);
    try {
      const res = await resendCustomerReceipt(orderId);
      showToast(res.message);
    } finally {
      setBusyOrderAction(null);
    }
  };

  const handleResendOwner = async (orderId: string) => {
    setBusyOrderAction(`own-${orderId}`);
    try {
      const res = await resendOwnerReceipt(orderId);
      showToast(res.message);
    } finally {
      setBusyOrderAction(null);
    }
  };

  const filteredProducts = useMemo(() => {
    const q = productQuery.trim().toLowerCase();
    if (!q) return state.products;
    return state.products.filter(
      (p) =>
        p.title.toLowerCase().includes(q) || p.category.toLowerCase().includes(q)
    );
  }, [productQuery, state.products]);

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return state.orders.filter((order) => {
      if (orderFilter === 'confirmed' && order.status !== 'confirmed') return false;
      if (orderFilter === 'cancelled' && order.status !== 'cancelled') return false;
      if (
        orderFilter === 'receipt_failed' &&
        order.customerReceiptStatus !== 'failed' &&
        order.ownerReceiptStatus !== 'failed'
      ) {
        return false;
      }
      if (
        (orderFilter === 'pending_verification' ||
          orderFilter === 'verified_paid' ||
          orderFilter === 'whatsapp_order') &&
        order.paymentStatus !== orderFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        order.orderNumber.toLowerCase().includes(q) ||
        order.customerName.toLowerCase().includes(q) ||
        order.customerEmail.toLowerCase().includes(q) ||
        order.phone.toLowerCase().includes(q) ||
        order.country.toLowerCase().includes(q)
      );
    });
  }, [orderFilter, orderSearch, state.orders]);

  const selectedReceiptOrder = useMemo(
    () => state.orders.find((o) => o.id === selectedReceiptId) ?? null,
    [selectedReceiptId, state.orders]
  );

  const totalRevenue = useMemo(
    () =>
      state.orders
        .filter((o) => o.status !== 'cancelled')
        .reduce((sum, o) => sum + o.total, 0),
    [state.orders]
  );

  const activePasscodesList = useMemo(
    () =>
      state.accessPasswords.filter(
        (p) => p.active && (!p.expiresAt || Date.parse(p.expiresAt) > Date.now())
      ),
    [state.accessPasswords]
  );

  if (adminStatus.loading) {
    return (
      <CrescentBackdrop className="min-h-screen text-white flex items-center justify-center">
        <p className="text-xs uppercase tracking-[0.24em] text-[#888892]">
          VERIFYING ADMIN SESSION...
        </p>
      </CrescentBackdrop>
    );
  }

  // Admin Gmail + Password Gate
  if (!adminStatus.authenticated) {
    return (
      <CrescentBackdrop className="min-h-screen text-white flex flex-col justify-between p-6">
        <div className="flex justify-between items-center">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="text-[11px] uppercase tracking-[0.2em] text-[#A0A0AC] hover:text-white transition-colors cursor-pointer"
          >
            ← DROP GATE
          </button>
          {!adminStatus.usingEnvPassword && !adminStatus.hasPassword && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setAuthError('');
                  setUserAuthMode(isClaim ? 'login' : 'claim');
                }}
                className="text-[10px] uppercase tracking-[0.2em] border border-[#282834] px-2.5 py-1 text-[#A0A0AC] hover:text-white transition-colors cursor-pointer"
              >
                {isClaim ? 'SWITCH TO SIGN IN' : 'NEW SETUP'}
              </button>
            </div>
          )}
        </div>

        <div className="w-full max-w-sm mx-auto bg-[#09090C]/92 border border-[#22222A] p-7 space-y-6 shadow-2xl">
          <div className="text-center space-y-3">
            <div className="flex justify-center">
              <BrandLogo enableSecretAdminTap={false} heightClass="h-8" />
            </div>
            {adminStatus.usingEnvPassword && (
              <div className="inline-block px-2.5 py-0.5 bg-[#14141B] border border-[#2B2B38] text-[9px] uppercase tracking-[0.22em] text-[#A0A0AC]">
                Environment Active (ADMIN_PASSWORD)
              </div>
            )}
            <h1 className="font-editorial text-2xl font-medium tracking-tight text-white">
              {isClaim ? 'Initialize Admin Account' : 'Admin Sign In'}
            </h1>
            <p className="text-xs text-[#8E8E99] leading-relaxed">
              {isClaim
                ? 'Set your private Admin Gmail and password to manage CRESCENT CLUB® catalog, passcodes, orders, and integrations.'
                : 'Sign in with your Admin Gmail and password to unlock the management console.'}
            </p>
          </div>

          <form onSubmit={handleAuthSubmit} className="space-y-3.5">
            <div className="space-y-1.5">
              <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                ADMIN GMAIL / EMAIL
              </label>
              <input
                type="email"
                required
                autoFocus
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                placeholder="crescentclub012@gmail.com"
                className="w-full bg-black border border-[#26262E] px-3.5 py-3 text-xs text-white focus:border-white focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                {isClaim ? 'NEW ADMIN PASSWORD' : 'ADMIN PASSWORD'}
              </label>
              <input
                type="password"
                required
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full bg-black border border-[#26262E] px-3.5 py-3 text-xs text-white focus:border-white focus:outline-none"
              />
            </div>

            {isClaim && (
              <div className="space-y-1.5">
                <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                  CONFIRM PASSWORD
                </label>
                <input
                  type="password"
                  required
                  value={authConfirm}
                  onChange={(e) => setAuthConfirm(e.target.value)}
                  placeholder="••••••••"
                  className="w-full bg-black border border-[#26262E] px-3.5 py-3 text-xs text-white focus:border-white focus:outline-none"
                />
              </div>
            )}

            {authError && <p className="text-xs text-red-400">{authError}</p>}

            <button
              type="submit"
              disabled={authSubmitting}
              className="w-full flex items-center justify-center gap-2 bg-white text-black hover:bg-[#E5E5E5] py-3 text-xs font-semibold uppercase tracking-[0.2em] transition-colors disabled:opacity-50 cursor-pointer"
            >
              <Lock className="h-3.5 w-3.5" />
              <span>
                {authSubmitting
                  ? 'AUTHENTICATING...'
                  : isClaim
                  ? 'CREATE & ENTER ADMIN'
                  : 'UNLOCK DASHBOARD'}
              </span>
            </button>

            <div className="pt-3 border-t border-[#1E1E26] flex items-center justify-between text-[10px] text-[#888894]">
              {!adminStatus.usingEnvPassword && !adminStatus.hasPassword ? (
                isClaim ? (
                  <button
                    type="button"
                    onClick={() => {
                      setAuthError('');
                      setUserAuthMode('login');
                    }}
                    className="hover:text-white transition-colors underline cursor-pointer"
                  >
                    Already configured? Sign in here
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setAuthError('');
                      setUserAuthMode('claim');
                    }}
                    className="hover:text-white transition-colors underline cursor-pointer"
                  >
                    Need initial setup? Configure Admin
                  </button>
                )
              ) : (
                <span>Protected by server-side Admin authentication</span>
              )}
              <button
                type="button"
                onClick={() => void refreshAdminStatus()}
                className="hover:text-white transition-colors cursor-pointer"
              >
                Refresh
              </button>
            </div>
          </form>

          <IosInstallNotice role="admin" compact />
        </div>

        <div />
      </CrescentBackdrop>
    );
  }

  const currency = state.settings.currency || 'MAD';
  const dispatchTargetCode = selectedDispatchCode || activePasscode;

  return (
    <CrescentBackdrop className="min-h-screen text-white flex flex-col">
      {/* Sticky Admin Header */}
      <header className="no-print sticky top-0 z-30 bg-[#08080B]/95 border-b border-[#22222A]">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <BrandLogo enableSecretAdminTap={false} heightClass="h-6 sm:h-7" />
            <div className="border-l border-[#26262E] pl-3">
              <p className="text-[10px] uppercase tracking-[0.22em] text-white font-semibold">
                ADMIN CONSOLE
              </p>
              {adminStatus.authenticatedEmail && (
                <p className="text-[10px] text-[#888892] truncate max-w-[160px] sm:max-w-none">
                  {adminStatus.authenticatedEmail}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <NotificationCenter
              role="admin"
              onSelectNotification={handleSelectNotification}
            />
            <button
              type="button"
              onClick={() => navigate('/store')}
              className="inline-flex items-center gap-1.5 border border-[#282832] hover:border-white px-3 py-1.5 text-[10px] uppercase tracking-[0.18em] text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Eye className="h-3.5 w-3.5" />
              <span>PREVIEW STORE</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/')}
              className="inline-flex items-center gap-1.5 border border-[#282832] hover:border-white px-3 py-1.5 text-[10px] uppercase tracking-[0.18em] text-[#A0A0AC] hover:text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">GATE</span>
            </button>
            <button
              type="button"
              onClick={() => void logoutAdmin()}
              className="inline-flex items-center gap-1.5 border border-[#282832] hover:border-red-400 px-3 py-1.5 text-[10px] uppercase tracking-[0.18em] text-[#888892] hover:text-red-400 transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">SIGN OUT</span>
            </button>
          </div>
        </div>

        {/* 6 Navigation Tabs */}
        <div className="border-t border-[#18181F] overflow-x-auto">
          <div className="mx-auto max-w-6xl px-4 sm:px-6 flex items-center gap-1 sm:gap-2">
            {[
              { id: 'website_editor' as AdminTab, label: 'WEBSITE EDITOR', icon: Layout },
              { id: 'settings' as AdminTab, label: 'Store & Visuals', icon: Settings },
              { id: 'early_access' as AdminTab, label: 'Early Access & Passwords', icon: KeyRound },
              { id: 'products' as AdminTab, label: 'Products Manager', icon: Package },
              { id: 'preorders' as AdminTab, label: 'PRE-ORDERS', icon: CalendarClock },
              { id: 'orders' as AdminTab, label: 'Orders & Receipts', icon: ShoppingBag },
              { id: 'integrations' as AdminTab, label: 'Integrations & Security', icon: CreditCard },
            ].map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-2 whitespace-nowrap px-3.5 py-3 text-xs border-b-2 transition-colors cursor-pointer ${
                    active
                      ? 'border-white text-white font-medium'
                      : 'border-transparent text-[#888892] hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </header>

      {/* Toast Feedback */}
      {toast && (
        <div className="no-print fixed bottom-5 right-5 z-50 flex items-center gap-2 bg-[#141418] border border-white px-4 py-3 text-xs text-white shadow-xl max-w-md">
          <Check className="h-4 w-4 text-[#C26B6E] shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      {/* Main Content */}
      <main className="no-print flex-1 mx-auto w-full max-w-6xl px-4 sm:px-6 py-8">
        {/* TAB 0: WEBSITE EDITOR */}
        {activeTab === 'website_editor' && (
          <WebsiteEditorPanel
            onShowToast={showToast}
            onJumpToAdminTab={(tab) => setActiveTab(tab)}
          />
        )}

        {/* TAB 1: STORE SETTINGS & 3D / CAMO VISUALS */}
        {activeTab === 'settings' && (
          <form onSubmit={handleSaveSettings} className="space-y-8">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <h1 className="font-editorial text-3xl sm:text-4xl font-medium tracking-tight">
                  Store Settings & Visuals
                </h1>
                <p className="mt-1.5 text-xs text-[#8E8E99]">
                  Control Early Access gate lock, 3D logo animation, Crescent Moon Camo texture, countdown timer, currency, and worldwide shipping.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('website_editor')}
                  className="inline-flex items-center gap-1.5 border border-[#282832] hover:border-white px-3.5 py-2.5 text-[10px] uppercase tracking-[0.18em] text-white cursor-pointer"
                >
                  <Layout className="h-3.5 w-3.5" />
                  <span>OPEN WEBSITE EDITOR</span>
                </button>
                {hasUnsavedSettings ? (
                  <span className="text-[10px] uppercase tracking-[0.18em] text-[#C26B6E]">
                    UNSAVED CHANGES
                  </span>
                ) : settingsSavedFlash ? (
                  <span className="inline-flex items-center gap-1 text-[10px] uppercase tracking-[0.18em] text-emerald-400">
                    <Check className="h-3.5 w-3.5" />
                    SAVED
                  </span>
                ) : null}
                {hasUnsavedSettings && (
                  <button
                    type="button"
                    onClick={handleDiscardSettings}
                    className="border border-[#282832] hover:border-white px-3.5 py-2.5 text-[10px] uppercase tracking-[0.18em] text-[#A0A0AC] hover:text-white cursor-pointer"
                  >
                    DISCARD
                  </button>
                )}
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 bg-white text-black hover:bg-[#E5E5E5] px-5 py-2.5 text-[10px] font-semibold uppercase tracking-[0.18em] transition-colors cursor-pointer"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>SAVE CHANGES</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Store Status & Early Access Gate */}
              <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-5">
                <h2 className="font-editorial text-xl text-white">
                  Store Status & Gate Lock
                </h2>

                <div className="border border-[#1D1D24] bg-black/50 p-3.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-4">
                    <span className="text-xs font-medium uppercase tracking-[0.14em] text-white">
                      Storefront Availability
                    </span>
                    <span className="text-[11px] font-medium uppercase tracking-[0.16em] text-[#A4A4AE]">
                      {state.settings.storeOpen !== false ? 'OPEN' : 'CLOSED'}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#8E8E99]">
                    Opening/closing the storefront, closed-store copy, and Owner contact emails are managed exclusively in the Owner Command App (/owner).
                  </p>
                </div>

                <label className="flex items-center justify-between gap-4 py-2 border-b border-[#1D1D24] cursor-pointer">
                  <div>
                    <p className="text-xs font-medium uppercase tracking-[0.14em]">
                      Lock Storefront (Early Access Mode)
                    </p>
                    <p className="text-[11px] text-[#8E8E99] mt-0.5">
                      Visitors on / must enter an active Early Access password to unlock the 3D boutique & store.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={draftSettings.lockStorefront}
                    onChange={(e) =>
                      setDraftSettings((prev) => ({
                        ...prev,
                        lockStorefront: e.target.checked,
                      }))
                    }
                    className="h-4 w-4 accent-white shrink-0"
                  />
                </label>

                <label className="flex items-center justify-between gap-4 py-2 border-b border-[#1D1D24] cursor-pointer">
                  <div>
                    <p className="text-xs font-medium uppercase tracking-[0.14em]">
                      Show Early Access Request Form
                    </p>
                    <p className="text-[11px] text-[#8E8E99] mt-0.5">
                      Allow visitors on / to request Early Access via Email or International Phone.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={draftSettings.showEarlyAccessForm}
                    onChange={(e) =>
                      setDraftSettings((prev) => ({
                        ...prev,
                        showEarlyAccessForm: e.target.checked,
                      }))
                    }
                    className="h-4 w-4 accent-white shrink-0"
                  />
                </label>

                <div className="flex items-center justify-between bg-black border border-[#1E1E24] px-3.5 py-2.5">
                  <div>
                    <p className="text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                      CURRENT ACTIVE PASSCODE
                    </p>
                    <p className="text-xs font-semibold tracking-[0.18em] text-white mt-0.5">
                      {activePasscode}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('early_access')}
                    className="text-[10px] uppercase tracking-[0.16em] text-[#C26B6E] underline cursor-pointer"
                  >
                    Manage Passcodes →
                  </button>
                </div>
              </section>

              {/* 3D & Industrial Concrete Visual Controls */}
              <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-5">
                <h2 className="font-editorial text-xl text-white">
                  3D Boutique & Industrial Atmosphere
                </h2>

                <label className="flex items-center justify-between gap-4 py-2 border-b border-[#1D1D24] cursor-pointer">
                  <div>
                    <p className="text-xs font-medium uppercase tracking-[0.14em]">
                      Show 3D Logo on Homepage
                    </p>
                    <p className="text-[11px] text-[#8E8E99] mt-0.5">
                      Render the extruded metallic CRESCENT logo on the homepage gate.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={draftSettings.show3DHomeLogo !== false}
                    onChange={(e) =>
                      setDraftSettings((prev) => ({
                        ...prev,
                        show3DHomeLogo: e.target.checked,
                      }))
                    }
                    className="h-4 w-4 accent-white shrink-0"
                  />
                </label>

                <label className="flex items-center justify-between gap-4 py-2 border-b border-[#1D1D24] cursor-pointer">
                  <div>
                    <p className="text-xs font-medium uppercase tracking-[0.14em]">
                      Rotate 3D Logo Continuously
                    </p>
                    <p className="text-[11px] text-[#8E8E99] mt-0.5">
                      Smooth vertical-axis rotation around the logo's center.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={draftSettings.animate3DHomeLogo !== false}
                    onChange={(e) =>
                      setDraftSettings((prev) => ({
                        ...prev,
                        animate3DHomeLogo: e.target.checked,
                      }))
                    }
                    className="h-4 w-4 accent-white shrink-0"
                  />
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                      3D LOGO ROTATION SPEED
                    </label>
                    <select
                      value={draftSettings.homeLogoRotationSpeed || 'normal'}
                      onChange={(e) =>
                        setDraftSettings((prev) => ({
                          ...prev,
                          homeLogoRotationSpeed: e.target.value as
                            | 'slow'
                            | 'normal'
                            | 'editorial',
                        }))
                      }
                      className="w-full bg-black border border-[#26262E] px-3.5 py-2.5 text-xs text-white focus:border-white focus:outline-none"
                    >
                      <option value="slow">Slow</option>
                      <option value="normal">Normal</option>
                      <option value="editorial">Editorial Showcase</option>
                    </select>
                  </div>

                  <label className="flex items-center justify-between gap-3 border border-[#1E1E24] bg-black px-3.5 py-2.5 cursor-pointer">
                    <span className="text-[10px] uppercase tracking-[0.16em] text-white">
                      3D BOUTIQUE INTRO
                    </span>
                    <input
                      type="checkbox"
                      checked={draftSettings.showBoutiqueIntro !== false}
                      onChange={(e) =>
                        setDraftSettings((prev) => ({
                          ...prev,
                          showBoutiqueIntro: e.target.checked,
                        }))
                      }
                      className="h-4 w-4 accent-white"
                    />
                  </label>
                </div>

                <label className="flex items-center justify-between gap-4 py-2 border-b border-[#1D1D24] cursor-pointer">
                  <div>
                    <p className="text-xs font-medium uppercase tracking-[0.14em]">
                      Dark Industrial Concrete Background
                    </p>
                    <p className="text-[11px] text-[#8E8E99] mt-0.5">
                      Apply the rough distressed black concrete texture across all storefront pages.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={draftSettings.showCamoBackground !== false}
                    onChange={(e) =>
                      setDraftSettings((prev) => ({
                        ...prev,
                        showCamoBackground: e.target.checked,
                      }))
                    }
                    className="h-4 w-4 accent-white shrink-0"
                  />
                </label>

                <div className="space-y-1.5">
                  <div className="flex justify-between text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                    <span>CONCRETE TEXTURE INTENSITY</span>
                    <span className="text-white tabular-nums">
                      {Math.round((draftSettings.camoIntensity ?? 0.9) * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.3}
                    max={1}
                    step={0.05}
                    value={draftSettings.camoIntensity ?? 0.9}
                    onChange={(e) =>
                      setDraftSettings((prev) => ({
                        ...prev,
                        camoIntensity: Number(e.target.value),
                      }))
                    }
                    className="w-full accent-white cursor-pointer"
                  />
                </div>
              </section>

              {/* Brand Identity, Emails & Logo */}
              <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-4">
                <h2 className="font-editorial text-xl text-white">
                  Brand Identity & Emails
                </h2>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                      BRAND NAME
                    </label>
                    <input
                      type="text"
                      value={draftSettings.brandName}
                      onChange={(e) =>
                        setDraftSettings((prev) => ({ ...prev, brandName: e.target.value }))
                      }
                      className="w-full bg-black border border-[#26262E] px-3.5 py-2.5 text-xs text-white focus:border-white focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                      BRAND TAGLINE
                    </label>
                    <input
                      type="text"
                      value={draftSettings.brandTagline}
                      onChange={(e) =>
                        setDraftSettings((prev) => ({ ...prev, brandTagline: e.target.value }))
                      }
                      className="w-full bg-black border border-[#26262E] px-3.5 py-2.5 text-xs text-white focus:border-white focus:outline-none"
                    />
                  </div>
                </div>


                <div className="space-y-1.5">
                  <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                    ANNOUNCEMENT BAR TEXT (BLANK = HIDDEN)
                  </label>
                  <input
                    type="text"
                    value={draftSettings.announcementText}
                    onChange={(e) =>
                      setDraftSettings((prev) => ({
                        ...prev,
                        announcementText: e.target.value,
                      }))
                    }
                    placeholder="e.g. DROP 01 LIVE — WORLDWIDE EXPRESS COURIER"
                    className="w-full bg-black border border-[#26262E] px-3.5 py-2.5 text-xs text-white placeholder:text-[#555562] focus:border-white focus:outline-none"
                  />
                </div>

                <div className="space-y-2">
                  <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                    BRAND LOGO URL OR UPLOAD
                  </label>
                  <div className="flex items-center gap-3">
                    <div className="h-12 w-24 shrink-0 bg-black border border-[#22222A] flex items-center justify-center p-2">
                      <img
                        src={draftSettings.brandLogoUrl || DEFAULT_BRAND_LOGO_URL}
                        alt={draftSettings.brandName}
                        className="h-7 w-auto object-contain"
                      />
                    </div>
                    <input
                      type="text"
                      value={draftSettings.brandLogoUrl}
                      onChange={(e) =>
                        setDraftSettings((prev) => ({
                          ...prev,
                          brandLogoUrl: e.target.value,
                        }))
                      }
                      className="flex-1 bg-black border border-[#26262E] px-3 py-2 text-xs text-white focus:border-white focus:outline-none"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <label className="inline-flex items-center gap-1.5 border border-[#282832] hover:border-white px-3 py-1.5 text-[10px] uppercase tracking-[0.18em] cursor-pointer">
                      <Upload className="h-3.5 w-3.5" />
                      <span>{uploadingImage ? 'UPLOADING...' : 'UPLOAD LOGO'}</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={handleLogoUpload}
                        className="hidden"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setDraftSettings((prev) => ({
                          ...prev,
                          brandLogoUrl: DEFAULT_BRAND_LOGO_URL,
                        }))
                      }
                      className="inline-flex items-center gap-1.5 border border-[#282832] hover:border-white px-3 py-1.5 text-[10px] uppercase tracking-[0.18em] text-[#A0A0AC] hover:text-white cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>RESTORE CRESCENT LOGO</span>
                    </button>
                  </div>
                </div>
              </section>

              {/* Countdown, Currency & Worldwide Shipping */}
              <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-5">
                <h2 className="font-editorial text-xl text-white">
                  Countdown, Currency & Shipping
                </h2>

                <label className="flex items-center justify-between gap-4 py-2 border-b border-[#1D1D24] cursor-pointer">
                  <div>
                    <p className="text-xs font-medium uppercase tracking-[0.14em]">
                      Show Drop Countdown Timer
                    </p>
                    <p className="text-[11px] text-[#8E8E99] mt-0.5">
                      Display live countdown on the gate and closed pages.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={draftSettings.showCountdown}
                    onChange={(e) =>
                      setDraftSettings((prev) => ({
                        ...prev,
                        showCountdown: e.target.checked,
                      }))
                    }
                    className="h-4 w-4 accent-white shrink-0"
                  />
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                      TARGET DROP DATE & TIME
                    </label>
                    <input
                      type="datetime-local"
                      value={draftSettings.countdownTargetIso.slice(0, 16)}
                      onChange={(e) =>
                        setDraftSettings((prev) => ({
                          ...prev,
                          countdownTargetIso: e.target.value,
                        }))
                      }
                      className="w-full bg-black border border-[#26262E] px-3.5 py-2.5 text-xs text-white focus:border-white focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                      TIMEZONE
                    </label>
                    <select
                      value={draftSettings.countdownTimezone}
                      onChange={(e) =>
                        setDraftSettings((prev) => ({
                          ...prev,
                          countdownTimezone: e.target.value,
                        }))
                      }
                      className="w-full bg-black border border-[#26262E] px-3.5 py-2.5 text-xs text-white focus:border-white focus:outline-none"
                    >
                      <option value="Morocco/Casablanca">Morocco/Casablanca</option>
                      <option value="Africa/Casablanca">Africa/Casablanca</option>
                      <option value="Europe/Paris">Europe/Paris</option>
                      <option value="Europe/London">Europe/London</option>
                      <option value="America/New_York">America/New_York</option>
                      <option value="UTC">UTC</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-[#1D1D24]">
                  <div className="space-y-1.5">
                    <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                      CURRENCY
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
                      placeholder="MAD"
                      className="w-full bg-black border border-[#26262E] px-3 py-2.5 text-xs text-white uppercase focus:border-white focus:outline-none"
                    />
                  </div>
                  <div className="bg-black border border-emerald-500/30 px-4 py-3 flex flex-col justify-center">
                    <p className="text-[10px] uppercase tracking-[0.2em] text-emerald-400 font-semibold">
                      WORLDWIDE SHIPPING POLICY
                    </p>
                    <p className="text-xs text-white mt-0.5">
                      FREE WORLDWIDE SHIPPING (0 {draftSettings.currency || currency})
                    </p>
                  </div>
                </div>
              </section>
            </div>

            <StorefrontFeatureSettingsPanel
              draftSettings={draftSettings}
              setDraftSettings={setDraftSettings}
              products={state.products}
            />

            <div className="flex flex-wrap items-center justify-between gap-4 bg-[#09090C]/92 border border-[#22222A] px-6 py-4">
              <p className="text-[11px] text-[#8E8E99]">
                {hasUnsavedSettings
                  ? 'You have unsaved Store & Visual changes.'
                  : 'All store settings are saved.'}
              </p>
              <div className="flex items-center gap-3">
                {hasUnsavedSettings && (
                  <button
                    type="button"
                    onClick={handleDiscardSettings}
                    className="border border-[#282832] hover:border-white px-4 py-2.5 text-[10px] uppercase tracking-[0.18em] text-[#A0A0AC] hover:text-white cursor-pointer"
                  >
                    DISCARD
                  </button>
                )}
                <button
                  type="submit"
                  className="inline-flex items-center gap-2 bg-white text-black hover:bg-[#E5E5E5] px-6 py-2.5 text-[10px] font-semibold uppercase tracking-[0.18em] transition-colors cursor-pointer"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>SAVE CHANGES</span>
                </button>
              </div>
            </div>
          </form>
        )}

        {/* TAB 2: EARLY ACCESS PASSWORDS & SUBSCRIBER REQUESTS */}
        {activeTab === 'early_access' && (
          <div className="space-y-8">
            <div>
              <h1 className="font-editorial text-3xl sm:text-4xl font-medium tracking-tight">
                Early Access & Passwords
              </h1>
              <p className="mt-1.5 text-xs text-[#8E8E99]">
                Generate secure random or custom Early Access passwords, control active status & expirations, review global Email/Phone requests, and dispatch codes via Resend.
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Password Manager */}
              <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1D1D24] pb-4">
                  <div>
                    <h2 className="font-editorial text-xl text-white">
                      Early Access Passcodes ({state.accessPasswords.length})
                    </h2>
                    <p className="text-[11px] text-[#8E8E99]">
                      Separate from Admin & Owner logins. Customers use these at /.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      void (async () => {
                        const res = await createAccessPassword({
                          label: `Drop Access #${state.accessPasswords.length + 1}`,
                        });
                        if (res.ok && res.password) {
                          showToast(`Generated passcode: ${res.password.code}`);
                        } else if (res.error) {
                          showToast(res.error);
                        }
                      })();
                    }}
                    className="inline-flex items-center gap-1.5 bg-white text-black hover:bg-[#E5E5E5] px-3.5 py-2 text-[10px] font-semibold uppercase tracking-[0.16em] cursor-pointer"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>GENERATE RANDOM PASS</span>
                  </button>
                </div>

                {/* Create Custom Passcode Form */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void (async () => {
                      const res = await createAccessPassword({
                        customCode: customPassCode,
                        label: customPassLabel || 'Custom Drop Pass',
                        expiresAt: customPassExpiry || undefined,
                      });
                      if (!res.ok) {
                        showToast(res.error || 'Could not create passcode.');
                      } else if (res.password) {
                        setCustomPassCode('');
                        setCustomPassLabel('');
                        setCustomPassExpiry('');
                        showToast(`Created passcode: ${res.password.code}`);
                      }
                    })();
                  }}
                  className="bg-black border border-[#1E1E24] p-4 space-y-3"
                >
                  <p className="text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                    CREATE CUSTOM PASSCODE (LEAVE CODE BLANK FOR RANDOM)
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      value={customPassCode}
                      onChange={(e) => setCustomPassCode(e.target.value.toUpperCase())}
                      placeholder="e.g. CRESCENT-VIP"
                      className="bg-[#09090C] border border-[#26262E] px-3 py-2 text-xs text-white uppercase tracking-[0.14em] focus:border-white focus:outline-none"
                    />
                    <input
                      type="text"
                      value={customPassLabel}
                      onChange={(e) => setCustomPassLabel(e.target.value)}
                      placeholder="Label (e.g. Paris VIP)"
                      className="bg-[#09090C] border border-[#26262E] px-3 py-2 text-xs text-white focus:border-white focus:outline-none"
                    />
                  </div>
                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <input
                      type="datetime-local"
                      value={customPassExpiry}
                      onChange={(e) => setCustomPassExpiry(e.target.value)}
                      aria-label="Optional expiration date"
                      className="flex-1 bg-[#09090C] border border-[#26262E] px-3 py-2 text-xs text-white focus:border-white focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="inline-flex items-center justify-center gap-1.5 border border-white px-4 py-2 text-[10px] uppercase tracking-[0.18em] text-white hover:bg-white hover:text-black transition-colors cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>CREATE PASSCODE</span>
                    </button>
                  </div>
                </form>

                {/* Passcodes List */}
                <div className="space-y-2.5 max-h-[460px] overflow-y-auto pr-1">
                  {state.accessPasswords.map((pw) => {
                    const isExpired = Boolean(
                      pw.expiresAt && Date.parse(pw.expiresAt) <= Date.now()
                    );
                    const isHealthyActive = pw.active && !isExpired;
                    return (
                      <div
                        key={pw.id}
                        className="bg-black border border-[#1E1E24] p-4 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-semibold tracking-[0.2em] text-white">
                                {pw.code}
                              </span>
                              <span
                                className={`px-2 py-0.5 text-[9px] uppercase tracking-[0.16em] border ${
                                  isHealthyActive
                                    ? 'border-emerald-500/40 text-emerald-400'
                                    : isExpired
                                    ? 'border-red-500/40 text-red-400'
                                    : 'border-[#33333E] text-[#8E8E99]'
                                }`}
                              >
                                {isExpired ? 'EXPIRED' : pw.active ? 'ACTIVE' : 'DISABLED'}
                              </span>
                            </div>
                            <p className="text-[11px] text-[#8E8E99] mt-0.5">
                              {pw.label} • Used {pw.usageCount}×
                              {pw.expiresAt
                                ? ` • Expires ${new Date(pw.expiresAt).toLocaleString()}`
                                : ''}
                            </p>
                          </div>

                          <button
                            type="button"
                            onClick={() => void handleCopyCode(pw.id, pw.code)}
                            className="inline-flex items-center gap-1 border border-[#282832] hover:border-white px-2.5 py-1.5 text-[10px] uppercase tracking-[0.16em] text-white cursor-pointer"
                          >
                            {copiedCodeId === pw.id ? (
                              <Check className="h-3 w-3 text-emerald-400" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            <span>{copiedCodeId === pw.id ? 'COPIED' : 'COPY'}</span>
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-[#16161C]">
                          <button
                            type="button"
                            onClick={() => {
                              void (async () => {
                                const res = await toggleAccessPassword(pw.id);
                                if (!res.ok && res.error) showToast(res.error);
                              })();
                            }}
                            className="border border-[#282832] hover:border-white px-2.5 py-1 text-[10px] uppercase tracking-[0.14em] text-[#D4D4DC] cursor-pointer"
                          >
                            {pw.active ? 'DEACTIVATE' : 'ACTIVATE'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              void (async () => {
                                const updated = await regenerateAccessPassword(pw.id);
                                if (updated) {
                                  showToast(`Regenerated code: ${updated.code}`);
                                } else {
                                  showToast('Could not regenerate passcode.');
                                }
                              })();
                            }}
                            className="inline-flex items-center gap-1 border border-[#282832] hover:border-white px-2.5 py-1 text-[10px] uppercase tracking-[0.14em] text-[#D4D4DC] cursor-pointer"
                          >
                            <RefreshCw className="h-3 w-3" />
                            <span>REGENERATE</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              void (async () => {
                                const res = await deleteAccessPassword(pw.id);
                                if (!res.ok) {
                                  showToast(res.error || 'Could not delete passcode.');
                                  return;
                                }
                                showToast('Passcode deleted.');
                              })();
                            }}
                            className="ml-auto border border-[#282832] hover:border-red-400 p-1.5 text-[#888892] hover:text-red-400 cursor-pointer"
                            aria-label="Delete passcode"
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* Early Access Requests */}
              <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#1D1D24]">
                  <div>
                    <h2 className="font-editorial text-xl text-white">
                      Early Access Requests ({state.subscribers.length})
                    </h2>
                    <p className="text-[11px] text-[#8E8E99]">
                      Requests stay pending until approved. Approving an email request automatically ensures an active passcode and sends it via Resend without duplicates.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={batchSending || state.subscribers.length === 0}
                      onClick={async () => {
                        setBatchSending(true);
                        const res = await sendCodeToAllEmailSubscribers(dispatchTargetCode);
                        setBatchSending(false);
                        showToast(
                          res.sentCount > 0
                            ? `Dispatched ${dispatchTargetCode} to ${res.sentCount} email subscriber(s)${res.skippedAlreadySent ? ` (${res.skippedAlreadySent} already delivered skipped)` : ''}.`
                            : res.lastNote
                        );
                      }}
                      className="inline-flex items-center gap-1.5 bg-white text-black hover:bg-[#E5E5E5] px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] disabled:opacity-50 cursor-pointer"
                    >
                      <Mail className="h-3 w-3" />
                      <span>{batchSending ? 'SENDING...' : 'SEND TO APPROVED EMAILS'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleExportSubscribersCsv}
                      disabled={state.subscribers.length === 0}
                      className="inline-flex items-center gap-1.5 border border-[#282832] hover:border-white px-3 py-1.5 text-[10px] uppercase tracking-[0.14em] disabled:opacity-40 cursor-pointer"
                    >
                      <Download className="h-3 w-3" />
                      <span>CSV</span>
                    </button>
                  </div>
                </div>

                {/* Dispatch code selector + honest SMS note */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2 bg-black border border-[#1E1E24] px-3 py-2">
                    <span className="text-[10px] uppercase tracking-[0.16em] text-[#888892]">
                      CODE TO DISPATCH:
                    </span>
                    <select
                      value={dispatchTargetCode}
                      onChange={(e) => setSelectedDispatchCode(e.target.value)}
                      className="flex-1 bg-[#09090C] border border-[#26262E] px-2.5 py-1 text-xs text-white focus:outline-none"
                    >
                      {(activePasscodesList.length > 0
                        ? activePasscodesList
                        : state.accessPasswords
                      ).map((p) => (
                        <option key={p.id} value={p.code}>
                          {p.code} — {p.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {!secretStatus?.smsProviderConfigured && (
                    <div className="flex items-start gap-2 bg-[#140B0C] border border-[#3B2123] px-3 py-2 text-[11px] text-[#D49A9C]">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                      <span>
                        Email delivery uses Resend. Automated SMS delivery is not configured (no SMS gateway secret set); international phone requests are queued here for manual WhatsApp/SMS outreach.
                      </span>
                    </div>
                  )}
                </div>

                {state.subscribers.length === 0 ? (
                  <p className="py-10 text-center text-xs text-[#7E7E8A]">
                    No Early Access registrations yet. Visitors submitting the homepage form appear here.
                  </p>
                ) : (
                  <div className="space-y-2.5 max-h-[460px] overflow-y-auto pr-1">
                    {state.subscribers.map((sub) => {
                      const flag = sub.countryCode
                        ? getCountryByCode(sub.countryCode).flag
                        : '';
                      return (
                        <div
                          key={sub.id}
                          className="bg-black border border-[#1E1E24] p-3.5 space-y-2.5"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="text-xs font-medium text-white truncate">
                                  {flag ? `${flag} ` : ''}
                                  {sub.contact}
                                </p>
                                <span
                                  className={`px-2 py-0.5 text-[9px] uppercase tracking-[0.14em] border ${
                                    sub.status === 'approved'
                                      ? 'border-emerald-500/40 text-emerald-400'
                                      : sub.status === 'rejected'
                                      ? 'border-red-500/40 text-red-400'
                                      : 'border-[#C26B6E]/40 text-[#C26B6E]'
                                  }`}
                                >
                                  {sub.status}
                                </span>
                                {sub.type === 'email' && (
                                  <span
                                    className={`px-2 py-0.5 text-[9px] uppercase tracking-[0.14em] border ${
                                      sub.emailStatus === 'sent'
                                        ? 'border-emerald-500/40 text-emerald-400'
                                        : sub.emailStatus === 'failed'
                                        ? 'border-red-500/50 bg-red-950/30 text-red-300'
                                        : 'border-[#282832] text-[#8E8E99]'
                                    }`}
                                  >
                                    {sub.emailStatus === 'sent'
                                      ? `EMAIL SENT${sub.sentCode ? ` (${sub.sentCode})` : ''}`
                                      : sub.emailStatus === 'failed'
                                      ? 'EMAIL FAILED'
                                      : 'EMAIL PENDING'}
                                  </span>
                                )}
                              </div>
                              <p className="text-[10px] uppercase tracking-[0.14em] text-[#888892]">
                                {sub.type}
                                {sub.countryName ? ` (${sub.countryName})` : ''} •{' '}
                                {new Date(sub.createdAt).toLocaleString()}
                              </p>
                              {sub.resendMessage && (
                                <p
                                  className={`text-[11px] ${
                                    sub.emailStatus === 'failed'
                                      ? 'text-red-400'
                                      : sub.emailStatus === 'sent'
                                      ? 'text-emerald-400'
                                      : 'text-[#A0A0AC]'
                                  }`}
                                >
                                  {sub.resendMessage}
                                </p>
                              )}
                            </div>

                            <button
                              type="button"
                              onClick={() => {
                                void (async () => {
                                  const res = await deleteSubscriber(sub.id);
                                  if (!res.ok) {
                                    showToast(res.error || 'Could not remove request.');
                                    return;
                                  }
                                  showToast('Request deleted.');
                                })();
                              }}
                              aria-label="Delete request"
                              className="p-1.5 text-[#7E7E8A] hover:text-red-400 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#16161C]">
                            <button
                              type="button"
                              disabled={approvingSubId === sub.id || sendingSubId === sub.id}
                              onClick={() => {
                                void (async () => {
                                  setApprovingSubId(sub.id);
                                  const res = await setSubscriberStatus(
                                    sub.id,
                                    'approved',
                                    dispatchTargetCode
                                  );
                                  setApprovingSubId(null);
                                  if (!res.ok) {
                                    showToast(res.error || 'Could not approve request.');
                                    return;
                                  }
                                  if (res.message) showToast(res.message);
                                })();
                              }}
                              className={`px-2.5 py-1 text-[10px] uppercase tracking-[0.14em] border cursor-pointer disabled:opacity-50 ${
                                sub.status === 'approved'
                                  ? 'bg-emerald-500/20 border-emerald-500 text-emerald-300'
                                  : 'border-[#282832] text-[#A0A0AC] hover:text-white'
                              }`}
                            >
                              {approvingSubId === sub.id ? 'APPROVING...' : 'APPROVE'}
                            </button>
                            <button
                              type="button"
                              disabled={approvingSubId === sub.id || sendingSubId === sub.id}
                              onClick={() => {
                                void (async () => {
                                  const res = await setSubscriberStatus(sub.id, 'rejected');
                                  if (!res.ok && res.error) showToast(res.error);
                                  else if (res.message) showToast(res.message);
                                })();
                              }}
                              className={`px-2.5 py-1 text-[10px] uppercase tracking-[0.14em] border cursor-pointer disabled:opacity-50 ${
                                sub.status === 'rejected'
                                  ? 'bg-red-500/20 border-red-500 text-red-300'
                                  : 'border-[#282832] text-[#A0A0AC] hover:text-white'
                              }`}
                            >
                              REJECT
                            </button>

                            {sub.type === 'email' && (
                              <button
                                type="button"
                                disabled={sendingSubId === sub.id || approvingSubId === sub.id}
                                onClick={async () => {
                                  setSendingSubId(sub.id);
                                  const res = await sendCodeToSubscriber(
                                    sub.id,
                                    dispatchTargetCode
                                  );
                                  setSendingSubId(null);
                                  showToast(res.message);
                                }}
                                className={`ml-auto inline-flex items-center gap-1.5 border px-3 py-1 text-[10px] uppercase tracking-[0.14em] cursor-pointer disabled:opacity-50 ${
                                  sub.emailStatus === 'failed'
                                    ? 'border-[#B85C5F] bg-[#8A3B3E]/20 text-[#DFB2B4] hover:border-white hover:text-white'
                                    : 'border-white/60 hover:border-white text-white'
                                }`}
                              >
                                <Send className="h-3 w-3" />
                                <span>
                                  {sendingSubId === sub.id
                                    ? 'SENDING...'
                                    : sub.emailStatus === 'failed'
                                    ? 'RETRY EMAIL'
                                    : sub.codeSent
                                    ? 'RESEND PASSCODE'
                                    : 'SEND PASSCODE'}
                                </span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>

            <EarlyAccessSchedulerPanel
              settings={state.settings}
              integrations={state.integrations}
              accessPasswords={state.accessPasswords}
              subscribers={state.subscribers}
              activePasscode={dispatchTargetCode}
              onSyncResults={syncScheduleResults}
              onToast={showToast}
            />
          </div>
        )}

        {/* TAB 3: PRODUCTS MANAGER */}
        {activeTab === 'products' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <h1 className="font-editorial text-3xl sm:text-4xl font-medium tracking-tight">
                  Products Manager
                </h1>
                <p className="mt-1.5 text-xs text-[#8E8E99]">
                  Manage drops, inventory stock (0 marks Sold out, ≤3 triggers Low Stock), Front & Back studio photography, and sale pricing.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    void (async () => {
                      const res = await resetDemoCatalog();
                      if (!res.ok) {
                        showToast(res.error || 'Could not restore defaults.');
                        return;
                      }
                      showToast('Restored default 11 streetwear products.');
                    })();
                  }}
                  className="inline-flex items-center gap-1.5 border border-[#282832] hover:border-white px-3.5 py-2.5 text-[10px] uppercase tracking-[0.18em] text-[#A0A0AC] hover:text-white cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>RESTORE DEFAULTS</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPreviewPhotoIndex(0);
                    setExtraGalleryUrl('');
                    setUploadError('');
                    setUploadProgress(null);
                    setEditingProduct(createEmptyProduct());
                  }}
                  className="inline-flex items-center gap-2 bg-white text-black hover:bg-[#E5E5E5] px-4 py-2.5 text-[11px] font-semibold uppercase tracking-[0.18em] cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>ADD PRODUCT</span>
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-4 bg-[#09090C]/92 border border-[#22222A] px-4 py-2.5">
              <input
                type="text"
                value={productQuery}
                onChange={(e) => setProductQuery(e.target.value)}
                placeholder="Filter catalog by title or category..."
                className="flex-1 bg-transparent text-xs text-white placeholder:text-[#666672] focus:outline-none"
              />
              <span className="text-[11px] text-[#888892] tabular-nums">
                {filteredProducts.length} items
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredProducts.map((product) => {
                const isSoldOut = product.stock <= 0;
                const isLow = product.stock > 0 && product.stock <= 3;
                const isSale =
                  product.onSale && product.salePrice > 0 && product.oldPrice > product.salePrice;
                return (
                  <div
                    key={product.id}
                    className="bg-[#09090C]/92 border border-[#22222A] p-4 flex flex-col justify-between space-y-4"
                  >
                    <div className="flex gap-3.5">
                      <div className="relative h-20 w-20 shrink-0 bg-black border border-[#1E1E24] p-1">
                        <img
                          src={product.imageUrl}
                          alt={product.title}
                          className="h-full w-full object-contain"
                        />
                      </div>
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                          {product.category}
                          {(() => {
                            const photoCount = Array.from(
                              new Set(
                                [
                                  product.imageUrl,
                                  ...(product.backImageUrl ? [product.backImageUrl] : []),
                                  ...(product.gallery || []),
                                ].filter(Boolean)
                              )
                            ).length;
                            return photoCount > 1 ? ` • ${photoCount} PHOTOS` : '';
                          })()}
                        </p>
                        <h3 className="text-xs font-semibold uppercase tracking-[0.1em] text-white line-clamp-2">
                          {product.title}
                        </h3>
                        <div className="flex items-center gap-2 text-xs tabular-nums">
                          {isSale ? (
                            <>
                              <span className="text-[#888892] line-through">
                                {formatMoney(product.oldPrice, currency)}
                              </span>
                              <span className="text-white font-semibold">
                                {formatMoney(product.salePrice, currency)}
                              </span>
                            </>
                          ) : (
                            <span className="text-[#D4D4DC]">
                              {formatMoney(getEffectivePrice(product), currency)}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-[10px] uppercase tracking-[0.14em] text-[#888892]">
                            STOCK:{' '}
                            <span
                              className={
                                isSoldOut
                                  ? 'text-red-400'
                                  : isLow
                                  ? 'text-[#C26B6E]'
                                  : 'text-white'
                              }
                            >
                              {isSoldOut
                                ? '0 (SOLD OUT)'
                                : isLow
                                ? `${product.stock} (LOW STOCK)`
                                : product.stock}
                            </span>
                          </p>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {product.preOrder?.enabled && (
                              <span className="px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.14em] bg-white text-black">
                                PRE-ORDER
                              </span>
                            )}
                            <span
                              className={`px-1.5 py-0.5 text-[9px] uppercase tracking-[0.14em] border ${
                                product.active !== false
                                  ? 'border-emerald-500/40 text-emerald-400'
                                  : 'border-[#33333E] text-[#888892]'
                              }`}
                            >
                              {product.active !== false ? 'STORE + 3D' : 'HIDDEN'}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#1A1A22]">
                      <button
                        type="button"
                        onClick={() => {
                          setPreviewPhotoIndex(0);
                          setExtraGalleryUrl('');
                          setUploadError('');
                          setUploadProgress(null);
                          setEditingProduct({ ...product });
                        }}
                        className="flex-1 border border-[#282832] hover:border-white py-2 text-[10px] uppercase tracking-[0.18em] text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        EDIT
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void (async () => {
                            const nextActive = product.active === false;
                            const res = await upsertProduct({
                              ...product,
                              active: nextActive,
                            });
                            if (!res.ok) {
                              showToast(res.error || 'Could not update visibility.');
                              return;
                            }
                            showToast(
                              nextActive
                                ? 'Product active on storefront & 3D showroom.'
                                : 'Product hidden from storefront & 3D showroom.'
                            );
                          })();
                        }}
                        className={`border px-2.5 py-2 text-[10px] uppercase tracking-[0.14em] cursor-pointer whitespace-nowrap shrink-0 ${
                          product.active !== false
                            ? 'border-emerald-500/40 text-emerald-300 hover:border-emerald-400'
                            : 'border-[#282832] text-[#888892] hover:border-white hover:text-white'
                        }`}
                      >
                        {product.active !== false ? 'ACTIVE' : 'HIDDEN'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void (async () => {
                            const res = await upsertProduct({
                              ...product,
                              stock: product.stock > 0 ? 0 : 10,
                            });
                            if (!res.ok) {
                              showToast(res.error || 'Could not update stock.');
                            }
                          })();
                        }}
                        className="border border-[#282832] hover:border-white px-3 py-2 text-[10px] uppercase tracking-[0.14em] text-[#A0A0AC] hover:text-white cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {product.stock > 0 ? 'SET SOLD OUT' : 'RESTOCK'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void (async () => {
                            const res = await deleteProduct(product.id);
                            if (!res.ok) {
                              showToast(res.error || 'Could not delete product from database.');
                              return;
                            }
                            showToast('Product permanently deleted.');
                          })();
                        }}
                        aria-label="Delete product"
                        className="border border-[#282832] hover:border-red-400 p-2 text-[#888892] hover:text-red-400 cursor-pointer shrink-0"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 4: ORDERS & RECEIPTS */}
        {activeTab === 'orders' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <h1 className="font-editorial text-3xl sm:text-4xl font-medium tracking-tight">
                  Orders & Receipts
                </h1>
                <p className="mt-1.5 text-xs text-[#8E8E99]">
                  Verify NardoPay payments, inspect international shipping addresses, resend Resend receipt emails, and print official receipts or batch packing lists.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={filteredOrders.length === 0}
                  onClick={() => setShowShippingSummary(true)}
                  className="inline-flex items-center gap-1.5 border border-white px-3.5 py-2 text-[10px] uppercase tracking-[0.18em] text-white hover:bg-white hover:text-black transition-colors disabled:opacity-40 cursor-pointer"
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>PRINT SHIPPING SUMMARY</span>
                </button>
                <div className="bg-[#09090C]/92 border border-[#22222A] px-4 py-2 text-right">
                  <p className="text-[9px] uppercase tracking-[0.2em] text-[#888892]">
                    ORDERS REVENUE
                  </p>
                  <p className="text-sm font-semibold tabular-nums text-white">
                    {formatMoney(totalRevenue, currency)}
                  </p>
                </div>
              </div>
            </div>

            {/* Search & Filter */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 bg-[#09090C]/92 border border-[#22222A] p-4">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#7A7A86]" />
                <input
                  type="text"
                  value={orderSearch}
                  onChange={(e) => setOrderSearch(e.target.value)}
                  placeholder="Search by order #, customer name, email, phone, or country..."
                  className="w-full bg-black border border-[#26262E] pl-9 pr-3 py-2 text-xs text-white placeholder:text-[#60606B] focus:border-white focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap gap-2">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'pending_verification', label: 'Pending NardoPay' },
                    { id: 'whatsapp_order', label: 'WhatsApp Order' },
                    { id: 'verified_paid', label: 'Verified Paid' },
                    { id: 'confirmed', label: 'Confirmed' },
                    { id: 'cancelled', label: 'Cancelled' },
                    { id: 'receipt_failed', label: 'Email Errors' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setOrderFilter(f.id)}
                    className={`px-3 py-2 text-[10px] uppercase tracking-[0.16em] border cursor-pointer whitespace-nowrap shrink-0 ${
                      orderFilter === f.id
                        ? 'bg-white text-black border-white font-semibold'
                        : 'bg-black text-[#8E8E99] border-[#26262E] hover:text-white'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredOrders.length === 0 ? (
              <div className="bg-[#09090C]/92 border border-[#22222A] py-16 text-center text-xs text-[#7E7E8A]">
                No orders matching your filter yet.
              </div>
            ) : (
              <div className="space-y-4">
                {filteredOrders.map((order) => {
                  const isPaid = order.paymentStatus === 'verified_paid';
                  return (
                    <div
                      key={order.id}
                      className="bg-[#09090C]/92 border border-[#22222A] p-5 space-y-4"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-semibold uppercase tracking-[0.16em] text-white tabular-nums">
                              {order.orderNumber}
                            </span>
                            {order.isPreOrder && (
                              <span className="bg-white text-black px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-[0.16em]">
                                PRE-ORDER
                              </span>
                            )}
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 text-[9px] uppercase tracking-[0.16em] border ${
                                isPaid
                                  ? 'border-emerald-500/40 text-emerald-400'
                                  : order.paymentStatus === 'payment_rejected' ||
                                    order.paymentStatus === 'failed'
                                  ? 'border-red-500/40 text-red-400'
                                  : order.paymentStatus === 'whatsapp_order' ||
                                    order.paymentStatus === 'payment_submitted'
                                  ? 'border-white/40 text-white'
                                  : 'border-[#C26B6E]/40 text-[#C26B6E]'
                              }`}
                            >
                              {isPaid ? (
                                <CheckCircle2 className="h-3 w-3" />
                              ) : (
                                <Clock className="h-3 w-3" />
                              )}
                              {order.paymentStatus === 'whatsapp_order'
                                ? 'WHATSAPP ORDER'
                                : order.paymentStatus === 'awaiting_bank_transfer'
                                ? 'AWAITING TRANSFER'
                                : order.paymentStatus === 'payment_submitted'
                                ? 'TRANSFER SUBMITTED'
                                : order.paymentStatus === 'payment_rejected'
                                ? 'PAYMENT REJECTED'
                                : order.paymentStatus === 'verified_paid'
                                ? 'VERIFIED PAID'
                                : order.paymentStatus === 'failed'
                                ? 'PAYMENT FAILED'
                                : 'PENDING NARDOPAY'}
                            </span>
                            <span
                              className={`inline-flex items-center px-2 py-0.5 text-[9px] uppercase tracking-[0.16em] border ${
                                order.status === 'cancelled'
                                  ? 'border-red-500/40 text-red-400'
                                  : order.status === 'confirmed'
                                  ? 'border-emerald-500/40 text-emerald-400'
                                  : 'border-[#2A2A34] text-[#B5B5C0]'
                              }`}
                            >
                              STATUS: {(order.fulfillmentStatus || order.status).replace(/_/g, ' ')}
                            </span>
                            <span className="text-[10px] text-[#7E7E8A]">
                              {new Date(order.createdAt).toLocaleString()}
                            </span>
                          </div>
                          <p className="text-xs text-white">
                            {order.customerName} •{' '}
                            <span className="text-[#B5B5C0]">
                              {order.customerEmail || 'no email'}
                            </span>{' '}
                            • <span className="tabular-nums">{order.phone}</span>
                          </p>
                          <p className="text-[11px] text-[#8E8E99]">
                            {order.address}, {order.city}
                            {order.stateRegion ? `, ${order.stateRegion}` : ''}
                            {order.postalCode ? ` ${order.postalCode}` : ''} — {order.country}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={order.status}
                            disabled={order.status === 'cancelled'}
                            onChange={(e) => {
                              const nextStatus = e.target.value as ClubOrder['status'];
                              if (nextStatus === 'cancelled') {
                                setCancelTargetId(order.id);
                                setCancelReasonText('');
                                return;
                              }
                              void (async () => {
                                const res = await updateOrderStatus(order.id, nextStatus);
                                if (!res.ok) {
                                  showToast(res.error || 'Could not update order status.');
                                }
                              })();
                            }}
                            aria-label={`Order ${order.orderNumber} status`}
                            className="bg-black border border-[#26262E] px-2.5 py-2 text-[10px] uppercase tracking-[0.16em] text-white focus:border-white focus:outline-none disabled:opacity-50"
                          >
                            <option value="pending">PENDING</option>
                            <option value="paid">PAID</option>
                            <option value="confirmed">CONFIRMED</option>
                            <option value="shipped">SHIPPED</option>
                            <option value="delivered">DELIVERED</option>
                            <option value="completed">COMPLETED</option>
                            <option value="cancelled">CANCELLED</option>
                          </select>

                          <button
                            type="button"
                            onClick={() => setSelectedReceiptId(order.id)}
                            className="inline-flex items-center gap-1.5 border border-white px-3.5 py-2 text-[10px] uppercase tracking-[0.16em] text-white hover:bg-white hover:text-black transition-colors cursor-pointer whitespace-nowrap shrink-0"
                          >
                            <Receipt className="h-3.5 w-3.5" />
                            <span>VIEW / PRINT RECEIPT</span>
                          </button>
                        </div>
                      </div>

                      {order.status === 'cancelled' && (
                        <div className="border border-red-900/50 bg-[#140A0A] px-3 py-2 text-[11px] text-red-300 flex flex-wrap items-center justify-between gap-2">
                          <span>
                            Cancelled{order.cancelledAt ? ` on ${new Date(order.cancelledAt).toLocaleString()}` : ''}
                            {order.cancellationReason ? ` — ${order.cancellationReason}` : ''}
                          </span>
                          <span className="text-[10px] uppercase tracking-[0.14em] text-[#B5B5C0]">
                            {order.inventoryRestored
                              ? 'STOCK RESTORED'
                              : order.inventoryDeducted
                              ? 'STOCK DEDUCTED'
                              : 'NO STOCK DEDUCTION'}
                          </span>
                        </div>
                      )}

                      <div className="space-y-1 border-y border-[#1A1A22] py-2.5 text-xs">
                        {order.items.map((item, idx) => (
                          <div
                            key={`${item.productId}-${idx}`}
                            className="flex justify-between text-[#D4D4DC]"
                          >
                            <span>
                              {item.quantity}x {item.title} ({item.size})
                            </span>
                            <span className="tabular-nums">
                              {formatMoney(item.unitPrice * item.quantity, order.currency)}
                            </span>
                          </div>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <div className="flex flex-wrap items-center gap-4 text-[#8E8E99]">
                          <span>
                            Method:{' '}
                            <strong className="text-white">
                              {order.paymentMethod === 'nardo_pay'
                                ? 'NardoPay'
                                : 'Order via WhatsApp'}
                            </strong>
                          </span>
                          <span>
                            Customer Receipt:{' '}
                            <strong
                              className={
                                order.customerReceiptStatus === 'sent'
                                  ? 'text-emerald-400'
                                  : order.customerReceiptStatus === 'failed'
                                  ? 'text-red-400'
                                  : 'text-[#C26B6E]'
                              }
                            >
                              {order.customerReceiptStatus.toUpperCase()}
                            </strong>
                          </span>
                          <span>
                            Owner Copy:{' '}
                            <strong
                              className={
                                order.ownerReceiptStatus === 'sent'
                                  ? 'text-emerald-400'
                                  : order.ownerReceiptStatus === 'failed'
                                  ? 'text-red-400'
                                  : 'text-[#C26B6E]'
                              }
                            >
                              {order.ownerReceiptStatus.toUpperCase()}
                            </strong>
                          </span>
                        </div>
                        <span className="font-semibold text-white tabular-nums">
                          TOTAL: {formatMoney(order.total, order.currency)}
                        </span>
                      </div>

                      {(order.customerReceiptError || order.ownerReceiptError) && (
                        <div className="bg-[#160B0B] border border-red-900/60 px-3 py-2 text-[11px] text-red-300 space-y-0.5">
                          {order.customerReceiptError && (
                            <p>Customer Receipt Error: {order.customerReceiptError}</p>
                          )}
                          {order.ownerReceiptError && (
                            <p>Owner Copy Error: {order.ownerReceiptError}</p>
                          )}
                        </div>
                      )}

                      <div className="flex flex-wrap gap-2">
                        {order.status !== 'cancelled' && order.status !== 'confirmed' && (
                          <button
                            type="button"
                            disabled={busyOrderAction !== null}
                            onClick={() => void handleConfirmOrder(order.id)}
                            className="inline-flex items-center gap-1.5 border border-emerald-500/50 bg-emerald-950/30 hover:border-emerald-400 px-3.5 py-2 text-[10px] font-bold uppercase tracking-[0.16em] text-emerald-300 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>
                              {busyOrderAction === `confirm-${order.id}`
                                ? 'CONFIRMING...'
                                : 'CONFIRM ORDER'}
                            </span>
                          </button>
                        )}
                        {order.status !== 'cancelled' && !isPaid && (
                          <button
                            type="button"
                            disabled={busyOrderAction !== null}
                            onClick={() => void handleVerifyOrder(order.id)}
                            className="inline-flex items-center gap-1.5 bg-[#8A3B3E] text-white hover:bg-[#9E4548] px-3.5 py-2 text-[10px] font-bold uppercase tracking-[0.16em] cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>
                              {busyOrderAction === `verify-${order.id}`
                                ? 'CHECKING...'
                                : order.paymentMethod === 'nardo_pay'
                                ? 'CHECK NARDOPAY STATUS'
                                : 'VERIFY WHATSAPP ORDER'}
                            </span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busyOrderAction !== null}
                          onClick={() => void handleResendCustomer(order.id)}
                          className="inline-flex items-center gap-1.5 border border-[#282832] hover:border-white px-3 py-2 text-[10px] uppercase tracking-[0.16em] text-white cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                        >
                          <Mail className="h-3 w-3" />
                          <span>RESEND CUSTOMER RECEIPT</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyOrderAction !== null}
                          onClick={() => void handleResendOwner(order.id)}
                          className="inline-flex items-center gap-1.5 border border-[#282832] hover:border-white px-3 py-2 text-[10px] uppercase tracking-[0.16em] text-white cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                        >
                          <Send className="h-3 w-3" />
                          <span>RESEND OWNER RECEIPT</span>
                        </button>
                        {order.status !== 'cancelled' && (
                          <button
                            type="button"
                            disabled={busyOrderAction !== null}
                            onClick={() => {
                              setCancelTargetId(order.id);
                              setCancelReasonText('');
                            }}
                            className="inline-flex items-center gap-1.5 border border-red-900/70 hover:border-red-400 px-3 py-2 text-[10px] uppercase tracking-[0.16em] text-red-400 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                          >
                            <span>CANCEL ORDER</span>
                          </button>
                        )}
                      </div>

                      {cancelTargetId === order.id && order.status !== 'cancelled' && (
                        <div className="border border-red-900/60 bg-red-950/20 p-3 space-y-2">
                          <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-red-300">
                            CANCEL {order.orderNumber} (STOCK RESTORES IF ALREADY DEDUCTED)
                          </p>
                          <div className="flex flex-col sm:flex-row gap-2">
                            <input
                              type="text"
                              value={cancelReasonText}
                              onChange={(e) => setCancelReasonText(e.target.value)}
                              placeholder="Optional cancellation reason..."
                              className="flex-1 bg-[#09090B] border border-[#2A2A32] px-3 py-1.5 text-xs text-white focus:border-red-400 focus:outline-none"
                            />
                            <button
                              type="button"
                              disabled={busyOrderAction !== null}
                              onClick={() => void handleCancelOrder(order.id, cancelReasonText)}
                              className="bg-red-600 hover:bg-red-500 text-white px-3.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.16em] cursor-pointer whitespace-nowrap shrink-0"
                            >
                              {busyOrderAction === `cancel-${order.id}`
                                ? 'CANCELLING...'
                                : 'CONFIRM CANCEL'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setCancelTargetId(null)}
                              className="border border-[#2A2A34] px-3 py-1.5 text-[10px] uppercase tracking-[0.16em] text-[#A0A0AC] hover:text-white cursor-pointer whitespace-nowrap shrink-0"
                            >
                              DISMISS
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 4B: PRE-ORDERS QUEUE & VERIFICATION */}
        {activeTab === 'preorders' && (
          <div className="space-y-6">
            <div>
              <h1 className="font-editorial text-3xl sm:text-4xl font-medium tracking-tight">
                Pre-Orders &amp; Allocation Queue
              </h1>
              <p className="mt-1.5 text-xs text-[#8E8E99]">
                Inspect pre-order reservations, verify manual WhatsApp bank transfers, reject invalid payments to release slots, and update pre-order fulfillment status. Product pre-order rules remain controlled exclusively by the Owner.
              </p>
            </div>

            <PreOrdersManagerPanel
              roleLabel="Admin"
              onViewOrder={(order) => setSelectedReceiptId(order.id)}
              onToast={showToast}
            />
          </div>
        )}

        {/* TAB 5: INTEGRATIONS & SECURITY */}
        {activeTab === 'integrations' && (
          <div className="space-y-8">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div>
                <h1 className="font-editorial text-3xl sm:text-4xl font-medium tracking-tight">
                  Integrations & Security
                </h1>
                <p className="mt-1.5 text-xs text-[#8E8E99]">
                  Configure NardoPay, WhatsApp Direct Ordering, Resend email dispatch, and your Admin Gmail credentials. Secret API keys are stored strictly on the server.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {hasUnsavedIntegrations ? (
                  <span className="text-[10px] uppercase tracking-[0.18em] text-[#C26B6E]">
                    UNSAVED CHANGES
                  </span>
                ) : integrationsSavedFlash ? (
                  <span className="inline-flex items-center gap-1 text-[10px] uppercase tracking-[0.18em] text-emerald-400">
                    <Check className="h-3.5 w-3.5" />
                    SAVED
                  </span>
                ) : null}
                {hasUnsavedIntegrations && (
                  <button
                    type="button"
                    onClick={handleDiscardIntegrations}
                    className="border border-[#282832] hover:border-white px-3.5 py-2.5 text-[10px] uppercase tracking-[0.18em] text-[#A0A0AC] hover:text-white cursor-pointer"
                  >
                    DISCARD
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleSaveAllIntegrations()}
                  className="inline-flex items-center gap-1.5 bg-white text-black hover:bg-[#E5E5E5] px-5 py-2.5 text-[10px] font-semibold uppercase tracking-[0.18em] transition-colors cursor-pointer"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>SAVE CHANGES</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Nardo Pay & WhatsApp + Server Secrets Status */}
              <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-5">
                <h2 className="font-editorial text-xl text-white">
                  NardoPay & WhatsApp
                </h2>

                <div className="space-y-1.5">
                  <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                    NARDO PAY CHECKOUT URL (FALLBACK IF API KEY NOT SET)
                  </label>
                  <input
                    type="url"
                    value={draftIntegrations.nardoPayUrl}
                    onChange={(e) =>
                      setDraftIntegrations((prev) => ({
                        ...prev,
                        nardoPayUrl: e.target.value,
                      }))
                    }
                    placeholder={
                      secretStatus?.hasNardoCheckoutUrlEnv
                        ? `Using server secret (${secretStatus.nardoCheckoutUrlEnv})`
                        : 'https://nardopay.com/p/your-link?pay=1'
                    }
                    className="w-full bg-black border border-[#26262E] px-3.5 py-2.5 text-xs text-white focus:border-white focus:outline-none"
                  />
                  <p className="text-[11px] text-[#8E8E99]">
                    When <span className="text-white">NARDO_PAY_API_KEY</span> is set in Secrets, each order automatically generates a direct checkout-only NardoPay link (<span className="text-white">?pay=1</span>) without showing a NardoPay product page.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                    CRESCENT BUSINESS WHATSAPP NUMBER (INTL FORMAT WITHOUT +)
                  </label>
                  <div className="flex items-center gap-2">
                    <MessageCircle className="h-4 w-4 text-[#888892] shrink-0" />
                    <input
                      type="text"
                      value={draftIntegrations.whatsappNumber}
                      onChange={(e) =>
                        setDraftIntegrations((prev) => ({
                          ...prev,
                          whatsappNumber: e.target.value,
                        }))
                      }
                      placeholder="212600000000"
                      className="flex-1 bg-black border border-[#26262E] px-3.5 py-2.5 text-xs text-white tabular-nums focus:border-white focus:outline-none"
                    />
                  </div>
                  <p className="text-[11px] text-[#8E8E99]">
                    Customers selecting <span className="text-white">ORDER VIA WHATSAPP</span> at checkout send their formatted order directly to this number.
                  </p>
                </div>

                <div className="pt-3 border-t border-[#1D1D24] space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                      SERVER SECRETS STATUS
                    </p>
                    <button
                      type="button"
                      onClick={() => void loadIntegrationSecrets()}
                      className="inline-flex items-center gap-1 text-[10px] uppercase tracking-[0.16em] text-[#A0A0AC] hover:text-white cursor-pointer"
                    >
                      <RefreshCw className="h-3 w-3" />
                      <span>REFRESH</span>
                    </button>
                  </div>

                  <div className="space-y-2 text-xs">
                    <div className="flex items-center justify-between bg-black border border-[#1E1E24] px-3.5 py-2.5">
                      <div>
                        <p className="text-[10px] uppercase tracking-[0.16em] text-white">
                          NARDO_PAY_API_KEY / MERCHANT KEY
                        </p>
                        <p className="text-[11px] text-[#8E8E99]">
                          Configured via server environment secrets
                        </p>
                      </div>
                      <span
                        className={`text-[10px] uppercase tracking-[0.14em] font-mono-tabular ${
                          secretStatus?.hasNardoKey ? 'text-emerald-400' : 'text-[#C26B6E]'
                        }`}
                      >
                        {secretStatus?.hasNardoKey
                          ? `SET (${secretStatus.nardoMasked})`
                          : 'NOT SET'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between bg-black border border-[#1E1E24] px-3.5 py-2.5">
                      <div>
                        <p className="text-[10px] uppercase tracking-[0.16em] text-white">
                          RESEND_API_KEY
                        </p>
                        <p className="text-[11px] text-[#8E8E99]">
                          Configured via server environment secrets
                        </p>
                      </div>
                      <span
                        className={`text-[10px] uppercase tracking-[0.14em] font-mono-tabular ${
                          secretStatus?.hasResendKey ? 'text-emerald-400' : 'text-[#C26B6E]'
                        }`}
                      >
                        {secretStatus?.hasResendKey
                          ? `SET (${secretStatus.resendMasked})`
                          : 'NOT SET'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between bg-black border border-[#1E1E24] px-3.5 py-2.5">
                      <div>
                        <p className="text-[10px] uppercase tracking-[0.16em] text-white">
                          CLOUDFLARE D1 DATABASE (DB)
                        </p>
                        <p className="text-[11px] text-[#8E8E99]">
                          Central database for products, stock, orders, and VIP access
                        </p>
                      </div>
                      <span
                        className={`text-[10px] uppercase tracking-[0.14em] font-mono-tabular ${
                          secretStatus?.hasD1 ? 'text-emerald-400' : 'text-[#8E8E99]'
                        }`}
                      >
                        {secretStatus?.hasD1 ? 'CONNECTED' : 'LOCAL CACHE / READY'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between bg-black border border-[#1E1E24] px-3.5 py-2.5">
                      <div>
                        <p className="text-[10px] uppercase tracking-[0.16em] text-white">
                          CLOUDFLARE R2 STORAGE (IMAGES_BUCKET)
                        </p>
                        <p className="text-[11px] text-[#8E8E99]">
                          Persistent object storage for uploaded clothing and logo images
                        </p>
                      </div>
                      <span
                        className={`text-[10px] uppercase tracking-[0.14em] font-mono-tabular ${
                          secretStatus?.hasR2 ? 'text-emerald-400' : 'text-[#C26B6E]'
                        }`}
                      >
                        {secretStatus?.hasR2 ? 'CONNECTED' : 'LOCAL DEV FALLBACK'}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div className="flex items-center justify-between bg-black border border-[#1E1E24] px-3 py-2">
                        <span className="text-[10px] uppercase tracking-[0.14em] text-white">
                          SESSION_SECRET
                        </span>
                        <span
                          className={`text-[10px] uppercase font-mono-tabular ${
                            secretStatus?.hasSessionSecret ? 'text-emerald-400' : 'text-red-400'
                          }`}
                        >
                          {secretStatus?.hasSessionSecret ? 'SET' : 'MISSING'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between bg-black border border-[#1E1E24] px-3 py-2">
                        <span className="text-[10px] uppercase tracking-[0.14em] text-white">
                          CRON_SECRET
                        </span>
                        <span
                          className={`text-[10px] uppercase font-mono-tabular ${
                            secretStatus?.hasCronSecret ? 'text-emerald-400' : 'text-[#C26B6E]'
                          }`}
                        >
                          {secretStatus?.hasCronSecret ? 'SET' : 'NOT SET'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between bg-black border border-[#1E1E24] px-3 py-2">
                        <span className="text-[10px] uppercase tracking-[0.14em] text-white">
                          ADMIN_PASSWORD
                        </span>
                        <span
                          className={`text-[10px] uppercase font-mono-tabular ${
                            secretStatus?.hasAdminPassword ? 'text-emerald-400' : 'text-[#C26B6E]'
                          }`}
                        >
                          {secretStatus?.hasAdminPassword ? 'ENV SET' : 'D1 / NOT SET'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between bg-black border border-[#1E1E24] px-3 py-2">
                        <span className="text-[10px] uppercase tracking-[0.14em] text-white">
                          OWNER_PASSWORD
                        </span>
                        <span
                          className={`text-[10px] uppercase font-mono-tabular ${
                            secretStatus?.hasOwnerPassword ? 'text-emerald-400' : 'text-[#C26B6E]'
                          }`}
                        >
                          {secretStatus?.hasOwnerPassword ? 'ENV SET' : 'D1 / NOT SET'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={async () => {
                      const res = await syncAllToD1();
                      showToast(res.message || (res.ok ? 'Synced to Cloudflare D1' : 'Sync error'));
                    }}
                    className="w-full inline-flex items-center justify-center gap-2 border border-[#33333F] hover:border-white bg-[#0D0D12] text-white py-2 text-[10px] uppercase tracking-[0.18em] cursor-pointer"
                  >
                    <span>SYNC ALL CATALOG & DATA TO CLOUDFLARE D1</span>
                  </button>

                  <p className="text-[11px] text-[#8E8E99] leading-relaxed">
                    Add <span className="text-white">NARDO_PAY_API_KEY</span>,{' '}
                    <span className="text-white">NARDO_PAY_MERCHANT_KEY</span>,{' '}
                    <span className="text-white">NARDO_PAY_WEBHOOK_SECRET</span>,{' '}
                    <span className="text-white">NARDO_PAY_CHECKOUT_URL</span>, and{' '}
                    <span className="text-white">RESEND_API_KEY</span> in your server Secrets panel so keys remain strictly server-side.
                  </p>

                  <button
                    type="button"
                    onClick={() => handleSaveAllIntegrations()}
                    className="w-full inline-flex items-center justify-center gap-2 bg-white text-black hover:bg-[#E5E5E5] py-2.5 text-[11px] font-semibold uppercase tracking-[0.18em] cursor-pointer"
                  >
                    <Save className="h-3.5 w-3.5" />
                    <span>SAVE CHANGES</span>
                  </button>
                </div>
              </section>

              {/* Resend Email Template + Admin Gmail Credentials */}
              <div className="space-y-6">
                <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-4">
                  <h2 className="font-editorial text-xl text-white">
                    Resend Email Dispatch
                  </h2>

                  <div className="space-y-1.5">
                    <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                      SENDER EMAIL
                    </label>
                    <input
                      type="text"
                      value={draftIntegrations.resendFromEmail}
                      onChange={(e) =>
                        setDraftIntegrations((prev) => ({
                          ...prev,
                          resendFromEmail: e.target.value,
                        }))
                      }
                      placeholder="CRESCENT CLUB® <onboarding@resend.dev>"
                      className="w-full bg-black border border-[#26262E] px-3.5 py-2.5 text-xs text-white focus:border-white focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                      EARLY ACCESS EMAIL SUBJECT
                    </label>
                    <input
                      type="text"
                      value={draftIntegrations.resendSubject}
                      onChange={(e) =>
                        setDraftIntegrations((prev) => ({
                          ...prev,
                          resendSubject: e.target.value,
                        }))
                      }
                      className="w-full bg-black border border-[#26262E] px-3.5 py-2.5 text-xs text-white focus:border-white focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                      CUSTOM EMAIL TEMPLATE (SUPPORTS {'{{code}}'})
                    </label>
                    <textarea
                      rows={4}
                      value={draftIntegrations.resendTemplate}
                      onChange={(e) =>
                        setDraftIntegrations((prev) => ({
                          ...prev,
                          resendTemplate: e.target.value,
                        }))
                      }
                      className="w-full bg-black border border-[#26262E] px-3.5 py-2.5 text-xs text-white focus:border-white focus:outline-none"
                    />
                  </div>

                  <div className="pt-2 border-t border-[#1D1D24] flex flex-wrap gap-2">
                    <input
                      type="email"
                      value={testEmail}
                      onChange={(e) => setTestEmail(e.target.value)}
                      placeholder="Test recipient email..."
                      className="flex-1 min-w-[180px] bg-black border border-[#26262E] px-3 py-2 text-xs text-white focus:border-white focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={testingEmail}
                      onClick={() => void handleSendTestResend()}
                      className="inline-flex items-center gap-1.5 border border-white px-4 py-2 text-[10px] uppercase tracking-[0.18em] hover:bg-white hover:text-black transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <Send className="h-3 w-3" />
                      <span>{testingEmail ? 'SENDING' : 'SEND TEST'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSaveAllIntegrations()}
                      className="inline-flex items-center gap-1.5 bg-white text-black hover:bg-[#E5E5E5] px-4 py-2 text-[10px] font-semibold uppercase tracking-[0.18em] transition-colors cursor-pointer"
                    >
                      <Save className="h-3 w-3" />
                      <span>SAVE CHANGES</span>
                    </button>
                  </div>
                </section>

                {/* Update Admin Gmail & Password */}
                {!adminStatus.usingEnvPassword && (
                  <section className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-4">
                    <div className="flex items-center gap-2">
                      <KeyRound className="h-4 w-4 text-[#888892]" />
                      <h2 className="font-editorial text-xl text-white">
                        Admin Gmail & Password
                      </h2>
                    </div>
                    <form
                      onSubmit={handleCredentialsChange}
                      className="grid grid-cols-1 sm:grid-cols-2 gap-3"
                    >
                      <input
                        type="email"
                        required
                        value={newAdminEmail}
                        onChange={(e) => setNewAdminEmail(e.target.value)}
                        placeholder="Admin Gmail / Email"
                        className="sm:col-span-2 bg-black border border-[#26262E] px-3.5 py-2.5 text-xs text-white focus:border-white focus:outline-none"
                      />
                      <input
                        type="password"
                        required
                        value={newAdminPass}
                        onChange={(e) => setNewAdminPass(e.target.value)}
                        placeholder="New password"
                        className="bg-black border border-[#26262E] px-3.5 py-2.5 text-xs text-white focus:border-white focus:outline-none"
                      />
                      <input
                        type="password"
                        required
                        value={confirmNewAdminPass}
                        onChange={(e) => setConfirmNewAdminPass(e.target.value)}
                        placeholder="Confirm password"
                        className="bg-black border border-[#26262E] px-3.5 py-2.5 text-xs text-white focus:border-white focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={updatingPass}
                        className="sm:col-span-2 border border-[#2C2C36] hover:border-white py-2.5 text-[10px] uppercase tracking-[0.2em] cursor-pointer"
                      >
                        {updatingPass ? 'UPDATING...' : 'UPDATE ADMIN CREDENTIALS'}
                      </button>
                    </form>
                  </section>
                )}
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Product Editor Modal */}
      {editingProduct && (
        <div
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-3 sm:p-6 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Edit product"
        >
          <div className="relative w-full max-w-4xl bg-[#0B0B0F] border border-[#22222A] p-6 sm:p-8 my-auto space-y-6">
            <div className="flex items-center justify-between border-b border-[#1D1D24] pb-4">
              <h2 className="font-editorial text-2xl text-white">Product Editor</h2>
              <button
                type="button"
                onClick={() => setEditingProduct(null)}
                aria-label="Close product editor"
                className="p-1.5 text-[#888892] hover:text-white cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              onSubmit={handleSaveProduct}
              className="grid grid-cols-1 lg:grid-cols-3 gap-6"
            >
              <div className="lg:col-span-2 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                      PRODUCT TITLE
                    </label>
                    <input
                      type="text"
                      required
                      value={editingProduct.title}
                      onChange={(e) =>
                        setEditingProduct({ ...editingProduct, title: e.target.value })
                      }
                      placeholder="MONOLITH BLACK CAMO HOODIE"
                      className="w-full bg-black border border-[#26262E] px-3.5 py-2.5 text-xs text-white uppercase focus:border-white focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                      COLLECTION
                    </label>
                    <select
                      value={editingProduct.category}
                      onChange={(e) =>
                        setEditingProduct({ ...editingProduct, category: e.target.value })
                      }
                      className="w-full bg-black border border-[#26262E] px-3.5 py-2.5 text-xs text-white uppercase focus:border-white focus:outline-none"
                    >
                      {PRODUCT_COLLECTIONS.map((col) => (
                        <option key={col} value={col}>
                          {col}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                    DESCRIPTION
                  </label>
                  <textarea
                    rows={3}
                    value={editingProduct.description}
                    onChange={(e) =>
                      setEditingProduct({
                        ...editingProduct,
                        description: e.target.value,
                      })
                    }
                    className="w-full bg-black border border-[#26262E] px-3.5 py-2.5 text-xs text-white focus:border-white focus:outline-none"
                  />
                </div>

                {/* Upload Progress & Error Feedback */}
                {uploadingImage && (
                  <div className="bg-black border border-[#2C2C36] p-3 space-y-2">
                    <div className="flex items-center justify-between text-[10px] uppercase tracking-[0.18em] text-white">
                      <span>UPLOADING IMAGE TO STORAGE...</span>
                      <span className="tabular-nums">{uploadProgress ?? 0}%</span>
                    </div>
                    <div className="h-1.5 w-full bg-[#18181E] overflow-hidden">
                      <div
                        className="h-full bg-white transition-all duration-150"
                        style={{ width: `${Math.max(8, uploadProgress ?? 0)}%` }}
                      />
                    </div>
                  </div>
                )}

                {uploadError && (
                  <div className="flex items-start justify-between gap-3 bg-[#1A0B0B] border border-red-700/70 px-3.5 py-2.5 text-xs text-red-300">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-red-400" />
                      <span>{uploadError}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setUploadError('')}
                      className="text-[10px] uppercase tracking-[0.14em] underline text-red-200 hover:text-white shrink-0 cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                )}

                {/* Front Photo */}
                <div className="space-y-2">
                  <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                    FRONT PHOTO URL OR UPLOAD
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={editingProduct.imageUrl}
                      onChange={(e) => {
                        setUploadError('');
                        setEditingProduct({ ...editingProduct, imageUrl: e.target.value });
                      }}
                      className="flex-1 min-w-[200px] bg-black border border-[#26262E] px-3.5 py-2.5 text-xs text-white focus:border-white focus:outline-none"
                    />
                    <label className="inline-flex items-center gap-1.5 border border-[#282832] hover:border-white px-3.5 py-2.5 text-[10px] uppercase tracking-[0.18em] cursor-pointer">
                      <Upload className="h-3.5 w-3.5" />
                      <span>
                        {uploadingImage ? `UPLOADING ${uploadProgress ?? 0}%` : 'UPLOAD FRONT'}
                      </span>
                      <input
                        type="file"
                        disabled={uploadingImage}
                        accept="image/png,image/jpeg,image/webp"
                        onChange={(e) => void handleProductImageUpload(e, 'front')}
                        className="hidden"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => setProductAssetTarget('front')}
                      className="inline-flex items-center gap-1.5 border border-[#282832] hover:border-white px-3 py-2.5 text-[10px] uppercase tracking-[0.18em] text-[#D4D4DC] hover:text-white cursor-pointer"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      <span>LIBRARY</span>
                    </button>
                  </div>
                </div>

                {/* Back Photo */}
                <div className="space-y-2">
                  <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                    BACK PHOTO URL OR UPLOAD (OPTIONAL)
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={editingProduct.backImageUrl || ''}
                      onChange={(e) => {
                        setUploadError('');
                        setEditingProduct({
                          ...editingProduct,
                          backImageUrl: e.target.value,
                        });
                      }}
                      placeholder="Optional back-view studio shot URL..."
                      className="flex-1 min-w-[200px] bg-black border border-[#26262E] px-3.5 py-2.5 text-xs text-white placeholder:text-[#555562] focus:border-white focus:outline-none"
                    />
                    <label className="inline-flex items-center gap-1.5 border border-[#282832] hover:border-white px-3.5 py-2.5 text-[10px] uppercase tracking-[0.18em] cursor-pointer">
                      <Upload className="h-3.5 w-3.5" />
                      <span>
                        {uploadingImage ? `UPLOADING ${uploadProgress ?? 0}%` : 'UPLOAD BACK'}
                      </span>
                      <input
                        type="file"
                        disabled={uploadingImage}
                        accept="image/png,image/jpeg,image/webp"
                        onChange={(e) => void handleProductImageUpload(e, 'back')}
                        className="hidden"
                      />
                    </label>
                    <button
                      type="button"
                      onClick={() => setProductAssetTarget('back')}
                      className="inline-flex items-center gap-1.5 border border-[#282832] hover:border-white px-3 py-2.5 text-[10px] uppercase tracking-[0.18em] text-[#D4D4DC] hover:text-white cursor-pointer"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      <span>LIBRARY</span>
                    </button>
                  </div>
                </div>

                {/* Additional Product Gallery Photos */}
                <div className="space-y-3 bg-black/70 border border-[#1E1E24] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                      PRODUCT GALLERY ({editorAllPhotos.length} PHOTO
                      {editorAllPhotos.length === 1 ? '' : 'S'})
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setProductAssetTarget('gallery')}
                        className="inline-flex items-center gap-1.5 border border-[#282832] hover:border-white px-3 py-1.5 text-[10px] uppercase tracking-[0.16em] text-[#D4D4DC] hover:text-white cursor-pointer"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                        <span>PICK FROM R2</span>
                      </button>
                      <label className="inline-flex items-center gap-1.5 border border-white/60 hover:border-white px-3 py-1.5 text-[10px] uppercase tracking-[0.16em] text-white cursor-pointer">
                        <ImagePlus className="h-3.5 w-3.5" />
                        <span>{uploadingImage ? 'UPLOADING...' : 'UPLOAD MORE PHOTOS'}</span>
                        <input
                          type="file"
                          multiple
                          accept="image/png,image/jpeg,image/webp"
                          onChange={(e) => void handleMultipleGalleryUpload(e)}
                          className="hidden"
                        />
                      </label>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={extraGalleryUrl}
                      onChange={(e) => setExtraGalleryUrl(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddExtraGalleryUrl();
                        }
                      }}
                      placeholder="Paste additional photo URL (detail, fit, fabric)..."
                      className="flex-1 min-w-[200px] bg-[#09090C] border border-[#26262E] px-3 py-2 text-xs text-white placeholder:text-[#555562] focus:border-white focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={handleAddExtraGalleryUrl}
                      className="inline-flex items-center gap-1.5 border border-[#282832] hover:border-white px-3.5 py-2 text-[10px] uppercase tracking-[0.16em] text-white cursor-pointer"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>ADD PHOTO</span>
                    </button>
                  </div>

                  {editorAllPhotos.length > 0 && (
                    <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-2.5 pt-1">
                      {editorAllPhotos.map((photoUrl, idx) => {
                        const isCover = photoUrl === editingProduct.imageUrl;
                        const isSelectedPreview = idx === previewPhotoIndex;
                        return (
                          <div
                            key={`${photoUrl}-${idx}`}
                            className={`group relative bg-[#09090C] border p-1.5 space-y-1.5 ${
                              isSelectedPreview ? 'border-white' : 'border-[#24242C]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => setPreviewPhotoIndex(idx)}
                              className="relative aspect-square w-full bg-black overflow-hidden cursor-pointer block"
                            >
                              <img
                                src={photoUrl}
                                alt={`Gallery ${idx + 1}`}
                                className="h-full w-full object-contain"
                              />
                              {isCover && (
                                <span className="absolute left-1 top-1 bg-white px-1.5 py-0.5 text-[8px] font-semibold uppercase tracking-[0.12em] text-black">
                                  COVER
                                </span>
                              )}
                            </button>
                            <div className="flex items-center justify-between gap-1">
                              {!isCover ? (
                                <button
                                  type="button"
                                  onClick={() => handleSetCoverPhoto(photoUrl)}
                                  className="text-[9px] uppercase tracking-[0.12em] text-[#A0A0AC] hover:text-white cursor-pointer"
                                >
                                  SET COVER
                                </button>
                              ) : (
                                <span className="text-[9px] uppercase tracking-[0.12em] text-emerald-400">
                                  MAIN
                                </span>
                              )}
                              {editorAllPhotos.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => handleRemoveGalleryPhoto(photoUrl)}
                                  aria-label={`Remove photo ${idx + 1}`}
                                  className="text-[#7E7E8A] hover:text-red-400 cursor-pointer"
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Sizes */}
                <div className="space-y-1.5">
                  <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                    AVAILABLE SIZES
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {ALL_SIZES.map((sz: SizeOption) => {
                      const active = editingProduct.sizes.includes(sz);
                      return (
                        <button
                          key={sz}
                          type="button"
                          onClick={() => {
                            const nextSizes = active
                              ? editingProduct.sizes.filter((s) => s !== sz)
                              : [...editingProduct.sizes, sz];
                            setEditingProduct({ ...editingProduct, sizes: nextSizes });
                          }}
                          className={`px-3.5 py-1.5 text-xs uppercase border cursor-pointer ${
                            active
                              ? 'bg-white text-black border-white font-semibold'
                              : 'bg-black text-[#888892] border-[#26262E]'
                          }`}
                        >
                          {sz}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Stock & Pricing */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                  <div className="space-y-1.5">
                    <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                      STOCK (0 = SOLD OUT)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={editingProduct.stock}
                      onChange={(e) =>
                        setEditingProduct({
                          ...editingProduct,
                          stock: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                      className="w-full bg-black border border-[#26262E] px-3.5 py-2.5 text-xs text-white tabular-nums focus:border-white focus:outline-none"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                      REGULAR PRICE ({currency})
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={editingProduct.price}
                      onChange={(e) =>
                        setEditingProduct({
                          ...editingProduct,
                          price: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                      className="w-full bg-black border border-[#26262E] px-3.5 py-2.5 text-xs text-white tabular-nums focus:border-white focus:outline-none"
                    />
                  </div>
                  <label className="flex items-end gap-2 pb-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editingProduct.onSale}
                      onChange={(e) =>
                        setEditingProduct({ ...editingProduct, onSale: e.target.checked })
                      }
                      className="h-4 w-4 accent-white"
                    />
                    <span className="text-xs uppercase tracking-[0.14em]">ON SALE</span>
                  </label>
                  <label className="flex items-end gap-2 pb-2.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editingProduct.active !== false}
                      onChange={(e) =>
                        setEditingProduct({ ...editingProduct, active: e.target.checked })
                      }
                      className="h-4 w-4 accent-white"
                    />
                    <span className="text-xs uppercase tracking-[0.14em]">SHOW IN STORE & 3D</span>
                  </label>
                </div>

                {/* Per-product Visual Display Scale Normalization Setting */}
                <div className="bg-black border border-[#1E1E24] p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                      CARD VISUAL DISPLAY SCALE (NORMALIZED FIT)
                    </label>
                    <span className="text-[10px] text-[#B5B5C0] tabular-nums">
                      {Math.round(resolveProductImageScale(editingProduct) * 100)}%
                    </span>
                  </div>
                  <select
                    value={String(resolveProductImageScale(editingProduct))}
                    onChange={(e) => {
                      const nextScale = Math.max(
                        0.65,
                        Math.min(1.25, Number(e.target.value) || 1)
                      );
                      setEditingProduct({
                        ...editingProduct,
                        imageScale: nextScale,
                        mysteryConfig: {
                          ...(editingProduct.mysteryConfig || {}),
                          imageScale: nextScale,
                        },
                      });
                    }}
                    className="w-full bg-[#09090C] border border-[#26262E] px-3.5 py-2 text-xs text-white focus:border-white focus:outline-none"
                  >
                    <option value="0.8">Compact Fit (80%)</option>
                    <option value="0.9">Balanced Tall Fit (90%)</option>
                    <option value="1">Standard Auto-Normalized (100% — Recommended)</option>
                    <option value="1.1">Expanded Fit (110%)</option>
                    <option value="1.2">Maximum Fit (120%)</option>
                  </select>
                </div>

                <div className="bg-[#0B0B0E] border border-[#22222A] p-4 space-y-3">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(editingProduct.isMystery)}
                      onChange={(e) =>
                        setEditingProduct({
                          ...editingProduct,
                          isMystery: e.target.checked,
                          title:
                            e.target.checked && (!editingProduct.title || editingProduct.title === '')
                              ? 'MYSTERY PRODUCT'
                              : editingProduct.title,
                        })
                      }
                      className="h-4 w-4 accent-red-600"
                    />
                    <span className="text-xs uppercase tracking-[0.14em] font-semibold text-red-400">
                      IS MYSTERY PRODUCT (LARGE RED "?" STAGE)
                    </span>
                  </label>
                  {editingProduct.isMystery && (
                    <div className="grid grid-cols-2 gap-3 pt-2">
                      <div>
                        <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892] mb-1">
                          QUESTION MARK COLOR
                        </label>
                        <select
                          value={editingProduct.mysteryConfig?.questionMarkColor || '#ef4444'}
                          onChange={(e) =>
                            setEditingProduct({
                              ...editingProduct,
                              mysteryConfig: {
                                ...editingProduct.mysteryConfig,
                                questionMarkColor: e.target.value,
                              },
                            })
                          }
                          className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white focus:border-white focus:outline-none"
                        >
                          <option value="#ef4444">BOLD RED (#ef4444)</option>
                          <option value="#dc2626">DEEP CRIMSON (#dc2626)</option>
                          <option value="#b85c5f">FADED CRIMSON (#b85c5f)</option>
                          <option value="#ffffff">PURE WHITE (#ffffff)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892] mb-1">
                          BACKGROUND TONE
                        </label>
                        <input
                          type="text"
                          value={editingProduct.mysteryConfig?.mysteryBgColor || '#000000'}
                          onChange={(e) =>
                            setEditingProduct({
                              ...editingProduct,
                              mysteryConfig: {
                                ...editingProduct.mysteryConfig,
                                mysteryBgColor: e.target.value,
                              },
                            })
                          }
                          className="w-full bg-black border border-[#26262E] px-3 py-2 text-xs text-white focus:border-white focus:outline-none"
                        />
                      </div>
                    </div>
                  )}
                </div>

                {editingProduct.onSale && (
                  <div className="grid grid-cols-2 gap-4 bg-black border border-[#1E1E24] p-4">
                    <div className="space-y-1.5">
                      <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                        OLD PRICE (STRIKETHROUGH)
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={editingProduct.oldPrice}
                        onChange={(e) =>
                          setEditingProduct({
                            ...editingProduct,
                            oldPrice: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        className="w-full bg-[#09090C] border border-[#26262E] px-3.5 py-2 text-xs text-white tabular-nums focus:border-white focus:outline-none"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                        NEW DISCOUNTED PRICE
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={editingProduct.salePrice}
                        onChange={(e) =>
                          setEditingProduct({
                            ...editingProduct,
                            salePrice: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                        className="w-full bg-[#09090C] border border-[#26262E] px-3.5 py-2 text-xs text-white tabular-nums focus:border-white focus:outline-none"
                      />
                    </div>
                  </div>
                )}

                {/* Read-Only Owner-Controlled Pre-Order Allocation Summary */}
                {(() => {
                  const cfg = normalizeProductPreOrderConfig(editingProduct.preOrder);
                  const avail = getPreOrderAvailability(
                    cfg,
                    state.settings.ownerPreOrderSettings?.preOrdersEnabledGlobally !== false
                  );
                  const isLockedByOwner = Boolean(
                    state.settings.ownerPreOrderSettings?.ownerLockProductPreOrderEdits ||
                      cfg.ownerLocked
                  );
                  return (
                    <div className="bg-black border border-[#22222C] p-4 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Lock className="h-3.5 w-3.5 text-[#C26B6E]" />
                          <span className="text-[10px] font-semibold uppercase tracking-[0.2em] text-white">
                            PRE-ORDER CONFIGURATION (OWNER-CONTROLLED)
                          </span>
                        </div>
                        <span
                          className={`px-2 py-0.5 text-[9px] uppercase tracking-[0.16em] border ${
                            isLockedByOwner
                              ? 'border-[#C26B6E]/60 text-[#C26B6E]'
                              : cfg.enabled
                              ? 'border-white text-white'
                              : 'border-[#2E2E3A] text-[#888892]'
                          }`}
                        >
                          {isLockedByOwner
                            ? 'LOCKED BY OWNER'
                            : cfg.enabled
                            ? 'PRE-ORDER ACTIVE'
                            : 'DISABLED'}
                        </span>
                      </div>
                      <p className="text-[11px] text-[#8E8E99]">
                        Pre-order availability, caps, windows, and shipping dates are managed strictly inside the Owner Command App (/owner).
                      </p>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 text-[11px]">
                        <div className="bg-[#09090C] border border-[#1E1E24] px-2.5 py-1.5">
                          <span className="block text-[9px] uppercase tracking-[0.16em] text-[#7A7A86]">
                            STATUS
                          </span>
                          <span className="text-white">
                            {cfg.enabled ? 'Enabled' : 'Disabled'}
                          </span>
                        </div>
                        <div className="bg-[#09090C] border border-[#1E1E24] px-2.5 py-1.5">
                          <span className="block text-[9px] uppercase tracking-[0.16em] text-[#7A7A86]">
                            ALLOCATION
                          </span>
                          <span className="text-white tabular-nums">
                            {avail.reservedCount} / {avail.maxPreOrders} ({avail.remaining} left)
                          </span>
                        </div>
                        <div className="bg-[#09090C] border border-[#1E1E24] px-2.5 py-1.5">
                          <span className="block text-[9px] uppercase tracking-[0.16em] text-[#7A7A86]">
                            WINDOW
                          </span>
                          <span className="text-white">
                            {cfg.startDate || cfg.endDate
                              ? `${cfg.startDate || 'Now'} → ${cfg.endDate || 'Open'}`
                              : 'No date limit'}
                          </span>
                        </div>
                        <div className="bg-[#09090C] border border-[#1E1E24] px-2.5 py-1.5">
                          <span className="block text-[9px] uppercase tracking-[0.16em] text-[#7A7A86]">
                            EXPECTED SHIP
                          </span>
                          <span className="text-white">
                            {cfg.expectedShippingDate || 'Not set'}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })()}

                <div className="flex justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingProduct(null);
                      setUploadError('');
                      setUploadProgress(null);
                    }}
                    className="border border-[#282832] px-5 py-2.5 text-[11px] uppercase tracking-[0.18em] text-[#8E8E99] hover:text-white cursor-pointer"
                  >
                    CANCEL
                  </button>
                  <button
                    type="submit"
                    disabled={uploadingImage || Boolean(uploadError)}
                    className="bg-white text-black hover:bg-[#E5E5E5] px-6 py-2.5 text-[11px] font-semibold uppercase tracking-[0.18em] cursor-pointer disabled:opacity-50"
                  >
                    {uploadingImage ? 'UPLOADING...' : 'SAVE PRODUCT'}
                  </button>
                </div>
              </div>

              {/* Live Storefront Card Preview */}
              <div className="bg-black border border-[#1E1E24] p-5 flex flex-col justify-between space-y-4">
                <div className="flex items-center justify-between">
                  <p className="text-[10px] uppercase tracking-[0.22em] text-[#888892]">
                    LIVE CARD PREVIEW
                  </p>
                  {editorAllPhotos.length > 1 && (
                    <span className="text-[10px] uppercase tracking-[0.16em] text-[#C26B6E] tabular-nums">
                      {(previewPhotoIndex % editorAllPhotos.length) + 1} /{' '}
                      {editorAllPhotos.length}
                    </span>
                  )}
                </div>

                <div className="space-y-3">
                  <div className="relative aspect-[4/5] w-full bg-black border border-[#1E1E24] flex items-center justify-center p-4 overflow-hidden">
                    <div
                      className="flex items-center justify-center"
                      style={{
                        width: `${computeNormalizedStagePct(
                          estimateInitialAspectRatio(editingProduct),
                          resolveProductImageScale(editingProduct)
                        )}%`,
                        height: `${computeNormalizedStagePct(
                          estimateInitialAspectRatio(editingProduct),
                          resolveProductImageScale(editingProduct)
                        )}%`,
                      }}
                    >
                      <img
                        src={
                          editorAllPhotos[previewPhotoIndex % Math.max(1, editorAllPhotos.length)] ||
                          editingProduct.imageUrl
                        }
                        alt={editingProduct.title || 'Preview'}
                        className="max-h-full max-w-full w-auto h-auto object-contain"
                      />
                    </div>
                    {editorAllPhotos.length > 1 && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewPhotoIndex((idx) =>
                              (idx - 1 + editorAllPhotos.length) % editorAllPhotos.length
                            )
                          }
                          aria-label="Previous preview photo"
                          className="absolute left-2 top-1/2 -translate-y-1/2 bg-black/75 border border-[#2C2C36] p-1.5 text-white hover:border-white cursor-pointer"
                        >
                          <ChevronLeft className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewPhotoIndex((idx) => (idx + 1) % editorAllPhotos.length)
                          }
                          aria-label="Next preview photo"
                          className="absolute right-2 top-1/2 -translate-y-1/2 bg-black/75 border border-[#2C2C36] p-1.5 text-white hover:border-white cursor-pointer"
                        >
                          <ChevronRight className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>

                  {editorAllPhotos.length > 1 && (
                    <div className="flex gap-1.5 overflow-x-auto pb-1">
                      {editorAllPhotos.map((url, idx) => (
                        <button
                          key={`preview-${url}-${idx}`}
                          type="button"
                          onClick={() => setPreviewPhotoIndex(idx)}
                          className={`h-11 w-11 shrink-0 bg-black border p-0.5 cursor-pointer ${
                            idx === previewPhotoIndex % editorAllPhotos.length
                              ? 'border-white'
                              : 'border-[#24242C] opacity-60 hover:opacity-100'
                          }`}
                        >
                          <img
                            src={url}
                            alt={`Preview ${idx + 1}`}
                            className="h-full w-full object-contain"
                          />
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="space-y-1">
                    <p className="text-xs font-medium uppercase tracking-[0.12em] text-white">
                      {editingProduct.title || 'UNTITLED PIECE'}
                    </p>
                    <div className="flex items-center gap-2 text-xs tabular-nums">
                      {editingProduct.onSale &&
                      editingProduct.salePrice > 0 &&
                      editingProduct.oldPrice > editingProduct.salePrice ? (
                        <>
                          <span className="text-[#888892] line-through">
                            {formatMoney(editingProduct.oldPrice, currency)}
                          </span>
                          <span className="text-white font-semibold">
                            {formatMoney(editingProduct.salePrice, currency)}
                          </span>
                          <span className="text-[9px] uppercase tracking-[0.18em] text-[#C26B6E] font-semibold">
                            SALE
                          </span>
                        </>
                      ) : (
                        <span className="text-[#D4D4DC]">
                          {formatMoney(getEffectivePrice(editingProduct), currency)}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Printable Batch Shipping Summary Modal */}
      {showShippingSummary && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-3 sm:p-6 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label="Printable Shipping Summary"
        >
          <div className="print-area w-full max-w-4xl bg-[#0B0B0F] border border-[#22222A] text-white my-auto">
            <div className="no-print flex items-center justify-between px-6 py-4 border-b border-[#1D1D24]">
              <span className="text-[10px] uppercase tracking-[0.22em] text-[#888892]">
                SHIPPING & FULFILLMENT MANIFEST ({filteredOrders.length} ORDERS)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1.5 border border-white px-3.5 py-1.5 text-[10px] uppercase tracking-[0.18em] text-white hover:bg-white hover:text-black cursor-pointer"
                >
                  <Printer className="h-3.5 w-3.5" />
                  <span>PRINT MANIFEST</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowShippingSummary(false)}
                  aria-label="Close shipping summary"
                  className="p-1.5 text-[#888892] hover:text-white cursor-pointer"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            <div className="p-6 sm:p-8 space-y-5">
              <div className="flex items-center justify-between border-b border-[#1D1D24] pb-4">
                <div>
                  <h2 className="font-editorial text-2xl">
                    {state.settings.brandName} — Shipping Manifest
                  </h2>
                  <p className="text-xs text-[#8E8E99]">
                    Generated {new Date().toLocaleString()} • {filteredOrders.length} orders
                  </p>
                </div>
                <BrandLogo enableSecretAdminTap={false} heightClass="h-7" />
              </div>

              <div className="space-y-4">
                {filteredOrders.map((order) => (
                  <div
                    key={order.id}
                    className="border border-[#1E1E24] bg-black p-4 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs"
                  >
                    <div className="space-y-1">
                      <p className="font-semibold uppercase tracking-[0.16em]">
                        {order.orderNumber}
                      </p>
                      <p className="text-[#8E8E99] uppercase text-[10px]">
                        Payment: {order.paymentStatus.replace('_', ' ')} • Fulfillment:{' '}
                        {order.status}
                      </p>
                      <p className="font-semibold tabular-nums pt-1">
                        {formatMoney(order.total, order.currency)}
                      </p>
                    </div>

                    <div className="space-y-0.5">
                      <p className="font-medium text-white">{order.customerName}</p>
                      <p className="text-[#B5B5C0] tabular-nums">{order.phone}</p>
                      <p className="text-[#8E8E99]">{order.customerEmail}</p>
                      <p className="text-[#D4D4DC] pt-1">
                        {order.address}, {order.city}
                        {order.stateRegion ? `, ${order.stateRegion}` : ''}
                        {order.postalCode ? ` ${order.postalCode}` : ''}
                      </p>
                      <p className="font-semibold uppercase tracking-[0.12em]">
                        {order.country}
                      </p>
                    </div>

                    <div className="space-y-1">
                      <p className="text-[10px] uppercase tracking-[0.18em] text-[#888892]">
                        ITEMS TO PACK
                      </p>
                      {order.items.map((item, idx) => (
                        <p key={`${item.productId}-${idx}`} className="text-[#D4D4DC]">
                          {item.quantity}× {item.title} — Size {item.size}
                        </p>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Individual Order Receipt Modal */}
      <OrderReceiptModal
        order={selectedReceiptOrder}
        onClose={() => setSelectedReceiptId(null)}
        showStaffActions
        onVerifyPayment={handleVerifyOrder}
        onConfirmOrder={handleConfirmOrder}
        onCancelOrder={handleCancelOrder}
        onResendCustomer={handleResendCustomer}
        onResendOwner={handleResendOwner}
        busyAction={busyOrderAction}
      />

      {/* R2 Asset Library Picker for Product Images */}
      <AssetLibraryModal
        open={productAssetTarget !== null}
        title={
          productAssetTarget === 'back'
            ? 'SELECT BACK PHOTO FROM R2'
            : productAssetTarget === 'gallery'
            ? 'ADD GALLERY PHOTO FROM R2'
            : 'SELECT FRONT PHOTO FROM R2'
        }
        currentUrl={
          productAssetTarget === 'back'
            ? editingProduct?.backImageUrl || ''
            : productAssetTarget === 'front'
            ? editingProduct?.imageUrl || ''
            : ''
        }
        uploadPrefix={`product-${productAssetTarget || 'front'}`}
        onClose={() => setProductAssetTarget(null)}
        onSelect={(url) => {
          if (!editingProduct || !productAssetTarget) return;
          if (productAssetTarget === 'front') {
            setEditingProduct({
              ...editingProduct,
              imageUrl: url,
              gallery: Array.from(new Set([url, ...(editingProduct.gallery || [])])),
            });
          } else if (productAssetTarget === 'back') {
            setEditingProduct({
              ...editingProduct,
              backImageUrl: url,
            });
          } else {
            setEditingProduct({
              ...editingProduct,
              gallery: Array.from(new Set([...(editingProduct.gallery || []), url])),
            });
          }
          setProductAssetTarget(null);
        }}
      />
    </CrescentBackdrop>
  );
}
