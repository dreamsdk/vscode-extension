// @ts-check
'use strict';

// "New Dreamcast Project" wizard: the Visual Studio Code equivalent of the
// pages declared in BeginWizard (dc/wizard.script):
//   project name/location, programming language, settings and libraries.

const vscode = require('vscode');
const os = require('os');
const path = require('path');
const fs = require('fs');
const { detectEnvironment, DreamSdkError } = require('./sdk');
const { getInstalledLibraries } = require('./libraries');
const { getLibraries } = require('./libraryinfo');
const { createProject, validateProjectName, Editor, RECOMMENDED_EXTENSIONS } = require('./generator');
const { queryToolchainInformation } = require('./intellisense');

const TITLE = 'New Sega Dreamcast Project (DreamSDK)';
const LAST_LOCATION_KEY = 'dreamsdk.lastProjectLocation';

// URI schemes of the Microsoft builds of Visual Studio Code: the other editors
// are forks (e.g. "vscodium"), where the Microsoft C/C++ extension isn't usable
const MICROSOFT_URI_SCHEMES = ['vscode', 'vscode-insiders', 'vscode-exploration'];

/**
 * Returns the kind of editor running the extension.
 * @returns {string} see Editor
 */
function getEditor() {
  return MICROSOFT_URI_SCHEMES.includes(vscode.env.uriScheme) ? Editor.MICROSOFT : Editor.FORK;
}

class BackError extends Error {}
class CancelError extends Error {}

/**
 * Shows an InputBox with a Back button.
 * @param {{ step: number, totalSteps: number, prompt: string, value: string, placeholder?: string,
 *           validate: (value: string) => string | undefined }} options
 * @returns {Promise<string>}
 */
function showInput(options) {
  return new Promise((resolve, reject) => {
    const input = vscode.window.createInputBox();
    input.title = TITLE;
    input.step = options.step;
    input.totalSteps = options.totalSteps;
    input.prompt = options.prompt;
    input.value = options.value;
    input.placeholder = options.placeholder;
    input.ignoreFocusOut = true;
    input.buttons = options.step > 1 ? [vscode.QuickInputButtons.Back] : [];
    let settled = false;
    const finish = (/** @type {() => void} */ action) => {
      settled = true;
      action();
      input.dispose();
    };
    input.onDidChangeValue((value) => {
      input.validationMessage = options.validate(value);
    });
    input.onDidAccept(() => {
      const error = options.validate(input.value);
      input.validationMessage = error;
      if (!error) {
        finish(() => resolve(input.value));
      }
    });
    input.onDidTriggerButton(() => finish(() => reject(new BackError())));
    input.onDidHide(() => {
      if (!settled) {
        reject(new CancelError());
      }
    });
    input.show();
  });
}

/**
 * Shows a QuickPick with a Back button.
 * @template {vscode.QuickPickItem} T
 * @param {{ step: number, totalSteps: number, placeholder: string, items: T[], selected: T[],
 *           canSelectMany?: boolean }} options
 * @returns {Promise<T[]>}
 */
function showPick(options) {
  return new Promise((resolve, reject) => {
    const pick = /** @type {vscode.QuickPick<T>} */ (vscode.window.createQuickPick());
    pick.title = TITLE;
    pick.step = options.step;
    pick.totalSteps = options.totalSteps;
    pick.placeholder = options.placeholder;
    pick.canSelectMany = options.canSelectMany ?? false;
    pick.ignoreFocusOut = true;
    pick.matchOnDescription = true;
    pick.items = options.items;
    if (pick.canSelectMany) {
      pick.selectedItems = options.selected;
    } else if (options.selected.length) {
      pick.activeItems = options.selected;
    }
    pick.buttons = options.step > 1 ? [vscode.QuickInputButtons.Back] : [];
    let settled = false;
    const finish = (/** @type {() => void} */ action) => {
      settled = true;
      action();
      pick.dispose();
    };
    pick.onDidAccept(() => {
      const result = pick.canSelectMany ? [...pick.selectedItems] : [...pick.activeItems];
      if (pick.canSelectMany || result.length) {
        finish(() => resolve(result));
      }
    });
    pick.onDidTriggerButton(() => finish(() => reject(new BackError())));
    pick.onDidHide(() => {
      if (!settled) {
        reject(new CancelError());
      }
    });
    pick.show();
  });
}

/**
 * Returns the default folder where new projects are created.
 * @param {vscode.ExtensionContext} context
 * @returns {string}
 */
