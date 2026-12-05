import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  Lock,
  LogOut,
  Mail,
  Package,
  Power,
  Receipt,
  Save,
  Search,
  Send,
  ShieldCheck,
  ShoppingBag,
  Users,
} from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo.tsx';
import { CrescentBackdrop } from '../components/CrescentBackdrop.tsx';
import { IosInstallNotice } from '../components/IosInstallNotice.tsx';
import { NotificationCenter } from '../components/NotificationCenter.tsx';
import { OrderReceiptModal } from '../components/OrderReceiptModal.tsx';
import {
  OwnerProductPreOrdersPanel,
  OwnerSocialAndSoundsPanel,
} from '../components/OwnerControlsSection.tsx';
import { PreOrdersManagerPanel } from '../components/PreOrdersManagerPanel.tsx';
import { useClub } from '../lib/authContext.tsx';
import { formatMoney } from '../lib/clubData.ts';
import { getCountryByCode } from '../lib/countries.ts';
import { useRouter } from '../lib/router.tsx';
import type { ClubOrder, OwnerNotification } from '../types.ts';

type OrderFilter =
  | 'all'
  | 'pending_verification'
  | 'whatsapp_order'
  | 'verified_paid'
  | 'confirmed'
  | 'cancelled'
  | 'receipt_failed';

