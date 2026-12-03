// =============================================================
// ui/zoom.js — Preview zoom controls
// =============================================================
// A CSS transform does not change an element's layout box, so a zoomed sheet
// used to clip on the left (zoom > 1) or leave a screenful of dead scroll
// (zoom < 1). applyZoom() scales the sheet and then gives it matching margins
// so the scroll area is the size of what you can see.
import { state, setZoom } from '../core/state.js';
import { saveState } from '../core/storage.js';

const MIN = 0.25, MAX = 2;
// true → show the whole sheet. Fit mode never writes state.currentZoom, so only
// a zoom the user chose with +/- (or 100 %) is ever saved: a whole-page zoom used
// to be persisted as the preferred zoom by the next unrelated settings save.
let fitMode = false;

const effective = () => (fitMode ? fitZoom() : state.currentZoom);

export function applyZoom() {
    const z = effective();
    document.querySelectorAll('.page').forEach(p => {
        p.style.transform = `scale(${z})`;
        // Fit mode drops the 40 px gap below the sheet: the viewport padding
        // frames it, and the gap made "whole page" overflow by 40 px (scrollbar).
        const w = p.offsetWidth, h = p.offsetHeight, gap = fitMode ? 0 : 40;
        p.style.marginInline = `${((z - 1) * w) / 2}px`;
        p.style.marginBottom = `${gap + (z - 1) * h}px`;
    });
    const lbl = document.getElementById('zoom-level');
    if (lbl) lbl.textContent = Math.round(z * 100) + '%';
}

// "Fit" shows the whole sheet: the largest zoom at which both its width and its
// height fit inside the viewport. It is deliberately NOT capped at 100 %: on a
// wide desktop screen fit-to-width alone was >= 100 %, so the old Math.min(1, …)
// made "fit" identical to 100 % and the readout click did nothing at all.
function fitZoom() {
    const vp = document.querySelector('.viewport');
    const pg = document.querySelector('.page.visible') || document.querySelector('.page');
    if (!vp || !pg || !pg.offsetWidth || !pg.offsetHeight) return 1;
    const cs = getComputedStyle(vp);
    const availW = vp.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
    const availH = vp.clientHeight - (parseFloat(cs.paddingTop) || 0) - (parseFloat(cs.paddingBottom) || 0);
    const byWidth = availW / pg.offsetWidth;
    // On a narrow (phone) screen fit the width only, so the page stays readable
    // and scrolls vertically; elsewhere fit the whole page.
    const z = window.innerWidth <= 900 ? byWidth : Math.min(byWidth, availH / pg.offsetHeight);
    return Math.max(MIN, Math.min(MAX, z));
}

export function fitZoomToPage() {
    fitMode = true;
    applyZoom();
}

export function adjustZoom(delta) {
    // Step from what is on screen, then leave fit mode.
    const base = effective();
    fitMode = false;
    setZoom(Math.max(MIN, Math.min(MAX, Math.round((base + delta) * 100) / 100)));
    applyZoom();
    saveState();
}

export function resetZoom() {
    // A click on the percentage switches between 100 % and the whole page in
    // view. Decide by mode, not by the number: in fit mode the zoom can happen
    // to be ~100 %, which used to make the click a no-op.
    if (fitMode) { fitMode = false; setZoom(1); applyZoom(); saveState(); }
    else fitZoomToPage();
}

export function initZoom() {
    // small screens start fitted; otherwise honour the saved level
    if (window.innerWidth <= 900) fitZoomToPage(); else applyZoom();
    window.addEventListener('resize', () => { if (fitMode) fitZoomToPage(); else applyZoom(); });
    if (window.ResizeObserver) {
        const ro = new ResizeObserver(() => { if (fitMode) fitZoomToPage(); else applyZoom(); });
        document.querySelectorAll('.page').forEach(p => ro.observe(p));
        // the viewport changes width when the sidebar opens or closes
        const vp = document.querySelector('.viewport'); if (vp) ro.observe(vp);
    }
}
