import {
  STOREFRONT_CONFIG,
  type DiscountShowcaseConfig,
  type DiscountShowcaseItemConfig,
  type FooterRegionOption,
} from '../config/storefrontConfig.ts';
import { createDefaultWebsiteEditorConfig } from '../config/websiteEditorSchema.ts';
import {
  DEFAULT_OWNER_NOTIFICATION_PREFS,
  DEFAULT_OWNER_PREORDER_SETTINGS,
  createDefaultOwnerSocialLinks,
  getPreOrderAvailability,
  normalizeOwnerPreOrderSettings,
  normalizeProductPreOrderConfig,
} from '../config/ownerControlsSchema.ts';
import type { ClubProduct, ClubState, SizeOption, StoreSettings } from '../types.ts';

export const DEFAULT_BRAND_LOGO_URL =
  '/assets/aistudio/WhatsApp_Image_2026-08-31_at_21.12.51-removebg-preview_03f64547.png';

/** Chrome "Crescent" script + rosary logo (transparent PNG) used in the storefront header. */
export const STORE_CHROME_LOGO_URL = '/assets/crescent-logo-chrome.png';

/** New CRESCENT calligraphy logo (transparent PNG) used by the 3D intro, storefront header and 3D boutique. */
export const BRAND_SCRIPT_LOGO_URL = '/assets/crescent-logo-script.png';

/** Empty or legacy default -> new script logo; a custom logo set in Admin is kept. */
export function resolveBrandLogoUrl(configured?: string | null): string {
  return !configured || configured === DEFAULT_BRAND_LOGO_URL ? BRAND_SCRIPT_LOGO_URL : configured;
}

export const ALL_SIZES: SizeOption[] = ['S', 'M', 'L', 'XL', 'XXL'];

export const CRESCENT_COLLECTIONS = [
  'ALL PIECES',
  'SHELLS',
  'LOWER FORM',
  'UPPER FORM',
  'OBJECTS',
] as const;

export const PRODUCT_COLLECTIONS = [
  'SHELLS',
  'LOWER FORM',
  'UPPER FORM',
  'OBJECTS',
] as const;

export function normalizeProductCategory(rawCategory?: string, title?: string): string {
  const cat = (rawCategory || '').trim().toUpperCase();
  const text = `${cat} ${(title || '').trim().toUpperCase()}`;

  if (cat === 'SHELLS' || cat === 'OUTERWEAR') return 'SHELLS';
  if (cat === 'LOWER FORM' || cat === 'BOTTOMS') return 'LOWER FORM';
  if (cat === 'UPPER FORM' || cat === 'TOPS') return 'UPPER FORM';
  if (cat === 'OBJECTS' || cat === 'ACCESSORIES') return 'OBJECTS';

  if (/(HOODIE|JACKET|BOMBER|COAT|SHELL|OUTER)/.test(text)) return 'SHELLS';
  if (/(PANT|TROUSER|DENIM|SHORT|SWEATPANT|CARGO|BOTTOM)/.test(text)) return 'LOWER FORM';
  if (/(TEE|T-SHIRT|SHIRT|KNIT|SWEATER|TOP|POLO)/.test(text)) return 'UPPER FORM';
  if (/(BAG|CAP|HAT|BEANIE|BELT|OBJECT|ACCESSORY)/.test(text)) return 'OBJECTS';

  return cat || 'SHELLS';
}

