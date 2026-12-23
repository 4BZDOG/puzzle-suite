// The header's Reset button used fa-rotate-left, which Font Awesome draws almost
// exactly like Undo, so a teacher could reset every setting by mistake. Reset
// takes a trash can, the icon the app uses for destructive actions, and Undo keeps
// its arrow. DESIGN.md names the icon so the sister apps can match it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '..', 'puzzle-suite.html'), 'utf8');
const design = readFileSync(join(here, '..', 'DESIGN.md'), 'utf8');

/** The whole <button> that calls the given function, as a string. */
function buttonCalling(fn) {
    const m = html.match(new RegExp(`<button[^>]*onclick="${fn}\\(\\)"[\\s\\S]*?</button>`));
    return m ? m[0] : null;
}

test('the header Reset button uses a trash can, not the Undo-like rotate arrow', () => {
    const reset = buttonCalling('hardReset');
    assert.ok(reset, 'the Reset button calls hardReset()');
    assert.match(reset, /class="[^"]*\bfa-trash-can\b[^"]*"/);
    assert.doesNotMatch(reset, /fa-rotate-left/);
});

test('Undo keeps its own arrow icon', () => {
    const undo = html.match(/<button[^>]*onclick="undo\(\)"[\s\S]*?<\/button>/);
    assert.ok(undo, 'the Undo button is in the page');
    assert.match(undo[0], /fa-undo\b/);
});

test('DESIGN.md records the trash-can icon for the reset button', () => {
    assert.match(design, /fa-trash-can/);
});
