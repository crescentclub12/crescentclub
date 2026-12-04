import type { StoreSettings } from '../types.ts';

export type HomepageSectionKey =
  | 'hero_logo'
  | 'promo_banner'
  | 'countdown'
  | 'early_access'
  | 'gate_entry';

export type WebsiteEditorSectionKey =
  | 'homepage'
  | 'design'
  | 'boutique3d'
  | 'storefront'
  | 'navigation'
  | 'branding'
  | 'promotions'
  | 'seo'
  | 'checkoutAndStore';

export type NavDestinationType = 'category' | 'route' | 'url';

export interface CustomNavLink {
  id: string;
  label: string;
  destinationType: NavDestinationType;
  target: string;
  visible: boolean;
  order: number;
}

export interface CustomCategoryItem {
  id: string;
  key: string;
  label: string;
  visible: boolean;
  order: number;
}

export interface SocialLinkItem {
  id: string;
  platform: 'instagram' | 'tiktok' | 'x' | 'youtube' | 'website';
  label: string;
  url: string;
  visible: boolean;
}

export interface ScheduledAnnouncementItem {
  id: string;
  title: string;
  message: string;
  placement: 'marquee' | 'homepage_banner' | 'store_banner';
  ctaText: string;
  ctaUrl: string;
  backgroundColor: string;
  textColor: string;
  startAt: string;
  endAt: string;
  enabled: boolean;
}

export interface HomepageEditorConfig {
  sectionOrder: HomepageSectionKey[];
  showHeroLogo: boolean;
  showBrandTitle: boolean;
  showTagline: boolean;
  heroImageOverrideUrl: string;
  heroMobileImageOverrideUrl: string;
  heroSpacing: 'compact' | 'normal' | 'spacious';
  heroAlignment: 'center' | 'left';
  desktopBackgroundUrl: string;
  mobileBackgroundUrl: string;
  backgroundOverlayOpacity: number;
  countdownLabel: string;
  countdownDaysLabel: string;
  countdownHoursLabel: string;
  countdownMinutesLabel: string;
  countdownSecondsLabel: string;
  earlyAccessHeading: string;
  earlyAccessDescription: string;
  earlyAccessEmailButtonLabel: string;
  earlyAccessPhoneButtonLabel: string;
  earlyAccessSubmitLabel: string;
  gateHeading: string;
  gateInputPlaceholder: string;
  gateSubmitLabel: string;
  enterBoutiqueButtonText: string;
  enterStoreButtonText: string;
  skipIntroButtonText: string;
  showSkipIntroButton: boolean;
  ctaButtonUrl: string;
  primaryButtonBgColor: string;
  primaryButtonTextColor: string;
  secondaryButtonBgColor: string;
  secondaryButtonTextColor: string;
  promoBanner: {
    enabled: boolean;
    title: string;
    subtitle: string;
    ctaText: string;
    ctaUrl: string;
    backgroundColor: string;
    textColor: string;
    imageUrl: string;
    mobileImageUrl: string;
  };
}

export interface DesignAppearanceConfig {
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  backgroundColor: string;
  surfaceColor: string;
  borderColor: string;
  textColor: string;
  mutedTextColor: string;
  headingFont: 'DM Sans' | 'Playfair Display' | 'System Mono' | 'Helvetica Neue';
  bodyFont: 'DM Sans' | 'Playfair Display' | 'System Mono' | 'Helvetica Neue';
  desktopBaseFontSizePx: number;
  mobileBaseFontSizePx: number;
  headingWeight: '500' | '600' | '700';
  letterSpacingScale: 'tight' | 'normal' | 'editorial';
  buttonRadius: '0px' | '2px' | '6px';
  buttonStyle: 'solid' | 'outline' | 'minimal';
  cardShadow: 'none' | 'subtle' | 'deep';
  animationsEnabled: boolean;
  desktopGridColumns: 2 | 3 | 4;
  mobileGridColumns: 1 | 2;
  desktopGridGapPx: number;
  mobileGridGapPx: number;
  backgroundMode: 'industrial_concrete' | 'solid' | 'custom_image';
  desktopTextureUrl: string;
  mobileTextureUrl: string;
}

