const { DEFAULT_SOURCE_SKIPS, SourceSkips } = require('expo/fingerprint');

/** @type {import('expo/fingerprint').Config} */
module.exports = {
  // Neither reaches the native build, so changing them must not call for a store release.
  sourceSkips: DEFAULT_SOURCE_SKIPS | SourceSkips.PackageJsonScriptsAll | SourceSkips.GitIgnore,
  // A build trusts only the certificate it was made with, so a new one calls for new builds.
  extraSources: [{ type: 'file', filePath: 'ota/certificate.crt', reasons: ['codeSigningCertificate'] }],
};
