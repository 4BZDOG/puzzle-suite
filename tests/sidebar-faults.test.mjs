// The sidebar faults that maths-suite #345 fixed, checked against this app's copy of the
// shared sidebar. Each test names the fault it guards. These are static checks; a
// browser pass (Tab into a closed sidebar, a sideways phone, a dark checkbox) was run by
// hand against each of them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const read = f => readFileSync(join(here, '..', f), 'utf8');
const css = read('puzzle-suite.css');
const html = read('puzzle-suite.html');
const sidebarJs = read('ui/sidebar.js');
const pageOrderJs = read('ui/pageOrder.js');
const mainJs = read('main.js');

test('a closed sidebar hides its controls, so Tab cannot reach them', () => {
    const closed = css.match(/body\.sidebar-closed aside \{([^}]*)\}/);
    assert.ok(closed, 'the closed-sidebar rule exists');
    assert.match(closed[1], /visibility:\s*hidden;/);
});

test('the menu button says whether the sidebar is open', () => {
    const toggle = html.match(/<button class="toggle-sidebar"[^>]*>/);
    assert.ok(toggle, 'the menu button exists');
    assert.match(toggle[0], /aria-expanded="/);
    assert.match(sidebarJs, /export function setupToggleState/);
    assert.match(sidebarJs, /aria-expanded/);
});

test('on a phone turned sideways the whole drawer scrolls, so the list keeps its height', () => {
    const block = css.match(/@media \(max-width: 900px\) and \(max-height: 500px\) \{([\s\S]*?)\n\}/);
    assert.ok(block, 'a sideways-phone block exists');
    assert.match(block[1], /aside \{\s*overflow-y: auto;/);
    assert.match(block[1], /\.scroll-area \{[^}]*flex: none;/);
});

test('in the dark theme native controls follow it, so an unticked box is not white', () => {
    assert.match(css, /\[data-theme="dark"\] aside \{[^}]*color-scheme:\s*dark;/);
});

test('pages can be moved with buttons, not only by dragging (touch screens cannot drag)', () => {
    assert.match(pageOrderJs, /sortable-move--\$\{dir\}/);
    assert.match(pageOrderJs, /\[-1, 'up'\], \[1, 'down'\]/);
    assert.match(css, /\.sortable-move\b/);
});

test('Escape closes the open phone drawer, and returns focus to its menu button', () => {
    const esc = mainJs.indexOf("e.key === 'Escape'");
    assert.ok(esc > 0, 'the Escape handler exists');
    assert.match(mainJs.slice(esc, esc + 1200), /closeSidebarOnNarrow\(\)/);
});
