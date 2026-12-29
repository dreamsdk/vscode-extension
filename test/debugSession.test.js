'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { isDreamcastSession, createProgramExitTracker } = require('../src/debugSession');

const output = (text) => ({ type: 'event', event: 'output', body: { category: 'console', output: text } });
const EXIT_MESSAGE = 'Not implemented stop reason (assuming exception): exited-signalled\n';

test('only the Native Debug sessions using dc-tool are concerned', () => {
  assert.equal(isDreamcastSession({ type: 'gdb', target: 'localhost:2159' }), true);
  assert.equal(isDreamcastSession({ type: 'gdb', target: 'localhost:3333' }), false);
  assert.equal(isDreamcastSession({ type: 'gdb' }), false);
  assert.equal(isDreamcastSession({ type: 'cppdbg', target: 'localhost:2159' }), false);
});

test('the session is ended once, when the program ends', () => {
  let count = 0;
  const tracker = createProgramExitTracker(() => { count++; });
  tracker.onDidSendMessage(output(EXIT_MESSAGE));
  tracker.onDidSendMessage(output(EXIT_MESSAGE));
  assert.equal(count, 1);
});

test('the session is kept for the other messages', () => {
  const tracker = createProgramExitTracker(() => assert.fail('unexpected end'));
  tracker.onDidSendMessage(output('Not implemented stop reason (assuming exception): unknown\n'));
  tracker.onDidSendMessage(output('Program terminated with signal SIGSEGV\n'));
  tracker.onDidSendMessage({ type: 'event', event: 'stopped', body: { reason: 'exception' } });
  tracker.onDidSendMessage({ type: 'event', event: 'output' });
  tracker.onDidSendMessage({ type: 'response', command: 'threads', success: true });
});
