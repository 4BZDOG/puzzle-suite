// The sidebar's three tabs and their panels must name each other. A panel
// labelled by an id that the page does not have leaves screen readers with no
// name for the panel, so every reference has to resolve.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '..', 'puzzle-suite.html'), 'utf8');
const TABS = ['content', 'design', 'export'];

/** The opening tag of the element with this id, as a string. */
function openTagById(id) {
    const m = html.match(new RegExp(`<[a-zA-Z][^>]*\\sid="${id}"[^>]*>`));
    return m ? m[0] : null;
}
const attr = (tag, name) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1] ?? null;

test('each sidebar panel is labelled by a tab that exists and is for that panel', () => {
    for (const t of TABS) {
        const panel = openTagById(`panel-${t}`);
        assert.ok(panel, `panel-${t} is in the page`);
        const labelId = attr(panel, 'aria-labelledby');
        assert.ok(labelId, `panel-${t} has aria-labelledby`);
        const tab = openTagById(labelId);
        assert.ok(tab, `aria-labelledby="${labelId}" on panel-${t} points at an element that exists`);
        assert.equal(attr(tab, 'data-tab'), t, `"${labelId}" is the tab for panel-${t}`);
    }
});

test('each sidebar tab controls the panel it opens', () => {
    for (const t of TABS) {
        const tab = html.match(new RegExp(`<div class="nav-tab[^"]*"[^>]*data-tab="${t}"[^>]*>`))?.[0];
        assert.ok(tab, `the ${t} tab is in the page`);
        const controls = attr(tab, 'aria-controls');
        assert.equal(controls, `panel-${t}`, `the ${t} tab controls panel-${t}`);
        assert.ok(openTagById(controls), `panel-${t} exists`);
    }
});
