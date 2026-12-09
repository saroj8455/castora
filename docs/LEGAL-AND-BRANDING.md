# Legal, branding and privacy notes

> These are engineering guardrails, not legal advice. Talk to a lawyer before selling.

## Brand
- **Product:** Castora. **Company:** DevAPIHub. **Website:** https://devapihub.cloud. **App ID:** `cloud.devapihub.castora`.
- **Logo:** original SVG artwork in `src/assets/logo.svg`: a white "C" lens arc around a coral record dot, on an indigo-to-violet rounded square.
- **Trademark:** a web search (2026-12-08) found no screen recorder named Castora. Do a formal trademark search in your sales markets before launch (P6-01b).
- **Repository folder:** the folder is still named `CanvidClone`. It's internal only and never appears in the product. Rename it whenever convenient.

## Competitors: what we may and may not do
- **Allowed:** build similar *features* (auto-zoom, webcam overlay, backgrounds, captions). Features and ideas aren't protected by copyright.
- **Not allowed:**
  - copying code or assets from Canvid or any other commercial app, including extracting `app.asar` from an installed copy, or copying icons, wallpapers, cursors, sounds, fonts or UI text
  - using their names or logos in the product, installer or store listing
  - implying we're affiliated with them

  Comparison marketing must be factual.
- **Our built-in visuals are original:** the wallpapers and gradients are procedural, defined in code in `editor/js/defaults.js`, and there are no third-party images.

## Third-party licenses (shipped)
| Component | License | Obligation |
|---|---|---|
| Electron and Chromium | MIT plus various | Notices ship in the app (`LICENSES.chromium.html`) |
| mediabunny | MPL-2.0 | Ship its license (copied to `vendor/`). Its files must stay unmodified, or the changes must be published |
| gifenc | MIT | Include the notice |
| uiohook-napi (and libuiohook) | MIT | Include the notice |

Third-party notices: `npm run notices` regenerates `src/assets/THIRD_PARTY_NOTICES.txt` (shipped next to the exe, linked from Settings → About). **Re-run it whenever a shipped dependency changes.** **No GPL** in the shipped app; libuiohook (LGPL-3.0) stays a separately replaceable `.node` file (ADR-018).

## Privacy (put this in the privacy policy before selling)
- Recordings (screen, system audio, microphone, webcam) stay on the user's computer unless they export or share them.
- While recording, Castora records **mouse position and mouse-button clicks** to power auto-zoom. It never records keyboard input.
- **AI captions** send the recording's audio (mono Opus) to Google Gemini (or OpenAI, if configured) for transcription, and only when the user clicks Generate. Disclose this and link the provider's data-usage terms (Gemini API terms: free-tier data may be used to improve Google products).
- **No telemetry, no cloud.** Windows have no network access at all (ADR-015). Voice clarity and webcam background blur run on-device.
- **Local logs** in `%APPDATA%\Castora\logs` contain errors only (API keys redacted) and never leave the machine unless the user sends them.
- API keys stay on the user's machine, in a `.env` file, and are used only by the main process.

## Before selling (Phase 6)
1. Trademark search.
2. Code-signing certificate.
3. EULA and privacy policy.
4. Licensing and activation (offline license keys, ADR-015).
5. Auto-update.
6. ~~Third-party notices~~ (done, P6-05).
7. ~~Local error logs~~ (done); no remote crash reporting (local-only).
