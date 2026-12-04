import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  computeNormalizedStagePct,
  estimateInitialAspectRatio,
  resolveProductImageScale,
} from '../src/components/NormalizedProductStage.tsx';
import { renderCustomerReceiptEmailHtml, renderOwnerReceiptEmailHtml } from '../src/lib/receiptBuilder.ts';
import { createDefaultClubState } from '../src/lib/clubData.ts';

function collectSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      collectSourceFiles(full, out);
    } else if (/\.(ts|tsx|css|html|json)$/i.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

test('Product visual scale normalization balances pants alongside tees and hoodies', () => {
  const pantsPct = computeNormalizedStagePct(0.62, 1);
  const hoodiePct = computeNormalizedStagePct(1.2, 1);

  // Portrait pants are scaled inside the 4:5 stage so their height (~pantsPct * 1.25) matches wider tees/hoodies (~hoodiePct)
  assert.ok(pantsPct < hoodiePct, `Expected pants (${pantsPct}%) < hoodie (${hoodiePct}%)`);
  assert.ok(pantsPct >= 70 && pantsPct <= 82, `Unexpected pants stage pct: ${pantsPct}`);
  assert.ok(hoodiePct >= 88 && hoodiePct <= 95, `Unexpected hoodie stage pct: ${hoodiePct}`);

  assert.equal(estimateInitialAspectRatio({ category: 'LOWER FORM', title: 'CARGO PANT' }), 0.66);
  assert.equal(estimateInitialAspectRatio({ category: 'UPPER FORM', title: 'BOX TEE' }), 1.05);

  assert.equal(resolveProductImageScale({ imageScale: undefined, mysteryConfig: undefined }), 1);
  assert.equal(resolveProductImageScale({ imageScale: 0.85, mysteryConfig: {} }), 0.85);
  assert.equal(resolveProductImageScale({ mysteryConfig: { imageScale: 1.1 } }), 1.1);
  assert.equal(resolveProductImageScale({ imageScale: 5 }), 1.25);

  const scaledCustom = computeNormalizedStagePct(1.0, 0.8);
  assert.ok(scaledCustom < computeNormalizedStagePct(1.0, 1.0));
});

test('StorePage and DiscountShowcaseSection use NormalizedProductStage', () => {
  const storeSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/StorePage.tsx'), 'utf8');
  const discountSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/DiscountShowcaseSection.tsx'),
    'utf8'
  );
  const stageSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/NormalizedProductStage.tsx'),
    'utf8'
  );

  assert.match(storeSrc, /NormalizedProductStage/);
  assert.match(discountSrc, /NormalizedProductStage/);
  assert.match(stageSrc, /object-contain/);
  assert.match(stageSrc, /aspect-\[4\/5\]/);
});

test('Admin and Owner app icons match official CRESCENT CLUB logo while keeping separate manifests', () => {
  const pairs: Array<[string, string]> = [
    ['public/apple-touch-icon.png', 'public/apple-touch-icon-admin.png'],
    ['public/apple-touch-icon.png', 'public/apple-touch-icon-owner.png'],
    ['public/pwa-192x192.png', 'public/pwa-admin-192x192.png'],
    ['public/pwa-192x192.png', 'public/pwa-owner-192x192.png'],
    ['public/pwa-512x512.png', 'public/pwa-admin-512x512.png'],
    ['public/pwa-512x512.png', 'public/pwa-owner-512x512.png'],
    ['public/pwa-maskable-512x512.png', 'public/pwa-admin-maskable-512x512.png'],
    ['public/pwa-maskable-512x512.png', 'public/pwa-owner-maskable-512x512.png'],
  ];

  for (const [officialRel, targetRel] of pairs) {
    const officialBuf = fs.readFileSync(path.resolve(process.cwd(), officialRel));
    const targetBuf = fs.readFileSync(path.resolve(process.cwd(), targetRel));
    assert.ok(targetBuf.length > 1000, `${targetRel} should not be empty`);
    assert.equal(
      Buffer.compare(officialBuf, targetBuf),
      0,
      `${targetRel} must match official logo ${officialRel}`
    );
  }

  const adminManifest = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'public/manifest-admin.json'), 'utf8')
  );
  const ownerManifest = JSON.parse(
    fs.readFileSync(path.resolve(process.cwd(), 'public/manifest-owner.json'), 'utf8')
  );
  assert.equal(adminManifest.name, 'CRESCENT ADMIN');
  assert.equal(adminManifest.start_url, '/admin');
  assert.equal(ownerManifest.name, 'CRESCENT OWNER');
  assert.equal(ownerManifest.start_url, '/owner');
});

