import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createDefaultClubState, resolveStorefrontProductImage } from '../src/lib/clubData.ts';

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

test('First-visit fix: default settings keep showCountdown false and resolveStorefrontProductImage maps cutouts safely', () => {
  const defaults = createDefaultClubState();
  assert.equal(defaults.settings.showCountdown, false);

  assert.equal(
    resolveStorefrontProductImage('/src/assets/images/product_box_tee_1796081286687.jpg'),
    '/src/assets/images/cutouts/product_box_tee_1796081286687.webp'
  );
  assert.equal(
    resolveStorefrontProductImage('/api/uploads/custom-r2-item.png'),
    '/api/uploads/custom-r2-item.png'
  );
  assert.equal(
    resolveStorefrontProductImage('https://cdn.crescentclub.store/custom.webp'),
    'https://cdn.crescentclub.store/custom.webp'
  );
});

test('First-visit & routing hygiene: HomePage keeps 3D logo visible with Skip Intro, waits for clubStateLoaded, and never auto-redirects on timer expiration', () => {
  const authCtx = readProjectFile('src/lib/authContext.tsx');
  assert.match(authCtx, /clubStateLoaded/);

  const homePage = readProjectFile('src/pages/HomePage.tsx');
  assert.match(homePage, /<HomeLogo3D \/>/);
  assert.match(homePage, /clubStateLoaded/);
  assert.match(homePage, /ENTER BOUTIQUE/);
  assert.match(homePage, /SKIP INTRO/);
  assert.match(homePage, /markBoutiqueIntroCompleted/);
  assert.match(homePage, /settings\.showCountdown === true && !countdown\.expired/);
  assert.doesNotMatch(homePage, /countdown\.expired.*navigate/);

  const closedPage = readProjectFile('src/pages/ClosedPage.tsx');
  assert.match(closedPage, /clubStateLoaded/);
  assert.match(closedPage, /settings\.showCountdown === true && !countdown\.expired/);
  assert.match(closedPage, /navigate\('\/\?gate=1'\)/);

  const boutiquePage = readProjectFile('src/pages/BoutiquePage.tsx');
  assert.match(boutiquePage, /clubStateLoaded/);
  assert.match(boutiquePage, /markBoutiqueIntroCompleted/);
});

test('Boutique3D uses concrete + camo luxury architecture, camera-locked choreography, reduced-motion support, and mobile optimization', () => {
  const boutique3d = readProjectFile('src/components/Boutique3D.tsx');

  // Zero manual camera controls or interactive reset/drag chrome
  for (const forbidden of [
    'OrbitControls',
    'TrackballControls',
    'PointerLockControls',
    'RESET VIEW',
    'EXPLORE 3D NOW',
    'DRAG TO ORBIT',
    'enableZoom',
    'enableRotate',
    'enablePan',
    'LineSegments',
  ]) {
    assert.equal(
      boutique3d.includes(forbidden),
      false,
      `Boutique3D.tsx must not include "${forbidden}"`
    );
  }

  assert.match(boutique3d, /createArchitecturalConcreteTextures/);
  assert.match(boutique3d, /buildWallShelfAlcove/);
  assert.match(boutique3d, /useGlassTransmission/);
  assert.match(boutique3d, /Skip Intro/);
  assert.match(boutique3d, /visibilitychange/);
  assert.match(boutique3d, /isReducedMotionPreferred/);
  assert.match(boutique3d, /isMobileViewport \? 1\.5 : 2/);
  assert.match(boutique3d, /resolveStorefrontProductImage/);
});

test('Storefront & showcase maintain camo backdrop and frameless studio grid cards with ADD TO CART', () => {
  const storePage = readProjectFile('src/pages/StorePage.tsx');
  assert.match(storePage, /CrescentBackdrop/);
  assert.match(storePage, /NavLogo3D/);
  assert.match(storePage, /grid-cols-2 sm:grid-cols-3/);
  assert.match(storePage, /ADD TO CART/);
  assert.match(storePage, /resolveStorefrontProductImage/);

  const discountShowcase = readProjectFile('src/components/DiscountShowcaseSection.tsx');
  assert.match(discountShowcase, /grid-cols-2 sm:grid-cols-3/);
  assert.match(discountShowcase, /ADD TO CART/);
  assert.match(discountShowcase, /resolveStorefrontProductImage/);
});

