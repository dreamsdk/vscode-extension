// @ts-check
'use strict';

const vscode = require('vscode');
const { runNewProjectWizard } = require('./src/wizard');

/**
 * @param {vscode.ExtensionContext} context
 */
function activate(context) {
  context.subscriptions.push(
    vscode.commands.registerCommand('dreamsdk.newProject', () => runNewProjectWizard(context)),
  );
}

function deactivate() {}

module.exports = { activate, deactivate };