export interface Boutique3DEditorConfig {
  wallTintColor: string;
  floorTintColor: string;
  alcoveTintColor: string;
  ambientLightIntensity: number;
  warmSpotColor: string;
  coolRimColor: string;
  warmSpotIntensity: number;
  showEntranceLogo: boolean;
  showMainWallLogo: boolean;
  showPlinthLogo: boolean;
  showVitrineLogo: boolean;
  showSideWallLogos: boolean;
  logoScale: number;
  showGarmentRacks: boolean;
  showCenterPlinth: boolean;
  showBench: boolean;
  showDustMotes: boolean;
  doorOpenSpeed: number;
  tourDurationSeconds: number;
  desktopFov: number;
  mobileFov: number;
  cameraZoomOffset: number;
  desktopPixelRatioCap: number;
  mobilePixelRatioCap: number;
  enableGlassTransmission: boolean;
  skipButtonText: string;
  stageCaptions: string[];
}

export interface StorefrontEditorConfig {
  showStoreHeaderBanner: boolean;
  storeHeading: string;
  storeSubtitle: string;
  defaultImageScale: number;
  cardStagePaddingPx: number;
  cardBackgroundColor: string;
  cardBorderColor: string;
  cardTextAlign: 'center' | 'left';
  categories: CustomCategoryItem[];
  defaultSort: 'featured' | 'price-asc' | 'price-desc' | 'newest';
  featuredProductIds: string[];
  saleBadgeText: string;
  saleBadgeBgColor: string;
  saleBadgeTextColor: string;
  showSaleBadgeOnCard: boolean;
  addToCartButtonText: string;
  soldOutButtonText: string;
  buyNowButtonText: string;
  showCategoryInModal: boolean;
  showStockCountInModal: boolean;
  showDescriptionInModal: boolean;
  viewAllButtonText: string;
  emptyStateText: string;
  loadingStateText: string;
  cartTitle: string;
  cartEmptyText: string;
  cartCheckoutButtonText: string;
}

export interface NavigationFooterEditorConfig {
  showHeader: boolean;
  headerNavLinks: CustomNavLink[];
  showSearchIcon: boolean;
  showCartIcon: boolean;
  showFilterBar: boolean;
  searchPlaceholder: string;
  filterButtonLabel: string;
  drawerLinks: CustomNavLink[];
  footerShowCopyright: boolean;
  footerCopyrightText: string;
  footerAboutText: string;
  footerContactEmail: string;
  footerContactPhone: string;
  footerLocation: string;
  socialLinks: SocialLinkItem[];
}

export interface BrandingEditorConfig {
  storeBrowserTitle: string;
  storePageTitlePattern: string;
  brandDescription: string;
  faviconUrl: string;
  appleTouchIconUrl: string;
  socialShareImageUrl: string;
  navLogoClickableReload: boolean;
}

export interface PromotionsEditorConfig {
  scheduledAnnouncements: ScheduledAnnouncementItem[];
}

export interface SeoEditorConfig {
  metaTitle: string;
  metaDescription: string;
  keywords: string;
  ogTitle: string;
  ogDescription: string;
  ogImageUrl: string;
  canonicalUrl: string;
  robotsIndex: boolean;
  robotsFollow: boolean;
  sitemapBaseUrl: string;
}

export interface CheckoutAndStoreConfig {
  checkoutHeading: string;
  checkoutSubtitle: string;
  freeShippingBadgeText: string;
  nardoPayButtonLabel: string;
  whatsappOrderButtonLabel: string;
  enableNardoPay: boolean;
  enableWhatsAppOrdering: boolean;
  whatsappHelperNote: string;
}

export interface WebsiteEditorConfig {
  homepage: HomepageEditorConfig;
  design: DesignAppearanceConfig;
  boutique3d: Boutique3DEditorConfig;
  storefront: StorefrontEditorConfig;
  navigation: NavigationFooterEditorConfig;
  branding: BrandingEditorConfig;
  promotions: PromotionsEditorConfig;
  seo: SeoEditorConfig;
  checkoutAndStore: CheckoutAndStoreConfig;
}

export const ALL_HOMEPAGE_SECTIONS: HomepageSectionKey[] = [
  'hero_logo',
  'promo_banner',
  'countdown',
  'early_access',
  'gate_entry',
];

