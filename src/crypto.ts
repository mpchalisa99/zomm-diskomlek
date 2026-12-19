/**
 * Utilitas Enkripsi Sisi Klien AES-256-GCM berbasis Web Crypto API.
 * Digunakan khusus untuk:
 * 1. Pesan data/teks rapat (WebRTC Data Channel)
 * 2. Enkripsi opsional file hasil rekam audio & transkripsi (.txt) sebelum disimpan
 *
 * Catatan: Passphrase selalu berasal dari input pengguna di memori sesi,
 * TIDAK pernah di-hardcode di kode sumber atau APK.
 */

export const ENC_TEXT_PREFIX = 'ENC_V1:';
const PBKDF2_ITERATIONS = 120000;
const SALT_LENGTH_BYTES = 16;
const IV_LENGTH_BYTES = 12;

export interface EncryptedEnvelope {
  v: 1;
  alg: 'AES-256-GCM';
  kdf: 'PBKDF2-SHA256';
  iter: number;
  s: string;
  iv: string;
  ct: string;
  meta?: {
    filename?: string;
    mimeType?: string;
    createdAt?: string;
  };
}

export function isWebCryptoSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.crypto !== 'undefined' &&
    typeof window.crypto.subtle !== 'undefined' &&
    typeof window.crypto.getRandomValues === 'function'
  );
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function deriveAes256Key(passphrase: string, salt: Uint8Array): Promise<CryptoKey> {
  const encoder = new TextEncoder();
  const baseKey = await window.crypto.subtle.importKey(
    'raw',
    encoder.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export function isEncryptedTextPayload(payload: string): boolean {
  return typeof payload === 'string' && payload.startsWith(ENC_TEXT_PREFIX);
}

export async function encryptBytesToEnvelope(
  plainBytes: Uint8Array,
  passphrase: string,
  meta?: { filename?: string; mimeType?: string }
): Promise<EncryptedEnvelope> {
  if (!isWebCryptoSupported()) {
    throw new Error('Browser/WebView ini tidak mendukung Web Crypto API (AES-256-GCM).');
  }
  const cleanPass = String(passphrase || '').trim();
  if (!cleanPass) {
    throw new Error('Passphrase enkripsi wajib diisi.');
  }

  const salt = window.crypto.getRandomValues(new Uint8Array(SALT_LENGTH_BYTES));
  const iv = window.crypto.getRandomValues(new Uint8Array(IV_LENGTH_BYTES));
  const key = await deriveAes256Key(cleanPass, salt);

  const cipherBuffer = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    plainBytes as BufferSource
  );

  return {
    v: 1,
    alg: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA256',
    iter: PBKDF2_ITERATIONS,
    s: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(cipherBuffer)),
    ...(meta ? { meta: { ...meta, createdAt: new Date().toISOString() } } : {}),
  };
}

export async function encryptTextAesGcm(plaintext: string, passphrase: string): Promise<string> {
  const encoder = new TextEncoder();
  const envelope = await encryptBytesToEnvelope(encoder.encode(plaintext), passphrase);
  return `${ENC_TEXT_PREFIX}${JSON.stringify(envelope)}`;
}

export async function decryptTextAesGcm(
  payload: string,
  passphrase: string
): Promise<{ ok: boolean; text: string; encrypted: boolean; error?: string }> {
  if (!isEncryptedTextPayload(payload)) {
    return { ok: true, text: payload, encrypted: false };
  }

  const cleanPass = String(passphrase || '').trim();
  if (!cleanPass) {
    return {
      ok: false,
      text: '',
      encrypted: true,
      error: 'Masukkan passphrase ruangan untuk membuka pesan ini.',
    };
  }

  if (!isWebCryptoSupported()) {
    return {
      ok: false,
      text: '',
      encrypted: true,
      error: 'Web Crypto API tidak tersedia di perangkat ini.',
    };
  }

  try {
    const rawJson = payload.slice(ENC_TEXT_PREFIX.length);
    const envelope = JSON.parse(rawJson) as EncryptedEnvelope;
    if (envelope?.v !== 1 || envelope?.alg !== 'AES-256-GCM' || !envelope.s || !envelope.iv || !envelope.ct) {
      return {
        ok: false,
        text: '',
        encrypted: true,
        error: 'Format paket pesan terenkripsi tidak valid.',
      };
    }

    const salt = base64ToBytes(envelope.s);
    const iv = base64ToBytes(envelope.iv);
    const cipherBytes = base64ToBytes(envelope.ct);
    const key = await deriveAes256Key(cleanPass, salt);

    const plainBuffer = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      cipherBytes as BufferSource
    );

    const decoder = new TextDecoder();
    return { ok: true, text: decoder.decode(plainBuffer), encrypted: true };
  } catch {
    return {
      ok: false,
      text: '',
      encrypted: true,
      error: 'Passphrase tidak cocok atau data pesan berubah.',
    };
  }
}

export async function encryptBlobToEncBlob(
  blob: Blob,
  passphrase: string,
  filename: string
): Promise<Blob> {
  const arrayBuffer = await blob.arrayBuffer();
  const envelope = await encryptBytesToEnvelope(new Uint8Array(arrayBuffer), passphrase, {
    filename,
    mimeType: blob.type || 'application/octet-stream',
  });
  return new Blob([JSON.stringify(envelope, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
}

export async function encryptTextToEncBlob(
  text: string,
  passphrase: string,
  filename: string
): Promise<Blob> {
  const encoder = new TextEncoder();
  const envelope = await encryptBytesToEnvelope(encoder.encode(text), passphrase, {
    filename,
    mimeType: 'text/plain;charset=utf-8',
  });
  return new Blob([JSON.stringify(envelope, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
