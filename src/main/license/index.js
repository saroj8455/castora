// License state for the app (P6-04, ADR-019): stored key, trial clock, and what to enforce.
// Fully offline. Stored in <userData>/license.json. The renderer only ever gets status(), never the key.
const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const { LICENSE_ENFORCED, TRIAL_DAYS } = require('../../shared/constants');
const env = require('../env');
const { verify, isExpired, clean } = require('./licenseKey');
const PUBLIC_KEY = require('./publicKey');

const DAY = 86400000;
const file = () => path.join(app.getPath('userData'), 'license.json');

function load() {
  try {
    return JSON.parse(fs.readFileSync(file(), 'utf8'));
  } catch {
    return {};
  }
}

function save(data) {
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify(data, null, 2));
}

// Enforcement is off until the owner turns it on (constants.LICENSE_ENFORCED).
// CASTORA_ENFORCE_LICENSE=1 in .env previews the enforced experience during development.
function enforced() {
  return LICENSE_ENFORCED || env.get('CASTORA_ENFORCE_LICENSE') === '1';
}

/** Current status. Also starts the trial on first call and guards against clock roll-back. */
function status() {
  const data = load();
  let changed = false;
  // Never let time go backwards: a clock set back can't extend a trial or an expiring key.
  const now = Math.max(Date.now(), data.lastSeen || 0);
  if (!data.lastSeen || now - data.lastSeen > 60000) {
    data.lastSeen = now;
    changed = true;
  }
  if (!data.trialStart) {
    data.trialStart = now;
    changed = true;
  }
  if (changed) save(data);

  const base = { enforced: enforced(), trialDays: TRIAL_DAYS };
  if (data.key) {
    const r = verify(data.key, PUBLIC_KEY);
    if (r.ok) {
      const p = r.payload;
      const expired = isExpired(p, now);
      return {
        ...base,
        state: expired ? 'expired' : 'licensed',
        licensed: !expired,
        name: p.name || null,
        email: p.email || null,
        plan: p.plan,
        expires: p.exp || null,
        keyHint: data.key.slice(-6),
        watermark: base.enforced && expired,
      };
    }
  }
  const daysLeft = Math.max(0, Math.ceil((data.trialStart + TRIAL_DAYS * DAY - now) / DAY));
  return { ...base, state: daysLeft > 0 ? 'trial' : 'trial-ended', licensed: false, trialDaysLeft: daysLeft, watermark: base.enforced && daysLeft === 0 };
}

/** Verify and store a key. Returns { ok, status } or { ok: false, reason }. */
function activate(key) {
  if (typeof key !== 'string' || key.length > 4096) return { ok: false, reason: 'This is not a Castora license key.' };
  const r = verify(key, PUBLIC_KEY);
  if (!r.ok) return r;
  if (isExpired(r.payload, Date.now())) return { ok: false, reason: `This license expired on ${r.payload.exp}.` };
  save({ ...load(), key: clean(key) });
  return { ok: true, status: status() };
}

function remove() {
  const data = load();
  delete data.key;
  save(data);
  return status();
}

module.exports = { status, activate, remove };
