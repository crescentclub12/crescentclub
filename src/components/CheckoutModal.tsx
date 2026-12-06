import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  ExternalLink,
  FileText,
  MessageCircle,
  X,
} from 'lucide-react';
import { normalizeWebsiteEditorConfig } from '../config/websiteEditorSchema.ts';
import { normalizeOwnerPreOrderSettings } from '../config/ownerControlsSchema.ts';
import type { ClubOrder, ClubProduct, SizeOption } from '../types.ts';
import { buildNardoCheckout } from '../lib/api.ts';
import {
  buildWhatsAppOrderUrl,
  formatMoney,
  formatWhatsAppOrderMessage,
  getEffectivePrice,
  getEstimatedTransitDays,
  getShippingFeeForCountry,
  sanitizeWhatsAppDigits,
} from '../lib/clubData.ts';
import {
  COUNTRIES,
  getCountryByCode,
  validateInternationalPhone,
} from '../lib/countries.ts';
import { useClub } from '../lib/authContext.tsx';
import { BrandLogo } from './BrandLogo.tsx';
import { InternationalPhoneInput } from './InternationalPhoneInput.tsx';
import { OrderReceiptModal } from './OrderReceiptModal.tsx';

export interface CheckoutEntry {
  product: ClubProduct;
  size: SizeOption;
  quantity: number;
}

interface CheckoutModalProps {
  isOpen: boolean;
  entries: CheckoutEntry[];
  clearCartAfter?: boolean;
  onClose: () => void;
}

type CheckoutMethod = 'nardo_pay' | 'whatsapp';

