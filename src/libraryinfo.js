// @ts-check
'use strict';

// Library information provider.
//
// DreamSDK (R5 and later) generates an IDE-neutral library information file,
// etc/dreamsdk/ide/libraries.json, from DreamSDK Manager's own port manager
// (common/src/engine/portmgr.pas). It's refreshed by running "kosports refresh".
// For older DreamSDK releases, the information is computed by libraries.js.

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { LanguageKind, loadLibraries } = require('./libraries');

const SUPPORTED_FORMAT_VERSION = 1;
const REFRESH_TIMEOUT_MS = 30000;

/** @type {Record<string, number>} */
const LANGUAGE_KINDS = { all: LanguageKind.ALL, c: LanguageKind.C, cpp: LanguageKind.CPP };

/**
 * @param {import('./sdk').DreamSdkEnvironment} sdkEnv
 */
const getKallistiPortsHelper = (sdkEnv) => path.join(sdkEnv.msysDir, 'opt', 'dreamsdk', 'helpers', 'kosports.exe');

/**
 * @param {import('./sdk').DreamSdkEnvironment} sdkEnv
 */
const getLibraryInformationFile = (sdkEnv) => path.join(sdkEnv.configDir, 'ide', 'libraries.json');

/**
 * Runs "kosports refresh" to regenerate the library information file.
 * Failures are ignored: the existing file (if any) is used instead.
 * @param {string} helper
 * @returns {Promise<void>}
 */
function refreshLibraryInformation(helper) {
  return new Promise((resolve) => {
    execFile(helper, ['refresh'], { timeout: REFRESH_TIMEOUT_MS, windowsHide: true }, () => resolve());
  });
}

/**
 * Parses the content of libraries.json.
 * @param {string} content
 * @returns {import('./libraries').KallistiLibrary[] | null} null when the format isn't supported
 */
function parseLibraryInformation(content) {
  const data = JSON.parse(content);
  if (!data || data.version !== SUPPORTED_FORMAT_VERSION || !Array.isArray(data.libraries)) {
    return null;
  }
  const strings = (/** @type {unknown} */ value) =>
    (Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []);
  return data.libraries.map((/** @type {any} */ library) => ({
    name: String(library.name ?? ''),
    includes: strings(library.includes),
    includeDirectories: strings(library.includeDirectories),
    libraries: strings(library.libraries),
    weights: strings(library.weights),
    languageKind: LANGUAGE_KINDS[library.language] ?? LanguageKind.ALL,
    installed: library.installed === true,
    usable: library.usable === true,
  }));
}

/**
 * Returns all KallistiOS libraries known by DreamSDK.
 * @param {import('./sdk').DreamSdkEnvironment} sdkEnv
 * @returns {Promise<{ libraries: import('./libraries').KallistiLibrary[], source: 'dreamsdk' | 'builtin' }>}
 */
async function getLibraries(sdkEnv) {
  const helper = getKallistiPortsHelper(sdkEnv);
  const informationFile = getLibraryInformationFile(sdkEnv);

  if (fs.existsSync(helper)) {
    await refreshLibraryInformation(helper);
  }

  if (fs.existsSync(informationFile)) {
    try {
      const libraries = parseLibraryInformation(fs.readFileSync(informationFile, 'utf8'));
      if (libraries) {
        return { libraries, source: 'dreamsdk' };
      }
    } catch {
      // invalid file: use the built-in computation
    }
  }

  return {
    libraries: loadLibraries(sdkEnv.kosPortsDir, path.join(sdkEnv.configDir, 'kos-libraries.conf')),
    source: 'builtin',
  };
}

module.exports = { getLibraries, parseLibraryInformation };
