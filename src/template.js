// @ts-check
'use strict';

// Template engine, ported from the Code::Blocks DreamSDK wizard
// (HandleDirective / SubstituteMacros in dc/wizard.script).

const ELSE_TAG = '[ELSE]';

/**
 * If `enabled` is true, removes the `[IF <directive>]` and `[ENDIF <directive>]`
 * markers (and the `[ELSE]` branch if any).
 * If `enabled` is false, removes everything enclosed by the markers (keeping
 * the `[ELSE]` branch if any).
 * @param {string} buffer
 * @param {string} directive
 * @param {boolean} enabled
 * @returns {string}
 */
function handleDirective(buffer, directive, enabled) {
  const dirIf = `[IF ${directive}]`;
  const dirEndif = `[ENDIF ${directive}]`;

  for (;;) {
    const findStart = buffer.indexOf(dirIf);
    if (findStart === -1) {
      return buffer;
    }

    const findEnd = buffer.indexOf(dirEndif);
    if (findEnd === -1 || findEnd <= findStart) {
      return buffer;
    }

    // look for [ELSE], relative to findStart
    const block = buffer.substring(findStart, findEnd);
    const findElse = block.indexOf(ELSE_TAG);
    const elseStart = findStart + findElse;
    const afterEndif = findEnd + dirEndif.length;

    if (!enabled) {
      if (findElse === -1) {
        // remove whole section
        buffer = buffer.substring(0, findStart) + buffer.substring(afterEndif);
      } else {
        // keep only what is between [ELSE] and [ENDIF]
        buffer = buffer.substring(0, findStart)
          + buffer.substring(elseStart + ELSE_TAG.length, findEnd)
          + buffer.substring(afterEndif);
      }
    } else if (findElse === -1) {
      // just remove the markers
      buffer = buffer.substring(0, findStart)
        + buffer.substring(findStart + dirIf.length, findEnd)
        + buffer.substring(afterEndif);
    } else {
      // keep only what is between [IF] and [ELSE]
      buffer = buffer.substring(0, findStart)
        + buffer.substring(findStart + dirIf.length, elseStart)
        + buffer.substring(afterEndif);
    }
  }
}

/**
 * Returns the current date formatted like the Code::Blocks $(TODAY) macro.
 * @param {Date} date
 * @returns {string}
 */
function formatToday(date) {
  const pad = (/** @type {number} */ n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/**
 * Substitutes all wizard macros in `buffer`.
 * @param {string} buffer
 * @param {{ directives: Record<string, boolean>, macros: Record<string, string> }} context
 * @returns {string}
 */
function substituteMacros(buffer, context) {
  for (const [directive, enabled] of Object.entries(context.directives)) {
    buffer = handleDirective(buffer, directive, enabled);
  }
  for (const [macro, value] of Object.entries(context.macros)) {
    buffer = buffer.split(`[${macro}]`).join(value);
  }
  return buffer;
}

module.exports = { handleDirective, substituteMacros, formatToday };
