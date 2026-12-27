/**
 * Авторизация: Секретный ключ + Face ID (WebAuthn platform authenticator)
 * и автоматическая блокировка после ухода в фон.
 */

const CONFIG_KEY = 'coach_pwa_config_v1';
const LAST_ACTIVE_KEY = 'coach_pwa_last_active_v1';

const DEFAULT_CONFIG = {
  scriptUrl: '',
  token: '',
  demoMode: false,
  faceIdEnabled: false,
  faceIdCredId: '',
  autoLockMinutes: 15
};

function bufToBase64Url(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBuf(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(str.length / 4) * 4, '=');
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

export function loadConfig() {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return { ...DEFAULT_CONFIG };
    return { ...DEFAULT_CONFIG, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function saveConfig(patch) {
  const next = { ...loadConfig(), ...patch };
  localStorage.setItem(CONFIG_KEY, JSON.stringify(next));
  return next;
}

export function clearConfig() {
  localStorage.removeItem(CONFIG_KEY);
  localStorage.removeItem(LAST_ACTIVE_KEY);
}

export function isConfigured(cfg = loadConfig()) {
  if (cfg.demoMode) return true;
  return Boolean(cfg.scriptUrl && cfg.token);
}

export function markActive() {
  localStorage.setItem(LAST_ACTIVE_KEY, String(Date.now()));
}

export function shouldAutoLock(cfg = loadConfig()) {
  if (!cfg.faceIdEnabled || !cfg.faceIdCredId) return false;
  const mins = Number(cfg.autoLockMinutes ?? 15);
  if (mins <= 0) return false;
  const last = Number(localStorage.getItem(LAST_ACTIVE_KEY) || 0);
  if (!last) return true;
  return Date.now() - last > mins * 60 * 1000;
}

export async function isFaceIdAvailable() {
  try {
    if (!window.PublicKeyCredential) return false;
    if (typeof window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable !== 'function') {
      return false;
    }
    return await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

export async function registerFaceId() {
  const available = await isFaceIdAvailable();
  if (!available) {
    throw new Error('Face ID / биометрия недоступна на этом устройстве или в этом браузере.');
  }

  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const userId = crypto.getRandomValues(new Uint8Array(16));

  const credential = await navigator.credentials.create({
    publicKey: {
      challenge,
      rp: { name: 'Тренировки — Панель тренера' },
      user: {
        id: userId,
        name: 'coach-owner',
        displayName: 'Тренер'
      },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },   // ES256
        { type: 'public-key', alg: -257 }  // RS256
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        userVerification: 'required',
        residentKey: 'preferred'
      },
      timeout: 60000
    }
  });

  if (!credential || !credential.rawId) {
    throw new Error('Не удалось зарегистрировать Face ID.');
  }

  const credId = bufToBase64Url(credential.rawId);
  saveConfig({ faceIdEnabled: true, faceIdCredId: credId });
  markActive();
  return credId;
}

export async function verifyFaceId() {
  const cfg = loadConfig();
  if (!cfg.faceIdCredId) {
    throw new Error('Face ID ещё не привязан.');
  }
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge,
      allowCredentials: [
        {
          id: base64UrlToBuf(cfg.faceIdCredId),
          type: 'public-key'
        }
      ],
      userVerification: 'required',
      timeout: 60000
    }
  });

  if (!assertion) {
    throw new Error('Проверка Face ID отменена.');
  }
  markActive();
  return true;
}

export function disableFaceId() {
  saveConfig({ faceIdEnabled: false, faceIdCredId: '' });
}
