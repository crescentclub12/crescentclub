import React from 'react';
import { CheckCircle2, Clock, Mail, Printer, Send, X } from 'lucide-react';
import type { ClubOrder } from '../types.ts';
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
  busyAction?: string | null;
}

export function OrderReceiptModal({
  order,
  onClose,
  showStaffActions = false,
  onResendCustomer,
  onResendOwner,
  onVerifyPayment,
  busyAction = null,
}: OrderReceiptModalProps) {
  const { state, adminStatus, ownerStatus } = useClub();

  if (!order) return null;

  const canPrint =
    showStaffActions && (adminStatus.authenticated || ownerStatus.authenticated);
  const isPaid = order.paymentStatus === 'verified_paid';
  const isWhatsAppOrder = order.paymentStatus === 'whatsapp_order';
  const paymentBadgeLabel = isPaid
    ? 'PAID (VERIFIED)'
    : isWhatsAppOrder
    ? 'WHATSAPP ORDER'
    : 'PENDING PAYMENT VERIFICATION';

  const handlePrint = () => {
    if (!canPrint) return;
    window.print();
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
                className="inline-flex items-center gap-1.5 border border-[#2E2E36] hover:border-white px-3 py-1.5 text-[10px] uppercase tracking-[0.18em] text-white cursor-pointer"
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
              <p className="text-xs font-semibold uppercase tracking-[0.16em] tabular-nums">
                ORDER {order.orderNumber}
              </p>
              <p className="text-[11px] text-[#9A9AA6]">
                {new Date(order.createdAt).toLocaleString()}
              </p>
              <div className="inline-flex items-center gap-1.5 pt-1 text-[10px] uppercase tracking-[0.16em]">
                {isPaid ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Clock className="h-3.5 w-3.5 text-[#FBB03B]" />
                )}
                <span className={isPaid ? 'text-emerald-400' : 'text-[#FBB03B]'}>
                  {paymentBadgeLabel}
                </span>
              </div>
            </div>
          </div>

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
                    <p className="text-xs font-semibold uppercase tracking-[0.1em] text-white truncate">
                      {item.title}
                    </p>
                    <p className="text-[11px] text-[#888892] mt-0.5 tabular-nums">
                      Size: <span className="text-white">{item.size}</span> • Qty:{' '}
                      <span className="text-white">{item.quantity}</span> •{' '}
                      {formatMoney(item.unitPrice, order.currency)} each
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
                    : 'Order via WhatsApp'}
                </span>
              </p>
              {order.paymentReference && (
                <p>
                  Ref: <span className="text-white font-mono-tabular">{order.paymentReference}</span>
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

          {/* Staff / Email Delivery Status & Actions (Hidden on print) */}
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
                          : 'text-[#FBB03B]'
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
                          : 'text-[#FBB03B]'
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
                {order.paymentStatus !== 'verified_paid' && onVerifyPayment && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => onVerifyPayment(order.id)}
                    className="inline-flex items-center gap-1.5 bg-[#FBB03B] text-black hover:bg-[#f6be61] px-4 py-2 text-[10px] font-bold uppercase tracking-[0.16em] cursor-pointer disabled:opacity-50"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>
                      {busyAction === `verify-${order.id}`
                        ? 'VERIFYING...'
                        : 'VERIFY PAYMENT & SEND RECEIPTS'}
                    </span>
                  </button>
                )}

                {onResendCustomer && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => onResendCustomer(order.id)}
                    className="inline-flex items-center gap-1.5 border border-[#2E2E36] hover:border-white px-3.5 py-2 text-[10px] uppercase tracking-[0.16em] text-white cursor-pointer disabled:opacity-50"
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
                    className="inline-flex items-center gap-1.5 border border-[#2E2E36] hover:border-white px-3.5 py-2 text-[10px] uppercase tracking-[0.16em] text-white cursor-pointer disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>
                      {busyAction === `own-${order.id}`
                        ? 'SENDING...'
                        : 'RESEND OWNER RECEIPT'}
                    </span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