test('HomeLogo3D rotates only the original 3D logo continuously around its Y axis with stationary camera and zero floating/zooming', () => {
  const homeLogo = readProjectFile('src/components/HomeLogo3D.tsx');
  assert.match(homeLogo, /buildCrescentLogo3D/);
  assert.match(homeLogo, /targetWidth:\s*3\.35/);
  assert.match(homeLogo, /depth:\s*0\.22/);
  assert.match(homeLogo, /finish:\s*'chrome'/);
  assert.match(homeLogo, /pivotGroup\.position\.set\(0,\s*0,\s*0\)/);
  assert.match(homeLogo, /FULL_TURN = Math\.PI \* 2/);
  assert.match(homeLogo, /pivotGroup\.rotation\.y = \(pivotGroup\.rotation\.y \+ delta \* rate\) % FULL_TURN/);
  assert.match(homeLogo, /camera\.position\.set\(0,\s*0\.25,\s*5\.4\)/);
  assert.match(homeLogo, /isMobileViewport \? 1\.5 : 2/);
  assert.match(homeLogo, /ResizeObserver/);
  assert.match(homeLogo, /IntersectionObserver/);
  assert.match(homeLogo, /visibilitychange/);
  assert.match(homeLogo, /isReducedMotionPreferred/);

  for (const forbidden of ['OrbitControls', 'Math.sin', 'Math.cos', 'pivotGroup.position.y +=']) {
    assert.equal(homeLogo.includes(forbidden), false, `HomeLogo3D must not contain ${forbidden}`);
  }
});

test('Performance optimization: route splitting, lazy Boutique3D, deferred SW/fonts, reserved CLS slots, lazy product images, and lightweight Three.js safeguards', () => {
  const appTsx = readProjectFile('src/App.tsx');
  for (const lazyRoute of ['StorePage', 'BoutiquePage', 'ClosedPage', 'AdminDashboardPage', 'OwnerAppPage']) {
    assert.match(appTsx, new RegExp(`const ${lazyRoute} = lazy\\(`));
  }

  const boutiquePage = readProjectFile('src/pages/BoutiquePage.tsx');
  assert.match(boutiquePage, /lazy\(\(\) =>/);
  assert.match(boutiquePage, /Boutique3D/);

  const viteCfg = readProjectFile('vite.config.ts');
  assert.match(viteCfg, /injectRegister:\s*'script-defer'/);
  assert.match(viteCfg, /manualChunks/);

  const indexHtml = readProjectFile('index.html');
  assert.match(indexHtml, /rel="preload"[\s\S]*as="style"[\s\S]*onload=/);

  const homePage = readProjectFile('src/pages/HomePage.tsx');
  assert.match(homePage, /min-h-\[268px\]/);
  assert.match(homePage, /<HomeLogo3D \/>/);

  const storePage = readProjectFile('src/pages/StorePage.tsx');
  assert.match(storePage, /isAboveFold=\{isAboveFold\}/);
  assert.doesNotMatch(storePage, /from 'motion\/react'/);

  const normalizedStage = readProjectFile('src/components/NormalizedProductStage.tsx');
  assert.match(normalizedStage, /isAboveFold \? 'eager' : 'lazy'/);

  const homeLogo = readProjectFile('src/components/HomeLogo3D.tsx');
  assert.match(homeLogo, /detectSoftwareWebGLFromRenderer/);
  assert.match(
    homeLogo,
    /pivotGroup\.rotation\.y = \(pivotGroup\.rotation\.y \+ delta \* rate\) % FULL_TURN/
  );
});

