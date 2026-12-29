/**
 * ============================================================================
 * FILE BACKEND: api/token.js (Vercel Serverless Function & Express Route)
 * ZoomAU — LiveKit Access Token Generator (Compatibility Alias)
 * ============================================================================
 */

import crypto from 'crypto';
import { AccessToken } from 'livekit-server-sdk';

function buildUniqueDeviceIdentity(displayCallsign, rawDeviceId) {
  const safeBase =
    String(displayCallsign || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'peserta';

  const cleanDevice = String(rawDeviceId || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '')
    .slice(0, 12);

  const suffix =
    cleanDevice.length >= 4
      ? cleanDevice.toLowerCase()
      : crypto.randomBytes(4).toString('hex');

  return `${safeBase}__${suffix}`;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization, Accept, X-Device-Id'
  );
  res.setHeader('Access-Control-Max-Age', '86400');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST' && req.method !== 'GET') {
    return res.status(405).json({
      error: 'Method Not Allowed. Gunakan metode HTTP POST atau GET.',
    });
  }

  try {
    const source = req.method === 'GET' ? req.query || {} : req.body || {};
    const { roomName, participantName, displayName, deviceId, metadata, sandi, pwd } = source;

    const cleanRoom = String(roomName || '').trim();
    const cleanCallsign = String(displayName || participantName || '').trim();

    if (!cleanRoom || !cleanCallsign) {
      return res.status(400).json({
        error: 'Parameter roomName dan participantName (callsign) wajib diisi.',
      });
    }

    const requiredPassword = (process.env.VTC_JOIN_PASSWORD || '').trim();
    if (requiredPassword) {
      const providedSandi = String(sandi ?? pwd ?? '').trim();
      if (!providedSandi || providedSandi.toLowerCase() !== requiredPassword.toLowerCase()) {
        return res.status(401).json({
          error: 'Sandi Gabung tidak valid.',
        });
      }
    }

    const apiKey = (process.env.LIVEKIT_API_KEY || '').trim();
    const apiSecret = (process.env.LIVEKIT_API_SECRET || '').trim();
    const livekitUrl = (process.env.LIVEKIT_URL || '').trim();

    if (!livekitUrl || !apiKey || !apiSecret) {
      return res.status(500).json({
        error:
          'Server belum memiliki konfigurasi LIVEKIT_URL, LIVEKIT_API_KEY, dan LIVEKIT_API_SECRET di Environment Variables.',
        missingCredentials: true,
      });
    }

    const headerDevice =
      req.headers?.['x-device-id'] || req.headers?.['X-Device-Id'] || '';
    const uniqueIdentity = buildUniqueDeviceIdentity(
      String(participantName || cleanCallsign),
      deviceId || (Array.isArray(headerDevice) ? headerDevice[0] : headerDevice)
    );

    const initialMetadata = metadata
      ? typeof metadata === 'string'
        ? metadata
        : JSON.stringify(metadata)
      : JSON.stringify({ callsign: cleanCallsign });

    const at = new AccessToken(apiKey, apiSecret, {
      identity: uniqueIdentity,
      name: cleanCallsign,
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
      participantName: cleanCallsign,
      identity: uniqueIdentity,
    });
  } catch (error) {
    console.error('[ZoomAU TOKEN ERROR]:', error);
    return res.status(500).json({
      error: 'Gagal membuat AccessToken LiveKit dari livekit-server-sdk.',
      details: error instanceof Error ? error.message : 'Unknown error',
    });
  }
}
