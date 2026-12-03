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

test('First-visit & routing hygiene: HomePage, ClosedPage, and BoutiquePage wait for clubStateLoaded and never auto-redirect on timer expiration', () => {
  const authCtx = readProjectFile('src/lib/authContext.tsx');
  assert.match(authCtx, /clubStateLoaded/);

  const homePage = readProjectFile('src/pages/HomePage.tsx');
  assert.match(homePage, /clubStateLoaded/);
  assert.match(homePage, /hasCompletedBoutiqueIntro/);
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

test('Boutique3D is strictly camera-locked with zero manual controls, reduced-motion support, and mobile optimization', () => {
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

  assert.match(boutique3d, /Skip Intro/);
  assert.match(boutique3d, /visibilitychange/);
  assert.match(boutique3d, /isReducedMotionPreferred/);
  assert.match(boutique3d, /isMobileViewport \? 1\.5 : 2/);
  assert.match(boutique3d, /resolveStorefrontProductImage/);
});

test('Storefront & showcase maintain camo backdrop and frameless studio grid cards with ADD TO CART', () => {
  const storePage = readProjectFile('src/pages/StorePage.tsx');
  assert.match(storePage, /CrescentBackdrop/);
  assert.match(storePage, /grid-cols-2 sm:grid-cols-3/);
  assert.match(storePage, /ADD TO CART/);
  assert.match(storePage, /resolveStorefrontProductImage/);

  const discountShowcase = readProjectFile('src/components/DiscountShowcaseSection.tsx');
  assert.match(discountShowcase, /grid-cols-2 sm:grid-cols-3/);
  assert.match(discountShowcase, /ADD TO CART/);
  assert.match(discountShowcase, /resolveStorefrontProductImage/);
});
