// =============================================================
// pdf/pdfHelpers.js — Shared helpers used by all PDF draw modules
// =============================================================
import { drawIcon } from './pdfIcons.js';
// These functions are called with a bound `ctx` object that
// carries { doc, PAGE_WIDTH, PAGE_HEIGHT, MARGIN, scale,
//           mmToPt, pdfFont, wmImg, drawWatermark }

// -------------------------------------------------------------
// Shared palette — one accent language across every page so that
// "this is the worked example" always looks the same to a student.
// -------------------------------------------------------------
export const PALETTE = {
    print:      [17, 17, 17],    // #111 — sheet ink for headings, rules and pills (sudoku-print style)
    printMuted: [85, 85, 85],    // #555 — secondary sheet text, 7.5:1 on white
    ink:        [15, 23, 42],    // primary text
    body:       [51, 65, 85],    // secondary/body text
    muted:      [100, 116, 139], // labels, captions
    rule:       [203, 213, 225], // hairline rules
    band:       [248, 250, 252], // zebra banding
    example:    [29, 78, 216],   // the single example accent (blue)
    exampleBg:  [219, 234, 254],
    key:        [220, 20, 60],   // teacher-key accent (crimson)
    keyBg:      [254, 226, 226],
};

// -------------------------------------------------------------
// Font-style safety
// -------------------------------------------------------------
// Custom fonts are registered by pdfFonts.js in `normal` and `bold`
// only. Asking jsPDF for a style a font does not have makes it fall
// back to *Times* — which is why an Inter title used to sit above a
// Times-italic subtitle. resolveStyle() keeps us inside the family.
const _styleCache = new Map();

export function hasFontStyle(doc, font, style) {
    const cacheKey = `${font}|${style}`;
    if (_styleCache.has(cacheKey)) return _styleCache.get(cacheKey);
    let ok = false;
    try {
        const list = doc.getFontList() || {};
        const styles = list[font] || list[String(font).toLowerCase()] || [];
        ok = styles.indexOf(style) !== -1;
    } catch (_) { ok = false; }
    _styleCache.set(cacheKey, ok);
    return ok;
}

/** Best available style within `font` for the requested one. */
export function resolveStyle(doc, font, wanted) {
    if (hasFontStyle(doc, font, wanted)) return wanted;
    const fallbacks = {
        bolditalic: ['bold', 'italic', 'normal'],
        italic:     ['normal', 'bold'],
        bold:       ['normal'],
        normal:     ['normal'],
    };
    for (const f of (fallbacks[wanted] || ['normal'])) {
        if (hasFontStyle(doc, font, f)) return f;
    }
    return 'normal';
}

/** setFont() that never silently escapes the chosen family. */
export function setFontSafe(doc, font, style) {
    doc.setFont(font, resolveStyle(doc, font, style));
}

// -------------------------------------------------------------
// Vector primitives shared by puzzle + key renderers
// -------------------------------------------------------------

/**
 * Stadium ("capsule") outline running from the centre of one cell to
 * the centre of another — used to ring a word in a word-search grid.
 * Built as a real polygon so it can be stroked without painting over
 * grid lines or letters.
 *
 * @param {Object} doc
 * @param {number} x1,y1 - centre of the first cell (mm)
 * @param {number} x2,y2 - centre of the last cell (mm)
 * @param {number} r     - capsule radius (mm)
 * @param {Object} opts  - { stroke:[r,g,b], fill:[r,g,b]|null, lineWidth }
 */
