// The shared terms page (static/legal/): it ships, names this site and is linked where Pro is offered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renderTerms } from '../static/legal/terms.js';
import settings from '../static/legal/settings.js';

const read = rel => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

test('the terms page renders for Puzzle Suite with placeholders for unknown details', () => {
    const page = renderTerms(settings);
    assert.equal(settings.siteName, 'Puzzle Suite');
    assert.match(page, /\[Refund rule to come\]/);
    assert.match(page, /Australian Consumer Law/);
});

test('the terms page stays out of search while unfinished and is linked from the app and guides', () => {
    assert.match(read('static/legal/terms.html'), /<meta name="robots" content="noindex">/);
    for (const f of ['puzzle-suite.html', 'static/word-search-maker.html', 'static/crossword-maker.html']) {
        assert.match(read(f), /href="legal\/terms.html"/);
    }
});
