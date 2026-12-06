import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Menu,
  Minus,
  Plus,
  Search,
  ShoppingBag,
  Trash2,
  User,
  X,
  ZoomIn,
} from 'lucide-react';
import { AnnouncementMarquee } from '../components/AnnouncementMarquee.tsx';
import { BrandLogo } from '../components/BrandLogo.tsx';
import { AccountModal } from '../components/AccountModal.tsx';
import { NewsletterFooter } from '../components/NewsletterFooter.tsx';
import { HomeLogo3D } from '../components/HomeLogo3D.tsx';
import { CheckoutModal, type CheckoutEntry } from '../components/CheckoutModal.tsx';
import { CrescentBackdrop } from '../components/CrescentBackdrop.tsx';
import { DiscountShowcaseSection } from '../components/DiscountShowcaseSection.tsx';
import { StoreFooterExtras } from '../components/StoreFooterExtras.tsx';
import {
  CRESCENT_COLLECTIONS,
  formatMoneyInRegion,
  getEffectivePrice,
  getEffectiveProductWithShowcase,
  getProductPurchaseInfo,
  normalizeProductCategory,
} from '../lib/clubData.ts';
import { ScheduledPromoBanner } from '../components/ScheduledPromoBanner.tsx';
import { normalizeWebsiteEditorConfig } from '../config/websiteEditorSchema.ts';
import { editorText } from '../lib/editorText.ts';
import { useClub } from '../lib/authContext.tsx';
import { useRouter } from '../lib/router.tsx';
import type { ClubProduct, SizeOption } from '../types.ts';

type SortOption = 'featured' | 'price-asc' | 'price-desc' | 'newest';

/** Uses the transparent cutout of a bundled product photo when one exists. */
function getCardImage(url: string): string {
  const m = url.match(/^\/src\/assets\/images\/([^/]+)\.jpg$/);
  return m ? `/src/assets/images/cutouts/${m[1]}.webp` : url;
}

function SparkleDivider() {
  return (
    <div aria-hidden="true" className="flex items-center justify-center gap-4 text-white/80">
      <span className="h-px w-24 sm:w-44 bg-gradient-to-r from-transparent to-white/40" />
      <span className="text-sm leading-none drop-shadow-[0_0_8px_rgba(255,255,255,0.7)]">✦</span>
      <span className="h-px w-24 sm:w-44 bg-gradient-to-l from-transparent to-white/40" />
    </div>
  );
}

const NAV_LINK =
  'font-mono-tabular text-[11px] font-semibold uppercase tracking-[0.2em] text-[#E8E8EE] hover:text-white transition-colors cursor-pointer';