export function OwnerAppPage({ initialMode }: { initialMode?: 'login' | 'claim' } = {}) {
  const {
    state,
    ownerStatus,
    refreshOwnerStatus,
    claimOwner,
    loginOwner,
    logoutOwner,
    updateOwnerSettings,
    verifyOrderPayment,
    resendCustomerReceipt,
    resendOwnerReceipt,
    updateOrderStatus,
    confirmOrder,
    cancelOrder,
    sendCodeToSubscriber,
  } = useClub();
  const { navigate, search } = useRouter();

  const [userAuthMode, setUserAuthMode] = useState<'login' | 'claim' | null>(null);
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authConfirm, setAuthConfirm] = useState('');
  const [authError, setAuthError] = useState('');
  const [authSubmitting, setAuthSubmitting] = useState(false);

  const [toast, setToast] = useState('');
  const [orderSearch, setOrderSearch] = useState('');
  const [orderFilter, setOrderFilter] = useState<OrderFilter>('all');
  const [selectedReceiptId, setSelectedReceiptId] = useState<string | null>(null);
  const [cancelTargetId, setCancelTargetId] = useState<string | null>(null);
  const [cancelReasonText, setCancelReasonText] = useState('');
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Staged Owner store settings (requires clicking SAVE CHANGES)
  const [draftStoreOpen, setDraftStoreOpen] = useState<boolean>(
    state.settings.storeOpen !== false
  );
  const [draftClosedMessage, setDraftClosedMessage] = useState<string>(
    state.settings.closedMessage || ''
  );
  const [draftOwnerEmail, setDraftOwnerEmail] = useState<string>(
    state.settings.ownerEmail || ''
  );
  const [draftSupportEmail, setDraftSupportEmail] = useState<string>(
    state.settings.supportEmail || ''
  );

  useEffect(() => {
    setDraftStoreOpen(state.settings.storeOpen !== false);
    setDraftClosedMessage(state.settings.closedMessage || '');
    setDraftOwnerEmail(state.settings.ownerEmail || '');
    setDraftSupportEmail(state.settings.supportEmail || '');
  }, [
    state.settings.storeOpen,
    state.settings.closedMessage,
    state.settings.ownerEmail,
    state.settings.supportEmail,
  ]);

  const deepLinkAppliedRef = React.useRef<string>('');
  useEffect(() => {
    if (!ownerStatus.authenticated) return;
    const params = new URLSearchParams(search || window.location.search);
    const orderParam = (params.get('order') || '').trim();
    const tabParam = (params.get('tab') || '').trim();
    const sig = `${tabParam}:${orderParam}`;
    if (orderParam && state.orders.length > 0 && deepLinkAppliedRef.current !== sig) {
      const found = state.orders.find(
        (o) => o.id === orderParam || o.orderNumber === orderParam
      );
      if (found) {
        setSelectedReceiptId(found.id);
        deepLinkAppliedRef.current = sig;
        const targetId =
          tabParam === 'preorders' || found.isPreOrder
            ? 'owner-preorders-section'
            : 'owner-orders-section';
        document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth' });
      }
    } else if (tabParam === 'preorders' && deepLinkAppliedRef.current !== sig) {
      deepLinkAppliedRef.current = sig;
      document.getElementById('owner-preorders-section')?.scrollIntoView({ behavior: 'smooth' });
    } else if (tabParam === 'early_access' && deepLinkAppliedRef.current !== sig) {
      deepLinkAppliedRef.current = sig;
      document.getElementById('owner-early-access-section')?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [ownerStatus.authenticated, search, state.orders]);

  const hasUnsavedOwnerChanges =
    draftStoreOpen !== (state.settings.storeOpen !== false) ||
    draftClosedMessage !== (state.settings.closedMessage || '') ||
    draftOwnerEmail !== (state.settings.ownerEmail || '') ||
    draftSupportEmail !== (state.settings.supportEmail || '');

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? '' : curr));
    }, 3800);
  };

  const effectiveAuthMode: 'login' | 'claim' =
    userAuthMode ||
    (ownerStatus.usingEnvPassword || ownerStatus.hasCredentials
      ? 'login'
      : initialMode || 'login');
  const isClaim = effectiveAuthMode === 'claim' && !ownerStatus.usingEnvPassword;

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authSubmitting) return;
    setAuthError('');
    setAuthSubmitting(true);
    try {
      if (isClaim) {
        const res = await claimOwner(authEmail, authPassword, authConfirm);
        if (!res.ok) {
          setAuthError(res.error || 'Could not configure Owner account.');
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
          showToast('Owner access configured.');
        }
      } else {
        const res = await loginOwner(authEmail, authPassword);
        if (!res.ok) {
          setAuthError(res.error || 'Incorrect Owner email or password.');
          if (res.error?.toLowerCase().includes('not yet created')) {
            setUserAuthMode('claim');
          }
        } else {
          setAuthPassword('');
          setUserAuthMode(null);
          showToast('Owner session unlocked.');
        }
      }
    } finally {
      setAuthSubmitting(false);
    }
  };

  const pendingOrders = useMemo(
    () =>
      state.orders.filter(
        (o) => o.paymentStatus === 'pending_verification' || o.status === 'pending'
      ),
    [state.orders]
  );

  const verifiedPaidOrders = useMemo(
    () => state.orders.filter((o) => o.paymentStatus === 'verified_paid'),
    [state.orders]
  );

  const lowStockProducts = useMemo(
    () => state.products.filter((p) => p.stock <= 3),
    [state.products]
  );

  const pendingAccessRequests = useMemo(
    () => state.subscribers.filter((s) => s.status === 'pending'),
    [state.subscribers]
  );

  const emailFailures = useMemo(() => {
    const failedSubs = state.subscribers
      .filter((s) => s.emailStatus === 'failed')
      .map((s) => ({
        id: `sub-${s.id}`,
        kind: 'early_access' as const,
        target: s.contact,
        error: s.resendMessage || 'Early Access email failed via Resend.',
        subId: s.id,
      }));

    const failedOrders = state.orders
      .filter(
        (o) =>
          o.customerReceiptStatus === 'failed' || o.ownerReceiptStatus === 'failed'
      )
      .map((o) => ({
        id: `ord-${o.id}`,
        kind: 'order_receipt' as const,
        target: `${o.orderNumber} (${o.customerEmail || 'no email'})`,
        error:
          [
            o.customerReceiptStatus === 'failed'
              ? `Customer: ${o.customerReceiptError || 'failed'}`
              : '',
            o.ownerReceiptStatus === 'failed'
              ? `Owner: ${o.ownerReceiptError || 'failed'}`
              : '',
          ]
            .filter(Boolean)
            .join(' • ') || 'Receipt delivery failed.',
        orderId: o.id,
      }));

    return { failedSubs, failedOrders, total: failedSubs.length + failedOrders.length };
  }, [state.orders, state.subscribers]);

  const filteredOrders = useMemo(() => {
    const q = orderSearch.trim().toLowerCase();
    return state.orders.filter((order) => {
      if (
        orderFilter === 'pending_verification' &&
        order.paymentStatus !== 'pending_verification'
      ) {
        return false;
      }
      if (orderFilter === 'whatsapp_order' && order.paymentStatus !== 'whatsapp_order') {
        return false;
      }
      if (
        orderFilter === 'verified_paid' &&
        order.paymentStatus !== 'verified_paid'
      ) {
        return false;
      }
      if (orderFilter === 'confirmed' && order.status !== 'confirmed') {
        return false;
      }
      if (orderFilter === 'cancelled' && order.status !== 'cancelled') {
        return false;
      }
      if (
        orderFilter === 'receipt_failed' &&
        order.customerReceiptStatus !== 'failed' &&
        order.ownerReceiptStatus !== 'failed'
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

  const handleVerifyOrder = async (orderId: string) => {
    setBusyAction(`verify-${orderId}`);
    try {
      const res = await verifyOrderPayment(orderId);
      if (res.verified) {
        showToast(
          `Payment verified. Customer receipt: ${
            res.customerReceiptSent ? 'sent' : 'failed/pending'
          }, Owner receipt: ${res.ownerReceiptSent ? 'sent' : 'failed/pending'}.`
        );
      } else {
        showToast(res.error || 'Could not verify payment.');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmOrder = async (orderId: string) => {
    setBusyAction(`confirm-${orderId}`);
    try {
      const res = await confirmOrder(orderId);
      if (!res.ok) {
        showToast(res.error || 'Could not confirm order.');
        return;
      }
      showToast('Order confirmed for fulfillment.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCancelOrder = async (orderId: string, reason = '') => {
    setBusyAction(`cancel-${orderId}`);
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
          ? 'Order cancelled and reserved stock restored to inventory.'
          : 'Order cancelled.'
      );
    } finally {
      setBusyAction(null);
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
      if (found) {
        setSelectedReceiptId(found.id);
      } else if (notif.orderNumber) {
        setOrderSearch(notif.orderNumber);
      }
      const targetId =
        isPreOrderNotif || found?.isPreOrder
          ? 'owner-preorders-section'
          : 'owner-orders-section';
      document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    if (isPreOrderNotif) {
      document.getElementById('owner-preorders-section')?.scrollIntoView({ behavior: 'smooth' });
    } else if (notif.targetSection === 'early_access') {
      document.getElementById('owner-early-access-section')?.scrollIntoView({ behavior: 'smooth' });
    } else if (notif.targetSection === 'orders') {
      document.getElementById('owner-orders-section')?.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const handleResendCustomer = async (orderId: string) => {
    setBusyAction(`cust-${orderId}`);
    try {
      const res = await resendCustomerReceipt(orderId);
      showToast(res.message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleResendOwner = async (orderId: string) => {
    setBusyAction(`own-${orderId}`);
    try {
      const res = await resendOwnerReceipt(orderId);
      showToast(res.message);
    } finally {
      setBusyAction(null);
    }
  };

  if (ownerStatus.loading) {
    return (
      <CrescentBackdrop className="min-h-screen text-white flex items-center justify-center">
        <p className="text-xs uppercase tracking-[0.24em] text-[#888892]">
          VERIFYING OWNER SESSION...
        </p>
      </CrescentBackdrop>
    );
  }

  // Independent Owner Gmail + Password Gate
  if (!ownerStatus.authenticated) {
    return (
      <CrescentBackdrop className="min-h-screen text-white flex flex-col justify-between p-6">
        <div className="flex justify-between items-center">
          <button
            type="button"
            onClick={() => navigate('/')}
            className="text-[11px] uppercase tracking-[0.2em] text-[#A0A0AC] hover:text-white transition-colors cursor-pointer"
          >
            ← CRESCENT GATE
          </button>
          {!ownerStatus.usingEnvPassword && !ownerStatus.hasCredentials && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setAuthError('');
                  setUserAuthMode(isClaim ? 'login' : 'claim');
                }}
                className="text-[10px] uppercase tracking-[0.2em] border border-[#282834] px-2.5 py-1 text-[#A0A0AC] hover:text-white transition-colors cursor-pointer"
              >
                {isClaim ? 'SWITCH TO SIGN IN' : 'NEW OWNER SETUP'}
              </button>
            </div>
          )}
        </div>

        <div className="w-full max-w-sm mx-auto bg-[#09090C]/92 border border-[#22222A] p-7 space-y-6 shadow-2xl">
          <div className="text-center space-y-3">
            <div className="flex justify-center">
              <BrandLogo enableSecretAdminTap={false} heightClass="h-8" />
            </div>
            <div className="inline-flex items-center gap-1.5 border border-[#2A2A34] px-2.5 py-1 text-[9px] uppercase tracking-[0.24em] text-[#C26B6E]">
              <ShieldCheck className="h-3 w-3" />
              <span>PRIVATE OWNER APP</span>
            </div>
            {ownerStatus.usingEnvPassword && (
              <div className="inline-block px-2.5 py-0.5 bg-[#14141B] border border-[#2B2B38] text-[9px] uppercase tracking-[0.22em] text-[#A0A0AC]">
                Environment Active (OWNER_PASSWORD)
              </div>
            )}
            <h1 className="font-editorial text-2xl font-medium tracking-tight text-white">
              {isClaim ? 'Setup Owner App Login' : 'Owner Sign In'}
            </h1>
            <p className="text-xs text-[#8E8E99] leading-relaxed">
              {isClaim
                ? 'Set your private Owner Gmail & Password to control store open/close status, live order notifications, and receipts. Kept strictly separate from Admin credentials.'
                : 'Sign in with your Owner Gmail and Password.'}
            </p>
          </div>

          <form onSubmit={handleAuthSubmit} className="space-y-3.5">
            <div className="space-y-1.5">
              <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                OWNER GMAIL / EMAIL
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
                {isClaim ? 'OWNER PASSWORD' : 'PASSWORD'}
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
                  CONFIRM OWNER PASSWORD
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
                  ? 'CREATE & OPEN OWNER APP'
                  : 'ENTER OWNER APP'}
              </span>
            </button>

            <div className="pt-3 border-t border-[#1E1E26] flex items-center justify-between text-[10px] text-[#888894]">
              {!ownerStatus.usingEnvPassword && !ownerStatus.hasCredentials ? (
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
                    Need initial setup? Configure Owner
                  </button>
                )
              ) : (
                <span>Protected by server-side Owner authentication</span>
              )}
              <button
                type="button"
                onClick={() => void refreshOwnerStatus()}
                className="hover:text-white transition-colors cursor-pointer"
              >
                Refresh
              </button>
            </div>
          </form>

          <IosInstallNotice role="owner" compact />
        </div>

        <div />
      </CrescentBackdrop>
    );
  }

  const handleSaveOwnerSettings = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const res = await updateOwnerSettings({
      storeOpen: draftStoreOpen,
      closedMessage: draftClosedMessage,
      ownerEmail: draftOwnerEmail.trim(),
      supportEmail: draftSupportEmail.trim(),
    });
    if (!res.ok) {
      showToast(res.error || 'Could not save Owner settings.');
      return;
    }
    showToast(
      `Owner changes saved. Storefront is ${draftStoreOpen ? 'OPEN' : 'CLOSED'}.`
    );
  };

  const handleDiscardOwnerSettings = () => {
    setDraftStoreOpen(state.settings.storeOpen !== false);
    setDraftClosedMessage(state.settings.closedMessage || '');
    setDraftOwnerEmail(state.settings.ownerEmail || '');
    setDraftSupportEmail(state.settings.supportEmail || '');
    showToast('Unsaved changes discarded.');
  };

  const currency = state.settings.currency || 'MAD';
  const isOpen = draftStoreOpen;

  return (
    <CrescentBackdrop className="min-h-screen text-white flex flex-col">
      {/* Header */}
      <header className="no-print sticky top-0 z-30 bg-[#08080B]/95 border-b border-[#22222A]">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <BrandLogo enableSecretAdminTap={false} heightClass="h-6 sm:h-7" />
            <div className="border-l border-[#26262E] pl-3">
              <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-[#C26B6E]">
                OWNER COMMAND APP
              </p>
              <p className="text-[10px] text-[#888892] truncate max-w-[180px] sm:max-w-none">
                {ownerStatus.authenticatedEmail}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <NotificationCenter
              role="owner"
              onSelectNotification={handleSelectNotification}
            />
            <button
              type="button"
              onClick={() => navigate('/store')}
              className="inline-flex items-center gap-1.5 border border-[#282832] hover:border-white px-3 py-1.5 text-[10px] uppercase tracking-[0.18em] text-white cursor-pointer whitespace-nowrap shrink-0"
            >
              <Eye className="h-3.5 w-3.5" />
              <span>PREVIEW STORE</span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/')}
              className="inline-flex items-center gap-1.5 border border-[#282832] hover:border-white px-3 py-1.5 text-[10px] uppercase tracking-[0.18em] text-[#A0A0AC] hover:text-white cursor-pointer whitespace-nowrap shrink-0"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">GATE</span>
            </button>
            <button
              type="button"
              onClick={() => void logoutOwner()}
              className="inline-flex items-center gap-1.5 border border-[#282832] hover:border-red-400 px-3 py-1.5 text-[10px] uppercase tracking-[0.18em] text-[#888892] hover:text-red-400 cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">SIGN OUT</span>
            </button>
          </div>
        </div>
      </header>

      {toast && (
        <div className="no-print fixed bottom-5 right-5 z-50 flex items-center gap-2 bg-[#141418] border border-white px-4 py-3 text-xs text-white shadow-xl max-w-md">
          <Check className="h-4 w-4 text-[#C26B6E] shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      <main className="no-print flex-1 mx-auto w-full max-w-6xl px-4 sm:px-6 py-8 space-y-8">
        {/* OWNER QUICK NAVIGATION BAR */}
        <nav
          aria-label="Owner dashboard sections"
          className="flex flex-wrap items-center gap-2 bg-[#09090C]/92 border border-[#22222A] p-2.5"
        >
          {[
            { id: 'owner-store-status-section', label: 'STORE STATUS' },
            { id: 'owner-preorders-section', label: 'PRE-ORDERS MANAGEMENT' },
            { id: 'owner-preorder-products-section', label: 'PRODUCT PRE-ORDER SETTINGS' },
            { id: 'owner-social-sounds-section', label: 'SOCIAL MEDIA & SOUNDS' },
            { id: 'owner-orders-section', label: 'ALL ORDERS & RECEIPTS' },
          ].map((navItem) => (
            <button
              key={navItem.id}
              type="button"
              onClick={() =>
                document.getElementById(navItem.id)?.scrollIntoView({ behavior: 'smooth' })
              }
              className="px-3 py-1.5 text-[10px] uppercase tracking-[0.16em] border border-[#24242E] bg-black text-[#D4D4DC] hover:border-white hover:text-white transition-colors cursor-pointer"
            >
              {navItem.label}
            </button>
          ))}
        </nav>

        {/* MASTER STORE OPEN / CLOSE CONTROL & OWNER SETTINGS */}
        <form
          id="owner-store-status-section"
          onSubmit={handleSaveOwnerSettings}
          className="bg-[#09090C]/92 border border-[#24242E] p-6 sm:p-7 space-y-6"
        >
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="space-y-2 max-w-xl">
              <div className="flex items-center gap-2.5">
                <span
                  className={`inline-block h-2.5 w-2.5 rounded-full ${
                    isOpen ? 'bg-emerald-400' : 'bg-red-500'
                  }`}
                />
                <span className="text-[11px] font-semibold uppercase tracking-[0.24em] text-[#A0A0AC]">
                  STOREFRONT STATUS {hasUnsavedOwnerChanges ? '• UNSAVED' : '• SAVED'}
                </span>
              </div>
              <h1 className="font-editorial text-3xl sm:text-4xl font-medium tracking-tight">
                {isOpen ? 'STORE IS OPEN' : 'STORE IS CLOSED'}
              </h1>
              <p className="text-xs text-[#8E8E99] leading-relaxed">
                {isOpen
                  ? 'Visitors who unlock the Early Access gate or browse directly can view the 3D boutique and place worldwide orders.'
                  : 'Visitors trying to reach /boutique or /store are routed to the Store Closed page until you reopen.'}
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setDraftStoreOpen(true)}
                className={`inline-flex items-center justify-center gap-2 px-6 py-4 text-xs font-bold uppercase tracking-[0.2em] border transition-colors cursor-pointer ${
                  isOpen
                    ? 'bg-emerald-500 text-black border-emerald-400'
                    : 'bg-black text-[#A0A0AC] border-[#2A2A34] hover:border-emerald-400 hover:text-emerald-300'
                }`}
              >
                <Power className="h-4 w-4" />
                <span>OPEN STORE</span>
              </button>

              <button
                type="button"
                onClick={() => setDraftStoreOpen(false)}
                className={`inline-flex items-center justify-center gap-2 px-6 py-4 text-xs font-bold uppercase tracking-[0.2em] border transition-colors cursor-pointer ${
                  !isOpen
                    ? 'bg-red-600 text-white border-red-400'
                    : 'bg-black text-[#A0A0AC] border-[#2A2A34] hover:border-red-400 hover:text-red-300'
                }`}
              >
                <Lock className="h-4 w-4" />
                <span>CLOSE STORE</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4 border-t border-[#1D1D24]">
            <div className="md:col-span-1 space-y-1.5">
              <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                OWNER RECEIPT COPY EMAIL
              </label>
              <input
                type="email"
                value={draftOwnerEmail}
                onChange={(e) => setDraftOwnerEmail(e.target.value)}
                placeholder="crescentclub012@gmail.com"
                className="w-full bg-black border border-[#26262E] px-3.5 py-2.5 text-xs text-white focus:border-white focus:outline-none"
              />
            </div>

            <div className="md:col-span-1 space-y-1.5">
              <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                CUSTOMER SUPPORT EMAIL
              </label>
              <input
                type="email"
                value={draftSupportEmail}
                onChange={(e) => setDraftSupportEmail(e.target.value)}
                placeholder="crescentclub012@gmail.com"
                className="w-full bg-black border border-[#26262E] px-3.5 py-2.5 text-xs text-white focus:border-white focus:outline-none"
              />
            </div>

            <div className="md:col-span-1 space-y-1.5">
              <label className="block text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                CLOSED PAGE MESSAGE
              </label>
              <input
                type="text"
                value={draftClosedMessage}
                onChange={(e) => setDraftClosedMessage(e.target.value)}
                className="w-full bg-black border border-[#26262E] px-3.5 py-2.5 text-xs text-white focus:border-white focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#1D1D24]">
            <span className="text-[11px] text-[#8E8E99]">
              {hasUnsavedOwnerChanges
                ? 'You have unsaved Owner changes.'
                : 'All Owner settings are saved.'}
            </span>

            <div className="flex items-center gap-2.5">
              {hasUnsavedOwnerChanges && (
                <button
                  type="button"
                  onClick={handleDiscardOwnerSettings}
                  className="border border-[#2A2A34] hover:border-white px-4 py-2.5 text-[10px] uppercase tracking-[0.18em] text-[#A0A0AC] hover:text-white cursor-pointer"
                >
                  DISCARD
                </button>
              )}
              <button
                type="submit"
                className={`inline-flex items-center gap-2 px-5 py-2.5 text-[11px] font-semibold uppercase tracking-[0.2em] transition-colors cursor-pointer ${
                  hasUnsavedOwnerChanges
                    ? 'bg-[#8A3B3E] text-white hover:bg-[#9E4548]'
                    : 'bg-white text-black hover:bg-[#E5E5E5]'
                }`}
              >
                <Save className="h-3.5 w-3.5" />
                <span>SAVE CHANGES</span>
              </button>
            </div>
          </div>
        </form>

        {/* NOTIFICATION KPI STRIP */}
        <section className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="bg-[#09090C]/92 border border-[#22222A] p-4 space-y-1">
            <div className="flex items-center justify-between text-[#888892]">
              <span className="text-[10px] uppercase tracking-[0.18em]">NEW ORDERS</span>
              <ShoppingBag className="h-3.5 w-3.5" />
            </div>
            <p className="text-2xl font-semibold tabular-nums">{state.orders.length}</p>
            <p className="text-[10px] text-[#C26B6E]">
              {pendingOrders.length} awaiting action
            </p>
          </div>

          <div className="bg-[#09090C]/92 border border-[#22222A] p-4 space-y-1">
            <div className="flex items-center justify-between text-[#888892]">
              <span className="text-[10px] uppercase tracking-[0.18em]">VERIFIED PAID</span>
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
            </div>
            <p className="text-2xl font-semibold tabular-nums">{verifiedPaidOrders.length}</p>
            <p className="text-[10px] text-[#8E8E99] tabular-nums">
              {formatMoney(totalRevenue, currency)} total
            </p>
          </div>

          <div className="bg-[#09090C]/92 border border-[#22222A] p-4 space-y-1">
            <div className="flex items-center justify-between text-[#888892]">
              <span className="text-[10px] uppercase tracking-[0.18em]">EARLY ACCESS</span>
              <Users className="h-3.5 w-3.5" />
            </div>
            <p className="text-2xl font-semibold tabular-nums">{state.subscribers.length}</p>
            <p className="text-[10px] text-[#8E8E99]">
              {pendingAccessRequests.length} pending review
            </p>
          </div>

          <div className="bg-[#09090C]/92 border border-[#22222A] p-4 space-y-1">
            <div className="flex items-center justify-between text-[#888892]">
              <span className="text-[10px] uppercase tracking-[0.18em]">LOW STOCK</span>
              <Package className="h-3.5 w-3.5 text-[#C26B6E]" />
            </div>
            <p className="text-2xl font-semibold tabular-nums">{lowStockProducts.length}</p>
            <p className="text-[10px] text-[#8E8E99]">Items with ≤ 3 left</p>
          </div>

          <div className="col-span-2 lg:col-span-1 bg-[#09090C]/92 border border-[#22222A] p-4 space-y-1">
            <div className="flex items-center justify-between text-[#888892]">
              <span className="text-[10px] uppercase tracking-[0.18em]">EMAIL ALERTS</span>
              <AlertTriangle
                className={`h-3.5 w-3.5 ${
                  emailFailures.total > 0 ? 'text-red-400' : 'text-emerald-400'
                }`}
              />
            </div>
            <p className="text-2xl font-semibold tabular-nums">{emailFailures.total}</p>
            <p className="text-[10px] text-[#8E8E99]">
              {emailFailures.total > 0 ? 'Delivery failures to inspect' : 'All emails healthy'}
            </p>
          </div>
        </section>

        {/* LIVE ALERTS GRID: LOW STOCK, ACCESS REQUESTS & EMAIL FAILURES */}
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Email Failures Feed */}
          <div className="bg-[#09090C]/92 border border-[#22222A] p-5 space-y-3">
            <div className="flex items-center gap-2 border-b border-[#1D1D24] pb-3">
              <Bell className="h-4 w-4 text-red-400" />
              <h2 className="font-editorial text-lg">Email Delivery Failures</h2>
            </div>

            {emailFailures.total === 0 ? (
              <p className="text-xs text-[#7E7E8A] py-4">
                No failed Resend dispatches recorded.
              </p>
            ) : (
              <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                {emailFailures.failedOrders.map((item) => (
                  <div
                    key={item.id}
                    className="bg-black border border-red-900/50 p-3 space-y-1.5"
                  >
                    <p className="text-[11px] font-semibold text-white">{item.target}</p>
                    <p className="text-[11px] text-red-400">{item.error}</p>
                    <button
                      type="button"
                      onClick={() => setSelectedReceiptId(item.orderId)}
                      className="text-[10px] uppercase tracking-[0.16em] text-[#C26B6E] underline cursor-pointer"
                    >
                      Inspect Receipt & Retry
                    </button>
                  </div>
                ))}
                {emailFailures.failedSubs.map((item) => (
                  <div
                    key={item.id}
                    className="bg-black border border-red-900/50 p-3 space-y-1.5"
                  >
                    <p className="text-[11px] font-semibold text-white">{item.target}</p>
                    <p className="text-[11px] text-red-400">{item.error}</p>
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await sendCodeToSubscriber(item.subId);
                        showToast(res.message);
                      }}
                      className="text-[10px] uppercase tracking-[0.16em] text-[#C26B6E] underline cursor-pointer"
                    >
                      Retry Passcode Email
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Low Stock Alerts */}
          <div className="bg-[#09090C]/92 border border-[#22222A] p-5 space-y-3">
            <div className="flex items-center gap-2 border-b border-[#1D1D24] pb-3">
              <Package className="h-4 w-4 text-[#C26B6E]" />
              <h2 className="font-editorial text-lg">Low-Stock Alerts</h2>
            </div>

            {lowStockProducts.length === 0 ? (
              <p className="text-xs text-[#7E7E8A] py-4">
                All catalog items have healthy inventory levels.
              </p>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                {lowStockProducts.map((p) => (
                  <div
                    key={p.id}
                    className="bg-black border border-[#1E1E24] p-2.5 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <img
                        src={p.imageUrl}
                        alt={p.title}
                        className="h-9 w-9 object-contain bg-black border border-[#1F1F26] shrink-0"
                      />
                      <span className="text-[11px] uppercase tracking-[0.08em] text-white truncate">
                        {p.title}
                      </span>
                    </div>
                    <span
                      className={`text-[10px] font-semibold uppercase tracking-[0.14em] shrink-0 ${
                        p.stock <= 0 ? 'text-red-400' : 'text-[#C26B6E]'
                      }`}
                    >
                      {p.stock <= 0 ? 'SOLD OUT' : `${p.stock} LEFT`}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Recent Early Access Requests */}
          <div
            id="owner-early-access-section"
            className="bg-[#09090C]/92 border border-[#22222A] p-5 space-y-3"
          >
            <div className="flex items-center gap-2 border-b border-[#1D1D24] pb-3">
              <Users className="h-4 w-4 text-white" />
              <h2 className="font-editorial text-lg">Early Access Feed</h2>
            </div>

            {state.subscribers.length === 0 ? (
              <p className="text-xs text-[#7E7E8A] py-4">
                No Early Access requests submitted yet.
              </p>
            ) : (
              <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                {state.subscribers.slice(0, 12).map((sub) => {
                  const flag = sub.countryCode
                    ? getCountryByCode(sub.countryCode).flag
                    : '';
                  return (
                    <div
                      key={sub.id}
                      className="bg-black border border-[#1E1E24] p-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs text-white truncate">
                          {flag ? `${flag} ` : ''}
                          {sub.contact}
                        </p>
                        <p className="text-[10px] text-[#7E7E8A] uppercase">
                          {sub.type} • {sub.status}
                        </p>
                      </div>
                      <span
                        className={`text-[9px] uppercase tracking-[0.14em] px-2 py-0.5 border shrink-0 ${
                          sub.emailStatus === 'sent'
                            ? 'border-emerald-500/40 text-emerald-400'
                            : sub.emailStatus === 'failed'
                            ? 'border-red-500/40 text-red-400'
                            : 'border-[#2A2A34] text-[#8E8E99]'
                        }`}
                      >
                        {sub.type === 'phone' ? 'PHONE' : sub.emailStatus || 'PENDING'}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {/* OWNER PRE-ORDERS MANAGEMENT SECTION */}
        <section
          id="owner-preorders-section"
          className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-5"
        >
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-[#1D1D24] pb-4">
            <div>
              <div className="flex items-center gap-2">
                <CalendarClock className="h-4 w-4 text-[#C26B6E]" />
                <h2 className="font-editorial text-2xl text-white">
                  Pre-Orders Queue &amp; Manual Bank Transfers
                </h2>
              </div>
              <p className="text-xs text-[#8E8E99] mt-0.5">
                Verify bank transfers, reject invalid receipts to release slots, update pre-order fulfillment status, and audit full history.
              </p>
            </div>
          </div>

          <PreOrdersManagerPanel
            roleLabel="Owner"
            onViewOrder={(order) => setSelectedReceiptId(order.id)}
            onToast={showToast}
          />
        </section>

        {/* OWNER-ONLY PRODUCT PRE-ORDER CONTROLS */}
        <OwnerProductPreOrdersPanel onToast={showToast} />

        {/* OWNER-ONLY SOCIAL MEDIA LINKS (13 PLATFORMS) & DASHBOARD NOTIFICATION SOUNDS */}
        <OwnerSocialAndSoundsPanel onToast={showToast} />

        {/* FULL ORDER HISTORY & RECEIPT MANAGEMENT */}
        <section
          id="owner-orders-section"
          className="bg-[#09090C]/92 border border-[#22222A] p-6 space-y-5"
        >
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[#1D1D24] pb-4">
            <div>
              <h2 className="font-editorial text-2xl text-white">
                Orders & Official Receipts
              </h2>
              <p className="text-xs text-[#8E8E99] mt-0.5">
                Inspect full international shipping details, confirm NardoPay settlements, and print or resend receipts.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#7A7A86]" />
                <input
                  type="text"
                  value={orderSearch}
                  onChange={(e) => setOrderSearch(e.target.value)}
                  placeholder="Order #, email, phone..."
                  className="bg-black border border-[#26262E] pl-8 pr-3 py-2 text-xs text-white placeholder:text-[#60606B] focus:border-white focus:outline-none"
                />
              </div>

              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'pending_verification', label: 'Pending NardoPay' },
                  { id: 'whatsapp_order', label: 'WhatsApp Order' },
                  { id: 'verified_paid', label: 'Paid' },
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
            <p className="py-12 text-center text-xs text-[#7E7E8A]">
              No matching orders found.
            </p>
          ) : (
            <div className="space-y-3">
              {filteredOrders.map((order) => {
                const isPaid = order.paymentStatus === 'verified_paid';
                return (
                  <div
                    key={order.id}
                    className="bg-black border border-[#1E1E24] p-4 space-y-3"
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
                          <span className="inline-flex items-center px-2 py-0.5 text-[9px] uppercase tracking-[0.16em] border border-[#2A2A34] text-[#B5B5C0]">
                            STATUS: {(order.fulfillmentStatus || order.status).replace(/_/g, ' ')}
                          </span>
                          <span className="text-[10px] text-[#7E7E8A]">
                            {new Date(order.createdAt).toLocaleString()}
                          </span>
                        </div>
                        <p className="text-xs text-[#D4D4DC]">
                          {order.customerName} • {order.customerEmail || 'no email'} •{' '}
                          <span className="tabular-nums">{order.phone}</span>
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
                          aria-label={`Order ${order.orderNumber} fulfillment status`}
                          className="bg-[#0B0B0F] border border-[#26262E] px-2.5 py-2 text-[10px] uppercase tracking-[0.16em] text-white focus:border-white focus:outline-none disabled:opacity-50"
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
                          <span>OPEN RECEIPT</span>
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#16161C] text-[11px]">
                      <div className="flex flex-wrap items-center gap-3 text-[#8E8E99]">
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
                        {formatMoney(order.total, order.currency)}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {order.status !== 'cancelled' && order.status !== 'confirmed' && (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => void handleConfirmOrder(order.id)}
                          className="inline-flex items-center gap-1.5 border border-emerald-500/50 bg-emerald-950/30 hover:border-emerald-400 px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-emerald-300 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          <span>
                            {busyAction === `confirm-${order.id}`
                              ? 'CONFIRMING...'
                              : 'CONFIRM ORDER'}
                          </span>
                        </button>
                      )}
                      {order.status !== 'cancelled' && !isPaid && (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => void handleVerifyOrder(order.id)}
                          className="inline-flex items-center gap-1.5 bg-[#8A3B3E] text-white hover:bg-[#9E4548] px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.16em] cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          <span>
                            {busyAction === `verify-${order.id}`
                              ? 'CHECKING...'
                              : order.paymentMethod === 'nardo_pay'
                              ? 'CHECK NARDOPAY STATUS'
                              : 'VERIFY WHATSAPP ORDER'}
                          </span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => void handleResendCustomer(order.id)}
                        className="inline-flex items-center gap-1.5 border border-[#282832] hover:border-white px-3 py-1.5 text-[10px] uppercase tracking-[0.16em] text-white cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <Mail className="h-3 w-3" />
                        <span>RESEND CUSTOMER</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => void handleResendOwner(order.id)}
                        className="inline-flex items-center gap-1.5 border border-[#282832] hover:border-white px-3 py-1.5 text-[10px] uppercase tracking-[0.16em] text-white cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <Send className="h-3 w-3" />
                        <span>RESEND OWNER</span>
                      </button>
                      {order.status !== 'cancelled' && (
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() => {
                            setCancelTargetId(order.id);
                            setCancelReasonText('');
                          }}
                          className="inline-flex items-center gap-1.5 border border-red-900/70 hover:border-red-400 px-3 py-1.5 text-[10px] uppercase tracking-[0.16em] text-red-400 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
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
                            disabled={busyAction !== null}
                            onClick={() => void handleCancelOrder(order.id, cancelReasonText)}
                            className="bg-red-600 hover:bg-red-500 text-white px-3.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.16em] cursor-pointer whitespace-nowrap shrink-0"
                          >
                            {busyAction === `cancel-${order.id}` ? 'CANCELLING...' : 'CONFIRM CANCEL'}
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
        </section>
      </main>

      <OrderReceiptModal
        order={selectedReceiptOrder}
        onClose={() => setSelectedReceiptId(null)}
        showStaffActions
        onVerifyPayment={handleVerifyOrder}
        onConfirmOrder={handleConfirmOrder}
        onCancelOrder={handleCancelOrder}
        onResendCustomer={handleResendCustomer}
        onResendOwner={handleResendOwner}
        busyAction={busyAction}
      />
    </CrescentBackdrop>
  );
}