export function CheckoutModal({
  isOpen,
  entries,
  clearCartAfter = false,
  onClose,
}: CheckoutModalProps) {
  const { state, placeOrder, submitTransferReference } = useClub();
  const checkoutCfg = normalizeWebsiteEditorConfig(state.settings.siteEditor).checkoutAndStore;
  const ownerPreOrderPolicy = normalizeOwnerPreOrderSettings(
    state.settings.ownerPreOrderSettings
  );
  const allowNardo = checkoutCfg.enableNardoPay !== false;
  const allowWhatsApp = checkoutCfg.enableWhatsAppOrdering !== false;

  const [selectedMethod, setSelectedMethod] = useState<CheckoutMethod>(() =>
    !allowNardo && allowWhatsApp ? 'whatsapp' : 'nardo_pay'
  );
  const [customerName, setCustomerName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [countryCode, setCountryCode] = useState('MA');
  const [nationalPhone, setNationalPhone] = useState('');
  const [city, setCity] = useState('');
  const [stateRegion, setStateRegion] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [address, setAddress] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState<CheckoutMethod | null>(null);
  const [viewingReceipt, setViewingReceipt] = useState<ClubOrder | null>(null);
  const [transferRefInput, setTransferRefInput] = useState('');
  const [transferRefBusy, setTransferRefBusy] = useState(false);
  const [transferRefStatus, setTransferRefStatus] = useState<{ ok: boolean; text: string } | null>(
    null
  );
  const [completedOrder, setCompletedOrder] = useState<{
    order: ClubOrder;
    actionUrl: string;
    actionLabel: string;
    note: string;
  } | null>(null);

  const hasPreOrderItems = entries.some((e) => Boolean(e.product.preOrder?.enabled));
  const preOrderShipDate =
    entries.find((e) => e.product.preOrder?.expectedShippingDate)?.product.preOrder
      ?.expectedShippingDate || '';

  const effectiveMethod: CheckoutMethod =
    selectedMethod === 'nardo_pay' && !allowNardo && allowWhatsApp
      ? 'whatsapp'
      : selectedMethod === 'whatsapp' && !allowWhatsApp && allowNardo
      ? 'nardo_pay'
      : selectedMethod;

  const currency = state.settings.currency || 'MAD';
  const selectedCountry = getCountryByCode(countryCode);
  const configuredWhatsAppDigits = sanitizeWhatsAppDigits(
    state.integrations.whatsappNumber
  );

  const subtotal = useMemo(
    () =>
      entries.reduce(
        (sum, entry) => sum + getEffectivePrice(entry.product) * entry.quantity,
        0
      ),
    [entries]
  );

  const shippingCalc = useMemo(() => {
    return getShippingFeeForCountry(countryCode, state.settings, subtotal);
  }, [countryCode, state.settings, subtotal]);

  const shippingFee = shippingCalc.fee;
  const total = subtotal + shippingFee;
  const estimatedTransit = getEstimatedTransitDays(countryCode);

  if (!isOpen) return null;

  const validateFields = () => {
    if (!customerName.trim()) {
      setError('Please enter your full name.');
      return null;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail.trim())) {
      setError('Please enter a valid email address for your order receipt.');
      return null;
    }
    const phoneCheck = validateInternationalPhone(selectedCountry, nationalPhone);
    if (!phoneCheck.valid) {
      setError(phoneCheck.error || 'Please enter a valid international phone number.');
      return null;
    }
    if (!city.trim()) {
      setError('Please enter your city.');
      return null;
    }
    if (!address.trim()) {
      setError('Please enter your delivery street address.');
      return null;
    }
    setError('');
    return phoneCheck.e164;
  };

  const triggerExternalAnchor = (url: string) => {
    if (!url) return;
    try {
      const a = document.createElement('a');
      a.href = url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch {
      // Fallback link remains visible on confirmation screen
    }
  };

  const handleNardoPay = async () => {
    const e164Phone = validateFields();
    if (!e164Phone || entries.length === 0) return;

    setError('');
    setSubmitting('nardo_pay');
    try {
      const order = await placeOrder({
        customerName,
        customerEmail,
        phone: e164Phone,
        country: selectedCountry.name,
        countryCode: selectedCountry.code,
        dialCode: selectedCountry.dialCode,
        city,
        stateRegion,
        postalCode,
        address,
        items: entries,
        paymentMethod: 'nardo_pay',
        clearCartAfter,
      });

      const itemsSummary = order.items
        .map((i) => `${i.quantity}x ${i.title} (${i.size})`)
        .join(', ');

      const checkoutRes = await buildNardoCheckout({
        checkoutUrl: state.integrations.nardoPayUrl,
        orderNumber: order.orderNumber,
        amount: order.total,
        currency: order.currency,
        customerName: order.customerName,
        customerEmail: order.customerEmail,
        phone: order.phone,
        country: order.country,
        city: order.city,
        itemsSummary,
      });

      const redirectUrl = checkoutRes.ok ? checkoutRes.data.redirectUrl : '';
      if (redirectUrl) {
        triggerExternalAnchor(redirectUrl);
      }

      setCompletedOrder({
        order,
        actionUrl: redirectUrl,
        actionLabel: 'Complete Payment on NardoPay',
        note: redirectUrl
          ? 'NardoPay secure payment page opened for this order. Your official paid receipt will be issued once payment verification completes.'
          : checkoutRes.data?.error ||
            'Order recorded as Pending Verification. Configure NARDO_PAY_API_KEY in server Secrets or a NardoPay Checkout URL in Admin Integrations.',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not place order.');
    } finally {
      setSubmitting(null);
    }
  };

  const handleWhatsApp = async () => {
    const e164Phone = validateFields();
    if (!e164Phone || entries.length === 0) return;

    if (!configuredWhatsAppDigits) {
      setError(
        'CRESCENT WhatsApp business number is not configured yet. Please configure it in Admin → Integrations.'
      );
      return;
    }

    setError('');
    setSubmitting('whatsapp');
    try {
      const order = await placeOrder({
        customerName,
        customerEmail,
        phone: e164Phone,
        country: selectedCountry.name,
        countryCode: selectedCountry.code,
        dialCode: selectedCountry.dialCode,
        city,
        stateRegion,
        postalCode,
        address,
        items: entries,
        paymentMethod: 'whatsapp',
        clearCartAfter,
      });

      const message = formatWhatsAppOrderMessage({
        brandName: state.settings.brandName || 'CRESCENT CLUB®',
        orderNumber: order.orderNumber,
        customerName: order.customerName,
        phone: order.phone,
        customerEmail: order.customerEmail,
        address: order.address,
        city: order.city,
        stateRegion: order.stateRegion,
        postalCode: order.postalCode,
        country: order.country,
        currency: order.currency,
        subtotal: order.subtotal,
        shippingFee: order.shippingFee,
        total: order.total,
        isPreOrder: Boolean(order.isPreOrder),
        expectedShippingDate: order.expectedShippingDate,
        items: order.items.map((item) => ({
          title: item.title,
          size: item.size,
          quantity: item.quantity,
          unitPrice: item.unitPrice,
          isPreOrder: item.isPreOrder,
          expectedShippingDate: item.expectedShippingDate,
        })),
      });

      const waUrl = buildWhatsAppOrderUrl(configuredWhatsAppDigits, message);
      if (waUrl) {
        triggerExternalAnchor(waUrl);
      }

      setCompletedOrder({
        order,
        actionUrl: waUrl,
        actionLabel: order.isPreOrder
          ? 'Open WhatsApp for Bank Transfer'
          : 'Open WhatsApp Order Chat',
        note: order.isPreOrder
          ? 'Pre-order placed with status Awaiting Bank Transfer. Contact CRESCENT via WhatsApp to arrange your manual full-payment bank transfer; bank account verification is handled manually by the Owner.'
          : 'Your WhatsApp order has been saved with status Pending until confirmed by CRESCENT. Tap below if WhatsApp did not launch automatically.',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not place WhatsApp order.');
    } finally {
      setSubmitting(null);
    }
  };

  const handlePrimarySubmit = () => {
    if (!allowNardo && !allowWhatsApp) return;
    if (effectiveMethod === 'nardo_pay') {
      void handleNardoPay();
    } else {
      void handleWhatsApp();
    }
  };

  const handleSubmitTransferRef = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!completedOrder) return;
    const ref = transferRefInput.trim();
    if (!ref) {
      setTransferRefStatus({ ok: false, text: 'Enter your bank transfer reference first.' });
      return;
    }
    setTransferRefBusy(true);
    setTransferRefStatus(null);
    try {
      const res = await submitTransferReference(
        completedOrder.order.orderNumber,
        ref,
        completedOrder.order.phone
      );
      if (!res.ok) {
        setTransferRefStatus({
          ok: false,
          text: res.error || 'Could not save transfer reference.',
        });
        return;
      }
      if (res.order) {
        setCompletedOrder((prev) => (prev ? { ...prev, order: res.order! } : prev));
      }
      setTransferRefStatus({
        ok: true,
        text: 'Transfer reference submitted. Status is now Awaiting Manual Owner Verification (not marked paid until verified).',
      });
    } finally {
      setTransferRefBusy(false);
    }
  };

  const resetAndClose = () => {
    setCompletedOrder(null);
    setViewingReceipt(null);
    setTransferRefInput('');
    setTransferRefStatus(null);
    setError('');
    onClose();
  };

  const previewDeliveryAddress = [
    address.trim(),
    city.trim(),
    stateRegion.trim(),
    postalCode.trim(),
    selectedCountry.name,
  ]
    .filter(Boolean)
    .join(', ');

  const previewPhone = nationalPhone.trim()
    ? `${selectedCountry.dialCode} ${nationalPhone.trim()}`
    : '';

  return (
    <>
      <div
        className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/88 p-3 sm:p-4 overflow-y-auto"
        role="dialog"
        aria-modal="true"
        aria-label="CRESCENT Checkout"
      >
        <div className="relative w-full max-w-lg bg-[#0B0B0E] border border-[#24242C] text-white shadow-2xl my-auto">
          <button
            type="button"
            onClick={resetAndClose}
            aria-label="Close checkout"
            className="absolute right-4 top-4 p-2 text-[#888892] hover:text-white transition-colors cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>

          <div className="px-5 sm:px-6 pt-6 pb-6">
            <div className="flex flex-col items-center gap-1.5 pb-5 border-b border-[#1E1E24]">
              <BrandLogo enableSecretAdminTap={false} heightClass="h-8" />
              <span className="text-[10px] uppercase tracking-[0.26em] text-[#888892]">
                {checkoutCfg.checkoutHeading || 'CHECKOUT'}
              </span>
              {checkoutCfg.checkoutSubtitle && (
                <p className="text-[10px] text-[#7E7E8A] tracking-wide">
                  {checkoutCfg.checkoutSubtitle}
                </p>
              )}
            </div>

            {completedOrder ? (
              <div className="py-6 text-center space-y-5">
                <div className="mx-auto flex h-12 w-12 items-center justify-center border border-[#2C2C34] bg-[#070709]">
                  {completedOrder.order.paymentStatus === 'verified_paid' ? (
                    <CheckCircle2 className="h-6 w-6 text-white" />
                  ) : (
                    <Clock className="h-6 w-6 text-white" />
                  )}
                </div>

                <div className="space-y-1.5">
                  <p className="text-[10px] uppercase tracking-[0.24em] text-[#9A9AA6]">
                    {completedOrder.order.paymentMethod === 'nardo_pay'
                      ? 'NARDOPAY — PENDING PAYMENT VERIFICATION'
                      : completedOrder.order.isPreOrder
                      ? completedOrder.order.paymentStatus === 'payment_submitted'
                        ? 'PRE-ORDER — TRANSFER SUBMITTED (AWAITING VERIFICATION)'
                        : 'PRE-ORDER — AWAITING BANK TRANSFER'
                      : 'WHATSAPP ORDER — PENDING CONFIRMATION'}
                  </p>
                  <h3 className="text-lg font-semibold uppercase tracking-[0.14em] tabular-nums text-white">
                    {completedOrder.order.orderNumber}
                  </h3>
                  <p className="text-xs text-[#B5B5C0] leading-relaxed max-w-sm mx-auto">
                    {completedOrder.note}
                  </p>
                </div>

                <div className="bg-[#070709] border border-[#1E1E24] p-4 text-left space-y-2 text-xs">
                  <div className="flex justify-between gap-4 text-[#888892]">
                    <span className="uppercase tracking-[0.14em]">METHOD</span>
                    <span className="text-white uppercase tracking-[0.12em]">
                      {completedOrder.order.paymentMethod === 'nardo_pay'
                        ? 'NardoPay'
                        : completedOrder.order.isPreOrder
                        ? 'WhatsApp Bank Transfer'
                        : 'WhatsApp Order'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-4 text-[#888892]">
                    <span className="uppercase tracking-[0.14em]">PAYMENT STATUS</span>
                    <span className="text-[#fbb03b] uppercase tracking-[0.12em] font-semibold">
                      {(completedOrder.order.paymentStatus || 'pending').replace(/_/g, ' ')}
                    </span>
                  </div>
                  {completedOrder.order.isPreOrder && (
                    <div className="flex justify-between gap-4 text-[#888892]">
                      <span className="uppercase tracking-[0.14em]">EXPECTED SHIPPING</span>
                      <span className="text-white uppercase tracking-[0.12em]">
                        {completedOrder.order.expectedShippingDate || 'Confirmed Upon Production'}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between gap-4 text-[#888892]">
                    <span className="uppercase tracking-[0.14em]">CUSTOMER</span>
                    <span className="text-white">{completedOrder.order.customerName}</span>
                  </div>
                  <div className="flex justify-between gap-4 text-[#888892]">
                    <span className="uppercase tracking-[0.14em]">PHONE</span>
                    <span className="text-white tabular-nums">{completedOrder.order.phone}</span>
                  </div>
                  <div className="flex justify-between gap-4 text-[#888892]">
                    <span className="uppercase tracking-[0.14em]">DESTINATION</span>
                    <span className="text-white text-right">
                      {completedOrder.order.address}, {completedOrder.order.city},{' '}
                      {completedOrder.order.country}
                    </span>
                  </div>
                  <div className="flex justify-between gap-4 text-[#888892] pt-2 border-t border-[#1E1E24]">
                    <span className="uppercase tracking-[0.14em]">TOTAL</span>
                    <span className="text-white font-semibold tabular-nums">
                      {formatMoney(completedOrder.order.total, completedOrder.order.currency)}
                    </span>
                  </div>
                </div>

                {completedOrder.order.paymentMethod === 'whatsapp' &&
                  completedOrder.order.paymentStatus !== 'verified_paid' && (
                    <form
                      onSubmit={(e) => void handleSubmitTransferRef(e)}
                      className="bg-[#070709] border border-[#24242C] p-3.5 text-left space-y-2"
                    >
                      <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-white">
                        OPTIONAL: SUBMIT BANK TRANSFER REFERENCE
                      </p>
                      <p className="text-[11px] text-[#9A9AA6]">
                        After messaging CRESCENT on WhatsApp and completing your bank transfer, enter your transaction reference here so the Owner can verify it manually.
                      </p>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={transferRefInput}
                          onChange={(e) => setTransferRefInput(e.target.value)}
                          placeholder="Bank transfer reference / code"
                          className="flex-1 bg-[#0C0C10] border border-[#26262C] px-3 py-2 text-xs text-white focus:border-white focus:outline-none"
                        />
                        <button
                          type="submit"
                          disabled={transferRefBusy}
                          className="bg-white text-black hover:bg-[#E5E5E5] px-3 py-2 text-[10px] font-bold uppercase tracking-[0.14em] cursor-pointer disabled:opacity-50 shrink-0"
                        >
                          {transferRefBusy ? 'SAVING...' : 'SUBMIT REF'}
                        </button>
                      </div>
                      {transferRefStatus && (
                        <p
                          className={`text-[11px] ${
                            transferRefStatus.ok ? 'text-emerald-400' : 'text-red-400'
                          }`}
                        >
                          {transferRefStatus.text}
                        </p>
                      )}
                    </form>
                  )}

                <div className="space-y-2.5 pt-1">
                  {completedOrder.actionUrl && (
                    <a
                      href={completedOrder.actionUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full inline-flex items-center justify-center gap-2 bg-white text-black hover:bg-[#E5E5E5] py-3.5 px-5 text-xs font-semibold uppercase tracking-[0.18em] transition-colors"
                    >
                      {completedOrder.order.paymentMethod === 'whatsapp' ? (
                        <MessageCircle className="h-4 w-4" />
                      ) : (
                        <CreditCard className="h-4 w-4" />
                      )}
                      <span>{completedOrder.actionLabel}</span>
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => setViewingReceipt(completedOrder.order)}
                    className="w-full inline-flex items-center justify-center gap-2 border border-[#2E2E38] hover:border-white py-3 text-[11px] uppercase tracking-[0.18em] text-white transition-colors cursor-pointer"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    <span>VIEW ORDER SUMMARY</span>
                  </button>
                  <button
                    type="button"
                    onClick={resetAndClose}
                    className="w-full border border-[#1E1E24] py-3 text-[11px] uppercase tracking-[0.18em] text-[#888892] hover:text-white transition-colors cursor-pointer"
                  >
                    Return to Store
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4 pt-5">
                {/* Product Summary */}
                <div className="space-y-3 max-h-40 overflow-y-auto pr-1">
                  {entries.map((entry) => {
                    const unitPrice = getEffectivePrice(entry.product);
                    return (
                      <div
                        key={`${entry.product.id}-${entry.size}`}
                        className="flex items-center gap-3.5"
                      >
                        <div className="relative h-14 w-14 shrink-0 bg-black border border-[#1E1E24] p-1">
                          {entry.product.isMystery ? (
                            <div
                              className="h-full w-full flex items-center justify-center text-2xl font-extrabold select-none"
                              style={{ color: entry.product.mysteryConfig?.questionMarkColor || '#ef4444' }}
                            >
                              ?
                            </div>
                          ) : (
                            <img
                              src={entry.product.imageUrl}
                              alt={entry.product.title}
                              className="h-full w-full object-contain"
                            />
                          )}
                          <span className="absolute -top-2 -right-2 flex h-5 w-5 items-center justify-center bg-white text-[10px] font-bold text-black tabular-nums">
                            {entry.quantity}
                          </span>
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <p className="text-xs font-semibold uppercase tracking-[0.1em] text-white truncate">
                              {entry.product.title}
                            </p>
                            {entry.product.preOrder?.enabled && (
                              <span className="bg-white text-black px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-[0.16em] shrink-0">
                                PRE-ORDER
                              </span>
                            )}
                          </div>
                          <p className="mt-1 text-[10px] uppercase tracking-[0.16em] text-[#888892]">
                            SIZE: <span className="text-white">{entry.size}</span> • QTY:{' '}
                            <span className="text-white">{entry.quantity}</span>
                            {entry.product.preOrder?.enabled &&
                              entry.product.preOrder.expectedShippingDate && (
                                <span className="ml-2 text-[#D4D4DC]">
                                  • SHIPS {entry.product.preOrder.expectedShippingDate}
                                </span>
                              )}
                          </p>
                        </div>
                        <div className="text-right text-xs font-medium text-white tabular-nums">
                          {formatMoney(unitPrice * entry.quantity, currency)}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {hasPreOrderItems && (
                  <div className="border border-[#2A2A34] bg-[#070709] p-3 text-[11px] space-y-1">
                    <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-white">
                      PRE-ORDER NOTICE • FULL PAYMENT UPFRONT
                    </p>
                    <p className="text-[#B5B5C2]">
                      {ownerPreOrderPolicy.upfrontPaymentNotice}
                      {preOrderShipDate ? ` Expected shipping date: ${preOrderShipDate}.` : ''}
                    </p>
                  </div>
                )}

                {/* Subtotal / Shipping / Total */}
                <div className="border-t border-b border-[#1E1E24] py-3 space-y-1.5 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="uppercase tracking-[0.18em] text-[#888892]">SUBTOTAL</span>
                    <span className="font-medium text-white tabular-nums">
                      {formatMoney(subtotal, currency)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="uppercase tracking-[0.18em] text-[#888892]">SHIPPING</span>
                    <span className="font-medium text-white tabular-nums">
                      {shippingFee === 0 ? 'FREE' : formatMoney(shippingFee, currency)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-[#1E1E24]">
                    <span className="uppercase tracking-[0.18em] text-white font-semibold">
                      TOTAL
                    </span>
                    <span className="font-semibold text-white tabular-nums">
                      {formatMoney(total, currency)}
                    </span>
                  </div>
                </div>

                {/* Real-Time Shipping Calculator Info */}
                <div className="bg-[#0D0D12] border border-[#22222C] p-3 text-[11px] space-y-1">
                  <div className="flex items-center justify-between text-[#8E8E9A]">
                    <span>DESTINATION:</span>
                    <span className="text-white font-medium">
                      {selectedCountry.flag} {selectedCountry.name}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[#8E8E9A]">
                    <span>ESTIMATED TRANSIT:</span>
                    <span className="text-white font-mono text-[10px]">{estimatedTransit}</span>
                  </div>
                  {shippingCalc.isFree && (
                    <p className="text-[10px] text-emerald-400 uppercase tracking-wider pt-0.5 font-semibold">
                      {checkoutCfg.freeShippingBadgeText || '✓ Free Worldwide Shipping Included'}
                    </p>
                  )}
                </div>

                {/* Worldwide Customer & Shipping Form */}
                <div className="space-y-2.5">
                  <p className="text-[10px] uppercase tracking-[0.22em] text-[#888892]">
                    1. DELIVERY DETAILS
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="FULL NAME"
                      className="w-full bg-[#070709] border border-[#26262C] px-3.5 py-2.5 text-xs text-white placeholder:text-[#666670] placeholder:uppercase placeholder:tracking-[0.14em] focus:border-white focus:outline-none"
                    />
                    <input
                      type="email"
                      value={customerEmail}
                      onChange={(e) => setCustomerEmail(e.target.value)}
                      placeholder="EMAIL FOR RECEIPT"
                      className="w-full bg-[#070709] border border-[#26262C] px-3.5 py-2.5 text-xs text-white placeholder:text-[#666670] placeholder:uppercase placeholder:tracking-[0.14em] focus:border-white focus:outline-none"
                    />
                  </div>

                  <InternationalPhoneInput
                    countryCode={countryCode}
                    nationalPhone={nationalPhone}
                    onCountryChange={setCountryCode}
                    onPhoneChange={setNationalPhone}
                    inputClassName="py-2.5"
                    selectClassName="py-2.5"
                  />

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <select
                      value={countryCode}
                      onChange={(e) => setCountryCode(e.target.value)}
                      aria-label="Shipping Country"
                      className="w-full bg-[#070709] border border-[#26262C] px-3.5 py-2.5 text-xs text-white focus:border-white focus:outline-none"
                    >
                      {COUNTRIES.map((c) => (
                        <option key={c.code} value={c.code}>
                          {c.flag} {c.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      placeholder="CITY"
                      className="w-full bg-[#070709] border border-[#26262C] px-3.5 py-2.5 text-xs text-white placeholder:text-[#666670] placeholder:uppercase placeholder:tracking-[0.14em] focus:border-white focus:outline-none"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      value={stateRegion}
                      onChange={(e) => setStateRegion(e.target.value)}
                      placeholder="STATE / REGION (OPT.)"
                      className="w-full bg-[#070709] border border-[#26262C] px-3.5 py-2.5 text-xs text-white placeholder:text-[#666670] placeholder:uppercase placeholder:tracking-[0.12em] focus:border-white focus:outline-none"
                    />
                    <input
                      type="text"
                      value={postalCode}
                      onChange={(e) => setPostalCode(e.target.value)}
                      placeholder="POSTAL CODE (OPT.)"
                      className="w-full bg-[#070709] border border-[#26262C] px-3.5 py-2.5 text-xs text-white placeholder:text-[#666670] placeholder:uppercase placeholder:tracking-[0.12em] focus:border-white focus:outline-none"
                    />
                  </div>

                  <input
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="FULL STREET ADDRESS"
                    className="w-full bg-[#070709] border border-[#26262C] px-3.5 py-2.5 text-xs text-white placeholder:text-[#666670] placeholder:uppercase placeholder:tracking-[0.14em] focus:border-white focus:outline-none"
                  />
                </div>

                {/* Method Selection */}
                <div className="space-y-2.5 pt-1">
                  <p className="text-[10px] uppercase tracking-[0.22em] text-[#888892]">
                    2. SELECT ORDERING METHOD
                  </p>
                  {!allowNardo && !allowWhatsApp ? (
                    <div className="border border-red-900/60 bg-[#140A0A] px-3 py-2.5 text-[11px] text-red-300">
                      Ordering methods are temporarily disabled by the store administrator.
                    </div>
                  ) : (
                    <div className={`grid gap-2.5 ${allowNardo && allowWhatsApp ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
                      {allowNardo && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedMethod('nardo_pay');
                            setError('');
                          }}
                          className={`text-left border p-3.5 transition-colors cursor-pointer ${
                            effectiveMethod === 'nardo_pay'
                              ? 'border-white bg-white text-black'
                              : 'border-[#26262C] bg-[#070709] text-white hover:border-[#6A6A76]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <CreditCard className="h-4 w-4 shrink-0" />
                              <span className="text-[11px] font-semibold uppercase tracking-[0.16em]">
                                {checkoutCfg.nardoPayButtonLabel || 'NARDOPAY'}
                              </span>
                            </div>
                            {effectiveMethod === 'nardo_pay' && (
                              <Check className="h-3.5 w-3.5 shrink-0" />
                            )}
                          </div>
                          <p
                            className={`mt-1.5 text-[10px] uppercase tracking-[0.12em] ${
                              effectiveMethod === 'nardo_pay'
                                ? 'text-black/75'
                                : 'text-[#888892]'
                            }`}
                          >
                            Secure Payment Page
                          </p>
                        </button>
                      )}

                      {allowWhatsApp && (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedMethod('whatsapp');
                            setError('');
                          }}
                          className={`text-left border p-3.5 transition-colors cursor-pointer ${
                            effectiveMethod === 'whatsapp'
                              ? 'border-white bg-white text-black'
                              : 'border-[#26262C] bg-[#070709] text-white hover:border-[#6A6A76]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <MessageCircle className="h-4 w-4 shrink-0" />
                              <span className="text-[11px] font-semibold uppercase tracking-[0.16em]">
                                {checkoutCfg.whatsappOrderButtonLabel || 'ORDER VIA WHATSAPP'}
                              </span>
                            </div>
                            {effectiveMethod === 'whatsapp' && (
                              <Check className="h-3.5 w-3.5 shrink-0" />
                            )}
                          </div>
                          <p
                            className={`mt-1.5 text-[10px] uppercase tracking-[0.12em] ${
                              effectiveMethod === 'whatsapp'
                                ? 'text-black/75'
                                : 'text-[#888892]'
                            }`}
                          >
                            {hasPreOrderItems
                              ? 'Manual Bank Transfer via WhatsApp'
                              : checkoutCfg.whatsappHelperNote || 'Review & Send Direct Order'}
                          </p>
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* WhatsApp Order Review Panel (shown when Order via WhatsApp is selected) */}
                {effectiveMethod === 'whatsapp' && allowWhatsApp && (
                  <div className="border border-[#26262C] bg-[#070709] p-3.5 space-y-2.5 text-[11px]">
                    <div className="flex items-center justify-between gap-2 border-b border-[#1A1A22] pb-2">
                      <span className="text-[10px] uppercase tracking-[0.18em] text-white font-semibold">
                        {hasPreOrderItems ? 'PRE-ORDER BANK TRANSFER REVIEW' : 'WHATSAPP ORDER REVIEW'}
                      </span>
                      <span className="text-[10px] uppercase tracking-[0.14em] text-[#888892] text-right">
                        {hasPreOrderItems
                          ? 'AWAITING BANK TRANSFER (MANUAL VERIFY)'
                          : 'SAVED AS WHATSAPP ORDER (PENDING)'}
                      </span>
                    </div>

                    {hasPreOrderItems && (
                      <p className="text-[11px] text-[#B5B5C2] leading-relaxed border-b border-[#1A1A22] pb-2">
                        {ownerPreOrderPolicy.bankTransferNotice}
                      </p>
                    )}

                    <div className="space-y-1 text-[#C8C8D2]">
                      <div className="flex justify-between gap-3">
                        <span className="text-[#7E7E8A]">Customer:</span>
                        <span className="text-white text-right">
                          {customerName.trim() || 'Enter full name above'}
                        </span>
                      </div>
                      <div className="flex justify-between gap-3">
                        <span className="text-[#7E7E8A]">Phone:</span>
                        <span className="text-white tabular-nums text-right">
                          {previewPhone || 'Enter phone number above'}
                        </span>
                      </div>
                      <div className="flex justify-between gap-3">
                        <span className="text-[#7E7E8A]">Delivery Address:</span>
                        <span className="text-white text-right">
                          {previewDeliveryAddress || 'Enter street & city above'}
                        </span>
                      </div>
                    </div>

                    <div className="border-t border-[#1A1A22] pt-2 space-y-1">
                      {entries.map((entry) => {
                        const unitPrice = getEffectivePrice(entry.product);
                        return (
                          <div
                            key={`wa-${entry.product.id}-${entry.size}`}
                            className="flex justify-between gap-2 text-[#D4D4DC]"
                          >
                            <span className="truncate">
                              {entry.quantity}× {entry.product.title} ({entry.size})
                            </span>
                            <span className="tabular-nums shrink-0 text-white">
                              {formatMoney(unitPrice * entry.quantity, currency)}
                            </span>
                          </div>
                        );
                      })}
                      <div className="flex justify-between text-[#888892] pt-1">
                        <span>Subtotal / Shipping</span>
                        <span className="tabular-nums">
                          {formatMoney(subtotal, currency)} +{' '}
                          {shippingFee === 0 ? 'FREE' : formatMoney(shippingFee, currency)}
                        </span>
                      </div>
                      <div className="flex justify-between font-semibold text-white">
                        <span>Order Total</span>
                        <span className="tabular-nums">{formatMoney(total, currency)}</span>
                      </div>
                    </div>

                    {!configuredWhatsAppDigits && (
                      <div className="flex items-start gap-2 border border-red-900/60 bg-[#140A0A] px-3 py-2 text-red-300">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                        <span>
                          CRESCENT business WhatsApp number is not configured yet in Admin → Integrations.
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {error && (
                  <p className="text-xs text-red-400 text-center tracking-wide">{error}</p>
                )}

                <div className="pt-1">
                  <button
                    type="button"
                    disabled={
                      (!allowNardo && !allowWhatsApp) ||
                      submitting !== null ||
                      (effectiveMethod === 'whatsapp' && !configuredWhatsAppDigits)
                    }
                    onClick={handlePrimarySubmit}
                    className="w-full flex items-center justify-center gap-2 bg-white hover:bg-[#E5E5E5] text-black py-3.5 px-5 text-xs font-bold uppercase tracking-[0.18em] transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    {effectiveMethod === 'nardo_pay' ? (
                      <>
                        <CreditCard className="h-4 w-4" />
                        <span>
                          {submitting === 'nardo_pay'
                            ? 'OPENING NARDOPAY...'
                            : `CONTINUE TO ${checkoutCfg.nardoPayButtonLabel || 'NARDOPAY'}`}
                        </span>
                      </>
                    ) : (
                      <>
                        <MessageCircle className="h-4 w-4" />
                        <span>
                          {submitting === 'whatsapp'
                            ? 'PREPARING WHATSAPP ORDER...'
                            : checkoutCfg.whatsappOrderButtonLabel || 'ORDER VIA WHATSAPP'}
                        </span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      <OrderReceiptModal
        order={viewingReceipt}
        onClose={() => setViewingReceipt(null)}
      />
    </>
  );
}

