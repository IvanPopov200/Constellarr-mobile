/* global Buffer, __dirname */
// Publishes signed updates to installed apps and takes them back. docs/UPDATES.md says when and how.
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const root = path.join(__dirname, '..');
const { url, codeSigningCertificate, codeSigningMetadata } = require('../app.json').expo.updates;
const buildsPath = path.join(__dirname, 'builds.json');
const keyPath = path.join(os.homedir(), '.config/constellarr/ota-signing-key.pem');
// The app gets bundles and images straight from the bucket. Everything offered to a fingerprint is under updates/, the live one as current.
const bucket = 'gs://constellarr-updates/mobile';
const files = 'https://storage.googleapis.com/constellarr-updates/mobile/assets';

const boundary = 'constellarr-update';
const types = { png: 'image/png', svg: 'image/svg+xml' };

const run = (command, ...args) => execFileSync(command, args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 1 << 28 }).trim();
const upload = (...options) => run('gcloud', 'storage', 'cp', '--no-user-output-enabled', ...options);
const hash = (algorithm, data, encoding) => crypto.createHash(algorithm).update(data).digest(encoding);

// The app checks the signature against the certificate it was built with, so nothing leaves here, or comes back, unless that passes.
function verify(body, signature, certificate = fs.readFileSync(path.join(root, codeSigningCertificate))) {
  if (!crypto.verify('sha256', Buffer.from(body), certificate, Buffer.from(signature, 'base64')))
    throw new Error('The signature does not match the certificate in the app.');
}

// The phone gets this file as it is: https://docs.expo.dev/technical-specs/expo-updates-1/
function sign(name, content, key = process.env.OTA_SIGNING_KEY ?? fs.readFileSync(keyPath), certificate) {
  const body = JSON.stringify(content);
  const signature = crypto.sign('sha256', Buffer.from(body), key).toString('base64');
  verify(body, signature, certificate);
  return [
    `--${boundary}`,
    `content-disposition: form-data; name="${name}"`,
    'content-type: application/json',
    `expo-signature: sig="${signature}", keyid="${codeSigningMetadata.keyid}", alg="${codeSigningMetadata.alg}"`,
    '',
    body,
    `--${boundary}--`,
    '',
  ].join('\r\n');
}

// The bucket is not trusted: an update in it is read, and put back, only when we signed it.
function read(answer, certificate) {
  const [, signature, body] = /expo-signature: sig="([^"]+)".*\r\n\r\n(.*)\r\n--/.exec(answer) ?? [];
  if (!body) throw new Error('The bucket holds a file that is not an update.');
  verify(body, signature, certificate);
  return JSON.parse(body);
}

// Copies an exported platform's files into folder under names that follow their content, and describes them the way the app expects.
// The bucket does not compress what it serves, so the bundle is stored compressed; its hash is of the content the app unpacks.
function describe(exported, platform, folder) {
  const { bundle, assets } = JSON.parse(fs.readFileSync(path.join(exported, 'metadata.json'), 'utf8')).fileMetadata[platform];
  const asset = (kind, file, extension, contentType, encode = (data) => data) => {
    const data = fs.readFileSync(path.join(exported, file));
    const digest = hash('sha256', data, 'base64url');
    const name = `${digest}.${extension}`;
    fs.mkdirSync(path.join(folder, kind), { recursive: true });
    fs.writeFileSync(path.join(folder, kind, name), encode(data));
    // The key is the name the bundle asks for: Metro's own MD5 of the file.
    return { hash: digest, key: hash('md5', data, 'hex'), contentType, url: `${files}/${name}` };
  };
  return {
    launchAsset: asset('bundle', bundle, 'js', 'application/javascript', zlib.brotliCompressSync),
    assets: assets.map(({ path: file, ext }) => ({ ...asset('images', file, ext, types[ext] ?? 'application/octet-stream'), fileExtension: `.${ext}` })),
  };
}

// A build is recorded on main after it is made, so a fix that branches off from it does not hold the record itself.
function readBuilds() {
  run('git', 'fetch', '--quiet', 'origin', 'main');
  const builds = [run('git', 'show', 'FETCH_HEAD:ota/builds.json'), fs.readFileSync(buildsPath, 'utf8')].flatMap((list) => JSON.parse(list));
  return [...new Map(builds.map((build) => [label(build), build])).values()];
}
const label = ({ platform, version, build }) => `${platform} ${version} (${build})`;
const succeeds = (...command) => {
  try {
    run(...command);
    return true;
  } catch {
    return false;
  }
};
const isAncestor = (older, newer) => succeeds('git', 'merge-base', '--is-ancestor', older, newer);