export function drawCapsule(doc, x1, y1, x2, y2, r, { stroke = PALETTE.key, fill = null, lineWidth = 0.5 } = {}) {
    const theta = Math.atan2(y2 - y1, x2 - x1);
    const STEPS = 10;
    const pts = [];
    // Arc around the far end, then back around the near end.
    for (let i = 0; i <= STEPS; i++) {
        const a = theta - Math.PI / 2 + (Math.PI * i) / STEPS;
        pts.push([x2 + r * Math.cos(a), y2 + r * Math.sin(a)]);
    }
    for (let i = 0; i <= STEPS; i++) {
        const a = theta + Math.PI / 2 + (Math.PI * i) / STEPS;
        pts.push([x1 + r * Math.cos(a), y1 + r * Math.sin(a)]);
    }
    const deltas = [];
    for (let i = 1; i < pts.length; i++) {
        deltas.push([pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]]);
    }
    if (fill) doc.setFillColor(...fill);
    doc.setDrawColor(...stroke);
    doc.setLineWidth(lineWidth);
    doc.lines(deltas, pts[0][0], pts[0][1], [1, 1], fill ? 'FD' : 'S', true);
}

/**
 * The one and only "this row is the worked example" marker.
 * A small filled pill reading EXAMPLE, drawn at (x, y) where y is the
 * text baseline of the row it annotates.
 *
 * @returns {number} width consumed in mm (0 if it could not be drawn)
 */
export function drawExamplePill(doc, x, y, { pScale = 1, pdfFont = 'helvetica', align = 'left', label = 'EXAMPLE' } = {}) {
    const fs = Math.max(5.5, 6.5 * pScale);
    setFontSafe(doc, pdfFont, 'bold');
    doc.setFontSize(fs);
    const textW = doc.getTextWidth(label);
    const padX = 1.6, h = fs * 0.48 + 1.2;
    const w = textW + padX * 2;
    const bx = align === 'right' ? x - w : x;
    const by = y - h + 0.9;
    doc.setFillColor(...PALETTE.exampleBg);
    doc.setDrawColor(...PALETTE.example);
    doc.setLineWidth(0.2);
    doc.roundedRect(bx, by, w, h, h / 2, h / 2, 'FD');
    doc.setTextColor(...PALETTE.example);
    doc.text(label, bx + padX, y - 0.4);
    return w;
}

/** Width the EXAMPLE pill will occupy, so callers can reserve room for it. */
export function examplePillWidth(doc, { pScale = 1, pdfFont = 'helvetica', label = 'EXAMPLE' } = {}) {
    const fs = Math.max(5.5, 6.5 * pScale);
    setFontSafe(doc, pdfFont, 'bold');
    doc.setFontSize(fs);
    return doc.getTextWidth(label) + 3.2;
}

/**
 * Where the EXAMPLE pill can sit without landing on the text it annotates.
 *
 * Callers reserve `examplePillWidth()` when they wrap, which normally leaves
 * room at the end of the last line. When it does not — a long unbroken word,
 * or a row that also echoes its term — the pill drops onto a line of its own
 * rather than being clamped back over the words, which is what produced
 * "mathemat[EXAMPLE]ene Descartes".
 *
 * @param {number} boxX,boxW    - the text column the pill must stay inside
 * @param {number} textEndX     - right edge of the last line of text
 * @param {number} baselineY    - baseline of that last line
 * @param {number} lineH        - one line of leading, for the fallback
 * @returns {{x:number, y:number, ownLine:boolean, w:number}}
 */
export function placeExamplePill(doc, {
    boxX, boxW, textEndX, baselineY, lineH,
    pScale = 1, pdfFont = 'helvetica', gap = 2,
} = {}) {
    const w = examplePillWidth(doc, { pScale, pdfFont });
    const inlineX = textEndX + gap;
    if (inlineX + w <= boxX + boxW + 0.01) {
        return { x: inlineX, y: baselineY, ownLine: false, w };
    }
    return { x: boxX, y: baselineY + lineH, ownLine: true, w };
}

/** Dotted leader between two x positions — ties a term to its answer. */
export function drawLeader(doc, x1, x2, y, { color = [150, 150, 150], lineWidth = 0.25 } = {}) {
    if (x2 - x1 < 2) return;
    doc.setDrawColor(...color);
    doc.setLineWidth(lineWidth);
    doc.setLineDashPattern([0.6, 1.1], 0);
    doc.line(x1, y, x2, y);
    doc.setLineDashPattern([], 0);
}

