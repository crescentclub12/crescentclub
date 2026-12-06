import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import test from 'node:test';
import { isSoftwareWebGL } from '../src/three/webglUtils';

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function startExpressServer(extraEnv: Record<string, string>) {
  const port = await getFreePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crescent-restore-check-'));
  const child: ChildProcess = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PORT: String(port),
      CLUB_DATA_DIR: dataDir,
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 15_000;
  let lastStderr = '';

  child.stderr?.on('data', (chunk) => {
    lastStderr += chunk.toString('utf8');
  });

  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`Server exited early (${child.exitCode}): ${lastStderr}`);
    }
    try {
      const res = await fetch(`${baseUrl}/api/club/health`);
      if (res.ok) {
        return {
          baseUrl,
          cleanup: () => {
            try {
              child.kill('SIGTERM');
            } catch {
              // ignore
            }
            try {
              fs.rmSync(dataDir, { recursive: true, force: true });
            } catch {
              // ignore
            }
          },
        };
      }
    } catch {
      // poll
    }
    await new Promise((r) => setTimeout(r, 100));
  }

  child.kill('SIGKILL');
  throw new Error(`Timed out waiting for server at ${baseUrl}: ${lastStderr}`);
}

test('webglUtils: isSoftwareWebGL safely falls back in SSR/Node without throwing', () => {
  assert.equal(isSoftwareWebGL(), true);
});

test('Express server: customer /me session cookie auth and video Range streaming', async (t) => {
  const hasDistVideo = fs.existsSync(path.resolve(process.cwd(), 'dist/assets/intro-bg.mp4'));
  const srv = await startExpressServer({
    NODE_ENV: 'production',
    ...(hasDistVideo ? {} : { DISABLE_VITE: '1' }),
    SESSION_SECRET: 'crescent-restore-check-session-secret-64-characters-long-2026!!',
  });
  t.after(srv.cleanup);

  const anonMe = await fetch(`${srv.baseUrl}/api/club/customer/me`);
  assert.equal(anonMe.status, 200);
  const anonJson = (await anonMe.json()) as { ok: boolean; customer: unknown };
  assert.equal(anonJson.ok, true);
  assert.equal(anonJson.customer, null);

  const signupRes = await fetch(`${srv.baseUrl}/api/club/customer/signup`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Requested-With': 'crescent-client',
    },
    body: JSON.stringify({
      email: 'restore-check@crescent.test',
      password: 'StrongPassword123',
      name: 'Restore Check',
    }),
  });
  assert.equal(signupRes.status, 200);
  const rawSetCookie = signupRes.headers.get('set-cookie') || '';
  const cookiePair = rawSetCookie.split(';')[0];
  assert.ok(cookiePair.includes('crescent_customer_token='));

  const authedMe = await fetch(`${srv.baseUrl}/api/club/customer/me`, {
    headers: { Cookie: cookiePair },
  });
  assert.equal(authedMe.status, 200);
  const authedJson = (await authedMe.json()) as {
    ok: boolean;
    customer: { email: string; name: string } | null;
  };
  assert.equal(authedJson.ok, true);
  assert.equal(authedJson.customer?.email, 'restore-check@crescent.test');
  assert.equal(authedJson.customer?.name, 'Restore Check');

  if (hasDistVideo) {
    const rangeRes = await fetch(`${srv.baseUrl}/assets/intro-bg.mp4`, {
      headers: { Range: 'bytes=0-1023' },
    });
    assert.equal(rangeRes.status, 206);
    assert.match(rangeRes.headers.get('content-range') || '', /^bytes 0-1023\/\d+$/);
    const bytes = new Uint8Array(await rangeRes.arrayBuffer());
    assert.equal(bytes.byteLength, 1024);
  }
});

test('Restored site routes, assets, and core components are intact', () => {
  const appSource = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
  for (const route of ['/admin', '/owner', '/closed', '/store', '/boutique']) {
    assert.ok(appSource.includes(route), `Route ${route} must exist in src/App.tsx`);
  }

  const homeSource = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/HomePage.tsx'), 'utf8');
  assert.match(homeSource, /src="\/assets\/intro-bg\.mp4"/);
  assert.match(homeSource, /<HomeLogo3D/);

  const storeSource = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/StorePage.tsx'), 'utf8');
  assert.match(storeSource, /<HomeLogo3D/);
  assert.match(storeSource, /<CheckoutModal/);
  assert.match(storeSource, /<AccountModal/);
  assert.match(storeSource, /<DiscountShowcaseSection/);
  assert.match(storeSource, /<NewsletterFooter/);
  assert.match(storeSource, /w-\[210px\] sm:w-\[320px\]/);

  for (const asset of [
    'public/assets/intro-bg.mp4',
    'public/assets/crescent-logo-script.png',
    'public/assets/crescent-store-bg.jpg',
    'public/assets/cursor-crescent.png',
  ]) {
    assert.ok(fs.existsSync(path.resolve(process.cwd(), asset)), `${asset} must exist`);
  }
});

test('Homepage video enforces muted/playsInline autoplay without tap overlay and defers Three.js', () => {
  const homeSource = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/HomePage.tsx'), 'utf8');
  assert.doesNotMatch(homeSource, /TAP TO PLAY/);
  assert.match(homeSource, /defaultMuted\s*=\s*true/);
  assert.match(homeSource, /setAttribute\('muted'/);
  assert.match(homeSource, /setAttribute\('playsinline'/);
  assert.match(homeSource, /setAttribute\('webkit-playsinline'/);
  assert.match(homeSource, /orientationchange/);
  assert.match(homeSource, /visibilitychange/);
  assert.match(homeSource, /disablePictureInPicture/);
  assert.match(homeSource, /disableRemotePlayback/);

  const cursorSource = fs.readFileSync(path.resolve(process.cwd(), 'src/components/CustomCursor.tsx'), 'utf8');
  assert.match(cursorSource, /if \(!active\) return null/);

  const distIndexPath = path.resolve(process.cwd(), 'dist/index.html');
  if (fs.existsSync(distIndexPath)) {
    const distHtml = fs.readFileSync(distIndexPath, 'utf8');
    assert.doesNotMatch(distHtml, /modulepreload[^>]+vendor-three/);
  }
});