// Every released build with this fingerprint takes the update, so one must exist and none may hold newer code than the update.
function buildsFor(platform, runtimeVersion, commit, builds = readBuilds(), older = isAncestor) {
  const matching = builds.filter((build) => build.platform === platform && build.runtimeVersion === runtimeVersion);
  if (!matching.length) throw new Error(`No released ${platform} build has the fingerprint ${runtimeVersion}. This change needs a store build. If one is out already, record it first: docs/UPDATES.md.`);
  const newer = matching.filter((build) => !older(build.commit, commit));
  if (newer.length) throw new Error(`${newer.map(label).join(', ')} was built from code that ${commit} does not contain, so this update would take it back.`);
  return matching;
}

const fingerprint = (platform) => JSON.parse(run('npx', 'expo-updates', 'runtimeversion:resolve', '--platform', platform)).runtimeVersion;

function pushedCommit() {
  if (run('git', 'status', '--porcelain')) throw new Error('Commit or remove the local changes first: an update must match a commit.');
  if (!run('git', 'branch', '--remotes', '--contains', 'HEAD')) throw new Error('Push this commit first, so that people can find what the update contains.');
  return run('git', 'rev-parse', '--short=9', 'HEAD');
}

// Phones drop an update marked beta once they stop being testers; anything unmarked runs everywhere.
const metadata = (commit, beta) => (beta ? { commit, channel: 'beta' } : { commit });

// What the server answers a phone, or the reason why it did not.
const ask = (platform, runtimeVersion, name) =>
  fetch(url, {
    headers: { 'expo-protocol-version': '1', 'expo-platform': platform, 'expo-runtime-version': runtimeVersion, ...(name === 'beta' && { 'expo-extra-params': 'channel="beta"' }) },
  }).then((response) => response.text(), (error) => String(error.cause ?? error));

// Keeps the answer for a later rollback, then puts it in front of the testers or, with them, everyone.
// Without no-store Google would cache it for an hour.
async function offer(folder, platform, runtimeVersion, id, createdAt, answer, beta) {
  const live = beta ? ['beta'] : ['current', 'beta'];
  const file = path.join(folder, 'answer');
  fs.writeFileSync(file, answer);
  for (const name of [`${createdAt.replace(/\D/g, '')}-${id}`, ...live])
    upload('--cache-control=no-store', `--content-type=multipart/mixed; boundary=${boundary}`, file, `${bucket}/updates/${platform}/${runtimeVersion}/${name}`);
  for (const name of live) {
    const served = await ask(platform, runtimeVersion, name);
    if (served !== answer) throw new Error(`Uploaded, so phones may already get it, but ${url} did not answer with the new file: ${served.slice(0, 200)}`);
  }
}

// Puts everything an update consists of into folder, except the signature. This runs other people's packages, so it must not see the key.
function prepare(platform, folder, beta) {
  const commit = pushedCommit();
  const released = readBuilds().filter((build) => build.platform === platform);
  if (!released.length) return console.log(`No ${platform} build that takes updates has been released yet, so there is nothing to publish.`);
  run('npm', 'ci');
  const runtimeVersion = fingerprint(platform);
  const builds = buildsFor(platform, runtimeVersion, commit, released);
  const exported = fs.mkdtempSync(path.join(os.tmpdir(), 'ota-'));
  run('npx', 'expo', 'export', '--platform', platform, '--output-dir', exported);
  const { exp: expoClient } = require('expo/config').getConfig(root, { isPublicConfig: true });
  const manifest = { runtimeVersion, ...describe(exported, platform, folder), metadata: metadata(commit, beta), extra: { expoClient } };
  const unchanged = builds.every((build) => succeeds('git', 'diff', '--quiet', build.commit, commit, '--', 'src', 'assets', 'package-lock.json'));
  fs.writeFileSync(path.join(folder, 'update.json'), JSON.stringify({ platform, beta, unchanged, builds: builds.map(label), manifest }));
  fs.rmSync(exported, { recursive: true });
}

// Signs and uploads what prepare left in folder. This has the key, so it must work without any installed package.
async function send(folder) {
  const { platform, beta, unchanged, builds, manifest } = JSON.parse(fs.readFileSync(path.join(folder, 'update.json'), 'utf8'));
  const { runtimeVersion } = manifest;
  if (unchanged && !(await ask(platform, runtimeVersion, beta ? 'beta' : 'current'))) return console.log(`${builds.join(', ')} already has this code.`);
  const forever = '--cache-control=public, max-age=31536000, immutable';
  upload(forever, `${folder}/images/*`, `${bucket}/assets/`);
  upload(forever, '--content-type=application/javascript', '--content-encoding=br', `${folder}/bundle/*`, `${bucket}/assets/`);
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  await offer(folder, platform, runtimeVersion, id, createdAt, sign('manifest', { id, createdAt, ...manifest }), beta);
  console.log(`Published ${id} from ${manifest.metadata.commit} to ${beta ? 'testers' : 'everyone'} with ${builds.join(', ')}.`);
}

