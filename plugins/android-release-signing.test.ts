const { applyReleaseSigning } = require('./android-release-signing') as {
  applyReleaseSigning: (contents: string) => string;
};

const SAMPLE_BUILD_GRADLE = `
android {
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            signingConfig signingConfigs.debug
            minifyEnabled true
        }
    }
}
`;

describe('applyReleaseSigning', () => {
  it('injects the release signing config and leaves debug signing untouched', () => {
    const result = applyReleaseSigning(SAMPLE_BUILD_GRADLE);

    expect(result).toContain('ANDROID_UPLOAD_STORE_FILE');
    expect(result).toContain('ANDROID_UPLOAD_STORE_PASSWORD');
    expect(result).toContain('ANDROID_UPLOAD_KEY_ALIAS');
    expect(result).toContain('ANDROID_UPLOAD_KEY_PASSWORD');
    expect(result).toContain(
      'signingConfig signingConfigs.release.storeFile ? signingConfigs.release : signingConfigs.debug',
    );
    expect(result).toMatch(/debug\s*\{\s*signingConfig signingConfigs\.debug\s*\}/);
  });

  it('is idempotent when applied more than once', () => {
    const once = applyReleaseSigning(SAMPLE_BUILD_GRADLE);
    expect(applyReleaseSigning(once)).toBe(once);
  });

  it('throws if the expected Gradle blocks are missing', () => {
    expect(() => applyReleaseSigning('android {}')).toThrow('signingConfigs.debug');
  });
});