export function StorePage() {
  const {
    state,
    adminStatus,
    ownerStatus,
    authInitialized,
    canAccessStore,
    cartCount,
    activeFooterRegion,
    addToCart,
    updateCartQty,
    removeFromCart,
  } = useClub();
  const { navigate } = useRouter();
  const { settings, products, cart } = state;
  const storefront = normalizeWebsiteEditorConfig(settings.siteEditor).storefront;
  const soldOutText = editorText(storefront.soldOutButtonText, 'storefront', 'soldOutButtonText', 'Sold out');
  const addToCartText = editorText(storefront.addToCartButtonText, 'storefront', 'addToCartButtonText', 'Add to cart');
  const buyNowText = editorText(storefront.buyNowButtonText, 'storefront', 'buyNowButtonText', 'BUY NOW');
  const checkoutText = editorText(storefront.cartCheckoutButtonText, 'storefront', 'cartCheckoutButtonText', 'PROCEED TO CHECKOUT');

  const [accountOpen, setAccountOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL PIECES');
  const [sortBy, setSortBy] = useState<SortOption>('featured');
  const [inStockOnly, setInStockOnly] = useState(false);

  const [activeProduct, setActiveProduct] = useState<ClubProduct | null>(null);
  const [selectedSize, setSelectedSize] = useState<SizeOption>('M');
  const [detailQty, setDetailQty] = useState(1);
  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const [imageZoomed, setImageZoomed] = useState(false);

  const [cartOpen, setCartOpen] = useState(false);
  const [checkoutEntries, setCheckoutEntries] = useState<CheckoutEntry[] | null>(null);
  const [checkoutClearCart, setCheckoutClearCart] = useState(false);

  const isClosedForPublic =
    settings.storeOpen === false && !adminStatus.authenticated && !ownerStatus.authenticated;

  useEffect(() => {
    if (!authInitialized) return;
    if (isClosedForPublic) {
      navigate('/closed', { replace: true });
      return;
    }
    if (!canAccessStore) {
      navigate('/', { replace: true });
    }
  }, [authInitialized, canAccessStore, isClosedForPublic, navigate]);

  const visibleProducts = useMemo(
    () => products.filter((p) => p.active !== false),
    [products]
  );

  const categories = useMemo(() => {
    const base = [...CRESCENT_COLLECTIONS] as string[];
    const extra = Array.from(
      new Set(
        visibleProducts
          .map((p) => normalizeProductCategory(p.category, p.title))
          .filter((cat) => Boolean(cat) && !base.includes(cat))
      )
    );
    return [...base, ...extra];
  }, [visibleProducts]);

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
        sorted.sort((a, b) => Number(b.featured) - Number(a.featured));
        break;
    }
    return sorted;
  }, [inStockOnly, products, searchQuery, selectedCategory, sortBy]);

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

  const handleAddToCartFromModal = () => {
    if (!activeProduct || !getProductPurchaseInfo(activeProduct, settings).canPurchase) return;
    addToCart(activeProduct.id, selectedSize, detailQty);
    setActiveProduct(null);
    setCartOpen(true);
  };

  const handleBuyNowFromModal = () => {
    if (!activeProduct || !getProductPurchaseInfo(activeProduct, settings).canPurchase) return;
    setCheckoutEntries([
      {
        product: activeProduct,
        size: selectedSize,
        quantity: detailQty,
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

  if (!authInitialized) {
    return (
      <CrescentBackdrop className="min-h-screen text-white flex items-center justify-center">
        <p className="text-xs uppercase tracking-[0.24em] text-[#888892]">
          VERIFYING STORE ACCESS...
        </p>
      </CrescentBackdrop>
    );
  }

  if (isClosedForPublic || !canAccessStore) {
    return null;
  }

  const currency = settings.currency || 'MAD';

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
    <CrescentBackdrop>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.65, ease: 'easeOut' }}
        className="flex-1 flex flex-col"
      >
      <AnnouncementMarquee transparent />

      {/* Header: nav left · chrome logo center · search + bag right */}
      <header className="sticky top-0 z-30 bg-transparent">
        <div className="mx-auto max-w-[1500px] px-4 sm:px-8 h-[84px] sm:h-[112px] grid grid-cols-[1fr_auto_1fr] items-center">
          <div className="flex items-center gap-8">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Open menu"
              className="md:hidden p-2 -ml-2 text-white hover:text-[#B3B3B3] transition-colors cursor-pointer"
            >
              <Menu className="h-5 w-5" />
            </button>
            <nav className="hidden md:flex items-center gap-8 -translate-y-3" aria-label="Main">
              <button
                type="button"
                className={NAV_LINK}
                onClick={() =>
                  document.getElementById('shop')?.scrollIntoView({ behavior: 'smooth' })
                }
              >
                Shop
              </button>
              <button
                type="button"
                className={NAV_LINK}
                onClick={() =>
                  document.getElementById('about')?.scrollIntoView({ behavior: 'smooth' })
                }
              >
                About
              </button>
              <a
                className={NAV_LINK}
                href={`mailto:${settings.supportEmail || settings.ownerEmail || ''}`}
              >
                Contact
              </a>
            </nav>
          </div>

          <div className="flex justify-center">
            <HomeLogo3D
              compact
              targetWidth={4.2}
              sizeClass="w-[210px] sm:w-[320px] h-[76px] sm:h-[108px]"
            />
          </div>

          <div className="flex items-center justify-end gap-1 sm:gap-3">
            <button
              type="button"
              onClick={() => setAccountOpen(true)}
              aria-label="Sign up or create account"
              className="p-2 text-white hover:text-[#B3B3B3] transition-colors cursor-pointer"
            >
              <User className="h-5 w-5" />
            </button>
            <div className="flex items-center">
              <AnimatePresence initial={false}>
                {searchOpen && (
                  <motion.div
                    key="search-inline"
                    initial={{ width: 0, opacity: 0 }}
                    animate={{ width: 'auto', opacity: 1 }}
                    exit={{ width: 0, opacity: 0 }}
                    transition={{ duration: 0.25, ease: 'easeOut' }}
                    className="overflow-hidden"
                  >
                    <input
                      type="text"
                      autoFocus
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') setSearchOpen(false);
                      }}
                      placeholder="SEARCH..."
                      aria-label="Search products"
                      className="w-[120px] sm:w-[220px] bg-transparent border-b border-white/40 focus:border-white py-1 font-mono-tabular text-xs uppercase tracking-[0.14em] text-white placeholder:text-[#8A8A94] focus:outline-none"
                    />
                  </motion.div>
                )}
              </AnimatePresence>
              <button
                type="button"
                onClick={() => setSearchOpen((prev) => !prev)}
                aria-label="Search products"
                className="p-2 text-white hover:text-[#B3B3B3] transition-colors cursor-pointer"
              >
                {searchOpen ? <X className="h-5 w-5" /> : <Search className="h-5 w-5" />}
              </button>
            </div>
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
          </div>
        </div>

      </header>

      {/* Collection tabs */}
      <section id="shop" className="scroll-mt-28 pt-8 sm:pt-12">
        <div className="mb-8 sm:mb-10 space-y-5 text-center px-4">
          <p className="font-mono-tabular text-[10px] sm:text-xs uppercase tracking-[0.5em] text-[#6E6E78]">
            Clothing <span className="text-white">Beyond</span> <span className="text-white">the</span> Ordinary
          </p>
          <SparkleDivider />
        </div>
        <div
          role="tablist"
          aria-label="Collections"
          className="mx-auto max-w-5xl px-4 flex flex-wrap items-center justify-center gap-x-6 gap-y-3 sm:gap-x-12"
        >
          {categories.map((cat) => {
            const active = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelectedCategory(cat)}
                className={`relative pb-2 font-mono-tabular text-[10px] sm:text-[11px] font-semibold uppercase tracking-[0.22em] transition-colors cursor-pointer ${
                  active ? 'text-white' : 'text-[#7C7C86] hover:text-white'
                }`}
              >
                {cat === 'ALL PIECES' ? 'ALL' : cat}
                {active && (
                  <motion.span
                    layoutId="store-tab-underline"
                    className="absolute inset-x-0 bottom-0 h-[2px] bg-gradient-to-r from-[#8E8E99] via-white to-[#8E8E99]"
                  />
                )}
              </button>
            );
          })}
        </div>

        <div className="mx-auto max-w-[1200px] px-4 sm:px-8 mt-8 flex items-center justify-between font-mono-tabular text-[10px] uppercase tracking-[0.2em] text-[#7C7C86]">
          <span className="tabular-nums">
            {filteredProducts.length} {filteredProducts.length === 1 ? 'piece' : 'pieces'}
          </span>
          <div className="flex items-center gap-5">
            <label className="inline-flex items-center gap-2 cursor-pointer hover:text-white transition-colors">
              <input
                type="checkbox"
                checked={inStockOnly}
                onChange={(e) => setInStockOnly(e.target.checked)}
                className="accent-white"
              />
              <span>In stock</span>
            </label>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              aria-label="Sort products"
              className="bg-transparent border-b border-[#2C2C34] py-1 text-[10px] uppercase tracking-[0.2em] text-[#D4D4DC] focus:border-white focus:outline-none cursor-pointer"
            >
              <option value="featured" className="bg-black">Featured</option>
              <option value="newest" className="bg-black">Newest</option>
              <option value="price-asc" className="bg-black">Price: low to high</option>
              <option value="price-desc" className="bg-black">Price: high to low</option>
            </select>
          </div>
        </div>
      </section>

      {/* Product grid */}
      <main className="flex-1 mx-auto w-full max-w-[1200px] px-4 sm:px-8 pt-6 pb-16 sm:pb-24">
        <ScheduledPromoBanner
          placement="store_banner"
          onCategorySelect={(cat) => setSelectedCategory(cat.toUpperCase())}
        />

        <DiscountShowcaseSection onSelectProduct={openProductDetail} />

        {filteredProducts.length === 0 ? (
          <div className="py-24 text-center space-y-4 bg-[#09090C]/85 border border-[#222228]">
            <p className="font-mono-tabular text-xs uppercase tracking-[0.2em] text-[#888892]">
              NO PRODUCTS MATCH YOUR SELECTION
            </p>
            <button
              type="button"
              onClick={() => {
                setSelectedCategory('ALL PIECES');
                setSearchQuery('');
                setInStockOnly(false);
              }}
              className="border border-[#2C2C34] px-5 py-2.5 font-mono-tabular text-[11px] uppercase tracking-[0.18em] text-white hover:border-white transition-colors cursor-pointer"
            >
              RESET FILTERS
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-x-3 sm:gap-x-10 gap-y-10 sm:gap-y-16">
            {filteredProducts.map((product) => {
              const isDiscounted =
                product.onSale && product.salePrice > 0 && product.oldPrice > product.salePrice;
              const displayPrice = getEffectivePrice(product);
              const purchaseInfo = getProductPurchaseInfo(product, settings);
              const soldOut = !purchaseInfo.canPurchase;
              
              return (
                <article
                  key={product.id}
                  onClick={() => openProductDetail(product)}
                  className="group cursor-pointer flex flex-col items-center text-center"
                >
                  <div className="relative w-full aspect-[4/5] flex items-center justify-center overflow-hidden">
                    {/* soft chrome glow behind the piece */}
                    <div
                      aria-hidden="true"
                      className="absolute inset-0 opacity-70 group-hover:opacity-100 transition-opacity duration-500"
                      style={{
                        background:
                          'radial-gradient(ellipse 60% 50% at 50% 55%, rgba(210,210,225,0.10) 0%, rgba(0,0,0,0) 70%)',
                      }}
                    />
                    {product.isMystery ? (
                      <div
                        className={`relative z-10 w-[88%] h-[88%] flex flex-col items-center justify-center border border-white/15 shadow-2xl ${
                          soldOut ? 'opacity-50' : ''
                        }`}
                        style={{ backgroundColor: product.mysteryConfig?.mysteryBgColor || '#000000' }}
                      >
                        <span
                          className="text-[64px] sm:text-[80px] font-extrabold drop-shadow-[0_0_24px_rgba(239,68,68,0.5)] select-none"
                          style={{ color: product.mysteryConfig?.questionMarkColor || '#ef4444' }}
                        >
                          ?
                        </span>
                        <span className="absolute bottom-3 text-[9px] uppercase tracking-[0.32em] text-[#A3A3AF] font-semibold">
                          MYSTERY PIECE
                        </span>
                      </div>
                    ) : (
                      <>
                    <img
                      src={getCardImage(product.imageUrl)}
                      alt={product.title}
                      loading="lazy"
                      onError={(e) => {
                        const img = e.currentTarget;
                        if (!img.src.endsWith(product.imageUrl)) img.src = product.imageUrl;
                      }}
                      className={`relative max-h-full max-w-full object-contain drop-shadow-[0_18px_28px_rgba(0,0,0,0.65)] transition-[transform,opacity] duration-500 ease-out group-hover:scale-[1.05] ${
                        soldOut ? 'opacity-50' : ''
                      } ${product.backImageUrl ? 'group-hover:opacity-0' : ''}`}
                    />
                    {/* Back image: revealed when the mouse is over the product */}
                    {product.backImageUrl && (
                      <img
                        src={product.backImageUrl}
                        alt={`${product.title} — back`}
                        loading="lazy"
                        draggable={false}
                        className={`pointer-events-none absolute inset-0 h-full w-full object-contain drop-shadow-[0_18px_28px_rgba(0,0,0,0.65)] opacity-0 transition-[transform,opacity] duration-500 ease-out group-hover:opacity-100 group-hover:scale-[1.05] ${
                          soldOut ? 'group-hover:opacity-50' : ''
                        }`}
                      />
                    )}
                      </>
                    )}
                    {purchaseInfo.isPreOrder && (
                      <span className="absolute top-2 right-2 bg-white px-2 py-0.5 font-mono-tabular text-[9px] font-bold uppercase tracking-[0.16em] text-black">
                        Pre-order
                      </span>
                    )}
                    {soldOut && (
                      <span className="absolute top-2 left-2 border border-[#3A3A44] bg-black/80 px-2 py-0.5 font-mono-tabular text-[9px] uppercase tracking-[0.2em] text-[#B3B3BD]">
                        Sold out
                      </span>
                    )}
                    {isDiscounted && !soldOut && (
                      <span className="absolute top-2 left-2 bg-white px-2 py-0.5 font-mono-tabular text-[9px] font-bold uppercase tracking-[0.2em] text-black">
                        Sale
                      </span>
                    )}
                  </div>

                  <div className="mt-5 sm:mt-6 space-y-2">
                    <h2 className="font-mono-tabular text-[10px] sm:text-[11px] font-semibold uppercase tracking-[0.18em] text-white leading-snug">
                      {product.title}
                    </h2>
                    <div className="flex items-center justify-center gap-2 font-mono-tabular text-[10px] sm:text-[11px] tabular-nums">
                      {isDiscounted && (
                        <span className="text-[#6A6A74] line-through">
                          {formatMoneyInRegion(product.oldPrice, currency, activeFooterRegion)}
                        </span>
                      )}
                      <span className="text-[#B01220] font-semibold">
                        {formatMoneyInRegion(displayPrice, currency, activeFooterRegion)}
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={soldOut}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (soldOut) return;
                        if (product.sizes.length === 1) {
                          addToCart(product.id, product.sizes[0], 1);
                          setCartOpen(true);
                        } else {
                          openProductDetail(product);
                        }
                      }}
                      className="mt-3 sm:mt-4 inline-flex items-center justify-center border border-white/60 px-5 sm:px-8 py-2 sm:py-2.5 font-mono-tabular text-[9px] sm:text-[10px] font-semibold uppercase tracking-[0.3em] text-white transition-colors hover:bg-white hover:text-black disabled:border-[#2A2A32] disabled:text-[#55555F] disabled:hover:bg-transparent disabled:cursor-not-allowed cursor-pointer"
                    >
                      {soldOut
                        ? purchaseInfo.isPreOrder
                          ? 'Unavailable'
                          : soldOutText
                        : purchaseInfo.isPreOrder
                        ? 'Pre-order'
                        : addToCartText}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        <div className="mt-8 sm:mt-12" />
      </main>

      <div className="bg-black">
      <NewsletterFooter />
      {accountOpen && <AccountModal onClose={() => setAccountOpen(false)} />}

      {/* Minimal Store Footer — zero Admin/Owner/Login links */}
      <footer id="about" className="bg-black pt-0 pb-6 px-4 sm:px-8 text-center">
        <StoreFooterExtras
          transparent
          center={
            <>
              <p className="text-[11px] uppercase tracking-[0.26em] text-white">
                {settings.brandName || 'CRESCENT CLUB®'}
              </p>
              <p className="text-[10px] uppercase tracking-[0.22em] text-[#7A7A86]">
                {settings.brandTagline || 'NOT MADE TO BLEND.'}
              </p>
            </>
          }
        />
      </footer>
      </div>

      {/* Left Navigation Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex">
          <div
            className="fixed inset-0 bg-black/75"
            onClick={() => setDrawerOpen(false)}
          />
          <aside className="relative z-10 w-72 max-w-[85vw] bg-black border-r border-[#222228] p-6 flex flex-col justify-between">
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
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      setSelectedCategory(cat);
                      setDrawerOpen(false);
                    }}
                    className={`w-full text-left py-2.5 text-xs uppercase tracking-[0.2em] border-b border-[#18181E] transition-colors cursor-pointer ${
                      selectedCategory === cat
                        ? 'text-white font-semibold'
                        : 'text-[#888892] hover:text-white'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </nav>
            </div>

            <button
              type="button"
              onClick={() => {
                setDrawerOpen(false);
                navigate('/');
              }}
              className="inline-flex items-center gap-2 text-[11px] uppercase tracking-[0.2em] text-[#888892] hover:text-white transition-colors cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>BACK TO DROP GATE</span>
            </button>
          </aside>
        </div>
      )}

      {/* Product Detail: spec-sheet layout (image on black, data table, add to cart) */}
      {activeProduct && (() => {
        const onSaleNow =
          activeProduct.onSale &&
          activeProduct.salePrice > 0 &&
          activeProduct.oldPrice > activeProduct.salePrice;
        const cell = 'px-3 py-3 sm:py-3.5 border-white/80';
        const brandName = settings.brandName || 'CRESCENT CLUB®';
        return (
          <div
            className="fixed inset-0 z-40 bg-black text-white overflow-y-auto"
            role="dialog"
            aria-modal="true"
            aria-label={activeProduct.title}
          >
            <div className="mx-auto max-w-[1120px] min-h-[100svh] flex flex-col px-4 sm:px-8 pb-8">
              <div className="flex items-center justify-between gap-4 pt-5 sm:pt-7 font-mono-tabular text-[9px] sm:text-[11px] uppercase tracking-[0.12em]">
                <span>{brandName} ©{new Date().getFullYear()}</span>
                <span className="hidden sm:inline">All rights reserved</span>
                <button
                  type="button"
                  onClick={() => setActiveProduct(null)}
                  aria-label="Close product view"
                  className="inline-flex items-center gap-2 hover:text-[#B01220] transition-colors cursor-pointer"
                >
                  CLOSE <X className="h-4 w-4" />
                </button>
              </div>

              <div className="my-auto py-6 grid grid-cols-1 lg:grid-cols-2 gap-6 lg:gap-8 items-stretch">
                <div className="flex flex-col border border-white/80 p-3 sm:p-4 lg:min-h-[480px]">
              {activeProduct.isMystery ? (
                <div
                  className="relative aspect-[4/3] lg:aspect-auto lg:flex-1 w-full min-h-[260px] border border-white/15 flex flex-col items-center justify-center p-6 text-center shadow-2xl"
                  style={{ backgroundColor: activeProduct.mysteryConfig?.mysteryBgColor || '#000000' }}
                >
                  <span
                    className="text-[96px] sm:text-[130px] font-extrabold drop-shadow-[0_0_35px_rgba(239,68,68,0.5)] select-none"
                    style={{ color: activeProduct.mysteryConfig?.questionMarkColor || '#ef4444' }}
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
              <>
              <div
                onClick={() => setImageZoomed((z) => !z)}
                className={`relative aspect-[4/3] lg:aspect-auto lg:flex-1 w-full min-h-0 overflow-hidden flex items-center justify-center ${
                  imageZoomed ? 'cursor-zoom-out' : 'cursor-zoom-in'
                }`}
              >
                <img
                  src={activeGallery[activeImageIdx] || activeProduct.imageUrl}
                  alt={activeProduct.title}
                  className={`h-full w-full object-contain transition-transform duration-300 ${
                    imageZoomed ? 'scale-150' : 'scale-100'
                  } ${!getProductPurchaseInfo(activeProduct, settings).canPurchase ? 'opacity-50' : ''}`}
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
                      className="absolute left-1 top-1/2 -translate-y-1/2 p-2 text-white hover:text-[#B01220] cursor-pointer"
                    >
                      <ChevronLeft className="h-6 w-6" />
                    </button>
                    <button
                      type="button"
                      aria-label="Next product photo"
                      onClick={(e) => {
                        e.stopPropagation();
                        setActiveImageIdx((i) => (i + 1) % activeGallery.length);
                        setImageZoomed(false);
                      }}
                      className="absolute right-1 top-1/2 -translate-y-1/2 p-2 text-white hover:text-[#B01220] cursor-pointer"
                    >
                      <ChevronRight className="h-6 w-6" />
                    </button>
                  </>
                )}
              </div>

              </>
              )}

              {!activeProduct.isMystery && activeGallery.length > 1 && (
                <div className="mt-3 flex justify-center gap-2 overflow-x-auto pb-1">
                  {activeGallery.map((img, idx) => (
                    <button
                      key={`${img}-${idx}`}
                      type="button"
                      onClick={() => {
                        setActiveImageIdx(idx);
                        setImageZoomed(false);
                      }}
                      className={`h-14 w-14 shrink-0 bg-black border p-1 cursor-pointer ${
                        idx === activeImageIdx ? 'border-white' : 'border-[#2A2A30]'
                      }`}
                    >
                      <img src={img} alt="" className="h-full w-full object-contain" />
                    </button>
                  ))}
                </div>
              )}

                </div>

                <div className="flex flex-col justify-between gap-6">
                <div className="grid grid-cols-1 gap-6 items-start">
                {/* data sheet */}
                <div className="border border-white/80 font-mono-tabular text-[10px] sm:text-xs uppercase tracking-[0.1em] text-center">
                  <div className="grid grid-cols-2">
                    <div className={`${cell} border-r border-b`}>CODE: #{activeProduct.id.replace(/^cc-/, '').toUpperCase()}</div>
                    <div className={`${cell} border-b`}>
                      {normalizeProductCategory(activeProduct.category, activeProduct.title)}
                    </div>
                  </div>
                  <div className={`${cell} border-b text-sm sm:text-base font-semibold tracking-[0.14em]`}>
                    {activeProduct.title}
                  </div>
                  <div className={`${cell} border-b tabular-nums`}>
                      PRICE:{' '}
                      {onSaleNow && (
                        <span className="text-[#8A8A94] line-through mr-1">
                          {formatMoneyInRegion(activeProduct.oldPrice, currency, activeFooterRegion)}
                        </span>
                      )}
                      <span className="text-[#B01220] font-semibold">
                        {formatMoneyInRegion(getEffectivePrice(activeProduct), currency, activeFooterRegion)}
                      </span>
                    </div>
                  <div className={`${cell} border-b`}>
                      {(() => {
                        const info = getProductPurchaseInfo(activeProduct, settings);
                        if (info.isPreOrder) {
                          return info.canPurchase
                            ? `PRE-ORDER: ${info.remaining} / ${info.maxPreOrders} LEFT${
                                info.expectedShippingDate ? ` • SHIPS ${info.expectedShippingDate}` : ''
                              }`
                            : `PRE-ORDER UNAVAILABLE${info.reason ? ` — ${info.reason}` : ''}`;
                        }
                        return info.canPurchase ? `STOCK: ${info.remaining} IN STOCK` : 'STOCK: SOLD OUT';
                      })()}
                    </div>
                  <div className={`${cell} border-b`}>SIZES: {activeProduct.sizes.join(' / ')}</div>
                  <div className={`${cell} normal-case tracking-normal text-[#C8C8D0] leading-relaxed`}>
                    {activeProduct.description}
                  </div>
                </div>

                {/* size, quantity, add to cart */}
                <div className="space-y-4">
                  <div className="space-y-2.5">
                    <span className="block font-mono-tabular text-[10px] uppercase tracking-[0.2em] text-[#8A8A94]">
                      SELECT SIZE
                    </span>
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
                                : 'bg-black text-white border-white/40 hover:border-white cursor-pointer'
                            }`}
                          >
                            {sz}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {getProductPurchaseInfo(activeProduct, settings).canPurchase && (
                    <div className="flex items-center justify-between">
                      <span className="font-mono-tabular text-[10px] uppercase tracking-[0.2em] text-[#8A8A94]">
                        QUANTITY
                      </span>
                      <div className="inline-flex items-center border border-white/40 bg-black">
                        <button
                          type="button"
                          onClick={() => setDetailQty((q) => Math.max(1, q - 1))}
                          className="p-2.5 text-[#A3A3AF] hover:text-white cursor-pointer"
                          aria-label="Decrease quantity"
                        >
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <span className="w-10 text-center text-xs tabular-nums">{detailQty}</span>
                        <button
                          type="button"
                          onClick={() => setDetailQty((q) => Math.min(getProductPurchaseInfo(activeProduct, settings).maxQty, q + 1))}
                          className="p-2.5 text-[#A3A3AF] hover:text-white cursor-pointer"
                          aria-label="Increase quantity"
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="space-y-2.5 pt-1">
                    {!getProductPurchaseInfo(activeProduct, settings).canPurchase ? (
                      <button
                        type="button"
                        disabled
                        className="w-full border border-[#2A2A30] text-[#666670] py-3.5 text-xs font-semibold uppercase tracking-[0.22em] cursor-not-allowed"
                      >
                        {soldOutText.toUpperCase()}
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={handleAddToCartFromModal}
                          className="w-full bg-white text-black hover:bg-[#E5E5E5] py-3.5 text-xs font-semibold uppercase tracking-[0.22em] transition-colors cursor-pointer"
                        >
                          {getProductPurchaseInfo(activeProduct, settings).isPreOrder ? 'PRE-ORDER NOW' : addToCartText.toUpperCase()}
                        </button>
                        <button
                          type="button"
                          onClick={handleBuyNowFromModal}
                          className="w-full border border-white/60 hover:bg-white hover:text-black text-white py-3.5 text-xs font-semibold uppercase tracking-[0.22em] transition-colors cursor-pointer"
                        >
                          {buyNowText.toUpperCase()}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Slide-over Shopping Bag Drawer */}
      {cartOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            className="fixed inset-0 bg-black/75"
            onClick={() => setCartOpen(false)}
          />
          <aside className="relative z-10 w-full max-w-md bg-black border-l border-[#222228] flex flex-col justify-between">
            <div className="px-6 py-5 border-b border-[#1E1E24] flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <ShoppingBag className="h-4 w-4 text-white" />
                <span className="text-xs font-semibold uppercase tracking-[0.22em]">
                  SHOPPING BAG ({cartCount})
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
                    YOUR BAG IS EMPTY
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
                  return (
                    <div
                      key={`${entry.product.id}-${entry.size}`}
                      className="flex gap-4 pb-4 border-b border-[#18181E]"
                    >
                      <div className="h-20 w-20 shrink-0 bg-black border border-[#1E1E24] p-1">
                        {entry.product.isMystery ? (
                          <div
                            className="h-full w-full flex items-center justify-center text-4xl font-extrabold select-none"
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
                      </div>
                      <div className="flex-1 min-w-0 flex flex-col justify-between">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-xs font-medium uppercase tracking-[0.1em] text-white truncate">
                              {entry.product.title}
                            </p>
                            <p className="text-[10px] uppercase tracking-[0.18em] text-[#888892] mt-1">
                              SIZE: {entry.size}
                            </p>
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
                              onClick={() =>
                                updateCartQty(
                                  entry.product.id,
                                  entry.size,
                                  Math.min(getProductPurchaseInfo(entry.product, settings).maxQty, entry.quantity + 1)
                                )
                              }
                              className="p-1.5 text-[#888892] hover:text-white cursor-pointer"
                              aria-label="Increase item quantity"
                            >
                              <Plus className="h-3 w-3" />
                            </button>
                          </div>

                          <span className="text-xs font-medium text-[#B01220] tabular-nums">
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
              <div className="px-6 py-5 border-t border-[#1E1E24] bg-black space-y-4">
                <div className="space-y-1.5 text-xs">
                  <div className="flex justify-between text-[#888892]">
                    <span className="uppercase tracking-[0.18em]">SUBTOTAL</span>
                    <span className="text-[#B01220] font-semibold tabular-nums">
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
                  className="w-full bg-white text-black hover:bg-[#E5E5E5] py-3.5 text-xs font-semibold uppercase tracking-[0.22em] transition-colors cursor-pointer"
                >
                  {checkoutText.toUpperCase()}
                </button>
              </div>
            )}
          </aside>
        </div>
      )}

      <CheckoutModal
        isOpen={Boolean(checkoutEntries && checkoutEntries.length > 0)}
        entries={checkoutEntries || []}
        clearCartAfter={checkoutClearCart}
        onClose={() => {
          setCheckoutEntries(null);
          setCheckoutClearCart(false);
        }}
      />
      </motion.div>
    </CrescentBackdrop>
  );
}
