/**
 * ============================================================================
 * CRESCENT CLUB® — CENTRALIZED STOREFRONT FEATURE CONFIGURATION
 * ============================================================================
 * Edit this single file to customize:
 *   1. Top Scrolling Announcement Marquee (text, speed, visibility)
 *   2. Selectable Discount Products Showcase (title, included products, labels/prices)
 *   3. Footer Country/Region Selector & Accepted Payment Method Icons
 *
 * All three features also have live edit controls in /admin -> Store & Visuals.
 * ============================================================================
 */

export type PaymentMethodIconId = 'nardopay' | 'whatsapp';

export interface AnnouncementMarqueeConfig {
  /** Toggle whether the top scrolling announcement bar is shown */
  enabled: boolean;
  /** Announcement message displayed in the continuous scrolling marquee */
  text: string;
  /** Separator symbol repeated between copies of the message */
  separator: string;
  /** Seconds per full scroll loop (lower = faster, higher = slower; recommended: 10–45) */
  speedSeconds: number;
}

export interface DiscountShowcaseItemConfig {
  /** Must match an existing product `id` from your catalog */
  productId: string;
  /** Optional custom badge label (e.g., "-20%", "ARCHIVE SALE", "DROP DEAL"). Leave blank to auto-calculate % off. */
  discountLabel?: string;
  /** Optional percentage discount (1–95) applied to product.price when customSalePrice is not set */
  discountPercent?: number;
  /** Optional explicit sale price in base store currency (overrides discountPercent and product.salePrice) */
  customSalePrice?: number;
}

export interface DiscountShowcaseConfig {
  /** Toggle whether the selectable discount products showcase appears on /store */
  enabled: boolean;
  /** Showcase heading */
  title: string;
  /** Showcase subheading */
  subtitle: string;
  /** Default fallback badge text when no percentage or custom label is available */
  defaultBadgeLabel: string;
  /** Specific catalog products selected for the discount showcase */
  items: DiscountShowcaseItemConfig[];
}

export interface FooterRegionOption {
  /** ISO country/region code (e.g., 'MA', 'US', 'EU', 'GB') */
  code: string;
  /** Display name in the footer dropdown */
  label: string;
  /** Flag emoji */
  flag: string;
  /** Currency code displayed next to prices when this region is active */
  currency: string;
  /** Multiplier relative to base store currency (MA = 1) */
  exchangeRateFromBase: number;
}

export interface FooterPaymentMethodConfig {
  id: PaymentMethodIconId;
  label: string;
  enabled: boolean;
}

export interface FooterFeatureConfig {
  /** Show/hide the Country/Region dropdown in the footer */
  showRegionSelector: boolean;
  /** Default selected region code matching one of `regions[].code` */
  defaultRegionCode: string;
  /** Editable list of countries/regions & currencies available in the footer dropdown */
  regions: FooterRegionOption[];
  /** Show/hide the accepted payment method icons row in the footer */
  showPaymentIcons: boolean;
  /** Editable & toggleable list of accepted payment method badges */
  paymentMethods: FooterPaymentMethodConfig[];
}

export interface StorefrontFeatureConfig {
  announcementMarquee: AnnouncementMarqueeConfig;
  discountShowcase: DiscountShowcaseConfig;
  footer: FooterFeatureConfig;
}

export const STOREFRONT_CONFIG: StorefrontFeatureConfig = {
  // 1. TOP SCROLLING ANNOUNCEMENT BAR (MARQUEE)
  announcementMarquee: {
    enabled: true,
    text: 'FREE SHIPPING ON ORDERS OVER 400 DH',
    separator: '✦',
    speedSeconds: 22,
  },

  // 2. SELECTABLE DISCOUNT PRODUCTS SECTION
  discountShowcase: {
    enabled: true,
    title: 'ARCHIVE REDUCTIONS',
    subtitle: 'SELECTED PIECES WITH LIMITED DROP PRICING',
    defaultBadgeLabel: 'SALE',
    items: [
      {
        productId: 'cc-cargo-pant',
        discountLabel: '-19%',
        discountPercent: 19,
        customSalePrice: 1100,
      },
      {
        productId: 'cc-knit-beanie',
        discountLabel: '-19%',
        discountPercent: 19,
        customSalePrice: 340,
      },
      {
        productId: 'cc-crossbody-bag',
        discountLabel: '-20%',
        discountPercent: 20,
        customSalePrice: 680,
      },
    ],
  },

  // 3. FOOTER COUNTRY/REGION SELECTOR & ACCEPTED PAYMENT ICONS
  footer: {
    showRegionSelector: true,
    defaultRegionCode: 'MA',
    regions: [
      { code: 'MA', label: 'Morocco', flag: '🇲🇦', currency: 'MAD', exchangeRateFromBase: 1 },
      { code: 'EU', label: 'Europe', flag: '🇪🇺', currency: 'EUR', exchangeRateFromBase: 0.092 },
      { code: 'US', label: 'United States', flag: '🇺🇸', currency: 'USD', exchangeRateFromBase: 0.1 },
      { code: 'GB', label: 'United Kingdom', flag: '🇬🇧', currency: 'GBP', exchangeRateFromBase: 0.079 },
      { code: 'AE', label: 'United Arab Emirates', flag: '🇦🇪', currency: 'AED', exchangeRateFromBase: 0.37 },
      { code: 'CA', label: 'Canada', flag: '🇨🇦', currency: 'CAD', exchangeRateFromBase: 0.14 },
    ],
    showPaymentIcons: true,
    paymentMethods: [
      { id: 'nardopay', label: 'NardoPay', enabled: true },
      { id: 'whatsapp', label: 'Order via WhatsApp', enabled: true },
    ],
  },
};
