/**
 * ============================================================================
 * FILE BACKEND: api/livekit-token.ts (Vercel Serverless Function & Express Route)
 * TACTICAL VIDCOMM DISKOMLEKAU — LiveKit Access Token Generator
 *
 * Environment Variables wajib di Vercel / Server (JANGAN taruh di frontend):
 * - LIVEKIT_URL
 * - LIVEKIT_API_KEY
 * - LIVEKIT_API_SECRET
 * ============================================================================
 */

import { AccessToken } from 'livekit-server-sdk';

type ApiRequest = {
  method?: string;
  query?: Record<string, unknown>;
  body?: unknown;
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
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept');
  res.setHeader('Access-Control-Max-Age', '86400');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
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

function parseBody(req: ApiRequest): Record<string, unknown> {
  if (req.method === 'GET') {
    return {
      roomName: getQueryParam(req.query, 'roomName') ?? getQueryParam(req.query, 'room'),
      participantName:
        getQueryParam(req.query, 'participantName') ??
        getQueryParam(req.query, 'identity') ??
        getQueryParam(req.query, 'callsign'),
      displayName: getQueryParam(req.query, 'displayName') ?? getQueryParam(req.query, 'name'),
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
    const rawMetadata = source.metadata;
    const rawSandi = source.sandi ?? source.pwd;

    const cleanRoom = String(rawRoom ?? '').trim();
    const cleanIdentity = String(rawParticipant ?? '').trim();

    if (!cleanRoom || !cleanIdentity) {
      return res.status(400).json({
        error: 'Parameter roomName dan participantName (callsign/identity) wajib diisi.',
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

    const livekitUrl = (process.env.LIVEKIT_URL || process.env.VITE_LIVEKIT_URL || '').trim();
    const apiKey = (process.env.LIVEKIT_API_KEY || '').trim();
    const apiSecret = (process.env.LIVEKIT_API_SECRET || '').trim();

    if (!livekitUrl || !apiKey || !apiSecret) {
      return res.status(500).json({
        error:
          'Server belum memiliki konfigurasi LIVEKIT_URL, LIVEKIT_API_KEY, dan LIVEKIT_API_SECRET di Environment Variables.',
        missingCredentials: true,
      });
    }

    const initialName = String(rawDisplayName ?? '').trim() || cleanIdentity;
    const initialMetadata =
      typeof rawMetadata === 'string' && rawMetadata.trim()
        ? rawMetadata
        : rawMetadata && typeof rawMetadata === 'object'
        ? JSON.stringify(rawMetadata)
        : undefined;

    const at = new AccessToken(apiKey, apiSecret, {
      identity: cleanIdentity,
      name: initialName,
      metadata: initialMetadata,
      ttl: '6h',
    });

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
      participantName: cleanIdentity,
    });
  } catch (error) {
    console.error('[VIDCOMM LIVEKIT TOKEN ERROR]:', error);
    return res.status(500).json({
      error: 'Gagal membuat AccessToken LiveKit.',
      details: error instanceof Error ? error.message : 'Unknown error',
    });
  }
}