/**
 * Ruled writing area — what the layout engine does with space it cannot
 * fill by growing type. A short word list leaves half a sheet blank;
 * turning that into lined space for working out is more useful to a
 * class than 30pt vocabulary.
 *
 * @returns {boolean} whether anything was drawn
 */
export function drawRuledArea(doc, x, y, w, h, { pScale = 1, pdfFont = 'helvetica', label = 'NOTES', lineGap = 10 } = {}) {
    const gap = lineGap * pScale;
    if (h < gap * 2.5) return false;

    setFontSafe(doc, pdfFont, 'bold');
    doc.setFontSize(Math.max(7, 8 * pScale));
    doc.setTextColor(...PALETTE.muted);
    doc.setCharSpace(0.4);
    doc.text(label, x, y);
    doc.setCharSpace(0);

    doc.setDrawColor(...PALETTE.rule);
    doc.setLineWidth(0.2);
    let ly = y + gap * 0.6;
    while (ly <= y + h - gap * 0.4) {
        doc.line(x, ly, x + w, ly);
        ly += gap;
    }
    return true;
}

/**
 * Page-budgeting helper: given the natural height of a block and the
 * height available, return the scale factor to apply (never above
 * `max`) plus the vertical offset that centres any leftover space.
 * Keeps short worksheets from dumping 35% whitespace at the bottom.
 */
export function fitBlock(naturalH, availH, { min = 0.72, max = 1.6 } = {}) {
    if (!(naturalH > 0) || !(availH > 0)) return { k: 1, offset: 0 };
    let k = availH / naturalH;
    k = Math.max(min, Math.min(max, k));
    const used = naturalH * k;
    return { k, offset: Math.max(0, (availH - used) / 2) };
}

// =============================================================
// Context
// =============================================================

/**
 * Build a context object passed to all draw functions.
 * This avoids passing 10+ arguments to every drawer.
 */
export function buildCtx(doc, pdfFont, wmImg, scale, { PAGE_WIDTH, PAGE_HEIGHT, MARGIN }, settings = {}) {
    const mmToPt = mm => mm * 2.83465;

    const drawWatermark = () => {
        if (!wmImg) return;
        const opac = settings.wmOpacity !== undefined
            ? settings.wmOpacity
            : (parseFloat(document.documentElement.style.getPropertyValue('--wm-opacity')) || 0.15);
        doc.setGState(new doc.GState({ opacity: opac }));
        const imgRatio = wmImg.width / wmImg.height;
        let w = 150, h = w / imgRatio;
        if (h > 200) { h = 200; w = h * imgRatio; }
        doc.addImage(wmImg, 'PNG', (PAGE_WIDTH - w) / 2, (PAGE_HEIGHT - h) / 2, w, h);
        doc.setGState(new doc.GState({ opacity: 1 }));
    };

    return {
        doc, PAGE_WIDTH, PAGE_HEIGHT, MARGIN, scale, mmToPt, pdfFont, wmImg, drawWatermark,
        notesConfig: settings.notesConfig || { showTerm: true, showDef: true },
        wsInternalGrid: settings.wsInternalGrid || false,
        titleScale: settings.titleScale || 1,
        showExample: settings.showExample || false,
        // Difficulty scaffolding toggles
        showLetterCount: settings.showLetterCount !== false,
        cwShowBank: settings.cwShowBank || false,
        scrShowBank: settings.scrShowBank !== false,
        title: settings.title || '',
    };
}

// =============================================================
// Emoji helpers
// =============================================================

/** Returns true if the string contains any emoji characters. */
function hasEmoji(str) {
    return /\p{Emoji_Presentation}|\p{Extended_Pictographic}/u.test(str);
}

const _imgCache = new Map();

/**
 * Render text (with emoji) to a PNG via HTML canvas.
 * Returns { url, widthMm, heightMm } where the bottom edge of the
 * returned image aligns with the typographic baseline.
 */
