// @ts-check
'use strict';

// Ends the Native Debug sessions (Visual Studio Code forks) when the program
// ends on the Dreamcast.
//
// At the end of the program, dc-tool tells GDB that it was terminated by SIGTERM
// ("X0f" packet), then closes the connection. GDB reports this end as
// "exited-signalled", which isn't handled by Native Debug: it's considered as an
// exception, so the session remains open. The Microsoft C/C++ extension handles
// it properly, so its sessions ("cppdbg") aren't concerned.

const { GDB_SERVER_ADDRESS } = require('./generator');

// Message logged by Native Debug just before the "exception"
const UNHANDLED_EXIT_PATTERN = /Not implemented stop reason .*: exited-signalled/;

/**
 * Checks if a debug session is connected to the GDB server offered by dc-tool,
 * using Native Debug.
 * @param {{ type: string, target?: unknown }} configuration
 * @returns {boolean}
 */
function isDreamcastSession(configuration) {
  return configuration.type === 'gdb' && configuration.target === GDB_SERVER_ADDRESS;
}

/**
 * Creates a debug adapter tracker calling `onProgramExit` (once) when the
 * program ends.
 * @param {() => void} onProgramExit
 */
function createProgramExitTracker(onProgramExit) {
  let exited = false;
  return {
    /** @param {any} message Debug Adapter Protocol message sent to the editor */
    onDidSendMessage(message) {
      if (!exited && message.type === 'event' && message.event === 'output'
        && UNHANDLED_EXIT_PATTERN.test(message.body?.output ?? '')) {
        exited = true;
        onProgramExit();
      }
    },
  };
}

module.exports = { isDreamcastSession, createProgramExitTracker };
