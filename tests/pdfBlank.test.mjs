// =============================================================
// tests/pdfBlank.test.mjs — the blank working page (pdf/pdfDrawBlank.js)
// =============================================================
// Records every line the drawer emits and checks the geometry the teacher will
// see: 10 mm ruled lines, a 5 mm grid of whole squares, two columns split by an
// 8 mm gutter with a centre rule, and nothing drawn outside the box.
//
//   npm run test:pdf
// =============================================================
import { jsPDF } from 'jspdf';
import { drawBlankWorkArea, blankColumns, LINE_PITCH_MM, GRID_PITCH_MM } from '../pdf/pdfDrawBlank.js';

let failed = 0;
const check = (name, cond, extra = '') => {
    if (!cond) failed++;
    console.log(`${cond ? 'ok  ' : 'FAIL'}  ${name}${extra ? `  — ${extra}` : ''}`);
};

// A4 sheet, 15 mm margins, content box below a 50 mm head and above a 10 mm footer.
const BOX = { x: 15, y: 50, w: 180, h: 222 };
const L = BOX.x, R = BOX.x + BOX.w, T = BOX.y, B = BOX.y + BOX.h;

function record() {
    const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
    const lines = [];
    const orig = doc.line.bind(doc);
    doc.line = (x1, y1, x2, y2, ...rest) => { lines.push({ x1, y1, x2, y2 }); return orig(x1, y1, x2, y2, ...rest); };
    return { doc, lines };
}
const horizontal = (ls) => ls.filter(l => Math.abs(l.y1 - l.y2) < 1e-9);
const vertical   = (ls) => ls.filter(l => Math.abs(l.x1 - l.x2) < 1e-9);
const uniq = (xs) => [...new Set(xs.map(v => +v.toFixed(3)))].sort((a, b) => a - b);
const near = (a, b, eps = 1e-6) => Math.abs(a - b) < eps;

check('pitches: writing lines 10 mm, grid 5 mm', LINE_PITCH_MM === 10 && GRID_PITCH_MM === 5);

{
    const { doc, lines } = record();
    drawBlankWorkArea(doc, BOX, { pattern: 'lines', layout: 'full' });
    const h = horizontal(lines);
    const ys = uniq(h.map(l => l.y1));
    const even = ys.every((y, i) => i === 0 || near(y - ys[i - 1], LINE_PITCH_MM));
    check('writing lines sit on a 10 mm pitch', ys.length > 10 && even, `${ys.length} rules`);
    check('the first rule is one pitch below the head', near(ys[0], T + LINE_PITCH_MM));
    check('the last rule stays inside the box', ys.at(-1) <= B + 1e-6);
    check('full-width lines span the box', h.every(l => near(l.x1, L) && near(l.x2, R)));
    check('the lines pattern draws no vertical rules', vertical(lines).length === 0);
}

{
    const { doc, lines } = record();
    drawBlankWorkArea(doc, BOX, { pattern: 'grid', layout: 'full' });
    const h = horizontal(lines), v = vertical(lines);
    const hy = uniq(h.map(l => l.y1)), vx = uniq(v.map(l => l.x1));
    const stepH = hy.every((y, i) => i === 0 || near(y - hy[i - 1], GRID_PITCH_MM));
    const stepV = vx.every((x, i) => i === 0 || near(x - vx[i - 1], GRID_PITCH_MM));
    check('grid squares are 5 mm both ways', stepH && stepV);
    check('the grid starts at the box corner', near(hy[0], T) && near(vx[0], L));
    const yEnd = Math.max(...v.map(l => l.y2));
    check('the grid ends on a complete row inside the box',
        yEnd <= B + 1e-6 && near((yEnd - T) / GRID_PITCH_MM, Math.round((yEnd - T) / GRID_PITCH_MM)));
}

{
    const [[a0, a1], [b0, b1]] = blankColumns('two', L, R);
    check('two columns share an 8 mm gutter and equal width',
        near(b0 - a1, 8) && near(a1 - a0, b1 - b0) && near(b1, R) && near(a0, L));

    const { doc, lines } = record();
    drawBlankWorkArea(doc, BOX, { pattern: 'lines', layout: 'two' });
    const h = horizontal(lines);
    check('every rule sits inside one of the two columns',
        h.every(l => (near(l.x1, a0) && near(l.x2, a1)) || (near(l.x1, b0) && near(l.x2, b1))));
    check('both columns are ruled', h.some(l => near(l.x1, a0)) && h.some(l => near(l.x1, b0)));
    const div = vertical(lines);
    check('one centre rule runs down the middle of the gutter',
        div.length === 1 && near(div[0].x1, a1 + 4) && near(div[0].y1, T) && near(div[0].y2, B));
}

check('an unknown layout falls back to one full-width area',
    JSON.stringify(blankColumns('nonsense', L, R)) === JSON.stringify([[L, R]]));

console.log(failed ? `\n${failed} failing blank-page check(s)` : '\nBlank working page checks passed');
process.exit(failed ? 1 : 0);