export const INITIAL_PRODUCTS: ClubProduct[] = [
  {
    id: 'cc-camo-hoodie',
    title: 'MONOLITH BLACK CAMO HOODIE',
    category: 'SHELLS',
    description:
      '520GSM heavy loop-back French terry with tonal jacquard camouflage and dropped shoulders. Pre-shrunk boxy silhouette finished with double-lined hood.',
    imageUrl: '/src/assets/images/product_camo_hoodie_1796081286664.jpg',
    gallery: ['/src/assets/images/product_camo_hoodie_1796081286664.jpg'],
    price: 1250,
    onSale: false,
    oldPrice: 1250,
    salePrice: 1250,
    sizes: ['S', 'M', 'L', 'XL', 'XXL'],
    stock: 14,
    featured: true,
    createdAt: '2026-08-01T10:00:00.000Z',
  },
  {
    id: 'cc-cargo-pant',
    title: 'TACTICAL RIPSTOP CARGO PANT',
    category: 'LOWER FORM',
    description:
      'Japanese water-repellent cotton ripstop with articulated knee pleats, gusseted cargo pockets, and adjustable ankle drawcords.',
    imageUrl: '/src/assets/images/product_cargo_pants_1796081287385.jpg',
    gallery: ['/src/assets/images/product_cargo_pants_1796081287385.jpg'],
    price: 1350,
    onSale: true,
    oldPrice: 1350,
    salePrice: 1100,
    sizes: ['S', 'M', 'L', 'XL'],
    stock: 9,
    featured: true,
    createdAt: '2026-08-02T10:00:00.000Z',
  },
  {
    id: 'cc-box-tee',
    title: 'HEAVYWEIGHT BOXY ARCHIVE TEE',
    category: 'UPPER FORM',
    description:
      '310GSM combed organic cotton jersey featuring raised high-density matte ink back print and thick ribbed collar.',
    imageUrl: '/src/assets/images/product_box_tee_1796081286687.jpg',
    gallery: ['/src/assets/images/product_box_tee_1796081286687.jpg'],
    price: 550,
    onSale: false,
    oldPrice: 550,
    salePrice: 550,
    sizes: ['S', 'M', 'L', 'XL', 'XXL'],
    stock: 22,
    featured: true,
    createdAt: '2026-08-03T10:00:00.000Z',
  },
  {
    id: 'cc-bomber-jacket',
    title: 'OBSIDIAN FLIGHT BOMBER JACKET',
    category: 'SHELLS',
    description:
      'Ballistic matte nylon flight shell insulated with lightweight thermal wadding, gunmetal two-way zip hardware, and utility sleeve pocket.',
    imageUrl: '/src/assets/images/product_bomber_jacket_1796081287761.jpg',
    gallery: ['/src/assets/images/product_bomber_jacket_1796081287761.jpg'],
    price: 1950,
    onSale: false,
    oldPrice: 1950,
    salePrice: 1950,
    sizes: ['M', 'L', 'XL'],
    stock: 0,
    featured: true,
    createdAt: '2026-08-04T10:00:00.000Z',
  },
  {
    id: 'cc-tactical-cap',
    title: 'STEALTH NYLON 6-PANEL CAP',
    category: 'OBJECTS',
    description:
      'Unstructured technical nylon crown with tonal CRESCENT CLUB embroidery and rear webbing strap closure.',
    imageUrl: '/src/assets/images/product_tactical_cap_1796081288706.jpg',
    gallery: ['/src/assets/images/product_tactical_cap_1796081288706.jpg'],
    price: 390,
    onSale: false,
    oldPrice: 390,
    salePrice: 390,
    sizes: ['M', 'L'],
    stock: 18,
    featured: false,
    createdAt: '2026-08-05T10:00:00.000Z',
  },
  {
    id: 'cc-knit-beanie',
    title: 'CRESCENT MERINO RIBBED BEANIE',
    category: 'OBJECTS',
    description:
      'Chunky gauge 100% merino wool fisherman cuff beanie in deep jet black with woven interior club label.',
    imageUrl: '/src/assets/images/club_knit_beanie_1796083207693.jpg',
    gallery: ['/src/assets/images/club_knit_beanie_1796083207693.jpg'],
    price: 420,
    onSale: true,
    oldPrice: 420,
    salePrice: 340,
    sizes: ['M', 'L'],
    stock: 11,
    featured: false,
    createdAt: '2026-08-06T10:00:00.000Z',
  },
  {
    id: 'cc-leather-jacket',
    title: 'DISTRESSED MOTO LEATHER JACKET',
    category: 'SHELLS',
    description:
      'Full-grain tumbled calfskin leather jacket with cropped boxy proportions, concealed snap collar, and cupro satin lining.',
    imageUrl: '/src/assets/images/club_leather_jacket_1796083207990.jpg',
    gallery: ['/src/assets/images/club_leather_jacket_1796083207990.jpg'],
    price: 2850,
    onSale: false,
    oldPrice: 2850,
    salePrice: 2850,
    sizes: ['S', 'M', 'L', 'XL'],
    stock: 0,
    featured: true,
    createdAt: '2026-08-07T10:00:00.000Z',
  },
  {
    id: 'cc-washed-sweatpants',
    title: 'WASHED CHARCOAL LOUNGE SWEATPANT',
    category: 'LOWER FORM',
    description:
      'Garment-dyed 480GSM heavy fleece wide-leg sweatpants with enzyme stone wash and raw edge hem finish.',
    imageUrl: '/src/assets/images/club_washed_sweatpants_1796083208585.jpg',
    gallery: ['/src/assets/images/club_washed_sweatpants_1796083208585.jpg'],
    price: 890,
    onSale: false,
    oldPrice: 890,
    salePrice: 890,
    sizes: ['S', 'M', 'L', 'XL', 'XXL'],
    stock: 9,
    featured: false,
    createdAt: '2026-08-08T10:00:00.000Z',
  },
  {
    id: 'cc-zip-knit',
    title: 'NOCTURNE HALF-ZIP KNIT SWEATER',
    category: 'UPPER FORM',
    description:
      'Structured waffle-knit cotton-blend pullover with brushed silver quarter-zip closure and ribbed storm collar.',
    imageUrl: '/src/assets/images/club_zip_knit_1796083209499.jpg',
    gallery: ['/src/assets/images/club_zip_knit_1796083209499.jpg'],
    price: 1050,
    onSale: false,
    oldPrice: 1050,
    salePrice: 1050,
    sizes: ['S', 'M', 'L', 'XL'],
    stock: 7,
    featured: true,
    createdAt: '2026-08-09T10:00:00.000Z',
  },
  {
    id: 'cc-crossbody-bag',
    title: 'UTILITY BALLISTIC CROSSBODY BAG',
    category: 'OBJECTS',
    description:
      'Cordura 1000D ballistic nylon modular sling with matte aluminum magnetic buckle and waterproof YKK AquaGuard zippers.',
    imageUrl: '/src/assets/images/club_crossbody_bag_1796083209614.jpg',
    gallery: ['/src/assets/images/club_crossbody_bag_1796083209614.jpg'],
    price: 850,
    onSale: true,
    oldPrice: 850,
    salePrice: 680,
    sizes: ['M'],
    stock: 12,
    featured: false,
    createdAt: '2026-08-10T10:00:00.000Z',
  },
  {
    id: 'cc-track-pant',
    title: 'TECHNICAL PIPED TRACK PANT',
    category: 'LOWER FORM',
    description:
      'Lightweight matte stretch poly-taffeta track trouser with contrast reflective piping and concealed side seam zips.',
    imageUrl: '/src/assets/images/club_track_pant_1796083209762.jpg',
    gallery: ['/src/assets/images/club_track_pant_1796083209762.jpg'],
    price: 950,
    onSale: false,
    oldPrice: 950,
    salePrice: 950,
    sizes: ['S', 'M', 'L', 'XL'],
    stock: 15,
    featured: false,
    createdAt: '2026-08-11T10:00:00.000Z',
  },
  {
    id: 'cc-mystery-box',
    title: 'MYSTERY BOX',
    category: 'OBJECTS',
    description:
      'A sealed surprise box of Crescent Club pieces. Contents stay secret until you open it. Limited quantity.',
    imageUrl: '/assets/mystery-box.png',
    gallery: ['/assets/mystery-box.png'],
    price: 799,
    onSale: false,
    oldPrice: 799,
    salePrice: 799,
    sizes: ['M'],
    stock: 20,
    featured: false,
    // Hidden by default: switch it ON from Admin > Products (ACTIVE / HIDDEN button).
    active: false,
    createdAt: '2026-08-12T10:00:00.000Z',
  },
];