function textToImgPDF(text, { fontSizePt, bold = false, italic = false, color = [0, 0, 0] }) {
    const cacheKey = `${text}|${fontSizePt}|${bold}|${italic}|${color.join(',')}`;
    if (_imgCache.has(cacheKey)) return _imgCache.get(cacheKey);
    try {
        const SCALE = 3;           // 3× canvas resolution for sharpness
        const ptToPx = 96 / 72;   // 1 pt = 1.333 px at 96 dpi
        const pxSize = fontSizePt * ptToPx * SCALE;
        const lineH = Math.ceil(pxSize * 1.4);

        const canvas = document.createElement('canvas');
        canvas.width = 3000;
        canvas.height = lineH;
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;

        const weight = bold ? 'bold' : 'normal';
        const style  = italic ? 'italic' : 'normal';
        ctx.font = `${style} ${weight} ${pxSize}px system-ui, -apple-system, sans-serif`;
        ctx.fillStyle = `rgb(${color.join(',')})`;
        ctx.textBaseline = 'bottom';
        ctx.fillText(text, 0, lineH);

        const w = Math.min(Math.ceil(ctx.measureText(text).width) + 4, 3000);

        // Crop to actual text width
        const crop = document.createElement('canvas');
        crop.width = w;
        crop.height = lineH;
        crop.getContext('2d').drawImage(canvas, 0, 0);

        const mmPerPx = 25.4 / (96 * SCALE);
        const out = {
            url: crop.toDataURL('image/png'),
            widthMm: w * mmPerPx,
            heightMm: lineH * mmPerPx,
        };
        _imgCache.set(cacheKey, out);
        return out;
    } catch (_) {
        return null;
    }
}

/**
 * Width in mm that drawText() will occupy — emoji aware.
 */
export function measureTextMm(doc, text, { fontSizePt, bold = false, italic = false, pdfFont = 'helvetica' }) {
    if (!text) return 0;
    if (hasEmoji(text)) {
        const img = textToImgPDF(text, { fontSizePt, bold, italic, color: [0, 0, 0] });
        if (img) return img.widthMm;
    }
    setFontSafe(doc, pdfFont, italic ? (bold ? 'bolditalic' : 'italic') : (bold ? 'bold' : 'normal'));
    doc.setFontSize(fontSizePt);
    return doc.getTextWidth(text);
}

/**
 * Draw text at (x, y) where y is the baseline.
 * Falls back to canvas image if text contains emoji.
 * @returns {number} width drawn, in mm
 */
function drawText(doc, text, x, y, { fontSizePt, bold = false, italic = false, color = [0, 0, 0], pdfFont = 'helvetica', align = 'left' }) {
    if (!text) return 0;

    if (hasEmoji(text)) {
        const img = textToImgPDF(text, { fontSizePt, bold, italic, color });
        if (img) {
            const imgX = align === 'right' ? x - img.widthMm : x;
            // Position image so its bottom edge (= canvas textBaseline 'bottom') aligns with PDF baseline y
            doc.addImage(img.url, 'PNG', imgX, y - img.heightMm, img.widthMm, img.heightMm);
            return img.widthMm;
        }
        // Canvas unavailable — strip emoji and fall through to doc.text
        text = text.replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}]️?⃣?(‍[\p{Emoji_Presentation}\p{Extended_Pictographic}]️?)*\s*/gu, '').trim();
        if (!text) return 0;
    }
    {
        // resolveStyle keeps us inside the selected family instead of
        // letting jsPDF silently substitute Times for a missing italic.
        setFontSafe(doc, pdfFont, italic ? (bold ? 'bolditalic' : 'italic') : (bold ? 'bold' : 'normal'));
        doc.setFontSize(fontSizePt);
        doc.setTextColor(...color);
        doc.text(text, x, y, { align });
        return doc.getTextWidth(text);
    }
}

export { drawText };