export const DEFAULT_WEBSITE_EDITOR_CONFIG: WebsiteEditorConfig = {
  homepage: {
    sectionOrder: ['hero_logo', 'promo_banner', 'countdown', 'early_access', 'gate_entry'],
    showHeroLogo: true,
    showBrandTitle: true,
    showTagline: true,
    heroImageOverrideUrl: '',
    heroMobileImageOverrideUrl: '',
    heroSpacing: 'normal',
    heroAlignment: 'center',
    desktopBackgroundUrl: '',
    mobileBackgroundUrl: '',
    backgroundOverlayOpacity: 0.74,
    countdownLabel: 'NEXT DROP COUNTDOWN',
    countdownDaysLabel: 'DAYS',
    countdownHoursLabel: 'HRS',
    countdownMinutesLabel: 'MIN',
    countdownSecondsLabel: 'SEC',
    earlyAccessHeading: 'REQUEST EARLY ACCESS',
    earlyAccessDescription:
      'Register with your email or international phone number for private drop access.',
    earlyAccessEmailButtonLabel: 'EMAIL',
    earlyAccessPhoneButtonLabel: 'INTL PHONE',
    earlyAccessSubmitLabel: 'REQUEST PASSWORD',
    gateHeading: 'HAVE AN EARLY ACCESS PASSWORD?',
    gateInputPlaceholder: 'ENTER ACCESS PASSWORD',
    gateSubmitLabel: 'ENTER',
    enterBoutiqueButtonText: 'ENTER BOUTIQUE',
    enterStoreButtonText: 'ENTER STORE',
    skipIntroButtonText: 'SKIP INTRO',
    showSkipIntroButton: true,
    ctaButtonUrl: '',
    primaryButtonBgColor: '#FFFFFF',
    primaryButtonTextColor: '#000000',
    secondaryButtonBgColor: 'rgba(0,0,0,0.6)',
    secondaryButtonTextColor: '#A3A3AF',
    promoBanner: {
      enabled: false,
      title: 'PRIVATE ARCHIVE RELEASE',
      subtitle: 'WORLDWIDE EXPRESS DISPATCH NOW LIVE',
      ctaText: 'EXPLORE DROP',
      ctaUrl: '/store',
      backgroundColor: '#0C0C10',
      textColor: '#FFFFFF',
      imageUrl: '',
      mobileImageUrl: '',
    },
  },
  design: {
    primaryColor: '#FFFFFF',
    secondaryColor: '#A3A3AF',
    accentColor: '#C26B6E',
    backgroundColor: '#070709',
    surfaceColor: '#09090C',
    borderColor: '#222228',
    textColor: '#FFFFFF',
    mutedTextColor: '#888892',
    headingFont: 'DM Sans',
    bodyFont: 'DM Sans',
    desktopBaseFontSizePx: 16,
    mobileBaseFontSizePx: 15,
    headingWeight: '600',
    letterSpacingScale: 'editorial',
    buttonRadius: '0px',
    buttonStyle: 'solid',
    cardShadow: 'deep',
    animationsEnabled: true,
    desktopGridColumns: 3,
    mobileGridColumns: 2,
    desktopGridGapPx: 40,
    mobileGridGapPx: 16,
    backgroundMode: 'industrial_concrete',
    desktopTextureUrl: '',
    mobileTextureUrl: '',
  },
  boutique3d: {
    wallTintColor: '#101014',
    floorTintColor: '#0B0B0E',
    alcoveTintColor: '#181B18',
    ambientLightIntensity: 0.75,
    warmSpotColor: '#f5ebe0',
    coolRimColor: '#dce6f2',
    warmSpotIntensity: 1.55,
    showEntranceLogo: true,
    showMainWallLogo: true,
    showPlinthLogo: true,
    showVitrineLogo: true,
    showSideWallLogos: true,
    logoScale: 1,
    showGarmentRacks: true,
    showCenterPlinth: true,
    showBench: true,
    showDustMotes: true,
    doorOpenSpeed: 1,
    tourDurationSeconds: 16.5,
    desktopFov: 45,
    mobileFov: 52,
    cameraZoomOffset: 0,
    desktopPixelRatioCap: 2,
    mobilePixelRatioCap: 1.5,
    enableGlassTransmission: true,
    skipButtonText: 'Skip Intro',
    stageCaptions: [
      'PRIVATE SHOWROOM ACCESS',
      'MONOLITHIC ARCHIVE EDITION',
      'CURATED SILHOUETTES',
      'ENTER COLLECTION',
    ],
  },
  storefront: {
    showStoreHeaderBanner: false,
    storeHeading: 'ARCHIVE COLLECTION',
    storeSubtitle: 'LIMITED RELEASE — WORLDWIDE FREE SHIPPING',
    defaultImageScale: 1,
    cardStagePaddingPx: 20,
    cardBackgroundColor: 'transparent',
    cardBorderColor: 'rgba(255,255,255,0.08)',
    cardTextAlign: 'center',
    categories: [
      { id: 'cat-all', key: 'ALL PIECES', label: 'ALL PIECES', visible: true, order: 0 },
      { id: 'cat-shells', key: 'SHELLS', label: 'SHELLS', visible: true, order: 1 },
      { id: 'cat-lower', key: 'LOWER FORM', label: 'LOWER FORM', visible: true, order: 2 },
      { id: 'cat-upper', key: 'UPPER FORM', label: 'UPPER FORM', visible: true, order: 3 },
      { id: 'cat-objects', key: 'OBJECTS', label: 'OBJECTS', visible: true, order: 4 },
    ],
    defaultSort: 'featured',
    featuredProductIds: [],
    saleBadgeText: 'SALE',
    saleBadgeBgColor: '#8A3B3E',
    saleBadgeTextColor: '#FFFFFF',
    showSaleBadgeOnCard: true,
    addToCartButtonText: 'ADD TO CART',
    soldOutButtonText: 'SOLD OUT',
    buyNowButtonText: 'BUY NOW',
    showCategoryInModal: true,
    showStockCountInModal: true,
    showDescriptionInModal: true,
    viewAllButtonText: 'VIEW ALL PRODUCTS →',
    emptyStateText: 'NO PRODUCTS MATCH YOUR SELECTION',
    loadingStateText: 'VERIFYING STORE ACCESS...',
    cartTitle: 'SHOPPING BAG',
    cartEmptyText: 'YOUR BAG IS EMPTY',
    cartCheckoutButtonText: 'PROCEED TO CHECKOUT',
  },
  navigation: {
    showHeader: true,
    headerNavLinks: [
      { id: 'nav-shop', label: 'SHOP', destinationType: 'category', target: 'ALL PIECES', visible: true, order: 0 },
      { id: 'nav-shells', label: 'SHELLS', destinationType: 'category', target: 'SHELLS', visible: true, order: 1 },
      { id: 'nav-boutique', label: 'BOUTIQUE', destinationType: 'route', target: '/boutique', visible: true, order: 2 },
    ],
    showSearchIcon: true,
    showCartIcon: true,
    showFilterBar: true,
    searchPlaceholder: 'SEARCH ARCHIVE PIECES...',
    filterButtonLabel: 'Filter & sort',
    drawerLinks: [
      { id: 'drawer-boutique', label: 'REPLAY 3D BOUTIQUE', destinationType: 'route', target: '/boutique', visible: true, order: 0 },
      { id: 'drawer-gate', label: 'BACK TO DROP GATE', destinationType: 'route', target: '/?gate=1', visible: true, order: 1 },
    ],
    footerShowCopyright: true,
    footerCopyrightText: '',
    footerAboutText: '',
    footerContactEmail: '',
    footerContactPhone: '',
    footerLocation: '',
    socialLinks: [
      { id: 'soc-ig', platform: 'instagram', label: 'INSTAGRAM', url: '', visible: false },
      { id: 'soc-tt', platform: 'tiktok', label: 'TIKTOK', url: '', visible: false },
      { id: 'soc-x', platform: 'x', label: 'X', url: '', visible: false },
    ],
  },
  branding: {
    storeBrowserTitle: 'CRESCENT CLUB® — NOT MADE TO BLEND.',
    storePageTitlePattern: '{{brandName}} — ARCHIVE STORE',
    brandDescription:
      'CRESCENT CLUB® — NOT MADE TO BLEND. Private luxury archive fashion house & 3D flagship experience.',
    faviconUrl: '',
    appleTouchIconUrl: '',
    socialShareImageUrl: '',
    navLogoClickableReload: true,
  },
  promotions: {
    scheduledAnnouncements: [],
  },
  seo: {
    metaTitle: 'CRESCENT CLUB® — NOT MADE TO BLEND.',
    metaDescription:
      'CRESCENT CLUB® — NOT MADE TO BLEND. Exclusive limited-edition archival streetwear & luxury private drop.',
    keywords: 'CRESCENT CLUB, archival streetwear, luxury drop, Morocco fashion, limited release',
    ogTitle: 'CRESCENT CLUB® — NOT MADE TO BLEND.',
    ogDescription:
      'Enter the CRESCENT CLUB® private archive flagship experience.',
    ogImageUrl: '',
    canonicalUrl: '',
    robotsIndex: true,
    robotsFollow: true,
    sitemapBaseUrl: '',
  },
  checkoutAndStore: {
    checkoutHeading: 'COMPLETE YOUR ORDER',
    checkoutSubtitle: 'WORLDWIDE FREE SHIPPING INCLUDED',
    freeShippingBadgeText: 'WORLDWIDE FREE SHIPPING',
    nardoPayButtonLabel: 'PAY WITH NARDOPAY',
    whatsappOrderButtonLabel: 'ORDER VIA WHATSAPP',
    enableNardoPay: true,
    enableWhatsAppOrdering: true,
    whatsappHelperNote: 'Send your curated bag directly to our WhatsApp client concierge.',
  },
};

