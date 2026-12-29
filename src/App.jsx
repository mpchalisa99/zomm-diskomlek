/**
 * ============================================================================
 * FILE FRONTEND: src/App.jsx
 * ZoomAU — 100% PRODUCTION WEBRTC LIVEKIT & PWA (SKALA 50-100 PESERTA)
 *
 * 5 DOKTRIN OPERASIONAL:
 * 1. LOBBY & SHARE LINK (AWALAN KOSONG):
 *    - State default Callsign/NRP adalah `""` (string kosong). Tombol "GABUNG RAPAT"
 *      disabled jika Callsign belum diisi.
 *    - Tombol "SHARE LINK VTC" di Lobby dan di Control Bar (IN_CALL) menggunakan
 *      Web Share API (`navigator.share`) di HP dengan fallback `navigator.clipboard.writeText`
 *      di Desktop.
 * 2. SMART GRID 4 KOTAK (PRIORITAS SUARA & SCREEN SHARE):
 *    - Custom Layout Grid tanpa `<VideoConference />` bawaan.
 *    - Menggunakan `useParticipants()` dan mengurutkan otomatis dengan prioritas:
 *      (1) Peserta yang sedang Share Screen, (2) Active Speaker (`isSpeaking`),
 *      (3) Peserta diam.
 *    - Pagination (Tombol Geser Prev/Next transparan) membatasi maksimal 4 kotak
 *      (`grid-cols-2 grid-rows-2`) per halaman.
 * 3. OVERLAY HUD TAKTIS (IDENTITAS & GPS TRANSPARAN):
 *    - Saat masuk `IN_CALL`, mengeksekusi `navigator.geolocation.getCurrentPosition()`
 *      dan Reverse Geocoding ke Nominatim OpenStreetMap (`https://nominatim.openstreetmap.org/reverse`).
 *    - Menyimpan & menyebarkan ke metadata LiveKit:
 *      `localParticipant.setMetadata(JSON.stringify({ callsign, lat, lng, location }))`.
 *    - Komponen `<CustomParticipantTile />` merender overlay:
 *      `absolute bottom-1 left-1 right-1 z-50 bg-black/50 backdrop-blur-sm text-white text-[9px] md:text-[11px] p-1 font-mono rounded`
 *      dengan format: "CALLSIGN | LAT,LNG | NAMA LOKASI".
 * 4. FITUR UBAH NAMA DI TENGAH RAPAT:
 *    - Tombol "UBAH SANDI/NAMA" di Custom Control Bar mengeksekusi perubahan nama
 *      secara real-time ke seluruh klien via `localParticipant.updateName(newName)` /
 *      `localParticipant.setName(newName)` dan `localParticipant.setMetadata(...)`.
 * 5. PENYESUAIAN CONTROL BAR:
 *    - Menyembunyikan tombol "Share Screen" jika dibuka di Mobile, dan menampilkannya
 *      hanya di Desktop.
 *    - Tombol Switch Camera (Pindah Kamera Depan/Belakang) memanfaatkan video track
 *      (`restartTrack` & `room.switchActiveDevice`).
 * ============================================================================
 */

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  LiveKitRoom,
  ParticipantTile,
  RoomAudioRenderer,
  ConnectionQualityIndicator,
  TrackToggle,
  useTracks,
  useConnectionState,
  useRoomContext,
  useParticipants,
  useLocalParticipant,
  useParticipantInfo,
  useChat,
  ParticipantContextIfNeeded,
} from '@livekit/components-react';
import {
  ConnectionState,
  ConnectionQuality,
  Track,
  RoomEvent,
  VideoPresets,
  VideoQuality,
} from 'livekit-client';
import '@livekit/components-styles';
import {
  Shield,
  Radio,
  Lock,
  Users,
  PhoneOff,
  AlertTriangle,
  SlidersHorizontal,
  Wifi,
  WifiOff,
  QrCode,
  X,
  ZapOff,
  Zap,
  MessageSquare,
  Send,
  Copy,
  Check,
  KeyRound,
  UserCheck,
  RefreshCw,
  Download,
  Smartphone,
  SwitchCamera,
  MapPin,
  Edit3,
  Share2,
  ChevronLeft,
  ChevronRight,
  Volume2,
  MonitorUp,
  Video,
  VideoOff,
  Disc,
  Square,
  FileText,
  Mic,
  MicOff,
  AlertCircle,
  Trash2,
  ShieldCheck,
  ShieldAlert,
  Unlock,
  Eye,
  EyeOff,
  Pin,
  PinOff,
  MoreHorizontal,
  LayoutGrid,
  Maximize2,
} from 'lucide-react';
import {
  isWebCryptoSupported,
  isEncryptedTextPayload,
  encryptTextAesGcm,
  decryptTextAesGcm,
  encryptBlobToEncBlob,
  encryptTextToEncBlob,
  triggerBlobDownload,
} from './crypto';

// 1. DOKTRIN 1: State Default Callsign/NRP wajib "" (string kosong)
const DEFAULT_CALLSIGN = '';
const DEFAULT_ROOM_NAME = 'yes';
const DEFAULT_SANDI = 'yes';
const PARTICIPANTS_PER_PAGE = 50; // Halaman 1: 1-50, Halaman 2: 51-100
const STRIP_SUBPAGE_DESKTOP = 8; // Batas strip video aktif di tablet/desktop
const STRIP_SUBPAGE_MOBILE = 6; // Batas strip video aktif di HP agar RAM/decoder aman
const GALLERY_DENSITY_OPTIONS = [
  { size: 4, label: '4 HD', qualityLabel: '360p', fps: 15 },
  { size: 9, label: '9 · 240p', qualityLabel: '240p', fps: 12 },
  { size: 12, label: '12 · 180p', qualityLabel: '180p', fps: 10 },
];

const LOGO_ZOOMAU_SRC = '/icons/zoomau-logo.png';
const LOGO_TNI_AU_SRC = '/assets/aistudio/1792503945296_954409ac.jpg';

/**
 * Generator ID Perangkat Stabil per tab/sesi agar identity LiveKit unik
 * per perangkat (callsign asli tetap ditampilkan lewat name & metadata).
 */
function getOrCreateDeviceId() {
  if (typeof window === 'undefined') return 'dev-server';
  const storageKey = 'zoomau_device_id';
  try {
    const existing = window.sessionStorage?.getItem(storageKey);
    if (existing && existing.length >= 6) return existing;
  } catch {
    // Abaikan jika storage diblokir
  }
  let generated = '';
  try {
    if (window.crypto?.randomUUID) {
      generated = window.crypto.randomUUID().replace(/-/g, '').slice(0, 10);
    }
  } catch {
    // Fallback acak standar
  }
  if (!generated) {
    generated = `${Date.now().toString(36).slice(-5)}${Math.random().toString(36).slice(2, 7)}`;
  }
  try {
    window.sessionStorage?.setItem(storageKey, generated);
  } catch {
    // Abaikan
  }
  return generated;
}

/**
 * Generator Callsign Acak Otomatis untuk Prajurit yang Join via Deep Link QR
 */
function generateRandomCallsign() {
  const randomNumber = Math.floor(10 + Math.random() * 90);
  return `PERSONEL-${randomNumber}`;
}

/**
 * Helper Ekstraksi Metadata JSON dari Participant LiveKit
 */
function parseParticipantMetadata(participant) {
  if (!participant?.metadata) return null;
  try {
    const parsed = JSON.parse(participant.metadata);
    if (parsed && typeof parsed === 'object') {
      return parsed;
    }
  } catch {
    // Abaikan jika bukan JSON valid
  }
  return null;
}

const STORAGE_KEY_WSS_URL = 'zoomau_livekit_wss_url';
const STORAGE_KEY_API_BASE_URL = 'zoomau_api_base_url';
const DEFAULT_LIVEKIT_WSS_URL = 'wss://zoom-diskomlek-1fm77w0s.livekit.cloud';
const DEFAULT_CAPACITOR_API_BASE_URL = 'https://zomm-diskomlek-xqfj.vercel.app';
const TOKEN_ENDPOINT_PATH = '/api/livekit-token';

/**
 * Deteksi apakah aplikasi berjalan sebagai APK native (Capacitor Android/iOS)
 */
function isNativeCapacitorApp() {
  if (typeof window === 'undefined') return false;
  try {
    if (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) {
      return true;
    }
  } catch {
    // Abaikan jika bridge Capacitor belum siap atau melempar error
  }
  try {
    const protocol = window.location.protocol || '';
    return protocol === 'capacitor:' || protocol === 'ionic:' || protocol === 'file:';
  } catch {
    return false;
  }
}

/**
 * Normalisasi base URL backend API (hapus spasi, trailing slash, dan akhiran /api/livekit-token atau /api/token)
 */
function normalizeApiBaseUrl(rawUrl) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  return trimmed.replace(/\/api\/(?:livekit-)?token\/?$/i, '').replace(/\/+$/, '');
}

/**
 * Parse respons fetch() secara aman: cek Content-Type sebelum JSON.parse
 * agar respons HTML (404 / SPA fallback index.html) tidak melempar SyntaxError JSON.
 */
async function readJsonSafely(response, requestUrl) {
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  const statusLabel = `${response.status}${response.statusText ? ` ${response.statusText}` : ''}`;
  const rawText = await response.text();
  const trimmedText = rawText.trim();
  const looksLikeHtml =
    contentType.includes('text/html') ||
    /^<!doctype\s+html/i.test(trimmedText) ||
    /^<html[\s>]/i.test(trimmedText);
  const declaresJson =
    contentType.includes('application/json') || contentType.includes('+json');

  if (!declaresJson || looksLikeHtml) {
    const kind = looksLikeHtml
      ? 'HTML (kemungkinan 404 / SPA fallback index.html)'
      : contentType || 'non-JSON';
    return {
      ok: false,
      isJson: false,
      data: null,
      errorMessage: `Server mengembalikan respons ${kind} (HTTP ${statusLabel}) dari URL: ${requestUrl}. Pastikan URL Server Backend API (${TOKEN_ENDPOINT_PATH}) sudah aktif atau gunakan input Token LiveKit manual di panel "Konfigurasi WSS LiveKit".`,
    };
  }

  if (!trimmedText) {
    return {
      ok: false,
      isJson: false,
      data: null,
      errorMessage: `Server mengembalikan respons kosong (HTTP ${statusLabel}) dari URL: ${requestUrl}.`,
    };
  }

  try {
    const data = JSON.parse(trimmedText);
    return {
      ok: true,
      isJson: true,
      data,
      errorMessage: '',
    };
  } catch {
    return {
      ok: false,
      isJson: false,
      data: null,
      errorMessage: `Respons server bukan format JSON valid (HTTP ${statusLabel}) dari URL: ${requestUrl}.`,
    };
  }
}

/**
 * ============================================================================
 * HOOK DETEKSI PERANGKAT MOBILE VS DESKTOP (DOKTRIN 5)
 * Menyembunyikan Share Screen pada perangkat Mobile agar tidak memicu error OS
 * ============================================================================
 */
function useIsMobileDevice() {
  const [isMobile, setIsMobile] = useState(() => {
    if (typeof window === 'undefined') return false;
    const ua = window.navigator.userAgent || '';
    const mobileRegex = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i;
    return mobileRegex.test(ua) || window.innerWidth <= 768;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleResize = () => {
      const ua = window.navigator.userAgent || '';
      const mobileRegex = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i;
      setIsMobile(mobileRegex.test(ua) || window.innerWidth <= 768);
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  return isMobile;
}

/**
 * ============================================================================
 * HOOK GEOLOCATION & REVERSE GEOCODING NOMINATIM OPENSTREETMAP (DOKTRIN 3)
 * Mengeksekusi `navigator.geolocation.getCurrentPosition()` dan mengambil
 * nama "Kecamatan/Kota" dari `https://nominatim.openstreetmap.org/reverse`
 * ============================================================================
 */
function useTacticalGpsLocation() {
  const [gpsState, setGpsState] = useState({
    available: false,
    status: 'MENCARI GPS...',
    lat: null,
    lng: null,
    latLngText: '',
    location: '',
  });

  const lastGeocodeRef = useRef({ lat: null, lng: null });

  const fetchNominatimLocation = useCallback(async (lat, lng) => {
    if (
      lastGeocodeRef.current.lat !== null &&
      Math.abs(lastGeocodeRef.current.lat - lat) < 0.001 &&
      Math.abs(lastGeocodeRef.current.lng - lng) < 0.001
    ) {
      return;
    }
    lastGeocodeRef.current = { lat, lng };

    const nominatimUrl = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=14&addressdetails=1&accept-language=id`;
    try {
      const response = await fetch(nominatimUrl, {
        headers: { Accept: 'application/json' },
      });

      if (response.ok) {
        const parsed = await readJsonSafely(response, nominatimUrl);
        if (parsed.isJson && parsed.data) {
          const addr = parsed.data?.address || {};

          const rawKecamatan =
            addr.suburb ||
            addr.city_district ||
            addr.municipality ||
            addr.town ||
            addr.village ||
            addr.neighbourhood ||
            '';
          const rawKotaKab =
            addr.city ||
            addr.county ||
            addr.regency ||
            addr.state_district ||
            addr.state ||
            '';

          const cleanKec = rawKecamatan.replace(/^(Kecamatan|Kec\.)\s+/i, '').trim();
          const formattedKec = cleanKec ? `Kec. ${cleanKec}` : '';
          const cleanKota = rawKotaKab.trim();

          const parts = [formattedKec, cleanKota].filter(Boolean);
          const uniqueParts = parts.filter((item, index) => parts.indexOf(item) === index);
          const locationName = uniqueParts.join(', ');

          if (locationName) {
            setGpsState((prev) => ({
              ...prev,
              location: locationName,
            }));
            return;
          }
        }
      }
    } catch {
      // Fallback jika Nominatim sedang sibuk
    }

    const bigDataUrl = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lng}&localityLanguage=id`;
    try {
      const fbRes = await fetch(bigDataUrl);
      if (fbRes.ok) {
        const parsedFb = await readJsonSafely(fbRes, bigDataUrl);
        if (parsedFb.isJson && parsedFb.data) {
          const fbData = parsedFb.data;
          const rawKec = (fbData.locality || '').replace(/^(Kecamatan|Kec\.)\s+/i, '').trim();
          const formattedKec = rawKec ? `Kec. ${rawKec}` : '';
          const kota = (fbData.city || fbData.principalSubdivision || '').trim();
          const parts = [formattedKec, kota].filter(Boolean);
          const uniqueParts = parts.filter((item, index) => parts.indexOf(item) === index);
          const locationName = uniqueParts.join(', ');

          if (locationName) {
            setGpsState((prev) => ({
              ...prev,
              location: locationName,
            }));
          }
        }
      }
    } catch {
      // Tetap tampilkan koordinat jika perangkat offline
    }
  }, []);

  const triggerGetCurrentPosition = useCallback(() => {
    try {
      if (typeof window === 'undefined' || !navigator || !('geolocation' in navigator) || !navigator.geolocation) {
        setGpsState((prev) => ({
          ...prev,
          available: false,
          status: 'GPS TIDAK TERSEDIA',
        }));
        return;
      }

      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const { latitude, longitude } = pos.coords;
          const formattedCoord = `${latitude.toFixed(5)},${longitude.toFixed(5)}`;

          setGpsState((prev) => ({
            ...prev,
            available: true,
            status: 'GPS LOCKED',
            lat: latitude,
            lng: longitude,
            latLngText: formattedCoord,
          }));

          fetchNominatimLocation(latitude, longitude);
        },
        (err) => {
          setGpsState((prev) => ({
            ...prev,
            available: false,
            status: err?.code === 1 ? 'IZIN GPS DITOLAK' : 'GPS STANDBY',
          }));
        },
        {
          enableHighAccuracy: true,
          timeout: 10000,
          maximumAge: 15000,
        }
      );
    } catch {
      setGpsState((prev) => ({
        ...prev,
        available: false,
        status: 'GPS STANDBY',
      }));
    }
  }, [fetchNominatimLocation]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    let cancelled = false;
    let watchId = null;
    let startTimer = null;

    const startGpsTracking = () => {
      if (cancelled) return;
      triggerGetCurrentPosition();

      try {
        if (!navigator || !('geolocation' in navigator) || !navigator.geolocation) return;
        watchId = navigator.geolocation.watchPosition(
          (pos) => {
            if (cancelled) return;
            const { latitude, longitude } = pos.coords;
            const formattedCoord = `${latitude.toFixed(5)},${longitude.toFixed(5)}`;

            setGpsState((prev) => ({
              ...prev,
              available: true,
              status: 'GPS LOCKED',
              lat: latitude,
              lng: longitude,
              latLngText: formattedCoord,
            }));

            fetchNominatimLocation(latitude, longitude);
          },
          () => {},
          {
            enableHighAccuracy: true,
            timeout: 15000,
            maximumAge: 10000,
          }
        );
      } catch {
        // Biarkan aplikasi tetap terbuka jika geolocation tidak didukung / gagal di WebView
      }
    };

    const scheduleStart = () => {
      if (cancelled || startTimer !== null) return;
      startTimer = window.setTimeout(startGpsTracking, 600);
    };

    const onDomReady = () => scheduleStart();
    const onDeviceReady = () => scheduleStart();

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', onDomReady, { once: true });
    } else {
      scheduleStart();
    }
    document.addEventListener('deviceready', onDeviceReady, { once: true });

    return () => {
      cancelled = true;
      document.removeEventListener('DOMContentLoaded', onDomReady);
      document.removeEventListener('deviceready', onDeviceReady);
      if (startTimer !== null) {
        window.clearTimeout(startTimer);
      }
      if (watchId !== null) {
        try {
          navigator.geolocation?.clearWatch?.(watchId);
        } catch {
          // Abaikan error saat cleanup
        }
      }
    };
  }, [triggerGetCurrentPosition, fetchNominatimLocation]);

  return {
    ...gpsState,
    refreshGps: triggerGetCurrentPosition,
  };
}

/**
 * ============================================================================
 * HOOK: PWA INSTALL PROMPT (`beforeinstallprompt` & Standalone Detector)
 * ============================================================================
 */
function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const handleBeforeInstallPrompt = (e) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const triggerInstall = async () => {
    if (!deferredPrompt) return false;
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: !!deferredPrompt,
    isInstalled,
    isIOS,
    triggerInstall,
  };
}

