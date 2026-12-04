import type { ClubOrder, StoreSettings } from '../types.ts';
import { escapeHtml, formatMoney } from './clubData.ts';

function formatPaymentStatusLabel(order: ClubOrder): string {
  switch (order.paymentStatus) {
    case 'verified_paid':
      return 'PAID (VERIFIED)';
    case 'whatsapp_order':
      return 'WHATSAPP ORDER';
    case 'failed':
      return 'PAYMENT FAILED';
    case 'pending_verification':
    default:
      return 'PENDING PAYMENT VERIFICATION';
  }
}

export function renderCustomerReceiptEmailHtml(
  order: ClubOrder,
  settings: StoreSettings
): string {
  const brand = escapeHtml(settings.brandName || 'CRESCENT CLUB®');
  const tagline = escapeHtml(settings.brandTagline || 'NOT MADE TO BLEND.');
  const supportEmail = escapeHtml(settings.supportEmail || settings.ownerEmail || 'support@crescentclub.ma');
  const payLabel = formatPaymentStatusLabel(order);
  const methodLabel =
    order.paymentMethod === 'nardo_pay' ? 'NardoPay' : 'Order via WhatsApp';

  const itemsRows = order.items
    .map((item) => {
      const safeTitle = escapeHtml(item.title);
      const safeSize = escapeHtml(item.size);
      const lineTotal = formatMoney(item.unitPrice * item.quantity, order.currency);
      const unitStr = formatMoney(item.unitPrice, order.currency);
      return `
      <tr>
        <td style="padding:12px 0;border-bottom:1px solid #1f1f1f;color:#ffffff;font-size:13px;">
          <strong>${safeTitle}</strong><br/>
          <span style="color:#888888;font-size:11px;letter-spacing:0.12em;">SIZE: ${safeSize} &nbsp;•&nbsp; QTY: ${item.quantity} &nbsp;•&nbsp; ${escapeHtml(unitStr)} each</span>
        </td>
        <td style="padding:12px 0;border-bottom:1px solid #1f1f1f;color:#ffffff;font-size:13px;text-align:right;white-space:nowrap;">
          ${escapeHtml(lineTotal)}
        </td>
      </tr>`;
    })
    .join('');

  return `
  <div style="background:#050507;color:#ffffff;padding:36px 20px;font-family:Helvetica,Arial,sans-serif;">
    <div style="max-width:600px;margin:0 auto;background:#0d0d10;border:1px solid #222226;padding:32px;">
      <div style="border-bottom:1px solid #222226;padding-bottom:20px;margin-bottom:24px;">
        <div style="font-size:18px;letter-spacing:0.24em;font-weight:700;text-transform:uppercase;">${brand}</div>
        <div style="font-size:11px;letter-spacing:0.18em;color:#888888;margin-top:4px;">${tagline}</div>
      </div>

      <p style="font-size:11px;letter-spacing:0.2em;text-transform:uppercase;color:#b85c5f;margin:0 0 6px;">
        ORDER CONFIRMATION & OFFICIAL RECEIPT
      </p>
      <h1 style="font-size:22px;margin:0 0 18px;letter-spacing:0.08em;">Order ${escapeHtml(order.orderNumber)}</h1>

      <table style="width:100%;border-collapse:collapse;margin-bottom:22px;font-size:12px;color:#cccccc;">
        <tr>
          <td style="padding:4px 0;color:#888888;">Date &amp; Time</td>
          <td style="padding:4px 0;text-align:right;">${escapeHtml(new Date(order.createdAt).toLocaleString())}</td>
        </tr>
        <tr>
          <td style="padding:4px 0;color:#888888;">Payment Method</td>
          <td style="padding:4px 0;text-align:right;">${escapeHtml(methodLabel)}</td>
        </tr>
        <tr>
          <td style="padding:4px 0;color:#888888;">Payment Status</td>
          <td style="padding:4px 0;text-align:right;color:#ffffff;font-weight:700;">${escapeHtml(payLabel)}</td>
        </tr>
      </table>

      <div style="background:#070709;border:1px solid #1f1f1f;padding:16px;margin-bottom:24px;font-size:12px;line-height:1.6;">
        <div style="font-size:10px;letter-spacing:0.18em;color:#888888;text-transform:uppercase;margin-bottom:8px;">CUSTOMER &amp; SHIPPING DETAILS</div>
        <div><strong>${escapeHtml(order.customerName)}</strong></div>
        <div>${escapeHtml(order.customerEmail)}</div>
        <div>${escapeHtml(order.phone)}</div>
        <div>${escapeHtml(order.address || 'Standard Local Delivery')}</div>
        <div>${escapeHtml(order.city)}${order.stateRegion ? `, ${escapeHtml(order.stateRegion)}` : ''}${order.postalCode ? ` ${escapeHtml(order.postalCode)}` : ''} — ${escapeHtml(order.country)}</div>
      </div>

      <table style="width:100%;border-collapse:collapse;margin-bottom:18px;">
        ${itemsRows}
      </table>

      <table style="width:100%;border-collapse:collapse;font-size:13px;margin-bottom:24px;">
        <tr>
          <td style="padding:5px 0;color:#888888;">Subtotal</td>
          <td style="padding:5px 0;text-align:right;">${escapeHtml(formatMoney(order.subtotal, order.currency))}</td>
        </tr>
        <tr>
          <td style="padding:5px 0;color:#888888;">Shipping / Delivery</td>
          <td style="padding:5px 0;text-align:right;">${order.shippingFee === 0 ? 'FREE' : escapeHtml(formatMoney(order.shippingFee, order.currency))}</td>
        </tr>
        ${
          order.discountAmount > 0
            ? `<tr><td style="padding:5px 0;color:#888888;">Discount</td><td style="padding:5px 0;text-align:right;">-${escapeHtml(formatMoney(order.discountAmount, order.currency))}</td></tr>`
            : ''
        }
        <tr>
          <td style="padding:10px 0 0;border-top:1px solid #262626;font-weight:700;">TOTAL</td>
          <td style="padding:10px 0 0;border-top:1px solid #262626;text-align:right;font-weight:700;font-size:15px;">${escapeHtml(formatMoney(order.total, order.currency))}</td>
        </tr>
      </table>

      <div style="border-top:1px solid #222226;padding-top:18px;font-size:11px;color:#888888;line-height:1.6;">
        Fulfillment updates will be shared to ${escapeHtml(order.phone)} and ${escapeHtml(order.customerEmail)}.<br/>
        Customer Support: <span style="color:#ffffff;">${supportEmail}</span>
      </div>
    </div>
  </div>`;
}

