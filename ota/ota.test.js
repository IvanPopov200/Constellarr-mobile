/* global describe, expect, it */
import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import zlib from 'zlib'

import { buildsFor, describe as describeExport, read, sign } from './ota'

const pem = { publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } }
const ours = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, ...pem })

describe('signing', () => {
  const answer = sign('manifest', { id: 'one', note: 'Čas · 時' }, ours.privateKey, ours.publicKey)

  it('writes one part of the protocol’s multipart answer', () => {
    const [head, body] = answer.split('\r\n\r\n')
    expect(head.split('\r\n')).toEqual([
      '--constellarr-update',
      'content-disposition: form-data; name="manifest"',
      'content-type: application/json',
      expect.stringMatching(/^expo-signature: sig="[\w+/=]+", keyid="main", alg="rsa-v1_5-sha256"$/),
    ])
    expect(body.endsWith('\r\n--constellarr-update--\r\n')).toBe(true)
  })

  it('reads back what it signed and refuses anything changed in the bucket', () => {
    expect(read(answer, ours.publicKey)).toEqual({ id: 'one', note: 'Čas · 時' })
    expect(() => read(answer.replace('"one"', '"two"'), ours.publicKey)).toThrow('does not match')
    expect(() => read('not an update', ours.publicKey)).toThrow('not an update')
  })

  it('refuses a key that installed apps would not accept', () => {
    expect(() => sign('manifest', {}, ours.privateKey)).toThrow('does not match the certificate in the app')
  })
})

describe('released builds', () => {
  const build = { platform: 'ios', version: '1.2.0', build: '7', commit: 'b', runtimeVersion: 'aaa' }
  const history = ['a', 'b', 'c']
  const older = (one, other) => history.indexOf(one) <= history.indexOf(other)

  it('refuses a fingerprint that no released build of that platform has', () => {
    expect(() => buildsFor('ios', 'bbb', 'c', [build], older)).toThrow('needs a store build')
    expect(() => buildsFor('android', 'aaa', 'c', [build], older)).toThrow('needs a store build')
  })

  it('refuses to take a build back to older code', () => {
    expect(buildsFor('ios', 'aaa', 'c', [build], older)).toEqual([build])
    expect(() => buildsFor('ios', 'aaa', 'a', [build], older)).toThrow('ios 1.2.0 (7) was built from code that a does not contain')
  })
})

it('names files by their content and gives assets the key the bundle asks for', () => {
  const exported = fs.mkdtempSync(path.join(os.tmpdir(), 'ota-test-'))
  const folder = path.join(exported, 'files')
  fs.writeFileSync(path.join(exported, 'main.hbc'), 'bundle')
  fs.writeFileSync(path.join(exported, 'image'), 'image')
  fs.writeFileSync(path.join(exported, 'metadata.json'), JSON.stringify({ fileMetadata: { ios: { bundle: 'main.hbc', assets: [{ path: 'image', ext: 'png' }] } } }))

  const { launchAsset, assets } = describeExport(exported, 'ios', folder)
  const digest = (algorithm, text, encoding) => crypto.createHash(algorithm).update(text).digest(encoding)
  const [bundle, image] = [digest('sha256', 'bundle', 'base64url'), digest('sha256', 'image', 'base64url')]
  expect(launchAsset).toEqual({ hash: bundle, key: digest('md5', 'bundle', 'hex'), contentType: 'application/javascript', url: `https://storage.googleapis.com/constellarr-updates/mobile/assets/${bundle}.js` })
  expect(assets).toEqual([{ hash: image, key: digest('md5', 'image', 'hex'), contentType: 'image/png', fileExtension: '.png', url: `https://storage.googleapis.com/constellarr-updates/mobile/assets/${image}.png` }])
  expect(fs.readFileSync(path.join(folder, 'images', `${image}.png`), 'utf8')).toBe('image')
  expect(zlib.brotliDecompressSync(fs.readFileSync(path.join(folder, 'bundle', `${bundle}.js`))).toString()).toBe('bundle')
  fs.rmSync(exported, { recursive: true })
})