function PWAInstallButton({ compact = false }) {
  const { isInstallable, isInstalled, isIOS, triggerInstall } = usePWAInstall();
  const [showGuideModal, setShowGuideModal] = useState(false);

  if (isInstalled) return null;

  const handleClick = async () => {
    if (isInstallable) {
      await triggerInstall();
    } else {
      setShowGuideModal(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={`rounded-lg bg-cyan-400/20 hover:bg-cyan-400/30 border border-cyan-300/60 text-cyan-200 font-bold tracking-wider uppercase flex items-center justify-center gap-1.5 transition-colors cursor-pointer shrink-0 ${
          compact ? 'min-h-[40px] px-2.5 py-1 text-[10px] sm:text-xs' : 'min-h-[40px] px-3 py-1.5 text-xs'
        }`}
        title="Install ZoomAU ke Layar Utama HP"
      >
        <Download className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
        <span className="hidden sm:inline">{compact ? 'INSTALL' : 'INSTALL PWA'}</span>
      </button>

      {showGuideModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-sm max-h-[90dvh] overflow-y-auto bg-slate-900 border border-sky-300/50 rounded-2xl p-5 shadow-[0_0_40px_rgba(56,189,248,0.25)] text-left space-y-3.5">
            <div className="flex items-center justify-between border-b border-sky-300/25 pb-2.5">
              <div className="flex items-center gap-2">
                <Smartphone className="w-5 h-5 text-cyan-300" />
                <div>
                  <h3 className="text-xs sm:text-sm font-bold text-sky-300 uppercase">
                    INSTALL ZoomAU KE LAYAR HP
                  </h3>
                  <p className="text-[10px] text-cyan-300">
                    MODE STANDALONE FULLSCREEN
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuideModal(false)}
                className="p-1 rounded-lg bg-blue-950 border border-sky-300/30 text-sky-300 hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <div className="space-y-2 text-xs text-sky-100 leading-relaxed">
                <p className="font-bold text-cyan-300">Panduan iPhone / iPad (Safari):</p>
                <ol className="list-decimal list-inside space-y-1.5 text-slate-300">
                  <li>Ketuk ikon <strong>Share (Bagikan)</strong> di Safari.</li>
                  <li>Pilih <strong>&quot;Add to Home Screen&quot;</strong>.</li>
                  <li>Ketuk <strong>Add (Tambah)</strong> di pojok kanan atas.</li>
                </ol>
              </div>
            ) : (
              <div className="space-y-2 text-xs text-sky-100 leading-relaxed">
                <p className="font-bold text-cyan-300">Panduan Android (Chrome / Edge):</p>
                <ol className="list-decimal list-inside space-y-1.5 text-slate-300">
                  <li>Buka URL aplikasi ini di tab utama <strong>Google Chrome</strong>.</li>
                  <li>Ketuk ikon menu <strong>Titik Tiga (⋮)</strong> di pojok kanan atas.</li>
                  <li>Pilih <strong>&quot;Install App&quot; / &quot;Tambahkan ke Layar Utama&quot;</strong>.</li>
                </ol>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuideModal(false)}
              className="w-full py-2.5 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs tracking-wider uppercase cursor-pointer"
            >
              MENGERTI
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/**
 * Komponen Logo Resmi ZoomAU & TNI AU (Ukuran & Dimensi Seragam)
 */
function TacticalRadarLogo({ className = 'w-9 h-9' }) {
  return (
    <div
      className={`relative flex items-center justify-center rounded-xl border border-sky-300/45 bg-[#2391EA] overflow-hidden shadow-[0_0_15px_rgba(56,189,248,0.25)] shrink-0 ${className}`}
    >
      <img
        src={LOGO_ZOOMAU_SRC}
        alt="Logo ZoomAU"
        referrerPolicy="no-referrer"
        className="w-full h-full object-cover"
      />
    </div>
  );
}

function TniAuLogo({ className = 'w-9 h-9' }) {
  return (
    <div
      className={`relative flex items-center justify-center rounded-lg border border-amber-400/60 bg-slate-950 overflow-hidden shadow-[0_0_15px_rgba(251,191,36,0.2)] shrink-0 ${className}`}
      title="TNI Angkatan Udara — Swa Bhuwana Paksa"
    >
      <img
        src={LOGO_TNI_AU_SRC}
        alt="Logo TNI AU Swa Bhuwana Paksa"
        referrerPolicy="no-referrer"
        className="w-full h-full object-cover"
      />
    </div>
  );
}

/**
 * ============================================================================
 * DOKTRIN 3: KOMPONEN WRAPPER <CustomParticipantTile />
 * Merender video peserta beserta Overlay HUD Taktis:
 * `absolute bottom-1 left-1 right-1 z-50 bg-black/50 backdrop-blur-sm text-white text-[9px] md:text-[11px] p-1 font-mono rounded`
 * Format isi overlay: "CALLSIGN | LAT,LNG | NAMA LOKASI"
 * ============================================================================
 */
function CustomParticipantTile({
  trackRef,
  participant,
  localGps,
  localCallsign,
  isMainStage = false,
  isPinned = false,
  onTogglePin,
  mirrorLocal = true,
  compact = false,
}) {
  const videoRef = useRef(null);
  const targetParticipant = trackRef?.participant || participant;
  const participantInfo = useParticipantInfo({ participant: targetParticipant });

  const meta = parseParticipantMetadata(targetParticipant);
  const isLocal = Boolean(targetParticipant?.isLocal);
  const isScreenShare = trackRef?.source === Track.Source.ScreenShare;
  const isSpeaking = Boolean(targetParticipant?.isSpeaking);

  // Ambil track video langsung dari LiveKit publication agar selalu ter-attach dengan benar
  const publication =
    trackRef?.publication ||
    (targetParticipant && typeof targetParticipant.getTrackPublication === 'function'
      ? targetParticipant.getTrackPublication(
          isScreenShare ? Track.Source.ScreenShare : Track.Source.Camera
        )
      : undefined);

  const videoTrack = publication?.track;
  const isVideoTrackMuted = publication
    ? Boolean(publication.isMuted)
    : !isScreenShare && !targetParticipant?.isCameraEnabled;

  const hasLiveVideo = Boolean(
    videoTrack &&
      videoTrack.kind === Track.Kind.Video &&
      !isVideoTrackMuted &&
      (isLocal || publication?.isSubscribed !== false)
  );

  const isMicEnabled =
    typeof targetParticipant?.isMicrophoneEnabled === 'boolean'
      ? targetParticipant.isMicrophoneEnabled
      : true;

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !videoTrack || typeof videoTrack.attach !== 'function') {
      return undefined;
    }

    try {
      videoTrack.attach(el);
      el.muted = true; // Audio remote ditangani <RoomAudioRenderer />, mencegah echo & blokir autoplay
      el.playsInline = true;
      const playPromise = el.play?.();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {});
      }
    } catch (err) {
      console.warn('Gagal attach track video LiveKit:', err);
    }

    return () => {
      try {
        videoTrack.detach(el);
      } catch {
        // Abaikan saat komponen unmount cepat
      }
    };
  }, [videoTrack]);

  // 1. CALLSIGN
  const rawCallsign =
    meta?.callsign ||
    participantInfo?.name ||
    targetParticipant?.name ||
    (isLocal ? localCallsign : '') ||
    participantInfo?.identity ||
    targetParticipant?.identity ||
    'PERSONEL';
  const callsignText = String(rawCallsign).split('\n')[0].trim().toUpperCase();
  const initials = callsignText
    .replace(/[^A-Z0-9\s]/g, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join('') || 'AU';

  // 2. LAT,LNG
  let latLngText = 'GPS-STANDBY';
  if (
    isLocal &&
    localGps?.available &&
    typeof localGps.lat === 'number' &&
    typeof localGps.lng === 'number'
  ) {
    latLngText = `${localGps.lat.toFixed(5)},${localGps.lng.toFixed(5)}`;
  } else if (meta && typeof meta.lat === 'number' && typeof meta.lng === 'number') {
    latLngText = `${Number(meta.lat).toFixed(5)},${Number(meta.lng).toFixed(5)}`;
  } else if (meta?.latLng) {
    latLngText = String(meta.latLng).replace(/\s+/g, '');
  }

  // 3. NAMA LOKASI
  const locationText = isLocal
    ? localGps?.location ||
      meta?.location ||
      (localGps?.available ? 'MENDETEKSI LOKASI...' : localGps?.status || 'LOKASI-OFF')
    : meta?.location || meta?.region || 'LOKASI-TIDAK-TERSEDIA';

  const overlayString = compact
    ? callsignText
    : `${callsignText}${isScreenShare ? ' [PRESENTASI]' : ''} | ${latLngText} | ${locationText}`;

  const shouldMirror = isLocal && !isScreenShare && mirrorLocal;

  return (
    <div
      onClick={compact && onTogglePin ? onTogglePin : undefined}
      className={`group relative w-full h-full overflow-hidden bg-slate-950 border transition-all ${
        compact ? 'rounded-xl cursor-pointer' : 'rounded-2xl'
      } ${
        isSpeaking
          ? 'border-sky-400 shadow-[0_0_0_2px_rgba(56,189,248,0.85),0_0_20px_rgba(56,189,248,0.28)]'
          : isPinned && !compact
          ? 'border-cyan-300/70'
          : 'border-slate-700/80'
      }`}
    >
      {/* Elemen Video LiveKit langsung (playsInline + autoPlay + muted untuk mencegah echo/autoplay block) */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        className={`zoom-video-el absolute inset-0 w-full h-full ${
          isScreenShare ? 'object-contain bg-slate-950' : 'object-cover'
        } ${shouldMirror ? '-scale-x-100' : ''} ${hasLiveVideo ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
      />

      {/* Avatar Zoom hanya tampil bila track video benar-benar mati / belum tersedia */}
      {!hasLiveVideo && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-b from-slate-900 via-blue-950/60 to-slate-950 p-3">
          <div
            className={`rounded-full bg-gradient-to-br from-sky-500/30 to-blue-700/50 border-2 flex items-center justify-center font-extrabold text-sky-100 shadow-lg ${
              isSpeaking ? 'border-sky-400 ring-4 ring-sky-400/25' : 'border-sky-300/40'
            } ${
              compact
                ? 'w-10 h-10 text-xs'
                : isMainStage
                ? 'w-24 h-24 sm:w-28 sm:h-28 text-2xl sm:text-3xl'
                : 'w-14 h-14 sm:w-16 sm:h-16 text-lg'
            }`}
          >
            {initials}
          </div>
          {!compact && (
            <p className="mt-2.5 text-[11px] sm:text-xs font-bold text-sky-200 tracking-wider uppercase truncate max-w-[85%]">
              {callsignText} {isLocal ? '(ANDA)' : ''}
            </p>
          )}
          {!compact && (
            <span className="mt-1 inline-flex items-center gap-1 text-[10px] text-slate-400 font-mono">
              <VideoOff className="w-3 h-3" />
              <span>KAMERA MATI</span>
            </span>
          )}
        </div>
      )}

      {/* Badge Pojok Kiri Atas */}
      <div className="pointer-events-none absolute top-2 left-2 z-20 flex flex-wrap items-center gap-1">
        {isScreenShare && (
          <span className="px-1.5 py-0.5 rounded-md bg-cyan-400/90 text-slate-950 font-mono font-bold text-[9px] uppercase flex items-center gap-1 shadow">
            <MonitorUp className="w-3 h-3" />
            <span>{compact ? 'SCREEN' : 'SHARE SCREEN'}</span>
          </span>
        )}
        {isSpeaking && !isScreenShare && (
          <span className="px-1.5 py-0.5 rounded-md bg-sky-400/90 text-slate-950 font-mono font-bold text-[9px] uppercase flex items-center gap-1 shadow">
            <Volume2 className="w-3 h-3" />
            <span>{compact ? 'LIVE' : 'SPEAKING'}</span>
          </span>
        )}
        {isPinned && !compact && (
          <span className="px-1.5 py-0.5 rounded-md bg-slate-950/75 border border-cyan-300/60 text-cyan-200 font-mono font-bold text-[9px] uppercase flex items-center gap-1">
            <Pin className="w-2.5 h-2.5" />
            <span>PIN</span>
          </span>
        )}
      </div>

      {/* Tombol Pin / Spotlight di Pojok Kanan Atas (untuk Zoom main stage) */}
      {onTogglePin && !compact && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onTogglePin();
          }}
          className="absolute top-2 right-2 z-20 min-h-[30px] min-w-[30px] px-2 py-1 rounded-lg bg-slate-950/65 hover:bg-slate-900/90 border border-sky-300/30 text-sky-100 text-[10px] font-bold flex items-center gap-1 backdrop-blur-sm cursor-pointer transition-opacity sm:opacity-80 sm:group-hover:opacity-100"
          title={isPinned ? 'Lepas Pin Video' : 'Pin Video ke Layar Utama'}
        >
          {isPinned ? <PinOff className="w-3 h-3 text-cyan-300" /> : <Pin className="w-3 h-3" />}
          <span className="hidden sm:inline">{isPinned ? 'UNPIN' : 'PIN'}</span>
        </button>
      )}

      {/* OVERLAY HUD TAKTIS & STATUS MIC (FORMAT ZOOM + GPS) */}
      <div
        className={`absolute z-20 bg-slate-950/65 backdrop-blur-sm text-white font-mono rounded-lg pointer-events-none flex items-center justify-between gap-1.5 border border-white/10 ${
          compact
            ? 'bottom-1 left-1 right-1 px-1.5 py-0.5 text-[9px]'
            : 'bottom-2 left-2 right-2 px-2 py-1 text-[9px] sm:text-[11px]'
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {!isMicEnabled && (
            <span className="inline-flex items-center justify-center p-0.5 rounded bg-red-600/90 text-white shrink-0">
              <MicOff className={compact ? 'w-2.5 h-2.5' : 'w-3 h-3'} />
            </span>
          )}
          <span className="truncate font-semibold tracking-tight">{overlayString}</span>
        </div>

        {!compact && targetParticipant && (
          <ParticipantContextIfNeeded participant={targetParticipant}>
            <ConnectionQualityIndicator className="!p-0 !bg-transparent shrink-0" />
          </ParticipantContextIfNeeded>
        )}
      </div>
    </div>
  );
}

/**
 * ============================================================================
 * HEADER HUD ATAS SAAT IN_CALL
 * ============================================================================
 */
function LiveKitHeaderHUD({
  roomName,
  participantName,
  localGps,
  onOpenQrModal,
  onShareVtcLink,
  shareLinkStatus,
  recordingState,
  voiceState,
  encryptionActive,
  onOpenEncryptionModal,
}) {
  const connectionState = useConnectionState();
  const participants = useParticipants();
  const { localParticipant, isScreenShareEnabled } = useLocalParticipant();

  const stateBadgeConfig = {
    [ConnectionState.Connected]: {
      label: 'WSS/SRTP AKTIF',
      badgeClass: 'border-emerald-400/60 bg-emerald-950/85 text-emerald-200',
      dotClass: 'bg-emerald-400',
      icon: Wifi,
    },
    [ConnectionState.Connecting]: {
      label: 'CONNECTING...',
      badgeClass: 'border-blue-400/50 bg-blue-950/80 text-blue-200',
      dotClass: 'bg-blue-400',
      icon: RefreshCw,
    },
    [ConnectionState.Reconnecting]: {
      label: 'RECONNECTING',
      badgeClass: 'border-amber-400/60 bg-amber-950/80 text-amber-200',
      dotClass: 'bg-amber-400',
      icon: AlertTriangle,
    },
    [ConnectionState.Disconnected]: {
      label: 'DISCONNECTED',
      badgeClass: 'border-red-400/60 bg-red-950/80 text-red-200',
      dotClass: 'bg-red-400',
      icon: WifiOff,
    },
  }[connectionState] || {
    label: String(connectionState).toUpperCase(),
    badgeClass: 'border-sky-300/40 bg-slate-900 text-sky-300',
    dotClass: 'bg-sky-300',
    icon: Wifi,
  };

  const StatusIcon = stateBadgeConfig.icon;

  return (
    <header className="shrink-0 bg-slate-900/95 border-b border-sky-300/30 px-2.5 sm:px-4 pb-2 pt-[calc(0.5rem+env(safe-area-inset-top))] flex flex-wrap items-center justify-between gap-2 z-30">
      <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1 basis-[240px]">
        <TacticalRadarLogo className="w-8 h-8 sm:w-9 sm:h-9 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <h1 className="text-sm sm:text-base md:text-lg font-extrabold tracking-wider text-sky-300 truncate">
              ZoomAU
            </h1>
            <TniAuLogo className="w-7 h-7 sm:w-8 sm:h-8 shrink-0" />

            {isScreenShareEnabled && (
              <span className="px-2 py-0.5 rounded bg-cyan-400/20 border border-cyan-300/60 text-[10px] font-bold text-cyan-300 tracking-wider uppercase shrink-0">
                PRESENTING
              </span>
            )}

            {encryptionActive && (
              <button
                type="button"
                onClick={onOpenEncryptionModal}
                className="px-2 py-0.5 rounded bg-emerald-950/90 border border-emerald-400/70 text-[10px] font-mono font-bold text-emerald-200 tracking-wider uppercase shrink-0 flex items-center gap-1 cursor-pointer hover:bg-emerald-900/80"
                title="Enkripsi sisi klien AES-256-GCM aktif untuk Chat Data Channel & file ekspor"
              >
                <ShieldCheck className="w-3 h-3 text-emerald-300 shrink-0" />
                <span>AES-256-GCM (DATA/FILE)</span>
              </button>
            )}

            {/* BADGE STATUS PEREKAMAN AUDIO RAPAT (HEMAT UKURAN FILE) */}
            {recordingState?.isRecording && (
              <span
                className="px-2 py-0.5 rounded bg-red-950/90 border border-red-500/80 text-[10px] font-mono font-bold text-red-200 tracking-wider uppercase shrink-0 animate-pulse flex items-center gap-1.5"
                title="Perekaman Audio Rapat Sedang Berjalan (Kompresi Ringan 28 kbps)"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-red-500 shadow-[0_0_6px_#ef4444]" />
                <span>REC {recordingState.durationText} ({recordingState.estimatedSizeText})</span>
              </span>
            )}

            {/* BADGE STATUS TRANSKRIPSI SUARA (VOICE-TO-TEXT id-ID) */}
            {voiceState?.isListening && (
              <span
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-cyan-950/90 border border-cyan-400/70 text-[10px] font-mono font-bold text-cyan-200 tracking-wider uppercase shrink-0"
                title="Transkripsi Suara Bahasa Indonesia (id-ID) Aktif"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-ping" />
                <span>VTT id-ID</span>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] sm:text-xs text-slate-300 mt-0.5">
            <span className="text-sky-300 font-semibold">ROOM: {roomName}</span>
            <span className="text-blue-400">·</span>
            <span className="text-cyan-300 font-semibold">CALLSIGN: {participantName}</span>
            {localGps?.available && localGps.latLngText && (
              <>
                <span className="text-blue-400 hidden md:inline">·</span>
                <span className="hidden md:inline-flex items-center gap-1 text-sky-200 font-mono text-[10px]">
                  <MapPin className="w-3 h-3 text-cyan-300 shrink-0" />
                  <span>{localGps.latLngText}</span>
                  {localGps.location && (
                    <span className="text-cyan-300">({localGps.location})</span>
                  )}
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
        <div
          className={`px-2 py-1 min-h-[40px] rounded-lg border text-[10px] font-bold tracking-wider uppercase flex items-center gap-1.5 ${stateBadgeConfig.badgeClass}`}
          title="Status transport media LiveKit Cloud (TLS/WSS & SRTP; bukan E2EE media)"
        >
          <span className={`w-2 h-2 rounded-full ${stateBadgeConfig.dotClass}`} />
          <StatusIcon className="w-3.5 h-3.5 shrink-0" />
          <span>{stateBadgeConfig.label}</span>
        </div>

        <div
          className="flex items-center gap-1.5 px-2.5 py-1 min-h-[40px] rounded-lg bg-blue-950/80 border border-sky-300/35 text-[11px] text-sky-200"
          title="Jumlah Peserta Aktif di Room (Kapasitas Mengikuti Paket LiveKit Cloud)"
        >
          <Users className="w-3.5 h-3.5 text-sky-300 shrink-0" />
          <span className="font-bold">{participants.length}</span>
          <span className="text-sky-300/80 text-[10px] hidden sm:inline">AKTIF</span>
        </div>

        {localParticipant && (
          <ParticipantContextIfNeeded participant={localParticipant}>
            <div
              className="hidden sm:flex items-center gap-1.5 px-2 py-1 min-h-[40px] rounded-lg bg-blue-950/80 border border-sky-300/30 text-xs"
              title="Kualitas Sinyal WebRTC Real-time Anda"
            >
              <ConnectionQualityIndicator className="!p-0 !bg-transparent" />
              <span className="hidden lg:inline text-[10px] font-semibold text-sky-300 uppercase">
                {localParticipant.connectionQuality === ConnectionQuality.Excellent
                  ? 'EXCELLENT'
                  : localParticipant.connectionQuality === ConnectionQuality.Good
                  ? 'GOOD'
                  : localParticipant.connectionQuality === ConnectionQuality.Poor
                  ? 'POOR'
                  : localParticipant.connectionQuality === ConnectionQuality.Lost
                  ? 'LOST'
                  : 'SIGNAL'}
              </span>
            </div>
          </ParticipantContextIfNeeded>
        )}

        <PWAInstallButton compact={true} />

        {onShareVtcLink && (
          <button
            type="button"
            onClick={onShareVtcLink}
            className="min-h-[40px] min-w-[40px] px-2.5 py-1 rounded-lg bg-cyan-400/15 hover:bg-cyan-400/25 border border-cyan-300/45 text-cyan-200 flex items-center justify-center gap-1.5 text-[10px] sm:text-xs font-bold transition-colors cursor-pointer"
            title="Bagikan Link Undangan VTC"
          >
            {shareLinkStatus ? (
              <>
                <Check className="w-3.5 h-3.5 text-cyan-300" />
                <span>{shareLinkStatus}</span>
              </>
            ) : (
              <>
                <Share2 className="w-3.5 h-3.5 text-cyan-300" />
                <span className="hidden sm:inline">SHARE</span>
              </>
            )}
          </button>
        )}

        <button
          type="button"
          onClick={onOpenQrModal}
          className="min-h-[40px] min-w-[40px] px-2.5 py-1 rounded-lg bg-sky-400/15 hover:bg-sky-400/25 border border-sky-300/40 text-sky-200 flex items-center justify-center gap-1.5 text-[10px] sm:text-xs font-bold transition-colors cursor-pointer"
          title="Tampilkan QR Undangan Deep Link"
        >
          <QrCode className="w-4 h-4 text-sky-300" />
          <span className="hidden sm:inline">QR</span>
        </button>
      </div>
    </header>
  );
}

/**
 * ============================================================================
 * DOKTRIN 4: MODAL FALLBACK UBAH NAMA DI TENGAH RAPAT
 * Digunakan jika `window.prompt` diblokir oleh kebijakan sandbox iframe browser
 * ============================================================================
 */
function RenamePromptModal({ isOpen, onClose, currentName, onConfirmRename }) {
  const [nameValue, setNameValue] = useState(currentName || '');

  useEffect(() => {
    if (isOpen) {
      setNameValue(currentName || '');
    }
  }, [isOpen, currentName]);

  if (!isOpen) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    const clean = nameValue.trim();
    if (!clean) return;
    onConfirmRename(clean);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-slate-900 border border-sky-300/50 rounded-2xl p-5 shadow-[0_0_40px_rgba(56,189,248,0.25)] space-y-4">
        <div className="flex items-center justify-between border-b border-sky-300/25 pb-2.5">
          <div className="flex items-center gap-2">
            <Edit3 className="w-4 h-4 text-cyan-300" />
            <div>
              <h3 className="text-xs sm:text-sm font-bold text-sky-300 tracking-wider uppercase">
                UBAH SANDI / NAMA PERSONEL
              </h3>
              <p className="text-[10px] text-cyan-300">
                UPDATE REAL-TIME KE SELURUH KLIEN
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-blue-950 border border-sky-300/30 text-sky-300 hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label
              htmlFor="rename-callsign-input"
              className="block text-xs font-bold uppercase tracking-wider text-sky-300 mb-1"
            >
              MASUKKAN CALLSIGN / NAMA BARU
            </label>
            <input
              id="rename-callsign-input"
              type="text"
              required
              autoFocus
              value={nameValue}
              onChange={(e) => setNameValue(e.target.value)}
              className="w-full px-3.5 py-2.5 text-sm font-bold tracking-wider bg-blue-950/85 border border-sky-300/50 rounded-lg text-sky-100 focus:outline-none focus:border-cyan-300"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="py-2.5 px-3 rounded-xl bg-blue-950 hover:bg-slate-800 text-sky-300 border border-sky-300/40 text-xs font-bold tracking-wider uppercase cursor-pointer"
            >
              BATAL
            </button>
            <button
              type="submit"
              disabled={!nameValue.trim()}
              className="py-2.5 px-3 rounded-xl bg-sky-400 hover:bg-sky-300 disabled:opacity-40 text-slate-950 font-bold text-xs tracking-wider uppercase cursor-pointer"
            >
              UBAH NAMA
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/**
 * ============================================================================
 * MODAL PENGATURAN PASSPHRASE ENKRIPSI AES-256-GCM (DATA CHANNEL & FILE)
 * Passphrase hanya disimpan di memori sesi (tidak di-hardcode di kode / APK)
 * ============================================================================
 */
function EncryptionPassphraseModal({
  isOpen,
  onClose,
  encryptionPassphrase,
  onSavePassphrase,
}) {
  const [draftPass, setDraftPass] = useState(encryptionPassphrase || '');
  const [showPass, setShowPass] = useState(false);
  const cryptoOk = isWebCryptoSupported();

  useEffect(() => {
    if (isOpen) {
      setDraftPass(encryptionPassphrase || '');
    }
  }, [isOpen, encryptionPassphrase]);

  if (!isOpen) return null;

  const handleSave = (e) => {
    e.preventDefault();
    onSavePassphrase(draftPass.trim());
    onClose();
  };

  const handleClear = () => {
    setDraftPass('');
    onSavePassphrase('');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-slate-900 border border-emerald-400/50 rounded-2xl p-5 shadow-[0_0_40px_rgba(16,185,129,0.2)] space-y-4 max-h-[90dvh] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-emerald-400/25 pb-2.5">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-emerald-300 shrink-0" />
            <div>
              <h3 className="text-xs sm:text-sm font-bold text-emerald-200 tracking-wider uppercase">
                ENKRIPSI DATA & FILE (AES-256-GCM)
              </h3>
              <p className="text-[10px] text-sky-300/90">
                WEB CRYPTO API · PASSPHRASE HANYA DI MEMORI SESI
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg bg-blue-950 border border-sky-300/30 text-sky-300 hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3 rounded-xl bg-blue-950/70 border border-sky-300/30 text-[11px] text-sky-100 leading-relaxed space-y-1.5">
          <p>
            <strong className="text-emerald-300">Jalur Media Suara/Video:</strong> diamankan oleh <span className="font-mono font-bold text-cyan-200">WSS/SRTP</span> bawaan LiveKit Cloud (bukan E2EE media).
          </p>
          <p>
            <strong className="text-emerald-300">AES-256-GCM (Opsional):</strong> mengenkripsi isi pesan chat Data Channel serta opsi unduhan terenkripsi (<span className="font-mono">.enc</span>) untuk rekaman audio dan transkripsi (<span className="font-mono">.txt</span>). Bagikan passphrase secara terpisah kepada peserta rapat yang berhak.
          </p>
        </div>

        {!cryptoOk && (
          <div className="p-3 rounded-xl bg-amber-950/60 border border-amber-400/50 text-xs text-amber-200 flex items-start gap-2">
            <ShieldAlert className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
            <span>Perangkat/browser ini tidak mendukung Web Crypto API (crypto.subtle). Gunakan Chrome/HTTPS.</span>
          </div>
        )}

        <form onSubmit={handleSave} className="space-y-3">
          <div>
            <label
              htmlFor="encryption-passphrase-input"
              className="block text-xs font-bold uppercase tracking-wider text-sky-300 mb-1"
            >
              Passphrase Ruang / Sesi
            </label>
            <div className="relative">
              <input
                id="encryption-passphrase-input"
                type={showPass ? 'text' : 'password'}
                value={draftPass}
                onChange={(e) => setDraftPass(e.target.value)}
                disabled={!cryptoOk}
                placeholder="Kosongkan untuk menonaktifkan AES-256-GCM"
                autoComplete="new-password"
                className="w-full pl-3.5 pr-11 py-2.5 min-h-[42px] text-sm font-mono bg-blue-950/85 border border-emerald-400/45 rounded-lg text-emerald-100 placeholder-slate-500 focus:outline-none focus:border-emerald-300"
              />
              <button
                type="button"
                onClick={() => setShowPass((p) => !p)}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-sky-300 hover:text-white cursor-pointer"
                title={showPass ? 'Sembunyikan' : 'Tampilkan'}
              >
                {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <p className="text-[10px] text-slate-400 mt-1">
              Kunci diturunkan via PBKDF2-SHA256 (120.000 iterasi) + salt & IV acak. Tidak disimpan di localStorage maupun kode aplikasi.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={handleClear}
              className="min-h-[42px] py-2 px-3 rounded-xl bg-blue-950 hover:bg-slate-800 text-sky-300 border border-sky-300/40 text-xs font-bold tracking-wider uppercase cursor-pointer flex items-center justify-center gap-1.5"
            >
              <Unlock className="w-3.5 h-3.5" />
              <span>NONAKTIFKAN</span>
            </button>
            <button
              type="submit"
              disabled={!cryptoOk}
              className="min-h-[42px] py-2 px-3 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-40 text-slate-950 font-bold text-xs tracking-wider uppercase cursor-pointer flex items-center justify-center gap-1.5"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>TERAPKAN</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/**
 * ============================================================================
 * KOMPONEN REAL-TIME CHAT PANEL (WEBRTC DATA CHANNEL + OPSIONAL AES-256-GCM)
 * ============================================================================
 */
function RealTimeChatOverlay({
  isOpen,
  onClose,
  localCallsign,
  onUnreadChange,
  encryptionPassphrase,
  onOpenEncryptionModal,
}) {
  const { chatMessages, send, isSending } = useChat();
  const [inputMessage, setInputMessage] = useState('');
  const [chatError, setChatError] = useState('');
  const [decryptedMap, setDecryptedMap] = useState({});
  const messagesEndRef = useRef(null);
  const lastSeenCountRef = useRef(0);
  const encryptionActive = Boolean(encryptionPassphrase && encryptionPassphrase.trim());

  useEffect(() => {
    if (isOpen) {
      lastSeenCountRef.current = chatMessages.length;
      onUnreadChange(0);
    } else {
      const unread = Math.max(0, chatMessages.length - lastSeenCountRef.current);
      onUnreadChange(unread);
    }
  }, [chatMessages.length, isOpen, onUnreadChange]);

  useEffect(() => {
    let cancelled = false;
    const decodeAll = async () => {
      const next = {};
      for (let i = 0; i < chatMessages.length; i += 1) {
        const msg = chatMessages[i];
        const key = msg.id || `${msg.timestamp}-${i}`;
        if (isEncryptedTextPayload(msg.message)) {
          next[key] = await decryptTextAesGcm(msg.message, encryptionPassphrase || '');
        }
      }
      if (!cancelled) {
        setDecryptedMap(next);
      }
    };
    decodeAll();
    return () => {
      cancelled = true;
    };
  }, [chatMessages, encryptionPassphrase]);

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [chatMessages.length, isOpen]);

  const handleSendMessage = async (e) => {
    e.preventDefault();
    const text = inputMessage.trim();
    if (!text || isSending) return;
    setChatError('');
    try {
      const outbound = encryptionActive
        ? await encryptTextAesGcm(text, encryptionPassphrase)
        : text;
      await send(outbound);
      setInputMessage('');
    } catch (err) {
      console.error('Gagal mengirim pesan chat Data Channel:', err);
      setChatError(err?.message || 'Gagal mengirim pesan chat.');
    }
  };

  if (!isOpen) return null;

  return (
    <aside className="absolute top-2 right-2 bottom-2 z-30 w-[calc(100%-1rem)] sm:w-88 md:w-96 bg-slate-900/95 backdrop-blur-md border border-sky-300/40 rounded-xl shadow-[0_0_35px_rgba(2,6,23,0.85)] flex flex-col overflow-hidden">
      <div className="shrink-0 px-3.5 py-2.5 bg-blue-950/90 border-b border-sky-300/30 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <MessageSquare className="w-4 h-4 text-sky-300 shrink-0" />
          <div className="min-w-0">
            <h3 className="text-xs sm:text-sm font-bold text-sky-300 tracking-wider uppercase truncate">
              CHAT KORESPONDENSI TAKTIS
            </h3>
            <p className={`text-[10px] font-mono truncate ${encryptionActive ? 'text-emerald-300' : 'text-amber-300/90'}`}>
              {encryptionActive
                ? 'AES-256-GCM (DATA) AKTIF'
                : 'WSS/TLS DATA CHANNEL (TANPA E2EE LOKAL)'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {onOpenEncryptionModal && (
            <button
              type="button"
              onClick={onOpenEncryptionModal}
              className={`min-h-[36px] min-w-[36px] p-1.5 rounded-lg border cursor-pointer flex items-center justify-center ${
                encryptionActive
                  ? 'bg-emerald-950/90 border-emerald-400/60 text-emerald-300'
                  : 'bg-slate-900 border-sky-300/30 text-sky-300 hover:bg-slate-800'
              }`}
              title="Atur Passphrase Enkripsi AES-256-GCM"
            >
              {encryptionActive ? <Lock className="w-4 h-4" /> : <Unlock className="w-4 h-4" />}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="min-h-[36px] min-w-[36px] p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-sky-300/30 text-sky-200 cursor-pointer flex items-center justify-center"
            title="Tutup Chat"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {chatError && (
        <div className="shrink-0 mx-3 mt-2 p-2 rounded-lg bg-red-950/80 border border-red-400/50 text-[11px] text-red-200">
          {chatError}
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-2.5">
        {chatMessages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4 text-slate-400">
            <MessageSquare className="w-8 h-8 text-sky-300/40 mb-2" />
            <p className="text-xs font-bold text-sky-200">
              Belum Ada Pesan Korespondensi
            </p>
            <p className="text-[11px] text-slate-400 mt-1">
              Kirim instruksi rapat secara real-time. Aktifkan passphrase AES-256-GCM untuk enkripsi isi pesan sebelum dikirim.
            </p>
          </div>
        ) : (
          chatMessages.map((msg, idx) => {
            const msgKey = msg.id || `${msg.timestamp}-${idx}`;
            const metaSender = parseParticipantMetadata(msg.from);
            const sender =
              metaSender?.callsign || msg.from?.name || msg.from?.identity || 'PERSONEL';
            const isSelf =
              msg.from?.isLocal ||
              sender.toUpperCase() === String(localCallsign).toUpperCase();
            const timeStr = new Date(msg.timestamp).toLocaleTimeString('id-ID', {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            });
            const isEnc = isEncryptedTextPayload(msg.message);
            const dec = decryptedMap[msgKey];

            return (
              <div
                key={msgKey}
                className={`flex flex-col ${isSelf ? 'items-end' : 'items-start'}`}
              >
                <div className="flex items-center gap-1.5 mb-1 px-1">
                  <span className="text-[10px] font-bold tracking-wider uppercase text-sky-300">
                    {isSelf ? `${sender} (ANDA)` : sender}
                  </span>
                  {isEnc && (
                    <Lock
                      className={`w-2.5 h-2.5 ${dec?.ok ? 'text-emerald-300' : 'text-amber-300'}`}
                      title="Pesan AES-256-GCM"
                    />
                  )}
                  <span className="text-[9px] text-slate-400">{timeStr}</span>
                </div>
                <div
                  className={`max-w-[85%] rounded-xl px-3 py-2 text-xs leading-relaxed break-words ${
                    isEnc && !dec?.ok
                      ? 'bg-amber-950/60 border border-amber-400/50 text-amber-200 italic'
                      : isSelf
                      ? 'bg-sky-400/20 border border-sky-300/50 text-sky-100'
                      : 'bg-blue-950/90 border border-blue-400/35 text-slate-100'
                  }`}
                >
                  {isEnc
                    ? dec?.ok
                      ? dec.text
                      : dec?.error || 'Membuka pesan terenkripsi AES-256-GCM...'
                    : msg.message}
                </div>
              </div>
            );
          })
        )}
        <div ref={messagesEndRef} />
      </div>

      <form
        onSubmit={handleSendMessage}
        className="shrink-0 p-2.5 bg-blue-950/90 border-t border-sky-300/30 flex items-center gap-2"
      >
        <input
          type="text"
          value={inputMessage}
          onChange={(e) => setInputMessage(e.target.value)}
          placeholder={
            encryptionActive
              ? 'Ketik pesan (terenkripsi AES-256-GCM)...'
              : 'Ketik pesan rapat koordinasi...'
          }
          className="flex-1 min-h-[42px] px-3 py-2 rounded-lg bg-slate-900 border border-sky-300/40 text-xs text-sky-100 placeholder-slate-400 focus:outline-none focus:border-cyan-300"
        />
        <button
          type="submit"
          disabled={!inputMessage.trim() || isSending}
          className="min-h-[42px] px-3.5 py-2 rounded-lg bg-sky-400 hover:bg-sky-300 disabled:opacity-40 text-slate-950 font-bold text-xs tracking-wider uppercase flex items-center gap-1.5 transition-colors cursor-pointer shrink-0"
        >
          <Send className="w-3.5 h-3.5" />
          <span>KIRIM</span>
        </button>
      </form>
    </aside>
  );
}

/**
 * ============================================================================
 * MODAL DAFTAR PERSONEL AKTIF & TELEMETRI GPS
 * ============================================================================
 */
function RealTimeParticipantsModal({
  isOpen,
  onClose,
  roomName,
  localGps,
  localCallsign,
  onPinParticipant,
}) {
  const participants = useParticipants();
  const [searchQuery, setSearchQuery] = useState('');
  const [listPage, setListPage] = useState(0);

  const filteredParticipants = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const sorted = [...participants].sort((a, b) => {
      if (a.isScreenShareEnabled !== b.isScreenShareEnabled) return a.isScreenShareEnabled ? -1 : 1;
      if (a.isSpeaking !== b.isSpeaking) return a.isSpeaking ? -1 : 1;
      const nameA = String(parseParticipantMetadata(a)?.callsign || a.name || a.identity);
      const nameB = String(parseParticipantMetadata(b)?.callsign || b.name || b.identity);
      return nameA.localeCompare(nameB);
    });
    if (!q) return sorted;
    return sorted.filter((p) => {
      const meta = parseParticipantMetadata(p);
      const hay = `${meta?.callsign || ''} ${p.name || ''} ${p.identity || ''} ${meta?.location || ''}`.toLowerCase();
      return hay.includes(q);
    });
  }, [participants, searchQuery]);

  const totalListPages = Math.max(1, Math.ceil(filteredParticipants.length / PARTICIPANTS_PER_PAGE));

  useEffect(() => {
    if (listPage >= totalListPages) {
      setListPage(Math.max(0, totalListPages - 1));
    }
  }, [listPage, totalListPages]);

  const pageItems = useMemo(() => {
    const start = listPage * PARTICIPANTS_PER_PAGE;
    return filteredParticipants.slice(start, start + PARTICIPANTS_PER_PAGE);
  }, [filteredParticipants, listPage]);

  if (!isOpen) return null;

  const rangeStart = filteredParticipants.length === 0 ? 0 : listPage * PARTICIPANTS_PER_PAGE + 1;
  const rangeEnd = Math.min(filteredParticipants.length, (listPage + 1) * PARTICIPANTS_PER_PAGE);

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4">
      <div className="w-full max-w-lg max-h-[86dvh] bg-slate-900 border border-sky-300/45 rounded-xl shadow-[0_0_40px_rgba(56,189,248,0.25)] flex flex-col overflow-hidden">
        <div className="shrink-0 px-4 py-3 bg-blue-950/90 border-b border-sky-300/30 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-xs sm:text-sm font-bold text-sky-300 tracking-wider uppercase truncate">
              DAFTAR PESERTA & GPS ({participants.length})
            </h3>
            <p className="text-[10px] text-cyan-300/80 truncate">
              ROOM: {roomName} · HAL {listPage + 1}/{totalListPages} ({rangeStart}-{rangeEnd})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] min-w-[40px] p-1.5 rounded-lg bg-slate-900 border border-sky-300/30 text-sky-200 hover:bg-slate-800 cursor-pointer flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="shrink-0 px-3.5 py-2.5 bg-slate-950/60 border-b border-sky-300/20 flex flex-col gap-2">
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setListPage(0);
            }}
            placeholder="Cari callsign / nama / lokasi..."
            className="w-full min-h-[40px] px-3 py-1.5 rounded-lg bg-slate-900 border border-sky-300/35 text-xs text-sky-100 placeholder-slate-400 focus:outline-none focus:border-cyan-300"
          />
          {totalListPages > 1 && (
            <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
              <button
                type="button"
                disabled={listPage === 0}
                onClick={() => setListPage((p) => Math.max(0, p - 1))}
                className="min-h-[36px] px-2.5 py-1 rounded-lg bg-blue-950 border border-sky-300/35 text-sky-200 disabled:opacity-35 cursor-pointer flex items-center gap-1"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Hal Sebelum</span>
              </button>
              <span className="text-cyan-300 font-bold">
                HAL {listPage + 1}/{totalListPages} ({rangeStart}–{rangeEnd})
              </span>
              <button
                type="button"
                disabled={listPage >= totalListPages - 1}
                onClick={() => setListPage((p) => Math.min(totalListPages - 1, p + 1))}
                className="min-h-[36px] px-2.5 py-1 rounded-lg bg-blue-950 border border-sky-300/35 text-sky-200 disabled:opacity-35 cursor-pointer flex items-center gap-1"
              >
                <span>Hal Berikut</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-2.5">
          {pageItems.map((p) => {
            const meta = parseParticipantMetadata(p);
            const latLngCoord = p.isLocal
              ? localGps?.latLngText || meta?.latLng
              : meta?.latLng ||
                (typeof meta?.lat === 'number' && typeof meta?.lng === 'number'
                  ? `${Number(meta.lat).toFixed(5)},${Number(meta.lng).toFixed(5)}`
                  : '');
            const regionText = p.isLocal
              ? localGps?.location || meta?.location
              : meta?.location || meta?.region;
            const displayCallsign =
              meta?.callsign || p.name || (p.isLocal ? localCallsign : '') || p.identity;

            return (
              <ParticipantContextIfNeeded key={p.identity} participant={p}>
                <div className="flex items-start justify-between gap-2.5 px-3 py-2.5 rounded-lg bg-blue-950/60 border border-sky-300/30">
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    <UserCheck className="w-4 h-4 text-sky-300 shrink-0 mt-0.5" />
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-xs font-bold text-sky-100 truncate">
                        {displayCallsign} {p.isLocal ? '(ANDA)' : ''}
                      </p>
                      <p className="text-[10px] text-cyan-300/80 flex flex-wrap items-center gap-1.5">
                        <span>
                          {p.isScreenShareEnabled
                            ? 'SHARE SCREEN'
                            : p.isSpeaking
                            ? 'ACTIVE SPEAKER'
                            : p.isCameraEnabled
                            ? 'ON-CAM'
                            : 'KAMERA MATI'}
                        </span>
                        {!p.isMicrophoneEnabled && (
                          <span className="text-red-300 font-bold">· MIC MUTE</span>
                        )}
                      </p>

                      {latLngCoord ? (
                        <div className="pt-1 text-[10px] font-mono text-sky-200 space-y-0.5">
                          <div className="flex items-center gap-1 text-cyan-300 font-bold">
                            <MapPin className="w-3 h-3 shrink-0" />
                            <span>{latLngCoord}</span>
                          </div>
                          {regionText && (
                            <div className="text-sky-300/90 pl-4">{regionText}</div>
                          )}
                        </div>
                      ) : (
                        <p className="text-[10px] text-slate-400 italic pt-0.5">
                          GPS Standby / belum diizinkan
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {onPinParticipant && (
                      <button
                        type="button"
                        onClick={() => {
                          onPinParticipant(p.identity);
                          onClose();
                        }}
                        className="min-h-[36px] px-2 py-1 rounded-lg bg-slate-900 hover:bg-sky-900 border border-cyan-300/40 text-cyan-200 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                        title="Tampilkan / Pin Peserta ke Layar Utama"
                      >
                        <Pin className="w-3 h-3" />
                        <span>PIN</span>
                      </button>
                    )}
                    <div className="flex items-center gap-1 px-1.5 py-1 rounded bg-slate-900 border border-sky-300/30">
                      <ConnectionQualityIndicator />
                    </div>
                  </div>
                </div>
              </ParticipantContextIfNeeded>
            );
          })}
          {pageItems.length === 0 && (
            <p className="text-center text-xs text-slate-400 py-8">
              Tidak ada peserta yang cocok dengan pencarian.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * ============================================================================
 * HOOK PEREKAM AUDIO RAPAT DENGAN UKURAN PALING KECIL
 * - Merekam HANYA audio rapat (microphone lokal + audio peserta WebRTC LiveKit)
 * - Menggunakan MediaRecorder khusus audio dengan bitrate rendah (28 kbps)
 * - Bebas dari kamera / video layar (video: false)
 * - Menyimpan berkas audio (.webm / .m4a / .ogg)
 * ============================================================================
 */
function useMeetingAudioRecorder({ roomName, room }) {
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [recordedData, setRecordedData] = useState(null);
  const [showResultModal, setShowResultModal] = useState(false);
  const [recorderError, setRecorderError] = useState(null);
  const [micActive, setMicActive] = useState(false);

  const mediaRecorderRef = useRef(null);
  const audioContextRef = useRef(null);
  const localMicStreamRef = useRef(null);
  const chunksRef = useRef([]);
  const timerIntervalRef = useRef(null);
  const startTimeRef = useRef(0);

  const isSupported =
    typeof window !== 'undefined' &&
    typeof MediaRecorder !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia);

  const getSupportedAudioMimeType = () => {
    if (typeof MediaRecorder === 'undefined') return { mime: '', ext: 'webm' };
    const candidates = [
      { mime: 'audio/webm;codecs=opus', ext: 'webm' },
      { mime: 'audio/webm', ext: 'webm' },
      { mime: 'audio/ogg;codecs=opus', ext: 'ogg' },
      { mime: 'audio/ogg', ext: 'ogg' },
      { mime: 'audio/mp4;codecs=mp4a.40.2', ext: 'm4a' },
      { mime: 'audio/mp4', ext: 'm4a' },
      { mime: 'audio/aac', ext: 'aac' },
    ];
    for (const c of candidates) {
      if (MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(c.mime)) {
        return c;
      }
    }
    return { mime: '', ext: 'webm' };
  };

  const startRecording = useCallback(async () => {
    setRecorderError(null);

    if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined') {
      setRecorderError(
        'Perangkat atau browser Anda tidak mendukung perekaman audio MediaRecorder.'
      );
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setRecorderError(
        'Perangkat atau browser tidak mendukung akses mikrofon getUserMedia.'
      );
      return;
    }

    try {
      // 1. Ambil stream audio mikrofon lokal (TIDAK menyalakan kamera: video false)
      let micStream = null;
      try {
        micStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false, // JAMINAN: Kinerja khusus audio tanpa kamera
        });
        localMicStreamRef.current = micStream;
        setMicActive(true);
      } catch (micErr) {
        setMicActive(false);
        if (
          micErr.name === 'NotAllowedError' ||
          micErr.name === 'PermissionDeniedError' ||
          micErr.message?.includes('Permission denied')
        ) {
          setRecorderError(
            'Izin mikrofon ditolak oleh browser/sistem. Harap izinkan akses mikrofon di pengaturan browser untuk merekam audio rapat.'
          );
          return;
        } else if (micErr.name === 'NotFoundError' || micErr.name === 'DevicesNotFoundError') {
          setRecorderError(
            'Perangkat mikrofon tidak ditemukan di sistem Anda.'
          );
          return;
        }
        throw micErr;
      }

      // 2. Gabungkan stream mikrofon lokal & track audio peserta rapat (LiveKit WebRTC)
      let recordStream = micStream;
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) {
          const audioCtx = new AudioCtx();
          audioContextRef.current = audioCtx;
          const dest = audioCtx.createMediaStreamDestination();

          // Hubungkan mikrofon lokal
          const micSource = audioCtx.createMediaStreamSource(micStream);
          micSource.connect(dest);

          // Hubungkan audio track dari remote participants LiveKit jika tersedia
          if (room?.remoteParticipants) {
            room.remoteParticipants.forEach((p) => {
              p.audioTrackPublications?.forEach((pub) => {
                if (pub.track?.mediaStreamTrack) {
                  try {
                    const remoteStream = new MediaStream([pub.track.mediaStreamTrack]);
                    const remoteSource = audioCtx.createMediaStreamSource(remoteStream);
                    remoteSource.connect(dest);
                  } catch (trackMixErr) {
                    console.warn('Gagal mem-mix audio remote peserta:', trackMixErr);
                  }
                }
              });
            });
          }

          if (dest.stream?.getAudioTracks().length > 0) {
            recordStream = dest.stream;
          }
        }
      } catch (mixErr) {
        console.warn('Web Audio API mix gagal, menggunakan mic stream langsung:', mixErr);
        recordStream = micStream;
      }

      chunksRef.current = [];
      const selectedType = getSupportedAudioMimeType();

      // Bitrate rendah khusus audio: 28000 bps (sangat hemat ukuran file!)
      const recorderOptions = {
        audioBitsPerSecond: 28000,
      };
      if (selectedType.mime) {
        recorderOptions.mimeType = selectedType.mime;
      }

      const recorder = new MediaRecorder(recordStream, recorderOptions);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          chunksRef.current.push(e.data);
        }
      };

      recorder.onstop = () => {
        clearInterval(timerIntervalRef.current);
        const mime = selectedType.mime || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: mime });
        const url = URL.createObjectURL(blob);

        const totalBytes = blob.size;
        let sizeText = `${(totalBytes / 1024).toFixed(1)} KB`;
        if (totalBytes >= 1024 * 1024) {
          sizeText = `${(totalBytes / (1024 * 1024)).toFixed(2)} MB`;
        }

        const durationSeconds = Math.max(1, Math.floor((Date.now() - startTimeRef.current) / 1000));
        const mins = String(Math.floor(durationSeconds / 60)).padStart(2, '0');
        const secs = String(durationSeconds % 60).padStart(2, '0');
        const durationText = `${mins}:${secs}`;

        const dateTag = new Date().toISOString().replace(/[-:T.]/g, '').slice(0, 14);
        const ext = selectedType.ext || 'webm';
        const fileName = `ZoomAU_AUDIO_${roomName || 'RAPAT'}_${dateTag}.${ext}`;

        setRecordedData({
          blob,
          url,
          sizeText,
          fileName,
          durationText,
          mimeType: mime,
          ext,
          recordedAt: new Date().toLocaleString('id-ID'),
        });
        setShowResultModal(true);
        setIsRecording(false);
        setMicActive(false);

        // Hentikan micStream tracks
        if (localMicStreamRef.current) {
          localMicStreamRef.current.getTracks().forEach((t) => t.stop());
          localMicStreamRef.current = null;
        }

        // Tutup audio context
        if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
          try {
            audioContextRef.current.close();
          } catch {}
          audioContextRef.current = null;
        }
      };

      recorder.start(1000);
      startTimeRef.current = Date.now();
      setIsRecording(true);
      setRecordingSeconds(0);

      timerIntervalRef.current = setInterval(() => {
        setRecordingSeconds((prev) => prev + 1);
      }, 1000);
    } catch (err) {
      console.error('Perekaman audio rapat gagal dimulai:', err);
      setRecorderError(
        err.message || 'Gagal memulai perekaman audio rapat. Pastikan izin mikrofon telah diberikan.'
      );
      setIsRecording(false);
      setMicActive(false);
    }
  }, [roomName, room]);

  const stopRecording = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch (err) {
        console.warn('Gagal menghentikan mediaRecorder audio:', err);
      }
    }
    clearInterval(timerIntervalRef.current);
    setIsRecording(false);
  }, []);

  const dismissResultModal = useCallback(() => {
    setShowResultModal(false);
  }, []);

  useEffect(() => {
    return () => {
      clearInterval(timerIntervalRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {}
      }
      if (localMicStreamRef.current) {
        localMicStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
        try {
          audioContextRef.current.close();
        } catch {}
      }
    };
  }, []);

  const formattedMins = String(Math.floor(recordingSeconds / 60)).padStart(2, '0');
  const formattedSecs = String(recordingSeconds % 60).padStart(2, '0');
  const durationText = `${formattedMins}:${formattedSecs}`;

  // Estimasi ukuran file saat audio berjalan (~3.5 KB/detik pada bitrate 28 kbps)
  const estBytes = recordingSeconds * 3500;
  let estimatedSizeText = `${(estBytes / 1024).toFixed(0)} KB`;
  if (estBytes >= 1024 * 1024) {
    estimatedSizeText = `${(estBytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  return {
    isSupported,
    isRecording,
    recordingSeconds,
    durationText,
    estimatedSizeText,
    recordedData,
    showResultModal,
    recorderError,
    setRecorderError,
    micActive,
    startRecording,
    stopRecording,
    dismissResultModal,
  };
}

/**
 * ============================================================================
 * HOOK VOICE-TO-TEXT TRANSKRIPSI UCAPAN REAL-TIME BAHASA INDONESIA (id-ID)
 * (Timestamp, format taktis, salin clipboard, dan unduh berkas .txt)
 * ============================================================================
 */
function useVoiceToText({ localCallsign, roomName }) {
  const [isSupported, setIsSupported] = useState(true);
  const [isListening, setIsListening] = useState(false);
  const [interimText, setInterimText] = useState('');
  const [transcriptList, setTranscriptList] = useState([]);
  const [copyStatus, setCopyStatus] = useState('');
  const [speechError, setSpeechError] = useState(null);

  const recognitionRef = useRef(null);
  const shouldListenRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const SpeechRecognition =
      window.SpeechRecognition || window.webkitSpeechRecognition;

    if (!SpeechRecognition) {
      setIsSupported(false);
      return;
    }

    try {
      const recognition = new SpeechRecognition();
      recognition.lang = 'id-ID';
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        setIsListening(true);
        setSpeechError(null);
      };

      recognition.onerror = (event) => {
        if (event.error === 'no-speech' || event.error === 'aborted') {
          return;
        }

        console.warn('Web Speech API error:', event.error);
        if (event.error === 'not-allowed') {
          setSpeechError(
            'Izin mikrofon untuk transkripsi suara ditolak di browser. Mohon izinkan mikrofon.'
          );
          shouldListenRef.current = false;
          setIsListening(false);
        } else if (event.error === 'network') {
          setSpeechError('Koneksi layanan transkripsi terputus. Mencoba menghubungkan kembali...');
        } else {
          setSpeechError(`Kendala pengenalan suara: ${event.error}`);
        }
      };

      recognition.onresult = (event) => {
        let currentInterim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const item = event.results[i];
          const text = item[0]?.transcript || '';
          if (item.isFinal) {
            const cleanText = text.trim();
            if (cleanText) {
              const now = new Date();
              const timeStr = now.toLocaleTimeString('id-ID', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              });
              setTranscriptList((prev) => [
                ...prev,
                {
                  id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                  timestamp: timeStr,
                  speaker: localCallsign || 'PERSONEL',
                  text: cleanText,
                },
              ]);
            }
          } else {
            currentInterim += text;
          }
        }
        setInterimText(currentInterim);
      };

      recognition.onend = () => {
        if (shouldListenRef.current) {
          try {
            recognition.start();
          } catch {
            setIsListening(false);
          }
        } else {
          setIsListening(false);
          setInterimText('');
        }
      };

      recognitionRef.current = recognition;
    } catch (err) {
      console.warn('SpeechRecognition init failed:', err);
      setIsSupported(false);
    }

    return () => {
      shouldListenRef.current = false;
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {}
      }
    };
  }, [localCallsign]);

  const startListening = useCallback(() => {
    setSpeechError(null);
    if (!isSupported || !recognitionRef.current) {
      setSpeechError(
        'Browser atau perangkat ini belum mendukung Web Speech API bawaan. Disarankan menggunakan Google Chrome atau Microsoft Edge.'
      );
      return;
    }
    shouldListenRef.current = true;
    try {
      recognitionRef.current.start();
      setIsListening(true);
    } catch {
      setIsListening(true);
    }
  }, [isSupported]);

  const stopListening = useCallback(() => {
    shouldListenRef.current = false;
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {}
    }
    setIsListening(false);
    setInterimText('');
  }, []);

  const toggleListening = useCallback(() => {
    if (isListening) {
      stopListening();
    } else {
      startListening();
    }
  }, [isListening, startListening, stopListening]);

  const getFormattedTranscript = useCallback(() => {
    const timestampStr = new Date().toLocaleString('id-ID');
    const header = [
      '================================================================',
      'ZoomAU — TRANSKRIP RAPAT ELEKTRONIK',
      `RUANG RAPAT    : ${roomName || 'OPERASI'}`,
      `WAKTU EXPORT   : ${timestampStr}`,
      `TOTAL REKAMAN  : ${transcriptList.length} entri ucapan`,
      'BAHASA         : Bahasa Indonesia (id-ID)',
      '================================================================',
      '',
    ].join('\n');

    const body = transcriptList
      .map((item) => `[${item.timestamp}] ${item.speaker}: ${item.text}`)
      .join('\n');

    return `${header}${body}\n\n================================================================\nKLASIFIKASI: TERTUTUP - ZoomAU\n`;
  }, [roomName, transcriptList]);

  const handleCopyTranscript = useCallback(async () => {
    if (transcriptList.length === 0) return;
    const text = getFormattedTranscript();
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setCopyStatus('TERSALIN!');
      setTimeout(() => setCopyStatus(''), 2500);
    } catch (err) {
      console.error('Gagal menyalin transkrip:', err);
    }
  }, [transcriptList.length, getFormattedTranscript]);

  const handleDownloadTranscript = useCallback(() => {
    if (transcriptList.length === 0) return;
    const text = getFormattedTranscript();
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const dateTag = new Date().toISOString().replace(/[-:T.]/g, '').slice(0, 14);
    const filename = `TRANSKRIP_ZoomAU_${roomName || 'RAPAT'}_${dateTag}.txt`;

    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [transcriptList.length, getFormattedTranscript, roomName]);

  const clearTranscript = useCallback(() => {
    setTranscriptList([]);
    setInterimText('');
  }, []);

  return {
    isSupported,
    isListening,
    interimText,
    transcriptList,
    copyStatus,
    speechError,
    setSpeechError,
    startListening,
    stopListening,
    toggleListening,
    handleCopyTranscript,
    handleDownloadTranscript,
    getFormattedTranscript,
    clearTranscript,
  };
}

/**
 * ============================================================================
 * MODAL HASIL REKAMAN AUDIO RAPAT & SIMPAN/UNDUH (HEMAT UKURAN)
 * ============================================================================
 */
function AudioRecordingResultModal({
  isOpen,
  onClose,
  recordedData,
  encryptionPassphrase,
  onOpenEncryptionModal,
}) {
  const [encrypting, setEncrypting] = useState(false);
  const [encError, setEncError] = useState('');
  const encryptionActive = Boolean(encryptionPassphrase && encryptionPassphrase.trim());

  if (!isOpen || !recordedData) return null;

  const handleDownload = () => {
    if (!recordedData.url) return;
    const a = document.createElement('a');
    a.href = recordedData.url;
    a.download = recordedData.fileName || 'ZoomAU_AUDIO_REKAMAN.webm';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleDownloadEncrypted = async () => {
    if (!recordedData.blob || !encryptionActive) return;
    setEncrypting(true);
    setEncError('');
    try {
      const baseName = recordedData.fileName || 'ZoomAU_AUDIO_REKAMAN.webm';
      const encBlob = await encryptBlobToEncBlob(
        recordedData.blob,
        encryptionPassphrase,
        baseName
      );
      triggerBlobDownload(encBlob, `${baseName}.enc`);
    } catch (err) {
      setEncError(err?.message || 'Gagal mengenkripsi berkas audio.');
    } finally {
      setEncrypting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-slate-900 border border-sky-300/50 rounded-2xl p-5 shadow-[0_0_40px_rgba(56,189,248,0.25)] space-y-4">
        <div className="flex items-center justify-between border-b border-sky-300/25 pb-2.5">
          <div className="flex items-center gap-2">
            <div className="p-2 rounded-lg bg-emerald-950/80 border border-emerald-400/50 text-emerald-300">
              <Mic className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-xs sm:text-sm font-bold text-sky-300 tracking-wider uppercase">
                REKAMAN AUDIO SELESAI
              </h3>
              <p className="text-[10px] text-cyan-300 font-mono">
                REKAM AUDIO · HEMAT UKURAN · {recordedData.sizeText}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg bg-blue-950 border border-sky-300/30 text-sky-300 hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Audio Player Preview */}
        <div className="p-4 rounded-xl bg-blue-950/60 border border-sky-300/30 space-y-2">
          <div className="flex items-center justify-between text-xs text-sky-200">
            <span className="flex items-center gap-1.5 font-bold">
              <Volume2 className="w-4 h-4 text-cyan-300" />
              <span>Dengarkan Hasil Rekaman Audio</span>
            </span>
            <span className="font-mono text-cyan-300 font-bold">{recordedData.durationText}</span>
          </div>
          <audio
            src={recordedData.url}
            controls
            className="w-full accent-cyan-400 rounded-lg"
          />
        </div>

        {/* Info Grid */}
        <div className="grid grid-cols-3 gap-2 text-xs">
          <div className="bg-blue-950/70 border border-sky-300/25 p-2 rounded-lg text-center">
            <div className="text-[10px] text-sky-300/80 uppercase font-semibold">DURASI</div>
            <div className="font-mono font-bold text-sky-100 mt-0.5">{recordedData.durationText}</div>
          </div>
          <div className="bg-blue-950/70 border border-sky-300/25 p-2 rounded-lg text-center">
            <div className="text-[10px] text-cyan-300/80 uppercase font-semibold">UKURAN FILE</div>
            <div className="font-mono font-bold text-cyan-200 mt-0.5">{recordedData.sizeText}</div>
          </div>
          <div className="bg-blue-950/70 border border-sky-300/25 p-2 rounded-lg text-center">
            <div className="text-[10px] text-sky-300/80 uppercase font-semibold">BITRATE</div>
            <div className="font-mono font-bold text-emerald-300 mt-0.5">28 kbps</div>
          </div>
        </div>

        <div className="text-[11px] text-sky-300/80 font-mono bg-slate-950/60 p-2.5 rounded-lg border border-sky-300/20 truncate">
          Berkas: <span className="text-cyan-300">{recordedData.fileName}</span>
        </div>

        {encError && (
          <div className="p-2.5 rounded-lg bg-red-950/70 border border-red-400/50 text-xs text-red-200">
            {encError}
          </div>
        )}

        <div className="flex flex-col gap-2 pt-1">
          {encryptionActive ? (
            <button
              type="button"
              disabled={encrypting}
              onClick={handleDownloadEncrypted}
              className="w-full min-h-[44px] py-2.5 px-3 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-50 text-slate-950 font-bold text-xs tracking-wider uppercase flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Lock className="w-4 h-4" />
              <span>{encrypting ? 'MENGENKRIPSI...' : 'SIMPAN TERENKRIPSI (.ENC · AES-256-GCM)'}</span>
            </button>
          ) : (
            onOpenEncryptionModal && (
              <button
                type="button"
                onClick={onOpenEncryptionModal}
                className="w-full min-h-[40px] py-2 px-3 rounded-xl bg-emerald-950/50 hover:bg-emerald-900/60 text-emerald-300 border border-emerald-400/40 font-bold text-[11px] tracking-wider uppercase flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>AKTIFKAN PASSPHRASE UNTUK SIMPAN .ENC</span>
              </button>
            )
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] py-2.5 px-3 rounded-xl bg-blue-950 hover:bg-slate-800 text-sky-300 border border-sky-300/40 text-xs font-bold tracking-wider uppercase cursor-pointer"
            >
              TUTUP
            </button>
            <button
              type="button"
              onClick={handleDownload}
              className="min-h-[42px] py-2.5 px-3 rounded-xl bg-cyan-400 hover:bg-cyan-300 text-slate-950 font-bold text-xs tracking-wider uppercase flex items-center justify-center gap-1.5 cursor-pointer shadow-[0_0_15px_rgba(34,211,238,0.4)]"
            >
              <Download className="w-4 h-4" />
              <span>SIMPAN AUDIO</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * ============================================================================
 * MODAL PERINGATAN KENDALA REKAM AUDIO / IZIN MIKROFON DITOLAK
 * ============================================================================
 */
function AudioRecorderErrorModal({ isOpen, onClose, errorMessage }) {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-slate-900 border border-amber-400/50 rounded-2xl p-5 shadow-[0_0_35px_rgba(245,158,11,0.25)] space-y-4">
        <div className="flex items-center gap-2.5 border-b border-amber-400/25 pb-2.5">
          <AlertCircle className="w-5 h-5 text-amber-400 shrink-0" />
          <div>
            <h3 className="text-xs sm:text-sm font-bold text-amber-300 tracking-wider uppercase">
              KENDALA REKAM AUDIO RAPAT
            </h3>
            <p className="text-[10px] text-amber-200/80">IZIN MIKROFON / MEDIARECORDER</p>
          </div>
        </div>

        <div className="p-3 bg-amber-950/40 border border-amber-400/30 rounded-xl text-xs text-amber-100 leading-relaxed space-y-2">
          <p>{errorMessage}</p>
          <p className="text-[11px] text-amber-300/90 font-mono">
            Pastikan Anda telah memberikan izin mikrofon pada ikon gembok/izin di address bar browser agar perekaman audio dapat berjalan.
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="w-full py-2.5 px-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs tracking-wider uppercase cursor-pointer"
        >
          SAYA PAHAM
        </button>
      </div>
    </div>
  );
}

/**
 * ============================================================================
 * DRAWER / MODAL TRANSKRIPSI VOICE-TO-TEXT (BAHASA INDONESIA id-ID)
 * ============================================================================
 */
function VoiceToTextDrawer({
  isOpen,
  onClose,
  voiceState,
  roomName,
  encryptionPassphrase,
  onOpenEncryptionModal,
}) {
  const messagesEndRef = useRef(null);
  const [encryptingTxt, setEncryptingTxt] = useState(false);
  const encryptionActive = Boolean(encryptionPassphrase && encryptionPassphrase.trim());

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [voiceState?.transcriptList?.length, voiceState?.interimText, isOpen]);

  const handleDownloadEncryptedTxt = async () => {
    if (!voiceState || voiceState.transcriptList.length === 0 || !encryptionActive) return;
    setEncryptingTxt(true);
    try {
      const text = voiceState.getFormattedTranscript();
      const dateTag = new Date().toISOString().replace(/[-:T.]/g, '').slice(0, 14);
      const baseName = `TRANSKRIP_ZoomAU_${roomName || 'RAPAT'}_${dateTag}.txt`;
      const encBlob = await encryptTextToEncBlob(text, encryptionPassphrase, baseName);
      triggerBlobDownload(encBlob, `${baseName}.enc`);
    } catch (err) {
      voiceState.setSpeechError?.(err?.message || 'Gagal mengenkripsi transkrip.');
    } finally {
      setEncryptingTxt(false);
    }
  };

  if (!isOpen) return null;

  return (
    <aside className="absolute top-2 right-2 bottom-2 z-30 w-[calc(100%-1rem)] sm:w-96 md:w-[420px] bg-slate-900/95 backdrop-blur-md border border-cyan-300/40 rounded-xl shadow-[0_0_35px_rgba(2,6,23,0.85)] flex flex-col overflow-hidden">
      {/* Header */}
      <div className="shrink-0 px-3.5 py-2.5 bg-blue-950/90 border-b border-sky-300/30 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <FileText className="w-4 h-4 text-cyan-300 shrink-0" />
          <div className="min-w-0">
            <h3 className="text-xs sm:text-sm font-bold text-sky-300 tracking-wider uppercase truncate">
              TRANSKRIPSI UCAPAN (VTT)
            </h3>
            <p className="text-[10px] text-cyan-300 font-mono truncate">
              BAHASA INDONESIA (id-ID) · ROOM: {roomName}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="min-h-[36px] min-w-[36px] p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-sky-300/30 text-sky-200 cursor-pointer flex items-center justify-center"
          title="Tutup Panel Transkrip"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Action Sub-Bar */}
      <div className="shrink-0 px-3 py-2 bg-slate-950/70 border-b border-sky-300/20 flex flex-wrap items-center gap-1.5">
        {/* Toggle Listening Button */}
        <button
          type="button"
          onClick={voiceState.toggleListening}
          className={`min-h-[38px] flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-bold tracking-wider uppercase transition-colors cursor-pointer ${
            voiceState.isListening
              ? 'bg-red-600 hover:bg-red-500 text-white animate-pulse'
              : 'bg-cyan-400 hover:bg-cyan-300 text-slate-950'
          }`}
          title={voiceState.isListening ? 'Hentikan Pendeteksian Suara' : 'Mulai Mendengarkan Suara'}
        >
          {voiceState.isListening ? (
            <>
              <span className="w-2 h-2 rounded-full bg-white shadow-[0_0_6px_#fff]" />
              <span>JEDA</span>
            </>
          ) : (
            <>
              <Mic className="w-3.5 h-3.5" />
              <span>MULAI</span>
            </>
          )}
        </button>

        {/* Copy Button */}
        <button
          type="button"
          onClick={voiceState.handleCopyTranscript}
          disabled={voiceState.transcriptList.length === 0}
          className="min-h-[38px] flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-950 hover:bg-slate-800 disabled:opacity-40 border border-sky-300/35 text-sky-200 text-[10px] font-bold uppercase transition-colors cursor-pointer"
          title="Salin Seluruh Transkrip ke Clipboard"
        >
          {voiceState.copyStatus ? (
            <>
              <Check className="w-3.5 h-3.5 text-cyan-300" />
              <span className="text-cyan-300">{voiceState.copyStatus}</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5 text-sky-300" />
              <span>SALIN</span>
            </>
          )}
        </button>

        {/* Download .txt Button */}
        <button
          type="button"
          onClick={voiceState.handleDownloadTranscript}
          disabled={voiceState.transcriptList.length === 0}
          className="min-h-[38px] flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-950 hover:bg-slate-800 disabled:opacity-40 border border-cyan-300/40 text-cyan-200 text-[10px] font-bold uppercase transition-colors cursor-pointer"
          title="Unduh Berkas Transkrip Rapat .TXT"
        >
          <Download className="w-3.5 h-3.5 text-cyan-300" />
          <span>.TXT</span>
        </button>

        {/* Optional Encrypted Download .txt.enc */}
        {encryptionActive ? (
          <button
            type="button"
            onClick={handleDownloadEncryptedTxt}
            disabled={voiceState.transcriptList.length === 0 || encryptingTxt}
            className="min-h-[38px] flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-950/90 hover:bg-emerald-900 disabled:opacity-40 border border-emerald-400/50 text-emerald-200 text-[10px] font-bold uppercase transition-colors cursor-pointer"
            title="Unduh Transkrip Terenkripsi AES-256-GCM (.txt.enc)"
          >
            <Lock className="w-3 h-3 text-emerald-300" />
            <span>{encryptingTxt ? '...' : '.ENC'}</span>
          </button>
        ) : (
          onOpenEncryptionModal && (
            <button
              type="button"
              onClick={onOpenEncryptionModal}
              className="min-h-[38px] flex items-center gap-1 px-2 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-emerald-400/35 text-emerald-300 text-[10px] font-bold uppercase transition-colors cursor-pointer"
              title="Aktifkan Enkripsi AES-256-GCM untuk Unduhan .enc"
            >
              <Unlock className="w-3 h-3" />
              <span>ENC</span>
            </button>
          )
        )}

        {/* Clear Button */}
        <button
          type="button"
          onClick={voiceState.clearTranscript}
          disabled={voiceState.transcriptList.length === 0}
          className="min-h-[38px] flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-950/40 hover:bg-red-900/60 disabled:opacity-40 border border-red-500/30 text-red-300 text-[10px] font-bold uppercase transition-colors cursor-pointer"
          title="Bersihkan Semua Catatan Transkrip"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>HAPUS</span>
        </button>
      </div>

      {/* Body / Transcript Stream */}
      <div className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-2.5">
        {!voiceState.isSupported && (
          <div className="p-3 bg-amber-950/60 border border-amber-400/50 rounded-xl text-xs text-amber-200 space-y-1">
            <div className="flex items-center gap-1.5 font-bold text-amber-300">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>BROWSER TIDAK MENDUKUNG WEB SPEECH API</span>
            </div>
            <p className="text-[11px] text-amber-200/90 leading-relaxed">
              Browser ini tidak memiliki dukungan bawaan untuk Web Speech API. Disarankan menggunakan Google Chrome atau Microsoft Edge untuk menikmati fitur Voice-to-Text bahasa Indonesia.
            </p>
          </div>
        )}

        {voiceState.speechError && (
          <div className="p-2.5 bg-red-950/60 border border-red-500/50 rounded-xl text-xs text-red-200 flex items-start justify-between gap-2">
            <div className="flex items-start gap-1.5">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <p className="text-[11px]">{voiceState.speechError}</p>
            </div>
            <button
              type="button"
              onClick={() => voiceState.setSpeechError(null)}
              className="text-red-300 hover:text-white"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {voiceState.transcriptList.length === 0 && !voiceState.interimText && (
          <div className="h-full flex flex-col items-center justify-center text-center px-4 py-8 text-slate-400">
            <div className="w-12 h-12 rounded-full bg-cyan-950/50 border border-cyan-400/30 flex items-center justify-center mb-3">
              <Mic className="w-6 h-6 text-cyan-300" />
            </div>
            <p className="text-xs font-bold text-sky-200 uppercase tracking-wider">
              Transkripsi Suara Standby
            </p>
            <p className="text-[11px] text-slate-400 mt-1 max-w-xs leading-relaxed">
              Setiap ucapan dalam Bahasa Indonesia akan otomatis diubah menjadi teks tertulis dengan penanda waktu (timestamp) akurat.
            </p>
            {!voiceState.isListening && voiceState.isSupported && (
              <button
                type="button"
                onClick={voiceState.startListening}
                className="mt-4 px-3.5 py-1.5 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-slate-950 text-xs font-bold uppercase tracking-wider transition-colors cursor-pointer"
              >
                Aktifkan Sekarang
              </button>
            )}
          </div>
        )}

        {/* List of Transcripts */}
        {voiceState.transcriptList.map((item) => (
          <div
            key={item.id}
            className="p-2.5 rounded-lg bg-blue-950/60 border border-sky-300/25 space-y-1 transition-all"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-bold text-sky-300 tracking-wider uppercase">
                {item.speaker}
              </span>
              <span className="text-[9px] font-mono text-cyan-300 bg-cyan-950/70 px-1.5 py-0.5 rounded border border-cyan-400/30">
                [{item.timestamp}]
              </span>
            </div>
            <p className="text-xs text-slate-100 leading-relaxed select-text">
              {item.text}
            </p>
          </div>
        ))}

        {/* Live Interim Speech Bubble */}
        {voiceState.interimText && (
          <div className="p-2.5 rounded-lg bg-cyan-950/50 border border-cyan-400/60 text-cyan-200 text-xs italic font-mono flex items-center gap-2 animate-pulse">
            <span className="w-2 h-2 rounded-full bg-cyan-400 shrink-0" />
            <span className="select-text">{voiceState.interimText}...</span>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Footer Info */}
      <div className="shrink-0 px-3.5 py-2 bg-slate-950/90 border-t border-sky-300/25 flex items-center justify-between text-[10px] font-mono text-sky-300/70">
        <span>TOTAL: {voiceState.transcriptList.length} ENTRI</span>
        <span className="text-cyan-300">BAHASA: INDONESIA (id-ID)</span>
      </div>
    </aside>
  );
}

/**
 * ============================================================================
 * WORKSPACE UTAMA DI DALAM <LiveKitRoom> (STATE: IN_CALL)
 * Mengimplementasikan Doktrin 1, 2, 3, 4, dan 5 secara terpadu
 * ============================================================================
 */
function InCallWorkspace({
  roomName,
  participantName,
  onUpdateParticipantName,
  localGps,
  onLeave,
  onOpenQrModal,
  onShareVtcLink,
  shareLinkStatus,
  encryptionPassphrase,
  onChangeEncryptionPassphrase,
}) {
  const room = useRoomContext();
  const participants = useParticipants();
  const { localParticipant, isCameraEnabled, isMicrophoneEnabled, isScreenShareEnabled } =
    useLocalParticipant();
  const connectionState = useConnectionState();
  const isMobileDevice = useIsMobileDevice();
  const encryptionActive = Boolean(encryptionPassphrase && encryptionPassphrase.trim());

  // Ambil seluruh track Camera (dengan placeholder) dan ScreenShare aktif
  const allTracks = useTracks(
    [
      { source: Track.Source.Camera, withPlaceholder: true },
      { source: Track.Source.ScreenShare, withPlaceholder: false },
    ],
    { onlySubscribed: false }
  );

  // Zoom-style View Mode: default 'speaker' (video utama besar + strip thumbnail)
  const [viewMode, setViewMode] = useState('speaker');
  const [pinnedKey, setPinnedKey] = useState('');
  const [participantPage, setParticipantPage] = useState(0); // 50 peserta per halaman (1-50, 51-100)
  const [subPage, setSubPage] = useState(0); // Sub-halaman render video aktif agar RAM/decoder aman
  const [galleryDensity, setGalleryDensity] = useState(4); // 4 HD (360p) | 9 (240p) | 12 (180p)

  const [isChatOpen, setIsChatOpen] = useState(false);
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [showParticipantsModal, setShowParticipantsModal] = useState(false);
  const [showRenameModal, setShowRenameModal] = useState(false);
  const [isTranscriptOpen, setIsTranscriptOpen] = useState(false);
  const [showEncryptionModal, setShowEncryptionModal] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [mediaPermissionError, setMediaPermissionError] = useState('');
  const hasAutoPublishedRef = useRef(false);

  // Hook Rekam Audio Rapat Hemat Ukuran File (MediaRecorder Audio Only 28 kbps)
  const audioRecorder = useMeetingAudioRecorder({ roomName, room });

  // Hook Transkripsi Suara ke Teks Bahasa Indonesia (id-ID)
  const voiceToText = useVoiceToText({ localCallsign: participantName, roomName });

  // State Switch Camera Depan/Belakang (Doktrin 5)
  const [activeCameraId, setActiveCameraId] = useState('');
  const [cameraFacingMode, setCameraFacingMode] = useState('user');
  const [isSwitchingCamera, setIsSwitchingCamera] = useState(false);

  // DOKTRIN 3: Saat masuk IN_CALL, eksekusi `navigator.geolocation.getCurrentPosition()`
  useEffect(() => {
    if (localGps?.refreshGps) {
      localGps.refreshGps();
    }
  }, [localGps?.refreshGps]);

  // DOKTRIN 3: Simpan & sebarkan { callsign, lat, lng, location } menggunakan `localParticipant.setMetadata`
  useEffect(() => {
    if (!localParticipant || connectionState !== ConnectionState.Connected) {
      return;
    }

    const payloadObj = {
      callsign: participantName,
      lat:
        localGps?.available && typeof localGps.lat === 'number'
          ? localGps.lat
          : null,
      lng:
        localGps?.available && typeof localGps.lng === 'number'
          ? localGps.lng
          : null,
      latLng: localGps?.latLngText || '',
      location: localGps?.location || '',
    };

    const metadataString = JSON.stringify(payloadObj);

    const publishMetadata = async () => {
      try {
        if (
          typeof localParticipant.setMetadata === 'function' &&
          localParticipant.metadata !== metadataString
        ) {
          await localParticipant.setMetadata(metadataString);
        }

        if (
          typeof localParticipant.setName === 'function' &&
          localParticipant.name !== participantName
        ) {
          await localParticipant.setName(participantName);
        }
      } catch (err) {
        console.warn('Sinkronisasi metadata LiveKit tertunda:', err);
      }
    };

    publishMetadata();
  }, [
    localParticipant,
    connectionState,
    participantName,
    localGps?.available,
    localGps?.lat,
    localGps?.lng,
    localGps?.latLngText,
    localGps?.location,
  ]);

  // Mode Video Aktif Default: Otomatis publish kamera & mic begitu masuk room
  // (Seluruh peserta tetap on-cam dengan simulcast hemat & DTX audio)
  const enableCameraAndMic = useCallback(async () => {
    if (!localParticipant) return;
    setMediaPermissionError('');
    const errors = [];
    try {
      await localParticipant.setCameraEnabled(true);
    } catch (err) {
      console.warn('Gagal mengaktifkan kamera:', err);
      errors.push('kamera');
    }
    try {
      await localParticipant.setMicrophoneEnabled(true);
    } catch (err) {
      console.warn('Gagal mengaktifkan mikrofon:', err);
      errors.push('mikrofon');
    }
    if (errors.length > 0) {
      setMediaPermissionError(
        `Izin ${errors.join(' & ')} belum diberikan atau perangkat tidak tersedia. Izinkan akses lalu tekan "Aktifkan Ulang".`
      );
    }
  }, [localParticipant]);

  useEffect(() => {
    if (connectionState !== ConnectionState.Connected || !localParticipant) return;
    if (hasAutoPublishedRef.current) return;
    hasAutoPublishedRef.current = true;
    enableCameraAndMic();
  }, [connectionState, localParticipant, enableCameraAndMic]);

  const handleToggleMic = useCallback(async () => {
    if (!localParticipant) return;
    try {
      await localParticipant.setMicrophoneEnabled(!isMicrophoneEnabled);
      setMediaPermissionError('');
    } catch (err) {
      setMediaPermissionError(err?.message || 'Tidak dapat mengakses mikrofon.');
    }
  }, [localParticipant, isMicrophoneEnabled]);

  const handleToggleCam = useCallback(async () => {
    if (!localParticipant) return;
    try {
      await localParticipant.setCameraEnabled(!isCameraEnabled);
      setMediaPermissionError('');
    } catch (err) {
      setMediaPermissionError(err?.message || 'Tidak dapat mengakses kamera.');
    }
  }, [localParticipant, isCameraEnabled]);

  const handleToggleScreenShare = useCallback(async () => {
    if (!localParticipant) return;
    try {
      await localParticipant.setScreenShareEnabled(!isScreenShareEnabled);
    } catch (err) {
      console.warn('Share screen dibatalkan atau gagal:', err);
    }
  }, [localParticipant, isScreenShareEnabled]);

  /**
   * ============================================================================
   * DOKTRIN 2: SMART GRID 4 KOTAK (PRIORITAS SUARA & SCREEN SHARE)
   * Menggunakan `useParticipants()` dan mengurutkan (sort) otomatis dengan prioritas:
   * (1) Peserta yang sedang Share Screen berada di urutan paling atas/pertama
   * (2) Active Speaker (peserta yang sedang bersuara) berada di urutan berikutnya
   * (3) Peserta diam berada di urutan terakhir
   * ============================================================================
   */
  const sortedGridItems = useMemo(() => {
    // Urutkan daftar peserta dari useParticipants() sesuai Doktrin 2
    const sortedParticipants = [...participants].sort((a, b) => {
      // Prioritas 1: Peserta yang sedang Share Screen
      const aScreen = Boolean(a.isScreenShareEnabled);
      const bScreen = Boolean(b.isScreenShareEnabled);
      if (aScreen !== bScreen) {
        return aScreen ? -1 : 1;
      }

      // Prioritas 2: Active Speaker (peserta yang sedang bersuara)
      const aSpeaking = Boolean(a.isSpeaking);
      const bSpeaking = Boolean(b.isSpeaking);
      if (aSpeaking !== bSpeaking) {
        return aSpeaking ? -1 : 1;
      }

      // Jika sama-sama berbicara atau diam, utamakan yang terakhir berbicara
      const aLastSpoke = a.lastSpokeAt ? a.lastSpokeAt.getTime() : 0;
      const bLastSpoke = b.lastSpokeAt ? b.lastSpokeAt.getTime() : 0;
      if (aLastSpoke !== bLastSpoke) {
        return bLastSpoke - aLastSpoke;
      }

      return String(a.identity).localeCompare(String(b.identity));
    });

    const items = [];

    // Masukkan tile ScreenShare terlebih dahulu jika ada peserta yang sedang Share Screen
    sortedParticipants.forEach((p) => {
      const screenTrackRef = allTracks.find(
        (t) =>
          t.participant?.identity === p.identity &&
          t.source === Track.Source.ScreenShare
      );
      if (screenTrackRef) {
        items.push({
          key: `${p.identity}-screenshare`,
          participant: p,
          trackRef: screenTrackRef,
        });
      }
    });

    // Selanjutnya masukkan tile Camera masing-masing peserta sesuai urutan prioritas
    sortedParticipants.forEach((p) => {
      const camTrackRef = allTracks.find(
        (t) =>
          t.participant?.identity === p.identity &&
          t.source === Track.Source.Camera
      );

      if (camTrackRef) {
        items.push({
          key: `${p.identity}-camera`,
          participant: p,
          trackRef: camTrackRef,
        });
      } else {
        items.push({
          key: `${p.identity}-placeholder`,
          participant: p,
          trackRef: {
            participant: p,
            source: Track.Source.Camera,
          },
        });
      }
    });

    return items;
  }, [participants, allTracks]);

  // 1) PAGINATION UTAMA: Maksimal 50 peserta per halaman (Halaman 1: 1-50, Halaman 2: 51-100)
  const totalParticipantPages = Math.max(
    1,
    Math.ceil(sortedGridItems.length / PARTICIPANTS_PER_PAGE)
  );

  useEffect(() => {
    if (participantPage >= totalParticipantPages) {
      setParticipantPage(Math.max(0, totalParticipantPages - 1));
    }
  }, [participantPage, totalParticipantPages]);

  const currentPageItems = useMemo(() => {
    const startIndex = participantPage * PARTICIPANTS_PER_PAGE;
    return sortedGridItems.slice(startIndex, startIndex + PARTICIPANTS_PER_PAGE);
  }, [sortedGridItems, participantPage]);

  const pageRangeStart =
    sortedGridItems.length === 0 ? 0 : participantPage * PARTICIPANTS_PER_PAGE + 1;
  const pageRangeEnd = Math.min(
    sortedGridItems.length,
    (participantPage + 1) * PARTICIPANTS_PER_PAGE
  );

  // 2) MAIN STAGE ITEM (ScreenShare / Pinned / Active Speaker Remote)
  const mainStageItem = useMemo(() => {
    if (sortedGridItems.length === 0) return null;
    if (pinnedKey) {
      const foundPinned = sortedGridItems.find((item) => item.key === pinnedKey);
      if (foundPinned) return foundPinned;
    }
    const screenItem = sortedGridItems.find(
      (i) => i.trackRef?.source === Track.Source.ScreenShare
    );
    if (screenItem) return screenItem;
    const speakingRemote = sortedGridItems.find(
      (i) => !i.participant?.isLocal && i.participant?.isSpeaking
    );
    if (speakingRemote) return speakingRemote;
    const firstRemote = sortedGridItems.find((i) => !i.participant?.isLocal);
    if (firstRemote) return firstRemote;
    return sortedGridItems[0];
  }, [sortedGridItems, pinnedKey]);

  // 3) SUB-HALAMAN VIDEO AKTIF (Anti-Crash RAM/Decoder di HP & Tablet)
  const allStripItems = useMemo(() => {
    if (!mainStageItem) return [];
    return currentPageItems.filter((item) => item.key !== mainStageItem.key);
  }, [currentPageItems, mainStageItem]);

  const activeSubPageSize =
    viewMode === 'speaker'
      ? isMobileDevice
        ? STRIP_SUBPAGE_MOBILE
        : STRIP_SUBPAGE_DESKTOP
      : galleryDensity;

  const activePool = viewMode === 'speaker' ? allStripItems : currentPageItems;
  const totalSubPages = Math.max(1, Math.ceil(activePool.length / activeSubPageSize));

  useEffect(() => {
    if (subPage >= totalSubPages) {
      setSubPage(Math.max(0, totalSubPages - 1));
    }
  }, [subPage, totalSubPages]);

  useEffect(() => {
    setSubPage(0);
  }, [participantPage, viewMode, galleryDensity]);

  const visibleStripItems = useMemo(() => {
    if (viewMode !== 'speaker') return [];
    const start = subPage * activeSubPageSize;
    return allStripItems.slice(start, start + activeSubPageSize);
  }, [viewMode, allStripItems, subPage, activeSubPageSize]);

  const visibleGridItems = useMemo(() => {
    if (viewMode !== 'gallery') return [];
    const start = subPage * activeSubPageSize;
    return currentPageItems.slice(start, start + activeSubPageSize);
  }, [viewMode, currentPageItems, subPage, activeSubPageSize]);

  // Tentukan profil kualitas adaptif sesuai jumlah kartu video aktif di layar
  const activeCardCount =
    viewMode === 'speaker'
      ? (mainStageItem ? 1 : 0) + visibleStripItems.length
      : visibleGridItems.length;

  const adaptiveQualityProfile = useMemo(() => {
    if (viewMode === 'gallery' && visibleGridItems.length >= 10) {
      return { quality: VideoQuality.LOW, label: '180p', fps: 10 };
    }
    if (viewMode === 'gallery' && visibleGridItems.length >= 5) {
      return { quality: VideoQuality.MEDIUM, label: '240p', fps: 12 };
    }
    if (viewMode === 'speaker' && visibleStripItems.length >= 6) {
      return { quality: VideoQuality.LOW, label: '180p', fps: 10 };
    }
    return { quality: VideoQuality.HIGH, label: '360p', fps: 15 };
  }, [viewMode, visibleGridItems.length, visibleStripItems.length]);

  // 4) SELECTIVE SUBSCRIPTION & ADAPTIVE QUALITY (Semua Audio Aktif, Video Hanya Yang Tampil)
  useEffect(() => {
    if (!room || connectionState !== ConnectionState.Connected) return;

    const visibleVideoMap = new Map(); // key: `${identity}:${source}` -> { quality, fps }
    const markVisible = (item, quality, fps) => {
      if (!item?.participant || item.participant.isLocal) return;
      const source = item.trackRef?.source || Track.Source.Camera;
      visibleVideoMap.set(`${item.participant.identity}:${source}`, { quality, fps });
    };

    if (viewMode === 'speaker') {
      if (mainStageItem) {
        markVisible(mainStageItem, VideoQuality.HIGH, 15);
      }
      const stripQ =
        visibleStripItems.length >= 6
          ? VideoQuality.LOW
          : visibleStripItems.length >= 3
          ? VideoQuality.MEDIUM
          : VideoQuality.HIGH;
      const stripFps = stripQ === VideoQuality.LOW ? 10 : stripQ === VideoQuality.MEDIUM ? 12 : 15;
      visibleStripItems.forEach((item) => markVisible(item, stripQ, stripFps));
    } else {
      visibleGridItems.forEach((item) => {
        const isScreen = item.trackRef?.source === Track.Source.ScreenShare;
        markVisible(
          item,
          isScreen ? VideoQuality.HIGH : adaptiveQualityProfile.quality,
          isScreen ? 15 : adaptiveQualityProfile.fps
        );
      });
    }

    try {
      room.remoteParticipants?.forEach((p) => {
        // Selalu subscribe seluruh track AUDIO remote (ringan dengan DTX)
        p.audioTrackPublications?.forEach((pub) => {
          if (typeof pub.setSubscribed === 'function' && !pub.isSubscribed) {
            pub.setSubscribed(true);
          }
        });

        // Selective subscribe track VIDEO hanya untuk kartu yang tampil di layar aktif
        p.videoTrackPublications?.forEach((pub) => {
          const mapKey = `${p.identity}:${pub.source}`;
          const targetProfile = visibleVideoMap.get(mapKey);

          if (targetProfile) {
            if (typeof pub.setSubscribed === 'function' && !pub.isSubscribed) {
              pub.setSubscribed(true);
            }
            if (typeof pub.setVideoQuality === 'function') {
              try {
                pub.setVideoQuality(targetProfile.quality);
              } catch {
                // Abaikan jika track belum siap
              }
            }
            if (typeof pub.setVideoFPS === 'function') {
              try {
                pub.setVideoFPS(targetProfile.fps);
              } catch {
                // Abaikan jika tidak didukung versi server/track
              }
            }
          } else {
            // Unsubscribe video di luar layar/sub-halaman agar RAM & decoder HP tidak crash
            if (typeof pub.setSubscribed === 'function' && pub.isSubscribed) {
              pub.setSubscribed(false);
            }
          }
        });
      });
    } catch (err) {
      console.warn('Selective subscription tertunda:', err);
    }

    const handleTrackPublished = (pub, participant) => {
      if (!pub || !participant || participant.isLocal) return;
      try {
        if (pub.kind === Track.Kind.Audio) {
          pub.setSubscribed?.(true);
          return;
        }
        if (pub.kind === Track.Kind.Video) {
          const mapKey = `${participant.identity}:${pub.source}`;
          const targetProfile = visibleVideoMap.get(mapKey);
          if (targetProfile) {
            pub.setSubscribed?.(true);
            pub.setVideoQuality?.(targetProfile.quality);
            pub.setVideoFPS?.(targetProfile.fps);
          } else {
            pub.setSubscribed?.(false);
          }
        }
      } catch {
        // Abaikan jika publikasi track belum siap
      }
    };

    try {
      room.on(RoomEvent.TrackPublished, handleTrackPublished);
    } catch {
      // Abaikan
    }

    return () => {
      try {
        room.off(RoomEvent.TrackPublished, handleTrackPublished);
      } catch {
        // Abaikan
      }
    };
  }, [
    room,
    connectionState,
    viewMode,
    mainStageItem,
    visibleStripItems,
    visibleGridItems,
    adaptiveQualityProfile,
    participants.length,
    allTracks.length,
  ]);

  /**
   * ============================================================================
   * DOKTRIN 4: FITUR UBAH NAMA DI TENGAH RAPAT
   * Mengeksekusi `window.prompt` (dengan fallback modal jika iframe memblokir prompt)
   * lalu memanggil `localParticipant.updateName(newName)` / `setName` & `setMetadata`
   * ============================================================================
   */
  const executeParticipantRename = useCallback(
    async (rawNewName) => {
      const cleanNewName = String(rawNewName || '').trim();
      if (!cleanNewName) return;

      onUpdateParticipantName(cleanNewName);

      if (!localParticipant) return;

      const updatedMeta = JSON.stringify({
        callsign: cleanNewName,
        lat:
          localGps?.available && typeof localGps.lat === 'number'
            ? localGps.lat
            : null,
        lng:
          localGps?.available && typeof localGps.lng === 'number'
            ? localGps.lng
            : null,
        latLng: localGps?.latLngText || '',
        location: localGps?.location || '',
        updatedAt: Date.now(),
      });

      try {
        if (typeof localParticipant.updateName === 'function') {
          await localParticipant.updateName(cleanNewName);
        } else if (typeof localParticipant.setName === 'function') {
          await localParticipant.setName(cleanNewName);
        }

        if (typeof localParticipant.setMetadata === 'function') {
          await localParticipant.setMetadata(updatedMeta);
        }
      } catch (err) {
        console.warn('Gagal mengirim updateName ke server LiveKit:', err);
      }
    },
    [localParticipant, localGps, onUpdateParticipantName]
  );

  const handlePromptChangeName = useCallback(() => {
    try {
      const prompted =
        typeof window !== 'undefined' && typeof window.prompt === 'function'
          ? window.prompt('Masukkan Callsign / Nama Personel Baru:', participantName)
          : null;

      if (prompted !== null && prompted.trim() !== '') {
        executeParticipantRename(prompted);
        return;
      }

      // Jika window.prompt diblokir oleh sandbox iframe (mengembalikan null seketika),
      // tampilkan modal input taktis agar pengguna tetap bisa mengubah nama dengan mulus.
      if (prompted === null) {
        setShowRenameModal(true);
      }
    } catch {
      setShowRenameModal(true);
    }
  }, [participantName, executeParticipantRename]);

  /**
   * ============================================================================
   * DOKTRIN 5: SWITCH CAMERA (PINDAH KAMERA DEPAN / BELAKANG)
   * Memanfaatkan fungsi bawaan video track (`restartTrack`) dan `room.switchActiveDevice`
   * ============================================================================
   */
  const handleSwitchCamera = useCallback(async () => {
    if (!room || isSwitchingCamera) return;
    setIsSwitchingCamera(true);

    try {
      if (!isCameraEnabled && localParticipant) {
        await localParticipant.setCameraEnabled(true);
      }

      const nextFacing = cameraFacingMode === 'user' ? 'environment' : 'user';
      const camPub = localParticipant?.getTrackPublication(Track.Source.Camera);

      // 1. Utamakan fungsi bawaan video track `restartTrack({ facingMode })`
      if (camPub?.track && typeof camPub.track.restartTrack === 'function') {
        try {
          await camPub.track.restartTrack({ facingMode: nextFacing });
          setCameraFacingMode(nextFacing);
          return;
        } catch {
          // Lanjut ke enumerateDevices + switchActiveDevice jika browser membutuhkan deviceId eksplisit
        }
      }

      // 2. Fallback enumerateDevices + room.switchActiveDevice('videoinput', targetDeviceId)
      const allDevices = await navigator.mediaDevices.enumerateDevices();
      const videoInputs = allDevices.filter((d) => d.kind === 'videoinput');

      if (videoInputs.length > 1) {
        const currentSettingsId =
          camPub?.track?.mediaStreamTrack?.getSettings?.()?.deviceId || activeCameraId;
        const currentIndex = videoInputs.findIndex(
          (d) => d.deviceId === currentSettingsId
        );
        const nextIndex = (currentIndex + 1) % videoInputs.length;
        const targetDevice = videoInputs[nextIndex];

        if (targetDevice?.deviceId) {
          await room.switchActiveDevice('videoinput', targetDevice.deviceId);
          setActiveCameraId(targetDevice.deviceId);
          setCameraFacingMode(nextFacing);
        }
      }
    } catch (err) {
      console.error('Gagal menukar kamera depan/belakang:', err);
    } finally {
      setIsSwitchingCamera(false);
    }
  }, [
    room,
    localParticipant,
    isCameraEnabled,
    cameraFacingMode,
    activeCameraId,
    isSwitchingCamera,
  ]);

  return (
    <div className="flex flex-col h-[100dvh] w-full overflow-hidden bg-slate-950">
      {/* Renderer Audio Seluruh Peserta (remote saja, lokal tidak echo) */}
      <RoomAudioRenderer />

      {/* 1. HEADER ATAS RINGKAS (MODE VIDEO AKTIF) */}
      <LiveKitHeaderHUD
        roomName={roomName}
        participantName={participantName}
        localGps={localGps}
        onOpenQrModal={onOpenQrModal}
        onShareVtcLink={onShareVtcLink}
        shareLinkStatus={shareLinkStatus}
        recordingState={audioRecorder}
        voiceState={voiceToText}
        encryptionActive={encryptionActive}
        onOpenEncryptionModal={() => setShowEncryptionModal(true)}
      />

      {/* Banner Retry Izin Kamera / Mikrofon bila diblokir */}
      {mediaPermissionError && (
        <div className="shrink-0 bg-amber-950/90 border-b border-amber-400/50 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[10px] sm:text-xs text-amber-200 z-20">
          <div className="flex items-center gap-1.5 min-w-0">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-300 shrink-0" />
            <span className="leading-snug">{mediaPermissionError}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={enableCameraAndMic}
              className="px-2.5 py-1 rounded-md bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-[10px] uppercase cursor-pointer"
            >
              Aktifkan Ulang
            </button>
            <button
              type="button"
              onClick={() => setMediaPermissionError('')}
              className="p-1 rounded text-amber-300 hover:bg-amber-900/60 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* 2. AREA TENGAH: TATA LETAK ALA ZOOM (MAIN STAGE + STRIP THUMBNAIL / GALLERY SKALA 50-100) */}
      <div className="flex-1 min-h-0 w-full relative overflow-hidden bg-slate-950 flex flex-col p-1.5 sm:p-2 gap-1.5">
        {/* Bar Kontrol Skala 50-100 Peserta, Switch Speaker/Gallery & Kualitas Adaptif */}
        <div className="shrink-0 flex flex-wrap items-center justify-between gap-1.5 z-20">
          <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
            <span className="px-2 py-1 rounded-lg bg-slate-900/90 border border-sky-300/30 text-sky-200 font-bold">
              {participants.length} AKTIF · {activeCardCount} VIDEO · {adaptiveQualityProfile.label}
            </span>

            {totalParticipantPages > 1 && (
              <div className="inline-flex items-center gap-1 bg-slate-900/90 border border-cyan-300/35 rounded-lg p-0.5">
                <button
                  type="button"
                  disabled={participantPage === 0}
                  onClick={() => setParticipantPage((p) => Math.max(0, p - 1))}
                  className="min-h-[30px] px-1.5 rounded bg-blue-950 hover:bg-blue-900 disabled:opacity-30 text-cyan-200 cursor-pointer flex items-center"
                  title="Halaman 50 Peserta Sebelumnya"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="px-1.5 text-cyan-300 font-bold whitespace-nowrap">
                  HAL {participantPage + 1}/{totalParticipantPages} ({pageRangeStart}–{pageRangeEnd})
                </span>
                <button
                  type="button"
                  disabled={participantPage >= totalParticipantPages - 1}
                  onClick={() =>
                    setParticipantPage((p) => Math.min(totalParticipantPages - 1, p + 1))
                  }
                  className="min-h-[30px] px-1.5 rounded bg-blue-950 hover:bg-blue-900 disabled:opacity-30 text-cyan-200 cursor-pointer flex items-center"
                  title="Halaman 50 Peserta Berikutnya"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {viewMode === 'gallery' && (
              <div className="inline-flex items-center gap-0.5 bg-slate-900/90 border border-sky-300/30 rounded-lg p-0.5">
                {GALLERY_DENSITY_OPTIONS.map((opt) => (
                  <button
                    key={opt.size}
                    type="button"
                    onClick={() => setGalleryDensity(opt.size)}
                    className={`min-h-[30px] px-2 py-0.5 rounded-md text-[10px] font-mono font-bold transition-colors cursor-pointer ${
                      galleryDensity === opt.size
                        ? 'bg-sky-400 text-slate-950'
                        : 'text-sky-200 hover:bg-slate-800'
                    }`}
                    title={`Tampilkan maks ${opt.size} kartu video sekaligus (${opt.qualityLabel})`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}

            {totalSubPages > 1 && (
              <div className="inline-flex items-center gap-0.5 bg-slate-900/90 border border-sky-300/35 rounded-lg p-0.5 text-[10px] font-mono">
                <button
                  type="button"
                  disabled={subPage === 0}
                  onClick={() => setSubPage((p) => Math.max(0, p - 1))}
                  className="min-h-[30px] px-1.5 rounded bg-blue-950 hover:bg-blue-900 disabled:opacity-30 text-sky-200 cursor-pointer flex items-center"
                  title="Geser sub-halaman video sebelumnya"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="px-1.5 text-sky-200 font-bold whitespace-nowrap">
                  SUB {subPage + 1}/{totalSubPages}
                </span>
                <button
                  type="button"
                  disabled={subPage >= totalSubPages - 1}
                  onClick={() => setSubPage((p) => Math.min(totalSubPages - 1, p + 1))}
                  className="min-h-[30px] px-1.5 rounded bg-blue-950 hover:bg-blue-900 disabled:opacity-30 text-sky-200 cursor-pointer flex items-center"
                  title="Geser sub-halaman video berikutnya"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {sortedGridItems.length > 1 && (
              <button
                type="button"
                onClick={() => setViewMode((m) => (m === 'speaker' ? 'gallery' : 'speaker'))}
                className="min-h-[32px] px-2.5 py-1 rounded-lg bg-slate-900/90 hover:bg-slate-800 border border-sky-300/40 text-sky-200 text-[10px] font-bold uppercase flex items-center gap-1 cursor-pointer shadow"
                title={viewMode === 'speaker' ? 'Beralih ke Tampilan Galeri' : 'Beralih ke Tampilan Speaker (Zoom)'}
              >
                {viewMode === 'speaker' ? (
                  <>
                    <LayoutGrid className="w-3.5 h-3.5 text-cyan-300" />
                    <span>GALERI</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3.5 h-3.5 text-cyan-300" />
                    <span>SPEAKER</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {viewMode === 'speaker' ? (
          <>
            {/* Filmstrip Peserta Aktif Sub-Halaman di Atas */}
            {visibleStripItems.length > 0 && (
              <div className="shrink-0 flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                {visibleStripItems.map((item) => (
                  <div
                    key={item.key}
                    className="shrink-0 w-28 sm:w-36 md:w-44 aspect-video"
                  >
                    <CustomParticipantTile
                      trackRef={item.trackRef}
                      participant={item.participant}
                      localGps={localGps}
                      localCallsign={participantName}
                      compact={true}
                      isPinned={pinnedKey === item.key}
                      mirrorLocal={cameraFacingMode === 'user'}
                      onTogglePin={() =>
                        setPinnedKey((prev) => (prev === item.key ? '' : item.key))
                      }
                    />
                  </div>
                ))}
              </div>
            )}

            {/* Video Utama Besar di Tengah (Active Speaker / Pinned / ScreenShare) */}
            <div className="flex-1 min-h-0 w-full relative">
              {mainStageItem && (
                <CustomParticipantTile
                  key={mainStageItem.key}
                  trackRef={mainStageItem.trackRef}
                  participant={mainStageItem.participant}
                  localGps={localGps}
                  localCallsign={participantName}
                  isMainStage={true}
                  isPinned={pinnedKey === mainStageItem.key}
                  mirrorLocal={cameraFacingMode === 'user'}
                  onTogglePin={() =>
                    setPinnedKey((prev) =>
                      prev === mainStageItem.key ? '' : mainStageItem.key
                    )
                  }
                />
              )}
            </div>
          </>
        ) : (
          <div className="flex-1 min-h-0 w-full relative overflow-y-auto no-scrollbar">
            <div
              className={`grid gap-1.5 sm:gap-2 h-full min-h-full w-full ${
                visibleGridItems.length <= 1
                  ? 'grid-cols-1'
                  : galleryDensity === 4
                  ? 'grid-cols-2 auto-rows-fr'
                  : galleryDensity === 9
                  ? 'grid-cols-2 sm:grid-cols-3 auto-rows-fr'
                  : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 auto-rows-fr'
              }`}
            >
              {visibleGridItems.map((item) => (
                <div key={item.key} className="min-h-[112px] h-full w-full">
                  <CustomParticipantTile
                    trackRef={item.trackRef}
                    participant={item.participant}
                    localGps={localGps}
                    localCallsign={participantName}
                    compact={galleryDensity >= 9 && isMobileDevice}
                    isPinned={pinnedKey === item.key}
                    mirrorLocal={cameraFacingMode === 'user'}
                    onTogglePin={() => {
                      setPinnedKey(item.key);
                      setViewMode('speaker');
                    }}
                  />
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Watermark Taktis Halus */}
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center overflow-hidden">
          <p className="text-sm sm:text-xl md:text-2xl font-extrabold tracking-[0.28em] text-sky-300 opacity-[0.06] uppercase select-none">
            CONFIDENTIAL - ZoomAU
          </p>
        </div>

        <RealTimeChatOverlay
          isOpen={isChatOpen}
          onClose={() => setIsChatOpen(false)}
          localCallsign={participantName}
          onUnreadChange={setUnreadChatCount}
          encryptionPassphrase={encryptionPassphrase}
          onOpenEncryptionModal={() => setShowEncryptionModal(true)}
        />

        <VoiceToTextDrawer
          isOpen={isTranscriptOpen}
          onClose={() => setIsTranscriptOpen(false)}
          voiceState={voiceToText}
          roomName={roomName}
          encryptionPassphrase={encryptionPassphrase}
          onOpenEncryptionModal={() => setShowEncryptionModal(true)}
        />

        {/* Menu Lainnya (Popover) agar bottom bar tetap 1 baris bersih gaya Zoom */}
        {showMoreMenu && (
          <>
            <div
              className="absolute inset-0 z-30"
              onClick={() => setShowMoreMenu(false)}
            />
            <div className="absolute bottom-2 right-2 z-40 w-60 bg-slate-900/98 backdrop-blur-md border border-sky-300/40 rounded-2xl shadow-2xl p-2 space-y-1">
              <button
                type="button"
                onClick={() => {
                  setShowMoreMenu(false);
                  setShowParticipantsModal(true);
                }}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl hover:bg-slate-800 text-sky-100 text-xs font-bold flex items-center gap-2.5 cursor-pointer"
              >
                <Users className="w-4 h-4 text-sky-300 shrink-0" />
                <span>Daftar Peserta ({participants.length})</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowMoreMenu(false);
                  handlePromptChangeName();
                }}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl hover:bg-slate-800 text-sky-100 text-xs font-bold flex items-center gap-2.5 cursor-pointer"
              >
                <Edit3 className="w-4 h-4 text-cyan-300 shrink-0" />
                <span>Ubah Callsign / Nama</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowMoreMenu(false);
                  setShowEncryptionModal(true);
                }}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl hover:bg-slate-800 text-sky-100 text-xs font-bold flex items-center justify-between gap-2 cursor-pointer"
              >
                <span className="flex items-center gap-2.5">
                  {encryptionActive ? (
                    <ShieldCheck className="w-4 h-4 text-emerald-300 shrink-0" />
                  ) : (
                    <Lock className="w-4 h-4 text-sky-300 shrink-0" />
                  )}
                  <span>Enkripsi Data/File</span>
                </span>
                <span
                  className={`text-[9px] px-1.5 py-0.5 rounded font-mono ${
                    encryptionActive
                      ? 'bg-emerald-950 text-emerald-300 border border-emerald-400/50'
                      : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {encryptionActive ? 'ON' : 'OFF'}
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowMoreMenu(false);
                  onShareVtcLink?.();
                }}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl hover:bg-slate-800 text-sky-100 text-xs font-bold flex items-center gap-2.5 cursor-pointer"
              >
                <Share2 className="w-4 h-4 text-cyan-300 shrink-0" />
                <span>{shareLinkStatus || 'Share Link VTC'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowMoreMenu(false);
                  onOpenQrModal?.();
                }}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl hover:bg-slate-800 text-sky-100 text-xs font-bold flex items-center gap-2.5 cursor-pointer"
              >
                <QrCode className="w-4 h-4 text-sky-300 shrink-0" />
                <span>QR Undangan</span>
              </button>
            </div>
          </>
        )}
      </div>

      {/* Modal Fullscreen (z-50) */}
      <RealTimeParticipantsModal
        isOpen={showParticipantsModal}
        onClose={() => setShowParticipantsModal(false)}
        roomName={roomName}
        localGps={localGps}
        localCallsign={participantName}
        onPinParticipant={(identity) => {
          const matched = sortedGridItems.find((i) => i.participant?.identity === identity);
          if (matched) {
            setPinnedKey(matched.key);
            setViewMode('speaker');
          }
        }}
      />

      <RenamePromptModal
        isOpen={showRenameModal}
        onClose={() => setShowRenameModal(false)}
        currentName={participantName}
        onConfirmRename={executeParticipantRename}
      />

      <EncryptionPassphraseModal
        isOpen={showEncryptionModal}
        onClose={() => setShowEncryptionModal(false)}
        encryptionPassphrase={encryptionPassphrase}
        onSavePassphrase={onChangeEncryptionPassphrase}
      />

      <AudioRecordingResultModal
        isOpen={audioRecorder.showResultModal}
        onClose={audioRecorder.dismissResultModal}
        recordedData={audioRecorder.recordedData}
        encryptionPassphrase={encryptionPassphrase}
        onOpenEncryptionModal={() => setShowEncryptionModal(true)}
      />

      <AudioRecorderErrorModal
        isOpen={Boolean(audioRecorder.recorderError)}
        onClose={() => audioRecorder.setRecorderError(null)}
        errorMessage={audioRecorder.recorderError}
      />

      {/* 3. FLOATING BOTTOM CONTROL BAR RESPONSIF (4 KOLOM HP, 1 BARIS TABLET/DESKTOP & SAFE AREA) */}
      <div className="shrink-0 bg-slate-950 px-1.5 sm:px-3 pt-1.5 pb-[calc(0.5rem+env(safe-area-inset-bottom))] flex justify-center z-40">
        <div className="w-full max-w-3xl sm:w-auto grid grid-cols-4 sm:flex sm:flex-wrap items-center justify-center gap-1 sm:gap-1.5 bg-slate-900/95 backdrop-blur-md border border-sky-300/25 rounded-2xl px-1.5 sm:px-3 py-1.5 shadow-[0_8px_32px_rgba(0,0,0,0.65)]">
          {/* MIC */}
          <button
            type="button"
            onClick={handleToggleMic}
            className={`flex-1 md:flex-none md:min-w-[60px] min-h-[48px] px-1 sm:px-2.5 py-1 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[9px] sm:text-[10px] font-bold transition-colors cursor-pointer ${
              isMicrophoneEnabled
                ? 'text-slate-100 hover:bg-slate-800'
                : 'text-red-300 bg-red-950/60 hover:bg-red-900/70'
            }`}
            title={isMicrophoneEnabled ? 'Matikan Mikrofon' : 'Nyalakan Mikrofon'}
          >
            {isMicrophoneEnabled ? (
              <Mic className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
            ) : (
              <MicOff className="w-4 h-4 sm:w-5 sm:h-5 shrink-0 text-red-400" />
            )}
            <span className="leading-none truncate max-w-full">Mic</span>
          </button>

          {/* CAM */}
          <button
            type="button"
            onClick={handleToggleCam}
            className={`flex-1 md:flex-none md:min-w-[60px] min-h-[48px] px-1 sm:px-2.5 py-1 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[9px] sm:text-[10px] font-bold transition-colors cursor-pointer ${
              isCameraEnabled
                ? 'text-slate-100 hover:bg-slate-800'
                : 'text-red-300 bg-red-950/60 hover:bg-red-900/70'
            }`}
            title={isCameraEnabled ? 'Matikan Kamera' : 'Nyalakan Kamera'}
          >
            {isCameraEnabled ? (
              <Video className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
            ) : (
              <VideoOff className="w-4 h-4 sm:w-5 sm:h-5 shrink-0 text-red-400" />
            )}
            <span className="leading-none truncate max-w-full">Cam</span>
          </button>

          {/* FLIP */}
          <button
            type="button"
            onClick={handleSwitchCamera}
            disabled={isSwitchingCamera}
            className="flex-1 md:flex-none md:min-w-[60px] min-h-[48px] px-1 sm:px-2.5 py-1 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[9px] sm:text-[10px] font-bold text-slate-100 hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer"
            title="Pindah Kamera Depan / Belakang"
          >
            <SwitchCamera
              className={`w-4 h-4 sm:w-5 sm:h-5 shrink-0 text-cyan-300 ${
                isSwitchingCamera ? 'animate-spin' : ''
              }`}
            />
            <span className="leading-none truncate max-w-full">Flip</span>
          </button>

          {/* SHARE SCREEN (Desktop saja) */}
          {!isMobileDevice && (
            <button
              type="button"
              onClick={handleToggleScreenShare}
              className={`md:min-w-[64px] min-h-[48px] px-2.5 py-1 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[10px] font-bold transition-colors cursor-pointer ${
                isScreenShareEnabled
                  ? 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
                  : 'text-emerald-300 hover:bg-slate-800'
              }`}
              title="Bagikan Layar"
            >
              <MonitorUp className="w-5 h-5 shrink-0" />
              <span className="leading-none">Share</span>
            </button>
          )}

          {/* CHAT */}
          <button
            type="button"
            onClick={() => {
              setIsTranscriptOpen(false);
              setShowMoreMenu(false);
              setIsChatOpen((prev) => !prev);
            }}
            className={`relative flex-1 md:flex-none md:min-w-[60px] min-h-[48px] px-1 sm:px-2.5 py-1 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[9px] sm:text-[10px] font-bold transition-colors cursor-pointer ${
              isChatOpen
                ? 'bg-sky-400/20 text-sky-200'
                : 'text-slate-100 hover:bg-slate-800'
            }`}
            title="Chat Korespondensi Real-Time"
          >
            <MessageSquare className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
            <span className="leading-none truncate max-w-full">Chat</span>
            {unreadChatCount > 0 && !isChatOpen && (
              <span className="absolute top-0.5 right-1 px-1 rounded-full bg-cyan-300 text-slate-950 text-[8px] font-extrabold leading-tight">
                {unreadChatCount}
              </span>
            )}
          </button>

          {/* REKAM AUDIO */}
          <button
            type="button"
            onClick={
              audioRecorder.isRecording
                ? audioRecorder.stopRecording
                : audioRecorder.startRecording
            }
            className={`flex-1 md:flex-none md:min-w-[64px] min-h-[48px] px-1 sm:px-2.5 py-1 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[9px] sm:text-[10px] font-bold transition-colors cursor-pointer ${
              audioRecorder.isRecording
                ? 'bg-red-600/85 text-white animate-pulse'
                : 'text-emerald-300 hover:bg-slate-800'
            }`}
            title={
              audioRecorder.isRecording
                ? 'Hentikan & Simpan Rekaman Audio'
                : 'Rekam Audio Rapat (Hemat Ukuran File)'
            }
          >
            {audioRecorder.isRecording ? (
              <Square className="w-4 h-4 sm:w-5 sm:h-5 fill-current shrink-0" />
            ) : (
              <Disc className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
            )}
            <span className="leading-none truncate max-w-full">
              {audioRecorder.isRecording ? audioRecorder.durationText : 'Rekam'}
            </span>
          </button>

          {/* VTT (Voice-to-Text id-ID) */}
          <button
            type="button"
            onClick={() => {
              setIsChatOpen(false);
              setShowMoreMenu(false);
              setIsTranscriptOpen((prev) => !prev);
            }}
            className={`relative flex-1 md:flex-none md:min-w-[60px] min-h-[48px] px-1 sm:px-2.5 py-1 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[9px] sm:text-[10px] font-bold transition-colors cursor-pointer ${
              isTranscriptOpen || voiceToText.isListening
                ? 'bg-cyan-400/20 text-cyan-200'
                : 'text-slate-100 hover:bg-slate-800'
            }`}
            title="Transkripsi Suara (id-ID)"
          >
            <FileText className="w-4 h-4 sm:w-5 sm:h-5 shrink-0 text-cyan-300" />
            <span className="leading-none truncate max-w-full">VTT</span>
            {voiceToText.isListening && (
              <span className="absolute top-1 right-1.5 w-2 h-2 rounded-full bg-cyan-400 animate-ping" />
            )}
          </button>

          {/* MORE MENU (Peserta, Nama, Enkripsi, Share, QR) */}
          <button
            type="button"
            onClick={() => setShowMoreMenu((prev) => !prev)}
            className={`relative flex-1 md:flex-none md:min-w-[56px] min-h-[48px] px-1 sm:px-2 py-1 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[9px] sm:text-[10px] font-bold transition-colors cursor-pointer ${
              showMoreMenu ? 'bg-slate-700 text-white' : 'text-slate-200 hover:bg-slate-800'
            }`}
            title="Menu Lainnya (Peserta, Nama, Enkripsi, Share, QR)"
          >
            <MoreHorizontal className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
            <span className="leading-none truncate max-w-full">Menu</span>
            {encryptionActive && (
              <span className="absolute top-1 right-1.5 w-1.5 h-1.5 rounded-full bg-emerald-400" />
            )}
          </button>

          {/* KELUAR (Merah gaya Zoom) */}
          <button
            type="button"
            onClick={onLeave}
            className="flex-1 md:flex-none md:min-w-[66px] min-h-[48px] px-2 sm:px-3 py-1 rounded-xl bg-red-600 hover:bg-red-500 text-white flex flex-col items-center justify-center gap-0.5 text-[9px] sm:text-[10px] font-bold transition-colors cursor-pointer shadow-lg ml-0.5"
            title="Keluar Rapat"
          >
            <PhoneOff className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
            <span className="leading-none truncate max-w-full">Keluar</span>
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * ============================================================================
 * KOMPONEN UTAMA APLIKASI (App.jsx)
 * ============================================================================
 */
