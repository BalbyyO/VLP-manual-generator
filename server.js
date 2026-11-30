const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const JSZip = require('jszip');
const QRCode = require('qrcode');
const VLPFormatter = require('./public/vlp-formatter.js');

const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY === 'true') {
  app.set('trust proxy', 1);
}
const PORT = Number(process.env.PORT) || 8080;
const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(__dirname, 'data');

const SESSIONS_DIR = path.join(DATA_DIR, 'sessions');
const PROJECTS_DIR = path.join(DATA_DIR, 'projects');
const USERS_DATA_DIR = path.join(DATA_DIR, 'users');
const SHARED_SESSIONS_DIR = path.join(DATA_DIR, 'shared-sessions');
const IMAGES_DIR = path.join(DATA_DIR, 'images');
const AUTOSAVE_FILE = path.join(SESSIONS_DIR, 'autosave.json');

const SECRET_KEY_FILE = path.join(DATA_DIR, '.secret_key');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const GROUPS_FILE = path.join(DATA_DIR, 'groups.json');
const AUTH_CONFIG_FILE = path.join(DATA_DIR, 'auth-config.json');
const AUDIT_FILE = path.join(DATA_DIR, 'audit-log.json');

fs.mkdirSync(SESSIONS_DIR, { recursive: true });
fs.mkdirSync(PROJECTS_DIR, { recursive: true });
fs.mkdirSync(USERS_DATA_DIR, { recursive: true });
fs.mkdirSync(SHARED_SESSIONS_DIR, { recursive: true });
fs.mkdirSync(IMAGES_DIR, { recursive: true });

/* =========================================================================
 * Cryptographic Master Key, HKDF Subkeys, AES-256-GCM PII & Async scrypt
 * ========================================================================= */
function loadOrCreateMasterKey() {
  if (process.env.APP_SECRET_KEY !== undefined && String(process.env.APP_SECRET_KEY).trim() !== '') {
    const rawSecret = String(process.env.APP_SECRET_KEY).trim();
    if (rawSecret.length < 32) {
      throw new Error('APP_SECRET_KEY must be at least 32 characters long');
    }
    return crypto.createHash('sha256').update(rawSecret, 'utf8').digest();
  }
  if (fs.existsSync(SECRET_KEY_FILE)) {
    try { fs.chmodSync(SECRET_KEY_FILE, 0o600); } catch (_ignore) {}
    const rawHex = fs.readFileSync(SECRET_KEY_FILE, 'utf8').trim();
    if (/^[0-9a-fA-F]{64}$/.test(rawHex)) {
      return Buffer.from(rawHex, 'hex');
    }
  }
  const key = crypto.randomBytes(32);
  fs.writeFileSync(SECRET_KEY_FILE, key.toString('hex'), { encoding: 'utf8', mode: 0o600 });
  try { fs.chmodSync(SECRET_KEY_FILE, 0o600); } catch (_ignore) {}
  return key;
}

function deriveSubkey(masterKey, info) {
  return Buffer.from(
    crypto.hkdfSync(
      'sha256',
      masterKey,
      Buffer.from('vlp-hkdf-salt-v2', 'utf8'),
      Buffer.from(info, 'utf8'),
      32
    )
  );
}

const MASTER_KEY = loadOrCreateMasterKey();
const PII_ENC_KEY = deriveSubkey(MASTER_KEY, 'vlp-aes-256-gcm-pii-v2');
const BLIND_IDX_KEY = deriveSubkey(MASTER_KEY, 'vlp-hmac-blind-index-v2');
const SESSION_JWT_KEY = deriveSubkey(MASTER_KEY, 'vlp-hmac-session-jwt-v2');
const API_KEY_HMAC_KEY = deriveSubkey(MASTER_KEY, 'vlp-hmac-api-key-v2');

const PII_AAD_V1 = Buffer.from('vlp-pii-v1', 'utf8');
const PII_AAD_V2 = Buffer.from('vlp-pii-v2', 'utf8');