export function renderOwnerReceiptEmailHtml(
  order: ClubOrder,
  settings: StoreSettings
): string {
  const brand = escapeHtml(settings.brandName || 'CRESCENT CLUB®');
  const payLabel = formatPaymentStatusLabel(order);
  const itemsLines = order.items
    .map(
      (i) =>
        `<li style="margin-bottom:6px;"><strong>${i.quantity}x ${escapeHtml(i.title)}</strong> — Size: ${escapeHtml(i.size)} (${escapeHtml(formatMoney(i.unitPrice * i.quantity, order.currency))})</li>`
    )
    .join('');

  return `
  <div style="background:#050507;color:#ffffff;padding:32px 20px;font-family:Helvetica,Arial,sans-serif;">
    <div style="max-width:600px;margin:0 auto;background:#0d0d10;border:1px solid #2b2b30;padding:28px;">
      <div style="font-size:11px;letter-spacing:0.2em;color:#b85c5f;text-transform:uppercase;margin-bottom:6px;">
        ${brand} — OWNER FULFILLMENT COPY
      </div>
      <h1 style="font-size:20px;margin:0 0 16px;">New Order ${escapeHtml(order.orderNumber)} — ${escapeHtml(formatMoney(order.total, order.currency))}</h1>

      <div style="background:#070709;border:1px solid #1f1f1f;padding:16px;margin-bottom:18px;font-size:13px;line-height:1.7;">
        <div><strong>Customer:</strong> ${escapeHtml(order.customerName)}</div>
        <div><strong>Email:</strong> ${escapeHtml(order.customerEmail)}</div>
        <div><strong>International Phone:</strong> ${escapeHtml(order.phone)}</div>
        <div><strong>Country:</strong> ${escapeHtml(order.country)}</div>
        <div><strong>City / Region / Postal:</strong> ${escapeHtml(order.city)}${order.stateRegion ? `, ${escapeHtml(order.stateRegion)}` : ''}${order.postalCode ? ` (${escapeHtml(order.postalCode)})` : ''}</div>
        <div><strong>Street Address:</strong> ${escapeHtml(order.address || 'N/A')}</div>
        <div><strong>Payment Method:</strong> ${escapeHtml(order.paymentMethod === 'nardo_pay' ? 'NardoPay' : 'Order via WhatsApp')}</div>
        <div><strong>Payment Confirmation:</strong> ${escapeHtml(payLabel)}${order.paymentReference ? ` (Ref: ${escapeHtml(order.paymentReference)})` : ''}</div>
      </div>

      <div style="font-size:11px;letter-spacing:0.16em;color:#888888;text-transform:uppercase;margin-bottom:8px;">
        ITEMS TO PACK
      </div>
      <ul style="padding-left:18px;margin:0 0 18px;font-size:13px;color:#e5e5e5;">
        ${itemsLines}
      </ul>

      <div style="border-top:1px solid #262626;padding-top:12px;font-size:13px;">
        <div>Subtotal: ${escapeHtml(formatMoney(order.subtotal, order.currency))}</div>
        <div>Shipping Price: ${order.shippingFee === 0 ? 'FREE' : escapeHtml(formatMoney(order.shippingFee, order.currency))}</div>
        <div style="margin-top:6px;font-size:15px;font-weight:700;">Total Paid / Due: ${escapeHtml(formatMoney(order.total, order.currency))}</div>
      </div>
    </div>
  </div>`;
}
