const { withAppBuildGradle } = require('expo/config-plugins');

const RELEASE_SIGNING_MARKER = 'ANDROID_UPLOAD_STORE_FILE';

const RELEASE_SIGNING_CONFIG = `        release {
            def uploadStoreFile = System.getenv("ANDROID_UPLOAD_STORE_FILE") ?: findProperty("ANDROID_UPLOAD_STORE_FILE")
            if (uploadStoreFile) {
                storeFile file(uploadStoreFile)
                storePassword System.getenv("ANDROID_UPLOAD_STORE_PASSWORD") ?: findProperty("ANDROID_UPLOAD_STORE_PASSWORD")
                keyAlias System.getenv("ANDROID_UPLOAD_KEY_ALIAS") ?: findProperty("ANDROID_UPLOAD_KEY_ALIAS")
                keyPassword System.getenv("ANDROID_UPLOAD_KEY_PASSWORD") ?: findProperty("ANDROID_UPLOAD_KEY_PASSWORD")
            }
        }`;

const DEBUG_SIGNING_BLOCK = /(signingConfigs\s*\{\s*debug\s*\{[\s\S]*?\n\s*\})\n(\s*\})/;
const RELEASE_BUILD_SIGNING =
  /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig\s+signingConfigs\.debug/;

// Injects an optional release signingConfig driven by environment variables or Gradle properties.
function applyReleaseSigning(contents) {
  if (contents.includes(RELEASE_SIGNING_MARKER)) {
    return contents;
  }

  if (!DEBUG_SIGNING_BLOCK.test(contents)) {
    throw new Error('Could not find signingConfigs.debug block in android/app/build.gradle');
  }

  let updated = contents.replace(DEBUG_SIGNING_BLOCK, `$1\n${RELEASE_SIGNING_CONFIG}\n$2`);

  if (!RELEASE_BUILD_SIGNING.test(updated)) {
    throw new Error('Could not find release signingConfig in android/app/build.gradle');
  }

  updated = updated.replace(
    RELEASE_BUILD_SIGNING,
    '$1signingConfig signingConfigs.release.storeFile ? signingConfigs.release : signingConfigs.debug',
  );

  return updated;
}

function withAndroidReleaseSigning(config) {
  return withAppBuildGradle(config, (mod) => {
    if (mod.modResults.language !== 'groovy') {
      throw new Error(`Expected Groovy android/app/build.gradle, got ${mod.modResults.language}`);
    }
    mod.modResults.contents = applyReleaseSigning(mod.modResults.contents);
    return mod;
  });
}

withAndroidReleaseSigning.applyReleaseSigning = applyReleaseSigning;

module.exports = withAndroidReleaseSigning;
