// @ts-check
'use strict';

// KallistiOS libraries referential.
//
// The Code::Blocks wizard reads the "library information" files (id.dat,
// inc.dat, incdir.dat, lib.dat, sort.dat) exported by DreamSDK Manager.
// Here, the same information is computed directly from the kos-ports tree and
// the DreamSDK kos-libraries.conf file, following the same rules as DreamSDK
// Manager (TKallistiPortManager in common/src/engine/portmgr.pas).

const fs = require('fs');
const path = require('path');

const ARRAY_SEPARATOR = '|';
const PACKAGE_DESCRIPTION = 'pkg-descr';
const MAX_DEPENDENCIES_DEPTH = 128;

/** Library language kinds, as stored in the [Languages] section. */
const LanguageKind = Object.freeze({ ALL: 0, C: 1, CPP: 2 });

/**
 * @typedef {object} KallistiLibrary
 * @property {string} name               port (or addon) name
 * @property {string[]} includes         header lines, e.g. "<png/png.h>"
 * @property {string[]} includeDirectories sub-directories of kos-ports/include to add to the include path
 * @property {string[]} libraries        libraries to link, without "lib" prefix
 * @property {string[]} weights          sort weight of each library (same order)
 * @property {number} languageKind       see LanguageKind
 * @property {boolean} installed
 * @property {boolean} usable            false when DreamSDK Manager does not recognize it, the (!) symbol
 */

/**
 * Minimal INI reader (case-insensitive sections and keys, like TIniFile).
 * @param {string} filePath
 * @returns {Map<string, Map<string, string>>}
 */
function readIniFile(filePath) {
  /** @type {Map<string, Map<string, string>>} */
  const sections = new Map();
  if (!fs.existsSync(filePath)) {
    return sections;
  }
  let current = new Map();
  for (const rawLine of fs.readFileSync(filePath, 'utf8').split(/\r?\n|\r/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith(';') || line.startsWith('#')) {
      continue;
    }
    const section = /^\[(.*)\]$/.exec(line);
    if (section) {
      const name = section[1].trim().toLowerCase();
      current = sections.get(name) || new Map();
      sections.set(name, current);
      continue;
    }
    const separator = line.indexOf('=');
    if (separator > 0) {
      current.set(line.substring(0, separator).trim().toLowerCase(), line.substring(separator + 1).trim());
    }
  }
  return sections;
}

/**
 * Reads a value from a Makefile, handling multi-lines ('\') values.
 * @param {string} makefile
 * @param {string} key
 * @returns {string}
 */
function getPackageString(makefile, key) {
  const match = new RegExp(`^[ \\t]*${key}[ \\t]*[:?+]?=(.*)$`, 'm').exec(makefile);
  if (!match) {
    return '';
  }
  let value = match[1].trim();
  if (!value.endsWith('\\')) {
    return value;
  }
  value = value.slice(0, -1).trim();
  const nextLines = makefile.substring(match.index + match[0].length + 1).split('\n');
  for (const nextLine of nextLines) {
    const line = nextLine.trim();
    if (line.endsWith('\\')) {
      value += ' ' + line.slice(0, -1).trim();
    } else {
      value += ' ' + line;
      break;
    }
  }
  return value.trim();
}

/**
 * Splits a string on the given separators, removing empty items.
 * @param {string} value
 * @param {RegExp} separators
 * @returns {string[]}
 */
function splitList(value, separators) {
  return value.split(separators).map((item) => item.trim()).filter((item) => item !== '');
}

/**
 * Builds the include header lines (GenerateIncludeHeader).
 * @param {string} includeFiles      files separated by '|' or spaces
 * @param {string} includeDirectory  prefix for each file
 * @param {boolean} isOverriden      when true, files are used as is (no <> added)
 * @returns {string[]}
 */
function generateIncludeHeader(includeFiles, includeDirectory, isOverriden) {
  return splitList(includeFiles, /[| ]/).map((file) => {
    const includeFile = includeDirectory + file;
    return isOverriden ? includeFile : `<${includeFile}>`;
  });
}

/**
 * Returns the recursive list of all files below `dir` named `fileName`.
 * @param {string} dir
 * @param {string} fileName
 * @returns {string[]}
 */
function findAllFiles(dir, fileName) {
  /** @type {string[]} */
  const result = [];
  /** @type {fs.Dirent[]} */
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return result;
  }
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      result.push(...findAllFiles(fullPath, fileName));
    } else if (entry.name === fileName) {
      result.push(fullPath);
    }
  }
  return result;
}

