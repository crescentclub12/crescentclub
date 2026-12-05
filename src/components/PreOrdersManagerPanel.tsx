import React, { useMemo, useState } from 'react';
import {
  Ban,
  CalendarClock,
  CheckCircle2,
  Clock,
  Eye,
  History,
  MessageCircle,
  PackageCheck,
  Search,
  Truck,
  X,
} from 'lucide-react';
import { useClub } from '../lib/authContext.tsx';
import { buildWhatsAppOrderUrl, formatMoney } from '../lib/clubData.ts';
import type {
  ClubOrder,
  OrderFulfillmentStatus,
  OrderHistoryEntry,
} from '../types.ts';

type PreOrderFilter =
  | 'all'
  | 'awaiting_bank_transfer'
  | 'payment_submitted'
  | 'verified_paid'
  | 'payment_rejected'
  | 'shipped'
  | 'cancelled';

const FULFILLMENT_OPTIONS: Array<{ value: OrderFulfillmentStatus; label: string }> = [
  { value: 'pending', label: 'PENDING' },
  { value: 'preorder_confirmed', label: 'PRE-ORDER CONFIRMED' },
  { value: 'preparing', label: 'PREPARING' },
  { value: 'ready_to_ship', label: 'READY TO SHIP' },
  { value: 'shipped', label: 'SHIPPED' },
  { value: 'delivered', label: 'DELIVERED' },
  { value: 'cancelled', label: 'CANCELLED' },
];

interface PreOrdersManagerPanelProps {
  onViewOrder: (order: ClubOrder) => void;
  onToast?: (msg: string) => void;
  roleLabel?: 'Owner' | 'Admin' | 'Staff';
}

