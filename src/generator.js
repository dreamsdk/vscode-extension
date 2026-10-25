// @ts-check
'use strict';

// Project generator: the Visual Studio Code equivalent of SetupProject,
// GetFilesDir, GetGeneratedFile and SetupExtensions in dc/wizard.script.

const fs = require('fs');
const path = require('path');
const { substituteMacros, formatToday } = require('./template');
const { generateLibraryInformation } = require('./libraries');
const { toPortablePath } = require('./sdk');

const RESOURCES_DIR = path.join(__dirname, '..', 'resources');
const TEMPLATES_DIR = path.join(RESOURCES_DIR, 'templates');
const STATIC_FILES_DIR = path.join(RESOURCES_DIR, 'files');

const CONFIGURATIONS = ['Debug', 'Release'];

/**
 * @typedef {object} ProjectSettings
 * @property {string} projectName
 * @property {string} projectDir             folder that will contain the project
 * @property {boolean} isLangCPP
 * @property {boolean} useRomdisk            use embedded resources (romdisk)
 * @property {boolean} useVirtualCompactDisc use virtual CD-ROM (CDFS redirection)
 * @property {import('./libraries').KallistiLibrary[]} selectedLibraries
 * @property {Date} [now]
 */

/**
 * Validates a project name: it is used as a file name in the Makefile.
 * @param {string} name
 * @returns {string | undefined} error message, if any
 */
function validateProjectName(name) {
  if (!name.trim()) {
    return 'Please enter a project name.';
  }
  if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(name)) {
    return 'The project name may only contain letters, digits, "_", "-" and "." (no spaces).';
  }
  return undefined;
}

/**
 * Returns all files to generate, as a map of relative path to content.
 * @param {import('./sdk').DreamSdkEnvironment} sdkEnv
 * @param {ProjectSettings} settings
 * @returns {Map<string, string>}
 */
function generateProjectFiles(sdkEnv, settings) {
  const libraryInformation = generateLibraryInformation(settings.selectedLibraries);
  const libraries = [...libraryInformation.libraries];
  if (settings.isLangCPP) {
    libraries.push('stdc++');
  }

  const context = {
    directives: {
      ROMDISK: settings.useRomdisk,
      CDFS: settings.useVirtualCompactDisc,
      KOSLIBS: settings.selectedLibraries.length > 0,
    },
    macros: {
      KOSLIBS_INC: libraryInformation.includeBufferText,
      PROJECT_NAME: settings.projectName,
      NOW: formatToday(settings.now ?? new Date()),
      INCLUDES: libraryInformation.includeDirectories.map((dir) => `-I$(KOS_PORTS)/include/${dir}`).join(' '),
      LIBS: libraries.map((library) => `-l${library}`).join(' '),
    },
  };

  const readTemplate = (/** @type {string} */ name) =>
    fs.readFileSync(path.join(TEMPLATES_DIR, name), 'utf8').replace(/\r\n?/g, '\n');

  /** @type {Map<string, string>} */
  const files = new Map();

  // Source file
  const sourceExt = settings.isLangCPP ? '.cpp' : '.c';
  files.set(`main${sourceExt}`, substituteMacros(readTemplate(`main_template${sourceExt}`), context));

  // Build system
  files.set('Makefile', substituteMacros(readTemplate('Makefile_template'), context));

  // Static files
  if (settings.useRomdisk) {
    files.set('romdisk/romfs.txt', fs.readFileSync(path.join(STATIC_FILES_DIR, 'romdisk', 'romfs.txt'), 'utf8'));
  }
  if (settings.useVirtualCompactDisc) {
    files.set('cd_root/cdfs.txt', fs.readFileSync(path.join(STATIC_FILES_DIR, 'cd_root', 'cdfs.txt'), 'utf8'));
  }

  // Visual Studio Code configuration
  const toJson = (/** @type {unknown} */ value) => JSON.stringify(value, null, 4) + '\n';
  files.set('.vscode/tasks.json', toJson(generateTasks(sdkEnv)));
  files.set('.vscode/launch.json', toJson(generateLaunch(sdkEnv, settings)));
  files.set('.vscode/c_cpp_properties.json', toJson(generateCppProperties(sdkEnv, settings, libraryInformation)));
  files.set('.vscode/extensions.json', toJson({ recommendations: ['ms-vscode.cpptools'] }));
  files.set('.gitignore', 'bin/\nobj/\n');

  return files;
}

/**
 * @param {import('./sdk').DreamSdkEnvironment} sdkEnv
 */