test('No yellow or amber accents remain in frontend UI; faded red accents are applied cleanly', () => {
  const srcFiles = collectSourceFiles(path.resolve(process.cwd(), 'src'));
  const forbidden = /(#fbb03b|#f6be61|#e6c27a|#f2bd79|#e6dfc9|#f97316|\bamber-|\byellow-|\borange-)/i;

  for (const file of srcFiles) {
    const content = fs.readFileSync(file, 'utf8');
    assert.equal(
      forbidden.test(content),
      false,
      `Found leftover yellow/amber/orange token in ${path.relative(process.cwd(), file)}`
    );
  }

  const state = createDefaultClubState();
  const sampleOrder = {
    id: 'ord-test-red',
    orderNumber: 'CC-999111',
    customerName: 'Amina',
    customerEmail: 'amina@example.com',
    phone: '+212600000000',
    country: 'Morocco',
    countryCode: 'MA',
    dialCode: '+212',
    city: 'Casablanca',
    stateRegion: '',
    postalCode: '',
    address: 'Anfa 12',
    items: [
      {
        productId: 'cc-1',
        title: 'CAMO HOODIE',
        imageUrl: '/x.png',
        size: 'M' as const,
        quantity: 1,
        unitPrice: 950,
      },
    ],
    subtotal: 950,
    shippingFee: 0,
    discountAmount: 0,
    total: 950,
    currency: 'MAD',
    paymentMethod: 'whatsapp' as const,
    paymentStatus: 'whatsapp_order' as const,
    customerReceiptStatus: 'not_sent' as const,
    ownerReceiptStatus: 'not_sent' as const,
    status: 'pending' as const,
    createdAt: new Date().toISOString(),
  };

  const customerHtml = renderCustomerReceiptEmailHtml(sampleOrder, state.settings);
  const ownerHtml = renderOwnerReceiptEmailHtml(sampleOrder, state.settings);
  assert.match(customerHtml, /#b85c5f/i);
  assert.match(ownerHtml, /#b85c5f/i);
  assert.doesNotMatch(customerHtml, /#fbb03b/i);
});

test('Early Access approval automatically handles passcode guarantee, duplicate suppression, and Resend errors without exposing secrets', () => {
  const authSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/authContext.tsx'), 'utf8');
  const adminSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/pages/AdminDashboardPage.tsx'),
    'utf8'
  );

  // Automatic approval flow guarantees passcode and calls sendCodeToSubscriber
  assert.match(authSrc, /approvingSubscribersRef/);
  assert.match(authSrc, /sendingSubscribersRef/);
  assert.match(authSrc, /target\.codeSent\s*&&\s*target\.emailStatus\s*===\s*'sent'/);
  assert.match(authSrc, /await\s+sendCodeToSubscriber\(id,\s*preferredCode\)/);
  assert.match(authSrc, /createAccessPassword\(\{\s*label:\s*'Auto Early Access Pass'\s*\}\)/);

  // Frontend never references secret env keys directly
  assert.doesNotMatch(authSrc, /process\.env\.RESEND_API_KEY/);
  assert.doesNotMatch(adminSrc, /process\.env\.RESEND_API_KEY/);

  // Admin dashboard shows clear email delivery state and retry control
  assert.match(adminSrc, /EMAIL SENT/);
  assert.match(adminSrc, /EMAIL FAILED/);
  assert.match(adminSrc, /RETRY EMAIL/);
});
