// @ts-check
'use strict';

// Project generator: the Visual Studio Code equivalent of SetupProject,
// GetFilesDir, GetGeneratedFile and SetupExtensions in dc/wizard.script.

const fs = require('fs');
const path = require('path');
const { substituteMacros, formatToday } = require('./template');
const { generateLibraryInformation } = require('./libraries');
const { toPortablePath } = require('./sdk');
const { generateClangdConfiguration } = require('./intellisense');

const RESOURCES_DIR = path.join(__dirname, '..', 'resources');
const TEMPLATES_DIR = path.join(RESOURCES_DIR, 'templates');
const STATIC_FILES_DIR = path.join(RESOURCES_DIR, 'files');

const CONFIGURATIONS = ['Debug', 'Release'];

/**
 * Editors: Visual Studio Code (Microsoft) or a fork (e.g. VSCodium). The
 * Microsoft C/C++ extension is only available in Visual Studio Code, so the
 * projects for the forks use clangd (IntelliSense) and Native Debug instead.
 */
const Editor = Object.freeze({ MICROSOFT: 'microsoft', FORK: 'fork' });

/** Extensions recommended for the generated projects, for each editor. */
const RECOMMENDED_EXTENSIONS = Object.freeze({
  [Editor.MICROSOFT]: [{ id: 'ms-vscode.cpptools', name: 'C/C++ (Microsoft)' }],
  [Editor.FORK]: [
    { id: 'llvm-vs-code-extensions.vscode-clangd', name: 'clangd' },
    { id: 'webfreak.debug', name: 'Native Debug' },
  ],
});

// GDB server offered by dc-tool
const GDB_SERVER_ADDRESS = 'localhost:2159';

const DEBUG_SERVER_TASK = 'Start GDB Server (dc-tool)';

/**
 * @typedef {object} ProjectSettings
 * @property {string} projectName
 * @property {string} projectDir             folder that will contain the project
 * @property {boolean} isLangCPP
 * @property {boolean} useRomdisk            use embedded resources (romdisk)
 * @property {boolean} useVirtualCompactDisc use virtual CD-ROM (CDFS redirection)
 * @property {import('./libraries').KallistiLibrary[]} selectedLibraries
 * @property {string} [editor]               see Editor (default: Microsoft)
 * @property {import('./intellisense').ToolchainInformation} [toolchain]
 *           KallistiOS build settings (from kos-cc), used for IntelliSense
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
  const editor = settings.editor ?? Editor.MICROSOFT;
  const toJson = (/** @type {unknown} */ value) => JSON.stringify(value, null, 4) + '\n';
  files.set('.vscode/tasks.json', toJson(generateTasks(sdkEnv, editor)));
  files.set('.vscode/launch.json', toJson(editor === Editor.FORK
    ? generateNativeDebugLaunch(sdkEnv, settings)
    : generateLaunch(sdkEnv, settings)));
  files.set('.vscode/extensions.json', toJson({
    recommendations: RECOMMENDED_EXTENSIONS[editor].map((extension) => extension.id),
  }));
  if (editor === Editor.FORK) {
    // clangd needs the KallistiOS settings: the ".clangd" file can be created
    // later with the "DreamSDK: Update IntelliSense Configuration" command
    if (settings.toolchain) {
      files.set('.clangd', generateClangdConfiguration(settings.toolchain,
        libraryInformation.includeDirectories.map((dir) =>
          path.join(sdkEnv.kosPortsDir, 'include', ...dir.split('/')).replace(/\\/g, '/'))));
    }
  } else {
    files.set('.vscode/c_cpp_properties.json', toJson(generateCppProperties(sdkEnv, settings, libraryInformation)));
  }
  files.set('.gitignore', 'bin/\nobj/\n');

  return files;
}

// dc-tool is ready for GDB when the program is executed on the Dreamcast
// ("Sending execute command (...)...executing"). Don't use "Starting a GDB
// server on port 2159": it's printed at startup, before dc-tool connects to the
// Dreamcast. "waiting for gdb client connection..." isn't flushed by dc-tool.
const DC_TOOL_READY_PATTERN = 'executing$';

