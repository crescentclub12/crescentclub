import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Menu,
  Minus,
  Plus,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  Trash2,
  X,
  ZoomIn,
} from 'lucide-react';
import { AnnouncementMarquee } from '../components/AnnouncementMarquee.tsx';
import { BrandLogo } from '../components/BrandLogo.tsx';
import type { CheckoutEntry } from '../components/CheckoutModal.tsx';
import { CrescentBackdrop } from '../components/CrescentBackdrop.tsx';
import { DiscountShowcaseSection } from '../components/DiscountShowcaseSection.tsx';
import { NormalizedProductStage } from '../components/NormalizedProductStage.tsx';
import { ScheduledPromoBanner } from '../components/ScheduledPromoBanner.tsx';
import { StoreFooterExtras } from '../components/StoreFooterExtras.tsx';
import {
  normalizeWebsiteEditorConfig,
  sanitizeSafeUrl,
  type CustomNavLink,
} from '../config/websiteEditorSchema.ts';

const CheckoutModal = lazy(() =>
  import('../components/CheckoutModal.tsx').then((m) => ({ default: m.CheckoutModal }))
);
const NavLogo3D = lazy(() =>
  import('../components/NavLogo3D.tsx').then((m) => ({ default: m.NavLogo3D }))
);
const HomeLogo3D = lazy(() =>
  import('../components/HomeLogo3D.tsx').then((m) => ({ default: m.HomeLogo3D }))
);
import {
  CRESCENT_COLLECTIONS,
  formatMoneyInRegion,
  getEffectivePrice,
  getEffectiveProductWithShowcase,
  getProductPurchaseInfo,
  normalizeProductCategory,
  resolveStorefrontProductImage,
} from '../lib/clubData.ts';
import { useClub } from '../lib/authContext.tsx';
import { useRouter } from '../lib/router.tsx';
import type { ClubProduct, SizeOption } from '../types.ts';

type SortOption = 'featured' | 'price-asc' | 'price-desc' | 'newest';