function timingSafeHexEqual(a, b) {
  if (!a || !b || typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function encryptPii(plaintext) {
  if (plaintext == null || plaintext === '') return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', PII_ENC_KEY, iv);
  cipher.setAAD(PII_AAD_V2);
  const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return 'enc:v2:' + iv.toString('hex') + ':' + tag.toString('hex') + ':' + encrypted.toString('hex');
}

function decryptPii(payload) {
  if (!payload || typeof payload !== 'string') return '';
  const isV2 = payload.startsWith('enc:v2:');
  const isV1 = payload.startsWith('enc:v1:');
  if (!isV2 && !isV1) return '';
  try {
    const parts = payload.split(':');
    if (parts.length !== 5) return '';
    const iv = Buffer.from(parts[2], 'hex');
    const tag = Buffer.from(parts[3], 'hex');
    const enc = Buffer.from(parts[4], 'hex');
    const key = isV2 ? PII_ENC_KEY : MASTER_KEY;
    const aad = isV2 ? PII_AAD_V2 : PII_AAD_V1;
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
  } catch (_err) {
    return '';
  }
}

function blindIndex(value) {
  return crypto.createHmac('sha256', BLIND_IDX_KEY)
    .update('idx:' + String(value || '').trim().toLowerCase(), 'utf8')
    .digest('hex');
}

function blindIndexLegacyV1(value) {
  return crypto.createHmac('sha256', MASTER_KEY)
    .update('idx:' + String(value || '').trim().toLowerCase(), 'utf8')
    .digest('hex');
}

function matchesUserIdentifierIndex(user, value) {
  const v2 = blindIndex(value);
  const v1 = blindIndexLegacyV1(value);
  return (
    timingSafeHexEqual(user.emailIndex, v2) ||
    timingSafeHexEqual(user.emailIndex, v1) ||
    timingSafeHexEqual(user.usernameIndex, v2) ||
    timingSafeHexEqual(user.usernameIndex, v1)
  );
}

function matchesEmailIndex(user, email) {
  return timingSafeHexEqual(user.emailIndex, blindIndex(email)) ||
    timingSafeHexEqual(user.emailIndex, blindIndexLegacyV1(email));
}

function matchesUsernameIndex(user, username) {
  return timingSafeHexEqual(user.usernameIndex, blindIndex(username)) ||
    timingSafeHexEqual(user.usernameIndex, blindIndexLegacyV1(username));
}

function upgradeLegacyUserToV2(user) {
  if (!user || typeof user !== 'object') return false;
  let changed = false;
  ['nameEnc', 'emailEnc', 'usernameEnc', 'mfaSecretEnc', 'pendingMfaSecretEnc'].forEach(function (field) {
    if (typeof user[field] === 'string' && user[field].startsWith('enc:v1:')) {
      const plain = decryptPii(user[field]);
      if (plain) {
        user[field] = encryptPii(plain);
        changed = true;
      }
    }
  });
  const emailPlain = decryptPii(user.emailEnc);
  if (emailPlain) {
    const v2EmailIdx = blindIndex(emailPlain);
    if (!timingSafeHexEqual(user.emailIndex, v2EmailIdx)) {
      user.emailIndex = v2EmailIdx;
      changed = true;
    }
  }
  const usernamePlain = decryptPii(user.usernameEnc);
  if (usernamePlain) {
    const v2UserIdx = blindIndex(usernamePlain);
    if (!timingSafeHexEqual(user.usernameIndex, v2UserIdx)) {
      user.usernameIndex = v2UserIdx;
      changed = true;
    }
  }
  return changed;
}

const SCRYPT_OPTS = { N: 16384, r: 8, p: 1, maxmem: 33554432 };

function hashPasswordSync(password) {
  const pw = String(password || '');
  const salt = crypto.randomBytes(32);
  const derived = crypto.scryptSync(pw, salt, 64, SCRYPT_OPTS);
  return 'scrypt$' + salt.toString('hex') + '$' + derived.toString('hex');
}

function hashPasswordAsync(password) {
  return new Promise(function (resolve, reject) {
    const pw = String(password || '');
    const salt = crypto.randomBytes(32);
    crypto.scrypt(pw, salt, 64, SCRYPT_OPTS, function (err, derived) {
      if (err) return reject(err);
      resolve('scrypt$' + salt.toString('hex') + '$' + derived.toString('hex'));
    });
  });
}

function verifyPasswordAsync(password, storedHash) {
  return new Promise(function (resolve) {
    if (!storedHash || typeof storedHash !== 'string') return resolve(false);
    const parts = storedHash.split('$');
    if (parts.length !== 3 || parts[0] !== 'scrypt') return resolve(false);
    try {
      const salt = Buffer.from(parts[1], 'hex');
      const expected = Buffer.from(parts[2], 'hex');
      if (salt.length !== 32 || expected.length !== 64) return resolve(false);
      crypto.scrypt(String(password || ''), salt, 64, SCRYPT_OPTS, function (err, actual) {
        if (err || !actual || actual.length !== expected.length) return resolve(false);
        resolve(crypto.timingSafeEqual(actual, expected));
      });
    } catch (_err) {
      resolve(false);
    }
  });
}

function hashApiKey(rawKey) {
  return crypto.createHmac('sha256', API_KEY_HMAC_KEY).update('apikey:' + String(rawKey || ''), 'utf8').digest('hex');
}

function hashApiKeyLegacyV1(rawKey) {
  return crypto.createHmac('sha256', MASTER_KEY).update('apikey:' + String(rawKey || ''), 'utf8').digest('hex');
}

let usersLockChain = Promise.resolve();
function withUsersLock(fn) {
  const next = usersLockChain.then(fn, fn);
  usersLockChain = next.catch(function () {});
  return next;
}

/* =========================================================================
 * Offline RFC 6238 TOTP Multi-Factor Authentication Helpers
 * ========================================================================= */
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function generateBase32Secret(byteLen) {
  const bytes = crypto.randomBytes(byteLen || 20);
  let bits = 0;
  let value = 0;
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

function decodeBase32(str) {
  const clean = String(str || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (let i = 0; i < clean.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(clean[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function computeTotpCode(secretBase32, counter) {
  const key = decodeBase32(secretBase32);
  const msg = Buffer.alloc(8);
  msg.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  msg.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac('sha1', key).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const bin =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(bin % 1000000).padStart(6, '0');
}

function verifyTotpCodeDetailed(secretBase32, code) {
  const clean = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean) || !secretBase32) return { valid: false, step: null };
  const step = Math.floor(Date.now() / 30000);
  const codeBuf = Buffer.from(clean, 'utf8');
  let matchedStep = null;
  for (let w = -1; w <= 1; w++) {
    const candidateStep = step + w;
    const expected = Buffer.from(computeTotpCode(secretBase32, candidateStep), 'utf8');
    if (crypto.timingSafeEqual(codeBuf, expected) && matchedStep === null) {
      matchedStep = candidateStep;
    }
  }
  return { valid: matchedStep !== null, step: matchedStep };
}

function verifyTotpCode(secretBase32, code) {
  return verifyTotpCodeDetailed(secretBase32, code).valid;
}

/* =========================================================================
 * Duration Parsing, Signed Session Tokens & Cookies
 * ========================================================================= */
function parseDurationMs(expr) {
  const s = String(expr || '4w').trim().toLowerCase();
  if (s === '-1') return 90 * 24 * 60 * 60 * 1000;
  const m = s.match(/^(\d+)\s*([smhdw])$/);
  if (!m) return 28 * 24 * 60 * 60 * 1000;
  const n = Number(m[1]);
  const mult = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
    w: 7 * 24 * 60 * 60 * 1000
  }[m[2]];
  return Math.min(90 * 24 * 60 * 60 * 1000, Math.max(60 * 1000, n * mult));
}

function toBase64Url(input) {
  return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(input) {
  const padded = String(input || '').replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(padded, 'base64');
}

function signSessionToken(user, durationExpr) {
  const now = Date.now();
  const ttlMs = parseDurationMs(durationExpr);
  const headerB64 = toBase64Url(JSON.stringify({ alg: 'HS256', typ: 'VLP', kid: 'v2' }));
  const payloadB64 = toBase64Url(JSON.stringify({
    sub: user.id,
    role: user.role,
    sv: user.sessionVersion || 1,
    iat: now,
    exp: now + ttlMs
  }));
  const signingInput = headerB64 + '.' + payloadB64;
  const sigB64 = toBase64Url(crypto.createHmac('sha256', SESSION_JWT_KEY).update(signingInput).digest());
  return { token: signingInput + '.' + sigB64, maxAgeSec: Math.floor(ttlMs / 1000) };
}

function verifyTokenSignature(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(fromBase64Url(parts[0]).toString('utf8'));
    if (!header || header.alg !== 'HS256') return null;
    const key = header.kid === 'v2' ? SESSION_JWT_KEY : MASTER_KEY;
    const signingInput = parts[0] + '.' + parts[1];
    const expectedSig = toBase64Url(crypto.createHmac('sha256', key).update(signingInput).digest());
    const a = Buffer.from(parts[2], 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const payload = JSON.parse(fromBase64Url(parts[1]).toString('utf8'));
    if (!payload || !payload.sub || typeof payload.exp !== 'number' || payload.exp <= Date.now()) {
      return null;
    }
    return payload;
  } catch (_err) {
    return null;
  }
}

function parseCookies(req) {
  const header = req.headers && req.headers.cookie;
  const out = {};
  if (!header) return out;
  String(header).split(';').forEach(function (pair) {
    const idx = pair.indexOf('=');
    if (idx === -1) return;
    const k = pair.slice(0, idx).trim();
    const v = pair.slice(idx + 1).trim();
    if (k) {
      try { out[k] = decodeURIComponent(v); } catch (_e) { out[k] = v; }
    }
  });
  return out;
}

function setSessionCookie(req, res, token, maxAgeSec) {
  const isHttps = Boolean(req.secure);
  const attrs = [
    'vlp_session=' + encodeURIComponent(token),
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    'Max-Age=' + String(Math.max(0, maxAgeSec || 0))
  ];
  if (isHttps) attrs.push('Secure');
  res.setHeader('Set-Cookie', attrs.join('; '));
}

function clearSessionCookie(req, res) {
  const isHttps = Boolean(req.secure);
  const attrs = ['vlp_session=', 'Path=/', 'HttpOnly', 'SameSite=Strict', 'Max-Age=0'];
  if (isHttps) attrs.push('Secure');
  res.setHeader('Set-Cookie', attrs.join('; '));
}

/* =========================================================================
 * File Utilities & Persistent Auth/Group/Config Stores
 * ========================================================================= */
function sanitizeId(input) {
  const cleaned = String(input || '').replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '');
  return cleaned || ('session-' + Date.now());
}

function sanitizeFilename(input) {
  const base = path.basename(String(input || '').trim());
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return crypto.randomUUID() + '.png';
  }
  return cleaned;
}

function atomicWriteJson(filePath, data) {
  const suffix = '.' + process.pid + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
  const tmpPath = filePath + suffix;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
}

function readJsonSafe(filePath) {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (_err) {
    return null;
  }
}

function listDirFilesSafe(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(function (f) {
    const full = path.join(dir, f);
    return fs.statSync(full).isFile();
  });
}

function defaultAuthConfig() {
  return {
    defaultUserRole: 'pending',
    defaultGroupId: '',
    enableLoginForm: true,
    enableSignUp: true,
    enableApiKeys: false,
    jwtExpiration: '4w',
    requireMfa: false,
    showAdminDetails: true,
    adminContactEmail: '',
    pendingOverlayTitle: '',
    pendingOverlayContent: '',
    ldapEnabled: false,
    ldapServerUrl: '',
    ldapBindDn: '',
    ldapBindPasswordEnc: '',
    ldapSearchBase: '',
    ldapSearchAttr: 'mail',
    enableOauthPersistentConfig: process.env.ENABLE_OAUTH_PERSISTENT_CONFIG === 'true',
    oauthEnabled: false,
    oauthProviderName: 'SSO',
    oauthProviderUrl: 'https://accounts.google.com/.well-known/openid-configuration',
    oauthClientId: '',
    oauthClientSecretEnc: '',
    oauthRedirectUri: '',
    oauthScopes: 'openid email profile',
    oauthEmailClaim: 'email',
    oauthUsernameClaim: 'name',
    oauthPictureClaim: 'picture',
    oauthSubClaim: 'sub',
    oauthSignup: false,
    oauthMergeByEmail: false,
    oauthAutoRedirect: false,
    oauthAllowedDomains: '*',
    oauthRoleMapping: false,
    oauthGroupMapping: false,
    oauthUpdateEmail: false,
    oauthUpdateName: false,
    oauthUpdatePicture: false
  };
}

function loadAuthConfig() {
  const stored = readJsonSafe(AUTH_CONFIG_FILE);
  return Object.assign(defaultAuthConfig(), stored || {});
}

function saveAuthConfig(cfg) {
  atomicWriteJson(AUTH_CONFIG_FILE, cfg);
}

function getSafeAuthConfigForAdmin(cfg) {
  const copy = Object.assign({}, cfg);
  copy.hasOauthClientSecret = Boolean(cfg.oauthClientSecretEnc);
  copy.oauthClientSecret = '';
  delete copy.oauthClientSecretEnc;
  copy.hasLdapBindPassword = Boolean(cfg.ldapBindPasswordEnc);
  copy.ldapBindPassword = '';
  delete copy.ldapBindPasswordEnc;
  return copy;
}

function getPublicAuthConfig(cfg, users) {
  let contactEmail = cfg.adminContactEmail || '';
  if (!contactEmail && cfg.showAdminDetails && Array.isArray(users)) {
    const firstAdmin = users.find(function (u) { return u.role === 'admin'; });
    if (firstAdmin) contactEmail = decryptPii(firstAdmin.emailEnc);
  }
  return {
    defaultUserRole: cfg.defaultUserRole,
    enableLoginForm: Boolean(cfg.enableLoginForm),
    enableSignUp: Boolean(cfg.enableSignUp),
    enableApiKeys: Boolean(cfg.enableApiKeys),
    requireMfa: Boolean(cfg.requireMfa),
    showAdminDetails: Boolean(cfg.showAdminDetails),
    adminContactEmail: cfg.showAdminDetails ? contactEmail : '',
    pendingOverlayTitle: cfg.pendingOverlayTitle || '',
    pendingOverlayContent: cfg.pendingOverlayContent || '',
    ldapEnabled: Boolean(cfg.ldapEnabled),
    oauthEnabled: Boolean(cfg.oauthEnabled),
    oauthProviderName: cfg.oauthProviderName || 'SSO'
  };
}

function loadUsers() {
  const data = readJsonSafe(USERS_FILE);
  return Array.isArray(data) ? data : [];
}

function saveUsers(users) {
  atomicWriteJson(USERS_FILE, users);
}

function loadGroups() {
  const data = readJsonSafe(GROUPS_FILE);
  return Array.isArray(data) ? data : [];
}

function saveGroups(groups) {
  atomicWriteJson(GROUPS_FILE, groups);
}

function appendAuditEvent(eventType, actorId, targetId, detail) {
  const list = readJsonSafe(AUDIT_FILE);
  const events = Array.isArray(list) ? list : [];
  events.unshift({
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    event: String(eventType || 'INFO'),
    actorId: actorId || 'system',
    targetId: targetId || '',
    detail: String(detail || '')
  });
  if (events.length > 200) events.length = 200;
  try { atomicWriteJson(AUDIT_FILE, events); } catch (_ignore) {}
}

function sanitizeUserView(user) {
  if (!user) return null;
  return {
    id: user.id,
    name: decryptPii(user.nameEnc),
    email: decryptPii(user.emailEnc),
    username: decryptPii(user.usernameEnc),
    role: user.role || 'pending',
    groupId: user.groupId || '',
    hasApiKey: Boolean(user.apiKeyHash),
    mfaEnabled: Boolean(user.mfaEnabled && user.mfaSecretEnc),
    createdAt: user.createdAt || '',
    lastActiveAt: user.lastActiveAt || ''
  };
}

function bootstrapAdminFromEnvIfNeeded() {
  const users = loadUsers();
  if (users.length > 0) return;
  const email = process.env.ADMIN_EMAIL && String(process.env.ADMIN_EMAIL).trim();
  const password = process.env.ADMIN_PASSWORD && String(process.env.ADMIN_PASSWORD);
  if (!email || !password || password.length < 8) return;

  const username = (process.env.ADMIN_USERNAME && String(process.env.ADMIN_USERNAME).trim()) || email.split('@')[0] || 'admin';
  const name = (process.env.ADMIN_NAME && String(process.env.ADMIN_NAME).trim()) || 'Administrator';
  const adminUser = {
    id: crypto.randomUUID(),
    nameEnc: encryptPii(name),
    emailEnc: encryptPii(email.toLowerCase()),
    usernameEnc: encryptPii(username.toLowerCase()),
    emailIndex: blindIndex(email),
    usernameIndex: blindIndex(username),
    passwordHash: hashPasswordSync(password),
    role: 'admin',
    groupId: '',
    apiKeyHash: '',
    apiKeySessionVersion: 1,
    mfaEnabled: false,
    mfaSecretEnc: '',
    lastLoginTotpStep: -1,
    sessionVersion: 1,
    createdAt: new Date().toISOString(),
    lastActiveAt: new Date().toISOString()
  };
  saveUsers([adminUser]);
  appendAuditEvent('ADMIN_ENV_BOOTSTRAP', 'system', adminUser.id, 'Bootstrapped initial admin from environment variables');
}

bootstrapAdminFromEnvIfNeeded();

/* =========================================================================
 * Bounded Rate Limiter (Memory-Backed Brute-Force Protection)
 * ========================================================================= */
const loginAttempts = new Map();
const MAX_RATE_ENTRIES = 5000;
const MAX_LOGIN_FAILS = 8;
const LOCK_WINDOW_MS = 15 * 60 * 1000;
const LOCK_DURATION_MS = 5 * 60 * 1000;

function pruneRateLimiterMap(now) {
  if (loginAttempts.size < MAX_RATE_ENTRIES) return;
  for (const [k, rec] of loginAttempts.entries()) {
    if ((rec.lockedUntil && rec.lockedUntil <= now) || (now - rec.firstAttemptAt > LOCK_WINDOW_MS)) {
      loginAttempts.delete(k);
    }
    if (loginAttempts.size < MAX_RATE_ENTRIES) return;
  }
  const oldestKey = loginAttempts.keys().next().value;
  if (oldestKey !== undefined) loginAttempts.delete(oldestKey);
}

function checkLoginRateLimit(key, maxFailsOverride) {
  const rec = loginAttempts.get(key);
  if (!rec) return { blocked: false };
  const now = Date.now();
  if (rec.lockedUntil && rec.lockedUntil > now) {
    return { blocked: true, retryAfterSec: Math.ceil((rec.lockedUntil - now) / 1000) };
  }
  if (now - rec.firstAttemptAt > LOCK_WINDOW_MS) {
    loginAttempts.delete(key);
    return { blocked: false };
  }
  if (typeof maxFailsOverride === 'number' && rec.count >= maxFailsOverride) {
    rec.lockedUntil = now + LOCK_DURATION_MS;
    return { blocked: true, retryAfterSec: Math.ceil(LOCK_DURATION_MS / 1000) };
  }
  return { blocked: false };
}

function recordLoginFailure(key, maxFailsOverride) {
  const now = Date.now();
  const limit = typeof maxFailsOverride === 'number' ? maxFailsOverride : MAX_LOGIN_FAILS;
  let rec = loginAttempts.get(key);
  if (!rec || now - rec.firstAttemptAt > LOCK_WINDOW_MS) {
    pruneRateLimiterMap(now);
    rec = { count: 0, firstAttemptAt: now, lockedUntil: 0 };
  }
  rec.count += 1;
  if (rec.count >= limit) {
    rec.lockedUntil = now + LOCK_DURATION_MS;
  }
  loginAttempts.set(key, rec);
}

function clearLoginFailure(key) {
  loginAttempts.delete(key);
}

/* =========================================================================
 * Middleware: Security Headers, CVE-2026-111497 Mitigation, CSRF & Auth
 * ========================================================================= */
const APP_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'"
].join('; ');

app.use(function (req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  if (!req.path.startsWith('/api/images/')) {
    res.setHeader('Content-Security-Policy', APP_CSP);
  }
  if (req.secure) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  if (req.path.startsWith('/api/')) {
    res.setHeader('Cache-Control', 'no-store');
  }
  next();
});

// Neutralize CVE-2026-111497 ("Node2Shell") compressed body inflation on API endpoints
app.use('/api', function (req, res, next) {
  const enc = String(req.headers['content-encoding'] || '').trim().toLowerCase();
  if (enc && enc !== 'identity') {
    return res.status(415).json({ ok: false, error: 'Compressed request bodies are not supported' });
  }
  next();
});

const smallJsonParser = express.json({ limit: '64kb', inflate: false });
const largeJsonParser = express.json({ limit: '100mb', inflate: false });
const largeZipParser = express.raw({ type: ['application/zip', 'application/octet-stream'], limit: '100mb', inflate: false });

// Attach req.user & req.authConfig on every request
app.use(function (req, _res, next) {
  const users = loadUsers();
  const cfg = loadAuthConfig();
  req.authConfig = cfg;
  req.usersList = users;
  req.user = null;
  req.authViaApiKey = false;

  const cookies = parseCookies(req);
  let token = cookies.vlp_session || '';
  const authHeader = String(req.headers.authorization || '');
  if (!token && authHeader.startsWith('Bearer ')) {
    const bearerVal = authHeader.slice(7).trim();
    if (bearerVal.startsWith('vlp_sk_')) {
      const kHashV2 = hashApiKey(bearerVal);
      const kHashV1 = hashApiKeyLegacyV1(bearerVal);
      const matched = users.find(function (u) {
        if (!u.apiKeyHash) return false;
        if (!cfg.enableApiKeys && u.role !== 'admin') return false;
        if (u.apiKeySessionVersion !== undefined && (u.apiKeySessionVersion || 1) !== (u.sessionVersion || 1)) {
          return false;
        }
        return timingSafeHexEqual(u.apiKeyHash, kHashV2) || timingSafeHexEqual(u.apiKeyHash, kHashV1);
      });
      if (matched) {
        req.user = matched;
        req.authViaApiKey = true;
      }
      return next();
    }
    token = bearerVal;
  }

  if (token) {
    const payload = verifyTokenSignature(token);
    if (payload) {
      const matched = users.find(function (u) { return u.id === payload.sub; });
      if (matched && (matched.sessionVersion || 1) === payload.sv) {
        req.user = matched;
      }
    }
  }
  next();
});

// CSRF defense-in-depth on state-changing API calls authenticated by cookies
app.use('/api', function (req, res, next) {
  const method = String(req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS' || req.authViaApiKey) {
    return next();
  }
  const sfs = String(req.headers['sec-fetch-site'] || '').trim().toLowerCase();
  if (sfs && sfs !== 'same-origin' && sfs !== 'none') {
    return res.status(403).json({ ok: false, error: 'Cross-site request blocked' });
  }
  const origin = req.headers.origin;
  if (origin) {
    try {
      const parsed = new URL(String(origin));
      const host = String(req.headers.host || '').toLowerCase();
      if (!host || parsed.host.toLowerCase() !== host) {
        return res.status(403).json({ ok: false, error: 'Origin mismatch blocked' });
      }
    } catch (_err) {
      return res.status(403).json({ ok: false, error: 'Invalid request origin' });
    }
  }
  next();
});

function requireActiveUser(req, res, next) {
  // Preserve pre-bootstrap behavior when zero accounts have been registered (e.g. initial setup or clean CI tests)
  if (req.usersList.length === 0) return next();
  if (!req.user) {
    return res.status(401).json({ ok: false, error: 'Authentication required' });
  }
  if (req.user.role === 'pending') {
    return res.status(403).json({ ok: false, error: 'Account pending administrator approval' });
  }
  if (req.authConfig && req.authConfig.requireMfa && !req.user.mfaEnabled) {
    return res.status(403).json({
      ok: false,
      mfaEnrollmentRequired: true,
      error: 'Multi-factor authentication enrollment is required by the administrator'
    });
  }
  return next();
}

function requireSignedInUser(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ ok: false, error: 'Authentication required' });
  }
  return next();
}