function getDefaultCountdownTargetIso(): string {
  return '2027-05-12T00:00';
}

export function generateSecurePasscode(prefix = 'CRESCENT'): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let part1 = '';
  let part2 = '';
  const bytes = new Uint8Array(8);
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  for (let i = 0; i < 4; i++) {
    part1 += chars[bytes[i] % chars.length];
    part2 += chars[bytes[i + 4] % chars.length];
  }
  return `${prefix}-${part1}-${part2}`;
}

export function createDefaultClubState(): ClubState {
  return {
    settings: {
      brandName: 'CRESCENT CLUB®',
      brandLogoUrl: DEFAULT_BRAND_LOGO_URL,
      brandTagline: 'NOT MADE TO BLEND.',
      announcementText: STOREFRONT_CONFIG.announcementMarquee.text,
      announcementEnabled: STOREFRONT_CONFIG.announcementMarquee.enabled,
      announcementSpeedSeconds: STOREFRONT_CONFIG.announcementMarquee.speedSeconds,
      discountShowcase: structuredClone(STOREFRONT_CONFIG.discountShowcase),
      footerConfig: structuredClone(STOREFRONT_CONFIG.footer),
      storeOpen: true,
      closedMessage:
        'THE CRESCENT ARCHIVE IS CURRENTLY CLOSED BETWEEN DROPS. REQUEST EARLY ACCESS FOR THE NEXT RELEASE.',
      ownerEmail: 'crescentclub012@gmail.com',
      supportEmail: 'crescentclub012@gmail.com',
      ownerSocialLinks: createDefaultOwnerSocialLinks(),
      ownerNotificationPrefs: structuredClone(DEFAULT_OWNER_NOTIFICATION_PREFS),
      ownerPreOrderSettings: structuredClone(DEFAULT_OWNER_PREORDER_SETTINGS),
      currency: 'MAD',
      shippingFee: 0,
      shippingRatesByCountry: {},
      freeShippingEnabled: true,
      freeShippingThreshold: 0,
      lockStorefront: true,
      earlyAccessCode: '',
      showEarlyAccessForm: true,
      showBoutiqueIntro: true,
      show3DHomeLogo: true,
      animate3DHomeLogo: true,
      homeLogoRotationSpeed: 'normal',
      showCamoBackground: true,
      camoIntensity: 0.9,
      showCountdown: false,
      countdownTargetIso: getDefaultCountdownTargetIso(),
      countdownTimezone: 'Morocco/Casablanca',
      siteEditor: createDefaultWebsiteEditorConfig(),
    },
    integrations: {
      whatsappNumber: '212600000000',
      nardoPayUrl: 'https://checkout.nardopay.com/pay',
      resendFromEmail: 'CRESCENT CLUB® <onboarding@resend.dev>',
      resendSubject: 'CRESCENT CLUB® — Your Private Early Access Code',
      resendTemplate:
        'Welcome to CRESCENT CLUB® — NOT MADE TO BLEND.\n\nYour private Early Access Passcode is: {{code}}\n\nEnter it at the gate to enter the boutique and unlock the drop.',
    },
    accessPasswords: [],
    products: INITIAL_PRODUCTS,
    subscribers: [],
    orders: [],
    cart: [],
  };
}