function generateTasks(sdkEnv) {
  const runner = toPortablePath(sdkEnv, sdkEnv.runner);

  /**
   * @param {string} label
   * @param {string[]} args
   * @param {object} [extra]
   */
  const task = (label, args, extra = {}) => ({
    label,
    type: 'process',
    command: runner,
    args: ['make', ...args],
    options: { cwd: '${workspaceFolder}' },
    problemMatcher: ['$gcc'],
    ...extra,
  });

  return {
    version: '2.0.0',
    tasks: [
      ...CONFIGURATIONS.map((config) => task(`Build (${config})`, [`CONFIG=${config}`], {
        group: config === 'Debug' ? { kind: 'build', isDefault: true } : 'build',
      })),
      ...CONFIGURATIONS.map((config) => task(`Rebuild (${config})`, [`CONFIG=${config}`, 'clean', 'all'], {
        group: 'build',
      })),
      ...CONFIGURATIONS.map((config) => task(`Run on Dreamcast (${config})`, [`CONFIG=${config}`, 'run'], {
        presentation: { reveal: 'always', panel: 'dedicated', focus: true },
      })),
      task('Clean', ['distclean'], { problemMatcher: [] }),
    ],
  };
}

/**
 * @param {import('./sdk').DreamSdkEnvironment} sdkEnv
 * @param {ProjectSettings} settings
 */
function generateLaunch(sdkEnv, settings) {
  return {
    version: '0.2.0',
    configurations: [
      {
        name: 'Debug on Dreamcast (dc-tool)',
        type: 'cppdbg',
        request: 'launch',
        preLaunchTask: 'Build (Debug)',
        cwd: '${workspaceFolder}',
        program: `\${workspaceFolder}/bin/Debug/${settings.projectName}.elf`,
        MIMode: 'gdb',
        miDebuggerPath: toPortablePath(sdkEnv, sdkEnv.gdb),
        // We connect to the GDB server offered by dc-tool, NOT to the Dreamcast directly!
        miDebuggerServerAddress: 'localhost:2159',
        // Starts "dc-tool -g -x <program> [-i <iso>]" as configured in DreamSDK Manager
        debugServerPath: toPortablePath(sdkEnv, sdkEnv.runner),
        debugServerArgs: 'make -C ${workspaceFolder} CONFIG=Debug debug',
        serverLaunchTimeout: 120000,
        filterStdout: false,
        stopAtEntry: false,
        externalConsole: false,
        avoidWindowsConsoleRedirection: false,
        internalConsoleOptions: 'openOnSessionStart',
      },
    ],
  };
}

/**
 * @param {import('./sdk').DreamSdkEnvironment} sdkEnv
 * @param {ProjectSettings} settings
 * @param {import('./libraries').LibraryInformation} libraryInformation
 */
function generateCppProperties(sdkEnv, settings, libraryInformation) {
  const kos = (/** @type {string[]} */ ...parts) => toPortablePath(sdkEnv, path.join(sdkEnv.kosDir, ...parts));
  const kosPorts = (/** @type {string[]} */ ...parts) => toPortablePath(sdkEnv, path.join(sdkEnv.kosPortsDir, ...parts));

  const includePath = [
    '${workspaceFolder}/**',
    kos('include'),
    kos('kernel', 'arch', 'dreamcast', 'include'),
    kos('addons', 'include'),
    kosPorts('include'),
    ...libraryInformation.includeDirectories.map((dir) => kosPorts('include', ...dir.split('/'))),
  ];
  const commonDefines = ['_arch_dreamcast', '_arch_sub_pristine'];
  const configDefines = {
    Debug: ['DEBUG'],
    Release: ['RELEASE', 'NDEBUG', 'DBGLOG_DISABLED'],
  };

  return {
    configurations: CONFIGURATIONS.map((config) => ({
      name: `DreamSDK (${config})`,
      includePath,
      defines: [...commonDefines, ...configDefines[/** @type {'Debug' | 'Release'} */ (config)]],
      compilerPath: toPortablePath(sdkEnv, sdkEnv.gcc),
      compilerArgs: ['-ml'],
      cStandard: 'gnu11',
      cppStandard: 'gnu++17',
      intelliSenseMode: 'gcc-x86',
    })),
    version: 4,
  };
}

/**
 * Writes the project to disk.
 * @param {import('./sdk').DreamSdkEnvironment} sdkEnv
 * @param {ProjectSettings} settings
 * @returns {string[]} written files (absolute paths)
 */
function createProject(sdkEnv, settings) {
  if (fs.existsSync(settings.projectDir) && fs.readdirSync(settings.projectDir).length > 0) {
    throw new Error(`The folder "${settings.projectDir}" already exists and is not empty.`);
  }
  const written = [];
  for (const [relativePath, content] of generateProjectFiles(sdkEnv, settings)) {
    const filePath = path.join(settings.projectDir, ...relativePath.split('/'));
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content, 'utf8');
    written.push(filePath);
  }
  return written;
}

module.exports = { createProject, generateProjectFiles, validateProjectName };
