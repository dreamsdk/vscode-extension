// @ts-check
'use strict';

// DreamSDK installation detection, ported from the Code::Blocks DreamSDK
// wizard (GetSoftwareDevelopmentKit*Dir / InitializeWizard in dc/wizard.script).

const fs = require('fs');
const path = require('path');

const DEFAULT_HOME_DIR = 'C:\\DreamSDK';

class DreamSdkError extends Error {}

/**
 * @typedef {object} DreamSdkEnvironment
 * @property {string} homeDir        DreamSDK home folder (e.g. C:\DreamSDK)
 * @property {string} msysDir        MSYS root used by DreamSDK
 * @property {boolean} homeFromEnv   true when homeDir comes from %DREAMSDK_HOME%
 * @property {string} msysRelative   msysDir relative to homeDir ('' or 'msys\1.0')
 * @property {string} helperDir      opt\dreamsdk\ide
 * @property {string} runner         opt\dreamsdk\dreamsdk-runner.exe
 * @property {string} toolchainDir   opt\toolchains\dc
 * @property {string} kosDir         opt\toolchains\dc\kos
 * @property {string} kosPortsDir    opt\toolchains\dc\kos-ports
 * @property {string} gcc            sh-elf-gcc.exe
 * @property {string} gdb            sh-elf-gdb.exe
 * @property {string} configDir      etc\dreamsdk
 */

/**
 * Reads the "install foundation" file that indicates which foundation is used
 * by DreamSDK: MinGW/MSYS (1) or MinGW-w64/MSYS2 (2).
 * @param {string} homeDir
 * @returns {string} msys directory relative to homeDir
 */
function getMsysRelativeDir(homeDir) {
  const filePath = path.join(homeDir, 'support', 'instfndn.dat');
  if (fs.existsSync(filePath)) {
    const buffer = fs.readFileSync(filePath, 'utf8');
    if (buffer.includes('1')) {
      return path.join('msys', '1.0'); // MinGW/MSYS
    }
    if (buffer.includes('2')) {
      return ''; // MinGW-w64/MSYS2
    }
  }
  throw new DreamSdkError('Unable to get the DreamSDK foundation. '
    + 'Sorry, your DreamSDK installation looks like broken. '
    + 'Please reinstall or read the FAQ in the DreamSDK Help.');
}

/**
 * Detects the DreamSDK installation.
 * @param {string} [configuredHomeDir] value of the `dreamsdk.homeDir` setting
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {DreamSdkEnvironment}
 */
function detectEnvironment(configuredHomeDir, env = process.env) {
  const envHomeDir = env.DREAMSDK_HOME ? path.resolve(env.DREAMSDK_HOME) : '';
  const homeDir = path.resolve(configuredHomeDir || envHomeDir || DEFAULT_HOME_DIR);

  if (!fs.existsSync(homeDir)) {
    throw new DreamSdkError(`The installation path of DreamSDK looks like invalid or was undetected ("${homeDir}"). `
      + 'Please check that the DREAMSDK_HOME environment variable or the "dreamsdk.homeDir" setting is properly defined.');
  }

  const msysRelative = getMsysRelativeDir(homeDir);
  const msysDir = path.join(homeDir, msysRelative);
  const toolchainDir = path.join(msysDir, 'opt', 'toolchains', 'dc');
  const sdkEnv = {
    homeDir,
    msysDir,
    homeFromEnv: envHomeDir !== '' && envHomeDir.toLowerCase() === homeDir.toLowerCase(),
    msysRelative,
    helperDir: path.join(msysDir, 'opt', 'dreamsdk', 'ide'),
    runner: path.join(msysDir, 'opt', 'dreamsdk', 'dreamsdk-runner.exe'),
    toolchainDir,
    kosDir: path.join(toolchainDir, 'kos'),
    kosPortsDir: path.join(toolchainDir, 'kos-ports'),
    gcc: path.join(toolchainDir, 'sh-elf', 'bin', 'sh-elf-gcc.exe'),
    gdb: path.join(toolchainDir, 'sh-elf', 'bin', 'sh-elf-gdb.exe'),
    configDir: path.join(msysDir, 'etc', 'dreamsdk'),
  };

  for (const required of [sdkEnv.helperDir, sdkEnv.runner]) {
    if (!fs.existsSync(required)) {
      throw new DreamSdkError(`The installation of DreamSDK looks like incomplete: "${required}" was not found. `
        + 'Please read the DreamSDK Help file for more information.');
    }
  }

  return sdkEnv;
}

/**
 * Converts an absolute path inside the DreamSDK home folder to a path usable
 * in generated VS Code configuration files: `${env:DREAMSDK_HOME}\...` when
 * possible (so the project stays portable), the absolute path otherwise.
 * @param {DreamSdkEnvironment} sdkEnv
 * @param {string} absolutePath
 * @returns {string}
 */
function toPortablePath(sdkEnv, absolutePath) {
  const relative = path.relative(sdkEnv.homeDir, absolutePath);
  if (sdkEnv.homeFromEnv && !relative.startsWith('..') && !path.isAbsolute(relative)) {
    return '${env:DREAMSDK_HOME}' + (relative ? '\\' + relative : '');
  }
  return absolutePath;
}

module.exports = { detectEnvironment, toPortablePath, DreamSdkError, DEFAULT_HOME_DIR };