export default function App() {
  const [appState, setAppState] = useState('LOBBY');

  // DOKTRIN 1: State default Callsign/NRP wajib "" (string kosong)
  const [participantName, setParticipantName] = useState(DEFAULT_CALLSIGN);
  const [roomName, setRoomName] = useState(DEFAULT_ROOM_NAME);
  const [sandi, setSandi] = useState(DEFAULT_SANDI);
  const [customServerUrl, setCustomServerUrl] = useState(() => {
    if (typeof window !== 'undefined') {
      const saved = window.localStorage.getItem(STORAGE_KEY_WSS_URL);
      if (saved) return saved;
    }
    return import.meta.env.VITE_LIVEKIT_URL || DEFAULT_LIVEKIT_WSS_URL;
  });
  const [customApiBaseUrl, setCustomApiBaseUrl] = useState(() => {
    if (typeof window !== 'undefined') {
      const saved = window.localStorage.getItem(STORAGE_KEY_API_BASE_URL);
      if (saved) return saved;
    }
    if (import.meta.env.VITE_API_BASE_URL) {
      return import.meta.env.VITE_API_BASE_URL;
    }
    return isNativeCapacitorApp() ? DEFAULT_CAPACITOR_API_BASE_URL : '';
  });
  const [manualToken, setManualToken] = useState('');
  const [showAdvancedConfig, setShowAdvancedConfig] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const trimmedWss = customServerUrl.trim();
    if (trimmedWss) {
      window.localStorage.setItem(STORAGE_KEY_WSS_URL, trimmedWss);
    } else {
      window.localStorage.removeItem(STORAGE_KEY_WSS_URL);
    }
  }, [customServerUrl]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const normalizedApi = normalizeApiBaseUrl(customApiBaseUrl);
    if (normalizedApi) {
      window.localStorage.setItem(STORAGE_KEY_API_BASE_URL, normalizedApi);
    } else {
      window.localStorage.removeItem(STORAGE_KEY_API_BASE_URL);
    }
  }, [customApiBaseUrl]);

  const [token, setToken] = useState('');
  const [serverUrl, setServerUrl] = useState(
    import.meta.env.VITE_LIVEKIT_URL || DEFAULT_LIVEKIT_WSS_URL
  );
  const [isLoading, setIsLoading] = useState(false);
  const [isDeepLinkJoining, setIsDeepLinkJoining] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Passphrase enkripsi sisi klien AES-256-GCM (khusus Data Channel & file ekspor; hanya di memori)
  const [encryptionPassphrase, setEncryptionPassphrase] = useState('');
  const [showLobbyPassphrase, setShowLobbyPassphrase] = useState(false);
  const [showQrModal, setShowQrModal] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [shareLinkStatus, setShareLinkStatus] = useState('');

  // Hook Geolocation GPS & Reverse Geocoding Nominatim OpenStreetMap
  const localGps = useTacticalGpsLocation();

  const cleanRoomParam = (roomName || DEFAULT_ROOM_NAME).trim();
  const cleanSandiParam = (sandi || DEFAULT_SANDI).trim();
  const deepLinkUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}?room=${encodeURIComponent(
          cleanRoomParam
        )}&sandi=${encodeURIComponent(cleanSandiParam)}`
      : '';

  const qrCodeImageUrl = `https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=${encodeURIComponent(
    deepLinkUrl
  )}`;

  /**
   * DOKTRIN 1: FUNGSI "SHARE LINK VTC" (DI LOBBY & DI CONTROL BAR IN_CALL)
   * Menggunakan Web Share API (`navigator.share`) jika tersedia di HP,
   * dengan fallback copy ke clipboard (`navigator.clipboard.writeText`) untuk Desktop.
   */
  const handleShareVtcLink = useCallback(async () => {
    if (!deepLinkUrl) return;

    const sharePayload = {
      title: 'ZoomAU',
      text: `Undangan Rapat ZoomAU — Room: ${cleanRoomParam} | Sandi: ${cleanSandiParam}`,
      url: deepLinkUrl,
    };

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share(sharePayload);
        setShareLinkStatus('DIBAGIKAN!');
        setTimeout(() => setShareLinkStatus(''), 2500);
        return;
      } catch (err) {
        // Jika user membatalkan dialog share native, jangan paksa error;
        // jika gagal karena lingkungan iframe/desktop, lanjut ke fallback clipboard.
        if (err?.name === 'AbortError') return;
      }
    }

    try {
      await navigator.clipboard.writeText(deepLinkUrl);
      setShareLinkStatus('LINK TERSALIN!');
      setTimeout(() => setShareLinkStatus(''), 2500);
    } catch {
      setShowQrModal(true);
    }
  }, [deepLinkUrl, cleanRoomParam, cleanSandiParam]);

  const requestTokenAndJoin = useCallback(
    async (targetRoom, targetCallsign, targetSandi) => {
      setErrorMsg('');
      const finalRoom = String(targetRoom || '').trim();
      const finalCallsign = String(targetCallsign || '').trim();
      const finalSandi = String(targetSandi ?? '').trim();
      const cleanManualToken = manualToken.trim();
      const directWssUrl = customServerUrl.trim() || import.meta.env.VITE_LIVEKIT_URL || '';

      if (!finalCallsign) {
        setErrorMsg('Callsign / NRP Personel wajib diisi sebelum bergabung.');
        return false;
      }

      if (!finalRoom && !cleanManualToken) {
        setErrorMsg('Nama Room / Operasi wajib diisi.');
        return false;
      }

      // Mode Fallback Manual: jika user mengisi Token JWT LiveKit secara manual,
      // langsung sambungkan ke LiveKit WSS tanpa memanggil endpoint /api/token.
      if (cleanManualToken) {
        if (!directWssUrl) {
          setShowAdvancedConfig(true);
          setErrorMsg(
            'Untuk koneksi dengan Token manual, isi juga URL Server WSS LiveKit (contoh: wss://proyek-anda.livekit.cloud).'
          );
          return false;
        }

        if (!/^wss?:\/\//i.test(directWssUrl)) {
          setShowAdvancedConfig(true);
          setErrorMsg(
            `Format URL WSS LiveKit tidak valid: "${directWssUrl}". Gunakan awalan wss:// atau ws://.`
          );
          return false;
        }

        setParticipantName(finalCallsign);
        setRoomName(finalRoom || DEFAULT_ROOM_NAME);
        setSandi(finalSandi);
        setToken(cleanManualToken);
        setServerUrl(directWssUrl);
        setAppState('IN_CALL');
        return true;
      }

      if (!finalSandi) {
        setErrorMsg('Sandi Gabung operasi wajib diisi.');
        return false;
      }

      const initialMetadata = JSON.stringify({
        callsign: finalCallsign,
        lat:
          localGps?.available && typeof localGps.lat === 'number'
            ? localGps.lat
            : null,
        lng:
          localGps?.available && typeof localGps.lng === 'number'
            ? localGps.lng
            : null,
        latLng: localGps?.latLngText || '',
        location: localGps?.location || '',
      });

      const isNativeApp = isNativeCapacitorApp();
      const resolvedApiBase = normalizeApiBaseUrl(
        customApiBaseUrl ||
          import.meta.env.VITE_API_BASE_URL ||
          (isNativeApp ? DEFAULT_CAPACITOR_API_BASE_URL : '')
      );

      if (resolvedApiBase && !/^https?:\/\//i.test(resolvedApiBase)) {
        setShowAdvancedConfig(true);
        setErrorMsg(
          `URL Backend API tidak valid: "${resolvedApiBase}". Gunakan awalan https:// atau http://.`
        );
        return false;
      }

      const tokenEndpointUrl = resolvedApiBase
        ? `${resolvedApiBase}${TOKEN_ENDPOINT_PATH}`
        : TOKEN_ENDPOINT_PATH;
      const displayEndpointUrl =
        !resolvedApiBase && typeof window !== 'undefined'
          ? `${window.location.origin}${TOKEN_ENDPOINT_PATH}`
          : tokenEndpointUrl;

      const deviceId = getOrCreateDeviceId();
      setIsLoading(true);
      try {
        const response = await fetch(tokenEndpointUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'X-Device-Id': deviceId,
          },
          body: JSON.stringify({
            roomName: finalRoom,
            participantName: finalCallsign,
            displayName: finalCallsign,
            deviceId,
            metadata: initialMetadata,
            sandi: finalSandi,
            pwd: finalSandi,
          }),
        });

        const parsed = await readJsonSafely(response, displayEndpointUrl);

        if (!parsed.isJson) {
          setShowAdvancedConfig(true);
          throw new Error(parsed.errorMessage);
        }

        const data = parsed.data || {};

        if (!response.ok) {
          throw new Error(
            data.error ||
              data.message ||
              `Gagal mendapatkan token otentikasi (HTTP ${response.status}) dari ${displayEndpointUrl}.`
          );
        }

        if (!data.token) {
          throw new Error(
            `Respons JSON dari ${displayEndpointUrl} tidak menyertakan field "token".`
          );
        }

        const resolvedWssUrl =
          customServerUrl.trim() ||
          data.url ||
          data.serverUrl ||
          import.meta.env.VITE_LIVEKIT_URL ||
          DEFAULT_LIVEKIT_WSS_URL;

        if (!resolvedWssUrl) {
          setShowAdvancedConfig(true);
          throw new Error(
            'URL Server LiveKit (WSS) belum dikonfigurasi pada server maupun di panel "Konfigurasi WSS LiveKit".'
          );
        }

        setParticipantName(finalCallsign);
        setRoomName(finalRoom);
        setSandi(finalSandi);
        setToken(data.token);
        setServerUrl(resolvedWssUrl);
        setAppState('IN_CALL');
        return true;
      } catch (err) {
        const rawMessage = err instanceof Error ? err.message : '';
        const isNetworkFail =
          rawMessage === 'Failed to fetch' ||
          rawMessage.toLowerCase().includes('networkerror');
        if (isNetworkFail) {
          setShowAdvancedConfig(true);
          setErrorMsg(
            `Tidak dapat terhubung ke server token: ${displayEndpointUrl}. Periksa koneksi internet, CORS server, atau isi URL Backend API / Token LiveKit manual di panel "Konfigurasi WSS LiveKit".`
          );
        } else {
          setErrorMsg(rawMessage || `Gagal menghubungi endpoint ${displayEndpointUrl}.`);
        }
        return false;
      } finally {
        setIsLoading(false);
        setIsDeepLinkJoining(false);
      }
    },
    [
      customServerUrl,
      customApiBaseUrl,
      manualToken,
      localGps?.available,
      localGps?.lat,
      localGps?.lng,
      localGps?.latLngText,
      localGps?.location,
    ]
  );

  const hasAttemptedDeepLinkRef = useRef(false);

  // Deteksi Deep Link Join via URLSearchParams (?room=yes&sandi=yes)
  useEffect(() => {
    if (typeof window === 'undefined' || hasAttemptedDeepLinkRef.current) return;
    const params = new URLSearchParams(window.location.search);
    const roomFromUrl = params.get('room');
    const sandiFromUrl = params.get('sandi') || params.get('pwd');
    const callsignFromUrl = params.get('callsign');

    if (roomFromUrl && sandiFromUrl) {
      hasAttemptedDeepLinkRef.current = true;
      const autoCallsign = callsignFromUrl
        ? callsignFromUrl.trim()
        : generateRandomCallsign();

      setRoomName(roomFromUrl.trim());
      setSandi(sandiFromUrl.trim());
      setParticipantName(autoCallsign);
      setIsDeepLinkJoining(true);

      requestTokenAndJoin(roomFromUrl, autoCallsign, sandiFromUrl);
    }
  }, [requestTokenAndJoin]);

  const handleJoinSubmit = async (e) => {
    e.preventDefault();
    if (!participantName.trim()) return;
    await requestTokenAndJoin(roomName, participantName, sandi);
  };

  const handleLeaveCall = () => {
    setToken('');
    setAppState('LOBBY');
    if (typeof window !== 'undefined' && window.location.search) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  };

  const handleCopyDeepLink = async () => {
    if (!deepLinkUrl) return;
    try {
      await navigator.clipboard.writeText(deepLinkUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // Abaikan jika clipboard tidak diizinkan
    }
  };

  const isCallsignEmpty = !participantName.trim();

  return (
    /* PEMBUNGKUS UTAMA: Safe Area & Overflow Aman (Scrollable di Lobby, Full Fit di In-Call) */
    <div
      className={`flex flex-col w-full font-mono bg-slate-900 text-sky-300 select-none ${
        appState === 'IN_CALL'
          ? 'h-[100dvh] overflow-hidden'
          : 'min-h-[100dvh] overflow-x-hidden'
      }`}
    >
      {isDeepLinkJoining && appState === 'LOBBY' && (
        <div className="flex-1 flex flex-col items-center justify-center p-6 bg-blue-950 text-center">
          <div className="flex items-center gap-3 mb-4">
            <TacticalRadarLogo className="w-14 h-14 animate-pulse" />
            <TniAuLogo className="w-14 h-14 animate-pulse" />
          </div>
          <h2 className="text-base sm:text-xl font-bold text-sky-300 tracking-wider uppercase">
            MEMPROSES DEEP LINK UNDANGAN...
          </h2>
          <p className="text-xs sm:text-sm text-cyan-300 mt-1">
            ROOM: {roomName} · CALLSIGN: {participantName}
          </p>
          <p className="text-xs text-slate-400 mt-3 max-w-sm">
            Menghubungi endpoint /api/livekit-token dan menginisialisasi jalur WSS/SRTP LiveKit Cloud...
          </p>
        </div>
      )}

      {!isDeepLinkJoining && appState === 'LOBBY' && (
        <>
          <header className="shrink-0 bg-blue-950/95 border-b border-sky-300/30 px-3 sm:px-6 pb-2.5 pt-[calc(0.625rem+env(safe-area-inset-top))] flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1 basis-[230px]">
              <TacticalRadarLogo className="w-9 h-9 shrink-0" />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h1 className="text-sm sm:text-lg md:text-xl font-extrabold tracking-wider text-sky-300 truncate">
                    ZoomAU
                  </h1>
                  <TniAuLogo className="w-8 h-8 sm:w-9 sm:h-9 shrink-0" />
                </div>
                <p className="text-[10px] sm:text-xs text-blue-400 tracking-widest truncate">
                  SECURE COMMAND & COORDINATION TELECONFERENCE
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <PWAInstallButton />

              <button
                type="button"
                onClick={handleShareVtcLink}
                className="min-h-[40px] px-3 py-1.5 rounded-lg bg-cyan-400/15 hover:bg-cyan-400/25 border border-cyan-300/50 text-cyan-200 text-xs font-bold tracking-wider uppercase flex items-center gap-1.5 transition-colors cursor-pointer"
                title="Share Link VTC (Web Share API / Salin Clipboard)"
              >
                {shareLinkStatus ? (
                  <>
                    <Check className="w-4 h-4 text-cyan-300" />
                    <span>{shareLinkStatus}</span>
                  </>
                ) : (
                  <>
                    <Share2 className="w-4 h-4 text-cyan-300" />
                    <span>SHARE LINK VTC</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => setShowQrModal(true)}
                className="min-h-[40px] px-3 py-1.5 rounded-lg bg-sky-400/15 hover:bg-sky-400/25 border border-sky-300/50 text-sky-300 text-xs font-bold tracking-wider uppercase flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <QrCode className="w-4 h-4 text-cyan-300" />
                <span>QR UNDANGAN</span>
              </button>
            </div>
          </header>

          <main className="flex-1 flex items-center justify-center p-3 sm:p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] overflow-y-auto relative bg-gradient-to-b from-slate-900 via-blue-950/90 to-slate-900">
            <div
              className="absolute inset-0 pointer-events-none opacity-15"
              style={{
                backgroundImage:
                  'linear-gradient(to right, rgba(125,211,252,0.2) 1px, transparent 1px), linear-gradient(to bottom, rgba(125,211,252,0.2) 1px, transparent 1px)',
                backgroundSize: '32px 32px',
              }}
            />

            <div className="relative z-10 w-full max-w-lg bg-slate-900/95 border border-sky-300/40 rounded-2xl p-5 sm:p-6 shadow-[0_0_40px_rgba(56,189,248,0.18)]">
              <div className="flex items-center justify-between border-b border-sky-300/25 pb-3.5 mb-4">
                <div>
                  <span className="text-[10px] sm:text-[11px] uppercase tracking-widest text-cyan-300 font-bold flex items-center gap-1.5">
                    <Shield className="w-3.5 h-3.5 text-sky-300" />
                    OTENTIKASI JARINGAN KOMANDO
                  </span>
                  <h2 className="text-base sm:text-xl font-bold text-sky-300 tracking-wide mt-0.5">
                    TERMINAL RAPAT ZoomAU
                  </h2>
                </div>
                <div className="flex items-center gap-2">
                  <Radio className="w-6 h-6 text-blue-400 shrink-0" />
                </div>
              </div>

              {/* Panel Status Telemetri GPS Personel */}
              <div className="mb-3.5 px-3.5 py-2.5 rounded-xl bg-blue-950/80 border border-sky-300/35 flex items-start gap-2.5">
                <MapPin className="w-4 h-4 text-cyan-300 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-sky-300">
                      OVERLAY HUD TAKTIS (GPS & LOKASI)
                    </span>
                    <span className="text-[10px] text-cyan-300 font-semibold">
                      {localGps.available ? 'GPS AKTIF' : localGps.status}
                    </span>
                  </div>
                  {localGps.available && localGps.latLngText ? (
                    <div className="mt-1 space-y-0.5">
                      <p className="font-mono font-bold text-cyan-300 text-xs">
                        {localGps.latLngText}
                      </p>
                      <p className="text-[11px] text-sky-200">
                        {localGps.location || 'Mendeteksi Kecamatan/Kota via Nominatim...'}
                      </p>
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Format HUD Video: CALLSIGN | LAT,LNG | NAMA LOKASI
                    </p>
                  )}
                </div>
              </div>

              <form onSubmit={handleJoinSubmit} className="space-y-3.5">
                {/* DOKTRIN 1: CALLSIGN KOSONG DI AWAL */}
                <div>
                  <label
                    htmlFor="callsign-input"
                    className="block text-xs font-bold uppercase tracking-wider text-sky-300 mb-1 flex items-center justify-between"
                  >
                    <span>CALLSIGN / NRP PERSONEL</span>
                    {isCallsignEmpty && (
                      <span className="text-[10px] text-amber-300 font-semibold">
                        * WAJIB DIISI
                      </span>
                    )}
                  </label>
                  <input
                    id="callsign-input"
                    type="text"
                    required
                    value={participantName}
                    onChange={(e) => setParticipantName(e.target.value)}
                    autoComplete="off"
                    className="w-full px-3.5 py-2.5 text-sm font-bold tracking-wider bg-blue-950/80 border border-sky-300/45 rounded-lg text-sky-200 focus:outline-none focus:border-cyan-300"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="room-input"
                      className="block text-xs font-bold uppercase tracking-wider text-sky-300 mb-1"
                    >
                      NAMA ROOM / OPERASI
                    </label>
                    <input
                      id="room-input"
                      type="text"
                      required
                      value={roomName}
                      onChange={(e) => setRoomName(e.target.value)}
                      autoComplete="off"
                      className="w-full px-3.5 py-2.5 text-sm font-bold tracking-wider bg-blue-950/80 border border-sky-300/45 rounded-lg text-cyan-300 focus:outline-none focus:border-cyan-300"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="sandi-input"
                      className="block text-xs font-bold uppercase tracking-wider text-sky-300 mb-1 flex items-center justify-between"
                    >
                      <span>SANDI GABUNG</span>
                      <span className="text-[10px] text-cyan-300">DEFAULT: yes</span>
                    </label>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-sky-300/70 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        id="sandi-input"
                        type="text"
                        required
                        value={sandi}
                        onChange={(e) => setSandi(e.target.value)}
                        autoComplete="off"
                        className="w-full pl-9 pr-3.5 py-2.5 text-sm font-bold tracking-wider bg-blue-950/80 border border-sky-300/45 rounded-lg text-sky-200 focus:outline-none focus:border-cyan-300"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={() => setShowAdvancedConfig(!showAdvancedConfig)}
                    className="min-h-[38px] text-[11px] text-blue-400 hover:text-sky-300 flex items-center gap-1.5 cursor-pointer"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>
                      {showAdvancedConfig
                        ? 'Sembunyikan Server LiveKit'
                        : 'Konfigurasi WSS LiveKit'}
                    </span>
                  </button>

                  <span className="inline-flex items-center gap-1.5 text-[10px] px-2.5 py-1 rounded-lg bg-sky-500/15 border border-sky-400/40 text-sky-200 font-bold uppercase tracking-wider">
                    <Video className="w-3.5 h-3.5 text-cyan-300" />
                    <span>MODE VIDEO AKTIF</span>
                  </span>
                </div>

                {/* Input Opsional Passphrase AES-256-GCM (Data Channel & File Ekspor) */}
                <div className="p-3 rounded-xl bg-emerald-950/25 border border-emerald-400/30 space-y-1.5">
                  <label
                    htmlFor="lobby-aes-passphrase"
                    className="block text-[10px] font-bold uppercase tracking-wider text-emerald-300 flex items-center justify-between gap-2"
                  >
                    <span className="flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5" />
                      <span>Passphrase AES-256-GCM (Opsional — Data/File)</span>
                    </span>
                    <span className={encryptionPassphrase.trim() ? 'text-emerald-200' : 'text-slate-400'}>
                      {encryptionPassphrase.trim() ? 'AKTIF' : 'NONAKTIF'}
                    </span>
                  </label>
                  <div className="relative">
                    <input
                      id="lobby-aes-passphrase"
                      type={showLobbyPassphrase ? 'text' : 'password'}
                      value={encryptionPassphrase}
                      onChange={(e) => setEncryptionPassphrase(e.target.value)}
                      autoComplete="new-password"
                      placeholder="Kosongkan jika tidak perlu enkripsi lokal chat/file"
                      className="w-full pl-3 pr-10 py-2 min-h-[40px] text-xs font-mono bg-slate-950/80 border border-emerald-400/35 rounded-lg text-emerald-100 placeholder-slate-500 focus:outline-none focus:border-emerald-300"
                    />
                    <button
                      type="button"
                      onClick={() => setShowLobbyPassphrase((p) => !p)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-emerald-300/80 hover:text-emerald-200 cursor-pointer"
                      title={showLobbyPassphrase ? 'Sembunyikan' : 'Tampilkan'}
                    >
                      {showLobbyPassphrase ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                  <p className="text-[10px] text-slate-400 leading-snug">
                    Hanya di memori sesi (tidak di-hardcode/disimpan). Transport suara/video menggunakan <strong>WSS/SRTP</strong> LiveKit Cloud.
                  </p>
                </div>

                {showAdvancedConfig && (
                  <div className="space-y-2.5 p-3 rounded-xl bg-blue-950/60 border border-sky-300/30">
                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-sky-300 mb-1">
                        URL Server WSS LiveKit
                      </label>
                      <input
                        type="text"
                        value={customServerUrl}
                        onChange={(e) => setCustomServerUrl(e.target.value)}
                        placeholder={DEFAULT_LIVEKIT_WSS_URL}
                        className="w-full px-3 py-2 text-xs bg-slate-950/80 border border-sky-300/40 rounded-lg text-sky-200 placeholder-slate-500 focus:outline-none focus:border-cyan-300"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-sky-300 mb-1">
                        URL Backend API Token (untuk APK / Hosting Terpisah)
                      </label>
                      <input
                        type="url"
                        value={customApiBaseUrl}
                        onChange={(e) => setCustomApiBaseUrl(e.target.value)}
                        placeholder={DEFAULT_CAPACITOR_API_BASE_URL}
                        className="w-full px-3 py-2 text-xs bg-slate-950/80 border border-sky-300/40 rounded-lg text-sky-200 placeholder-slate-500 focus:outline-none focus:border-cyan-300"
                      />
                    </div>

                    <div>
                      <label className="block text-[10px] font-bold uppercase tracking-wider text-cyan-300 mb-1">
                        Token LiveKit Manual (Opsional — Langsung Konek Tanpa /api/livekit-token)
                      </label>
                      <textarea
                        rows={2}
                        value={manualToken}
                        onChange={(e) => setManualToken(e.target.value)}
                        placeholder="Tempel JWT token LiveKit jika server /api/livekit-token tidak tersedia"
                        className="w-full px-3 py-2 text-[11px] font-mono bg-slate-950/80 border border-cyan-300/40 rounded-lg text-sky-200 placeholder-slate-500 focus:outline-none focus:border-cyan-300 resize-none"
                      />
                    </div>
                  </div>
                )}

                {errorMsg && (
                  <div className="p-3 rounded-lg bg-red-950/80 border border-red-400/60 text-red-200 text-xs flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                {/* DOKTRIN 1: TOMBOL "GABUNG RAPAT" DISABLED JIKA CALLSIGN KOSONG & TOMBOL "SHARE LINK VTC" */}
                <div className="pt-2 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="submit"
                    disabled={isLoading || isCallsignEmpty}
                    className="w-full py-3 px-4 rounded-xl font-bold text-xs tracking-wider uppercase bg-sky-400 hover:bg-sky-300 text-slate-950 border border-cyan-300 shadow-[0_0_20px_rgba(56,189,248,0.3)] transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:shadow-none"
                  >
                    {isLoading ? 'MENGHUBUNGKAN...' : 'GABUNG RAPAT'}
                  </button>

                  <button
                    type="button"
                    onClick={handleShareVtcLink}
                    className="w-full py-3 px-4 rounded-xl font-bold text-xs tracking-wider uppercase bg-blue-950 hover:bg-blue-900 text-cyan-300 border border-cyan-300/60 flex items-center justify-center gap-2 transition-all cursor-pointer"
                  >
                    {shareLinkStatus ? (
                      <>
                        <Check className="w-4 h-4 text-cyan-300 shrink-0" />
                        <span>{shareLinkStatus}</span>
                      </>
                    ) : (
                      <>
                        <Share2 className="w-4 h-4 text-cyan-300 shrink-0" />
                        <span>SHARE LINK VTC</span>
                      </>
                    )}
                  </button>
                </div>
              </form>

              <div className="mt-4 pt-3 border-t border-sky-300/20 flex flex-wrap items-center justify-between gap-2 text-[10px] sm:text-[11px] text-blue-400">
                <span className="inline-flex items-center gap-1.5 text-emerald-300 font-semibold">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  WSS/SRTP LiveKit Cloud
                  {encryptionPassphrase.trim() ? ' · AES-256-GCM (DATA/FILE)' : ''}
                </span>
                <span>ZoomAU · TNI AU</span>
              </div>
            </div>
          </main>
        </>
      )}

      {appState === 'IN_CALL' && token && serverUrl && (
        <LiveKitRoom
          video={true}
          audio={true}
          token={token}
          serverUrl={serverUrl}
          connect={true}
          options={{
            adaptiveStream: true,
            dynacast: true,
            videoCaptureDefaults: {
              resolution: VideoPresets.h360.resolution,
              facingMode: 'user',
            },
            audioCaptureDefaults: {
              autoGainControl: true,
              echoCancellation: true,
              noiseSuppression: true,
            },
            publishDefaults: {
              simulcast: true,
              dtx: true,
              red: true,
              videoSimulcastLayers: [VideoPresets.h180, VideoPresets.h360],
              videoEncoding: {
                maxBitrate: 350_000,
                maxFramerate: 15,
              },
              screenShareEncoding: {
                maxBitrate: 1_200_000,
                maxFramerate: 15,
              },
            },
          }}
          connectOptions={{
            autoSubscribe: false,
          }}
          data-lk-theme="default"
          onDisconnected={handleLeaveCall}
          onError={(err) => {
            console.error('[ZoomAU LiveKit Room Error]:', err);
            setErrorMsg(err?.message || 'Koneksi ke server LiveKit terputus.');
          }}
          className="!h-full !w-full !overflow-hidden flex flex-col"
        >
          <InCallWorkspace
            roomName={roomName}
            participantName={participantName}
            onUpdateParticipantName={setParticipantName}
            localGps={localGps}
            onLeave={handleLeaveCall}
            onOpenQrModal={() => setShowQrModal(true)}
            onShareVtcLink={handleShareVtcLink}
            shareLinkStatus={shareLinkStatus}
            encryptionPassphrase={encryptionPassphrase}
            onChangeEncryptionPassphrase={setEncryptionPassphrase}
          />
        </LiveKitRoom>
      )}

      {showQrModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-sm max-h-[90dvh] overflow-y-auto bg-slate-900 border border-sky-300/50 rounded-2xl p-5 shadow-[0_0_45px_rgba(56,189,248,0.25)] flex flex-col items-center text-center gap-3.5">
            <div className="w-full flex items-center justify-between border-b border-sky-300/25 pb-2.5">
              <div className="text-left">
                <h3 className="text-xs sm:text-sm font-bold text-sky-300 tracking-wider uppercase">
                  QR UNDANGAN RAPAT (DEEP LINK)
                </h3>
                <p className="text-[10px] text-cyan-300">
                  SCAN DENGAN KAMERA HP · AUTO-JOIN TANPA APK
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowQrModal(false)}
                className="p-1.5 rounded-lg bg-blue-950 border border-sky-300/30 text-sky-300 hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-2xl bg-white border-4 border-sky-300 shadow-lg flex items-center justify-center">
              <img
                src={qrCodeImageUrl}
                alt={`QR Undangan Room ${cleanRoomParam}`}
                width={200}
                height={200}
                referrerPolicy="no-referrer"
                className="w-[200px] h-[200px] object-contain"
              />
            </div>

            <div className="w-full p-3 rounded-xl bg-blue-950/90 border border-sky-300/35 text-xs space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-blue-400">ROOM OPERASI:</span>
                <span className="text-sky-300 font-bold">{cleanRoomParam}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-blue-400">SANDI GABUNG:</span>
                <span className="text-cyan-300 font-bold">{cleanSandiParam}</span>
              </div>
            </div>

            <div className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-sky-300/30 text-[10px] text-sky-300 break-all">
              {deepLinkUrl}
            </div>

            <button
              type="button"
              onClick={handleCopyDeepLink}
              className="w-full py-2.5 px-4 rounded-xl bg-sky-400 hover:bg-sky-300 text-slate-950 font-bold text-xs tracking-wider uppercase flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              {copiedLink ? (
                <>
                  <Check className="w-4 h-4" />
                  <span>LINK UNDANGAN TERSALIN</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4" />
                  <span>SALIN LINK UNDANGAN</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