// dc-tool errors (not configured in DreamSDK Manager, Dreamcast unreachable...)
const DC_TOOL_ERROR_PATTERN = '^(Error opening sockets|Dreamcast Tool \\(dc-tool\\) is not configured\\.|error .*)$';

// GCC problem matcher. "$gcc" is contributed by the Microsoft C/C++ extension,
// which isn't available in the forks, so it's defined inline (same definition)
const GCC_PROBLEM_MATCHER = {
  owner: 'cpp',
  fileLocation: ['autoDetect', '${workspaceFolder}'],
  pattern: {
    regexp: '^(.*?):(\\d+):(\\d*):?\\s+(?:fatal\\s+)?(warning|error):\\s+(.*)$',
    file: 1,
    line: 2,
    column: 3,
    severity: 4,
    message: 5,
  },
};

/**
 * @param {import('./sdk').DreamSdkEnvironment} sdkEnv
 * @param {string} editor
 */
function generateTasks(sdkEnv, editor) {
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
    problemMatcher: [GCC_PROBLEM_MATCHER],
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
      // Native Debug doesn't start the GDB server: this background task does,
      // and the debug session starts when the program is executed on the
      // Dreamcast. If dc-tool fails, the task ends with an error instead.
      ...(editor === Editor.FORK ? [task(DEBUG_SERVER_TASK, ['CONFIG=Debug', 'debug'], {
        dependsOn: ['Build (Debug)'],
        isBackground: true,
        problemMatcher: {
          owner: 'dreamsdk-dc-tool',
          pattern: { regexp: DC_TOOL_ERROR_PATTERN, message: 1 },
          background: {
            activeBegins: true,
            beginsPattern: 'dc-tool',
            endsPattern: DC_TOOL_READY_PATTERN,
          },
        },
        presentation: { reveal: 'always', panel: 'dedicated' },
      })] : []),
    ],
  };
}

/**
 * Debug configuration for Native Debug (Visual Studio Code forks), attaching
 * the GNU Debugger to the GDB server offered by dc-tool.
 * @param {import('./sdk').DreamSdkEnvironment} sdkEnv
 * @param {ProjectSettings} settings
 */
function generateNativeDebugLaunch(sdkEnv, settings) {
  return {
    version: '0.2.0',
    configurations: [
      {
        name: 'Debug on Dreamcast (dc-tool)',
        type: 'gdb',
        request: 'attach',
        // Starts "dc-tool -g -x <program> [-i <iso>]" as configured in DreamSDK Manager
        preLaunchTask: DEBUG_SERVER_TASK,
        executable: `\${workspaceFolder}/bin/Debug/${settings.projectName}.elf`,
        cwd: '${workspaceFolder}',
        gdbpath: toPortablePath(sdkEnv, sdkEnv.gdb),
        // We connect to the GDB server offered by dc-tool, NOT to the Dreamcast directly!
        target: GDB_SERVER_ADDRESS,
        remote: true,
        valuesFormatting: 'prettyPrinters',
      },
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
        miDebuggerServerAddress: GDB_SERVER_ADDRESS,
        // Starts "dc-tool -g -x <program> [-i <iso>]" as configured in DreamSDK Manager
        debugServerPath: toPortablePath(sdkEnv, sdkEnv.runner),
        debugServerArgs: 'make -C ${workspaceFolder} CONFIG=Debug debug',
        serverStarted: DC_TOOL_READY_PATTERN,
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
  // The KallistiOS definitions come from kos-cc when available, like for clangd
  const commonDefines = settings.toolchain
    ? settings.toolchain.defines.map(([name, value]) => (value ? `${name}=${value}` : name))
    : ['_arch_dreamcast', '_arch_sub_pristine', '__DREAMCAST__'];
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

module.exports = {
  Editor,
  GDB_SERVER_ADDRESS,
  RECOMMENDED_EXTENSIONS,
  createProject,
  generateProjectFiles,
  validateProjectName,
};
