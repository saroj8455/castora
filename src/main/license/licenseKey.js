// Offline license keys (ROADMAP P6-04, ADR-019): Ed25519 signatures, verified with the public key
// built into the app. No activation server. Pure module (no Electron) so tools and tests can use it.
//
// Key format:  CAST1-<base64url(JSON payload)>.<base64url(signature over the payload bytes)>
// Payload:     { v: 1, lid, name, email, plan, iat: ISO date, exp: ISO date | null }
const crypto = require('crypto');

const PREFIX = 'CAST1-';

const b64u = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');

/** Sign a payload with an Ed25519 private key (PEM). Used only by scripts/license-tool.js. */
function issue(payload, privateKeyPem) {
  const body = Buffer.from(JSON.stringify({ v: 1, ...payload }), 'utf8');
  const sig = crypto.sign(null, body, crypto.createPrivateKey(privateKeyPem));
  return `${PREFIX}${b64u(body)}.${b64u(sig)}`;
}

/** Normalize what a user pasted (line breaks, spaces, surrounding quotes). */
function clean(key) {
  return String(key || '').replace(/[\s"'`]/g, '');
}

/**
 * Verify a key. Returns { ok: true, payload } or { ok: false, reason }.
 * Expiry is NOT checked here (see status()) so an expired key still shows who it belongs to.
 */
function verify(key, publicKeyPem) {
  const k = clean(key);
  if (!k.startsWith(PREFIX)) return { ok: false, reason: 'This is not a Castora license key.' };
  const parts = k.slice(PREFIX.length).split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, reason: 'The license key is incomplete. Copy the whole key.' };
  let body;
  let sig;
  try {
    body = unb64u(parts[0]);
    sig = unb64u(parts[1]);
  } catch {
    return { ok: false, reason: 'The license key is damaged.' };
  }
  let valid = false;
  try {
    valid = sig.length === 64 && crypto.verify(null, body, crypto.createPublicKey(publicKeyPem), sig);
  } catch {
    valid = false;
  }
  if (!valid) return { ok: false, reason: 'This license key is not valid.' };
  let payload;
  try {
    payload = JSON.parse(body.toString('utf8'));
  } catch {
    return { ok: false, reason: 'The license key is damaged.' };
  }
  if (payload.v !== 1) return { ok: false, reason: 'This license key needs a newer version of Castora.' };
  return { ok: true, payload, key: k };
}

/** True if the payload has expired at `now` (ms). Perpetual keys have exp = null. */
function isExpired(payload, now) {
  return Boolean(payload.exp) && Date.parse(payload.exp) < now;
}

module.exports = { issue, verify, clean, isExpired, PREFIX };