export function StorePage() {
  const {
    state,
    adminStatus,
    ownerStatus,
    authInitialized,
    clubStateLoaded,
    canAccessStore,
    cartCount,
    activeFooterRegion,
    addToCart,
    updateCartQty,
    removeFromCart,
  } = useClub();
  const { navigate } = useRouter();
  const { settings, products, cart } = state;
  const editor = normalizeWebsiteEditorConfig(settings.siteEditor);
  const { storefront, navigation, design } = editor;

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterPanelOpen, setFilterPanelOpen] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL PIECES');
  const [sortBy, setSortBy] = useState<SortOption>(() => storefront.defaultSort || 'featured');
  const [inStockOnly, setInStockOnly] = useState(false);

  useEffect(() => {
    setSortBy(storefront.defaultSort || 'featured');
  }, [storefront.defaultSort]);

  const [activeProduct, setActiveProduct] = useState<ClubProduct | null>(null);
  const [selectedSize, setSelectedSize] = useState<SizeOption>('M');
  const [detailQty, setDetailQty] = useState(1);
  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const [imageZoomed, setImageZoomed] = useState(false);

  const [cartOpen, setCartOpen] = useState(false);
  const [checkoutEntries, setCheckoutEntries] = useState<CheckoutEntry[] | null>(null);
  const [checkoutClearCart, setCheckoutClearCart] = useState(false);

  const ready = authInitialized && clubStateLoaded;
  const isClosedForPublic =
    settings.storeOpen === false && !adminStatus.authenticated && !ownerStatus.authenticated;

  useEffect(() => {
    if (!ready) return;
    if (isClosedForPublic) {
      navigate('/closed', { replace: true });
      return;
    }
    if (!canAccessStore) {
      navigate('/', { replace: true });
    }
  }, [canAccessStore, isClosedForPublic, navigate, ready]);

  const visibleProducts = useMemo(
    () => products.filter((p) => p.active !== false),
    [products]
  );

  const categoryOptions = useMemo(() => {
    const configured = [...(storefront.categories || [])]
      .sort((a, b) => a.order - b.order)
      .filter((c) => c.visible);
    const seenKeys = new Set(configured.map((c) => c.key.toUpperCase()));
    const result = configured.map((c) => ({
      key: c.key.toUpperCase(),
      label: c.label || c.key,
    }));

    const fallbackKeys = [...CRESCENT_COLLECTIONS] as string[];
    if (result.length === 0) {
      for (const fk of fallbackKeys) {
        seenKeys.add(fk);
        result.push({ key: fk, label: fk });
      }
    }

    for (const p of visibleProducts) {
      const cat = normalizeProductCategory(p.category, p.title).toUpperCase();
      if (cat && !seenKeys.has(cat)) {
        seenKeys.add(cat);
        result.push({ key: cat, label: cat });
      }
    }
    return result;
  }, [storefront.categories, visibleProducts]);

  const handleCustomNavClick = (link: CustomNavLink) => {
    if (link.destinationType === 'category') {
      setSelectedCategory((link.target || 'ALL PIECES').toUpperCase());
      return;
    }
    const safeUrl = sanitizeSafeUrl(link.target);
    if (!safeUrl) return;
    if (safeUrl.startsWith('/')) {
      navigate(safeUrl);
      return;
    }
    window.location.assign(safeUrl);
  };

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = visibleProducts.filter((p) => {
      const normalizedCat = normalizeProductCategory(p.category, p.title);
      if (selectedCategory !== 'ALL PIECES' && normalizedCat !== selectedCategory) {
        return false;
      }
      if (inStockOnly && !getProductPurchaseInfo(p, settings).canPurchase) return false;
      if (q) {
        const hay = `${p.title} ${normalizedCat} ${p.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const sorted = [...list];
    const featuredIds = storefront.featuredProductIds || [];
    switch (sortBy) {
      case 'price-asc':
        sorted.sort((a, b) => getEffectivePrice(a) - getEffectivePrice(b));
        break;
      case 'price-desc':
        sorted.sort((a, b) => getEffectivePrice(b) - getEffectivePrice(a));
        break;
      case 'newest':
        sorted.sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
        break;
      case 'featured':
      default:
        sorted.sort((a, b) => {
          const idxA = featuredIds.indexOf(a.id);
          const idxB = featuredIds.indexOf(b.id);
          if (idxA !== -1 || idxB !== -1) {
            if (idxA === -1) return 1;
            if (idxB === -1) return -1;
            return idxA - idxB;
          }
          return Number(b.featured) - Number(a.featured);
        });
        break;
    }
    return sorted;
  }, [inStockOnly, visibleProducts, searchQuery, selectedCategory, sortBy, storefront.featuredProductIds]);

  const resolvedCartEntries = useMemo(() => {
    return cart
      .map((item) => {
        const rawProduct = products.find((p) => p.id === item.productId);
        if (!rawProduct) return null;
        const product = getEffectiveProductWithShowcase(
          rawProduct,
          settings.discountShowcase
        );
        return { product, size: item.size, quantity: item.quantity };
      })
      .filter((entry): entry is CheckoutEntry => entry !== null);
  }, [cart, products, settings.discountShowcase]);

  const cartSubtotal = useMemo(
    () =>
      resolvedCartEntries.reduce(
        (sum, entry) => sum + getEffectivePrice(entry.product) * entry.quantity,
        0
      ),
    [resolvedCartEntries]
  );

  const openProductDetail = (product: ClubProduct) => {
    setActiveProduct(product);
    setSelectedSize(product.sizes[0] || 'M');
    setDetailQty(1);
    setActiveImageIdx(0);
    setImageZoomed(false);
  };

  const handleQuickAddToCart = (product: ClubProduct) => {
    const info = getProductPurchaseInfo(product, settings);
    if (!info.canPurchase || info.maxQty <= 0) return;
    const defaultSize: SizeOption = product.sizes[0] || 'M';
    const inCartForProduct = cart
      .filter((c) => c.productId === product.id)
      .reduce((sum, c) => sum + c.quantity, 0);
    if (inCartForProduct < info.maxQty) {
      addToCart(product.id, defaultSize, 1);
    }
    setCartOpen(true);
  };

  const handleAddToCartFromModal = () => {
    if (!activeProduct) return;
    const info = getProductPurchaseInfo(activeProduct, settings);
    if (!info.canPurchase || info.maxQty <= 0) return;
    const inCartOtherSizes = cart
      .filter((c) => c.productId === activeProduct.id && c.size !== selectedSize)
      .reduce((sum, c) => sum + c.quantity, 0);
    const inCartSameSize =
      cart.find((c) => c.productId === activeProduct.id && c.size === selectedSize)?.quantity || 0;
    const remainingCapacity = Math.max(0, info.maxQty - inCartOtherSizes - inCartSameSize);
    if (remainingCapacity > 0) {
      addToCart(activeProduct.id, selectedSize, Math.min(detailQty, remainingCapacity));
    }
    setActiveProduct(null);
    setCartOpen(true);
  };

  const handleBuyNowFromModal = () => {
    if (!activeProduct) return;
    const info = getProductPurchaseInfo(activeProduct, settings);
    if (!info.canPurchase || info.maxQty <= 0) return;
    setCheckoutEntries([
      {
        product: activeProduct,
        size: selectedSize,
        quantity: Math.min(detailQty, info.maxQty),
      },
    ]);
    setCheckoutClearCart(false);
    setActiveProduct(null);
  };

  const handleCheckoutFromCart = () => {
    if (resolvedCartEntries.length === 0) return;
    setCheckoutEntries(resolvedCartEntries);
    setCheckoutClearCart(true);
    setCartOpen(false);
  };

  if (!ready) {
    return (
      <CrescentBackdrop respectTheme className="min-h-screen text-white flex items-center justify-center">
        <p className="text-xs uppercase tracking-[0.24em] text-[#888892]">
          {storefront.loadingStateText || 'VERIFYING STORE ACCESS...'}
        </p>
      </CrescentBackdrop>
    );
  }

  if (isClosedForPublic || !canAccessStore) {
    return null;
  }

  const currency = settings.currency || 'MAD';
  const visibleHeaderLinks = [...(navigation.headerNavLinks || [])]
    .sort((a, b) => a.order - b.order)
    .filter((item) => item.visible);
  const visibleDrawerLinks = [...(navigation.drawerLinks || [])]
    .sort((a, b) => a.order - b.order)
    .filter((item) => item.visible);

  const activeGallery = activeProduct
    ? Array.from(
        new Set(
          [
            activeProduct.imageUrl,
            ...(activeProduct.backImageUrl ? [activeProduct.backImageUrl] : []),
            ...(activeProduct.gallery || []),
          ].filter(Boolean)
        )
      )
    : [];

  return (
    <CrescentBackdrop respectTheme>
      <div className="flex-1 flex flex-col animate-crescent-fade-in">
      <AnnouncementMarquee />

      {/* Sticky Minimalist Header */}
      {navigation.showHeader !== false && (
      <header className="sticky top-0 z-30 bg-[#060608]/86 backdrop-blur-md border-b border-white/10">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-5 flex-1">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open menu"
              className="p-2 -ml-2 text-white hover:text-[#B3B3B3] transition-colors cursor-pointer"
            >
              <Menu className="h-5 w-5" />
            </button>
            <nav aria-label="Quick navigation" className="hidden md:flex items-center gap-6">
              {visibleHeaderLinks.map((link) => {
                if (link.destinationType === 'route' && link.target === '/boutique' && settings.showBoutiqueIntro === false) {
                  return null;
                }
                const isSelected =
                  link.destinationType === 'category' &&
                  selectedCategory === link.target.toUpperCase();
                return (
                  <button
                    key={link.id}
                    type="button"
                    onClick={() => handleCustomNavClick(link)}
                    className={`text-[10px] uppercase tracking-[0.22em] pb-0.5 transition-colors cursor-pointer ${
                      isSelected
                        ? 'text-white border-b border-white'
                        : 'text-[#9A9AA6] hover:text-white'
                    }`}
                  >
                    {link.label}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center justify-center shrink-0">
            <Suspense
              fallback={
                <div aria-hidden="true" className="w-[125px] h-9 sm:h-10" />
              }
            >
              <NavLogo3D />
            </Suspense>
          </div>

          <div className="flex items-center justify-end gap-2 sm:gap-3 flex-1">
            {navigation.showSearchIcon !== false && (
              <button
                type="button"
                onClick={() => setSearchOpen((prev) => !prev)}
                aria-label="Search products"
                className="p-2 text-white hover:text-[#B3B3B3] transition-colors cursor-pointer"
              >
                {searchOpen ? <X className="h-5 w-5" /> : <Search className="h-5 w-5" />}
              </button>
            )}
            {navigation.showCartIcon !== false && (
              <button
                type="button"
                onClick={() => setCartOpen(true)}
                aria-label="Open shopping bag"
                className="relative p-2 -mr-2 text-white hover:text-[#B3B3B3] transition-colors cursor-pointer"
              >
                <ShoppingBag className="h-5 w-5" />
                {cartCount > 0 && (
                  <span className="absolute top-1 right-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-white px-1 text-[9px] font-bold text-black tabular-nums">
                    {cartCount}
                  </span>
                )}
              </button>
            )}
          </div>
        </div>

        {searchOpen && (
          <div className="border-t border-[#1E1E24] bg-[#070709]/95 px-4 sm:px-6 py-3">
            <div className="mx-auto max-w-6xl flex items-center gap-3">
              <Search className="h-4 w-4 text-[#888892]" />
              <input
                type="text"
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={navigation.searchPlaceholder || 'SEARCH ARCHIVE PIECES...'}
                className="flex-1 bg-transparent text-xs uppercase tracking-[0.14em] text-white placeholder:text-[#666670] focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="text-[10px] uppercase tracking-[0.16em] text-[#888892] hover:text-white cursor-pointer"
                >
                  CLEAR
                </button>
              )}
            </div>
          </div>
        )}
      </header>
      )}

      {/* Filter and Product Count Bar */}
      {navigation.showFilterBar !== false && (
      <div className="border-b border-white/10 bg-[#070709]/68">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 py-3 flex items-center justify-between text-xs">
          <button
            type="button"
            onClick={() => setFilterPanelOpen((prev) => !prev)}
            className="inline-flex items-center gap-2 text-[#D4D4DC] hover:text-white transition-colors cursor-pointer"
          >
            <SlidersHorizontal className="h-4 w-4" />
            <span className="text-[10px] uppercase tracking-[0.2em]">
              {navigation.filterButtonLabel || 'Filter & sort'}
            </span>
          </button>

          <span className="text-[10px] uppercase tracking-[0.2em] text-[#888892] tabular-nums">
            {filteredProducts.length} {filteredProducts.length === 1 ? 'piece' : 'pieces'}
          </span>
        </div>

        {filterPanelOpen && (
          <div className="border-t border-[#1A1A20] bg-[#09090C]/95 px-4 sm:px-6 py-5 space-y-4">
            <div className="mx-auto max-w-6xl space-y-4">
              <div>
                <p className="text-[10px] uppercase tracking-[0.22em] text-[#888892] mb-2.5">
                  COLLECTIONS
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {categoryOptions.map((cat) => {
                    const active = selectedCategory === cat.key;
                    return (
                      <button
                        key={cat.key}
                        type="button"
                        onClick={() => setSelectedCategory(cat.key)}
                        className={`px-3.5 py-1.5 text-[10px] uppercase tracking-[0.18em] border transition-colors cursor-pointer ${
                          active
                            ? 'bg-white text-black border-white font-semibold'
                            : 'bg-black/70 text-[#888892] border-[#24242A] hover:text-white hover:border-[#3A3A44]'
                        }`}
                      >
                        {cat.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-[#1A1A20]">
                <label className="inline-flex items-center gap-2 text-[11px] uppercase tracking-[0.14em] text-[#A3A3AF] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={inStockOnly}
                    onChange={(e) => setInStockOnly(e.target.checked)}
                    className="accent-white"
                  />
                  <span>IN STOCK ONLY</span>
                </label>

                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as SortOption)}
                  aria-label="Sort products"
                  className="bg-black border border-[#24242A] px-3.5 py-2 text-[11px] uppercase tracking-[0.14em] text-white focus:border-white focus:outline-none"
                >
                  <option value="featured">FEATURED</option>
                  <option value="newest">NEWEST</option>
                  <option value="price-asc">PRICE: LOW TO HIGH</option>
                  <option value="price-desc">PRICE: HIGH TO LOW</option>
                </select>
              </div>
            </div>
          </div>
        )}
      </div>
      )}

      {/* Studio Garment Grid over Crescent Backdrop */}
      <main className="flex-1 mx-auto w-full max-w-6xl px-4 sm:px-8 py-10 sm:py-16 space-y-10">
        {storefront.showStoreHeaderBanner && (
          <section className="border-b border-white/10 pb-8 text-center space-y-2">
            <h1 className="font-editorial text-2xl sm:text-4xl font-medium tracking-tight text-white">
              {storefront.storeHeading || 'ARCHIVE COLLECTION'}
            </h1>
            {storefront.storeSubtitle && (
              <p className="text-[10px] sm:text-[11px] uppercase tracking-[0.26em] text-[#9A9AA6]">
                {storefront.storeSubtitle}
              </p>
            )}
          </section>
        )}

        <ScheduledPromoBanner
          placement="store_banner"
          onCategorySelect={(cat) => setSelectedCategory(cat.toUpperCase())}
        />

        <DiscountShowcaseSection
          onSelectProduct={openProductDetail}
          onQuickAddProduct={handleQuickAddToCart}
        />

        {filteredProducts.length === 0 ? (
          <div className="py-24 text-center space-y-4 bg-[#09090C]/85 border border-[#222228]">
            <p className="text-xs uppercase tracking-[0.2em] text-[#888892]">
              {storefront.emptyStateText || 'NO PRODUCTS MATCH YOUR SELECTION'}
            </p>
            <button
              type="button"
              onClick={() => {
                setSelectedCategory('ALL PIECES');
                setSearchQuery('');
                setInStockOnly(false);
              }}
              className="border border-[#2C2C34] px-5 py-2.5 text-[11px] uppercase tracking-[0.18em] text-white hover:border-white transition-colors cursor-pointer"
            >
              RESET FILTERS
            </button>
          </div>
        ) : (
          <div className="space-y-12 sm:space-y-16">
            <div className="crescent-store-grid grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-12 sm:gap-x-10 sm:gap-y-16">
              {filteredProducts.map((product, index) => {
                const isDiscounted =
                  product.onSale && product.salePrice > 0 && product.oldPrice > product.salePrice;
                const displayPrice = getEffectivePrice(product);
                const purchaseInfo = getProductPurchaseInfo(product, settings);
                const displayImg = resolveStorefrontProductImage(product.imageUrl);
                const displayBackImg = product.backImageUrl
                  ? resolveStorefrontProductImage(product.backImageUrl)
                  : '';
                const isAboveFold = index < 2;

                return (
                  <article
                    key={product.id}
                    onClick={() => openProductDetail(product)}
                    style={{
                      backgroundColor:
                        storefront.cardBackgroundColor !== 'transparent'
                          ? storefront.cardBackgroundColor
                          : undefined,
                      borderColor: storefront.cardBorderColor || undefined,
                      borderWidth:
                        storefront.cardBackgroundColor !== 'transparent' ? '1px' : undefined,
                      padding:
                        storefront.cardBackgroundColor !== 'transparent' ? '0.75rem' : undefined,
                      boxShadow:
                        design.cardShadow === 'deep'
                          ? '0 16px 36px rgba(0,0,0,0.45)'
                          : design.cardShadow === 'subtle'
                          ? '0 6px 18px rgba(0,0,0,0.28)'
                          : undefined,
                    }}
                    className={`group relative cursor-pointer flex flex-col ${
                      storefront.cardTextAlign === 'left'
                        ? 'items-start text-left'
                        : 'items-center text-center'
                    }`}
                  >
                    {isDiscounted && storefront.showSaleBadgeOnCard && (
                      <span
                        className="absolute top-2 left-2 z-20 px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.18em]"
                        style={{
                          backgroundColor: storefront.saleBadgeBgColor || '#8A3B3E',
                          color: storefront.saleBadgeTextColor || '#FFFFFF',
                        }}
                      >
                        {storefront.saleBadgeText || 'SALE'}
                      </span>
                    )}

                    {purchaseInfo.isPreOrder && (
                      <span className="absolute top-2 right-2 z-20 bg-white text-black px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.18em]">
                        PRE-ORDER
                      </span>
                    )}

                    <NormalizedProductStage
                      product={product}
                      displayImg={displayImg}
                      displayBackImg={displayBackImg}
                      isAboveFold={isAboveFold}
                    />

                    {/* Editorial Title, Price & ADD TO CART / PRE-ORDER Button */}
                    <div
                      className={`w-full flex flex-col space-y-2 pt-1 ${
                        storefront.cardTextAlign === 'left'
                          ? 'items-start text-left'
                          : 'items-center text-center'
                      }`}
                    >
                      <h2 className="min-h-[2.25rem] flex items-center justify-center text-[11px] sm:text-xs font-medium uppercase tracking-[0.2em] text-white/95 leading-snug line-clamp-2 max-w-[240px]">
                        {product.title}
                      </h2>

                      <div
                        className={`flex flex-wrap items-center gap-x-2 text-xs tracking-[0.12em] tabular-nums ${
                          storefront.cardTextAlign === 'left' ? 'justify-start' : 'justify-center'
                        }`}
                      >
                        {isDiscounted ? (
                          <>
                            <span className="text-[#888892] line-through text-[11px]">
                              {formatMoneyInRegion(
                                product.oldPrice,
                                currency,
                                activeFooterRegion
                              )}
                            </span>
                            <span className="text-white font-semibold">
                              {formatMoneyInRegion(
                                displayPrice,
                                currency,
                                activeFooterRegion
                              )}
                            </span>
                          </>
                        ) : (
                          <span className="text-[#D4D4DC] font-medium">
                            {formatMoneyInRegion(
                              displayPrice,
                              currency,
                              activeFooterRegion
                            )}
                          </span>
                        )}
                      </div>

                      {purchaseInfo.isPreOrder && (
                        <p className="text-[9px] uppercase tracking-[0.16em] text-[#9A9AA6] tabular-nums">
                          {purchaseInfo.expectedShippingDate
                            ? `Ships ${purchaseInfo.expectedShippingDate}`
                            : 'Pre-Order Release'}{' '}
                          • {purchaseInfo.remaining} left
                        </p>
                      )}

                      <div
                        className={`pt-1.5 w-full flex ${
                          storefront.cardTextAlign === 'left' ? 'justify-start' : 'justify-center'
                        }`}
                      >
                        <button
                          type="button"
                          disabled={!purchaseInfo.canPurchase}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleQuickAddToCart(product);
                          }}
                          style={{ borderRadius: design.buttonRadius || '0px' }}
                          className={`w-full max-w-[168px] border py-2 px-3 text-[10px] font-semibold uppercase tracking-[0.22em] transition-colors ${
                            !purchaseInfo.canPurchase
                              ? 'border-white/10 text-[#666670] cursor-not-allowed'
                              : 'border-white/30 bg-black/55 text-white hover:border-white hover:bg-white hover:text-black cursor-pointer'
                          }`}
                        >
                          {!purchaseInfo.canPurchase
                            ? purchaseInfo.isPreOrder
                              ? purchaseInfo.reason?.toUpperCase().includes('SOLD OUT')
                                ? 'PRE-ORDER FULL'
                                : 'UNAVAILABLE'
                              : storefront.soldOutButtonText || 'SOLD OUT'
                            : purchaseInfo.isPreOrder
                            ? 'PRE-ORDER NOW'
                            : storefront.addToCartButtonText || 'ADD TO CART'}
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>

            {(selectedCategory !== 'ALL PIECES' || searchQuery || inStockOnly) && (
              <div className="flex items-center gap-4 pt-4">
                <div className="h-px flex-1 bg-white/15" />
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCategory('ALL PIECES');
                    setSearchQuery('');
                    setInStockOnly(false);
                  }}
                  className="border border-white/25 bg-black/60 hover:border-white hover:bg-white hover:text-black px-5 py-2.5 text-[10px] font-semibold uppercase tracking-[0.22em] text-white transition-colors cursor-pointer"
                >
                  {storefront.viewAllButtonText || 'VIEW ALL PRODUCTS →'}
                </button>
                <div className="h-px flex-1 bg-white/15" />
              </div>
            )}
          </div>
        )}
      </main>

      {/* Minimal Store Footer — zero Admin/Owner/Login links */}
      <footer className="border-t border-[#1E1E24] bg-[#070709]/88 py-8 px-6 text-center space-y-2">
        {navigation.footerShowCopyright && navigation.footerCopyrightText?.trim() ? (
          <p className="text-[11px] uppercase tracking-[0.26em] text-white">
            {navigation.footerCopyrightText.trim()}
          </p>
        ) : navigation.footerShowCopyright ? (
          <>
            <p className="text-[11px] uppercase tracking-[0.26em] text-white">
              {settings.brandName || 'CRESCENT CLUB®'}
            </p>
            <p className="text-[10px] uppercase tracking-[0.22em] text-[#7A7A86]">
              {settings.brandTagline || 'NOT MADE TO BLEND.'}
            </p>
          </>
        ) : null}
        <StoreFooterExtras />
      </footer>

      {/* Left Navigation Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/75"
            onClick={() => setDrawerOpen(false)}
          />
          <aside className="relative z-10 w-72 max-w-[85vw] bg-[#09090C] border-r border-[#222228] p-6 flex flex-col justify-between">
            <div className="space-y-8">
              <div className="flex items-center justify-between">
                <BrandLogo enableSecretAdminTap={false} heightClass="h-7" />
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  aria-label="Close navigation menu"
                  className="p-1.5 text-[#888892] hover:text-white cursor-pointer"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <nav className="space-y-1">
                <p className="text-[10px] uppercase tracking-[0.24em] text-[#666670] pb-2">
                  COLLECTIONS
                </p>
                {categoryOptions.map((cat) => (
                  <button
                    key={cat.key}
                    type="button"
                    onClick={() => {
                      setSelectedCategory(cat.key);
                      setDrawerOpen(false);
                    }}
                    className={`w-full text-left py-2.5 text-xs uppercase tracking-[0.2em] border-b border-[#18181E] transition-colors cursor-pointer ${
                      selectedCategory === cat.key
                        ? 'text-white font-semibold'
                        : 'text-[#888892] hover:text-white'
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </nav>
            </div>

            <div className="space-y-2 border-t border-[#18181E] pt-4">
              {visibleDrawerLinks.map((link) => {
                if (link.destinationType === 'route' && link.target === '/boutique' && settings.showBoutiqueIntro === false) {
                  return null;
                }
                return (
                  <button
                    key={link.id}
                    type="button"
                    onClick={() => {
                      setDrawerOpen(false);
                      handleCustomNavClick(link);
                    }}
                    className="w-full text-left py-2 text-[11px] uppercase tracking-[0.2em] text-white hover:text-[#D4D4DC] transition-colors cursor-pointer"
                  >
                    {link.label}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  navigate('/?gate=1');
                }}
                className="inline-flex items-center gap-2 text-[11px] uppercase tracking-[0.2em] text-[#888892] hover:text-white transition-colors cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>BACK TO DROP GATE</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Product Detail Modal (Front/Back Photo support + Zoom) */}
      {activeProduct && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-black/85 p-3 sm:p-6 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label={activeProduct.title}
        >
          <div className="relative w-full max-w-4xl bg-[#0B0B0E] border border-[#24242A] text-white my-auto overflow-hidden">
            <button
              type="button"
              onClick={() => setActiveProduct(null)}
              aria-label="Close product view"
              className="absolute right-4 top-4 z-10 p-2 bg-black/80 border border-[#2C2C34] text-white hover:border-white transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>

            <div className="grid grid-cols-1 md:grid-cols-2">
              <div className="bg-black border-b md:border-b-0 md:border-r border-[#1E1E24] p-5 flex flex-col justify-between">
                {activeProduct.isMystery ? (
                  <div className="relative aspect-square w-full bg-black border border-white/15 flex flex-col items-center justify-center p-6 text-center shadow-2xl">
                    <span
                      className="text-[96px] sm:text-[130px] font-extrabold drop-shadow-[0_0_35px_rgba(239,68,68,0.5)] select-none"
                      style={{
                        color: activeProduct.mysteryConfig?.questionMarkColor || '#ef4444',
                      }}
                    >
                      ?
                    </span>
                    <span className="mt-4 text-xs uppercase tracking-[0.32em] text-white font-semibold">
                      SECRET MYSTERY ARCHIVE PIECE
                    </span>
                    <p className="mt-2 text-[11px] text-[#A3A3AF] uppercase tracking-[0.16em] max-w-xs leading-relaxed">
                      Exact contents are completely unknown before purchase. Final sale.
                    </p>
                  </div>
                ) : (
                  <div
                    onClick={() => setImageZoomed((z) => !z)}
                    className="relative aspect-square w-full overflow-hidden flex items-center justify-center cursor-zoom-in"
                  >
                    <img
                      src={resolveStorefrontProductImage(
                        activeGallery[activeImageIdx] || activeProduct.imageUrl
                      )}
                      alt={activeProduct.title}
                      onError={(e) => {
                        const raw = activeGallery[activeImageIdx] || activeProduct.imageUrl;
                        if (raw && e.currentTarget.src !== raw) {
                          e.currentTarget.src = raw;
                        }
                      }}
                      className={`h-full w-full object-contain transition-transform duration-300 ${
                        imageZoomed ? 'scale-150 cursor-zoom-out' : 'scale-100'
                      }`}
                    />
                    {activeGallery.length > 1 && (
                      <>
                        <button
                          type="button"
                          aria-label="Previous product photo"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveImageIdx((i) => (i - 1 + activeGallery.length) % activeGallery.length);
                            setImageZoomed(false);
                          }}
                          className="absolute left-2 top-1/2 -translate-y-1/2 bg-black/80 border border-[#2C2C34] hover:border-white p-1.5 text-white cursor-pointer"
                        >
                          <ChevronLeft className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          aria-label="Next product photo"
                          onClick={(e) => {
                            e.stopPropagation();
                            setActiveImageIdx((i) => (i + 1) % activeGallery.length);
                            setImageZoomed(false);
                          }}
                          className="absolute right-2 top-1/2 -translate-y-1/2 bg-black/80 border border-[#2C2C34] hover:border-white p-1.5 text-white cursor-pointer"
                        >
                          <ChevronRight className="h-4 w-4" />
                        </button>
                        <span className="absolute left-2 top-2 bg-black/80 border border-[#26262C] px-2 py-0.5 text-[9px] uppercase tracking-[0.16em] text-[#D4D4DC] tabular-nums">
                          {activeImageIdx + 1} / {activeGallery.length}
                        </span>
                      </>
                    )}
                    <span className="absolute right-2 bottom-2 inline-flex items-center gap-1 bg-black/80 border border-[#26262C] px-2 py-1 text-[9px] uppercase tracking-[0.16em] text-[#888892]">
                      <ZoomIn className="h-3 w-3" />
                      <span>{imageZoomed ? 'RESET' : 'ZOOM'}</span>
                    </span>
                  </div>
                )}

                {activeGallery.length > 1 && (
                  <div className="mt-4 flex gap-2 overflow-x-auto pb-1">
                    {activeGallery.map((img, idx) => (
                      <button
                        key={`${img}-${idx}`}
                        type="button"
                        onClick={() => {
                          setActiveImageIdx(idx);
                          setImageZoomed(false);
                        }}
                        className={`h-14 w-14 shrink-0 bg-black border p-1 cursor-pointer ${
                          idx === activeImageIdx ? 'border-white' : 'border-[#24242A]'
                        }`}
                      >
                        <img
                          src={resolveStorefrontProductImage(img)}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          onError={(e) => {
                            if (img && e.currentTarget.src !== img) {
                              e.currentTarget.src = img;
                            }
                          }}
                          className="h-full w-full object-contain"
                        />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {(() => {
                const activePurchaseInfo = getProductPurchaseInfo(activeProduct, settings);
                return (
              <div className="p-6 sm:p-8 flex flex-col justify-between space-y-6">
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center gap-2">
                    {storefront.showCategoryInModal !== false && (
                      <p className="text-[10px] uppercase tracking-[0.24em] text-[#888892]">
                        {normalizeProductCategory(activeProduct.category, activeProduct.title)}
                      </p>
                    )}
                    {activePurchaseInfo.isPreOrder && (
                      <span className="bg-white text-black px-2 py-0.5 text-[9px] font-bold uppercase tracking-[0.18em]">
                        PRE-ORDER
                      </span>
                    )}
                  </div>
                  <h2 className="text-lg sm:text-xl font-semibold uppercase tracking-[0.14em] text-white">
                    {activeProduct.title}
                  </h2>

                  <div className="flex items-center gap-3 text-sm tabular-nums">
                    {activeProduct.onSale &&
                    activeProduct.salePrice > 0 &&
                    activeProduct.oldPrice > activeProduct.salePrice ? (
                      <>
                        <span className="text-[#888892] line-through">
                          {formatMoneyInRegion(
                            activeProduct.oldPrice,
                            currency,
                            activeFooterRegion
                          )}
                        </span>
                        <span className="text-white font-semibold">
                          {formatMoneyInRegion(
                            activeProduct.salePrice,
                            currency,
                            activeFooterRegion
                          )}
                        </span>
                        <span className="text-[10px] uppercase tracking-[0.2em] text-[#C26B6E] font-semibold">
                          {storefront.saleBadgeText || 'SALE'}
                        </span>
                      </>
                    ) : (
                      <span className="text-white font-medium">
                        {formatMoneyInRegion(
                          getEffectivePrice(activeProduct),
                          currency,
                          activeFooterRegion
                        )}
                      </span>
                    )}
                  </div>

                  {storefront.showDescriptionInModal !== false && (
                    <p className="text-xs sm:text-sm text-[#A3A3AF] leading-relaxed">
                      {activeProduct.description}
                    </p>
                  )}

                  {activePurchaseInfo.isPreOrder && (
                    <div className="border border-[#2A2A34] bg-[#070709] p-3.5 space-y-1.5 text-[11px]">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-white">
                          PRE-ORDER ALLOCATION
                        </span>
                        <span className="text-[10px] uppercase tracking-[0.14em] text-[#D4D4DC] tabular-nums">
                          {activePurchaseInfo.remaining} / {activePurchaseInfo.maxPreOrders} LEFT
                        </span>
                      </div>
                      <p className="text-[#B5B5C2]">
                        Expected Shipping Date:{' '}
                        <span className="text-white font-medium">
                          {activePurchaseInfo.expectedShippingDate || 'Confirmed Upon Production'}
                        </span>
                      </p>
                      {activePurchaseInfo.endDate && (
                        <p className="text-[10px] uppercase tracking-[0.14em] text-[#888892]">
                          Window Closes: {activePurchaseInfo.endDate.slice(0, 10)}
                        </p>
                      )}
                      <p className="text-[11px] text-[#D4D4DC] border-t border-[#1A1A22] pt-2 leading-relaxed">
                        {activePurchaseInfo.upfrontPaymentNotice ||
                          'Full payment upfront is required to secure a pre-order allocation.'}
                      </p>
                      {!activePurchaseInfo.canPurchase && activePurchaseInfo.reason && (
                        <p className="text-[10px] uppercase tracking-[0.16em] text-red-400 font-semibold pt-1">
                          {activePurchaseInfo.reason}
                        </p>
                      )}
                    </div>
                  )}

                  <div className="pt-2 space-y-2.5">
                    <div className="flex items-center justify-between text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                      <span>SELECT SIZE</span>
                      {storefront.showStockCountInModal !== false && (
                        <span>
                          {activePurchaseInfo.isPreOrder
                            ? activePurchaseInfo.canPurchase
                              ? `${activePurchaseInfo.remaining} PRE-ORDER SLOTS LEFT`
                              : activePurchaseInfo.reason?.toUpperCase() || 'PRE-ORDER CLOSED'
                            : activeProduct.stock > 0
                            ? `${activeProduct.stock} IN STOCK`
                            : 'OUT OF STOCK'}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-5 gap-2">
                      {(['S', 'M', 'L', 'XL', 'XXL'] as SizeOption[]).map((sz) => {
                        const available = activeProduct.sizes.includes(sz);
                        const active = selectedSize === sz;
                        return (
                          <button
                            key={sz}
                            type="button"
                            disabled={!available}
                            onClick={() => setSelectedSize(sz)}
                            className={`py-2.5 text-xs font-medium uppercase tracking-[0.14em] border transition-colors ${
                              !available
                                ? 'border-[#18181E] text-[#3A3A44] cursor-not-allowed line-through'
                                : active
                                ? 'bg-white text-black border-white font-bold cursor-pointer'
                                : 'bg-black text-white border-[#26262C] hover:border-white cursor-pointer'
                            }`}
                          >
                            {sz}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {activePurchaseInfo.canPurchase && activePurchaseInfo.maxQty > 0 && (
                    <div className="pt-1 flex items-center justify-between">
                      <span className="text-[10px] uppercase tracking-[0.2em] text-[#888892]">
                        QUANTITY
                      </span>
                      <div className="inline-flex items-center border border-[#26262C] bg-black">
                        <button
                          type="button"
                          onClick={() => setDetailQty((q) => Math.max(1, q - 1))}
                          className="p-2.5 text-[#888892] hover:text-white cursor-pointer"
                          aria-label="Decrease quantity"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="w-10 text-center text-xs tabular-nums">
                          {Math.min(detailQty, activePurchaseInfo.maxQty)}
                        </span>
                        <button
                          type="button"
                          disabled={detailQty >= activePurchaseInfo.maxQty}
                          onClick={() =>
                            setDetailQty((q) => Math.min(activePurchaseInfo.maxQty, q + 1))
                          }
                          className="p-2.5 text-[#888892] hover:text-white disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                          aria-label="Increase quantity"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div className="space-y-2.5 pt-2">
                  {!activePurchaseInfo.canPurchase ? (
                    <button
                      type="button"
                      disabled
                      className="w-full bg-[#1A1A20] text-[#666670] py-3.5 text-xs font-semibold uppercase tracking-[0.22em] cursor-not-allowed"
                    >
                      {activePurchaseInfo.isPreOrder
                        ? activePurchaseInfo.reason?.toUpperCase() || 'PRE-ORDER CLOSED'
                        : storefront.soldOutButtonText || 'SOLD OUT'}
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={handleBuyNowFromModal}
                        style={{ borderRadius: design.buttonRadius || '0px' }}
                        className="w-full bg-white text-black hover:bg-[#E5E5E5] py-3.5 text-xs font-semibold uppercase tracking-[0.22em] transition-colors cursor-pointer"
                      >
                        {activePurchaseInfo.isPreOrder
                          ? 'PRE-ORDER NOW'
                          : storefront.buyNowButtonText || 'BUY NOW'}
                      </button>
                      <button
                        type="button"
                        onClick={handleAddToCartFromModal}
                        style={{ borderRadius: design.buttonRadius || '0px' }}
                        className="w-full border border-[#2C2C34] bg-black hover:border-white text-white py-3.5 text-xs font-semibold uppercase tracking-[0.22em] transition-colors cursor-pointer"
                      >
                        {activePurchaseInfo.isPreOrder
                          ? 'ADD PRE-ORDER TO BAG'
                          : storefront.addToCartButtonText || 'ADD TO CART'}
                      </button>
                    </>
                  )}
                </div>
              </div>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* Slide-over Shopping Bag Drawer */}
      {cartOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-black/75"
            onClick={() => setCartOpen(false)}
          />
          <aside className="relative z-10 w-full max-w-md bg-[#09090C] border-l border-[#222228] flex flex-col justify-between">
            <div className="px-6 py-5 border-b border-[#1E1E24] flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <ShoppingBag className="h-4 w-4 text-white" />
                <span className="text-xs font-semibold uppercase tracking-[0.22em]">
                  {storefront.cartTitle || 'SHOPPING BAG'} ({cartCount})
                </span>
              </div>
              <button
                type="button"
                onClick={() => setCartOpen(false)}
                aria-label="Close shopping bag"
                className="p-1.5 text-[#888892] hover:text-white cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
              {resolvedCartEntries.length === 0 ? (
                <div className="py-20 text-center space-y-3">
                  <p className="text-xs uppercase tracking-[0.2em] text-[#888892]">
                    {storefront.cartEmptyText || 'YOUR BAG IS EMPTY'}
                  </p>
                  <button
                    type="button"
                    onClick={() => setCartOpen(false)}
                    className="border border-[#26262C] px-5 py-2.5 text-[11px] uppercase tracking-[0.18em] text-white hover:border-white cursor-pointer"
                  >
                    CONTINUE SHOPPING
                  </button>
                </div>
              ) : (
                resolvedCartEntries.map((entry) => {
                  const unitPrice = getEffectivePrice(entry.product);
                  const purchaseInfo = getProductPurchaseInfo(entry.product, settings);
                  const totalInCartForProduct = cart
                    .filter((c) => c.productId === entry.product.id)
                    .reduce((sum, c) => sum + c.quantity, 0);
                  const atMaxStock =
                    !purchaseInfo.canPurchase ||
                    purchaseInfo.maxQty <= 0 ||
                    totalInCartForProduct >= purchaseInfo.maxQty;
                  return (
                    <div
                      key={`${entry.product.id}-${entry.size}`}
                      className="flex gap-4 pb-4 border-b border-[#18181E]"
                    >
                      <div className="h-20 w-20 shrink-0 bg-black border border-[#1E1E24] p-1">
                        <img
                          src={resolveStorefrontProductImage(entry.product.imageUrl)}
                          alt={entry.product.title}
                          loading="lazy"
                          decoding="async"
                          onError={(e) => {
                            if (entry.product.imageUrl && e.currentTarget.src !== entry.product.imageUrl) {
                              e.currentTarget.src = entry.product.imageUrl;
                            }
                          }}
                          className="h-full w-full object-contain"
                        />
                      </div>
                      <div className="flex-1 min-w-0 flex flex-col justify-between">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-medium uppercase tracking-[0.1em] text-white truncate">
                              {entry.product.title}
                            </p>
                            <p className="text-[10px] uppercase tracking-[0.18em] text-[#888892] mt-1">
                              SIZE: {entry.size}
                              {purchaseInfo.isPreOrder && (
                                <span className="ml-2 bg-white text-black px-1.5 py-0.5 text-[8px] font-bold">
                                  PRE-ORDER
                                </span>
                              )}
                              {!purchaseInfo.canPurchase && (
                                <span className="ml-2 text-red-400">
                                  • {purchaseInfo.isPreOrder ? 'UNAVAILABLE' : 'OUT OF STOCK'}
                                </span>
                              )}
                            </p>
                            {purchaseInfo.isPreOrder && (
                              <p className="text-[10px] text-[#9A9AA6] mt-0.5">
                                Ships {purchaseInfo.expectedShippingDate || 'TBA'}
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => removeFromCart(entry.product.id, entry.size)}
                            aria-label="Remove item"
                            className="text-[#666670] hover:text-red-400 p-1 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        <div className="flex items-center justify-between pt-2">
                          <div className="inline-flex items-center border border-[#24242A] bg-black">
                            <button
                              type="button"
                              onClick={() =>
                                updateCartQty(
                                  entry.product.id,
                                  entry.size,
                                  entry.quantity - 1
                                )
                              }
                              className="p-1.5 text-[#888892] hover:text-white cursor-pointer"
                              aria-label="Decrease item quantity"
                            >
                              <Minus className="h-3 w-3" />
                            </button>
                            <span className="w-7 text-center text-xs tabular-nums">
                              {entry.quantity}
                            </span>
                            <button
                              type="button"
                              disabled={atMaxStock}
                              onClick={() => {
                                if (atMaxStock) return;
                                updateCartQty(
                                  entry.product.id,
                                  entry.size,
                                  entry.quantity + 1
                                );
                              }}
                              className="p-1.5 text-[#888892] hover:text-white disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                              aria-label="Increase item quantity"
                            >
                              <Plus className="h-3 w-3" />
                            </button>
                          </div>

                          <span className="text-xs font-medium text-white tabular-nums">
                            {formatMoneyInRegion(
                              unitPrice * entry.quantity,
                              currency,
                              activeFooterRegion
                            )}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {resolvedCartEntries.length > 0 && (
              <div className="px-6 py-5 border-t border-[#1E1E24] bg-[#070709] space-y-4">
                {resolvedCartEntries.some((e) => Boolean(e.product.preOrder?.enabled)) && (
                  <p className="border border-[#26262E] bg-[#0C0C10] px-3 py-2 text-[10px] uppercase tracking-[0.14em] text-[#D4D4DC]">
                    Pre-Order items require full payment upfront at checkout.
                  </p>
                )}
                <div className="space-y-1.5 text-xs">
                  <div className="flex justify-between text-[#888892]">
                    <span className="uppercase tracking-[0.18em]">SUBTOTAL</span>
                    <span className="text-white font-semibold tabular-nums">
                      {formatMoneyInRegion(
                        cartSubtotal,
                        currency,
                        activeFooterRegion
                      )}
                    </span>
                  </div>
                  <div className="flex justify-between text-[#888892]">
                    <span className="uppercase tracking-[0.18em]">SHIPPING</span>
                    <span className="text-emerald-400 font-medium tabular-nums">
                      FREE
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleCheckoutFromCart}
                  style={{ borderRadius: design.buttonRadius || '0px' }}
                  className="w-full bg-white text-black hover:bg-[#E5E5E5] py-3.5 text-xs font-semibold uppercase tracking-[0.22em] transition-colors cursor-pointer"
                >
                  {storefront.cartCheckoutButtonText || 'PROCEED TO CHECKOUT'}
                </button>
              </div>
            )}
          </aside>
        </div>
      )}

      {checkoutEntries && checkoutEntries.length > 0 && (
        <Suspense fallback={null}>
          <CheckoutModal
            isOpen
            entries={checkoutEntries}
            clearCartAfter={checkoutClearCart}
            onClose={() => {
              setCheckoutEntries(null);
              setCheckoutClearCart(false);
            }}
          />
        </Suspense>
      )}
      </div>
    </CrescentBackdrop>
  );
}
