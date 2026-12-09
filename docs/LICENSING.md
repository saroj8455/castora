# Licensing (offline license keys)

Castora sells as a one-time or yearly license that works **fully offline** (ADR-015, ADR-019). There's no activation server.

## How it works
- **Key format:** `CAST1-<payload>.<signature>`.
  - The payload is base64url JSON: `{ v, lid, name, email, plan, iat, exp }`. `exp` is `null` for a lifetime license.
  - The signature is **Ed25519** over the payload bytes.
- **Verifying:** the app checks keys with the public key in `src/main/license/publicKey.js`. Only someone holding the private key can create a valid key. Editing any character breaks the signature.
- **Storage:** `%APPDATA%\Castora\license.json` holds `{ key, trialStart, lastSeen }`.
  - `lastSeen` stops a clock set backwards from extending a trial or an expiring key.
  - Deleting the file restarts the trial. That's an accepted limit of offline licensing.
- **States** (`license:status`): `trial` (`TRIAL_DAYS` = 14), `trial-ended`, `licensed`, `expired`.
- **Enforcement:** `LICENSE_ENFORCED` in `src/shared/constants.js` is **`false` for now**. Everything works, and Settings only shows the status.
  - When set to `true`, exports after the trial or with an expired key get a small **"Made with Castora"** watermark. The compositor draws it, so the preview shows it too.
  - Nothing else is locked.
  - To preview the enforced experience in development, put `CASTORA_ENFORCE_LICENSE=1` in `.env`.

## Owner runbook
| Task | Command |
|---|---|
| One-time setup (already done 2026-12-08) | `npm run license -- keygen` |
| Sell a yearly license | `npm run license -- issue --name "Jane Doe" --email jane@example.com --days 365` |
| Sell a lifetime license | `npm run license -- issue --name "Jane Doe" --email jane@example.com --lifetime` |
| Check a key a customer sent | `npm run license -- verify CAST1-…` |

### Step by step: issue a key and activate it
1. Open a terminal (PowerShell) in the repo folder, on the machine that holds the private key.
2. Issue the key. Pick one:
   ```powershell
   # lifetime (never expires)
   npm run license -- issue --name "Jane Doe" --email jane@example.com --lifetime
   # 1 year
   npm run license -- issue --name "Jane Doe" --email jane@example.com --days 365
   # optional: --plan pro (default "pro"); --email can be left out
   ```
   - The `--` after `npm run license` is required: it passes the options to the tool.
   - Put names with spaces in quotes.
3. The tool prints one line starting with `CAST1-` and a summary such as `issued pro license a1b2c3d4e5f6 for Jane Doe, lifetime`. Copy the **whole** `CAST1-…` line; it has no spaces or line breaks.
4. Optional check: `npm run license -- verify CAST1-…` prints the decoded name, plan, `iat` and `exp` (`null` = lifetime). An error means the key was cut off or edited.
5. Send the key to the customer (email, order page). Keep the license id (`lid`, e.g. `a1b2c3d4e5f6`) with the order so you can find it later.
6. The customer opens **Castora → Settings → License**, pastes the key into the field and clicks **Activate**. The status changes to "Licensed" (lifetime, or with its end date). No internet is needed.

**Troubleshooting**
- `no private key at …`: you're on a machine without the private key, or `CASTORA_LICENSE_PRIVATE_KEY` points to the wrong file.
- "The license key is incomplete. Copy the whole key." / "The license key is damaged.": the paste lost part of the key (it must include the part after the `.`) or a character changed.
- "This license key is not valid.": the key was signed with a different private key than the one matching the app's `publicKey.js`.
- "This is not a Castora license key.": it doesn't start with `CAST1-`.
- "This license expired on …": a `--days` key is past its `exp` date; issue a new one.

`keygen` writes the private key to `%USERPROFILE%\.castora-license\private-key.pem`. To use another location, set `CASTORA_LICENSE_PRIVATE_KEY`.

**Back the private key up**, for example in a password manager, and never commit or share it.
- If you lose it, you can't issue new keys that existing installs accept.
- If it leaks, anyone can create keys. Recovering means running `keygen` again with a new key pair and shipping an update, and every key you issued before stops working.

The customer pastes the key into **Settings → License → Activate**. "Remove license from this computer" frees it, so the customer can move it to a new PC. There's no seat counting offline.

## Not done yet
- Selling and delivery: a payment provider with webhook-free manual issuing, or a small script on devapihub.cloud that calls `issue`. Kept out of the app by design.
- Key revocation lists. Offline keys can't be revoked. An app update could ship a blocklist of `lid`s if ever needed.