// =============================================================
// Display voice — the Band 6 house title: bold capitals, slanted 12°
// =============================================================
// The embedded fonts have no italic face, so the slant is a shear of the text
// matrix (what a PDF producer does for a synthetic italic). The shear acts in
// PDF space, where y runs up from the foot of the page, so the matrix also
// carries the translation that cancels it at the baseline: the glyphs keep the
// x the caller asked for, and so does anything that measures the run.
const DISPLAY_SHEAR = Math.tan((12 * Math.PI) / 180);
const DISPLAY_TRACK = 0.02;                 // letter-spacing, em
const MM_PER_PT = 25.4 / 72;

/** Width (mm) of a display line, letter-spacing and the slant's lean included. */
export function measureDisplay(doc, text, fontSizePt, pdfFont = 'helvetica') {
    const up = String(text || '').toUpperCase();
    if (!up) return 0;
    setFontSafe(doc, pdfFont, 'bold');
    doc.setFontSize(fontSizePt);
    const track = fontSizePt * MM_PER_PT * DISPLAY_TRACK;
    return doc.getTextWidth(up) + Math.max(0, up.length - 1) * track
        + DISPLAY_SHEAR * fontSizePt * MM_PER_PT * 0.72;
}

/**
 * Draw one line in the display voice. `align: 'right'` pulls the run in by
 * the slant's lean so the cap tops stay inside the margin. A title with emoji
 * falls back to drawText() (upright) — the canvas route cannot be sheared.
 */
export function drawDisplayLine(doc, text, x, y, { fontSizePt, color = PALETTE.print, pdfFont = 'helvetica', align = 'left' } = {}) {
    const up = String(text || '').toUpperCase();
    if (!up) return 0;
    if (hasEmoji(up)) {
        drawText(doc, up, x, y, { fontSizePt, bold: true, color, pdfFont, align });
        return measureTextMm(doc, up, { fontSizePt, bold: true, pdfFont });
    }
    const w = measureDisplay(doc, up, fontSizePt, pdfFont);
    const left = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
    setFontSafe(doc, pdfFont, 'bold');
    doc.setFontSize(fontSizePt);
    doc.setTextColor(...color);
    const charSpace = fontSizePt * MM_PER_PT * DISPLAY_TRACK;
    const canShear = typeof doc.saveGraphicsState === 'function'
        && typeof doc.setCurrentTransformationMatrix === 'function'
        && typeof doc.Matrix === 'function';
    if (!canShear) { doc.text(up, left, y, { charSpace }); return w; }
    const k = doc.internal.scaleFactor;                       // pt per user unit
    const yPdf = (doc.internal.pageSize.getHeight() - y) * k; // baseline, PDF space
    doc.saveGraphicsState();
    try {
        doc.setCurrentTransformationMatrix(new doc.Matrix(1, 0, DISPLAY_SHEAR, 1, -DISPLAY_SHEAR * yPdf, 0));
        doc.text(up, left, y, { charSpace });
    } finally {
        doc.restoreGraphicsState();
    }
    return w;
}

/**
 * Activity pill in the sudoku-print voice: black capitals in an outlined
 * capsule (solid black for the teacher key), so it prints crisp on a greyscale
 * laser instead of as a muddy colour block. `y` is the text baseline.
 * Returns the pill's width.
 */
export function drawPill(doc, label, x, y, { fontSizePt, pdfFont = 'helvetica', solid = false } = {}) {
    const textW = measureTextMm(doc, label, { fontSizePt, bold: true, pdfFont });
    const padX = 2.2, h = fontSizePt * 0.52 + 2.2;
    const w = textW + padX * 2;
    const top = y - h + 1.4;
    doc.setLineDashPattern([], 0);
    doc.setDrawColor(...PALETTE.print);
    doc.setLineWidth(0.4);
    if (solid) {
        doc.setFillColor(...PALETTE.print);
        doc.roundedRect(x, top, w, h, h / 2, h / 2, 'FD');
    } else {
        doc.roundedRect(x, top, w, h, h / 2, h / 2, 'S');
    }
    drawText(doc, label, x + padX, y, {
        fontSizePt, bold: true, color: solid ? [255, 255, 255] : PALETTE.print, pdfFont,
    });
    return w;
}

// =============================================================
// Page header / footer
// =============================================================