const CUTOUT_BY_LEGACY_FILENAME: Record<string, string> = {
  'product_camo_hoodie_1796081286664.jpg': '/src/assets/images/cutouts/product_camo_hoodie_1796081286664.webp',
  'product_cargo_pants_1796081287385.jpg': '/src/assets/images/cutouts/product_cargo_pants_1796081287385.webp',
  'product_box_tee_1796081286687.jpg': '/src/assets/images/cutouts/product_box_tee_1796081286687.webp',
  'product_bomber_jacket_1796081287761.jpg': '/src/assets/images/cutouts/product_bomber_jacket_1796081287761.webp',
  'product_tactical_cap_1796081288706.jpg': '/src/assets/images/cutouts/product_tactical_cap_1796081288706.webp',
  'club_knit_beanie_1796083207693.jpg': '/src/assets/images/cutouts/club_knit_beanie_1796083207693.webp',
  'club_leather_jacket_1796083207990.jpg': '/src/assets/images/cutouts/club_leather_jacket_1796083207990.webp',
  'club_washed_sweatpants_1796083208585.jpg': '/src/assets/images/cutouts/club_washed_sweatpants_1796083208585.webp',
  'club_zip_knit_1796083209499.jpg': '/src/assets/images/cutouts/club_zip_knit_1796083209499.webp',
  'club_crossbody_bag_1796083209614.jpg': '/src/assets/images/cutouts/club_crossbody_bag_1796083209614.webp',
  'club_track_pant_1796083209762.jpg': '/src/assets/images/cutouts/club_track_pant_1796083209762.webp',
};

