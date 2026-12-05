import React, { useCallback, useEffect, useState } from 'react';
import {
  Ban,
  CheckCircle2,
  Clock,
  History,
  Mail,
  Printer,
  Send,
  X,
} from 'lucide-react';
import type { ClubOrder, OrderHistoryEntry } from '../types.ts';
import { apiFetchOrderHistory } from '../lib/api.ts';
import { formatMoney } from '../lib/clubData.ts';
import { useClub } from '../lib/authContext.tsx';
import { BrandLogo } from './BrandLogo.tsx';

interface OrderReceiptModalProps {
  order: ClubOrder | null;
  onClose: () => void;
  showStaffActions?: boolean;
  onResendCustomer?: (orderId: string) => void;
  onResendOwner?: (orderId: string) => void;
  onVerifyPayment?: (orderId: string) => void;
  onConfirmOrder?: (orderId: string) => Promise<void> | void;
  onCancelOrder?: (orderId: string, reason: string) => Promise<void> | void;
  busyAction?: string | null;
}

export function OrderReceiptModal({
  order,
  onClose,
  showStaffActions = false,
  onResendCustomer,
  onResendOwner,
  onVerifyPayment,
  onConfirmOrder,
  onCancelOrder,
  busyAction = null,
}: OrderReceiptModalProps) {
  const { state, adminStatus, ownerStatus } = useClub();
  const [history, setHistory] = useState<OrderHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [cancelPromptOpen, setCancelPromptOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  const canStaffManage =
    showStaffActions && (adminStatus.authenticated || ownerStatus.authenticated);

  const loadHistory = useCallback(async () => {
    if (!order || !canStaffManage) return;
    setHistoryLoading(true);
    try {
      const res = await apiFetchOrderHistory(order.id);
      if (res.ok && Array.isArray(res.data.history)) {
        setHistory(res.data.history);
      }
    } finally {
      setHistoryLoading(false);
    }
  }, [canStaffManage, order]);

  useEffect(() => {
    setCancelPromptOpen(false);
    setCancelReason('');
    setHistory([]);
    if (order && canStaffManage) {
      void loadHistory();
    }
  }, [canStaffManage, loadHistory, order]);

  if (!order) return null;

  const canPrint = canStaffManage;
  const isCancelled = order.status === 'cancelled';
  const isPaid = order.paymentStatus === 'verified_paid';
  const isWhatsAppOrder = order.paymentStatus === 'whatsapp_order';
  const isAwaitingBank = order.paymentStatus === 'awaiting_bank_transfer';
  const isPaymentSubmitted = order.paymentStatus === 'payment_submitted';
  const isPaymentRejected = order.paymentStatus === 'payment_rejected';
  const isPaymentFailed = order.paymentStatus === 'failed' || isPaymentRejected;

  const paymentBadgeLabel = isPaid
    ? 'PAID (VERIFIED)'
    : isPaymentSubmitted
    ? 'PAYMENT SUBMITTED (VERIFYING)'
    : isAwaitingBank
    ? 'AWAITING BANK TRANSFER'
    : isPaymentRejected
    ? 'PAYMENT REJECTED'
    : isWhatsAppOrder
    ? 'WHATSAPP ORDER'
    : isPaymentFailed
    ? 'PAYMENT FAILED'
    : 'PENDING PAYMENT VERIFICATION';

  const fulfillmentLabel = (order.fulfillmentStatus || order.status || 'pending')
    .replace(/_/g, ' ')
    .toUpperCase();

  const handlePrint = () => {
    if (!canPrint) return;
    window.print();
  };

  const handleConfirmClick = async () => {
    if (!onConfirmOrder) return;
    await onConfirmOrder(order.id);
    await loadHistory();
  };

  const handleCancelSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCancelOrder) return;
    await onCancelOrder(order.id, cancelReason.trim());
    setCancelPromptOpen(false);
    setCancelReason('');
    await loadHistory();
  };

  return (
    <div
      className={`${
        canPrint ? '' : 'no-print '
      }fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-3 sm:p-6 overflow-y-auto`}
      role="dialog"
      aria-modal="true"
      aria-label={`Order Receipt ${order.orderNumber}`}
    >
      <div
        className={`${
          canPrint ? 'print-area' : 'no-print'
        } relative w-full max-w-2xl bg-[#0C0C0F] border border-[#24242A] text-white shadow-2xl my-auto`}
      >
        {/* Top Action Bar (Hidden when printing) */}
        <div className="no-print flex flex-wrap items-center justify-between gap-2 px-6 py-4 border-b border-[#1E1E24] bg-[#08080A]">
          <span className="text-[10px] uppercase tracking-[0.22em] text-[#888892]">
            {canPrint ? 'OFFICIAL ORDER RECEIPT' : 'ORDER CONFIRMATION SUMMARY'}
          </span>
          <div className="flex items-center gap-2">
            {canPrint && (
              <button
                type="button"
                onClick={handlePrint}
                className="inline-flex items-center gap-1.5 border border-[#2E2E36] hover:border-white px-3 py-1.5 text-[10px] uppercase tracking-[0.18em] text-white cursor-pointer whitespace-nowrap shrink-0"
              >
                <Printer className="h-3.5 w-3.5" />
                <span>PRINT / SAVE PDF</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close receipt"
              className="p-1.5 text-[#888892] hover:text-white cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="p-6 sm:p-8 space-y-6">
          {/* Header & Brand */}
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-[#1E1E24] pb-5">
            <div className="space-y-2">
              <BrandLogo enableSecretAdminTap={false} heightClass="h-9" />
              <p className="text-[10px] uppercase tracking-[0.22em] text-[#888892]">
                {state.settings.brandName} — {state.settings.brandTagline}
              </p>
            </div>
            <div className="sm:text-right space-y-1">
              <div className="flex flex-wrap sm:justify-end items-center gap-2">
                {order.isPreOrder && (
                  <span className="bg-white text-black px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.18em]">
                    PRE-ORDER
                  </span>
                )}
                <p className="text-xs font-semibold uppercase tracking-[0.16em] tabular-nums">
                  ORDER {order.orderNumber}
                </p>
              </div>
              <p className="text-[11px] text-[#9A9AA6] tabular-nums">
                {new Date(order.createdAt).toLocaleString()}
              </p>
              <div className="flex flex-wrap sm:justify-end items-center gap-2 pt-1 text-[10px] uppercase tracking-[0.16em]">
                <span
                  className={`border px-2 py-0.5 ${
                    isCancelled
                      ? 'border-red-500/40 text-red-400'
                      : order.fulfillmentStatus === 'shipped' ||
                        order.fulfillmentStatus === 'delivered' ||
                        order.fulfillmentStatus === 'completed' ||
                        order.fulfillmentStatus === 'preorder_confirmed' ||
                        order.status === 'confirmed'
                      ? 'border-emerald-500/40 text-emerald-400'
                      : 'border-[#2E2E36] text-[#D4D4DC]'
                  }`}
                >
                  FULFILLMENT: {fulfillmentLabel}
                </span>
                <span className="inline-flex items-center gap-1">
                  {isPaid ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <Clock className="h-3.5 w-3.5 text-[#C26B6E]" />
                  )}
                  <span
                    className={
                      isPaid
                        ? 'text-emerald-400'
                        : isPaymentFailed
                        ? 'text-red-400'
                        : isPaymentSubmitted
                        ? 'text-white font-semibold'
                        : 'text-[#C26B6E]'
                    }
                  >
                    {paymentBadgeLabel}
                  </span>
                </span>
              </div>
            </div>
          </div>

          {/* Payment Rejection Notice */}
          {isPaymentRejected && (
            <div className="border border-red-900/60 bg-red-950/25 p-4 text-xs space-y-1">
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-red-400">
                PAYMENT REJECTED
              </p>
              <p className="text-[#E4D4D6]">
                {order.paymentRejectionReason || 'Bank transfer could not be verified.'}
              </p>
            </div>
          )}

          {/* Cancellation Notice (when cancelled) */}
          {isCancelled && (
            <div className="border border-red-900/60 bg-red-950/25 p-4 text-xs space-y-1">
              <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-red-400">
                ORDER CANCELLED
              </p>
              <p className="text-[#E4D4D6]">
                {order.cancellationReason || 'Cancelled by store staff.'}
              </p>
              <p className="text-[11px] text-[#A29A9D] tabular-nums">
                {order.cancelledAt ? `Cancelled ${new Date(order.cancelledAt).toLocaleString()}` : ''}
                {order.cancelledBy ? ` • By ${order.cancelledBy}` : ''}
                {order.inventoryRestored
                  ? ' • Stock restored to inventory'
                  : order.inventoryDeducted
                  ? ' • Stock restoration pending'
                  : ' • No stock had been deducted'}
                {' • '}Payment record preserved ({paymentBadgeLabel}).
              </p>
            </div>
          )}

          {/* Customer & Shipping Info */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-[#070709] border border-[#1E1E24] p-4 text-xs">
            <div className="space-y-1">
              <p className="text-[10px] uppercase tracking-[0.2em] text-[#888892] mb-1.5">
                CUSTOMER DETAILS
              </p>
              <p className="font-semibold text-white">{order.customerName}</p>
              <p className="text-[#D4D4DC]">{order.customerEmail || '—'}</p>
              <p className="text-[#D4D4DC] tabular-nums">{order.phone}</p>
            </div>

            <div className="space-y-1">
              <p className="text-[10px] uppercase tracking-[0.2em] text-[#888892] mb-1.5">
                DELIVERY ADDRESS
              </p>
              <p className="text-[#D4D4DC]">{order.address || 'Standard Courier Delivery'}</p>
              <p className="text-[#D4D4DC]">
                {order.city}
                {order.stateRegion ? `, ${order.stateRegion}` : ''}
                {order.postalCode ? ` ${order.postalCode}` : ''}
              </p>
              <p className="font-medium text-white uppercase tracking-[0.12em]">
                {order.country}
              </p>
            </div>
          </div>

          {/* Ordered Items */}
          <div className="space-y-3">
            <p className="text-[10px] uppercase tracking-[0.2em] text-[#888892]">
              ITEMS ORDERED
            </p>
            <div className="divide-y divide-[#1A1A20] border-y border-[#1E1E24]">
              {order.items.map((item, idx) => (
                <div
                  key={`${item.productId}-${item.size}-${idx}`}
                  className="py-3 flex items-center gap-3.5"
                >
                  <div className="h-14 w-14 shrink-0 bg-black border border-[#1E1E24] p-1">
                    <img
                      src={item.imageUrl}
                      alt={item.title}
                      className="h-full w-full object-contain"
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <p className="text-xs font-semibold uppercase tracking-[0.1em] text-white truncate">
                        {item.title}
                      </p>
                      {(item.isPreOrder || order.isPreOrder) && (
                        <span className="bg-white text-black px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-[0.14em] shrink-0">
                          PRE-ORDER
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[#888892] mt-0.5 tabular-nums">
                      Size: <span className="text-white">{item.size}</span> • Qty:{' '}
                      <span className="text-white">{item.quantity}</span> •{' '}
                      {formatMoney(item.unitPrice, order.currency)} each
                      {(item.expectedShippingDate || order.expectedShippingDate) && (
                        <span className="ml-2 text-[#D4D4DC]">
                          • Ships {item.expectedShippingDate || order.expectedShippingDate}
                        </span>
                      )}
                    </p>
                  </div>
                  <div className="text-xs font-medium text-white tabular-nums">
                    {formatMoney(item.unitPrice * item.quantity, order.currency)}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Totals & Payment Metadata */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
            <div className="text-[11px] text-[#888892] space-y-1">
              <p>
                Payment Method:{' '}
                <span className="text-white">
                  {order.paymentMethod === 'nardo_pay'
                    ? 'NardoPay'
                    : order.isPreOrder
                    ? 'WhatsApp Bank Transfer'
                    : 'Order via WhatsApp'}
                </span>
              </p>
              {order.transferReference && (
                <p>
                  Transfer Ref:{' '}
                  <span className="text-white font-mono-tabular">{order.transferReference}</span>
                </p>
              )}
              {order.paymentReference && (
                <p>
                  Ref: <span className="text-white font-mono-tabular">{order.paymentReference}</span>
                </p>
              )}
              {order.isPreOrder && (
                <p>
                  Expected Shipping:{' '}
                  <span className="text-white">
                    {order.expectedShippingDate || 'Confirmed Upon Production'}
                  </span>
                </p>
              )}
              <p>
                Support:{' '}
                <span className="text-white">
                  {state.settings.supportEmail || state.settings.ownerEmail}
                </span>
              </p>
            </div>

            <div className="space-y-1.5 text-xs bg-[#070709] border border-[#1E1E24] p-4">
              <div className="flex justify-between text-[#888892]">
                <span>SUBTOTAL</span>
                <span className="text-white tabular-nums">
                  {formatMoney(order.subtotal, order.currency)}
                </span>
              </div>
              <div className="flex justify-between text-[#888892]">
                <span>SHIPPING</span>
                <span className="text-white tabular-nums">
                  {order.shippingFee === 0
                    ? 'FREE'
                    : formatMoney(order.shippingFee, order.currency)}
                </span>
              </div>
              {order.discountAmount > 0 && (
                <div className="flex justify-between text-[#888892]">
                  <span>DISCOUNT</span>
                  <span className="text-emerald-400 tabular-nums">
                    -{formatMoney(order.discountAmount, order.currency)}
                  </span>
                </div>
              )}
              <div className="flex justify-between pt-2 border-t border-[#1E1E24] font-semibold text-sm">
                <span>TOTAL</span>
                <span className="tabular-nums">
                  {formatMoney(order.total, order.currency)}
                </span>
              </div>
            </div>
          </div>

          {/* Staff / Email Delivery Status, Management Actions & Audit History (Hidden on print) */}
          {showStaffActions && (
            <div className="no-print border-t border-[#1E1E24] pt-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px]">
                <div className="bg-[#070709] border border-[#1E1E24] p-3">
                  <p className="uppercase tracking-[0.16em] text-[#888892]">
                    CUSTOMER RECEIPT EMAIL
                  </p>
                  <p className="mt-1 font-medium">
                    Status:{' '}
                    <span
                      className={
                        order.customerReceiptStatus === 'sent'
                          ? 'text-emerald-400'
                          : order.customerReceiptStatus === 'failed'
                          ? 'text-red-400'
                          : 'text-[#C26B6E]'
                      }
                    >
                      {order.customerReceiptStatus.toUpperCase()}
                    </span>
                  </p>
                  {order.customerReceiptError && (
                    <p className="mt-1 text-red-400">{order.customerReceiptError}</p>
                  )}
                </div>

                <div className="bg-[#070709] border border-[#1E1E24] p-3">
                  <p className="uppercase tracking-[0.16em] text-[#888892]">
                    OWNER RECEIPT COPY
                  </p>
                  <p className="mt-1 font-medium">
                    Status:{' '}
                    <span
                      className={
                        order.ownerReceiptStatus === 'sent'
                          ? 'text-emerald-400'
                          : order.ownerReceiptStatus === 'failed'
                          ? 'text-red-400'
                          : 'text-[#C26B6E]'
                      }
                    >
                      {order.ownerReceiptStatus.toUpperCase()}
                    </span>
                  </p>
                  {order.ownerReceiptError && (
                    <p className="mt-1 text-red-400">{order.ownerReceiptError}</p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {!isCancelled && order.status !== 'confirmed' && onConfirmOrder && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void handleConfirmClick()}
                    className="inline-flex items-center gap-1.5 border border-emerald-500/50 bg-emerald-950/30 hover:border-emerald-400 px-3.5 py-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-emerald-300 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>
                      {busyAction === `confirm-${order.id}`
                        ? 'CONFIRMING...'
                        : 'CONFIRM ORDER'}
                    </span>
                  </button>
                )}

                {!isCancelled && order.paymentStatus !== 'verified_paid' && onVerifyPayment && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => onVerifyPayment(order.id)}
                    className="inline-flex items-center gap-1.5 bg-[#8A3B3E] text-white hover:bg-[#9E4548] px-4 py-2 text-[10px] font-bold uppercase tracking-[0.16em] cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>
                      {busyAction === `verify-${order.id}`
                        ? 'CHECKING...'
                        : order.paymentMethod === 'nardo_pay'
                        ? 'CHECK NARDOPAY STATUS'
                        : 'VERIFY WHATSAPP ORDER & RECEIPTS'}
                    </span>
                  </button>
                )}

                {onResendCustomer && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => onResendCustomer(order.id)}
                    className="inline-flex items-center gap-1.5 border border-[#2E2E36] hover:border-white px-3.5 py-2 text-[10px] uppercase tracking-[0.16em] text-white cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Mail className="h-3.5 w-3.5" />
                    <span>
                      {busyAction === `cust-${order.id}`
                        ? 'SENDING...'
                        : 'RESEND CUSTOMER RECEIPT'}
                    </span>
                  </button>
                )}

                {onResendOwner && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => onResendOwner(order.id)}
                    className="inline-flex items-center gap-1.5 border border-[#2E2E36] hover:border-white px-3.5 py-2 text-[10px] uppercase tracking-[0.16em] text-white cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>
                      {busyAction === `own-${order.id}`
                        ? 'SENDING...'
                        : 'RESEND OWNER RECEIPT'}
                    </span>
                  </button>
                )}

                {!isCancelled && onCancelOrder && !cancelPromptOpen && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => setCancelPromptOpen(true)}
                    className="inline-flex items-center gap-1.5 border border-red-800/70 hover:border-red-400 px-3.5 py-2 text-[10px] uppercase tracking-[0.16em] text-red-400 cursor-pointer disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Ban className="h-3.5 w-3.5" />
                    <span>CANCEL ORDER</span>
                  </button>
                )}
              </div>

              {cancelPromptOpen && !isCancelled && onCancelOrder && (
                <form
                  onSubmit={(e) => void handleCancelSubmit(e)}
                  className="border border-red-900/60 bg-red-950/20 p-4 space-y-3"
                >
                  <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-red-300">
                    CONFIRM CANCELLATION — STOCK RESTORES AUTOMATICALLY IF DEDUCTED
                  </p>
                  <input
                    type="text"
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    placeholder="Reason for cancellation (e.g., Customer requested cancellation)"
                    className="w-full bg-[#09090B] border border-[#2A2A32] px-3 py-2 text-xs text-white focus:outline-none focus:border-red-400"
                  />
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="submit"
                      disabled={busyAction !== null}
                      className="bg-red-600 hover:bg-red-500 text-white px-4 py-2 text-[10px] font-bold uppercase tracking-[0.16em] cursor-pointer disabled:opacity-50"
                    >
                      {busyAction === `cancel-${order.id}`
                        ? 'CANCELLING...'
                        : 'CONFIRM CANCEL ORDER'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setCancelPromptOpen(false)}
                      className="border border-[#2E2E36] hover:border-white px-3.5 py-2 text-[10px] uppercase tracking-[0.16em] text-[#D4D4DC] cursor-pointer"
                    >
                      KEEP ORDER
                    </button>
                  </div>
                </form>
              )}

              {/* Order Audit History */}
              {canStaffManage && (
                <div className="border-t border-[#1E1E24] pt-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#888892] flex items-center gap-1.5">
                      <History className="h-3.5 w-3.5" />
                      <span>ORDER AUDIT HISTORY</span>
                    </p>
                    {historyLoading && (
                      <span className="text-[10px] uppercase tracking-[0.14em] text-[#7A7A86]">
                        LOADING...
                      </span>
                    )}
                  </div>
                  {history.length === 0 ? (
                    <p className="text-[11px] text-[#6E6E78]">
                      No additional audit events logged yet for this order.
                    </p>
                  ) : (
                    <div className="border border-[#1E1E24] bg-[#070709] divide-y divide-[#18181F] max-h-48 overflow-y-auto">
                      {history.map((entry) => (
                        <div key={entry.id} className="px-3 py-2 text-[11px] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                          <div className="min-w-0">
                            <span className="text-[10px] uppercase tracking-[0.14em] text-[#C26B6E] mr-2">
                              {entry.eventType.replace(/_/g, ' ')}
                            </span>
                            <span className="text-[#E0E0E8]">{entry.details}</span>
                          </div>
                          <span className="text-[10px] text-[#7A7A86] tabular-nums shrink-0">
                            {entry.actorRole} • {new Date(entry.createdAt).toLocaleString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

