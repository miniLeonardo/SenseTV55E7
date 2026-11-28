'use strict';
// Build candidate app.js from stock backup + SenseTV custom launcher codebase (no TV writes).
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const { bundle } = require('./bundle.cjs');

const ROOT = __dirname;
const REPO = path.resolve(ROOT, '..');
const STOCK_DEFAULT = path.join(REPO, 'backups/stock_2026-11-27/files/operationui_app.js');
const ASSETS_DEFAULT = path.join(ROOT, 'build/assets');
const OUTPUT_DEFAULT = path.join(ROOT, 'build/candidate-native-home.js');
const STOCK_SHA256 = '5c9e0aeaa2eb5653cc8fda0fab7690ed0bacefd2f3801c8f61be9e99c41720d3';
const ASSET_BASE = 'file:///hisenseUI/var/local/artCache/free-my-tv/assets/<id>/';
const MARKER = '/* ALVIDAA_FREE_MY_TV_NATIVE_V1; ALVIDAA_FREE_MY_TV_WEB_PARITY_V2; SENSETV_CUSTOM_V1\n';

const PARTS = [
  'config.js',
  'platform-adapter.js',
  'tv-adapter.js',
  'screensaver.js',
  'scope.js',
  'compat.js',
  'runtime.js',
  'entry.js'
];

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

// Optional: von build-icons.py erzeugte 16:9-Kacheln (TV-Icon-URL -> lokale artCache-PNG).
const ICON_MAP_DEFAULT = path.join(ROOT, 'build/icons/icon-map.json');
const ICON_SRC = /^file:\/\/\/hisenseUI\/var\/local\/artCache\/free-my-tv\/icons\/[0-9a-f]{16}\.png$/;
function iconMapSource(file) {
  if (!fs.existsSync(file)) return 'self.SenseIconMap={};';
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const clean = {};
  for (const [key, value] of Object.entries(raw)) {
    if (typeof key === 'string' && key.length < 512 && typeof value === 'string' && ICON_SRC.test(value)) clean[key] = value;
  }
  return 'self.SenseIconMap=' + JSON.stringify(clean) + ';';
}

function build(stockFile, assetsDir, outputFile, options) {
  options = options || {};
  const stockPath = path.resolve(stockFile || STOCK_DEFAULT);
  const assetsPath = path.resolve(assetsDir || ASSETS_DEFAULT);
  const outPath = path.resolve(outputFile || OUTPUT_DEFAULT);

  const stockBytes = fs.readFileSync(stockPath);
  const expected = options.expectedSha256 || STOCK_SHA256;
  assert.equal(sha256(stockBytes), expected, 'Unexpected stock operationui app.js SHA-256');

  const web = bundle(assetsPath, { assetBase: options.assetBase || ASSET_BASE });
  const license = fs.readFileSync(path.join(ROOT, 'vendor/free-my-tv/LICENSE'), 'utf8');
  const icons = iconMapSource(options.iconMap || ICON_MAP_DEFAULT);
  const candidate = MARKER + license + '\n*/\n' + stockBytes.toString('utf8') + '\n;\n' + web.source +
    icons + '\n;\n' + PARTS.map(file => fs.readFileSync(path.join(ROOT, file), 'utf8')).join('\n;\n');

  new vm.Script(candidate, { filename: 'sense-custom-candidate.js' });

  if (options.write !== false) {
    // Safety: never write derived vendor bundles outside gitignored custom-launcher/build/
    const allowedDir = path.join(ROOT, 'build') + path.sep;
    assert.ok(outPath.startsWith(allowedDir), 'Derived candidate output must stay under custom-launcher/build/');
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, candidate, 'utf8');
  }

  return {
    candidate,
    assetId: web.assetId,
    sha256: sha256(Buffer.from(candidate, 'utf8')),
    bytes: Buffer.byteLength(candidate, 'utf8'),
    outPath
  };
}

if (require.main === module) {
  const [stock, assets, output] = process.argv.slice(2);
  const res = build(stock, assets, output);
  console.log('Built SenseTV Custom Launcher candidate:');
  console.log('  output:  ' + res.outPath);
  console.log('  size:    ' + res.bytes + ' bytes');
  console.log('  sha256:  ' + res.sha256);
  console.log('  assetId: ' + res.assetId);
}

module.exports = { build, PARTS, MARKER, ASSET_BASE, STOCK_SHA256 };
