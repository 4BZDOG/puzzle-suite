// =============================================================
// pdf/pdfDrawBlank.js — the blank working page.
//
// A worksheet page with no puzzle: ruled writing lines or a 5 mm grid, as one
// wide area or two columns. It carries the same head as the other activities
// (drawHeader, with the WORKING chip) and sits in the same set and footer
// count. The preview draws the same pitches in CSS (.blank-work in
// puzzle-suite.css), so screen and print agree.
// =============================================================

/** Writing-line pitch (mm): the same as the vocabulary page's ruled NOTES area. */
export const LINE_PITCH_MM = 10;
/** Grid square (mm): standard graph paper. */
export const GRID_PITCH_MM = 5;

export const BLANK_PATTERNS = ['lines', 'grid'];
export const BLANK_LAYOUTS  = ['full', 'two'];

const GUTTER     = 8;                 // the gap between two working columns
const WRITE_RULE = [140, 140, 140];   // visible when greyscale, lighter than the body ink
const GRID_RULE  = [175, 175, 175];
const DIVIDER    = [170, 170, 170];
const EPS        = 1e-6;

/**
 * Horizontal extents of the writing area: one full-width column, or two
 * columns either side of an 8 mm gutter.
 * @returns {Array<[number, number]>} [x0, x1] per column
 */
export function blankColumns(layout, left, right) {
    if (layout !== 'two') return [[left, right]];
    const colW = (right - left - GUTTER) / 2;
    return [
        [left, left + colW],
        [left + colW + GUTTER, right],
    ];
}

/**
 * Draw the writing area of a blank working page.
 * @param {object} doc   jsPDF document
 * @param {{x:number, y:number, w:number, h:number}} box  area below the head, above the footer
 * @param {{pattern?: 'lines'|'grid', layout?: 'full'|'two'}} opts
 */
export function drawBlankWorkArea(doc, box, { pattern = 'lines', layout = 'full' } = {}) {
    const left   = box.x;
    const right  = box.x + box.w;
    const top    = box.y;
    const bottom = box.y + box.h;
    const cols   = blankColumns(BLANK_LAYOUTS.includes(layout) ? layout : 'full', left, right);
    const useGrid = pattern === 'grid';
    const pitch   = useGrid ? GRID_PITCH_MM : LINE_PITCH_MM;

    doc.setLineDashPattern([], 0);

    if (useGrid) {
        // Whole squares only, so the grid ends on a complete row and column.
        const rows = Math.max(0, Math.floor((bottom - top) / pitch + EPS));
        doc.setDrawColor(...GRID_RULE);
        doc.setLineWidth(0.2);
        for (const [x0, x1] of cols) {
            const cells = Math.max(0, Math.floor((x1 - x0) / pitch + EPS));
            const xEnd  = x0 + cells * pitch;
            const yEnd  = top + rows * pitch;
            for (let i = 0; i <= cells; i++) {
                const x = x0 + i * pitch;
                doc.line(x, top, x, yEnd);
            }
            for (let j = 0; j <= rows; j++) {
                const y = top + j * pitch;
                doc.line(x0, y, xEnd, y);
            }
        }
    } else {
        // Ruled lines start one pitch below the head, so the first row has room to write.
        doc.setDrawColor(...WRITE_RULE);
        doc.setLineWidth(0.2);
        for (const [x0, x1] of cols) {
            for (let y = top + pitch; y <= bottom + EPS; y += pitch) {
                doc.line(x0, y, x1, y);
            }
        }
    }

    if (cols.length === 2) {
        const gutterX = cols[0][1] + GUTTER / 2;
        doc.setDrawColor(...DIVIDER);
        doc.setLineWidth(0.35);
        doc.line(gutterX, top, gutterX, bottom);
    }

    doc.setDrawColor(0, 0, 0);
    doc.setLineWidth(0.2);
}
