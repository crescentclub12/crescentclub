# Merge notes

Frontend look (home intro video, logos, custom cursor, account modal, newsletter footer, store layout, footer region menu):
from `crescentclub-sitelakheeeer-cursor-logo` (second zip).

Backend + database: from `crescentclub-main` (first zip, live):
server.ts, server-html-roles.ts, server/*, functions/api/[[path]].ts, workers/*, wrangler*.toml, vite.config.ts,
vercel.json, d1/migrations 0001-0004, tests.

Added from the first zip (admin/owner features, same API + D1 tables as before):
- Website Editor (WebsiteEditorPanel, WebsiteLivePreview, AssetLibraryModal, ThemeStyleBridge, ScheduledPromoBanner)
- Pre-orders manager + Owner controls (PreOrdersManagerPanel, OwnerControlsSection), social links, notification sounds
- Admin and Owner dashboards, notification center, order receipt modal, checkout (pre-order / bank transfer flow)
- Shared libs: authContext, api, clubData, types, router, sw, soundEngine, config schemas
- Role-specific PWA manifests/icons (admin, owner)
Restyled to the second zip's gold palette.

Hooked into the second zip's storefront:
- Store: pre-order badges/limits/ship dates, promo banners, button texts and heading from the Website Editor
- Home: promo banner, background image, tagline/countdown/enter/gate texts from the Website Editor
- Announcement bar: scheduled announcements; footer: social links, contact and about text
- App: theme bridge, SEO/meta, per-role PWA head, custom cursor

Mystery products: the "?" tile replaces the product image in the store card, product modal, cart, checkout summary and discount showcase.

Removed: the 3D boutique (page, 3D scene, editor tab and preview, intro toggle). /boutique redirects to /store.
Kept: the 3D logo on the home page.

Customer accounts (from the second zip) ported into the first zip's backend:
- /api/club/customer/{signup,login,me,logout} in server.ts and functions/api/[[path]].ts, `customer` role in server/auth.ts
- d1/migrations/0005_customers.sql (renumbered from 0004; 0004 is already used live)

Apply on Cloudflare: npm run d1:migrate:remote (adds the customers table).
Removed 2 tests that read 3D-boutique files (cinematic-boutique, storefront-updates).
