// Isomorphic Web Push Sender (RFC 8291 aes128gcm + RFC 8292 VAPID ES256)
// Zero Node-only imports so it runs seamlessly in Cloudflare Workers AND Node.js 20+.

export interface WebPushSubscriptionInput {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export interface WebPushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  badgeCount?: number;
  notificationId?: string;
  orderNumber?: string;
  type?: string;
}

export interface WebPushSendResult {
  ok: boolean;
  statusCode: number;
  expired: boolean;
  error?: string;
}

const textEncoder = new TextEncoder();

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlDecode(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((acc, arr) => acc + arr.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const arr of arrays) {
    out.set(arr, offset);
    offset += arr.byteLength;
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function hmacSha256(keyBytes: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(keyBytes),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, toArrayBuffer(data));
  return new Uint8Array(sig);
}

async function hkdfExpand(
  prk: Uint8Array,
  info: Uint8Array,
  length: number
): Promise<Uint8Array> {
  const hashLen = 32;
  const blocks = Math.ceil(length / hashLen);
  let prev: Uint8Array = new Uint8Array(0);
  const chunks: Uint8Array[] = [];
  for (let i = 1; i <= blocks; i++) {
    const input = concatBytes(prev, info, new Uint8Array([i]));
    prev = await hmacSha256(prk, input);
    chunks.push(prev);
  }
  return concatBytes(...chunks).slice(0, length);
}

export async function generateVapidKeys(): Promise<{
  publicKey: string;
  privateKey: string;
}> {
  const keyPair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  );
  const jwk = await crypto.subtle.exportKey('jwk', keyPair.privateKey);
  if (!jwk.x || !jwk.y || !jwk.d) {
    throw new Error('Failed to export generated P-256 VAPID keypair.');
  }
  const xBytes = base64UrlDecode(jwk.x);
  const yBytes = base64UrlDecode(jwk.y);
  const uncompressedPub = concatBytes(new Uint8Array([0x04]), xBytes, yBytes);
  return {
    publicKey: base64UrlEncode(uncompressedPub),
    privateKey: jwk.d,
  };
}

export async function createVapidJwt(
  audience: string,
  subject: string,
  publicKeyB64Url: string,
  privateKeyB64Url: string,
  expSecondsOffset = 12 * 3600
): Promise<string> {
  const rawPub = base64UrlDecode(publicKeyB64Url);
  if (rawPub.byteLength !== 65 || rawPub[0] !== 0x04) {
    throw new Error('Invalid VAPID_PUBLIC_KEY: expected 65-byte uncompressed P-256 point.');
  }
  const rawPriv = base64UrlDecode(privateKeyB64Url);
  if (rawPriv.byteLength !== 32) {
    throw new Error('Invalid VAPID_PRIVATE_KEY: expected 32-byte raw P-256 scalar.');
  }

  const x = base64UrlEncode(rawPub.slice(1, 33));
  const y = base64UrlEncode(rawPub.slice(33, 65));

  const signingKey = await crypto.subtle.importKey(
    'jwk',
    {
      kty: 'EC',
      crv: 'P-256',
      x,
      y,
      d: privateKeyB64Url,
      ext: true,
    },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );

  const nowSec = Math.floor(Date.now() / 1000);
  const header = { typ: 'JWT', alg: 'ES256' };
  const claims = {
    aud: audience,
    exp: nowSec + Math.min(24 * 3600 - 60, Math.max(60, expSecondsOffset)),
    sub: subject.startsWith('mailto:') || subject.startsWith('https://')
      ? subject
      : `mailto:${subject}`,
  };

  const encodedHeader = base64UrlEncode(textEncoder.encode(JSON.stringify(header)));
  const encodedClaims = base64UrlEncode(textEncoder.encode(JSON.stringify(claims)));
  const unsigned = `${encodedHeader}.${encodedClaims}`;

  const signature = new Uint8Array(
    await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      signingKey,
      textEncoder.encode(unsigned)
    )
  );

  return `${unsigned}.${base64UrlEncode(signature)}`;
}

// RFC 8291 Message Encryption for Web Push (aes128gcm)
export async function encryptWebPushPayload(
  payloadText: string,
  uaPublicKeyB64Url: string,
  authSecretB64Url: string
): Promise<Uint8Array> {
  const uaPublicBytes = base64UrlDecode(uaPublicKeyB64Url);
  const authSecretBytes = base64UrlDecode(authSecretB64Url);

  if (uaPublicBytes.byteLength !== 65 || uaPublicBytes[0] !== 0x04) {
    throw new Error('Invalid subscription p256dh key.');
  }
  if (authSecretBytes.byteLength !== 16) {
    throw new Error('Invalid subscription auth secret.');
  }

  const uaPublicKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(uaPublicBytes),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  const asKeyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const asPublicBytes = new Uint8Array(
    await crypto.subtle.exportKey('raw', asKeyPair.publicKey)
  );

  const sharedSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'ECDH', public: uaPublicKey },
      asKeyPair.privateKey,
      256
    )
  );

  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);

  // IKM = HKDF-SHA256(salt=auth_secret, ikm=shared_secret, info="WebPush: info\0" || ua_pub || as_pub, 32)
  const prkKey = await hmacSha256(authSecretBytes, sharedSecret);
  const keyInfo = concatBytes(
    textEncoder.encode('WebPush: info\x00'),
    uaPublicBytes,
    asPublicBytes
  );
  const ikm = await hkdfExpand(prkKey, keyInfo, 32);

  // PRK = HKDF-Extract(salt=salt, ikm=ikm)
  const prk = await hmacSha256(salt, ikm);
  const cek = await hkdfExpand(prk, textEncoder.encode('Content-Encoding: aes128gcm\x00'), 16);
  const nonce = await hkdfExpand(prk, textEncoder.encode('Content-Encoding: nonce\x00'), 12);

  const aesKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(cek),
    { name: 'AES-GCM' },
    false,
    ['encrypt']
  );

  const plaintextBytes = textEncoder.encode(payloadText);
  // RFC 8291 / 8188 single final record delimiter 0x02
  const paddedRecord = concatBytes(plaintextBytes, new Uint8Array([0x02]));

  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(nonce) },
      aesKey,
      toArrayBuffer(paddedRecord)
    )
  );

  // Header: salt (16B) || rs (4B big-endian 4096) || idlen (1B = 65) || keyid (65B uncompressed pub)
  const rsBytes = new Uint8Array(4);
  new DataView(rsBytes.buffer).setUint32(0, 4096, false);
  const idlenBytes = new Uint8Array([asPublicBytes.byteLength]);

  return concatBytes(salt, rsBytes, idlenBytes, asPublicBytes, ciphertext);
}

