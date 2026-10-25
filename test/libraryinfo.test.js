'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { getLibraries, parseLibraryInformation } = require('../src/libraryinfo');
const { LanguageKind } = require('../src/libraries');

const SAMPLE = {
  version: 1,
  libraries: [
    {
      name: 'freetype', version: '2.13', description: 'Font engine', addon: false,
      installed: true, usable: true, language: 'all',
      includes: ['<freetype2/ft2build.h>', 'FT_FREETYPE_H'], includeDirectories: ['freetype2'],
      libraries: ['freetype', 'png', 'z', 'm'], weights: ['00000000', '00000200', '00000400', '00009500'],
    },
    {
      name: 'libmodplug', installed: false, usable: true, language: 'cpp',
      includes: ['<modplug/modplug.h>'], includeDirectories: [], libraries: ['modplug', 'm'], weights: [],
    },
  ],
};

test('parseLibraryInformation maps the DreamSDK format', () => {
  const [freetype, modplug] = parseLibraryInformation(JSON.stringify(SAMPLE));
  assert.deepEqual(freetype, {
    name: 'freetype',
    includes: ['<freetype2/ft2build.h>', 'FT_FREETYPE_H'],
    includeDirectories: ['freetype2'],
    libraries: ['freetype', 'png', 'z', 'm'],
    weights: ['00000000', '00000200', '00000400', '00009500'],
    languageKind: LanguageKind.ALL,
    installed: true,
    usable: true,
  });
  assert.equal(modplug.languageKind, LanguageKind.CPP);
  assert.equal(modplug.installed, false);
});

test('parseLibraryInformation rejects unknown format versions', () => {
  assert.equal(parseLibraryInformation(JSON.stringify({ ...SAMPLE, version: 2 })), null);
});

/**
 * Creates a fake DreamSDK installation, without the kosports helper.
 * @param {object | undefined} libraryInformation content of libraries.json, if any
 */
function createFakeSdk(libraryInformation) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dreamsdk-test-'));
  const configDir = path.join(root, 'etc', 'dreamsdk');
  fs.mkdirSync(path.join(configDir, 'ide'), { recursive: true });
  fs.writeFileSync(path.join(configDir, 'kos-libraries.conf'),
    '[Addons]\r\nId=libm\r\nIncludes=<math.h>\r\nLibraries=m\r\n[Weights]\r\nlibm=9500\r\n');
  if (libraryInformation) {
    fs.writeFileSync(path.join(configDir, 'ide', 'libraries.json'), JSON.stringify(libraryInformation));
  }
  return { msysDir: root, configDir, kosPortsDir: path.join(root, 'kos-ports') };
}

test('getLibraries uses the DreamSDK file when available', async () => {
  const result = await getLibraries(createFakeSdk(SAMPLE));
  assert.equal(result.source, 'dreamsdk');
  assert.deepEqual(result.libraries.map((library) => library.name), ['freetype', 'libmodplug']);
});

test('getLibraries falls back to the built-in computation', async () => {
  for (const information of [undefined, { version: 99, libraries: [] }]) {
    const result = await getLibraries(createFakeSdk(information));
    assert.equal(result.source, 'builtin');
    assert.deepEqual(result.libraries.map((library) => library.name), ['libm']);
  }
});
