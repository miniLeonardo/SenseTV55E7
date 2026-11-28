'use strict';
// Compile SenseTV custom frontend + fonts + raster assets into an embeddable JS bundle.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');
const { buildProgram } = require('./program.cjs');

function digest(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function checkAssets(directory) {
  let manifestText, manifest;
  try {
    manifestText = fs.readFileSync(path.join(directory, 'assets.json'));
    manifest = JSON.parse(manifestText.toString('utf8'));
  } catch {
    throw Error('Missing or unreadable generated asset manifest');
  }
  const files = manifest.files || {};
  for (const [name, expected] of Object.entries(files)) {
    const file = path.join(directory, name);
    if (!fs.existsSync(file) || digest(fs.readFileSync(file)) !== expected) {
      throw Error('Asset integrity mismatch: ' + name);
    }
  }
  const fontCSS = fs.readFileSync(path.join(directory, 'fonts.css'), 'utf8');
  return {
    assetId: digest(manifestText).slice(0, 20),
    fontCSS,
    assets: { colors: manifest.colors || [], symbols: manifest.symbols || [], opticalSizes: manifest.opticalSizes || [] }
  };
}

function bundle(assetsDirectory, options) {
  options = options || {};
  const program = buildProgram();
  const { assetId, fontCSS, assets } = checkAssets(assetsDirectory);
  const assetBase = (options.assetBase || '').replace('<id>', assetId);
  if (!assetBase) throw Error('Asset base URI is required');
  const rewrittenFonts = fontCSS.replace(/url\((fonts\/[^)]+)\)/g, (_m, file) => 'url("' + assetBase + file + '")');
  const payload = {
    tree: program.tree,
    css: program.css,
    fontCSS: rewrittenFonts,
    assetBase,
    assetId,
    assets
  };
  const source = '(function(root){root.AlvidaaNativeWebBundle=' + JSON.stringify(payload) +
    ';root.AlvidaaNativeWebBundle.run=(' + program.source + ');}(typeof self!=="undefined"?self:this));\n';
  new vm.Script(source, { filename: 'sense-custom-bundle.js' });
  return { source, assetId, ...payload };
}

module.exports = { bundle, checkAssets, digest };