/**
 * Sorts libraries by weight (lower weights are linked first). The sort is
 * stable: libraries with the same weight keep their declaration order, i.e. a
 * port is linked before its dependencies.
 * @template {{ weight: string }} T
 * @param {T[]} entries
 * @returns {T[]}
 */
function sortByWeight(entries) {
  return [...entries].sort((a, b) => (a.weight < b.weight ? -1 : a.weight > b.weight ? 1 : 0));
}

/** Case-insensitive comparison, like TStringList.Sort. */
const compareText = (/** @type {string} */ a, /** @type {string} */ b) =>
  a.localeCompare(b, 'en', { sensitivity: 'base' });

/**
 * Loads all KallistiOS Ports and KallistiOS addons known by DreamSDK.
 * @param {string} kosPortsDir         kos-ports directory
 * @param {string} libraryInfoFile     etc/dreamsdk/kos-libraries.conf
 * @returns {KallistiLibrary[]}
 */
function loadLibraries(kosPortsDir, libraryInfoFile) {
  const info = readIniFile(libraryInfoFile);
  const readString = (/** @type {string} */ section, /** @type {string} */ key) =>
    info.get(section.toLowerCase())?.get(key.toLowerCase()) ?? '';

  const getPortWeight = (/** @type {string} */ name) => {
    const libraryNameToPortName = (/** @type {string} */ n) => readString('Reverse', n) || n;
    let weight = parseInt(readString('Weights', libraryNameToPortName(name)), 10) || 0;
    if (weight === 0) {
      weight = parseInt(readString('Weights', libraryNameToPortName('lib' + name)), 10) || 0;
    }
    return String(weight).padStart(8, '0');
  };

  // KallistiOS addons (virtual ports, always installed)
  const addonsId = splitList(readString('Addons', 'Id'), /;/);
  const addonsIncludes = readString('Addons', 'Includes').split(';');
  const addonsLibraries = readString('Addons', 'Libraries').split(';');

  // KallistiOS Ports: each port has a "pkg-descr" file
  const portDirectories = findAllFiles(kosPortsDir, PACKAGE_DESCRIPTION)
    .map((file) => path.relative(kosPortsDir, path.dirname(file)));

  const available = [...portDirectories, ...addonsId].sort(compareText);

  /**
   * @typedef {KallistiLibrary & { selfLibraries: string[], dependencies: string[] }} PortItem
   * @type {PortItem[]}
   */
  const items = [];
  /** @type {Map<string, PortItem>} */
  const portsMap = new Map();

  for (const directory of available) {
    const makefilePath = path.join(kosPortsDir, directory, 'Makefile');
    if (fs.existsSync(makefilePath)) {
      // Normal KallistiOS Port
      const makefile = fs.readFileSync(makefilePath, 'utf8')
        .replace(/\r\n?/g, '\n')
        .replace(/\t/g, ' ');
      const name = getPackageString(makefile, 'PORTNAME');

      // Includes
      const overridenIncludes = readString('Includes', name);
      let includes;
      if (overridenIncludes) {
        includes = generateIncludeHeader(overridenIncludes, '', true);
      } else {
        const includeDirectory = (getPackageString(makefile, 'HDR_INSTDIR')
          || getPackageString(makefile, 'HDR_COMDIR') || name) + '/';
        const includeFiles = getPackageString(makefile, 'INSTALLED_HDRS')
          .split('include/' + includeDirectory).join('')
          .split('include/').join('')
          .split('src/').join('');
        includes = generateIncludeHeader(includeFiles, includeDirectory, false);
      }

      // Libraries
      // TARGET may declare several libraries, e.g. "libGL.a libGLU.a"
      const overridenLibraries = readString('Libraries', name);
      const selfLibraries = overridenLibraries
        ? splitList(overridenLibraries, / /)
        : splitList(getPackageString(makefile, 'TARGET').split('$(PORTNAME)').join(name)
          .split('${PORTNAME}').join(name), /\s+/)
          .map((target) => target.replace(/\.[^./]*$/, '').replace(/^lib/, ''));

      const item = {
        name,
        includes,
        includeDirectories: splitList(readString('IncludeDirectories', name)
          || getPackageString(makefile, 'HDR_FULLDIR'), /\|/),
        libraries: [],
        weights: [],
        languageKind: parseInt(readString('Languages', name), 10) || LanguageKind.ALL,
        installed: fs.existsSync(path.join(kosPortsDir, 'lib', '.kos-ports', name)),
        usable: false,
        selfLibraries,
        dependencies: splitList(getPackageString(makefile, 'DEPENDENCIES'), /\s+/),
      };
      items.push(item);
      portsMap.set(name, item);
    } else {
      // KallistiOS addon
      const addonIndex = addonsId.indexOf(directory);
      if (addonIndex === -1) {
        continue;
      }
      const libraries = splitList(addonsLibraries[addonIndex] ?? '', /\|/);
      items.push({
        name: directory,
        includes: generateIncludeHeader(addonsIncludes[addonIndex] ?? '', '', true),
        includeDirectories: [],
        libraries,
        weights: libraries.length ? [getPortWeight(directory)] : [],
        languageKind: LanguageKind.ALL,
        installed: true,
        usable: false,
        selfLibraries: libraries,
        dependencies: [],
      });
    }
  }

  // Computes the full list of dependencies (port names) of a port
  /**
   * @param {PortItem} port
   * @param {{ calls: number }} state
   * @returns {string[] | null} null on circular reference
   */
  const processPortDependencies = (port, state) => {
    if (++state.calls >= MAX_DEPENDENCIES_DEPTH) {
      return null;
    }
    const result = [port.name];
    for (const dependencyName of port.dependencies) {
      const dependency = portsMap.get(dependencyName);
      if (dependency) {
        const subResult = processPortDependencies(dependency, state);
        if (subResult === null) {
          return null;
        }
        result.push(...subResult);
      }
    }
    return result;
  };

  // Libraries of each port, including all dependencies, sorted by weight
  for (const port of items) {
    if (!portsMap.has(port.name) || portsMap.get(port.name) !== port) {
      continue; // addon: already computed
    }
    const portNames = port.dependencies.length
      ? processPortDependencies(port, { calls: 0 })
      : [port.name];
    if (portNames === null) {
      continue; // circular reference: port will be marked as unusable
    }
    const ordering = sortByWeight([...new Set(portNames)].flatMap((portName) =>
      (portsMap.get(portName)?.selfLibraries ?? []).map((library) => ({ library, weight: getPortWeight(library) }))));
    port.libraries = ordering.map((entry) => entry.library);
    port.weights = ordering.map((entry) => entry.weight);
  }

  // For getting a port to work: Name, Includes, Libraries and LibraryWeights should be set
  return items.map(({ selfLibraries, dependencies, ...library }) => ({
    ...library,
    usable: library.name !== '' && library.includes.length > 0
      && library.libraries.length > 0 && library.weights.length > 0,
  }));
}

