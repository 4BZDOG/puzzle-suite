// Search and sharing setup: the <head> tags, the sitemap, the guide pages and
// the static files they point to. Guards against a tag going missing in an
// edit, the site address drifting between files, and the deploy not shipping a
// file the <head> links to. Ported from maths-suite's test/seo.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';

const read = rel => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const exists = rel => existsSync(new URL(`../${rel}`, import.meta.url));

const SITE = 'https://4bzdog.github.io/puzzle-suite/';
const APP = `${SITE}puzzle-suite.html`;

const html = read('puzzle-suite.html');
const head = html.slice(0, html.indexOf('</head>'));
const index = read('index.html');
const sitemap = read('static/sitemap.xml');
const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);

const metaIn = (h, attr, name) => {
    const m = h.match(new RegExp(`<meta ${attr}="${name}" content="([^"]*)"`));
    return m ? m[1] : null;
};
const decode = s => s.replace(/&amp;/g, '&');
const titleOf = h => decode(h.match(/<title>([^<]*)<\/title>/)[1]);
const canonicalOf = h => h.match(/<link rel="canonical" href="([^"]+)">/)[1];
const ldOf = h => JSON.parse(h.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);

// ---- The app page ------------------------------------------------------------

test('the app and the root are marked as Australian English', () => {
    assert.match(html, /<html lang="en-AU">/);
    assert.match(index, /<html lang="en-AU">/);
});

test('title and description are a useful length for search results', () => {
    const title = titleOf(head);
    assert.ok(title.length >= 30 && title.length <= 65, `title is ${title.length} chars: ${title}`);
    for (const word of [/Word Search/, /Crossword/, /Scramble/]) assert.match(title, word);
    const desc = metaIn(head, 'name', 'description');
    assert.ok(desc, 'missing meta description');
    assert.ok(desc.length >= 120 && desc.length <= 230, `description is ${desc.length} chars`);
    assert.match(desc, /answer keys/);
});

test('the app page and the root both point search engines at one address', () => {
    assert.equal(canonicalOf(head), APP);
    assert.equal(canonicalOf(index), APP);
    assert.equal(metaIn(head, 'property', 'og:url'), APP);
});

test('share tags are complete', () => {
    for (const p of ['og:type', 'og:title', 'og:description', 'og:image', 'og:image:alt', 'og:locale']) {
        assert.ok(metaIn(head, 'property', p), `missing ${p}`);
    }
    for (const n of ['twitter:card', 'twitter:title', 'twitter:description', 'twitter:image']) {
        assert.ok(metaIn(head, 'name', n), `missing ${n}`);
    }
    assert.equal(metaIn(head, 'name', 'twitter:card'), 'summary_large_image');
    assert.equal(metaIn(head, 'property', 'og:image'), `${SITE}og-image.png`);
});

test('the structured data parses and describes a free education web app', () => {
    const data = ldOf(head);
    assert.equal(data['@context'], 'https://schema.org');
    assert.equal(data['@type'], 'WebApplication');
    assert.equal(data.url, APP);
    assert.equal(data.applicationCategory, 'EducationalApplication');
    assert.equal(data.offers.price, '0');
    assert.equal(data.inLanguage, 'en-AU');
});