export function createDefaultWebsiteEditorConfig(): WebsiteEditorConfig {
  return structuredClone(DEFAULT_WEBSITE_EDITOR_CONFIG);
}

export function createDefaultSection<K extends WebsiteEditorSectionKey>(
  key: K
): WebsiteEditorConfig[K] {
  return structuredClone(DEFAULT_WEBSITE_EDITOR_CONFIG[key]);
}

/**
 * Sanitizes external or internal hrefs / image URLs against javascript:/data: HTML XSS vectors.
 * Relative paths ('/', '#'), https:, http:, mailto:, tel: are permitted.
 */
export function sanitizeSafeUrl(
  rawUrl?: string,
  options: { allowMailAndTel?: boolean; allowDataImage?: boolean } = {}
): string {
  const value = (rawUrl || '').trim();
  if (!value) return '';
  if (value.startsWith('/') || value.startsWith('#')) {
    return value;
  }
  const lower = value.toLowerCase();
  if (lower.startsWith('https://') || lower.startsWith('http://')) {
    return value;
  }
  if (options.allowMailAndTel && (lower.startsWith('mailto:') || lower.startsWith('tel:'))) {
    return value;
  }
  if (
    options.allowDataImage &&
    /^data:image\/(png|jpeg|jpg|webp|x-icon|vnd\.microsoft\.icon);base64,[a-z0-9+/=]+$/i.test(
      value
    )
  ) {
    return value;
  }
  return '';
}