export function resolveStorefrontProductImage(imageUrl: string): string {
  if (!imageUrl) return '';
  const match = imageUrl.match(/\/src\/assets\/images\/([^/?#]+)$/);
  if (match && CUTOUT_BY_LEGACY_FILENAME[match[1]]) {
    return CUTOUT_BY_LEGACY_FILENAME[match[1]];
  }
  return imageUrl;
}

export function getEffectivePrice(product: ClubProduct): number {
  if (product.onSale && product.salePrice > 0) {
    return product.salePrice;
  }
  return product.price;
}

export function getProductPurchaseInfo(
  product: ClubProduct,
  settings?: Partial<StoreSettings> | null,
  nowMs = Date.now()
) {
  const preOrder = normalizeProductPreOrderConfig(product.preOrder);
  if (preOrder.enabled) {
    const policy = normalizeOwnerPreOrderSettings(settings?.ownerPreOrderSettings);
    const availability = getPreOrderAvailability(
      preOrder,
      policy.preOrdersEnabledGlobally,
      nowMs
    );
    return {
      isPreOrder: true,
      canPurchase: availability.canOrder,
      maxQty: availability.canOrder ? availability.remaining : 0,
      remaining: availability.remaining,
      maxPreOrders: availability.maxPreOrders,
      reservedCount: availability.reservedCount,
      expectedShippingDate: preOrder.expectedShippingDate || '',
      startDate: preOrder.startDate || '',
      endDate: preOrder.endDate || '',
      reason: availability.reason,
      upfrontPaymentNotice: policy.upfrontPaymentNotice,
      bankTransferNotice: policy.bankTransferNotice,
    };
  }
  const stock = Math.max(0, Math.floor(Number(product.stock) || 0));
  return {
    isPreOrder: false,
    canPurchase: stock > 0,
    maxQty: stock,
    remaining: stock,
    maxPreOrders: 0,
    reservedCount: 0,
    expectedShippingDate: '',
    startDate: '',
    endDate: '',
    reason: stock <= 0 ? 'Sold out.' : undefined,
    upfrontPaymentNotice: '',
    bankTransferNotice: '',
  };
}

export function resolveDiscountShowcaseItem(
  product: ClubProduct,
  item: DiscountShowcaseItemConfig,
  defaultBadgeLabel = 'SALE'
): {
  originalPrice: number;
  salePrice: number;
  discountLabel: string;
  discountPercent: number;
} {
  const baseOriginal =
    product.oldPrice > product.price ? product.oldPrice : product.price;

  let salePrice = getEffectivePrice(product);
  if (typeof item.customSalePrice === 'number' && item.customSalePrice > 0) {
    salePrice = item.customSalePrice;
  } else if (
    typeof item.discountPercent === 'number' &&
    item.discountPercent > 0 &&
    item.discountPercent < 100
  ) {
    salePrice = Math.max(1, Math.round(baseOriginal * (1 - item.discountPercent / 100)));
  }

  const computedPct =
    baseOriginal > salePrice && baseOriginal > 0
      ? Math.round(((baseOriginal - salePrice) / baseOriginal) * 100)
      : item.discountPercent || 0;

  const customLabel = (item.discountLabel || '').trim();
  const discountLabel =
    customLabel || (computedPct > 0 ? `-${computedPct}%` : defaultBadgeLabel);

  return {
    originalPrice: baseOriginal,
    salePrice,
    discountLabel,
    discountPercent: computedPct,
  };
}

export function getEffectiveProductWithShowcase(
  product: ClubProduct,
  showcase?: DiscountShowcaseConfig
): ClubProduct {
  if (!showcase || !showcase.enabled) return product;
  const match = showcase.items.find((i) => i.productId === product.id);
  if (!match) return product;
  const resolved = resolveDiscountShowcaseItem(
    product,
    match,
    showcase.defaultBadgeLabel
  );
  if (resolved.salePrice > 0 && resolved.salePrice < resolved.originalPrice) {
    return {
      ...product,
      onSale: true,
      oldPrice: resolved.originalPrice,
      salePrice: resolved.salePrice,
    };
  }
  return product;
}

export function formatMoney(amount: number, currency: string): string {
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  return `${safeAmount.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} ${currency || 'MAD'}`;
}

export function formatMoneyInRegion(
  amountBase: number,
  baseCurrency: string,
  region?: FooterRegionOption | null
): string {
  if (!region || !Number.isFinite(region.exchangeRateFromBase) || region.exchangeRateFromBase <= 0) {
    return formatMoney(amountBase, baseCurrency);
  }
  const converted = (Number.isFinite(amountBase) ? amountBase : 0) * region.exchangeRateFromBase;
  return formatMoney(converted, region.currency || baseCurrency);
}

export function mapTimezoneAlias(tz: string): string {
  const cleaned = (tz || '').trim();
  if (!cleaned || cleaned.toLowerCase() === 'morocco/casablanca') {
    return 'Africa/Casablanca';
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: cleaned }).format(new Date());
    return cleaned;
  } catch {
    return 'Africa/Casablanca';
  }
}

export function computeCountdown(targetIso: string, timezone: string) {
  const resolvedTz = mapTimezoneAlias(timezone);
  let targetMs = Date.parse(targetIso);

  if (Number.isNaN(targetMs)) {
    return { days: 0, hours: 0, minutes: 0, seconds: 0, expired: true, timezone: resolvedTz };
  }

  // If the stored value is a naive datetime-local string (no Z or offset), interpret it in the configured timezone
  if (targetIso && !/[zZ]|[+-]\d{2}:?\d{2}$/.test(targetIso.trim())) {
    try {
      const naiveDate = new Date(targetIso);
      if (!Number.isNaN(naiveDate.getTime())) {
        const utcParts = new Date(naiveDate.toLocaleString('en-US', { timeZone: 'UTC' }));
        const tzParts = new Date(naiveDate.toLocaleString('en-US', { timeZone: resolvedTz }));
        const offsetMs = utcParts.getTime() - tzParts.getTime();
        targetMs = naiveDate.getTime() + offsetMs;
      }
    } catch {
      // keep Date.parse fallback
    }
  }

  const diff = Math.max(0, targetMs - Date.now());
  const expired = diff <= 0;
  const totalSeconds = Math.floor(diff / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  return { days, hours, minutes, seconds, expired, timezone: resolvedTz };
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderResendTemplateHtml(
  template: string,
  code: string,
  brandName: string,
  tagline: string
): string {
  const bodyText = (template || 'Your Early Access Code is: {{code}}').replace(
    /\{\{\s*code\s*\}\}/gi,
    code
  );
  const paragraphs = bodyText
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map(
      (line) =>
        `<p style="margin:0 0 12px;color:#d4d4d4;font-size:14px;line-height:1.6;">${escapeHtml(
          line
        )}</p>`
    )
    .join('');

  return `
  <div style="background:#000000;color:#ffffff;padding:40px 24px;font-family:Helvetica,Arial,sans-serif;">
    <div style="max-width:520px;margin:0 auto;border:1px solid #1f1f1f;background:#0d0d0d;padding:32px;">
      <div style="font-size:16px;letter-spacing:0.22em;text-transform:uppercase;color:#ffffff;font-weight:700;margin-bottom:6px;">
        ${escapeHtml(brandName)}
      </div>
      <div style="font-size:11px;letter-spacing:0.18em;text-transform:uppercase;color:#888888;margin-bottom:28px;">
        ${escapeHtml(tagline)}
      </div>
      ${paragraphs}
      <div style="margin-top:24px;padding:18px;border:1px solid #2b2b2b;background:#000000;text-align:center;">
        <div style="font-size:10px;letter-spacing:0.2em;text-transform:uppercase;color:#888888;margin-bottom:8px;">
          EARLY ACCESS PASSCODE
        </div>
        <div style="font-size:22px;letter-spacing:0.28em;font-weight:700;color:#ffffff;">
          ${escapeHtml(code)}
        </div>
      </div>
    </div>
  </div>`;
}

export function sanitizeWhatsAppDigits(rawNumber?: string): string {
  const digits = (rawNumber || '').replace(/[^\d]/g, '');
  return digits.length >= 7 ? digits : '';
}

export interface WhatsAppOrderMessageInput {
  brandName?: string;
  orderNumber: string;
  customerName: string;
  phone: string;
  customerEmail?: string;
  address: string;
  city: string;
  stateRegion?: string;
  postalCode?: string;
  country: string;
  currency: string;
  subtotal: number;
  shippingFee: number;
  total: number;
  isPreOrder?: boolean;
  expectedShippingDate?: string;
  items: Array<{
    title: string;
    size: string;
    quantity: number;
    unitPrice: number;
    isPreOrder?: boolean;
    expectedShippingDate?: string;
  }>;
}

export function formatWhatsAppOrderMessage(input: WhatsAppOrderMessageInput): string {
  const brand = (input.brandName || 'CRESCENT CLUB®').trim();
  const hasPreOrder = Boolean(input.isPreOrder || input.items.some((i) => i.isPreOrder));
  const shipDate =
    input.expectedShippingDate ||
    input.items.find((i) => i.expectedShippingDate)?.expectedShippingDate ||
    '';

  const itemsLines = input.items
    .map((item) => {
      const unitFormatted = formatMoney(item.unitPrice, input.currency);
      const lineFormatted = formatMoney(item.unitPrice * item.quantity, input.currency);
      const preTag = item.isPreOrder
        ? ` [PRE-ORDER${item.expectedShippingDate ? ` • Ships ${item.expectedShippingDate}` : ''}]`
        : '';
      return `• ${item.title}${preTag} | Size: ${item.size} | Qty: ${item.quantity} | Unit: ${unitFormatted} | Total: ${lineFormatted}`;
    })
    .join('\n');

  const fullAddressParts = [
    input.address.trim(),
    input.city.trim(),
    input.stateRegion?.trim(),
    input.postalCode?.trim(),
    input.country.trim(),
  ].filter(Boolean);

  return [
    hasPreOrder
      ? `*${brand} — PRE-ORDER BANK TRANSFER ${input.orderNumber}*`
      : `*${brand} — WHATSAPP ORDER ${input.orderNumber}*`,
    '',
    '*PRODUCTS*',
    itemsLines,
    '',
    '*ORDER SUMMARY*',
    `Subtotal: ${formatMoney(input.subtotal, input.currency)}`,
    `Shipping: ${
      input.shippingFee === 0 ? 'FREE' : formatMoney(input.shippingFee, input.currency)
    }`,
    `Total: ${formatMoney(input.total, input.currency)}`,
    ...(hasPreOrder
      ? [
          `Expected Shipping Date: ${shipDate || 'To be confirmed prior to dispatch'}`,
          'Payment Policy: Full payment required upfront via Bank Transfer (pending manual verification)',
        ]
      : []),
    '',
    '*DELIVERY DETAILS*',
    `Customer Name: ${input.customerName.trim()}`,
    `Phone Number: ${input.phone.trim()}`,
    ...(input.customerEmail?.trim() ? [`Email: ${input.customerEmail.trim()}`] : []),
    `Delivery Address: ${fullAddressParts.join(', ')}`,
    '',
    hasPreOrder
      ? 'Status: Awaiting Bank Transfer & Manual Owner Verification'
      : 'Status: Pending Manual Confirmation',
  ].join('\n');
}

export function buildWhatsAppOrderUrl(
  businessWhatsappNumber: string,
  message: string
): string {
  const digits = sanitizeWhatsAppDigits(businessWhatsappNumber);
  if (!digits) return '';
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

export function getShippingFeeForCountry(
  _countryCode: string,
  _settings: { shippingFee: number; shippingRatesByCountry?: Record<string, number>; freeShippingEnabled?: boolean; freeShippingThreshold?: number },
  _subtotal: number
): { fee: number; isFree: boolean; baseRate: number } {
  return { fee: 0, isFree: true, baseRate: 0 };
}

export function getEstimatedTransitDays(countryCode: string): string {
  const code = countryCode.toUpperCase();
  if (code === 'MA') return '1–2 Business Days (Express Courier)';
  if (['FR', 'GB', 'DE', 'ES', 'IT', 'NL', 'BE', 'CH'].includes(code)) return '3–5 Business Days (Priority Air)';
  if (['US', 'CA', 'AE', 'SA', 'QA', 'KW'].includes(code)) return '4–6 Business Days (Express International)';
  return '5–8 Business Days (Worldwide Priority)';
}


