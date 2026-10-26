'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { generateProjectFiles, validateProjectName } = require('../src/generator');

const sdkEnv = {
  homeDir: 'C:\\DreamSDK',
  msysDir: 'C:\\DreamSDK',
  homeFromEnv: true,
  msysRelative: '',
  helperDir: 'C:\\DreamSDK\\opt\\dreamsdk\\ide',
  runner: 'C:\\DreamSDK\\opt\\dreamsdk\\dreamsdk-runner.exe',
  toolchainDir: 'C:\\DreamSDK\\opt\\toolchains\\dc',
  kosDir: 'C:\\DreamSDK\\opt\\toolchains\\dc\\kos',
  kosPortsDir: 'C:\\DreamSDK\\opt\\toolchains\\dc\\kos-ports',
  gcc: 'C:\\DreamSDK\\opt\\toolchains\\dc\\sh-elf\\bin\\sh-elf-gcc.exe',
  gdb: 'C:\\DreamSDK\\opt\\toolchains\\dc\\sh-elf\\bin\\sh-elf-gdb.exe',
  configDir: 'C:\\DreamSDK\\etc\\dreamsdk',
};

const freetype = {
  name: 'freetype',
  includes: ['<freetype2/ft2build.h>', 'FT_FREETYPE_H'],
  includeDirectories: ['freetype2'],
  libraries: ['freetype', 'png', 'z', 'm'],
  weights: ['00000000', '00000200', '00000400', '00009500'],
  languageKind: 0,
  installed: true,
  usable: true,
};

/** @param {object} overrides */
const settings = (overrides = {}) => ({
  projectName: 'hello',
  projectDir: path.join('C:', 'projects', 'hello'),
  isLangCPP: false,
  useRomdisk: true,
  useVirtualCompactDisc: true,
  selectedLibraries: [],
  now: new Date(2026, 9, 23),
  ...overrides,
});

test('validateProjectName', () => {
  assert.equal(validateProjectName('hello_world-1.0'), undefined);
  assert.notEqual(validateProjectName(''), undefined);
  assert.notEqual(validateProjectName('hello world'), undefined);
  assert.notEqual(validateProjectName('-hello'), undefined);
});

