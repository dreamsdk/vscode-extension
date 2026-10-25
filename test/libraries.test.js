'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  loadLibraries, getInstalledLibraries, generateLibraryInformation, getPackageString, generateIncludeHeader,
} = require('../src/libraries');

test('getPackageString reads simple and multi-lines values', () => {
  const makefile = 'PORTNAME = foo\nINSTALLED_HDRS = a.h \\\n  b.h \\\n  c.h\nNOCOPY_TARGET = 1\nTARGET = libfoo.a\n';
  assert.equal(getPackageString(makefile, 'PORTNAME'), 'foo');
  assert.equal(getPackageString(makefile, 'INSTALLED_HDRS'), 'a.h b.h c.h');
  assert.equal(getPackageString(makefile, 'TARGET'), 'libfoo.a');
  assert.equal(getPackageString(makefile, 'MISSING'), '');
});

test('generateIncludeHeader', () => {
  assert.deepEqual(generateIncludeHeader('a.h b.h', 'foo/', false), ['<foo/a.h>', '<foo/b.h>']);
  assert.deepEqual(generateIncludeHeader('<ft2build.h>|FT_FREETYPE_H', '', true), ['<ft2build.h>', 'FT_FREETYPE_H']);
});

/**
 * Creates a fake kos-ports tree.
 * @returns {{ portsDir: string, confFile: string }}
 */
function createFakeKosPorts() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dreamsdk-test-'));
  const portsDir = path.join(root, 'kos-ports');
  const addPort = (name, makefile, installed = true) => {
    fs.mkdirSync(path.join(portsDir, name), { recursive: true });
    fs.writeFileSync(path.join(portsDir, name, 'pkg-descr'), name);
    fs.writeFileSync(path.join(portsDir, name, 'Makefile'), makefile);
    if (installed) {
      fs.mkdirSync(path.join(portsDir, 'lib', '.kos-ports'), { recursive: true });
      fs.writeFileSync(path.join(portsDir, 'lib', '.kos-ports', name), '');
    }
  };
  addPort('zlib', 'PORTNAME = zlib\nHDR_COMDIR = zlib\nINSTALLED_HDRS = zlib.h zconf.h\nTARGET = libz.a\n');
  addPort('libpng', 'PORTNAME = libpng\nDEPENDENCIES = zlib\nHDR_COMDIR = png\nINSTALLED_HDRS = png.h\nTARGET = libpng.a\n');
  addPort('libGL', 'PORTNAME = libGL\nHDR_COMDIR = GL\nINSTALLED_HDRS = include/GL/gl.h\nTARGET = libGL.a libGLU.a\n');
  addPort('cpponly', 'PORTNAME = cpponly\nINSTALLED_HDRS = x.h\nTARGET = libcpponly.a\n');
  addPort('notinstalled', 'PORTNAME = notinstalled\nINSTALLED_HDRS = y.h\nTARGET = libnotinstalled.a\n', false);
  addPort('broken', 'PORTNAME = broken\nTARGET = libbroken.a\n');
  addPort('mbedtls', 'PORTNAME = mbedtls\nHDR_DIRECTORY = include/mbedtls\n'
    + 'TARGET = lib$(PORTNAME).a libmbedx509.a lib${PORTNAME}crypto.a\n');
  addPort('libsmb2', 'PORTNAME = libsmb2\nTARGET = libsmb2.a\n');

  const confFile = path.join(root, 'kos-libraries.conf');
  fs.writeFileSync(confFile, [
    '[Addons]',
    'Id=libm;kosutils',
    'Includes=<math.h>;<kos/img.h>|<kos/pcx.h>',
    'Libraries=m;kosutils',
    '[Languages]',
    'cpponly=2',
    '[Includes]',
    'mbedtls=<mbedtls/ssl.h>',
    'libsmb2=<smb2/smb2.h>|<smb2/libsmb2.h>',
    '[IncludeDirectories]',
    'libsmb2=libsmb2',
    '[Libraries]',
    'zlib=z m',
    '[Reverse]',
    'm=libm',
    'z=zlib',
    '[Weights]',
    'libm=9500',
    'kosutils=6000',
    'libpng=200',
    'zlib=400',
    'libGL=1',
  ].join('\r\n'));
  return { portsDir, confFile };
}

test('loadLibraries computes includes, libraries and weights', () => {
  const { portsDir, confFile } = createFakeKosPorts();
  const libraries = loadLibraries(portsDir, confFile);
  const byName = Object.fromEntries(libraries.map((library) => [library.name, library]));

  assert.deepEqual(byName.zlib.includes, ['<zlib/zlib.h>', '<zlib/zconf.h>']);
  assert.deepEqual(byName.zlib.libraries, ['z', 'm']);

  // dependencies are resolved and sorted by weight
  assert.deepEqual(byName.libpng.libraries, ['png', 'z', 'm']);
  assert.deepEqual(byName.libpng.weights, ['00000200', '00000400', '00009500']);

  // several libraries in TARGET
  assert.deepEqual(byName.libGL.includes, ['<GL/gl.h>']);
  assert.deepEqual(byName.libGL.libraries, ['GLU', 'GL']);

  // addons
  assert.equal(byName.kosutils.installed, true);
  assert.deepEqual(byName.kosutils.includes, ['<kos/img.h>', '<kos/pcx.h>']);
  assert.deepEqual(byName.libm.weights, ['00009500']);

  // $(PORTNAME) / ${PORTNAME} in TARGET, link order kept on equal weights
  assert.deepEqual(byName.mbedtls.libraries, ['mbedtls', 'mbedx509', 'mbedtlscrypto']);
  assert.equal(byName.mbedtls.usable, true);

  // [IncludeDirectories] override
  assert.deepEqual(byName.libsmb2.includeDirectories, ['libsmb2']);
  assert.deepEqual(byName.libsmb2.includes, ['<smb2/smb2.h>', '<smb2/libsmb2.h>']);

  assert.equal(byName.notinstalled.installed, false);
  assert.equal(byName.broken.usable, false);
  assert.equal(byName.libpng.usable, true);
});

test('getInstalledLibraries filters by language and installation', () => {
  const { portsDir, confFile } = createFakeKosPorts();
  const libraries = loadLibraries(portsDir, confFile);
  const names = (isLangCPP) => getInstalledLibraries(libraries, isLangCPP).map((library) => library.name);
  assert.deepEqual(names(false), ['broken', 'kosutils', 'libGL', 'libm', 'libpng', 'libsmb2', 'mbedtls', 'zlib']);
  assert.deepEqual(names(true),
    ['broken', 'cpponly', 'kosutils', 'libGL', 'libm', 'libpng', 'libsmb2', 'mbedtls', 'zlib']);
});

test('generateLibraryInformation sorts libraries in link order without duplicates', () => {
  const { portsDir, confFile } = createFakeKosPorts();
  const libraries = loadLibraries(portsDir, confFile);
  const selected = libraries.filter((library) => ['libm', 'libpng', 'kosutils'].includes(library.name));
  const information = generateLibraryInformation(selected);
  assert.deepEqual(information.libraries, ['png', 'z', 'kosutils', 'm']);
  assert.match(information.includeBufferText, /\/\/ libpng\n#include <png\/png.h>\n/);
});