function getDefaultLocation(context) {
  const configured = vscode.workspace.getConfiguration('dreamsdk').get('defaultProjectLocation', '');
  const last = context.globalState.get(LAST_LOCATION_KEY, '');
  for (const candidate of [configured, last]) {
    if (candidate && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  const documents = path.join(os.homedir(), 'Documents');
  return fs.existsSync(documents) ? documents : os.homedir();
}

/**
 * Offers to install the extensions needed by the generated projects for
 * IntelliSense and debugging, if they're missing: Microsoft C/C++ for Visual
 * Studio Code, clangd and Native Debug for the forks. They're not declared in
 * "extensionDependencies", as this would require the Marketplace when DreamSDK
 * is installed (and the Microsoft C/C++ extension isn't usable in the forks).
 * @param {string} editor
 */
async function checkRecommendedExtensions(editor) {
  const missing = RECOMMENDED_EXTENSIONS[editor]
    .filter((extension) => !vscode.extensions.getExtension(extension.id));
  if (!missing.length) {
    return;
  }
  const names = missing.map((extension) => extension.name).join(' and ');
  const install = 'Install';
  const choice = await vscode.window.showWarningMessage(
    `The ${names} extension${missing.length > 1 ? 's are' : ' is'} required for IntelliSense `
    + 'and debugging in Sega Dreamcast projects. Install now?', install, 'Later');
  if (choice !== install) {
    return;
  }
  try {
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `Installing ${names}...` },
      async () => {
        for (const extension of missing) {
          await vscode.commands.executeCommand('workbench.extensions.installExtension', extension.id);
        }
      });
    vscode.window.showInformationMessage(`${names} installed.`);
  } catch (error) {
    vscode.window.showErrorMessage(`Unable to install ${names} `
      + `(${error instanceof Error ? error.message : error}). You can install them from the Extensions view.`);
  }
}

/**
 * Entry point of the wizard (BeginWizard).
 * @param {vscode.ExtensionContext} context
 */