test('C project with romdisk, CDFS and a library', () => {
  const files = generateProjectFiles(sdkEnv, settings({ selectedLibraries: [freetype] }));
  assert.deepEqual([...files.keys()].sort(), [
    '.gitignore', '.vscode/c_cpp_properties.json', '.vscode/extensions.json', '.vscode/launch.json',
    '.vscode/tasks.json', 'Makefile', 'cd_root/cdfs.txt', 'main.c', 'romdisk/romfs.txt',
  ]);

  const main = files.get('main.c');
  assert.match(main, /Project name : hello/);
  assert.match(main, /Created on {3}: 2026-10-23/);
  assert.match(main, /\/\/ freetype\n#include <freetype2\/ft2build.h>\n#include FT_FREETYPE_H\n/);
  assert.doesNotMatch(main, /\[[A-Z_]+\]/);

  const makefile = files.get('Makefile');
  assert.match(makefile, /^PROJECT_NAME := hello$/m);
  assert.match(makefile, /^INCLUDES := -I\$\(KOS_PORTS\)\/include\/freetype2$/m);
  assert.match(makefile, /^LIBS := -lfreetype -lpng -lz -lm$/m);
  assert.match(makefile, /^EXTRA_OBJECTS \+= \$\(ROMDISK_OBJ\)$/m);
  assert.match(makefile, /^all: \$\(TARGET\) \$\(CD_ISO\)$/m);
  assert.doesNotMatch(makefile, /\[(IF|ENDIF|ELSE)/);
  // recipes must be indented with tabs
  assert.match(makefile, /\n\tkos-c\+\+ \$\(CFLAGS\) -o \$@/);

  const launch = JSON.parse(files.get('.vscode/launch.json'));
  assert.equal(launch.configurations[0].program, '${workspaceFolder}/bin/Debug/hello.elf');
  assert.equal(launch.configurations[0].miDebuggerPath,
    '${env:DREAMSDK_HOME}\\opt\\toolchains\\dc\\sh-elf\\bin\\sh-elf-gdb.exe');

  const tasks = JSON.parse(files.get('.vscode/tasks.json'));
  const build = tasks.tasks.find((task) => task.label === 'Build (Debug)');
  assert.equal(build.command, '${env:DREAMSDK_HOME}\\opt\\dreamsdk\\dreamsdk-runner.exe');
  assert.deepEqual(build.args, ['make', 'CONFIG=Debug']);
  assert.ok(tasks.tasks.some((task) => task.label === launch.configurations[0].preLaunchTask));

  const cpp = JSON.parse(files.get('.vscode/c_cpp_properties.json'));
  assert.ok(cpp.configurations[0].includePath
    .includes('${env:DREAMSDK_HOME}\\opt\\toolchains\\dc\\kos-ports\\include\\freetype2'));
});

test('C++ project without romdisk nor CDFS', () => {
  const files = generateProjectFiles(sdkEnv, settings({
    isLangCPP: true, useRomdisk: false, useVirtualCompactDisc: false,
  }));
  assert.ok(files.has('main.cpp'));
  assert.ok(!files.has('main.c'));
  assert.ok(!files.has('romdisk/romfs.txt'));
  assert.ok(!files.has('cd_root/cdfs.txt'));

  const makefile = files.get('Makefile');
  assert.match(makefile, /^LIBS := -lstdc\+\+$/m);
  assert.match(makefile, /^all: \$\(TARGET\)$/m);
  assert.doesNotMatch(makefile, /ROMDISK|CD_ISO/);
});

test('project for a Visual Studio Code fork (clangd, Native Debug)', () => {
  const toolchain = {
    cIncludeDirectories: ['C:/kos/include'],
    cppIncludeDirectories: ['C:/kos/include'],
    defines: [['__sh__', '1']],
  };
  const files = generateProjectFiles(sdkEnv, settings({ editor: 'fork', toolchain, selectedLibraries: [freetype] }));
  assert.ok(!files.has('.vscode/c_cpp_properties.json'));
  assert.match(files.get('.clangd'), /kos-ports\/include\/freetype2/);

  assert.deepEqual(JSON.parse(files.get('.vscode/extensions.json')).recommendations,
    ['llvm-vs-code-extensions.vscode-clangd', 'webfreak.debug']);

  const launch = JSON.parse(files.get('.vscode/launch.json')).configurations[0];
  assert.equal(launch.type, 'gdb');
  assert.equal(launch.request, 'attach');
  assert.equal(launch.target, 'localhost:2159');
  assert.equal(launch.executable, '${workspaceFolder}/bin/Debug/hello.elf');

  // The debug server task starts dc-tool and depends on the build
  const tasks = JSON.parse(files.get('.vscode/tasks.json')).tasks;
  const server = tasks.find((task) => task.label === launch.preLaunchTask);
  assert.deepEqual(server.args, ['make', 'CONFIG=Debug', 'debug']);
  assert.equal(server.isBackground, true);
  assert.deepEqual(server.dependsOn, ['Build (Debug)']);

  // The debug session starts when the program is executed, not at dc-tool startup
  const ready = new RegExp(server.problemMatcher.background.endsPattern);
  assert.ok(ready.test('Sending execute command (0x8c010000, console=1, cdfsredir=0)...executing'));
  assert.ok(!ready.test('Starting a GDB server on port 2159'));
  assert.ok(!ready.test('Executing at <0x8c010000>'));
  const error = new RegExp(server.problemMatcher.pattern.regexp);
  assert.ok(error.test('Error opening sockets'));
  assert.ok(error.test('Dreamcast Tool (dc-tool) is not configured.'));
  assert.ok(!error.test('Console enabled'));

  // "$gcc" comes from the Microsoft C/C++ extension, not available in forks
  const build = tasks.find((task) => task.label === 'Build (Debug)');
  assert.ok(!JSON.stringify(tasks).includes('$gcc'));
  const matcher = new RegExp(build.problemMatcher[0].pattern.regexp);
  const match = matcher.exec('main.c:12:5: error: expected \';\' before \'}\' token');
  assert.deepEqual(match.slice(1), ['main.c', '12', '5', 'error', 'expected \';\' before \'}\' token']);
});

test('project for a fork without the KallistiOS settings has no .clangd', () => {
  const files = generateProjectFiles(sdkEnv, settings({ editor: 'fork' }));
  assert.ok(!files.has('.clangd'));
});

test('Visual Studio Code project uses the KallistiOS definitions when available', () => {
  const toolchain = { cIncludeDirectories: ['x'], cppIncludeDirectories: ['x'], defines: [['_arch_dreamcast', '1'], ['__sh__', '']] };
  const files = generateProjectFiles(sdkEnv, settings({ toolchain }));
  const cpp = JSON.parse(files.get('.vscode/c_cpp_properties.json'));
  assert.deepEqual(cpp.configurations[0].defines, ['_arch_dreamcast=1', '__sh__', 'DEBUG']);
  assert.ok(!files.has('.clangd'));
  const tasks = JSON.parse(files.get('.vscode/tasks.json')).tasks;
  assert.ok(!tasks.some((task) => task.isBackground));
});

test('absolute paths are used when DREAMSDK_HOME is not the home folder', () => {
  const files = generateProjectFiles({ ...sdkEnv, homeFromEnv: false }, settings());
  const tasks = JSON.parse(files.get('.vscode/tasks.json'));
  assert.equal(tasks.tasks[0].command, sdkEnv.runner);
});