function requireAdminUser(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ ok: false, error: 'Authentication required' });
  }
  if (req.user.role !== 'admin') {
    return res.status(403).json({ ok: false, error: 'Administrator privileges required' });
  }
  return next();
}

// Mount size-capped body parsers: 64 KB on auth/admin, 100 MB only behind requireActiveUser
app.use('/api/auth', smallJsonParser);
app.use('/api/admin', smallJsonParser);
app.use('/api/sessions', requireActiveUser, largeJsonParser);
app.use('/api/sessions-shared', requireActiveUser, largeJsonParser);
app.use('/api/projects', requireActiveUser, largeJsonParser);
app.use('/api/images', requireActiveUser, largeJsonParser);
app.use('/api/export-zip', requireActiveUser, largeJsonParser);
app.use('/api/export-document', requireActiveUser, largeJsonParser);
app.use('/api/import-zip', requireActiveUser, largeZipParser, largeJsonParser);

function getUserSessionsDir(req) {
  if (!req.user) return SESSIONS_DIR;
  const userDir = path.join(USERS_DATA_DIR, sanitizeId(req.user.id), 'sessions');
  fs.mkdirSync(userDir, { recursive: true });
  return userDir;
}

function getUserProjectsDir(req) {
  if (!req.user) return PROJECTS_DIR;
  const userDir = path.join(USERS_DATA_DIR, sanitizeId(req.user.id), 'projects');
  fs.mkdirSync(userDir, { recursive: true });
  return userDir;
}

// Static application & bundled offline assets (zero CDNs)
app.use(express.static(path.join(__dirname, 'public')));
app.use('/samples/annexb/images', express.static(path.join(__dirname, 'dsac.annexb.lab01-en', 'images')));
app.use('/samples/annexc/images', express.static(path.join(__dirname, 'dsac.annexc.lab01-en', 'images')));

function countContentNodes(nodes) {
  let count = 0;
  (nodes || []).forEach(function (n) {
    count += 1 + countContentNodes(n.children || []);
  });
  return count;
}

function countManualStats(manual) {
  let nodeCount = 0;
  let stepCount = 0;
  const imageNames = new Set();
  function walk(nodes) {
    (nodes || []).forEach(function (n) {
      nodeCount += 1;
      if (n.overview && n.overview.bannerSrc) {
        const bfn = VLPFormatter.extractFilenameFromSrc(n.overview.bannerSrc);
        if (bfn) imageNames.add(bfn);
      }
      if (n.stepsData && Array.isArray(n.stepsData.steps)) {
        stepCount += n.stepsData.steps.length;
        n.stepsData.steps.forEach(function (s) {
          (s.images || []).forEach(function (im) {
            if (im && im.src) {
              const fn = im.filename || VLPFormatter.extractFilenameFromSrc(im.src);
              if (fn) imageNames.add(fn);
            }
          });
        });
      }
      (n.images || []).forEach(function (im) {
        const fn = im.filename || VLPFormatter.extractFilenameFromSrc(im.src);
        if (fn) imageNames.add(fn);
      });
      walk(n.children || []);
    });
  }
  walk((manual && manual.contentNodes) || []);
  return { nodeCount: nodeCount, stepCount: stepCount, imageCount: imageNames.size };
}

function extFromMimeType(mimeType) {
  const m = String(mimeType || '').toLowerCase();
  if (m.includes('jpeg') || m.includes('jpg')) return '.jpg';
  if (m.includes('gif')) return '.gif';
  if (m.includes('webp')) return '.webp';
  if (m.includes('svg')) return '.svg';
  return '.png';
}

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

