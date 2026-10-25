'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { handleDirective, substituteMacros, formatToday } = require('../src/template');

test('handleDirective keeps the content when enabled', () => {
  assert.equal(handleDirective('a[IF X]b[ENDIF X]c', 'X', true), 'abc');
});

test('handleDirective removes the content when disabled', () => {
  assert.equal(handleDirective('a[IF X]b[ENDIF X]c', 'X', false), 'ac');
});

test('handleDirective handles [ELSE]', () => {
  assert.equal(handleDirective('a[IF X]b[ELSE]e[ENDIF X]c', 'X', true), 'abc');
  assert.equal(handleDirective('a[IF X]b[ELSE]e[ENDIF X]c', 'X', false), 'aec');
});

test('handleDirective handles several blocks', () => {
  assert.equal(handleDirective('[IF X]1[ENDIF X]-[IF X]2[ENDIF X]', 'X', true), '1-2');
  assert.equal(handleDirective('[IF X]1[ENDIF X]-[IF X]2[ENDIF X]', 'X', false), '-');
});

test('handleDirective ignores other directives and malformed blocks', () => {
  assert.equal(handleDirective('[IF Y]1[ENDIF Y]', 'X', false), '[IF Y]1[ENDIF Y]');
  assert.equal(handleDirective('[ENDIF X][IF X]', 'X', false), '[ENDIF X][IF X]');
});

test('substituteMacros replaces every occurrence', () => {
  const result = substituteMacros('[NAME] [IF A]on[ENDIF A] [NAME]', {
    directives: { A: false },
    macros: { NAME: 'hello' },
  });
  assert.equal(result, 'hello  hello');
});

test('formatToday uses the Code::Blocks $(TODAY) format', () => {
  assert.equal(formatToday(new Date(2026, 0, 5)), '2026-01-05');
});
