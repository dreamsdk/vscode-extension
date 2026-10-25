// @ts-check
'use strict';

// "DreamSDK: Update IntelliSense Configuration" command, and automatic update
// of the clangd configuration (".clangd") of the opened projects, e.g. when
// another toolchain was selected in DreamSDK Manager.

const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const { detectEnvironment } = require('./sdk');
const {
  CLANGD_FILE,
  queryToolchainInformation,
  isGeneratedClangdConfiguration,
  isClangdConfigurationOutdated,
  writeClangdConfiguration,
} = require('./intellisense');

/**
 * Returns the opened folders that are Sega Dreamcast projects using clangd.
 * @param {boolean} includeProjectsWithoutClangd  also return the projects
 *        without ".clangd" (e.g. if KallistiOS wasn't available on creation)
 * @returns {string[]}
 */
function getClangdProjects(includeProjectsWithoutClangd) {
  return (vscode.workspace.workspaceFolders ?? [])
    .map((folder) => folder.uri.fsPath)
    .filter((folder) => fs.existsSync(path.join(folder, 'Makefile')))
    .filter((folder) => isGeneratedClangdConfiguration(folder)
      || (includeProjectsWithoutClangd && !fs.existsSync(path.join(folder, CLANGD_FILE))
        && fs.existsSync(path.join(folder, '.vscode', 'launch.json'))
        && fs.readFileSync(path.join(folder, '.vscode', 'launch.json'), 'utf8').includes('"type": "gdb"')));
}

/**
 * Regenerates the ".clangd" file of the given projects.
 * @param {string[]} projects
 */
async function updateProjects(projects) {
  const sdkEnv = detectEnvironment(vscode.workspace.getConfiguration('dreamsdk').get('homeDir', ''));
  const toolchain = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: 'DreamSDK: Retrieving the KallistiOS settings...' },
    () => queryToolchainInformation(sdkEnv));
  for (const project of projects) {
    writeClangdConfiguration(sdkEnv, project, toolchain);
  }
  // clangd reloads ".clangd" automatically, but the opened files keep their
  // previous state until they are rebuilt
  await vscode.commands.executeCommand('clangd.restart').then(undefined, () => undefined);
}

/** "DreamSDK: Update IntelliSense Configuration" command. */
async function updateIntelliSenseConfiguration() {
  const projects = getClangdProjects(true);
  if (!projects.length) {
    vscode.window.showInformationMessage('No Sega Dreamcast project using clangd is opened. '
      + 'In Visual Studio Code, IntelliSense is configured by the C/C++ extension automatically.');
    return;
  }
  try {
    await updateProjects(projects);
    vscode.window.showInformationMessage('The IntelliSense configuration was updated.');
  } catch (error) {
    vscode.window.showErrorMessage('Unable to update the IntelliSense configuration: '
      + `${error instanceof Error ? error.message : error}`);
  }
}

/** Updates the outdated ".clangd" files of the opened projects (on activation). */
async function checkIntelliSenseConfiguration() {
  const projects = getClangdProjects(false).filter((project) => isClangdConfigurationOutdated(project));
  if (!projects.length) {
    return;
  }
  try {
    await updateProjects(projects);
    vscode.window.showInformationMessage('The IntelliSense configuration was updated for the '
      + 'current KallistiOS toolchain.');
  } catch (error) {
    vscode.window.showWarningMessage('The IntelliSense configuration is outdated, but it couldn\'t be '
      + `updated (${error instanceof Error ? error.message : error}). `
      + 'Run "DreamSDK: Update IntelliSense Configuration" to try again.');
  }
}

module.exports = { updateIntelliSenseConfiguration, checkIntelliSenseConfiguration };