test('every local file the <head> links to is in static/ and the deploy ships static/', () => {
    const local = [...head.matchAll(/<link rel="(?:icon|apple-touch-icon|manifest)" href="([^"]+)"/g)].map(m => m[1]);
    assert.ok(local.length >= 4);
    for (const f of [...local, 'og-image.png', 'sitemap.xml']) {
        assert.ok(exists(`static/${f}`), `static/${f} is missing`);
    }
    assert.match(read('.github/workflows/deploy.yml'), /cp -R static\/\. dist\//);
});

test('the share image is a 1200 x 630 PNG', () => {
    const buf = readFileSync(new URL('../static/og-image.png', import.meta.url));
    assert.equal(buf.toString('latin1', 1, 4), 'PNG');
    assert.equal(buf.readUInt32BE(16), 1200);
    assert.equal(buf.readUInt32BE(20), 630);
});

test('the web app manifest parses and its icons exist', () => {
    const mf = JSON.parse(read('static/site.webmanifest'));
    assert.equal(mf.short_name, 'Puzzle Suite');
    for (const icon of mf.icons) assert.ok(exists(`static/${icon.src}`), icon.src);
});

// ---- The guide pages ------------------------------------------------------------

const GUIDES = readdirSync(new URL('../static/', import.meta.url)).filter(f => f.endsWith('.html')).sort();

test('there is a guide page for the set and for each puzzle type', () => {
    assert.deepEqual(GUIDES, ['crossword-maker.html', 'vocabulary-puzzle-worksheets.html',
        'word-scramble-maker.html', 'word-search-maker.html']);
});

for (const file of GUIDES) {
    const page = read(`static/${file}`);
    const h = page.slice(0, page.indexOf('</head>'));
    const url = `${SITE}${file}`;

    test(`${file}: its own title, description, canonical address and share tags`, () => {
        const title = titleOf(h);
        assert.ok(title.length >= 30 && title.length <= 65, `title is ${title.length} chars`);
        const desc = metaIn(h, 'name', 'description');
        assert.ok(desc.length >= 120 && desc.length <= 230, `description is ${desc.length} chars`);
        assert.equal(canonicalOf(h), url);
        assert.equal(metaIn(h, 'property', 'og:url'), url);
        assert.equal(metaIn(h, 'property', 'og:image'), `${SITE}og-image.png`);
        assert.match(page, /<html lang="en-AU">/);
        const data = ldOf(h);
        assert.equal(data.url, url);
        assert.equal(data.mainEntity.url, APP);
    });

    test(`${file}: one h1, links to the app and to every other guide page, and is in the sitemap`, () => {
        assert.equal((page.match(/<h1[\s>]/g) || []).length, 1);
        assert.match(page, /href="puzzle-suite.html"/);
        for (const other of GUIDES.filter(g => g !== file)) {
            assert.ok(page.includes(`href="${other}"`), `${file} does not link to ${other}`);
        }
        assert.ok(locs.includes(url), `${url} is not in the sitemap`);
        assert.match(page, /href="guide.css"/);
    });
}

test('no two pages share a title or description', () => {
    const heads = [head, ...GUIDES.map(f => read(`static/${f}`))];
    const titles = heads.map(titleOf);
    const descs = heads.map(h => metaIn(h, 'name', 'description'));
    assert.equal(new Set(titles).size, titles.length);
    assert.equal(new Set(descs).size, descs.length);
});

// ---- One site address everywhere ------------------------------------------------

test('every absolute address on this site uses the one site base', () => {
    const files = [head, index, sitemap, ...GUIDES.map(f => read(`static/${f}`))];
    const urls = files.flatMap(s => [...s.matchAll(/https:\/\/4bzdog\.github\.io[^"<\s]*/g)].map(m => m[0]));
    assert.ok(urls.length > 20);
    // The footer link to the home site is the one address outside the app.
    for (const u of urls) assert.ok(u.startsWith(SITE) || u === 'https://4bzdog.github.io/', `${u} is not under ${SITE}`);
});

test('the sitemap lists the app page and only pages that ship', () => {
    assert.ok(locs.includes(APP));
    const shipped = new Set([...readdirSync(new URL('../static/', import.meta.url)), 'puzzle-suite.html', 'index.html']);
    for (const loc of locs) {
        assert.ok(loc.startsWith(SITE), loc);
        assert.ok(shipped.has(loc.slice(SITE.length)), `${loc} is not a page the deploy ships`);
    }
});

test('the app links to the guide when JavaScript is off', () => {
    assert.match(html, /<noscript>[\s\S]*href="vocabulary-puzzle-worksheets.html"[\s\S]*<\/noscript>/);
});
