// Single source of truth for product identity (docs/LEGAL-AND-BRANDING.md).
// Keep "name"/"productName"/"build.appId" in package.json in sync.
module.exports = {
  APP_NAME: 'Castora',
  APP_ID: 'cloud.devapihub.castora',
  COMPANY: 'DevAPIHub',
  WEBSITE: 'https://devapihub.cloud',
  // Folder created under the user's Videos directory for recordings.
  RECORDINGS_FOLDER: 'Castora',
  // Custom protocol that serves project media with HTTP range support (src/main/mediaProtocol.js).
  MEDIA_SCHEME: 'castora-media',
  // Project manifest schema version (docs/RECORDING-FORMAT.md).
  PROJECT_SCHEMA_VERSION: 5, // 5: files.mic (separate mic track); 4: cursor.windowBounds; 3: region, recovered (docs/RECORDING-FORMAT.md)
  // Media tracks a recording session may write. Anything else is rejected.
  TRACKS: ['screen', 'camera', 'mic'],
  // Licensing (docs/LICENSING.md). Off until the owner decides pricing: when false, everything works
  // and Settings only shows the license/trial status. When true, exports after the trial (or with an
  // expired key) get a "Made with Castora" watermark.
  LICENSE_ENFORCED: false,
  TRIAL_DAYS: 14,
};