/**
 * A row of labelled rules — "NAME: ______  DATE: ______  CLASS: ______".
 *
 * Each field gets an equal share of the row and its rule runs from just after
 * its own label to the end of that share, so the underlines are the same
 * length whatever the labels are. Rules, not underscore characters, so they
 * stay flush at any type size.
 */
function _formRow(ctx, labels, x, width, y, pScale) {
    const { doc, pdfFont } = ctx;
    const GAP = 6;
    const cell = (width - GAP * (labels.length - 1)) / labels.length;
    setFontSafe(doc, pdfFont, 'bold');
    doc.setFontSize(9.5 * pScale);
    // Every rule starts the same distance into its cell, measured from the
    // widest label, so all three come out exactly the same length. Starting
    // each rule straight after its own label is what left NAME and DATE
    // sitting above visibly different underlines.
    const labelColW = labels.reduce((m, l) => Math.max(m, doc.getTextWidth(l)), 0) + 2.5;
    labels.forEach((label, i) => {
        const lx = x + i * (cell + GAP);
        setFontSafe(doc, pdfFont, 'bold');
        doc.setFontSize(9.5 * pScale);
        doc.setTextColor(...PALETTE.printMuted);
        doc.text(label, lx, y);
        doc.setDrawColor(120);          // write-in rule that survives a greyscale laser
        doc.setLineWidth(0.3);
        doc.line(lx + labelColW, y + 1, lx + cell, y + 1);
    });
}

/**
 * Draw the standard page header.
 *
 * Every page uses the same two-tier grid, so nothing jumps position when a
 * student turns the sheet over:
 *
 *   LINEAR RELATIONSHIPS                                   SET 3
 *   Year 8 Mathematics — Unit 4
 *   ────────────────────────────────────────────────────────────
 *   NAME: ________  DATE: ________  CLASS: ________
 *   [CROSSWORD] Use the clues to fill in the grid.
 *
 * Sheet one of a set carries all three fields; the rest of the packet gets a
 * single full-width NAME rule (a student fills the block in once per packet),
 * and the answer key gets a bold accent banner instead.
 *
 * Typography is deliberately single-family: the title, subtitle and
 * instruction all resolve through resolveStyle() so a custom font with no
 * italic face can no longer drag the subtitle into Times.
 *
 * @param {Object} opts - { label, accent, icon, firstOfSet }
 * @returns {number} Y position where content should start (below header)
 */