// Round-trip decryption helper used in automated tests to prove RFC 8291 correctness
export async function decryptWebPushPayloadForTest(
  encryptedPacket: Uint8Array,
  uaPrivateJwk: JsonWebKey,
  authSecretB64Url: string
): Promise<string> {
  const salt = encryptedPacket.slice(0, 16);
  const idlen = encryptedPacket[20];
  const asPublicBytes = encryptedPacket.slice(21, 21 + idlen);
  const ciphertext = encryptedPacket.slice(21 + idlen);

  const uaPrivateKey = await crypto.subtle.importKey(
    'jwk',
    uaPrivateJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits']
  );
  const uaPublicBytes = concatBytes(
    new Uint8Array([0x04]),
    base64UrlDecode(String(uaPrivateJwk.x)),
    base64UrlDecode(String(uaPrivateJwk.y))
  );
  const asPublicKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(asPublicBytes),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  const sharedSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: 'ECDH', public: asPublicKey },
      uaPrivateKey,
      256
    )
  );
  const authSecretBytes = base64UrlDecode(authSecretB64Url);
  const prkKey = await hmacSha256(authSecretBytes, sharedSecret);
  const keyInfo = concatBytes(
    textEncoder.encode('WebPush: info\x00'),
    uaPublicBytes,
    asPublicBytes
  );
  const ikm = await hkdfExpand(prkKey, keyInfo, 32);
  const prk = await hmacSha256(salt, ikm);
  const cek = await hkdfExpand(prk, textEncoder.encode('Content-Encoding: aes128gcm\x00'), 16);
  const nonce = await hkdfExpand(prk, textEncoder.encode('Content-Encoding: nonce\x00'), 12);

  const aesKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(cek),
    { name: 'AES-GCM' },
    false,
    ['decrypt']
  );
  const decrypted = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: toArrayBuffer(nonce) },
      aesKey,
      toArrayBuffer(ciphertext)
    )
  );
  // Strip trailing 0x02 delimiter (and any trailing zeros)
  let end = decrypted.byteLength;
  while (end > 0 && decrypted[end - 1] === 0) end--;
  if (end > 0 && decrypted[end - 1] === 0x02) end--;
  return new TextDecoder().decode(decrypted.slice(0, end));
}

export async function sendWebPushNotification(
  subscription: WebPushSubscriptionInput,
  payload: WebPushPayload,
  vapid: VapidConfig
): Promise<WebPushSendResult> {
  if (!vapid.publicKey || !vapid.privateKey) {
    return {
      ok: false,
      statusCode: 0,
      expired: false,
      error: 'VAPID keys not configured.',
    };
  }

  let endpointUrl: URL;
  try {
    endpointUrl = new URL(subscription.endpoint);
    if (endpointUrl.protocol !== 'https:') {
      return {
        ok: false,
        statusCode: 400,
        expired: true,
        error: 'Push endpoint must use HTTPS.',
      };
    }
  } catch {
    return {
      ok: false,
      statusCode: 400,
      expired: true,
      error: 'Invalid push endpoint URL.',
    };
  }

  const audience = `${endpointUrl.protocol}//${endpointUrl.host}`;
  const jwt = await createVapidJwt(
    audience,
    vapid.subject || 'mailto:crescentclub012@gmail.com',
    vapid.publicKey,
    vapid.privateKey
  );

  const bodyBytes = await encryptWebPushPayload(
    JSON.stringify(payload),
    subscription.p256dh,
    subscription.auth
  );

  const res = await fetch(endpointUrl.toString(), {
    method: 'POST',
    headers: {
      Authorization: `vapid t=${jwt}, k=${vapid.publicKey}`,
      'Content-Type': 'application/octet-stream',
      'Content-Encoding': 'aes128gcm',
      TTL: '86400',
      Urgency: 'high',
    },
    body: toArrayBuffer(bodyBytes),
  });

  if (res.status >= 200 && res.status < 300) {
    return { ok: true, statusCode: res.status, expired: false };
  }

  const expired = res.status === 404 || res.status === 410;
  const errBody = await res.text().catch(() => '');
  return {
    ok: false,
    statusCode: res.status,
    expired,
    error: `Push service returned HTTP ${res.status}${errBody ? `: ${errBody.slice(0, 140)}` : ''}`,
  };
}