function validateAndSanitizeImageBuffer(buf, filenameHint) {
  if (!Buffer.isBuffer(buf) || buf.length === 0 || buf.length > MAX_IMAGE_BYTES) {
    return null;
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47 &&
    buf[4] === 0x0D && buf[5] === 0x0A && buf[6] === 0x1A && buf[7] === 0x0A
  ) {
    return { ext: '.png', buffer: buf };
  }
  // JPEG: FF D8 FF
  if (buf.length >= 3 && buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) {
    const hintExt = path.extname(String(filenameHint || '')).toLowerCase();
    return { ext: hintExt === '.jpeg' ? '.jpeg' : '.jpg', buffer: buf };
  }
  // GIF: GIF87a / GIF89a
  if (buf.length >= 6) {
    const hdr6 = buf.slice(0, 6).toString('ascii');
    if (hdr6 === 'GIF87a' || hdr6 === 'GIF89a') {
      return { ext: '.gif', buffer: buf };
    }
  }
  // WebP: RIFF....WEBP
  if (
    buf.length >= 12 &&
    buf.slice(0, 4).toString('ascii') === 'RIFF' &&
    buf.slice(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: '.webp', buffer: buf };
  }
  // SVG: XML/text starting with <svg
  const sampleText = buf.toString('utf8', 0, Math.min(buf.length, 4096))
    .replace(/^\uFEFF/, '')
    .replace(/<\?xml[\s\S]*?\?>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();
  if (/^<svg[\s>]/i.test(sampleText)) {
    const fullText = buf.toString('utf8');
    const cleaned = VLPFormatter.sanitizeHtmlFragment(fullText);
    if (!/<svg[\s>]/i.test(cleaned)) return null;
    return { ext: '.svg', buffer: Buffer.from(cleaned, 'utf8') };
  }
  return null;
}

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function writeImageImmutable(buf, preferredFilename) {
  const validated = validateAndSanitizeImageBuffer(buf, preferredFilename);
  if (!validated) {
    const err = new Error('Invalid or unsupported image file');
    err.status = 400;
    throw err;
  }

  let fn = sanitizeFilename(preferredFilename || (crypto.randomUUID() + validated.ext));
  const curExt = path.extname(fn).toLowerCase();
  const extMatches =
    curExt === validated.ext ||
    (validated.ext === '.jpg' && curExt === '.jpeg') ||
    (validated.ext === '.jpeg' && curExt === '.jpg');
  if (!extMatches) {
    const base = curExt ? fn.slice(0, -curExt.length) : fn;
    fn = (base || crypto.randomUUID()) + validated.ext;
  }

  let outPath = path.join(IMAGES_DIR, fn);
  if (fs.existsSync(outPath)) {
    const existingBuf = fs.readFileSync(outPath);
    if (sha256Buffer(existingBuf) !== sha256Buffer(validated.buffer)) {
      fn = crypto.randomUUID() + validated.ext;
      outPath = path.join(IMAGES_DIR, fn);
      fs.writeFileSync(outPath, validated.buffer);
    }
  } else {
    fs.writeFileSync(outPath, validated.buffer);
  }

  return {
    filename: fn,
    src: './images/' + fn,
    previewUrl: '/api/images/' + encodeURIComponent(fn)
  };
}

function persistDataUrlToImagesDir(dataUrl, preferredFilename) {
  const decoded = decodeDataUrl(dataUrl);
  if (!decoded || !decoded.buffer || decoded.buffer.length === 0) return null;
  const fallbackName = crypto.randomUUID() + extFromMimeType(decoded.mimeType);
  try {
    return writeImageImmutable(decoded.buffer, preferredFilename || fallbackName);
  } catch (_err) {
    return null;
  }
}

/**
 * Strips heavy base64 dataUrl payloads from serialized state before saving JSON
 * to disk, persisting any unsaved inline images to IMAGES_DIR first.
 */
function compactStateForDisk(rawState) {
  if (!rawState || typeof rawState !== 'object') return {};
  const cloned = Object.assign({}, rawState);
  const compactMap = {};
  const srcMap = rawState.imageMap || {};
  Object.keys(srcMap).forEach(function (key) {
    const entry = srcMap[key];
    if (!entry || typeof entry !== 'object') return;
    const rawFn = entry.filename || VLPFormatter.extractFilenameFromSrc(entry.src || key);
    if (!rawFn) return;
    let fn = sanitizeFilename(rawFn);
    let previewUrl = entry.previewUrl || '';
    if (entry.dataUrl && String(entry.dataUrl).startsWith('data:')) {
      const saved = persistDataUrlToImagesDir(entry.dataUrl, fn);
      if (saved) {
        fn = saved.filename;
        if (!previewUrl) previewUrl = saved.previewUrl;
      }
    } else if (!previewUrl && fs.existsSync(path.join(IMAGES_DIR, fn))) {
      previewUrl = '/api/images/' + encodeURIComponent(fn);
    }
    if (!compactMap[fn]) {
      compactMap[fn] = {
        filename: fn,
        src: entry.src && !String(entry.src).startsWith('data:') ? entry.src : ('./images/' + fn),
        previewUrl: previewUrl || ('/api/images/' + encodeURIComponent(fn)),
        width: entry.width || '',
        height: entry.height || ''
      };
    }
  });
  cloned.imageMap = compactMap;
  return cloned;
}

function guessMimeType(filename) {
  const ext = path.extname(String(filename || '')).toLowerCase();
  switch (ext) {
    case '.png': return 'image/png';
    case '.jpg':
    case '.jpeg': return 'image/jpeg';
    case '.gif': return 'image/gif';
    case '.webp': return 'image/webp';
    case '.svg': return 'image/svg+xml';
    default: return 'application/octet-stream';
  }
}

function decodeDataUrl(dataUrl) {
  const m = String(dataUrl || '').match(/^data:([^;]+);base64,([\s\S]+)$/);
  if (!m) return null;
  return {
    mimeType: m[1],
    buffer: Buffer.from(m[2], 'base64')
  };
}

/* =========================================================================
 * Health Check
 * ========================================================================= */
app.get('/api/health', function (_req, res) {
  const pkg = readJsonSafe(path.join(__dirname, 'package.json')) || {};
  const bugsUrl = (pkg.bugs && pkg.bugs.url) ? String(pkg.bugs.url).replace(/\/+$/, '') : '';
  res.json({
    ok: true,
    version: '0.3.7-beta',
    airGapped: true,
    issueUrl: bugsUrl ? (bugsUrl + '/new') : '',
    uptimeSeconds: Math.floor(process.uptime())
  });
});

/* =========================================================================
 * Authentication & Account Routes
 * ========================================================================= */
app.get('/api/auth/status', function (req, res) {
  const users = req.usersList;
  const cfg = req.authConfig;
  res.json({
    ok: true,
    needsSetup: users.length === 0,
    authenticated: Boolean(req.user),
    user: req.user ? sanitizeUserView(req.user) : null,
    publicConfig: getPublicAuthConfig(cfg, users)
  });
});

app.post('/api/auth/signup', async function (req, res) {
  try {
    const clientIp = req.ip || (req.socket && req.socket.remoteAddress) || 'local';
    const signupRateKey = blindIndex('signup|' + clientIp);
    const limitStatus = checkLoginRateLimit(signupRateKey, 20);
    if (limitStatus.blocked) {
      res.setHeader('Retry-After', String(limitStatus.retryAfterSec));
      return res.status(429).json({ ok: false, error: 'Too many sign-up attempts. Try again shortly.' });
    }
    recordLoginFailure(signupRateKey, 20);

    const body = req.body || {};
    const name = String(body.name || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const usernameInput = String(body.username || '').trim().toLowerCase();
    const password = String(body.password || '');

    if (!name || name.length > 100) {
      return res.status(400).json({ ok: false, error: 'Name is required (max 100 chars)' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160) {
      return res.status(400).json({ ok: false, error: 'Valid email address is required' });
    }
    const username = (usernameInput || email.split('@')[0]).replace(/[^a-z0-9._-]/g, '');
    if (!username || username.length < 2 || username.length > 48) {
      return res.status(400).json({ ok: false, error: 'Username must be 2-48 alphanumeric/._- characters' });
    }
    if (password.length < 8 || password.length > 128) {
      return res.status(400).json({ ok: false, error: 'Password must be between 8 and 128 characters' });
    }

    const pwHash = await hashPasswordAsync(password);
    const result = await withUsersLock(function () {
      const users = loadUsers();
      const cfg = loadAuthConfig();
      const isFirstUser = users.length === 0;

      if (!isFirstUser && (!cfg.enableSignUp || !cfg.enableLoginForm)) {
        return { status: 403, body: { ok: false, error: 'New sign-ups are currently disabled by the administrator' } };
      }

      if (users.some(function (u) { return matchesEmailIndex(u, email); })) {
        return { status: 409, body: { ok: false, error: 'An account with this email already exists' } };
      }
      if (users.some(function (u) { return matchesUsernameIndex(u, username); })) {
        return { status: 409, body: { ok: false, error: 'This username is already taken' } };
      }

      const role = isFirstUser ? 'admin' : (cfg.defaultUserRole || 'pending');
      const newUser = {
        id: crypto.randomUUID(),
        nameEnc: encryptPii(name),
        emailEnc: encryptPii(email),
        usernameEnc: encryptPii(username),
        emailIndex: blindIndex(email),
        usernameIndex: blindIndex(username),
        passwordHash: pwHash,
        role: role,
        groupId: isFirstUser ? '' : (cfg.defaultGroupId || ''),
        apiKeyHash: '',
        apiKeySessionVersion: 1,
        mfaEnabled: false,
        mfaSecretEnc: '',
        lastLoginTotpStep: -1,
        sessionVersion: 1,
        createdAt: new Date().toISOString(),
        lastActiveAt: new Date().toISOString()
      };

      users.push(newUser);
      saveUsers(users);
      appendAuditEvent(isFirstUser ? 'ADMIN_BOOTSTRAP' : 'USER_SIGNUP', newUser.id, newUser.id, 'Role assigned: ' + role);
      return { status: 201, user: newUser, cfg: cfg, users: users };
    });

    if (result.body) return res.status(result.status).json(result.body);
    const signed = signSessionToken(result.user, result.cfg.jwtExpiration);
    setSessionCookie(req, res, signed.token, signed.maxAgeSec);
    return res.status(201).json({
      ok: true,
      user: sanitizeUserView(result.user),
      publicConfig: getPublicAuthConfig(result.cfg, result.users)
    });
  } catch (err) {
    console.error('Signup error:', err);
    return res.status(500).json({ ok: false, error: 'Internal server error' });
  }
});

app.post('/api/auth/login', async function (req, res) {
  try {
    const body = req.body || {};
    const identifier = String(body.identifier || body.email || body.username || '').trim().toLowerCase();
    const password = String(body.password || '');
    const totpCode = String(body.totpCode || '').trim();
    const cfg = loadAuthConfig();

    if (!cfg.enableLoginForm) {
      return res.status(403).json({ ok: false, error: 'Local password login is disabled by administrator' });
    }
    if (!identifier || !password || password.length > 128) {
      return res.status(400).json({ ok: false, error: 'Email/username and password are required' });
    }

    const clientIp = req.ip || (req.socket && req.socket.remoteAddress) || 'local';
    const rateKey = blindIndex(clientIp + '|' + identifier);
    const limitStatus = checkLoginRateLimit(rateKey);
    if (limitStatus.blocked) {
      res.setHeader('Retry-After', String(limitStatus.retryAfterSec));
      return res.status(429).json({ ok: false, error: 'Too many failed login attempts. Try again shortly.' });
    }

    const snapshotUsers = loadUsers();
    const snapIdx = snapshotUsers.findIndex(function (u) {
      return matchesUserIdentifierIndex(u, identifier);
    });
    const snapUser = snapIdx !== -1 ? snapshotUsers[snapIdx] : null;
    const passwordOk = snapUser ? await verifyPasswordAsync(password, snapUser.passwordHash) : false;

    if (!snapUser || !passwordOk) {
      recordLoginFailure(rateKey);
      appendAuditEvent('LOGIN_FAILED', snapUser ? snapUser.id : 'anonymous', snapUser ? snapUser.id : '', 'Invalid credentials');
      return res.status(401).json({ ok: false, error: 'Invalid credentials' });
    }

    const result = await withUsersLock(function () {
      const users = loadUsers();
      const matchedIdx = users.findIndex(function (u) { return u.id === snapUser.id; });
      if (matchedIdx === -1) return { status: 401, body: { ok: false, error: 'Invalid credentials' } };
      const matched = users[matchedIdx];

      if (matched.mfaEnabled && matched.mfaSecretEnc) {
        const secret = decryptPii(matched.mfaSecretEnc);
        if (!totpCode) {
          return { status: 403, body: { ok: false, mfaRequired: true, error: 'Authenticator 6-digit code required' } };
        }
        const totpCheck = verifyTotpCodeDetailed(secret, totpCode);
        if (!totpCheck.valid) {
          recordLoginFailure(rateKey);
          appendAuditEvent('MFA_FAILED', matched.id, matched.id, 'Invalid TOTP code');
          return { status: 401, body: { ok: false, mfaRequired: true, error: 'Invalid authenticator code' } };
        }
        if (typeof matched.lastLoginTotpStep === 'number' && totpCheck.step <= matched.lastLoginTotpStep) {
          recordLoginFailure(rateKey);
          appendAuditEvent('MFA_REPLAY_BLOCKED', matched.id, matched.id, 'Blocked TOTP replay within window');
          return {
            status: 401,
            body: { ok: false, mfaRequired: true, error: 'Authenticator code already used. Wait for the next 30-second code.' }
          };
        }
        matched.lastLoginTotpStep = totpCheck.step;
      }

      clearLoginFailure(rateKey);
      upgradeLegacyUserToV2(matched);
      matched.lastActiveAt = new Date().toISOString();
      users[matchedIdx] = matched;
      saveUsers(users);
      appendAuditEvent('LOGIN_SUCCESS', matched.id, matched.id, 'Role: ' + matched.role);
      return { status: 200, user: matched, users: users };
    });

    if (result.body) return res.status(result.status).json(result.body);
    const signed = signSessionToken(result.user, cfg.jwtExpiration);
    setSessionCookie(req, res, signed.token, signed.maxAgeSec);
    return res.json({
      ok: true,
      user: sanitizeUserView(result.user),
      publicConfig: getPublicAuthConfig(cfg, result.users)
    });
  } catch (err) {
    console.error('Login error:', err);
    return res.status(500).json({ ok: false, error: 'Internal server error' });
  }
});

app.post('/api/auth/logout', async function (req, res) {
  if (req.user) {
    const uid = req.user.id;
    await withUsersLock(function () {
      const users = loadUsers();
      const idx = users.findIndex(function (u) { return u.id === uid; });
      if (idx !== -1) {
        users[idx].sessionVersion = (users[idx].sessionVersion || 1) + 1;
        saveUsers(users);
      }
      appendAuditEvent('LOGOUT', uid, uid, 'User signed out and session invalidated');
    });
  }
  clearSessionCookie(req, res);
  res.json({ ok: true });
});

app.put('/api/auth/profile', requireSignedInUser, async function (req, res) {
  try {
    const body = req.body || {};
    let curPwOk = true;
    let newPwHash = null;

    if (body.newPassword) {
      const rateKey = blindIndex('profile_pw|' + req.user.id);
      const limitStatus = checkLoginRateLimit(rateKey);
      if (limitStatus.blocked) {
        res.setHeader('Retry-After', String(limitStatus.retryAfterSec));
        return res.status(429).json({ ok: false, error: 'Too many failed password attempts. Try again shortly.' });
      }
      const curPw = String(body.currentPassword || '');
      curPwOk = await verifyPasswordAsync(curPw, req.user.passwordHash);
      if (!curPwOk) {
        recordLoginFailure(rateKey);
        return res.status(401).json({ ok: false, error: 'Current password is incorrect' });
      }
      clearLoginFailure(rateKey);
      const newPw = String(body.newPassword);
      if (newPw.length < 8 || newPw.length > 128) {
        return res.status(400).json({ ok: false, error: 'New password must be 8-128 characters' });
      }
      newPwHash = await hashPasswordAsync(newPw);
    }

    const result = await withUsersLock(function () {
      const users = loadUsers();
      const idx = users.findIndex(function (u) { return u.id === req.user.id; });
      if (idx === -1) return { status: 404, body: { ok: false, error: 'User not found' } };

      const user = users[idx];
      let rotateSession = false;

      if (body.name != null) {
        const name = String(body.name).trim();
        if (!name || name.length > 100) return { status: 400, body: { ok: false, error: 'Valid name required' } };
        user.nameEnc = encryptPii(name);
      }
      if (body.email != null) {
        const email = String(body.email).trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { status: 400, body: { ok: false, error: 'Valid email required' } };
        if (users.some(function (u, ui) { return ui !== idx && matchesEmailIndex(u, email); })) {
          return { status: 409, body: { ok: false, error: 'Email already in use' } };
        }
        user.emailEnc = encryptPii(email);
        user.emailIndex = blindIndex(email);
      }
      if (newPwHash) {
        user.passwordHash = newPwHash;
        user.sessionVersion = (user.sessionVersion || 1) + 1;
        rotateSession = true;
        appendAuditEvent('PASSWORD_CHANGED', user.id, user.id, 'User updated password');
      }

      upgradeLegacyUserToV2(user);
      users[idx] = user;
      saveUsers(users);
      return { status: 200, user: user, rotateSession: rotateSession };
    });

    if (result.body) return res.status(result.status).json(result.body);
    if (result.rotateSession) {
      const signed = signSessionToken(result.user, req.authConfig.jwtExpiration);
      setSessionCookie(req, res, signed.token, signed.maxAgeSec);
    }
    return res.json({ ok: true, user: sanitizeUserView(result.user) });
  } catch (err) {
    console.error('Profile update error:', err);
    return res.status(500).json({ ok: false, error: 'Internal server error' });
  }
});

app.post('/api/auth/mfa/setup', requireSignedInUser, async function (req, res) {
  try {
    const secret = generateBase32Secret(20);
    const result = await withUsersLock(function () {
      const users = loadUsers();
      const idx = users.findIndex(function (u) { return u.id === req.user.id; });
      if (idx === -1) return null;
      users[idx].pendingMfaSecretEnc = encryptPii(secret);
      saveUsers(users);
      return decryptPii(users[idx].usernameEnc);
    });
    if (result === null) return res.status(404).json({ ok: false, error: 'User not found' });
    const label = encodeURIComponent('VLPManual:' + result);
    const otpauthUri = 'otpauth://totp/' + label + '?secret=' + secret + '&issuer=VLPManual&algorithm=SHA1&digits=6&period=30';
    const qrDataUrl = await QRCode.toDataURL(otpauthUri, {
      errorCorrectionLevel: 'M',
      width: 220,
      margin: 2,
      color: { dark: '#0f172a', light: '#ffffff' }
    });
    res.json({
      ok: true,
      secret: secret,
      formattedSecret: secret.replace(/(.{4})/g, '$1 ').trim(),
      otpauthUri: otpauthUri,
      qrDataUrl: qrDataUrl
    });
  } catch (err) {
    console.error('MFA setup error:', err);
    res.status(500).json({ ok: false, error: 'Internal server error' });
  }
});

app.post('/api/auth/mfa/enable', requireSignedInUser, async function (req, res) {
  const rateKey = blindIndex('mfa_enable|' + req.user.id);
  const limitStatus = checkLoginRateLimit(rateKey);
  if (limitStatus.blocked) {
    res.setHeader('Retry-After', String(limitStatus.retryAfterSec));
    return res.status(429).json({ ok: false, error: 'Too many failed MFA attempts. Try again shortly.' });
  }

  const code = String((req.body && req.body.code) || '').trim();
  const result = await withUsersLock(function () {
    const users = loadUsers();
    const idx = users.findIndex(function (u) { return u.id === req.user.id; });
    if (idx === -1) return { status: 404, body: { ok: false, error: 'User not found' } };
    const secret = decryptPii(users[idx].pendingMfaSecretEnc);
    if (!secret || !verifyTotpCode(secret, code)) {
      recordLoginFailure(rateKey);
      return { status: 400, body: { ok: false, error: 'Invalid 6-digit authenticator verification code' } };
    }
    clearLoginFailure(rateKey);
    users[idx].mfaSecretEnc = encryptPii(secret);
    users[idx].pendingMfaSecretEnc = '';
    users[idx].mfaEnabled = true;
    saveUsers(users);
    appendAuditEvent('MFA_ENABLED', req.user.id, req.user.id, 'TOTP enrolled');
    return { status: 200, user: users[idx] };
  });

  if (result.body) return res.status(result.status).json(result.body);
  return res.json({ ok: true, user: sanitizeUserView(result.user) });
});

app.post('/api/auth/mfa/disable', requireSignedInUser, async function (req, res) {
  if (req.authConfig && req.authConfig.requireMfa && req.user.role !== 'admin') {
    return res.status(403).json({ ok: false, error: 'Cannot disable MFA while required by administrator policy' });
  }

  const rateKey = blindIndex('mfa_disable|' + req.user.id);
  const limitStatus = checkLoginRateLimit(rateKey);
  if (limitStatus.blocked) {
    res.setHeader('Retry-After', String(limitStatus.retryAfterSec));
    return res.status(429).json({ ok: false, error: 'Too many failed password attempts. Try again shortly.' });
  }

  const currentPassword = String((req.body && req.body.currentPassword) || '');
  if (!currentPassword) {
    return res.status(400).json({ ok: false, error: 'Current password is required to disable MFA' });
  }
  const pwOk = await verifyPasswordAsync(currentPassword, req.user.passwordHash);
  if (!pwOk) {
    recordLoginFailure(rateKey);
    return res.status(401).json({ ok: false, error: 'Current password is incorrect' });
  }
  clearLoginFailure(rateKey);

  const result = await withUsersLock(function () {
    const users = loadUsers();
    const idx = users.findIndex(function (u) { return u.id === req.user.id; });
    if (idx === -1) return { status: 404, body: { ok: false, error: 'User not found' } };
    users[idx].mfaSecretEnc = '';
    users[idx].pendingMfaSecretEnc = '';
    users[idx].mfaEnabled = false;
    users[idx].lastLoginTotpStep = -1;
    users[idx].sessionVersion = (users[idx].sessionVersion || 1) + 1;
    saveUsers(users);
    appendAuditEvent('MFA_DISABLED', req.user.id, req.user.id, 'TOTP removed');
    return { status: 200, user: users[idx] };
  });

  if (result.body) return res.status(result.status).json(result.body);
  const signed = signSessionToken(result.user, req.authConfig.jwtExpiration);
  setSessionCookie(req, res, signed.token, signed.maxAgeSec);
  return res.json({ ok: true, user: sanitizeUserView(result.user) });
});

app.post('/api/auth/api-key', requireSignedInUser, async function (req, res) {
  if (!req.authConfig.enableApiKeys && req.user.role !== 'admin') {
    return res.status(403).json({ ok: false, error: 'API keys are disabled by administrator' });
  }

  const rateKey = blindIndex('api_key|' + req.user.id);
  const limitStatus = checkLoginRateLimit(rateKey);
  if (limitStatus.blocked) {
    res.setHeader('Retry-After', String(limitStatus.retryAfterSec));
    return res.status(429).json({ ok: false, error: 'Too many failed password attempts. Try again shortly.' });
  }

  const currentPassword = String((req.body && req.body.currentPassword) || '');
  if (!currentPassword) {
    return res.status(400).json({ ok: false, error: 'Current password is required to generate an API key' });
  }
  const pwOk = await verifyPasswordAsync(currentPassword, req.user.passwordHash);
  if (!pwOk) {
    recordLoginFailure(rateKey);
    return res.status(401).json({ ok: false, error: 'Current password is incorrect' });
  }
  clearLoginFailure(rateKey);

  const rawKey = 'vlp_sk_' + crypto.randomBytes(24).toString('hex');
  const result = await withUsersLock(function () {
    const users = loadUsers();
    const idx = users.findIndex(function (u) { return u.id === req.user.id; });
    if (idx === -1) return { status: 404, body: { ok: false, error: 'User not found' } };
    users[idx].apiKeyHash = hashApiKey(rawKey);
    users[idx].apiKeySessionVersion = users[idx].sessionVersion || 1;
    saveUsers(users);
    appendAuditEvent('API_KEY_ROTATED', req.user.id, req.user.id, 'Personal API key generated');
    return { status: 200 };
  });

  if (result.body) return res.status(result.status).json(result.body);
  return res.json({ ok: true, apiKey: rawKey });
});

app.delete('/api/auth/api-key', requireSignedInUser, async function (req, res) {
  const result = await withUsersLock(function () {
    const users = loadUsers();
    const idx = users.findIndex(function (u) { return u.id === req.user.id; });
    if (idx === -1) return { status: 404, body: { ok: false, error: 'User not found' } };
    users[idx].apiKeyHash = '';
    users[idx].apiKeySessionVersion = users[idx].sessionVersion || 1;
    saveUsers(users);
    appendAuditEvent('API_KEY_REVOKED', req.user.id, req.user.id, 'Personal API key revoked');
    return { status: 200 };
  });
  if (result.body) return res.status(result.status).json(result.body);
  return res.json({ ok: true });
});

/* =========================================================================
 * Admin Panel Routes (Users, Groups, Authentication Config, Audit)
 * ========================================================================= */
app.get('/api/admin/users', requireAdminUser, function (_req, res) {
  const users = loadUsers().map(sanitizeUserView);
  res.json({ ok: true, users: users });
});

app.post('/api/admin/users', requireAdminUser, async function (req, res) {
  try {
    const body = req.body || {};
    const name = String(body.name || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const usernameInput = String(body.username || '').trim().toLowerCase();
    const password = String(body.password || '');
    const role = ['admin', 'user', 'pending'].includes(body.role) ? body.role : 'user';
    const groupId = String(body.groupId || '');

    if (!name) return res.status(400).json({ ok: false, error: 'Name is required' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ ok: false, error: 'Valid email is required' });
    const username = (usernameInput || email.split('@')[0]).replace(/[^a-z0-9._-]/g, '');
    if (!username || username.length < 2) return res.status(400).json({ ok: false, error: 'Valid username is required' });
    if (password.length < 8 || password.length > 128) return res.status(400).json({ ok: false, error: 'Password must be 8-128 characters' });

    const pwHash = await hashPasswordAsync(password);
    const result = await withUsersLock(function () {
      const users = loadUsers();
      if (users.some(function (u) { return matchesEmailIndex(u, email) || matchesUsernameIndex(u, username); })) {
        return { status: 409, body: { ok: false, error: 'User with that email or username already exists' } };
      }

      const created = {
        id: crypto.randomUUID(),
        nameEnc: encryptPii(name),
        emailEnc: encryptPii(email),
        usernameEnc: encryptPii(username),
        emailIndex: blindIndex(email),
        usernameIndex: blindIndex(username),
        passwordHash: pwHash,
        role: role,
        groupId: groupId,
        apiKeyHash: '',
        apiKeySessionVersion: 1,
        mfaEnabled: false,
        mfaSecretEnc: '',
        lastLoginTotpStep: -1,
        sessionVersion: 1,
        createdAt: new Date().toISOString(),
        lastActiveAt: ''
      };
      users.push(created);
      saveUsers(users);
      appendAuditEvent('ADMIN_CREATE_USER', req.user.id, created.id, 'Role: ' + role);
      return { status: 201, user: created };
    });

    if (result.body) return res.status(result.status).json(result.body);
    return res.status(201).json({ ok: true, user: sanitizeUserView(result.user) });
  } catch (err) {
    console.error('Admin create user error:', err);
    return res.status(500).json({ ok: false, error: 'Internal server error' });
  }
});

app.put('/api/admin/users/:id', requireAdminUser, async function (req, res) {
  try {
    const body = req.body || {};
    let newPwHash = null;
    if (body.newPassword) {
      const np = String(body.newPassword);
      if (np.length < 8 || np.length > 128) return res.status(400).json({ ok: false, error: 'Password must be 8-128 chars' });
      newPwHash = await hashPasswordAsync(np);
    }

    const result = await withUsersLock(function () {
      const users = loadUsers();
      const idx = users.findIndex(function (u) { return u.id === req.params.id; });
      if (idx === -1) return { status: 404, body: { ok: false, error: 'User not found' } };

      const user = users[idx];

      if (body.role && ['admin', 'user', 'pending'].includes(body.role) && body.role !== user.role) {
        if (user.role === 'admin' && body.role !== 'admin') {
          const adminCount = users.filter(function (u) { return u.role === 'admin'; }).length;
          if (adminCount <= 1) {
            return { status: 400, body: { ok: false, error: 'Cannot demote the last remaining administrator' } };
          }
        }
        user.role = body.role;
        user.sessionVersion = (user.sessionVersion || 1) + 1;
        appendAuditEvent('ADMIN_ROLE_CHANGE', req.user.id, user.id, 'New role: ' + body.role);
      }
      if (body.groupId !== undefined) user.groupId = String(body.groupId || '');
      if (body.name) user.nameEnc = encryptPii(String(body.name).trim());
      if (body.email) {
        const email = String(body.email).trim().toLowerCase();
        if (users.some(function (u, ui) { return ui !== idx && matchesEmailIndex(u, email); })) {
          return { status: 409, body: { ok: false, error: 'Email already used by another user' } };
        }
        user.emailEnc = encryptPii(email);
        user.emailIndex = blindIndex(email);
      }
      if (newPwHash) {
        user.passwordHash = newPwHash;
        user.sessionVersion = (user.sessionVersion || 1) + 1;
        appendAuditEvent('ADMIN_PASSWORD_RESET', req.user.id, user.id, 'Password reset by admin');
      }
      if (body.resetMfa === true) {
        user.mfaEnabled = false;
        user.mfaSecretEnc = '';
        user.pendingMfaSecretEnc = '';
        user.lastLoginTotpStep = -1;
      }

      upgradeLegacyUserToV2(user);
      users[idx] = user;
      saveUsers(users);
      return { status: 200, user: user };
    });

    if (result.body) return res.status(result.status).json(result.body);
    return res.json({ ok: true, user: sanitizeUserView(result.user) });
  } catch (err) {
    console.error('Admin update user error:', err);
    return res.status(500).json({ ok: false, error: 'Internal server error' });
  }
});

app.delete('/api/admin/users/:id', requireAdminUser, async function (req, res) {
  const result = await withUsersLock(function () {
    const users = loadUsers();
    const target = users.find(function (u) { return u.id === req.params.id; });
    if (!target) return { status: 404, body: { ok: false, error: 'User not found' } };
    if (target.id === req.user.id) {
      return { status: 400, body: { ok: false, error: 'Cannot delete your currently signed-in account' } };
    }
    if (target.role === 'admin') {
      const adminCount = users.filter(function (u) { return u.role === 'admin'; }).length;
      if (adminCount <= 1) return { status: 400, body: { ok: false, error: 'Cannot delete the last administrator' } };
    }
    const remaining = users.filter(function (u) { return u.id !== target.id; });
    saveUsers(remaining);
    appendAuditEvent('ADMIN_DELETE_USER', req.user.id, target.id, 'User account deleted');
    return { status: 200 };
  });
  if (result.body) return res.status(result.status).json(result.body);
  return res.json({ ok: true });
});

app.get('/api/admin/groups', requireAdminUser, function (_req, res) {
  res.json({ ok: true, groups: loadGroups() });
});

app.post('/api/admin/groups', requireAdminUser, function (req, res) {
  const body = req.body || {};
  const name = String(body.name || '').trim();
  const description = String(body.description || '').trim();
  if (!name) return res.status(400).json({ ok: false, error: 'Group name is required' });
  const groups = loadGroups();
  if (groups.some(function (g) { return g.name.toLowerCase() === name.toLowerCase(); })) {
    return res.status(409).json({ ok: false, error: 'Group already exists' });
  }
  const group = {
    id: sanitizeId(name.toLowerCase() + '-' + Date.now()),
    name: name,
    description: description,
    createdAt: new Date().toISOString()
  };
  groups.push(group);
  saveGroups(groups);
  appendAuditEvent('ADMIN_CREATE_GROUP', req.user.id, group.id, 'Group created: ' + name);
  res.status(201).json({ ok: true, group: group });
});

app.delete('/api/admin/groups/:id', requireAdminUser, function (req, res) {
  const groups = loadGroups().filter(function (g) { return g.id !== req.params.id; });
  saveGroups(groups);
  res.json({ ok: true });
});

app.get('/api/admin/auth-config', requireAdminUser, function (req, res) {
  res.json({ ok: true, config: getSafeAuthConfigForAdmin(req.authConfig) });
});

app.put('/api/admin/auth-config', requireAdminUser, async function (req, res) {
  const body = req.body || {};
  const cur = loadAuthConfig();
  const prevRequireMfa = Boolean(cur.requireMfa);

  if (['pending', 'user', 'admin'].includes(body.defaultUserRole)) cur.defaultUserRole = body.defaultUserRole;
  if (body.defaultGroupId !== undefined) cur.defaultGroupId = String(body.defaultGroupId || '');
  // Guard against administrator lockout in air-gapped local auth mode
  cur.enableLoginForm = true;
  if (body.enableSignUp !== undefined) cur.enableSignUp = Boolean(body.enableSignUp);
  if (body.enableApiKeys !== undefined) cur.enableApiKeys = Boolean(body.enableApiKeys);
  if (body.jwtExpiration !== undefined) {
    const exp = String(body.jwtExpiration).trim();
    if (exp === '-1' || /^\d+\s*[smhdw]$/i.test(exp)) {
      cur.jwtExpiration = exp;
    }
  }
  if (body.requireMfa !== undefined) cur.requireMfa = Boolean(body.requireMfa);
  if (body.showAdminDetails !== undefined) cur.showAdminDetails = Boolean(body.showAdminDetails);
  if (body.adminContactEmail !== undefined) cur.adminContactEmail = String(body.adminContactEmail || '').trim();
  if (body.pendingOverlayTitle !== undefined) cur.pendingOverlayTitle = String(body.pendingOverlayTitle || '');
  if (body.pendingOverlayContent !== undefined) cur.pendingOverlayContent = String(body.pendingOverlayContent || '');

  // LDAP config
  if (body.ldapEnabled !== undefined) cur.ldapEnabled = Boolean(body.ldapEnabled);
  if (body.ldapServerUrl !== undefined) cur.ldapServerUrl = String(body.ldapServerUrl || '').trim();
  if (body.ldapBindDn !== undefined) cur.ldapBindDn = String(body.ldapBindDn || '').trim();
  if (body.ldapBindPassword && String(body.ldapBindPassword).trim()) {
    cur.ldapBindPasswordEnc = encryptPii(String(body.ldapBindPassword));
  }
  if (body.ldapSearchBase !== undefined) cur.ldapSearchBase = String(body.ldapSearchBase || '').trim();
  if (body.ldapSearchAttr !== undefined) cur.ldapSearchAttr = String(body.ldapSearchAttr || 'mail').trim();

  // OAuth / OIDC config
  if (body.enableOauthPersistentConfig !== undefined) cur.enableOauthPersistentConfig = Boolean(body.enableOauthPersistentConfig);
  if (body.oauthEnabled !== undefined) cur.oauthEnabled = Boolean(body.oauthEnabled);
  if (body.oauthProviderName !== undefined) cur.oauthProviderName = String(body.oauthProviderName || 'SSO').trim();
  if (body.oauthProviderUrl !== undefined) cur.oauthProviderUrl = String(body.oauthProviderUrl || '').trim();
  if (body.oauthClientId !== undefined) cur.oauthClientId = String(body.oauthClientId || '').trim();
  if (body.oauthClientSecret && String(body.oauthClientSecret).trim()) {
    cur.oauthClientSecretEnc = encryptPii(String(body.oauthClientSecret));
  }
  if (body.oauthRedirectUri !== undefined) cur.oauthRedirectUri = String(body.oauthRedirectUri || '').trim();
  if (body.oauthScopes !== undefined) cur.oauthScopes = String(body.oauthScopes || 'openid email profile').trim();
  if (body.oauthEmailClaim !== undefined) cur.oauthEmailClaim = String(body.oauthEmailClaim || 'email').trim();
  if (body.oauthUsernameClaim !== undefined) cur.oauthUsernameClaim = String(body.oauthUsernameClaim || 'name').trim();
  if (body.oauthPictureClaim !== undefined) cur.oauthPictureClaim = String(body.oauthPictureClaim || 'picture').trim();
  if (body.oauthSubClaim !== undefined) cur.oauthSubClaim = String(body.oauthSubClaim || 'sub').trim();
  [
    'oauthSignup', 'oauthMergeByEmail', 'oauthAutoRedirect',
    'oauthRoleMapping', 'oauthGroupMapping', 'oauthUpdateEmail',
    'oauthUpdateName', 'oauthUpdatePicture'
  ].forEach(function (k) {
    if (body[k] !== undefined) cur[k] = Boolean(body[k]);
  });
  if (body.oauthAllowedDomains !== undefined) cur.oauthAllowedDomains = String(body.oauthAllowedDomains || '*').trim();

  saveAuthConfig(cur);
  if (!prevRequireMfa && cur.requireMfa) {
    await withUsersLock(function () {
      const users = loadUsers().map(function (u) {
        if (u.id !== req.user.id) u.sessionVersion = (u.sessionVersion || 1) + 1;
        return u;
      });
      saveUsers(users);
    });
  }
  appendAuditEvent('ADMIN_AUTH_CONFIG_UPDATED', req.user.id, 'auth-config', 'Authentication settings updated');
  res.json({ ok: true, config: getSafeAuthConfigForAdmin(cur) });
});

app.get('/api/admin/audit', requireAdminUser, function (_req, res) {
  const list = readJsonSafe(AUDIT_FILE);
  res.json({ ok: true, events: Array.isArray(list) ? list : [] });
});

/* =========================================================================
 * Sample Reference Manuals (Annex B & Annex C)
 * ========================================================================= */
app.get('/api/samples/:name', requireActiveUser, function (req, res) {
  const name = String(req.params.name || '').toLowerCase();
  let folderName = null;
  let samplePrefix = null;
  if (name === 'annexb') {
    folderName = 'dsac.annexb.lab01-en';
    samplePrefix = '/samples/annexb/images';
  } else if (name === 'annexc') {
    folderName = 'dsac.annexc.lab01-en';
    samplePrefix = '/samples/annexc/images';
  } else {
    return res.status(404).json({ ok: false, error: 'Unknown sample manual: ' + name });
  }

  const xmlPath = path.join(__dirname, folderName, 'content.xml');
  if (!fs.existsSync(xmlPath)) {
    return res.status(404).json({ ok: false, error: 'Sample content.xml not found' });
  }

  try {
    const xmlStr = fs.readFileSync(xmlPath, 'utf8');
    const manual = VLPFormatter.parseXmlToManual(xmlStr);
    const imgFiles = listDirFilesSafe(path.join(__dirname, folderName, 'images'));
    const imageMap = {};
    imgFiles.forEach(function (fn) {
      imageMap[fn] = {
        filename: fn,
        src: './images/' + fn,
        previewUrl: samplePrefix + '/' + fn
      };
    });
    res.json({
      ok: true,
      sampleKey: name,
      samplePrefix: samplePrefix,
      manual: manual,
      imageMap: imageMap
    });
  } catch (err) {
    console.error('API error:', err);
    res.status(500).json({ ok: false, error: 'Internal server error' });
  }
});

/* =========================================================================
 * Per-User Isolated Autosave & Snapshots + Shared Team Manuals
 * ========================================================================= */
app.get('/api/sessions/autosave', requireActiveUser, function (req, res) {
  const dir = getUserSessionsDir(req);
  const autoFile = path.join(dir, 'autosave.json');
  const saved = readJsonSafe(autoFile);
  if (!saved) {
    return res.json({ ok: true, exists: false });
  }
  res.json({ ok: true, exists: true, session: saved });
});

app.post('/api/sessions/autosave', requireActiveUser, function (req, res) {
  try {
    const dir = getUserSessionsDir(req);
    const autoFile = path.join(dir, 'autosave.json');
    const payload = compactStateForDisk(req.body || {});
    const record = {
      id: 'autosave',
      ownerId: req.user ? req.user.id : 'legacy',
      name: payload.sessionName || (payload.manual && payload.manual.name) || 'Autosave',
      updatedAt: new Date().toISOString(),
      state: payload
    };
    atomicWriteJson(autoFile, record);
    res.json({ ok: true, updatedAt: record.updatedAt });
  } catch (err) {
    console.error('API error:', err);
    res.status(500).json({ ok: false, error: 'Internal server error' });
  }
});

app.get('/api/sessions', requireActiveUser, function (req, res) {
  try {
    const dir = getUserSessionsDir(req);
    const files = listDirFilesSafe(dir).filter(function (f) {
      return f.endsWith('.json') && f !== 'autosave.json' && !f.endsWith('.tmp');
    });
    const list = files
      .map(function (f) {
        const doc = readJsonSafe(path.join(dir, f));
        if (!doc) return null;
        const manual = (doc.state && doc.state.manual) || {};
        return {
          id: doc.id || f.replace(/\.json$/, ''),
          name: doc.name || manual.name || 'Untitled Snapshot',
          manualName: manual.name || '',
          nodeCount: countContentNodes(manual.contentNodes || []),
          updatedAt: doc.updatedAt || ''
        };
      })
      .filter(Boolean)
      .sort(function (a, b) {
        return String(b.updatedAt).localeCompare(String(a.updatedAt));
      });
    res.json({ ok: true, sessions: list });
  } catch (err) {
    console.error('API error:', err);
    res.status(500).json({ ok: false, error: 'Internal server error' });
  }
});

app.post('/api/sessions/save', requireActiveUser, function (req, res) {
  try {
    const dir = getUserSessionsDir(req);
    const body = req.body || {};
    const id = sanitizeId(body.id || ('snap-' + Date.now()));
    const state = compactStateForDisk(body.state || {});
    const name = String(body.name || (state.manual && state.manual.name) || 'Snapshot').trim();
    const record = {
      id: id,
      ownerId: req.user ? req.user.id : 'legacy',
      name: name,
      updatedAt: new Date().toISOString(),
      state: state
    };
    atomicWriteJson(path.join(dir, id + '.json'), record);
    res.json({ ok: true, id: id, name: name, updatedAt: record.updatedAt });
  } catch (err) {
    console.error('API error:', err);
    res.status(500).json({ ok: false, error: 'Internal server error' });
  }
});

app.get('/api/sessions/:id', requireActiveUser, function (req, res) {
  const dir = getUserSessionsDir(req);
  const id = sanitizeId(req.params.id);
  const filePath = path.join(dir, id + '.json');
  const doc = readJsonSafe(filePath);
  if (!doc) {
    return res.status(404).json({ ok: false, error: 'Session snapshot not found' });
  }
  res.json({ ok: true, session: doc });
});

app.delete('/api/sessions/:id', requireActiveUser, function (req, res) {
  const dir = getUserSessionsDir(req);
  const id = sanitizeId(req.params.id);
  if (id === 'autosave') {
    return res.status(400).json({ ok: false, error: 'Cannot delete autosave slot directly' });
  }
  const filePath = path.join(dir, id + '.json');
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }
  res.json({ ok: true });
});

// Shared Team Snapshots (/data/shared-sessions)
app.get('/api/sessions-shared', requireActiveUser, function (_req, res) {
  try {
    const users = loadUsers();
    const userNameById = {};
    users.forEach(function (u) { userNameById[u.id] = decryptPii(u.nameEnc) || 'User'; });
    const files = listDirFilesSafe(SHARED_SESSIONS_DIR).filter(function (f) {
      return f.endsWith('.json') && !f.endsWith('.tmp');
    });
    const list = files.map(function (f) {
      const doc = readJsonSafe(path.join(SHARED_SESSIONS_DIR, f));
      if (!doc) return null;
      const manual = (doc.state && doc.state.manual) || {};
      return {
        id: doc.id || f.replace(/\.json$/, ''),
        name: doc.name || manual.name || 'Shared Manual',
        manualName: manual.name || '',
        nodeCount: countContentNodes(manual.contentNodes || []),
        ownerId: doc.ownerId || '',
        authorName: userNameById[doc.ownerId] || doc.authorLabel || 'Instructor',
        updatedAt: doc.updatedAt || ''
      };
    }).filter(Boolean).sort(function (a, b) {
      return String(b.updatedAt).localeCompare(String(a.updatedAt));
    });
    res.json({ ok: true, sessions: list });
  } catch (err) {
    console.error('API error:', err);
    res.status(500).json({ ok: false, error: 'Internal server error' });
  }
});

app.post('/api/sessions-shared', requireActiveUser, function (req, res) {
  try {
    const body = req.body || {};
    const id = sanitizeId(body.id || ('shared-' + Date.now()));
    const state = compactStateForDisk(body.state || {});
    const name = String(body.name || (state.manual && state.manual.name) || 'Shared Manual').trim();
    const record = {
      id: id,
      ownerId: req.user ? req.user.id : 'legacy',
      name: name,
      updatedAt: new Date().toISOString(),
      state: state
    };
    atomicWriteJson(path.join(SHARED_SESSIONS_DIR, id + '.json'), record);
    res.json({ ok: true, id: id, name: name, updatedAt: record.updatedAt });
  } catch (err) {
    console.error('API error:', err);
    res.status(500).json({ ok: false, error: 'Internal server error' });
  }
});

app.get('/api/sessions-shared/:id', requireActiveUser, function (req, res) {
  const id = sanitizeId(req.params.id);
  const doc = readJsonSafe(path.join(SHARED_SESSIONS_DIR, id + '.json'));
  if (!doc) return res.status(404).json({ ok: false, error: 'Shared snapshot not found' });
  res.json({ ok: true, session: doc });
});

app.delete('/api/sessions-shared/:id', requireActiveUser, function (req, res) {
  const id = sanitizeId(req.params.id);
  const filePath = path.join(SHARED_SESSIONS_DIR, id + '.json');
  const doc = readJsonSafe(filePath);
  if (!doc) return res.status(404).json({ ok: false, error: 'Shared snapshot not found' });
  if (req.user && req.user.role !== 'admin' && doc.ownerId !== req.user.id) {
    return res.status(403).json({ ok: false, error: 'Only the author or an administrator can delete this shared manual' });
  }
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  res.json({ ok: true });
});

/* =========================================================================
 * Per-User Saved Multi-Manual Projects (/data/users/<id>/projects)
 * ========================================================================= */
function buildProjectSummary(doc) {
  const st = (doc && doc.state) || {};
  const manual = st.manual || {};
  const stats = countManualStats(manual);
  return {
    id: doc.id,
    title: doc.title || manual.name || 'Untitled Project',
    manualName: manual.name || '',
    languageCode: manual.defaultLanguageCode || 'en',
    colorTheme: manual.colorTheme || 'crimson-slate',
    nodeCount: stats.nodeCount,
    stepCount: stats.stepCount,
    imageCount: stats.imageCount,
    createdAt: doc.createdAt || doc.updatedAt || '',
    updatedAt: doc.updatedAt || ''
  };
}

app.get('/api/projects', requireActiveUser, function (req, res) {
  try {
    const dir = getUserProjectsDir(req);
    const files = listDirFilesSafe(dir).filter(function (f) {
      return f.endsWith('.json') && !f.endsWith('.tmp');
    });
    const list = files
      .map(function (f) {
        const doc = readJsonSafe(path.join(dir, f));
        if (!doc) return null;
        if (!doc.id) doc.id = f.replace(/\.json$/, '');
        return buildProjectSummary(doc);
      })
      .filter(Boolean)
      .sort(function (a, b) {
        return String(b.updatedAt).localeCompare(String(a.updatedAt));
      });
    res.json({ ok: true, projects: list });
  } catch (err) {
    console.error('API error:', err);
    res.status(500).json({ ok: false, error: 'Internal server error' });
  }
});

app.post('/api/projects', requireActiveUser, function (req, res) {
  try {
    const dir = getUserProjectsDir(req);
    const body = req.body || {};
    const id = sanitizeId(body.id || ('proj-' + crypto.randomUUID().slice(0, 12)));
    const compactState = compactStateForDisk(body.state || {});
    compactState.activeProjectId = id;
    const title = String(body.title || (compactState.manual && compactState.manual.name) || 'Untitled Project').trim();
    compactState.activeProjectTitle = title;
    const now = new Date().toISOString();
    const record = {
      id: id,
      ownerId: req.user ? req.user.id : 'legacy',
      title: title,
      createdAt: now,
      updatedAt: now,
      state: compactState
    };
    atomicWriteJson(path.join(dir, id + '.json'), record);
    res.status(201).json({ ok: true, project: buildProjectSummary(record) });
  } catch (err) {
    console.error('API error:', err);
    res.status(500).json({ ok: false, error: 'Internal server error' });
  }
});

app.get('/api/projects/:id', requireActiveUser, function (req, res) {
  const dir = getUserProjectsDir(req);
  const id = sanitizeId(req.params.id);
  const doc = readJsonSafe(path.join(dir, id + '.json'));
  if (!doc) {
    return res.status(404).json({ ok: false, error: 'Project not found' });
  }
  res.json({ ok: true, project: doc });
});

app.put('/api/projects/:id', requireActiveUser, function (req, res) {
  try {
    const dir = getUserProjectsDir(req);
    const id = sanitizeId(req.params.id);
    const filePath = path.join(dir, id + '.json');
    const existing = readJsonSafe(filePath);
    if (!existing) {
      return res.status(404).json({ ok: false, error: 'Project not found' });
    }
    const body = req.body || {};
    const nextState = body.state ? compactStateForDisk(body.state) : (existing.state || {});
    const title = String(body.title !== undefined ? body.title : (existing.title || (nextState.manual && nextState.manual.name) || 'Untitled Project')).trim();
    nextState.activeProjectId = id;
    nextState.activeProjectTitle = title;
    const updated = {
      id: id,
      ownerId: existing.ownerId || (req.user ? req.user.id : 'legacy'),
      title: title,
      createdAt: existing.createdAt || existing.updatedAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      state: nextState
    };
    atomicWriteJson(filePath, updated);
    res.json({ ok: true, project: buildProjectSummary(updated) });
  } catch (err) {
    console.error('API error:', err);
    res.status(500).json({ ok: false, error: 'Internal server error' });
  }
});

app.post('/api/projects/:id/autosave', requireActiveUser, function (req, res) {
  try {
    const dir = getUserProjectsDir(req);
    const id = sanitizeId(req.params.id);
    const filePath = path.join(dir, id + '.json');
    const existing = readJsonSafe(filePath);
    if (!existing) {
      return res.status(404).json({ ok: false, error: 'Project not found' });
    }
    const payload = compactStateForDisk(req.body || {});
    payload.activeProjectId = id;
    const title = String(payload.activeProjectTitle || existing.title || (payload.manual && payload.manual.name) || 'Untitled Project').trim();
    payload.activeProjectTitle = title;
    const updated = {
      id: id,
      ownerId: existing.ownerId || (req.user ? req.user.id : 'legacy'),
      title: title,
      createdAt: existing.createdAt || existing.updatedAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      state: payload
    };
    atomicWriteJson(filePath, updated);
    res.json({ ok: true, updatedAt: updated.updatedAt });
  } catch (err) {
    console.error('API error:', err);
    res.status(500).json({ ok: false, error: 'Internal server error' });
  }
});

app.post('/api/projects/:id/duplicate', requireActiveUser, function (req, res) {
  try {
    const dir = getUserProjectsDir(req);
    const srcId = sanitizeId(req.params.id);
    const existing = readJsonSafe(path.join(dir, srcId + '.json'));
    if (!existing) {
      return res.status(404).json({ ok: false, error: 'Project not found' });
    }
    const newId = sanitizeId('proj-' + crypto.randomUUID().slice(0, 12));
    const title = String((req.body && req.body.title) || ((existing.title || 'Project') + ' (Copy)')).trim();
    const clonedState = compactStateForDisk(existing.state || {});
    if (clonedState.manual) {
      clonedState.manual = Object.assign({}, clonedState.manual, { id: crypto.randomUUID() });
    }
    clonedState.activeProjectId = newId;
    clonedState.activeProjectTitle = title;
    const now = new Date().toISOString();
    const record = {
      id: newId,
      ownerId: req.user ? req.user.id : 'legacy',
      title: title,
      createdAt: now,
      updatedAt: now,
      state: clonedState
    };
    atomicWriteJson(path.join(dir, newId + '.json'), record);
    res.status(201).json({ ok: true, project: buildProjectSummary(record) });
  } catch (err) {
    console.error('API error:', err);
    res.status(500).json({ ok: false, error: 'Internal server error' });
  }
});

app.delete('/api/projects/:id', requireActiveUser, function (req, res) {
  const dir = getUserProjectsDir(req);
  const id = sanitizeId(req.params.id);
  const filePath = path.join(dir, id + '.json');
  if (!fs.existsSync(filePath)) {
    return res.status(404).json({ ok: false, error: 'Project not found' });
  }
  fs.unlinkSync(filePath);
  res.json({ ok: true });
});

/* =========================================================================
 * Persistent Image Upload & Retrieval
 * ========================================================================= */
app.post('/api/images', requireActiveUser, function (req, res) {
  try {
    const body = req.body || {};
    const preferredName = body.filename || (crypto.randomUUID() + '.png');
    let buf = null;

    if (body.dataUrl) {
      const decoded = decodeDataUrl(body.dataUrl);
      if (!decoded) {
        return res.status(400).json({ ok: false, error: 'Invalid dataUrl' });
      }
      buf = decoded.buffer;
    } else if (body.base64) {
      buf = Buffer.from(String(body.base64), 'base64');
    } else {
      return res.status(400).json({ ok: false, error: 'Missing image payload' });
    }

    const saved = writeImageImmutable(buf, preferredName);
    res.json({
      ok: true,
      filename: saved.filename,
      src: saved.src,
      previewUrl: saved.previewUrl
    });
  } catch (err) {
    if (err.status === 400) {
      return res.status(400).json({ ok: false, error: err.message });
    }
    console.error('Image upload error:', err);
    res.status(500).json({ ok: false, error: 'Internal server error' });
  }
});

app.get('/api/images/:filename', requireActiveUser, function (req, res) {
  const filename = sanitizeFilename(req.params.filename);
  const filePath = path.join(IMAGES_DIR, filename);
  if (!fs.existsSync(filePath)) {
    return res.status(404).send('Image not found');
  }
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.type(guessMimeType(filename));
  res.sendFile(filePath);
});

// Locate image bytes from request payload, /data/images, bundled assets, or sample manuals
function resolveImageBufferForZip(filename, imagesMeta, sampleSource) {
  const cleanName = sanitizeFilename(filename);
  const metaEntry = (imagesMeta && (imagesMeta[cleanName] || imagesMeta['./images/' + cleanName])) || null;
  if (metaEntry && metaEntry.dataUrl) {
    const decoded = decodeDataUrl(metaEntry.dataUrl);
    if (decoded) return decoded.buffer;
  }

  const diskPath = path.join(IMAGES_DIR, cleanName);
  if (fs.existsSync(diskPath)) {
    return fs.readFileSync(diskPath);
  }

  const sampleDirs = [];
  if (sampleSource === 'annexb') {
    sampleDirs.push(path.join(__dirname, 'dsac.annexb.lab01-en', 'images'));
    sampleDirs.push(path.join(__dirname, 'dsac.annexc.lab01-en', 'images'));
  } else if (sampleSource === 'annexc') {
    sampleDirs.push(path.join(__dirname, 'dsac.annexc.lab01-en', 'images'));
    sampleDirs.push(path.join(__dirname, 'dsac.annexb.lab01-en', 'images'));
  } else {
    sampleDirs.push(path.join(__dirname, 'dsac.annexb.lab01-en', 'images'));
    sampleDirs.push(path.join(__dirname, 'dsac.annexc.lab01-en', 'images'));
  }
  sampleDirs.push(path.join(__dirname, 'public', 'assets'));

  for (let i = 0; i < sampleDirs.length; i++) {
    const candidate = path.join(sampleDirs[i], cleanName);
    if (fs.existsSync(candidate)) {
      return fs.readFileSync(candidate);
    }
  }
  return null;
}

/* =========================================================================
 * Export Endpoints: VLP XML/ZIP (Existing) & Student Document Formats (.pdf, .html, .mdx, .rtf)
 * ========================================================================= */
app.post('/api/export-zip', requireActiveUser, async function (req, res) {
  try {
    const body = req.body || {};
    const manual = body.manual;
    if (!manual || !Array.isArray(manual.contentNodes)) {
      return res.status(400).json({ ok: false, error: 'Missing manual payload' });
    }
    const imagesMeta = body.imagesMeta || {};
    const sampleSource = body.sampleSource || '';
    const lang = manual.defaultLanguageCode || 'en';
    const baseName = sanitizeId(manual.name || 'vlp.manual');
    const folderName = baseName.endsWith('-' + lang) ? baseName : (baseName + '-' + lang);

    const xmlContent = VLPFormatter.serializeManualToXml(manual, imagesMeta);

    const zip = new JSZip();
    const rootFolder = zip.folder(folderName);
    rootFolder.file('content.xml', xmlContent);

    const referencedFiles = new Set();
    function walkCollectImages(nodes) {
      (nodes || []).forEach(function (n) {
        const html = VLPFormatter.generateNodeHtml(n, { imageMode: 'vlp' });
        const re = /<img\b[^>]*\bsrc=["'](?:\.\/images\/|\.\/assets\/)([^"'?#]+)["']/gi;
        let m;
        while ((m = re.exec(html)) !== null) {
          referencedFiles.add(sanitizeFilename(m[1]));
        }
        (n.images || []).forEach(function (im) {
          if (im.filename) referencedFiles.add(sanitizeFilename(im.filename));
        });
        walkCollectImages(n.children || []);
      });
    }
    walkCollectImages(manual.contentNodes);

    if (referencedFiles.size > 0) {
      const imagesFolder = rootFolder.folder('images');
      referencedFiles.forEach(function (fn) {
        const buf = resolveImageBufferForZip(fn, imagesMeta, sampleSource);
        if (buf) {
          imagesFolder.file(fn, buf);
        }
      });
    }

    const zipBuffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="' + folderName + '.zip"');
    res.send(zipBuffer);
  } catch (err) {
    console.error('API error:', err);
    res.status(500).json({ ok: false, error: 'Internal server error' });
  }
});

const MAX_ZIP_ENTRIES = 500;
const MAX_ZIP_XML_BYTES = 25 * 1024 * 1024;
const MAX_ZIP_UNCOMPRESSED_BYTES = 250 * 1024 * 1024;

function isUnsafeZipPath(entryPath) {
  const parts = String(entryPath || '').replace(/\\/g, '/').split('/');
  return parts.some(function (seg) {
    return seg === '..' || seg === '__proto__' || seg === 'constructor' || seg === 'prototype';
  });
}

function rewriteManualImageRefs(manual, renamedMap) {
  const keys = Object.keys(renamedMap || {});
  if (!manual || keys.length === 0) return;
  function replaceRef(src) {
    if (!src) return src;
    const fn = VLPFormatter.extractFilenameFromSrc(src);
    if (fn && renamedMap[fn]) {
      return './images/' + renamedMap[fn];
    }
    return src;
  }
  function walk(nodes) {
    (nodes || []).forEach(function (n) {
      if (n.overview && n.overview.bannerSrc) {
        n.overview.bannerSrc = replaceRef(n.overview.bannerSrc);
      }
      if (n.stepsData && Array.isArray(n.stepsData.steps)) {
        n.stepsData.steps.forEach(function (st) {
          (st.images || []).forEach(function (im) {
            if (im && im.src) im.src = replaceRef(im.src);
          });
        });
      }
      (n.images || []).forEach(function (im) {
        if (im) {
          const origFn = im.filename || VLPFormatter.extractFilenameFromSrc(im.src);
          if (origFn && renamedMap[origFn]) {
            im.filename = renamedMap[origFn];
            im.src = './images/' + renamedMap[origFn];
          }
        }
      });
      if (n.rawHtml) {
        n.rawHtml = String(n.rawHtml).replace(/(<img\b[^>]*\bsrc=["'])([^"']+)(["'])/gi, function (_m, p1, src, p3) {
          return p1 + replaceRef(src) + p3;
        });
      }
      walk(n.children || []);
    });
  }
  walk(manual.contentNodes || []);
}

app.post('/api/import-zip', requireActiveUser, async function (req, res) {
  try {
    let zipBuf = null;
    if (Buffer.isBuffer(req.body)) {
      zipBuf = req.body;
    } else if (req.body && req.body.zipBase64) {
      const cleaned = String(req.body.zipBase64).replace(/^data:[^;]+;base64,/, '');
      zipBuf = Buffer.from(cleaned, 'base64');
    } else {
      return res.status(400).json({ ok: false, error: 'Missing zip payload' });
    }

    const zip = await JSZip.loadAsync(zipBuf);
    const entries = Object.keys(zip.files).filter(function (k) {
      return !zip.files[k].dir && !isUnsafeZipPath(k);
    });
    if (entries.length > MAX_ZIP_ENTRIES) {
      return res.status(400).json({ ok: false, error: 'Archive exceeds maximum entry limit (' + MAX_ZIP_ENTRIES + ')' });
    }

    const xmlKey = entries.find(function (k) {
      return path.basename(k).toLowerCase() === 'content.xml';
    });
    if (!xmlKey) {
      return res.status(400).json({ ok: false, error: 'Archive does not contain content.xml' });
    }

    const xmlBuf = await zip.files[xmlKey].async('nodebuffer');
    if (xmlBuf.length > MAX_ZIP_XML_BYTES) {
      return res.status(400).json({ ok: false, error: 'content.xml exceeds maximum uncompressed size limit' });
    }
    let totalExtractedBytes = xmlBuf.length;
    const manual = VLPFormatter.parseXmlToManual(xmlBuf.toString('utf8'));

    const imageMap = {};
    const renamedMap = {};
    for (let i = 0; i < entries.length; i++) {
      const k = entries[i];
      if (!/\/images\/|\bimages\//i.test(k)) continue;
      const origFn = sanitizeFilename(path.basename(k));
      const buf = await zip.files[k].async('nodebuffer');
      totalExtractedBytes += buf.length;
      if (totalExtractedBytes > MAX_ZIP_UNCOMPRESSED_BYTES) {
        return res.status(400).json({ ok: false, error: 'Archive exceeds maximum uncompressed size limit' });
      }
      let saved;
      try {
        saved = writeImageImmutable(buf, origFn);
      } catch (_invalidImgErr) {
        continue;
      }
      if (saved.filename !== origFn) {
        renamedMap[origFn] = saved.filename;
      }
      imageMap[saved.filename] = {
        filename: saved.filename,
        src: saved.src,
        previewUrl: saved.previewUrl
      };
    }

    rewriteManualImageRefs(manual, renamedMap);
    res.json({ ok: true, manual: manual, imageMap: imageMap });
  } catch (err) {
    if (err && err.message && err.message.indexOf('XML') !== -1) {
      return res.status(400).json({ ok: false, error: err.message });
    }
    console.error('Import ZIP error:', err);
    res.status(500).json({ ok: false, error: 'Internal server error' });
  }
});

app.post('/api/export-document', requireActiveUser, function (req, res) {
  try {
    const body = req.body || {};
    const manual = body.manual;
    const format = String(body.format || 'pdf').toLowerCase();
    const scope = body.scope === 'current' ? 'current' : 'full';
    const activeNodeId = body.activeNodeId || '';
    const imagesMeta = Object.assign({}, body.imagesMeta || {});
    const sampleSource = body.sampleSource || '';

    if (!manual || !Array.isArray(manual.contentNodes)) {
      return res.status(400).json({ ok: false, error: 'Missing manual payload' });
    }
    if (!['pdf', 'html', 'mdx', 'rtf'].includes(format)) {
      return res.status(400).json({ ok: false, error: 'Unsupported format: ' + format });
    }

    // Resolve all referenced image buffers & base64 dataUrls for offline self-contained student exports
    const resolvedImages = {};
    const nodesToExport = VLPFormatter.collectExportNodes(manual, scope, activeNodeId);
    nodesToExport.forEach(function (it) {
      const html = VLPFormatter.generateNodeHtml(it.node, { imageMode: 'vlp' });
      const re = /<img\b[^>]*\bsrc=["']([^"']+)["']/gi;
      let m;
      while ((m = re.exec(html)) !== null) {
        const rawSrc = m[1];
        if (rawSrc.startsWith('data:')) {
          const decoded = decodeDataUrl(rawSrc);
          if (decoded) resolvedImages[rawSrc] = decoded.buffer;
        } else {
          const fn = VLPFormatter.extractFilenameFromSrc(rawSrc);
          const buf = resolveImageBufferForZip(fn, imagesMeta, sampleSource);
          if (buf) {
            resolvedImages[rawSrc] = buf;
            resolvedImages[fn] = buf;
            resolvedImages['./images/' + fn] = buf;
            if (!imagesMeta[fn] || !imagesMeta[fn].dataUrl) {
              imagesMeta[fn] = Object.assign({}, imagesMeta[fn] || {}, {
                filename: fn,
                dataUrl: 'data:' + guessMimeType(fn) + ';base64,' + buf.toString('base64')
              });
            }
          }
        }
      }
    });

    const baseFilename = sanitizeId((manual.name || 'vlp-manual') + (scope === 'current' ? '-page' : ''));
    const exportOpts = {
      scope: scope,
      activeNodeId: activeNodeId,
      imageMap: imagesMeta,
      samplePrefix: sampleSource ? '/samples/' + sampleSource + '/images' : '',
      colorTheme: manual.colorTheme || 'crimson-slate',
      resolvedImages: resolvedImages
    };

    if (format === 'html') {
      const htmlOut = VLPFormatter.generateStandaloneManualHtml(manual, exportOpts);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="' + baseFilename + '.html"');
      return res.send(htmlOut);
    }

    if (format === 'mdx') {
      const mdxOut = VLPFormatter.generateManualMdx(manual, exportOpts);
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="' + baseFilename + '.mdx"');
      return res.send(mdxOut);
    }

    if (format === 'rtf') {
      const rtfOut = VLPFormatter.generateManualRtf(manual, exportOpts);
      res.setHeader('Content-Type', 'application/rtf; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="' + baseFilename + '.rtf"');
      return res.send(rtfOut);
    }

    const pdfBuf = VLPFormatter.generateManualPdfBuffer(manual, exportOpts);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="' + baseFilename + '.pdf"');
    return res.send(pdfBuf);
  } catch (err) {
    console.error('Export document error:', err);
    res.status(500).json({ ok: false, error: 'Internal server error' });
  }
});

// Return clean JSON error responses on /api/* instead of Express HTML error pages
app.use(function (err, _req, res, next) {
  if (!err) return next();
  if (err.type === 'entity.too.large' || err.status === 413) {
    return res.status(413).json({
      ok: false,
      error: 'Request payload too large. Try saving again or removing unused embedded images.'
    });
  }
  if (err.type === 'entity.parse.failed' || err.status === 400) {
    return res.status(400).json({ ok: false, error: 'Malformed JSON request payload.' });
  }
  if (err.status && err.status < 500) {
    return res.status(err.status).json({ ok: false, error: err.message || 'Bad request' });
  }
  console.error('Unhandled API error:', err);
  return res.status(500).json({ ok: false, error: 'Internal server error' });
});

app.listen(PORT, '0.0.0.0', function () {
  console.log('VLP Manual Generator listening on http://0.0.0.0:' + PORT);
  console.log('Persistent storage directory: ' + DATA_DIR);
});