export function drawHeader(ctx, fullTitle, subText, instructions, isKey, setIndicator = '', pScale, opts = {}) {
    const { doc, PAGE_WIDTH, MARGIN, scale, pdfFont } = ctx;
    pScale = pScale || scale;
    const titleScale = ctx.titleScale || 1;
    const accent = opts.accent || PALETTE.ink;
    const firstOfSet = opts.firstOfSet !== false;
    const slim = !isKey && !firstOfSet;
    const contentW = PAGE_WIDTH - 2 * MARGIN;
    const endX = PAGE_WIDTH - MARGIN;

    // The set badge sits at the far right of the title line on EVERY page,
    // including the key — it used to hide in the top margin on some pages and
    // inside the NAME row on others, so the eye lost it when turning over.
    // One banner only. The key used to print TEACHER ANSWER KEY at the top
    // right AND again below the rule; the set now rides with it so the
    // teacher can see at a glance which set a key belongs to.
    const badge = isKey
        ? (setIndicator ? `TEACHER ANSWER KEY — ${setIndicator.toUpperCase()}` : 'TEACHER ANSWER KEY')
        : setIndicator;
    const badgeFs = isKey ? 11 * pScale : 9 * pScale;
    let badgeW = 0;
    if (badge) {
        badgeW = measureTextMm(doc, badge, { fontSizePt: badgeFs, bold: true, pdfFont }) + 5;
    }
    const headW = Math.max(40, contentW - badgeW);

    const fitPt = (text, startPt, minPt, bold) => {
        const w = measureTextMm(doc, text, { fontSizePt: startPt, bold, pdfFont });
        if (w <= headW || w <= 0) return startPt;
        return Math.max(minPt, startPt * (headW / w));
    };
    // The title is measured in the display voice it is drawn in.
    const fitDisplayPt = (text, startPt, minPt) => {
        const w = measureDisplay(doc, text, startPt, pdfFont);
        if (w <= headW || w <= 0) return startPt;
        return Math.max(minPt, startPt * (headW / w) * 0.99);
    };

    // ---- Tier 1: title, subtitle, set badge ----
    // The title takes the Band 6 display voice — bold capitals, slanted 12° —
    // in black ink; everything else on the head is black or #555, so the
    // sheet prints crisp on a greyscale laser.
    const titleY = MARGIN + (slim ? 6 : 9) * pScale;
    const titleText = fullTitle.toUpperCase();
    drawDisplayLine(doc, titleText, MARGIN, titleY, {
        fontSizePt: fitDisplayPt(titleText, (slim ? 13 : 26) * pScale * titleScale, (slim ? 9 : 13) * pScale),
        color: PALETTE.print,
        pdfFont,
    });
    if (badge) {
        setFontSafe(doc, pdfFont, 'bold');
        doc.setFontSize(badgeFs);
        doc.setTextColor(...(isKey ? PALETTE.key : PALETTE.print));
        doc.text(badge, endX, titleY, { align: 'right' });
    }

    // The running header drops the subtitle: it is already on sheet one.
    if (!slim) {
        doc.setCharSpace(0.25);
        drawText(doc, subText, MARGIN, MARGIN + 15 * pScale, {
            fontSizePt: fitPt(subText, 10.5 * pScale * titleScale, 7.5 * pScale, false),
            color: PALETTE.printMuted,
            pdfFont,
        });
        doc.setCharSpace(0);
    }

    // ---- Divider: a 1.5 pt black rule under the full head, lighter when slim ----
    const dividerY = MARGIN + (slim ? 10 : 19) * pScale;
    doc.setDrawColor(...PALETTE.print);
    doc.setLineWidth(slim ? 0.3 : 0.53);
    doc.line(MARGIN, dividerY, endX, dividerY);

    // ---- Tier 2: the student input row, below the rule on every page ----
    const formY = dividerY + 7 * pScale;
    if (isKey) {
        // Nothing here: the key's banner is the badge on the title line, and
        // the chip below already reads "ANSWER KEY · Solutions for every
        // activity in this set."
    } else if (slim) {
        _formRow(ctx, ['NAME:'], MARGIN, contentW, formY, pScale);
    } else {
        _formRow(ctx, ['NAME:', 'DATE:', 'CLASS:'], MARGIN, contentW, formY, pScale);
    }

    // ---- Activity chip + instruction ----
    const instrY = formY + (isKey ? 2 : 9) * pScale;
    let textX = MARGIN;
    if (opts.label) {
        // Outlined black pill (solid on the teacher key) instead of a filled
        // colour chip: the label carries the identity, not the hue.
        const chipFs = Math.max(6.5, 8 * pScale);
        const chipW = drawPill(doc, opts.label, MARGIN, instrY, { fontSizePt: chipFs, pdfFont, solid: isKey });
        textX = MARGIN + chipW + 3;
    }
    // A vector icon instead of a system emoji: sharp at any print resolution.
    // It keeps the activity's (700-shade) accent: a small mark, not lettering.
    if (opts.icon) {
        const iconSize = 3.6 * pScale;
        const drawn = drawIcon(doc, opts.icon, textX, instrY, iconSize, accent);
        if (drawn) textX += drawn + 1.8;
    }
    drawText(doc, instructions, textX, instrY, {
        fontSizePt: 9.5 * pScale,
        color: PALETTE.printMuted,
        pdfFont,
    });

    return instrY + 9 * pScale;
}

/**
 * The back of a duplex sheet that would otherwise carry the next student's
 * first page (or a teacher key). Deliberately almost empty, and deliberately
 * labelled: a silently blank sheet reads as a printer fault.
 */