async function publish(platform, beta) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ota-'));
  prepare(platform, folder, beta);
  if (fs.existsSync(path.join(folder, 'update.json'))) await send(folder);
  fs.rmSync(folder, { recursive: true });
}

// Every update offered so far, oldest first, then the ones that are live as beta and current.
function history() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ota-'));
  run('gcloud', 'storage', 'rsync', '--no-user-output-enabled', '--recursive', `${bucket}/updates`, folder);
  const updates = ['ios', 'android'].flatMap((platform) => {
    const place = path.join(folder, platform);
    if (!fs.existsSync(place)) return [];
    return fs.readdirSync(place).flatMap((runtimeVersion) =>
      fs.readdirSync(path.join(place, runtimeVersion)).sort().map((file) => {
        const answer = fs.readFileSync(path.join(place, runtimeVersion, file), 'utf8');
        return { platform, runtimeVersion, file, answer, content: read(answer) };
      }),
    );
  });
  fs.rmSync(folder, { recursive: true });
  return updates;
}

function list() {
  const [updates, builds] = [history(), readBuilds()];
  for (const { platform, runtimeVersion } of new Map(builds.map((build) => [build.runtimeVersion, build])).values()) {
    console.log(`\n${runtimeVersion}  ${builds.filter((build) => build.runtimeVersion === runtimeVersion).map(label).join(', ')}`);
    const own = updates.filter((update) => update.platform === platform && update.runtimeVersion === runtimeVersion);
    const live = (name) => own.find(({ file }) => file === name)?.answer;
    for (const { answer, content } of own.filter(({ file }) => !['current', 'beta'].includes(file))) {
      const update = content.id ? `${content.createdAt}  ${content.id}  ${content.metadata.commit}` : `${content.parameters.commitTime}  back to the code in the build`;
      console.log(`  ${update}${answer === live('current') ? '  <- everyone' : ''}${answer === live('beta') ? '  <- testers' : ''}`);
    }
  }
}

// Phones only ever move to something newer, so going back means offering the old code again under a new date.
// target is the id of an earlier update, or a fingerprint to return its builds to the code they were installed with.
async function rollback(target, beta) {
  const createdAt = new Date().toISOString();
  const id = crypto.randomUUID();
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ota-'));
  const build = readBuilds().find(({ runtimeVersion }) => runtimeVersion === target);
  if (build) {
    await offer(folder, build.platform, target, id, createdAt, sign('directive', { type: 'rollBackToEmbedded', parameters: { commitTime: createdAt } }), beta);
  } else {
    const update = history().find(({ content }) => content.id === target);
    if (!update) throw new Error(`${target} is neither a published update nor the fingerprint of a released build. See npm run ota -- list.`);
    buildsFor(update.platform, update.runtimeVersion, update.content.metadata.commit);
    await offer(folder, update.platform, update.runtimeVersion, id, createdAt, sign('manifest', { ...update.content, id, createdAt, metadata: metadata(update.content.metadata.commit, beta) }), beta);
  }
  fs.rmSync(folder, { recursive: true });
  console.log(`Rolled ${beta ? 'testers' : 'everyone'} back to ${build ? 'the code in the installed builds' : target}.`);
}

// built is the fingerprint inside the released file, which proves that this checkout is what it was made from.
function record(platform, built) {
  const commit = pushedCommit();
  const runtimeVersion = fingerprint(platform);
  if (built !== runtimeVersion) throw new Error(`The build has the fingerprint ${built}, but this checkout has ${runtimeVersion}. Check out the commit it was built from and run npm ci.`);
  const { version, ios, android } = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8')).expo;
  const build = { platform, version, build: platform === 'ios' ? ios.buildNumber : String(android.versionCode), commit, runtimeVersion };
  fs.writeFileSync(buildsPath, `${JSON.stringify([...JSON.parse(fs.readFileSync(buildsPath, 'utf8')), build], null, 2)}\n`);
  console.log(`Recorded ${label(build)}. Commit ota/builds.json.`);
}

async function main([command, target, ...options]) {
  const platform = ['ios', 'android'].includes(target);
  const beta = options.at(-1) === 'beta';
  const [extra] = beta ? options.slice(0, -1) : options;
  if (command === 'publish' && platform && !extra) return publish(target, beta);
  if (command === 'prepare' && platform && extra) return prepare(target, path.resolve(extra), beta);
  if (command === 'send' && target) return send(path.resolve(target));
  if (command === 'rollback' && target && !extra) return rollback(target, beta);
  if (command === 'record' && platform && extra) return record(target, extra);
  if (command === 'list') return list();
  throw new Error('Usage: npm run ota -- publish <ios|android> [beta] | list | rollback <update id|fingerprint> [beta] | record <ios|android> <fingerprint>');
}

module.exports = { buildsFor, describe, read, sign };

if (require.main === module)
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