function clampNumber(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function normalizeWebsiteEditorConfig(
  raw?: Partial<WebsiteEditorConfig> | null
): WebsiteEditorConfig {
  const base = createDefaultWebsiteEditorConfig();
  if (!raw || typeof raw !== 'object') return base;

  const hp = raw.homepage || ({} as Partial<HomepageEditorConfig>);
  const rawOrder = Array.isArray(hp.sectionOrder) ? hp.sectionOrder : base.homepage.sectionOrder;
  const dedupedOrder: HomepageSectionKey[] = [];
  for (const key of rawOrder) {
    if (ALL_HOMEPAGE_SECTIONS.includes(key) && !dedupedOrder.includes(key)) {
      dedupedOrder.push(key);
    }
  }
  for (const key of ALL_HOMEPAGE_SECTIONS) {
    if (!dedupedOrder.includes(key)) dedupedOrder.push(key);
  }

  const ds = raw.design || ({} as Partial<DesignAppearanceConfig>);
  const b3d = raw.boutique3d || ({} as Partial<Boutique3DEditorConfig>);
  const sf = raw.storefront || ({} as Partial<StorefrontEditorConfig>);
  const nav = raw.navigation || ({} as Partial<NavigationFooterEditorConfig>);
  const br = raw.branding || ({} as Partial<BrandingEditorConfig>);
  const pr = raw.promotions || ({} as Partial<PromotionsEditorConfig>);
  const seo = raw.seo || ({} as Partial<SeoEditorConfig>);
  const cs = raw.checkoutAndStore || ({} as Partial<CheckoutAndStoreConfig>);

  return {
    homepage: {
      ...base.homepage,
      ...hp,
      sectionOrder: dedupedOrder,
      heroImageOverrideUrl: sanitizeSafeUrl(hp.heroImageOverrideUrl),
      heroMobileImageOverrideUrl: sanitizeSafeUrl(hp.heroMobileImageOverrideUrl),
      desktopBackgroundUrl: sanitizeSafeUrl(hp.desktopBackgroundUrl),
      mobileBackgroundUrl: sanitizeSafeUrl(hp.mobileBackgroundUrl),
      ctaButtonUrl: sanitizeSafeUrl(hp.ctaButtonUrl),
      backgroundOverlayOpacity: clampNumber(
        hp.backgroundOverlayOpacity,
        0,
        0.95,
        base.homepage.backgroundOverlayOpacity
      ),
      promoBanner: {
        ...base.homepage.promoBanner,
        ...(hp.promoBanner || {}),
        ctaUrl: sanitizeSafeUrl(hp.promoBanner?.ctaUrl) || base.homepage.promoBanner.ctaUrl,
        imageUrl: sanitizeSafeUrl(hp.promoBanner?.imageUrl),
        mobileImageUrl: sanitizeSafeUrl(hp.promoBanner?.mobileImageUrl),
      },
    },
    design: {
      ...base.design,
      ...ds,
      desktopBaseFontSizePx: clampNumber(
        ds.desktopBaseFontSizePx,
        13,
        22,
        base.design.desktopBaseFontSizePx
      ),
      mobileBaseFontSizePx: clampNumber(
        ds.mobileBaseFontSizePx,
        12,
        20,
        base.design.mobileBaseFontSizePx
      ),
      desktopGridColumns:
        ds.desktopGridColumns === 2 || ds.desktopGridColumns === 3 || ds.desktopGridColumns === 4
          ? ds.desktopGridColumns
          : base.design.desktopGridColumns,
      mobileGridColumns:
        ds.mobileGridColumns === 1 || ds.mobileGridColumns === 2
          ? ds.mobileGridColumns
          : base.design.mobileGridColumns,
      desktopGridGapPx: clampNumber(ds.desktopGridGapPx, 8, 64, base.design.desktopGridGapPx),
      mobileGridGapPx: clampNumber(ds.mobileGridGapPx, 8, 40, base.design.mobileGridGapPx),
      desktopTextureUrl: sanitizeSafeUrl(ds.desktopTextureUrl),
      mobileTextureUrl: sanitizeSafeUrl(ds.mobileTextureUrl),
    },
    boutique3d: {
      ...base.boutique3d,
      ...b3d,
      ambientLightIntensity: clampNumber(
        b3d.ambientLightIntensity,
        0.2,
        2.5,
        base.boutique3d.ambientLightIntensity
      ),
      warmSpotIntensity: clampNumber(
        b3d.warmSpotIntensity,
        0.2,
        3.5,
        base.boutique3d.warmSpotIntensity
      ),
      logoScale: clampNumber(b3d.logoScale, 0.5, 1.6, base.boutique3d.logoScale),
      doorOpenSpeed: clampNumber(b3d.doorOpenSpeed, 0.4, 2.5, base.boutique3d.doorOpenSpeed),
      tourDurationSeconds: clampNumber(
        b3d.tourDurationSeconds,
        6,
        35,
        base.boutique3d.tourDurationSeconds
      ),
      desktopFov: clampNumber(b3d.desktopFov, 32, 68, base.boutique3d.desktopFov),
      mobileFov: clampNumber(b3d.mobileFov, 36, 76, base.boutique3d.mobileFov),
      cameraZoomOffset: clampNumber(
        b3d.cameraZoomOffset,
        -2,
        2,
        base.boutique3d.cameraZoomOffset
      ),
      desktopPixelRatioCap: clampNumber(
        b3d.desktopPixelRatioCap,
        1,
        2.5,
        base.boutique3d.desktopPixelRatioCap
      ),
      mobilePixelRatioCap: clampNumber(
        b3d.mobilePixelRatioCap,
        1,
        2,
        base.boutique3d.mobilePixelRatioCap
      ),
      stageCaptions:
        Array.isArray(b3d.stageCaptions) && b3d.stageCaptions.length > 0
          ? b3d.stageCaptions.slice(0, 6).map((c) => String(c || ''))
          : base.boutique3d.stageCaptions,
    },
    storefront: {
      ...base.storefront,
      ...sf,
      defaultImageScale: clampNumber(
        sf.defaultImageScale,
        0.65,
        1.25,
        base.storefront.defaultImageScale
      ),
      cardStagePaddingPx: clampNumber(
        sf.cardStagePaddingPx,
        4,
        40,
        base.storefront.cardStagePaddingPx
      ),
      categories:
        Array.isArray(sf.categories) && sf.categories.length > 0
          ? sf.categories.map((c, idx) => ({
              id: String(c.id || `cat-${idx}`),
              key: String(c.key || c.label || `CAT-${idx}`).toUpperCase(),
              label: String(c.label || c.key || `CAT-${idx}`).toUpperCase(),
              visible: c.visible !== false,
              order: typeof c.order === 'number' ? c.order : idx,
            }))
          : base.storefront.categories,
      featuredProductIds: Array.isArray(sf.featuredProductIds)
        ? sf.featuredProductIds.map((id) => String(id)).filter(Boolean)
        : [],
    },
    navigation: {
      ...base.navigation,
      ...nav,
      headerNavLinks:
        Array.isArray(nav.headerNavLinks)
          ? nav.headerNavLinks.map((l, idx) => ({
              id: String(l.id || `nav-${idx}`),
              label: String(l.label || 'LINK'),
              destinationType:
                l.destinationType === 'route' || l.destinationType === 'url'
                  ? l.destinationType
                  : 'category',
              target:
                l.destinationType === 'url'
                  ? sanitizeSafeUrl(l.target) || '/'
                  : String(l.target || 'ALL PIECES'),
              visible: l.visible !== false,
              order: typeof l.order === 'number' ? l.order : idx,
            }))
          : base.navigation.headerNavLinks,
      drawerLinks:
        Array.isArray(nav.drawerLinks)
          ? nav.drawerLinks.map((l, idx) => ({
              id: String(l.id || `drawer-${idx}`),
              label: String(l.label || 'LINK'),
              destinationType:
                l.destinationType === 'category' || l.destinationType === 'url'
                  ? l.destinationType
                  : 'route',
              target:
                l.destinationType === 'url'
                  ? sanitizeSafeUrl(l.target) || '/'
                  : String(l.target || '/store'),
              visible: l.visible !== false,
              order: typeof l.order === 'number' ? l.order : idx,
            }))
          : base.navigation.drawerLinks,
      socialLinks:
        Array.isArray(nav.socialLinks)
          ? nav.socialLinks.map((s, idx) => ({
              id: String(s.id || `soc-${idx}`),
              platform: s.platform || 'instagram',
              label: String(s.label || s.platform || 'SOCIAL'),
              url: sanitizeSafeUrl(s.url),
              visible: s.visible !== false,
            }))
          : base.navigation.socialLinks,
    },
    branding: {
      ...base.branding,
      ...br,
      faviconUrl: sanitizeSafeUrl(br.faviconUrl, { allowDataImage: true }),
      appleTouchIconUrl: sanitizeSafeUrl(br.appleTouchIconUrl, { allowDataImage: true }),
      socialShareImageUrl: sanitizeSafeUrl(br.socialShareImageUrl),
    },
    promotions: {
      scheduledAnnouncements: Array.isArray(pr.scheduledAnnouncements)
        ? pr.scheduledAnnouncements.map((item, idx) => ({
            id: String(item.id || `sched-ann-${idx}`),
            title: String(item.title || ''),
            message: String(item.message || ''),
            placement:
              item.placement === 'marquee' || item.placement === 'store_banner'
                ? item.placement
                : 'homepage_banner',
            ctaText: String(item.ctaText || ''),
            ctaUrl: sanitizeSafeUrl(item.ctaUrl),
            backgroundColor: String(item.backgroundColor || '#0C0C10'),
            textColor: String(item.textColor || '#FFFFFF'),
            startAt: String(item.startAt || ''),
            endAt: String(item.endAt || ''),
            enabled: item.enabled !== false,
          }))
        : [],
    },
    seo: {
      ...base.seo,
      ...seo,
      ogImageUrl: sanitizeSafeUrl(seo.ogImageUrl),
      canonicalUrl: sanitizeSafeUrl(seo.canonicalUrl),
      sitemapBaseUrl: sanitizeSafeUrl(seo.sitemapBaseUrl),
      robotsIndex: seo.robotsIndex !== false,
      robotsFollow: seo.robotsFollow !== false,
    },
    checkoutAndStore: {
      ...base.checkoutAndStore,
      ...cs,
      enableNardoPay: cs.enableNardoPay !== false,
      enableWhatsAppOrdering: cs.enableWhatsAppOrdering !== false,
    },
  };
}

export function getActiveScheduledAnnouncement(
  config: WebsiteEditorConfig | undefined,
  placement: ScheduledAnnouncementItem['placement'],
  nowMs = Date.now()
): ScheduledAnnouncementItem | null {
  const list = config?.promotions?.scheduledAnnouncements || [];
  for (const item of list) {
    if (!item.enabled || item.placement !== placement || !item.message.trim()) continue;
    const startMs = item.startAt ? Date.parse(item.startAt) : NaN;
    const endMs = item.endAt ? Date.parse(item.endAt) : NaN;
    if (!Number.isNaN(startMs) && nowMs < startMs) continue;
    if (!Number.isNaN(endMs) && nowMs > endMs) continue;
    return item;
  }
  return null;
}

const SECTION_LABELS: Record<string, string> = {
  brandName: 'Brand Name',
  brandLogoUrl: 'Brand Logo',
  brandTagline: 'Brand Tagline',
  announcementText: 'Announcement Text',
  announcementEnabled: 'Announcement Visibility',
  announcementSpeedSeconds: 'Announcement Speed',
  discountShowcase: 'Discount Showcase',
  footerConfig: 'Footer Regions & Payment Icons',
  lockStorefront: 'Early Access Gate Lock',
  showEarlyAccessForm: 'Early Access Registration Form',
  showBoutiqueIntro: '3D Boutique Intro Toggle',
  show3DHomeLogo: '3D Home Logo Visibility',
  animate3DHomeLogo: '3D Home Logo Animation',
  homeLogoRotationSpeed: '3D Logo Rotation Speed',
  showCamoBackground: 'Background Pattern Toggle',
  camoIntensity: 'Background Pattern Intensity',
  showCountdown: 'Drop Countdown Toggle',
  countdownTargetIso: 'Countdown Target Date',
  countdownTimezone: 'Countdown Timezone',
  currency: 'Store Currency',
  homepage: 'Homepage Editor',
  design: 'Design & Appearance',
  boutique3d: '3D Boutique Editor',
  storefront: 'Storefront Editor',
  navigation: 'Navigation & Footer',
  branding: 'Branding & Icons',
  promotions: 'Scheduled Promotions',
  seo: 'SEO Metadata',
  checkoutAndStore: 'Checkout & Store Controls',
};

const IGNORED_OWNER_FIELDS = new Set([
  'storeOpen',
  'closedMessage',
  'ownerEmail',
  'supportEmail',
]);

export function computeSettingsDiffSummary(
  liveSettings: Partial<StoreSettings>,
  draftSettings: Partial<StoreSettings>
): string[] {
  const changes: string[] = [];

  const topKeys = new Set([
    ...Object.keys(liveSettings || {}),
    ...Object.keys(draftSettings || {}),
  ]);

  for (const key of topKeys) {
    if (IGNORED_OWNER_FIELDS.has(key) || key === 'siteEditor') continue;
    const a = (liveSettings as Record<string, unknown>)[key];
    const b = (draftSettings as Record<string, unknown>)[key];
    if (JSON.stringify(a ?? null) !== JSON.stringify(b ?? null)) {
      changes.push(SECTION_LABELS[key] || key);
    }
  }

  const liveEditor = normalizeWebsiteEditorConfig(liveSettings.siteEditor);
  const draftEditor = normalizeWebsiteEditorConfig(draftSettings.siteEditor);

  const editorSections: WebsiteEditorSectionKey[] = [
    'homepage',
    'design',
    'boutique3d',
    'storefront',
    'navigation',
    'branding',
    'promotions',
    'seo',
    'checkoutAndStore',
  ];

  for (const section of editorSections) {
    const a = liveEditor[section] as unknown as Record<string, unknown>;
    const b = draftEditor[section] as unknown as Record<string, unknown>;
    if (JSON.stringify(a) === JSON.stringify(b)) continue;

    const subKeys = Array.from(new Set([...Object.keys(a), ...Object.keys(b)]));
    const changedSubKeys = subKeys.filter(
      (k) => JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null)
    );
    if (changedSubKeys.length > 0) {
      const preview = changedSubKeys.slice(0, 4).join(', ');
      const extra =
        changedSubKeys.length > 4 ? ` (+${changedSubKeys.length - 4} more)` : '';
      changes.push(`${SECTION_LABELS[section]}: ${preview}${extra}`);
    }
  }

  return changes;
}

export function collectSettingsImageUrls(settings?: Partial<StoreSettings> | null): string[] {
  if (!settings) return [];
  const urls: string[] = [];
  if (settings.brandLogoUrl) urls.push(settings.brandLogoUrl);

  const ed = settings.siteEditor;
  if (!ed) return urls;

  const candidates = [
    ed.homepage?.heroImageOverrideUrl,
    ed.homepage?.heroMobileImageOverrideUrl,
    ed.homepage?.desktopBackgroundUrl,
    ed.homepage?.mobileBackgroundUrl,
    ed.homepage?.promoBanner?.imageUrl,
    ed.homepage?.promoBanner?.mobileImageUrl,
    ed.design?.desktopTextureUrl,
    ed.design?.mobileTextureUrl,
    ed.branding?.faviconUrl,
    ed.branding?.appleTouchIconUrl,
    ed.branding?.socialShareImageUrl,
    ed.seo?.ogImageUrl,
  ];
  for (const url of candidates) {
    if (typeof url === 'string' && url.trim()) urls.push(url.trim());
  }
  return Array.from(new Set(urls));
}