export function drawBlankFiller(ctx, pScale) {
    const { doc, PAGE_WIDTH, PAGE_HEIGHT, pdfFont } = ctx;
    setFontSafe(doc, pdfFont, 'normal');
    doc.setFontSize(Math.max(7, 8 * (pScale || 1)));
    doc.setTextColor(...PALETTE.muted);   // was 1.5:1 — the label must actually print
    doc.text('This page is intentionally blank.', PAGE_WIDTH / 2, PAGE_HEIGHT / 2,
        { align: 'center' });
    doc.setTextColor(...PALETTE.ink);
}

/**
 * Front of a set-separator sheet. It is deliberately almost blank: a teacher
 * printing a stack back to back needs a sheet that is obviously not student
 * work, but the page should still cost almost no toner and carry nothing a
 * student could mistake for an activity. One small caption near the foot says
 * which set it closes, so a stack can be split without leafing through it.
 * The reverse side is left completely empty by the caller.
 */
export function drawSeparatorPage(ctx, setLabel, ofTotal, pScale) {
    const { doc, PAGE_WIDTH, PAGE_HEIGHT, MARGIN, pdfFont } = ctx;
    setFontSafe(doc, pdfFont, 'normal');
    doc.setFontSize(Math.max(6, 7 * (pScale || 1)));
    doc.setTextColor(...PALETTE.muted);
    const txt = ofTotal > 1
        ? `END OF ${setLabel.toUpperCase()}  \u00B7  ${ofTotal} SETS IN THIS PRINT`
        : `END OF ${setLabel.toUpperCase()}`;
    doc.text(txt, PAGE_WIDTH / 2, PAGE_HEIGHT - MARGIN + 6, { align: 'center' });
    doc.setTextColor(...PALETTE.ink);
}

/**
 * Thin running footer — lets a teacher collate a printed class set.
 *
 * Pagination is per set, not per document. A teacher printing 25 sets used
 * to hand the tenth student sheets numbered "Page 37" to "Page 40"; the
 * numbers now restart with every set, so a packet reads "Set 10 — Page 1 of
 * 4" and a student can tell at a glance whether their packet is complete.
 *
 * @param {Object} opts - { right, setLabel, pageInSet, pagesInSet }
 */
export function drawFooter(ctx, pScale, {
    right = '', setLabel = '', pageInSet = 0, pagesInSet = 0, pageText = '',
} = {}) {
    const { doc, PAGE_WIDTH, PAGE_HEIGHT, MARGIN, pdfFont, title } = ctx;
    const y = PAGE_HEIGHT - MARGIN + 6;
    doc.setDrawColor(...PALETTE.rule);
    doc.setLineWidth(0.2);
    doc.line(MARGIN, y - 3.5, PAGE_WIDTH - MARGIN, y - 3.5);
    const footPt = Math.max(6, 7 * (pScale || 1));
    if (title) drawDisplayLine(doc, String(title), MARGIN, y, { fontSizePt: footPt * 0.92, color: PALETTE.printMuted, pdfFont });
    setFontSafe(doc, pdfFont, 'normal');
    doc.setFontSize(footPt);
    doc.setTextColor(...PALETTE.printMuted);

    let pageNo = '';
    if (pageText) {
        // An appendix page belongs to no student packet, so it names itself.
        pageNo = pageText;
    } else if (pageInSet > 0 && pagesInSet > 0) {
        pageNo = `Page ${pageInSet} of ${pagesInSet}`;
        if (setLabel) pageNo = `${setLabel} — ${pageNo}`;
    } else {
        // No set context supplied (a one-off page): fall back to the sheet
        // number, which is at least honest about being document-wide.
        try { pageNo = `Page ${doc.internal.getNumberOfPages()}`; } catch (_) { }
    }
    const rightText = [right, pageNo].filter(Boolean).join('  ·  ');
    if (rightText) doc.text(rightText, PAGE_WIDTH - MARGIN, y, { align: 'right' });
}