export function PreOrdersManagerPanel({
  onViewOrder,
  onToast,
  roleLabel = 'Staff',
}: PreOrdersManagerPanelProps) {
  const {
    state,
    verifyManualPayment,
    rejectOrderPayment,
    updateOrderFulfillment,
    cancelOrder,
    fetchOrderHistory,
    refreshOrdersAndStaffData,
  } = useClub();

  const [filter, setFilter] = useState<PreOrderFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [transferRefDrafts, setTransferRefDrafts] = useState<Record<string, string>>({});
  const [rejectTargetId, setRejectTargetId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [cancelTargetId, setCancelTargetId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [expandedHistoryId, setExpandedHistoryId] = useState<string | null>(null);
  const [historyByOrder, setHistoryByOrder] = useState<Record<string, OrderHistoryEntry[]>>({});
  const [historyLoadingId, setHistoryLoadingId] = useState<string | null>(null);

  const preOrders = useMemo(
    () =>
      state.orders.filter(
        (o) => Boolean(o.isPreOrder) || (Array.isArray(o.items) && o.items.some((i) => i.isPreOrder))
      ),
    [state.orders]
  );

  const stats = useMemo(() => {
    let awaitingReview = 0;
    let confirmed = 0;
    let shipped = 0;
    for (const o of preOrders) {
      if (
        o.status !== 'cancelled' &&
        (o.paymentStatus === 'awaiting_bank_transfer' ||
          o.paymentStatus === 'payment_submitted' ||
          o.paymentStatus === 'pending_verification')
      ) {
        awaitingReview += 1;
      }
      if (
        o.status !== 'cancelled' &&
        (o.paymentStatus === 'verified_paid' || o.fulfillmentStatus === 'preorder_confirmed')
      ) {
        confirmed += 1;
      }
      if (o.fulfillmentStatus === 'shipped' || o.fulfillmentStatus === 'delivered') {
        shipped += 1;
      }
    }
    return {
      total: preOrders.length,
      awaitingReview,
      confirmed,
      shipped,
    };
  }, [preOrders]);

  const filteredPreOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return preOrders.filter((order) => {
      if (filter === 'awaiting_bank_transfer' && order.paymentStatus !== 'awaiting_bank_transfer') {
        return false;
      }
      if (filter === 'payment_submitted' && order.paymentStatus !== 'payment_submitted') {
        return false;
      }
      if (filter === 'verified_paid' && order.paymentStatus !== 'verified_paid') {
        return false;
      }
      if (filter === 'payment_rejected' && order.paymentStatus !== 'payment_rejected') {
        return false;
      }
      if (
        filter === 'shipped' &&
        order.fulfillmentStatus !== 'shipped' &&
        order.fulfillmentStatus !== 'delivered'
      ) {
        return false;
      }
      if (
        filter === 'cancelled' &&
        order.status !== 'cancelled' &&
        order.fulfillmentStatus !== 'cancelled'
      ) {
        return false;
      }
      if (!q) return true;
      return (
        order.orderNumber.toLowerCase().includes(q) ||
        order.customerName.toLowerCase().includes(q) ||
        (order.customerEmail || '').toLowerCase().includes(q) ||
        (order.phone || '').toLowerCase().includes(q) ||
        (order.transferReference || '').toLowerCase().includes(q) ||
        order.items.some((item) => item.title.toLowerCase().includes(q))
      );
    });
  }, [filter, preOrders, searchQuery]);

  const loadHistoryForOrder = async (orderId: string, toggle = false) => {
    if (toggle && expandedHistoryId === orderId) {
      setExpandedHistoryId(null);
      return;
    }
    setExpandedHistoryId(orderId);
    setHistoryLoadingId(orderId);
    try {
      const res = await fetchOrderHistory(orderId);
      if (res.ok) {
        setHistoryByOrder((prev) => ({ ...prev, [orderId]: res.history }));
      } else if (res.error) {
        onToast?.(res.error);
      }
    } finally {
      setHistoryLoadingId(null);
    }
  };

  const handleVerifyManual = async (order: ClubOrder) => {
    setBusyId(`verify-${order.id}`);
    try {
      const refVal = (transferRefDrafts[order.id] ?? order.transferReference ?? '').trim();
      const res = await verifyManualPayment(order.id, {
        transferReference: refVal || undefined,
      });
      if (!res.ok) {
        onToast?.(res.error || 'Could not verify bank transfer.');
        return;
      }
      onToast?.(
        res.alreadyVerified
          ? 'Pre-order payment was already verified.'
          : `Verified payment for ${order.orderNumber}. Pre-order confirmed & email receipt dispatched.`
      );
      if (expandedHistoryId === order.id) {
        await loadHistoryForOrder(order.id, false);
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleRejectPayment = async (order: ClubOrder) => {
    setBusyId(`reject-${order.id}`);
    try {
      const res = await rejectOrderPayment(order.id, rejectReason.trim() || 'Bank transfer payment could not be verified');
      if (!res.ok) {
        onToast?.(res.error || 'Could not reject payment.');
        return;
      }
      setRejectTargetId(null);
      setRejectReason('');
      await refreshOrdersAndStaffData();
      onToast?.(
        res.capacityReleased
          ? `Payment rejected for ${order.orderNumber}. Reserved pre-order slots released back to catalog.`
          : `Payment marked rejected for ${order.orderNumber}.`
      );
      if (expandedHistoryId === order.id) {
        await loadHistoryForOrder(order.id, false);
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleFulfillmentChange = async (
    order: ClubOrder,
    nextStatus: OrderFulfillmentStatus
  ) => {
    if (nextStatus === 'cancelled') {
      setCancelTargetId(order.id);
      setCancelReason('');
      return;
    }
    setBusyId(`fulfill-${order.id}`);
    try {
      const res = await updateOrderFulfillment(order.id, nextStatus);
      if (!res.ok) {
        onToast?.(res.error || 'Could not update pre-order fulfillment status.');
        return;
      }
      onToast?.(
        `${order.orderNumber} fulfillment updated to ${nextStatus.replace(/_/g, ' ').toUpperCase()}.`
      );
      if (expandedHistoryId === order.id) {
        await loadHistoryForOrder(order.id, false);
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmCancel = async (order: ClubOrder) => {
    setBusyId(`cancel-${order.id}`);
    try {
      const res = await cancelOrder(order.id, cancelReason.trim());
      if (!res.ok) {
        onToast?.(res.error || 'Could not cancel pre-order.');
        return;
      }
      setCancelTargetId(null);
      setCancelReason('');
      await refreshOrdersAndStaffData();
      onToast?.(
        `Pre-order ${order.orderNumber} cancelled and allocated pre-order slots released.`
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-black border border-[#1E1E26] p-3.5 space-y-1">
          <div className="flex items-center justify-between text-[#888892]">
            <span className="text-[10px] uppercase tracking-[0.18em]">TOTAL PRE-ORDERS</span>
            <CalendarClock className="h-3.5 w-3.5" />
          </div>
          <p className="text-2xl font-semibold text-white tabular-nums">{stats.total}</p>
        </div>

        <div className="bg-black border border-[#1E1E26] p-3.5 space-y-1">
          <div className="flex items-center justify-between text-[#C26B6E]">
            <span className="text-[10px] uppercase tracking-[0.18em]">AWAITING REVIEW</span>
            <Clock className="h-3.5 w-3.5" />
          </div>
          <p className="text-2xl font-semibold text-white tabular-nums">{stats.awaitingReview}</p>
        </div>

        <div className="bg-black border border-[#1E1E26] p-3.5 space-y-1">
          <div className="flex items-center justify-between text-emerald-400">
            <span className="text-[10px] uppercase tracking-[0.18em]">CONFIRMED PAID</span>
            <PackageCheck className="h-3.5 w-3.5" />
          </div>
          <p className="text-2xl font-semibold text-white tabular-nums">{stats.confirmed}</p>
        </div>

        <div className="bg-black border border-[#1E1E26] p-3.5 space-y-1">
          <div className="flex items-center justify-between text-white">
            <span className="text-[10px] uppercase tracking-[0.18em]">SHIPPED</span>
            <Truck className="h-3.5 w-3.5" />
          </div>
          <p className="text-2xl font-semibold text-white tabular-nums">{stats.shipped}</p>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-black border border-[#1E1E26] p-3.5">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#7A7A86]" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search pre-order #, customer, email, phone, transfer ref..."
            className="w-full bg-[#09090C] border border-[#26262E] pl-9 pr-3 py-2 text-xs text-white placeholder:text-[#60606B] focus:border-white focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'awaiting_bank_transfer', label: 'Awaiting Transfer' },
              { id: 'payment_submitted', label: 'Ref Submitted' },
              { id: 'verified_paid', label: 'Verified Paid' },
              { id: 'payment_rejected', label: 'Rejected' },
              { id: 'shipped', label: 'Shipped' },
              { id: 'cancelled', label: 'Cancelled' },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={`px-2.5 py-1.5 text-[10px] uppercase tracking-[0.15em] border cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                filter === f.id
                  ? 'bg-white text-black border-white font-semibold'
                  : 'bg-[#09090C] text-[#9A9AA6] border-[#26262E] hover:text-white'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Pre-Orders List */}
      {filteredPreOrders.length === 0 ? (
        <div className="bg-black border border-[#1E1E24] py-12 text-center space-y-2">
          <CalendarClock className="h-6 w-6 text-[#3E3E4A] mx-auto" />
          <p className="text-xs uppercase tracking-[0.18em] text-[#8E8E99]">
            NO PRE-ORDERS IN THIS VIEW
          </p>
          <p className="text-[11px] text-[#686874]">
            Pre-orders placed via NardoPay or WhatsApp Bank Transfer appear here with allocation & payment verification controls.
          </p>
        </div>
      ) : (
        <div className="space-y-3.5">
          {filteredPreOrders.map((order) => {
            const isPaid = order.paymentStatus === 'verified_paid';
            const isRejected = order.paymentStatus === 'payment_rejected';
            const isCancelled =
              order.status === 'cancelled' || order.fulfillmentStatus === 'cancelled';
            const isNardo = order.paymentMethod === 'nardo_pay';
            const canVerifyManual =
              !isNardo && !isCancelled && !isPaid && !isRejected;
            const canRejectManual = !isCancelled && !isPaid && !isRejected;
            const currentFulfillment: OrderFulfillmentStatus =
              order.fulfillmentStatus ||
              (isCancelled
                ? 'cancelled'
                : order.status === 'shipped'
                ? 'shipped'
                : order.status === 'delivered' || order.status === 'completed'
                ? 'delivered'
                : order.status === 'confirmed'
                ? 'preorder_confirmed'
                : 'pending');

            const expectedShipDate =
              order.expectedShippingDate ||
              order.items.find((i) => i.expectedShippingDate)?.expectedShippingDate ||
              'TBA';

            const customerWaUrl = order.phone
              ? buildWhatsAppOrderUrl(
                  order.phone,
                  `Hello ${order.customerName}, regarding your CRESCENT CLUB pre-order ${order.orderNumber}.`
                )
              : '';

            const paymentStatusLabel = isPaid
              ? 'VERIFIED PAID'
              : order.paymentStatus === 'payment_submitted'
              ? 'PAYMENT SUBMITTED'
              : order.paymentStatus === 'awaiting_bank_transfer'
              ? 'AWAITING BANK TRANSFER'
              : isRejected
              ? 'PAYMENT REJECTED'
              : order.paymentStatus === 'failed'
              ? 'PAYMENT FAILED'
              : isNardo
              ? 'PENDING NARDOPAY'
              : 'PENDING VERIFICATION';

            const fulfillmentLabel = currentFulfillment.replace(/_/g, ' ').toUpperCase();
            const historyList = historyByOrder[order.id] || [];
            const isHistoryOpen = expandedHistoryId === order.id;

            return (
              <div
                key={order.id}
                className="bg-black border border-[#22222C] p-4 sm:p-5 space-y-3.5"
              >
                {/* Header Row */}
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="bg-white text-black px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.18em]">
                        PRE-ORDER
                      </span>
                      <span className="text-xs font-semibold uppercase tracking-[0.16em] text-white tabular-nums">
                        {order.orderNumber}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 text-[9px] uppercase tracking-[0.16em] border ${
                          isPaid
                            ? 'border-emerald-500/40 text-emerald-400'
                            : isRejected || order.paymentStatus === 'failed'
                            ? 'border-red-500/40 text-red-400'
                            : order.paymentStatus === 'payment_submitted'
                            ? 'border-white/50 text-white'
                            : 'border-[#C26B6E]/50 text-[#C26B6E]'
                        }`}
                      >
                        {isPaid ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : isRejected ? (
                          <Ban className="h-3 w-3" />
                        ) : (
                          <Clock className="h-3 w-3" />
                        )}
                        {paymentStatusLabel}
                      </span>
                      <span
                        className={`inline-flex items-center px-2 py-0.5 text-[9px] uppercase tracking-[0.16em] border ${
                          isCancelled
                            ? 'border-red-500/40 text-red-400'
                            : currentFulfillment === 'shipped' ||
                              currentFulfillment === 'delivered' ||
                              currentFulfillment === 'preorder_confirmed'
                            ? 'border-emerald-500/40 text-emerald-300'
                            : 'border-[#2E2E3A] text-[#C4C4D0]'
                        }`}
                      >
                        FULFILLMENT: {fulfillmentLabel}
                      </span>
                    </div>

                    <p className="text-xs text-white">
                      {order.customerName} •{' '}
                      <span className="text-[#A4A4B0]">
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

                  {/* Fulfillment & Details Controls */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <select
                      value={currentFulfillment}
                      disabled={isCancelled || busyId !== null}
                      onChange={(e) =>
                        void handleFulfillmentChange(
                          order,
                          e.target.value as OrderFulfillmentStatus
                        )
                      }
                      aria-label={`Pre-order ${order.orderNumber} fulfillment status`}
                      className="bg-[#0B0B0F] border border-[#2C2C38] px-2.5 py-2 text-[10px] uppercase tracking-[0.15em] text-white focus:border-white focus:outline-none disabled:opacity-50"
                    >
                      {FULFILLMENT_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>

                    <button
                      type="button"
                      onClick={() => onViewOrder(order)}
                      className="inline-flex items-center gap-1.5 border border-white px-3 py-2 text-[10px] uppercase tracking-[0.16em] text-white hover:bg-white hover:text-black transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>VIEW DETAILS</span>
                    </button>
                  </div>
                </div>

                {/* Rejection / Cancellation Alert */}
                {isRejected && (
                  <div className="border border-red-900/60 bg-red-950/25 px-3 py-2 text-[11px] text-red-300 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      Payment Rejected
                      {order.paymentRejectionReason
                        ? `: ${order.paymentRejectionReason}`
                        : ''}
                    </span>
                    <span className="text-[10px] uppercase tracking-[0.14em] text-[#B5B5C0]">
                      PRE-ORDER SLOTS RELEASED
                    </span>
                  </div>
                )}

                {/* Items & Metadata Strip */}
                <div className="border-y border-[#1A1A22] py-2.5 space-y-1.5 text-xs">
                  {order.items.map((item, idx) => (
                    <div
                      key={`${order.id}-item-${idx}`}
                      className="flex flex-wrap items-center justify-between gap-2 text-[#D4D4DC]"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span>
                          {item.quantity}x {item.title} ({item.size})
                        </span>
                        {item.isPreOrder && (
                          <span className="text-[9px] uppercase tracking-[0.16em] text-[#8E8E99] border border-[#24242E] px-1.5 py-0.5">
                            EST. SHIP {item.expectedShippingDate || expectedShipDate}
                          </span>
                        )}
                      </div>
                      <span className="tabular-nums">
                        {formatMoney(item.unitPrice * item.quantity, order.currency)}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 text-[11px]">
                  <div className="flex flex-wrap items-center gap-4 text-[#8E8E99]">
                    <span>
                      Method:{' '}
                      <strong className="text-white">
                        {isNardo ? 'NardoPay (Upfront)' : 'WhatsApp Bank Transfer'}
                      </strong>
                    </span>
                    <span>
                      Expected Shipping:{' '}
                      <strong className="text-white">{expectedShipDate}</strong>
                    </span>
                    {order.transferReference && (
                      <span>
                        Transfer Ref:{' '}
                        <strong className="text-white font-mono">
                          {order.transferReference}
                        </strong>
                      </span>
                    )}
                    <span className="text-[#7E7E8A]">
                      {new Date(order.createdAt).toLocaleString()}
                    </span>
                  </div>

                  <span className="font-semibold text-white tabular-nums text-xs">
                    TOTAL: {formatMoney(order.total, order.currency)}
                  </span>
                </div>

                {/* Action Bar */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {canVerifyManual && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <input
                        type="text"
                        value={
                          transferRefDrafts[order.id] ?? order.transferReference ?? ''
                        }
                        onChange={(e) =>
                          setTransferRefDrafts((prev) => ({
                            ...prev,
                            [order.id]: e.target.value,
                          }))
                        }
                        placeholder="Bank ref (optional)"
                        aria-label={`Bank transfer reference for ${order.orderNumber}`}
                        className="bg-[#0B0B0F] border border-[#282834] px-2.5 py-1.5 text-[11px] text-white placeholder:text-[#666672] focus:border-white focus:outline-none w-36"
                      />
                      <button
                        type="button"
                        disabled={busyId !== null}
                        onClick={() => void handleVerifyManual(order)}
                        className="inline-flex items-center gap-1.5 border border-emerald-500/50 bg-emerald-950/35 hover:border-emerald-400 px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-emerald-300 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>
                          {busyId === `verify-${order.id}`
                            ? 'VERIFYING...'
                            : 'VERIFY PAYMENT'}
                        </span>
                      </button>
                    </div>
                  )}

                  {isNardo && !isPaid && !isCancelled && (
                    <span className="text-[10px] uppercase tracking-[0.14em] text-[#A0A0AC] border border-[#262632] px-2.5 py-1.5">
                      NardoPay Auto-Verification Only (Use Details)
                    </span>
                  )}

                  {canRejectManual && (
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => {
                        setRejectTargetId(order.id);
                        setRejectReason('');
                      }}
                      className="inline-flex items-center gap-1.5 border border-red-900/70 hover:border-red-400 px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.16em] text-red-400 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <Ban className="h-3.5 w-3.5" />
                      <span>REJECT PAYMENT</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void loadHistoryForOrder(order.id, true)}
                    className="inline-flex items-center gap-1.5 border border-[#282832] hover:border-white px-3 py-1.5 text-[10px] uppercase tracking-[0.16em] text-[#D4D4DC] hover:text-white cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <History className="h-3.5 w-3.5" />
                    <span>{isHistoryOpen ? 'HIDE HISTORY' : 'ORDER HISTORY'}</span>
                  </button>

                  {customerWaUrl && (
                    <a
                      href={customerWaUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 border border-[#282832] hover:border-white px-3 py-1.5 text-[10px] uppercase tracking-[0.16em] text-white ml-auto whitespace-nowrap shrink-0"
                    >
                      <MessageCircle className="h-3.5 w-3.5" />
                      <span>OPEN WHATSAPP CHAT</span>
                    </a>
                  )}
                </div>

                {/* Inline Reject Payment Prompt */}
                {rejectTargetId === order.id && (
                  <div className="border border-red-900/60 bg-red-950/20 p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-red-300">
                        REJECT PAYMENT FOR {order.orderNumber} ({roleLabel.toUpperCase()} — RELEASES RESERVED SLOTS)
                      </p>
                      <button
                        type="button"
                        onClick={() => setRejectTargetId(null)}
                        className="text-[#888892] hover:text-white cursor-pointer"
                        aria-label="Dismiss payment rejection prompt"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        placeholder="Rejection reason (e.g. transfer not received after deadline)..."
                        className="flex-1 bg-[#09090B] border border-[#2A2A32] px-3 py-1.5 text-xs text-white focus:border-red-400 focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={busyId !== null}
                        onClick={() => void handleRejectPayment(order)}
                        className="bg-red-600 hover:bg-red-500 text-white px-3.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.16em] cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {busyId === `reject-${order.id}` ? 'REJECTING...' : 'CONFIRM REJECT'}
                      </button>
                    </div>
                  </div>
                )}

                {/* Inline Cancel Pre-Order Prompt */}
                {cancelTargetId === order.id && !isCancelled && (
                  <div className="border border-red-900/60 bg-red-950/20 p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-red-300">
                        CANCEL PRE-ORDER {order.orderNumber} (RELEASES RESERVED PRE-ORDER CAPACITY)
                      </p>
                      <button
                        type="button"
                        onClick={() => setCancelTargetId(null)}
                        className="text-[#888892] hover:text-white cursor-pointer"
                        aria-label="Dismiss cancellation prompt"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="text"
                        value={cancelReason}
                        onChange={(e) => setCancelReason(e.target.value)}
                        placeholder="Optional cancellation reason..."
                        className="flex-1 bg-[#09090B] border border-[#2A2A32] px-3 py-1.5 text-xs text-white focus:border-red-400 focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={busyId !== null}
                        onClick={() => void handleConfirmCancel(order)}
                        className="bg-red-600 hover:bg-red-500 text-white px-3.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.16em] cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {busyId === `cancel-${order.id}` ? 'CANCELLING...' : 'CONFIRM CANCEL'}
                      </button>
                    </div>
                  </div>
                )}

                {/* Inline Order History Drawer */}
                {isHistoryOpen && (
                  <div className="border border-[#1E1E28] bg-[#07070A] p-3 space-y-2">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#A0A0AC]">
                      AUDIT HISTORY ({historyList.length})
                    </p>
                    {historyLoadingId === order.id ? (
                      <p className="text-[11px] text-[#7E7E8A]">Loading audit trail...</p>
                    ) : historyList.length === 0 ? (
                      <p className="text-[11px] text-[#7E7E8A]">No recorded transitions yet.</p>
                    ) : (
                      <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                        {historyList.map((entry) => (
                          <div
                            key={entry.id}
                            className="flex flex-wrap items-center justify-between gap-2 border-b border-[#14141A] pb-1.5 text-[11px]"
                          >
                            <div className="space-y-0.5">
                              <span className="text-white font-medium uppercase tracking-[0.1em] text-[10px]">
                                {entry.eventType.replace(/_/g, ' ')}
                              </span>
                              {entry.details && (
                                <p className="text-[#9E9EAB]">{entry.details}</p>
                              )}
                            </div>
                            <span className="text-[10px] text-[#6E6E7A] tabular-nums">
                              {entry.actorRole.toUpperCase()} •{' '}
                              {new Date(entry.createdAt).toLocaleString()}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