/**
 * Returns the installed libraries usable with the given language.
 * @param {KallistiLibrary[]} libraries
 * @param {boolean} isLangCPP
 * @returns {KallistiLibrary[]}
 */
function getInstalledLibraries(libraries, isLangCPP) {
  const languageKind = isLangCPP ? LanguageKind.CPP : LanguageKind.C;
  return libraries
    .filter((library) => library.installed
      && (library.languageKind === LanguageKind.ALL || library.languageKind === languageKind))
    .sort((a, b) => compareText(a.name, b.name));
}

/**
 * @typedef {object} LibraryInformation
 * @property {string} includeBufferText   text replacing [KOSLIBS_INC]
 * @property {string[]} includeDirectories  sub-directories of kos-ports/include
 * @property {string[]} libraries          libraries to link, in link order
 */

/**
 * Generates user library information for the selected libraries
 * (GenerateUserLibraryInformation + HandleUserLibraries).
 * @param {KallistiLibrary[]} selectedLibraries
 * @param {string} [eol]
 * @returns {LibraryInformation}
 */
function generateLibraryInformation(selectedLibraries, eol = '\n') {
  let includeBufferText = '';
  /** @type {string[]} */
  const includeDirectories = [];
  /** @type {{ library: string, weight: string }[]} */
  const sortBuffer = [];

  for (const library of selectedLibraries) {
    includeBufferText += `${eol}// ${library.name}${eol}`;
    for (const include of library.includes) {
      includeBufferText += `#include ${include}${eol}`;
    }
    includeDirectories.push(...library.includeDirectories);
    library.libraries.forEach((name, index) => {
      sortBuffer.push({ library: name, weight: library.weights[index] ?? '00000000' });
    });
  }

  // Sort by weight, then remove the weight information
  const libraries = sortByWeight(sortBuffer).map((entry) => entry.library);

  return {
    includeBufferText,
    includeDirectories: [...new Set(includeDirectories)],
    libraries: [...new Set(libraries)],
  };
}

module.exports = {
  LanguageKind,
  loadLibraries,
  getInstalledLibraries,
  generateLibraryInformation,
  // exported for tests
  getPackageString,
  generateIncludeHeader,
  readIniFile,
};
