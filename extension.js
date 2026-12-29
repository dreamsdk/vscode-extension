// @ts-check
'use strict';

const vscode = require('vscode');
const { runNewProjectWizard } = require('./src/wizard');
const { isDreamcastSession, createProgramExitTracker } = require('./src/debugSession');
const { updateIntelliSenseConfiguration, checkIntelliSenseConfiguration } = require('./src/intellisenseCommands');

/**
 * @param {vscode.ExtensionContext} context
 */
function activate(context) {
  context.subscriptions.push(
    vscode.commands.registerCommand('dreamsdk.newProject', () => runNewProjectWizard(context)),
    vscode.commands.registerCommand('dreamsdk.updateIntelliSense', () => updateIntelliSenseConfiguration()),
    // Native Debug doesn't end the session when the program ends
    vscode.debug.registerDebugAdapterTrackerFactory('gdb', {
      createDebugAdapterTracker: (session) => (isDreamcastSession(session.configuration)
        ? createProgramExitTracker(() => vscode.debug.stopDebugging(session))
        : undefined),
    }),
  );

  // Projects using clangd: update ".clangd" if the toolchain was changed
  checkIntelliSenseConfiguration();
}

function deactivate() {}

module.exports = { activate, deactivate };
