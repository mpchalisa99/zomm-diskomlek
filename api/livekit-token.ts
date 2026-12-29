/**
 * ============================================================================
 * FILE BACKEND: api/livekit-token.ts (Vercel Serverless Function & Express Route)
 * ZoomAU — LiveKit Access Token Generator (Multi-User Tanpa Batas Hardcoded)
 *
 * Environment Variables wajib di Vercel / Server (JANGAN taruh di frontend):
 * - LIVEKIT_URL
 * - LIVEKIT_API_KEY
 * - LIVEKIT_API_SECRET
 * ============================================================================
 */

import crypto from 'crypto';
import { AccessToken } from 'livekit-server-sdk';

type ApiRequest = {
  method?: string;
  query?: Record<string, unknown>;
  body?: unknown;
  headers?: Record<string, string | string[] | undefined>;
};

type ApiResponse = {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => ApiResponse;
  json: (payload: unknown) => void;
  end: () => void;
};

function setCorsAndJsonHeaders(res: ApiResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, Accept, X-Device-Id'
  );
  res.setHeader('Access-Control-Max-Age', '86400');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
}

function getQueryParam(
  query: Record<string, unknown> | undefined,
  key: string
): string | undefined {
  const value = query?.[key];
  if (Array.isArray(value)) {
    return typeof value[0] === 'string' ? value[0] : undefined;
  }
  return typeof value === 'string' ? value : undefined;
}

function getHeaderParam(
  headers: Record<string, string | string[] | undefined> | undefined,
  key: string
): string | undefined {
  if (!headers) return undefined;
  const val = headers[key] ?? headers[key.toLowerCase()];
  if (Array.isArray(val)) return val[0];
  return typeof val === 'string' ? val : undefined;
}

function parseBody(req: ApiRequest): Record<string, unknown> {
  if (req.method === 'GET') {
    return {
      roomName: getQueryParam(req.query, 'roomName') ?? getQueryParam(req.query, 'room'),
      participantName:
        getQueryParam(req.query, 'participantName') ??
        getQueryParam(req.query, 'identity') ??
        getQueryParam(req.query, 'callsign'),
      displayName: getQueryParam(req.query, 'displayName') ?? getQueryParam(req.query, 'name'),
      deviceId: getQueryParam(req.query, 'deviceId'),
      metadata: getQueryParam(req.query, 'metadata'),
      sandi: getQueryParam(req.query, 'sandi') ?? getQueryParam(req.query, 'pwd'),
    };
  }

  if (typeof req.body === 'string') {
    try {
      const parsed = JSON.parse(req.body);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }

  if (req.body && typeof req.body === 'object') {
    return req.body as Record<string, unknown>;
  }

  return {};
}

/**
 * Buat identity unik per perangkat agar peserta dengan callsign sama
 * tidak saling mengeluarkan (kick) satu sama lain di LiveKit Cloud,
 * sementara nama tampilan (displayName / callsign) tetap asli.
 */
function buildUniqueDeviceIdentity(displayCallsign: string, rawDeviceId?: string): string {
  const safeBase = displayCallsign
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32) || 'peserta';

  const cleanDevice = String(rawDeviceId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '')
    .slice(0, 12);

  const suffix = cleanDevice.length >= 4
    ? cleanDevice.toLowerCase()
    : crypto.randomBytes(4).toString('hex');

  return `${safeBase}__${suffix}`;
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  setCorsAndJsonHeaders(res);

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST' && req.method !== 'GET') {
    return res.status(405).json({
      error: 'Method Not Allowed. Gunakan metode HTTP POST atau GET.',
    });
  }

  try {
    const source = parseBody(req);
    const rawRoom = source.roomName ?? source.room;
    const rawParticipant = source.participantName ?? source.identity ?? source.callsign;
    const rawDisplayName = source.displayName ?? source.name;
    const rawDeviceId = source.deviceId ?? getHeaderParam(req.headers, 'x-device-id');
    const rawMetadata = source.metadata;
    const rawSandi = source.sandi ?? source.pwd;

    const cleanRoom = String(rawRoom ?? '').trim();
    const cleanCallsign = String(rawDisplayName ?? rawParticipant ?? '').trim();

    if (!cleanRoom || !cleanCallsign) {
      return res.status(400).json({
        error: 'Parameter roomName dan participantName (callsign) wajib diisi.',
      });
    }

    const requiredPassword = (process.env.VTC_JOIN_PASSWORD || '').trim();
    if (requiredPassword) {
      const providedSandi = String(rawSandi ?? '').trim();
      if (!providedSandi || providedSandi.toLowerCase() !== requiredPassword.toLowerCase()) {
        return res.status(401).json({
          error: 'Sandi Gabung operasi tidak valid.',
        });
      }
    }

    const livekitUrl = (process.env.LIVEKIT_URL || '').trim();
    const apiKey = (process.env.LIVEKIT_API_KEY || '').trim();
    const apiSecret = (process.env.LIVEKIT_API_SECRET || '').trim();

    if (!livekitUrl || !apiKey || !apiSecret) {
      return res.status(500).json({
        error:
          'Server belum memiliki konfigurasi LIVEKIT_URL, LIVEKIT_API_KEY, dan LIVEKIT_API_SECRET di Environment Variables.',
        missingCredentials: true,
      });
    }

    const uniqueIdentity = buildUniqueDeviceIdentity(
      String(rawParticipant ?? cleanCallsign),
      typeof rawDeviceId === 'string' ? rawDeviceId : undefined
    );

    const initialMetadata =
      typeof rawMetadata === 'string' && rawMetadata.trim()
        ? rawMetadata
        : rawMetadata && typeof rawMetadata === 'object'
        ? JSON.stringify(rawMetadata)
        : JSON.stringify({ callsign: cleanCallsign });

    const at = new AccessToken(apiKey, apiSecret, {
      identity: uniqueIdentity,
      name: cleanCallsign,
      metadata: initialMetadata,
      ttl: '6h',
    });

    // Tanpa pembatas jumlah peserta hardcoded; kapasitas mengikuti paket LiveKit Cloud
    at.addGrant({
      roomJoin: true,
      room: cleanRoom,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
      canUpdateOwnMetadata: true,
    });

    const token = await at.toJwt();

    return res.status(200).json({
      token,
      url: livekitUrl,
      serverUrl: livekitUrl,
      roomName: cleanRoom,
      participantName: cleanCallsign,
      identity: uniqueIdentity,
    });
  } catch (error) {
    console.error('[ZoomAU LIVEKIT TOKEN ERROR]:', error);
    return res.status(500).json({
      error: 'Gagal membuat AccessToken LiveKit.',
      details: error instanceof Error ? error.message : 'Unknown error',
    });
  }
}