async function runNewProjectWizard(context) {
  // Initialize the wizard (InitializeWizard)
  let sdkEnv;
  try {
    sdkEnv = detectEnvironment(vscode.workspace.getConfiguration('dreamsdk').get('homeDir', ''));
  } catch (error) {
    if (error instanceof DreamSdkError) {
      const action = await vscode.window.showErrorMessage(error.message, 'Open Settings');
      if (action) {
        vscode.commands.executeCommand('workbench.action.openSettings', 'dreamsdk.homeDir');
      }
      return;
    }
    throw error;
  }

  const { libraries: allLibraries } = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Window, title: 'DreamSDK: Reading KallistiOS libraries...' },
    () => getLibraries(sdkEnv));

  // Wizard state, with the same defaults as the Code::Blocks wizard
  const state = {
    projectName: '',
    location: getDefaultLocation(context),
    isLangCPP: false,
    useRomdisk: true,
    useVirtualCompactDisc: true,
    /** @type {Set<string>} */
    selectedLibraryNames: new Set(),
  };

  const BROWSE = '$(folder-opened) Browse...';
  const totalSteps = 5;
  let step = 1;

  while (step <= totalSteps) {
    try {
      switch (step) {
        case 1: {
          // Project title
          state.projectName = await showInput({
            step, totalSteps,
            prompt: 'Welcome to the Sega Dreamcast Project Wizard. Please enter the name of the project.',
            placeholder: 'e.g. hello',
            value: state.projectName,
            validate: validateProjectName,
          });
          break;
        }
        case 2: {
          // Folder to create the project in
          const items = [
            { label: state.location, description: 'Create the project in this folder' },
            { label: BROWSE, description: 'Choose another folder...' },
          ];
          const [choice] = await showPick({
            step, totalSteps,
            placeholder: `Folder to create "${state.projectName}" in`,
            items,
            selected: [items[0]],
          });
          if (choice.label === BROWSE) {
            const uris = await vscode.window.showOpenDialog({
              canSelectFiles: false, canSelectFolders: true, canSelectMany: false,
              defaultUri: vscode.Uri.file(state.location),
              openLabel: 'Select Folder',
              title: 'Folder to create the project in',
            });
            if (!uris || !uris.length) {
              continue; // stay on this step
            }
            state.location = uris[0].fsPath;
          }
          const projectDir = path.join(state.location, state.projectName);
          if (fs.existsSync(projectDir) && fs.readdirSync(projectDir).length > 0) {
            vscode.window.showWarningMessage(`The folder "${projectDir}" already exists and is not empty.`);
            continue;
          }
          break;
        }
        case 3: {
          // Programming language
          const items = [
            { label: 'C', isLangCPP: false },
            { label: 'C++', isLangCPP: true },
          ];
          const [choice] = await showPick({
            step, totalSteps,
            placeholder: 'Please select the language you want to use. '
              + 'This choice has an impact on which additional libraries will be available.',
            items,
            selected: [items[state.isLangCPP ? 1 : 0]],
          });
          state.isLangCPP = choice.isLangCPP;
          break;
        }
        case 4: {
          // Settings
          const romdisk = {
            label: 'Use embedded resources (romdisk)',
            detail: 'Files embedded in a romdisk can be accessed through the /rd mount point.',
          };
          const cdfs = {
            label: 'Use virtual CD-ROM (CDFS redirection)',
            detail: 'Virtually attach a CD-ROM ISO 9660 image that can be accessed through the /cd mount point.',
          };
          const selected = await showPick({
            step, totalSteps,
            placeholder: 'Project settings (press Enter to continue)',
            items: [romdisk, cdfs],
            selected: [
              ...(state.useRomdisk ? [romdisk] : []),
              ...(state.useVirtualCompactDisc ? [cdfs] : []),
            ],
            canSelectMany: true,
          });
          state.useRomdisk = selected.includes(romdisk);
          state.useVirtualCompactDisc = selected.includes(cdfs);
          break;
        }
        case 5: {
          // Libraries
          const available = getInstalledLibraries(allLibraries, state.isLangCPP);
          if (!available.length) {
            vscode.window.showWarningMessage('No KallistiOS libraries are installed. Use DreamSDK Manager to install them.');
            state.selectedLibraryNames.clear();
            break;
          }
          const items = available.map((library) => ({
            label: library.usable ? library.name : `${library.name} (!)`,
            description: library.includes.join(' '),
            library,
          }));
          const selected = await showPick({
            step, totalSteps,
            placeholder: 'Please select the libraries you want to use. Libraries marked by (!) are not '
              + 'recognized by DreamSDK Manager. Use DreamSDK Manager to install new libraries.',
            items,
            selected: items.filter((item) => state.selectedLibraryNames.has(item.library.name)),
            canSelectMany: true,
          });
          state.selectedLibraryNames = new Set(selected.map((item) => item.library.name));
          break;
        }
      }
      step++;
    } catch (error) {
      if (error instanceof BackError) {
        step = Math.max(1, step - 1);
      } else if (error instanceof CancelError) {
        return;
      } else {
        throw error;
      }
    }
  }

  // Retrieve the KallistiOS build settings (from kos-cc) for IntelliSense
  const editor = getEditor();
  /** @type {import('./intellisense').ToolchainInformation | undefined} */
  let toolchain;
  try {
    toolchain = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: 'DreamSDK: Retrieving the KallistiOS settings...' },
      () => queryToolchainInformation(sdkEnv));
  } catch (error) {
    vscode.window.showWarningMessage('Unable to retrieve the KallistiOS settings for IntelliSense '
      + `(${error instanceof Error ? error.message : error}). The project will be created anyway`
      + (editor === Editor.FORK ? ': run "DreamSDK: Update IntelliSense Configuration" later.' : '.'));
  }

  // Create the project (SetupProject)
  const projectDir = path.join(state.location, state.projectName);
  try {
    createProject(sdkEnv, {
      projectName: state.projectName,
      projectDir,
      isLangCPP: state.isLangCPP,
      useRomdisk: state.useRomdisk,
      useVirtualCompactDisc: state.useVirtualCompactDisc,
      selectedLibraries: getInstalledLibraries(allLibraries, state.isLangCPP)
        .filter((library) => state.selectedLibraryNames.has(library.name)),
      editor,
      toolchain,
    });
  } catch (error) {
    vscode.window.showErrorMessage(`Unable to create the project: ${error instanceof Error ? error.message : error}`);
    return;
  }
  await context.globalState.update(LAST_LOCATION_KEY, state.location);

  // Done before opening the project, as opening it may restart the extension
  await checkRecommendedExtensions(editor);

  const projectUri = vscode.Uri.file(projectDir);
  const openHere = 'Open';
  const openNew = 'Open in New Window';
  const action = await vscode.window.showInformationMessage(
    `The Sega Dreamcast project "${state.projectName}" was created in "${projectDir}".`,
    openHere, openNew);
  if (action === openHere || action === openNew) {
    await vscode.commands.executeCommand('vscode.openFolder', projectUri, { forceNewWindow: action === openNew });
  }
}

module.exports = { runNewProjectWizard };
