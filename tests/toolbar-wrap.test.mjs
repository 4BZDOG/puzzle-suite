// On a phone the preview toolbar kept its tabs and zoom group on one row, so the
// zoom group ran off the right edge (the zoom-in button was at x 680-716 on a 390 px
// screen) and could only be reached by a hidden horizontal swipe. On screens 900 px
// wide or less the toolbar now wraps: the tab strip scrolls inside its own box and the
// zoom group (the tool cluster here) drops to a second row. DESIGN.md records the rule.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const css = readFileSync(join(here, '..', 'puzzle-suite.css'), 'utf8');
const html = readFileSync(join(here, '..', 'puzzle-suite.html'), 'utf8');
const design = readFileSync(join(here, '..', 'DESIGN.md'), 'utf8');

/** The text between the braces that open at `open` (index of the '{'). */
function braceBody(src, open) {
    let depth = 0;
    for (let i = open; i < src.length; i++) {
        if (src[i] === '{') depth++;
        else if (src[i] === '}' && --depth === 0) return src.slice(open + 1, i);
    }
    throw new Error('unbalanced braces');
}

/**
 * The last narrow-screen block that styles the toolbar. The page rules are in
 * @layer pages, and a later block wins, so the last one is the one that applies.
 */
function phoneBlock() {
    let found = null;
    let at = 0;
    while ((at = css.indexOf('@media (max-width: 900px) {', at)) !== -1) {
        const body = braceBody(css, css.indexOf('{', at));
        if (body.includes('.preview-toolbar')) found = body;
        at++;
    }
    assert.ok(found, 'a narrow-screen block styles the toolbar');
    return found;
}

/** The declarations of the last rule for `selector` in the phone block. */
function ruleIn(block, selector) {
    const re = new RegExp(`(?:^|\\})\\s*${selector.replace(/[.]/g, '\\.')}\\s*\\{([^}]*)\\}`, 'gm');
    const all = [...block.matchAll(re)];
    return all.length ? all[all.length - 1][1] : null;
}

test('on narrow screens the preview toolbar wraps instead of forcing one row', () => {
    const rule = ruleIn(phoneBlock(), '.preview-toolbar');
    assert.ok(rule, 'the phone block sets the toolbar');
    assert.match(rule, /flex-wrap:\s*wrap;/);
    assert.doesNotMatch(rule, /flex-wrap:\s*nowrap;/);
});

test('on narrow screens the tab strip scrolls in its own box, not the whole toolbar', () => {
    const rule = ruleIn(phoneBlock(), '.page-tabs');
    assert.ok(rule, 'the phone block sets the tab strip');
    assert.match(rule, /overflow-x:\s*auto;/);
    assert.match(rule, /max-width:\s*100%;/);
});

test('the zoom group is the tool cluster and wraps its own buttons on narrow screens', () => {
    const zoom = html.match(/<div class="[^"]*\btoolbar-tools\b[^"]*"[^>]*aria-label="Zoom"/);
    assert.ok(zoom, 'the zoom group carries the toolbar-tools class');
    const rule = ruleIn(phoneBlock(), '.toolbar-tools');
    assert.ok(rule, 'the phone block sets .toolbar-tools');
    assert.match(rule, /flex-wrap:\s*wrap;/);
    assert.match(rule, /justify-content:\s*center;/);
});

test('on narrow screens the wrapped toolbar row centres its zoom group', () => {
    const rule = ruleIn(phoneBlock(), '.preview-toolbar');
    assert.match(rule, /justify-content:\s*center;/);
});

test('on narrow screens the zoom group drops its divider when it wraps', () => {
    const rule = ruleIn(phoneBlock(), '.toolbar-tools');
    assert.match(rule, /border-left:\s*0;/);
});

test('DESIGN.md records the wrap rule for the sister apps', () => {
    assert.match(design, /\.toolbar-tools/);
    assert.match(design, /flex-wrap: wrap; justify-content: center; row-gap: 8px/);
    // DESIGN.md must describe the same CSS: the cluster's rule is centred.
    assert.match(css, /\.toolbar-tools \{\s*flex-wrap: wrap;\s*justify-content: center;\s*row-gap: 8px;/);
});
