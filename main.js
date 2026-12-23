// =============================================================
// main.js — Application entry point
// Imports all modules, wires events, initialises the app.
// =============================================================
import { state, setWords, setPuzzleData, applyStateToDOM, syncSettingsFromDOM } from './core/state.js';
import { pushHistory, undo, redo } from './core/history.js';
import { saveState, saveStateNow, loadRawState, hardReset } from './core/storage.js';

import { createPuzzleData } from './core/puzzleDataBuilder.js';

import { renderWordList, renderStatus, renderStatusGenerating } from './renderers/wordList.js';
import { renderWordSearch } from './renderers/wordSearch.js';
import { renderCrossword } from './renderers/crossword.js';
import { renderScramble } from './renderers/scramble.js';
import { renderNotes, updateNotesStyles } from './renderers/notes.js';
import { renderKeys } from './renderers/keys.js';

import { exportPDF } from './pdf/pdfExport.js';

import { showToast } from './ui/toast.js';
import { svgIcon } from './ui/icons.js';
import { metaFor, instructionFor, toHex } from './core/pageMeta.js';
import { AI_PROVIDERS, generateWords, loadSavedKeys, saveKey } from './ai/aiGenerate.js';
import { openModal, closeModal } from './ui/modal.js';
import { setupSidebarResize, setupToggleState, closeSidebarOnNarrow, toggleSidebar, switchTab } from './ui/sidebar.js';
import { toggleDarkMode } from './ui/darkMode.js';
import { adjustZoom, resetZoom, initZoom } from './ui/zoom.js';
import { setupSortableList } from './ui/pageOrder.js';
import { setupDragAndDrop } from './ui/dropZone.js';

import { processImport, handleDroppedFile } from './import-export/importWords.js';
import { downloadConfig } from './import-export/exportConfig.js';

import {
    TIER, FEATURE, hasFeature, getCurrentTier, isAdmin, disableAdminMode, unlockAdmin,
    getWordLimit, getBulkExportLimit, requestedExportCopies,
} from './payments/access.js';
import { isPlanConfigured } from './payments/plans.js';
import { copyLimitMessage } from './payments/copies.js';
import { usageView, readLocalUsage, recordLocalExport, LOCAL_USAGE_KEY } from './payments/usage.js';
import { pruneExpiredSession } from './payments/session.js';
import {
    handleCheckoutReturn, initiateCheckout, openCustomerPortal, refreshSession,
    reserveCopies, releaseCopies, getCopyStatus,
} from './payments/stripe.js';
import {
    handleSignInReturn, requestEmailLink, providerSignInUrl, signOut, signedInEmail, signInAvailable,
} from './payments/signin.js';
import {
    renderPlanUI, setPlanHandlers, openPlanDialog, closePlanDialog, setPlanInterval, bindPlanDialog,
} from './ui/planDashboard.js';

// =============================================================
// Constants
// =============================================================
const CELL_SIZE_MIN = 15, CELL_SIZE_MAX = 60;
const WATERMARK_MAX_BYTES = 2e6;

const escapeHTML = str => str.replace(/[&<>'"]/g, tag => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;',
}[tag]));

// Debounce helper
const debounceFn = (func, wait) => {
    let t;
    return (...args) => { clearTimeout(t); t = setTimeout(() => func(...args), wait); };
};

// createPuzzleData is imported from core/puzzleDataBuilder.js

// =============================================================
// Generation
// =============================================================
let generationSequenceId = 0;

async function generateAll() {
    syncSettingsFromDOM();   // ensure state reflects current DOM before generation
    const seqId = ++generationSequenceId;
    renderStatusGenerating();

    const pData = await createPuzzleData();
    if (seqId !== generationSequenceId) return;
    if (!pData) { renderStatus(state.words, state.puzzleData, state.activePage); return; }

    setPuzzleData(pData);
    autoFit('search', true);
    autoFit('crossword', true);
    updateNotesInstruction();
    _renderWordListAndStatus();
    renderActivePage();
}

const debouncedGenerate = debounceFn(generateAll, 500);
const debouncedUpdateUI = debounceFn(() => { saveState(); updateUI(); }, 500);
const debouncedRenderActivePage = debounceFn(renderActivePage, 200);

// =============================================================
// Scale / auto-fit helpers
// =============================================================
function calcScale(type, isPrint = false) {
    const w = isPrint ? 750 : 640;
    const h = type === 'search' ? 680 : 500;
    let c, r;
    if (type === 'search') {
        c = r = Math.max(1, state.puzzleData.ws?.size || 1);
    } else {
        c = Math.max(1, state.puzzleData.cw?.cols || 1);
        r = Math.max(1, state.puzzleData.cw?.rows || 1);
    }
    return Math.min(CELL_SIZE_MAX, Math.max(CELL_SIZE_MIN, Math.floor(Math.min(w / c, h / r))));
}

function autoFit(t, silent = false) {
    const id = t === 'search' ? 'scaleSearch' : 'scaleCrossword';
    const el = document.getElementById(id);
    if (el) {
        el.value = calcScale(t);
        const sp = document.getElementById(id + 'Val');
        if (sp) sp.textContent = el.value;
        if (!silent) { renderActivePage(); showToast('Auto-fitted!'); }
    }
}

// =============================================================
// Rendering
// =============================================================
function renderActivePage() {
    syncSettingsFromDOM();   // always sync DOM → state before rendering so toggles take effect immediately
    _updatePageChrome();     // chip, badge, metadata row and footer, from the live settings
    const d = state.puzzleData, s = state.settings, w = state.words;

    renderNotes(
        document.getElementById('p1-notes'), d, w, s,
        (i, field, val) => updateWord(i, field, val)
    );
    renderWordSearch(
        document.getElementById('p2-area'),
        document.getElementById('p2-footer'),
        d.ws, w, s, true
    );
    renderCrossword(
        document.getElementById('p3-area'),
        document.getElementById('p3-footer'),
        d.cw, s, true
    );
    renderScramble(document.getElementById('p4-area'), d.scr, s);
    renderKeys(document.getElementById('key-container'), d, s);
    updateGridStyles();
}

function _renderWordListAndStatus() {
    const container = document.getElementById('wordList');
    renderWordList(container, state.words, state.puzzleData, state.activePage, updateWord, delWord);
    renderStatus(state.words, state.puzzleData, state.activePage);
}

function updateUI() {
    const fsEl = document.getElementById('fontSelect');
    if (fsEl) document.documentElement.style.setProperty('--user-font', fsEl.value);
    const t = document.getElementById('titleInput')?.value || 'Vocabulary Quiz';
    const s = document.getElementById('subInput')?.value || 'Unit Review';
    document.querySelectorAll('.disp-title').forEach(el => el.innerText = t);
    document.querySelectorAll('.disp-sub').forEach(el => el.innerText = s);
    updateNotesInstruction();
}

function updateNotesInstruction() {
    // Kept for the window API; the chip, icon and instruction are all part of
    // the page chrome now so preview and print cannot drift apart.
    _updatePageChrome();
}

function updateGridStyles() {
    const g = (id, def) => { const el = document.getElementById(id); return el ? el.value : def; };
    const sp = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    const wsOp = g('wsOpacity', 1), cwOp = g('cwOpacity', 1);
    const wsW = g('wsLineWidth', 1), cwW = g('cwLineWidth', 1);
    sp('wsLineWidthVal', parseFloat(wsW).toFixed(1));
    sp('wsOpacityVal',   parseFloat(wsOp).toFixed(2));
    sp('cwLineWidthVal', parseFloat(cwW).toFixed(1));
    sp('cwOpacityVal',   parseFloat(cwOp).toFixed(2));
    document.documentElement.style.setProperty('--ws-bg-color', `rgba(255,255,255,${wsOp})`);
    document.documentElement.style.setProperty('--cw-bg-color', `rgba(255,255,255,${cwOp})`);
    document.documentElement.style.setProperty('--ws-line-width', wsW + 'px');
    document.documentElement.style.setProperty('--cw-line-width', cwW + 'px');
    document.documentElement.style.setProperty('--ws-neg-margin', (-1 * parseFloat(wsW)) + 'px');
    document.documentElement.style.setProperty('--cw-neg-margin', (-1 * parseFloat(cwW)) + 'px');
    document.querySelectorAll('.mode-search.grid').forEach(el => {
        el.style.paddingTop = wsW + 'px'; el.style.paddingLeft = wsW + 'px';
    });
    saveState();
}

function updateGlobalFontScale() {
    const el = document.getElementById('globalFontScale');
    if (el) {
        const valDisp = document.getElementById('globalFontScaleVal');
        if (valDisp) valDisp.innerText = parseFloat(el.value).toFixed(2) + 'x';
        document.documentElement.style.setProperty('--global-font-scale', el.value);
        saveState();
    }
}

function updateTitleScale() {
    const el = document.getElementById('titleScale');
    if (!el) return;
    const v = parseFloat(el.value);
    const disp = document.getElementById('titleScaleVal');
    if (disp) disp.innerText = v.toFixed(2) + 'x';
    document.documentElement.style.setProperty('--title-scale', v);
    saveState();
}

function updatePaperSize() {
    const v = document.getElementById('paperSize')?.value || 'a4';
    const isLetter = v === 'letter';
    document.documentElement.style.setProperty('--page-width',  isLetter ? '215.9mm' : '210mm');
    document.documentElement.style.setProperty('--page-height', isLetter ? '279.4mm' : '297mm');
    saveState();
}

function focusPage(n) {
    if (state.activePage !== n) showPage(n);
}

function updatePageScales() {
    ['Notes', 'WS', 'CW', 'Scr', 'Key'].forEach(p => {
        const el = document.getElementById('scale' + p + 'Font');
        if (el) {
            const val = parseFloat(el.value).toFixed(2);
            const valEl = document.getElementById('scale' + p + 'FontVal');
            if (valEl) valEl.innerText = val + 'x';
            document.documentElement.style.setProperty('--scale-' + p.toLowerCase(), val);
        }
    });
    saveState();
    renderActivePage();
}

/**
 * Everything around the activity itself: chip, instruction, set badge, the
 * metadata row and the running footer.
 *
 * The preview is meant to show what prints, so all of it is derived from the
 * same page order, settings and `core/pageMeta.js` the PDF uses. Keeping a
 * second copy on screen is what let page one say "Matching" in the preview
 * while the PDF printed "VOCABULARY", and what left the preview with no set
 * badge and no footer at all.
 */
const _PAGE_INDEX = { notes: 1, ws: 2, cw: 3, scr: 4, key: 5, blank: 6 };

/**
 * The blank working page: ruled lines or a 5 mm grid, one wide area or two
 * columns. The preview draws the same pitches in CSS (.blank-work), so the
 * data attributes here are the whole of the rendering.
 */
function _renderBlankWork(cfg) {
    const area = document.getElementById('blank-work-area');
    if (!area) return;
    const pattern = cfg.blankWorkPattern === 'grid' ? 'grid' : 'lines';
    const layout  = cfg.blankWorkLayout  === 'two'  ? 'two'  : 'full';
    area.dataset.pattern = pattern;
    area.dataset.layout  = layout;
    const panes = layout === 'two' ? 2 : 1;
    if (area.children.length !== panes) {
        area.innerHTML = Array.from({ length: panes }, () => '<div class="blank-work-pane"></div>').join('');
    }
}

/** The working-page options and its preview tab show only while the page is ticked. */
function _syncBlankWorkUI(on) {
    const opts = document.getElementById('blank-work-options');
    if (opts) opts.hidden = !on;
    const tab = document.getElementById('tab-p6');
    if (tab) tab.hidden = !on;
    if (!on && state.activePage === 6) showPage(1);
}

function _updatePageChrome() {
    syncSettingsFromDOM();   // toggles must count immediately, not after the 500 ms debounce
    const cfg = state.settings;
    const isMatching = !!cfg.notesConfig?.shuffle;
    const order = cfg.pageOrder || ['notes', 'ws', 'cw', 'scr', 'blank', 'key'];
    const opts = cfg.opts || {};
    _renderBlankWork(cfg);
    _syncBlankWorkUI(!!opts.blank);

    // Student pages in print order; the key is an appendix, not part of the
    // packet, exactly as pdfExport.js lays it out.
    const studentPages = order.filter(p => opts[p] && p !== 'key');
    const firstPage = _PAGE_INDEX[studentPages[0]] || _PAGE_INDEX[order[0]] || 1;
    const total = studentPages.length;
    const title = cfg.title || 'Puzzle';

    Object.entries(_PAGE_INDEX).forEach(([type, n]) => {
        const pageEl = document.getElementById('page' + n);
        if (!pageEl) return;
        const meta = metaFor(type, isMatching);
        const isKey = type === 'key';

        // Activity chip + instruction
        // The chip is an outlined print-ink pill (solid on the key), so only
        // the small icon takes the page accent, as in drawHeader().
        const chip = pageEl.querySelector('.activity-chip');
        if (chip) chip.innerText = meta.label;
        const instr = pageEl.querySelector('.disp-instruction-text');
        if (instr) {
            // The key's instruction carries no icon, as in the PDF.
            instr.innerHTML = (isKey ? '' : svgIcon(meta.icon)) + escapeHTML(instructionFor(type, isMatching));
            const icon = instr.querySelector('.instr-icon');
            if (icon) icon.style.color = toHex(meta.accent);
        }

        // Set badge — shown on every page, as it now is in the PDF
        const badge = pageEl.querySelector('.set-badge');
        if (badge) badge.innerText = isKey ? 'TEACHER ANSWER KEY — SET 1' : 'SET 1';

        // Metadata row: full on sheet one of the set, slim after
        const block = pageEl.querySelector('.meta-block');
        if (block) block.classList.toggle('meta-slim', n !== firstPage);

        // Running footer
        const footer = pageEl.querySelector('.page-footer');
        if (footer) {
            const pos = studentPages.indexOf(type);
            const right = isKey
                ? 'TEACHER KEY  ·  Set 1 — Answer key'
                : (pos >= 0
                    ? `${meta.label}  ·  Set 1 — Page ${pos + 1} of ${total}`
                    : meta.label);
            footer.querySelector('.page-footer-left').innerText = title;
            footer.querySelector('.page-footer-right').innerText = right;
        }
    });

    _updatePacketSummary(studentPages.length, order.includes('key') && !!opts.key);
}

// One plain-English line under the packaging toggles: what each set will
// physically print as. Mirrors the padding and separator rules in pdfExport.js.
function _updatePacketSummary(studentCount, wantKey) {
    const el = document.getElementById('packet-summary');
    if (!el) return;
    const cfg = state.settings;
    const duplex = cfg.duplexSafe !== false;
    const keysAtEnd = cfg.keysAtEnd !== false;
    let pages = studentCount + (!keysAtEnd && wantKey ? 1 : 0);
    if (duplex && pages % 2 === 1) pages++;
    const sheets = duplex ? pages / 2 : pages;
    const unit = duplex ? 'sheet' : 'page';
    const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
    let msg = `Each set prints as ${plural(pages, 'page')} (${plural(sheets, unit)}${duplex ? ', double-sided' : ''})`;
    if (cfg.setSeparator) msg += `, then one separator ${unit}${duplex ? ' (blank on the back)' : ''}`;
    msg += '.';
    if (wantKey && keysAtEnd) msg += ' Answer keys follow the last set.';
    el.textContent = msg;
}

function showPage(n) {
    state.activePage = n;
    document.querySelectorAll('.page').forEach(p => p.classList.remove('visible'));
    const pEl = document.getElementById('page' + n);
    if (pEl) pEl.classList.add('visible');
    document.querySelectorAll('.page-btn').forEach((b, i) => {
        b.classList.toggle('active', i + 1 === n);
        b.setAttribute('aria-selected', String(i + 1 === n));
    });
    renderActivePage();
    _renderWordListAndStatus();  // refresh word-list status dots to reflect the new active page
}

// =============================================================
// Word list mutations
// =============================================================
function updateWord(i, f, v) {
    if (f === 'word') {
        pushHistory();
        const val = v.toUpperCase().replace(/[^A-Z]/g, '');
        if (!val) {
            showToast('Word must contain at least one letter', 'error');
            debouncedRenderActivePage();
            return;
        }
        state.words[i][f] = val;
        const szEl = document.getElementById('wsGridSize');
        if (szEl) {
            const sz = parseInt(szEl.value, 10);
            if (val.length > sz) {
                const newSize = Math.min(25, val.length);
                szEl.value = newSize;
                if (val.length > 25) showToast('Word exceeds max grid size. It may not fit.', 'error');
                else showToast(`Grid resized to ${newSize}`);
            }
        }
        saveState();
        debouncedGenerate();
    } else {
        state.words[i][f] = v;
        // In matching mode, puzzleData.notes holds shuffled clue text. Patch it in-place
        // so the preview updates immediately without a full re-generate.
        if (f === 'clue' && state.puzzleData.notes?.length > 0 && 'clueOrigIdx' in state.puzzleData.notes[0]) {
            const note = state.puzzleData.notes.find(n => n.clueOrigIdx === i);
            if (note) note.clue = v;
        }
        saveState();
        debouncedRenderActivePage();
    }
}

function addWordRow() {
    const wordLimit = getWordLimit();
    if (state.words.length >= wordLimit) {
        if (hasFeature(FEATURE.LARGE_WORD_LIST)) {
            showToast(`Maximum ${wordLimit} words reached.`, 'warning');
        } else {
            showUpgradePrompt(`The Free plan holds up to ${wordLimit} words in one puzzle set. Pro holds up to 50.`, FEATURE.LARGE_WORD_LIST);
        }
        return;
    }
    pushHistory();
    state.words.push({ word: '', clue: '' });
    _renderWordListAndStatus();
    saveState();
    setTimeout(() => {
        const list = document.getElementById('wordList');
        if (list) list.scrollTop = list.scrollHeight;
        const inputs = document.querySelectorAll('.wm-word');
        if (inputs.length) inputs[inputs.length - 1].focus();
    }, 50);
}

function delWord(i) {
    if (state.words.length <= 1) { showToast('At least one word is required.', 'warning'); return; }
    pushHistory();
    state.words.splice(i, 1);
    saveState();
    generateAll();
}

function moveWordUp(i) {
    if (i <= 0 || i >= state.words.length) return;
    pushHistory();
    const temp = state.words[i];
    state.words[i] = state.words[i - 1];
    state.words[i - 1] = temp;
    _renderWordListAndStatus();
    saveState();
    debouncedGenerate();
}

function moveWordDown(i) {
    if (i < 0 || i >= state.words.length - 1) return;
    pushHistory();
    const temp = state.words[i];
    state.words[i] = state.words[i + 1];
    state.words[i + 1] = temp;
    _renderWordListAndStatus();
    saveState();
    debouncedGenerate();
}

function clearList() {
    if (confirm(`Clear all ${state.words.length} words? This cannot be undone.`)) {
        pushHistory();
        setWords([]);
        saveState();
        generateAll();
    }
}

// =============================================================
// Watermark
// =============================================================
function handleImage(inp) {
    if (!inp.files[0]) return;
    if (inp.files[0].size > WATERMARK_MAX_BYTES) {
        showToast('Image must be smaller than 2MB.', 'error');
        inp.value = ''; return;
    }
    const r = new FileReader();
    r.onload = e => {
        state.watermarkSrc = '';
        document.querySelectorAll('.watermark-img').forEach(img => { img.src = ''; img.style.display = 'none'; });
        state.watermarkSrc = e.target.result;
        document.querySelectorAll('.watermark-img').forEach(img => {
            if (!img.closest('#page5')) { img.src = state.watermarkSrc; img.style.display = 'block'; }
        });
        saveState();
        showToast('Watermark added');
    };
    r.onerror = () => { showToast('Failed to read image file.', 'error'); inp.value = ''; };
    r.readAsDataURL(inp.files[0]);
}

function updateOpacity(v) {
    document.documentElement.style.setProperty('--wm-opacity', v);
    saveState();
}

function clearWatermark() {
    state.watermarkSrc = '';
    document.querySelectorAll('.watermark-img').forEach(i => i.style.display = 'none');
    const bgU = document.getElementById('bgUpload');
    if (bgU) bgU.value = '';
    saveState();
    showToast('Watermark removed');
}

// =============================================================
// AI Word Generation Modal
// =============================================================

let _aiResults = []; // last generated results

function openAIModal() {
    const overlay = document.getElementById('ai-modal-overlay');
    if (!overlay) return;
    overlay.style.display = 'flex';

    // Restore provider + model + saveKey preference from state
    const providerEl  = document.getElementById('aiProvider');
    const saveKeyEl   = document.getElementById('aiSaveKey');
    const cfg = state.settings.aiConfig;
    if (providerEl && cfg?.provider) providerEl.value = cfg.provider;
    if (saveKeyEl  && cfg?.saveKey  !== undefined) saveKeyEl.checked = cfg.saveKey;

    _refreshAIModelList();
    _refreshAIKeyField();
}

function closeAIModal() {
    const overlay = document.getElementById('ai-modal-overlay');
    if (overlay) overlay.style.display = 'none';
    _setAIStatus(null);
    _clearAIResults();
}

function onAIProviderChange() {
    _refreshAIModelList();
    _refreshAIKeyField();
    syncSettingsFromDOM();
    saveState();
}

function _getSelectedProvider() {
    const id = document.getElementById('aiProvider')?.value || 'google';
    return AI_PROVIDERS.find(p => p.id === id) || AI_PROVIDERS[0];
}

function _refreshAIModelList() {
    const provider = _getSelectedProvider();
    const modelEl = document.getElementById('aiModel');
    if (!modelEl) return;
    modelEl.innerHTML = provider.models.map(m =>
        `<option value="${m.id}"${m.default ? ' selected' : ''}>${m.label}</option>`
    ).join('');
    // Restore saved model if applicable
    const savedModel = state.settings.aiConfig?.model;
    if (savedModel && provider.models.some(m => m.id === savedModel)) {
        modelEl.value = savedModel;
    }
}

function _refreshAIKeyField() {
    const provider = _getSelectedProvider();
    const keyInput = document.getElementById('aiKeyInput');
    const keyHint  = document.getElementById('aiKeyHint');
    const keyLink  = document.getElementById('aiKeyLink');
    if (keyInput) keyInput.placeholder = provider.keyPlaceholder || '';
    if (keyHint)  keyHint.textContent  = provider.keyHint || '';
    if (keyLink)  keyLink.href = provider.keyLink || '#';
    // Restore saved key for this provider
    const saved = loadSavedKeys();
    if (keyInput) keyInput.value = saved[provider.id] || '';
}

function toggleAIKeyVisibility() {
    const input = document.getElementById('aiKeyInput');
    const icon  = document.getElementById('aiKeyEyeIcon');
    if (!input) return;
    const isPass = input.type === 'password';
    input.type = isPass ? 'text' : 'password';
    if (icon) icon.className = isPass ? 'fas fa-eye-slash' : 'fas fa-eye';
}

function _setAIStatus(msg, type = 'loading') {
    const el = document.getElementById('ai-status');
    if (!el) return;
    if (!msg) { el.style.display = 'none'; el.className = 'ai-status'; el.innerHTML = ''; return; }
    el.style.display = 'block';
    el.className = `ai-status ${type}`;
    el.innerHTML = type === 'loading'
        ? `<span class="ai-spinner"></span> ${msg}`
        : msg;
}

function _clearAIResults() {
    _aiResults = [];
    const el = document.getElementById('ai-results');
    if (el) el.style.display = 'none';
}

function _renderAIResults(words) {
    _aiResults = words;
    const container = document.getElementById('ai-results');
    const list      = document.getElementById('ai-results-list');
    const count     = document.getElementById('ai-results-count');
    if (!container || !list) return;

    if (count) count.textContent = `${words.length} word${words.length !== 1 ? 's' : ''} generated`;

    list.innerHTML = words.map((w, i) => `
        <label class="ai-result-item">
            <input type="checkbox" class="ai-result-cb" data-index="${i}" checked>
            <span class="ai-result-word">${escapeHTML(w.word)}</span>
            <span class="ai-result-clue">${escapeHTML(w.clue)}</span>
        </label>
    `).join('');

    container.style.display = 'block';
}

async function runAIGenerate() {
    const provider  = _getSelectedProvider();
    const modelEl   = document.getElementById('aiModel');
    const keyInput  = document.getElementById('aiKeyInput');
    const topicEl   = document.getElementById('aiTopic');
    const gradeEl   = document.getElementById('aiGrade');
    const subjectEl = document.getElementById('aiSubject');
    const diffEl    = document.getElementById('aiDifficulty');
    const countEl   = document.getElementById('aiCount');
    const saveKeyEl = document.getElementById('aiSaveKey');
    const btn       = document.getElementById('ai-generate-btn');

    const apiKey = keyInput?.value?.trim();
    const topic  = topicEl?.value?.trim();

    if (!apiKey) { _setAIStatus('Please enter your API key.', 'error'); return; }
    if (!topic)  { _setAIStatus('Please enter a topic or context.', 'error'); return; }

    // Optionally save key
    if (saveKeyEl?.checked) saveKey(provider.id, apiKey);
    else saveKey(provider.id, ''); // clear if unchecked

    _clearAIResults();
    _setAIStatus('Generating words — this usually takes a few seconds…', 'loading');
    if (btn) btn.disabled = true;

    try {
        const words = await generateWords({
            providerId:  provider.id,
            modelId:     modelEl?.value,
            apiKey,
            topic,
            gradeLevel:  gradeEl?.value  || '3rd-5th grade',
            subject:     subjectEl?.value || 'General',
            difficulty:  diffEl?.value   || 'medium',
            count:       parseInt(countEl?.value || '10', 10),
        });

        if (words.length === 0) {
            _setAIStatus('The AI returned no valid words. Try a different topic or model.', 'error');
        } else {
            _setAIStatus(null);
            _renderAIResults(words);
        }

        // Persist chosen provider + model
        syncSettingsFromDOM();
        saveState();
    } catch (err) {
        const safe = escapeHTML(err.message || 'Unknown error');
        _setAIStatus(`<strong>Error:</strong> ${safe}`, 'error');
    } finally {
        if (btn) btn.disabled = false;
    }
}

function aiSelectAll() {
    document.querySelectorAll('.ai-result-cb').forEach(cb => { cb.checked = true; });
}

function aiSelectNone() {
    document.querySelectorAll('.ai-result-cb').forEach(cb => { cb.checked = false; });
}

function aiImportSelected() {
    const checked = Array.from(document.querySelectorAll('.ai-result-cb:checked'));
    if (checked.length === 0) { showToast('No words selected.', 'warning'); return; }

    const toAdd = checked.map(cb => {
        const i = parseInt(cb.dataset.index, 10);
        return _aiResults[i];
    }).filter(Boolean);

    const existingSet = new Set(state.words.map(w => w.word.toLowerCase()));
    const deduped = toAdd.filter(w => !existingSet.has(w.word.toLowerCase()));
    if (deduped.length === 0) { showToast('All selected words are already in your list.', 'warning'); return; }
    const newWords = [...state.words, ...deduped.map(w => ({ word: w.word, clue: w.clue }))];
    pushHistory();
    setWords(newWords);
    saveState();
    generateAll();
    closeAIModal();
    const skipped = toAdd.length - deduped.length;
    const msg = skipped > 0
        ? `Added ${deduped.length} word${deduped.length !== 1 ? 's' : ''} (${skipped} duplicate${skipped !== 1 ? 's' : ''} skipped).`
        : `Added ${deduped.length} word${deduped.length !== 1 ? 's' : ''} to your list.`;
    showToast(msg, 'success');
}

// =============================================================
// Plan, usage and billing (payments/ + ui/planDashboard.js)
// =============================================================
// Ported from maths-suite. Tiers, limits and prices live in payments/config.js;
// the Cloudflare Worker (stripe-worker/) is the only server. While no worker URL
// is configured, nothing here makes a network call: every export is allowed and
// counted in this browser, and the plan dialog says Pro cannot be bought yet.

const PLAN_LABEL = { [TIER.FREE]: 'Free', [TIER.PRO]: 'Pro', [TIER.ADMIN]: 'Admin' };

/**
 * Bring every tier-dependent control in line with the current session: the
 * plan pill, meter and dialog, the per-export copy limit, premium font options
 * and the account card. Safe to call at any time.
 */
function renderTierUI() {
    _updateBulkLimit();
    _markLockedOptions();
    renderAccountPanel(isAdmin());
    refreshUsage();
}

function _updateBulkLimit() {
    const input = document.getElementById('bulkCount');
    if (!input) return;
    const max = getBulkExportLimit();
    input.max = max;
    const hint = document.getElementById('bulk-limit-hint');
    if (hint) {
        const tier = getCurrentTier();
        hint.replaceChildren(`Up to ${max} copies in one export on the ${PLAN_LABEL[tier] ?? 'Free'} plan. `);
        const link = document.createElement('a');
        link.href = '#';
        link.textContent = 'Plan and usage';
        link.addEventListener('click', e => { e.preventDefault(); openPlanDialog({ feature: FEATURE.BULK_EXPORT }); });
        hint.append(link);
    }
    if (parseInt(input.value, 10) > max) {
        input.value = max;
        saveState();
    }
}

/** Options marked data-feature (premium fonts) say "Pro" while they are locked. */
function _markLockedOptions() {
    document.querySelectorAll('option[data-feature]').forEach(opt => {
        if (!opt.dataset.label) opt.dataset.label = opt.textContent;
        const locked = !hasFeature(opt.dataset.feature);
        opt.textContent = locked ? `${opt.dataset.label} (Pro)` : opt.dataset.label;
    });
}

/**
 * Open Plan and usage at a Pro feature, with a line saying why it was offered.
 * Called from the word list and the PDF export (premium fonts).
 * @param {string} message
 * @param {string} [feature]  a FEATURE.* key: its row in the plan table is marked
 */
function showUpgradePrompt(message, feature) {
    openPlanDialog({ notice: message || 'Upgrade to Pro to unlock this feature.', tone: 'info', feature });
}

// ---- Copy usage: plan pill, sidebar meter, Plan and usage dialog ----------
// The worker's count (GET /api/copies) once the payment server is deployed;
// otherwise the tally this browser keeps (payments/usage.js). The meter also
// draws the copies the next export would use, from the Unique copies input.
let _usageStatus = null;

function _localUsage() {
    try { return readLocalUsage(localStorage.getItem(LOCAL_USAGE_KEY)); } catch { return null; }
}

function _pendingCopies() {
    return requestedExportCopies(document.getElementById('bulkCount')?.value);
}

/** Redraw the pill, meter and dialog from the last known usage (no network). */
function drawUsage() {
    const tier = getCurrentTier();
    renderPlanUI(tier, usageView({ tier, status: _usageStatus, local: _localUsage(), pending: _pendingCopies() }));
}

/** Ask the worker for this week's and month's usage, then redraw. */
async function refreshUsage() {
    drawUsage();
    _usageStatus = await getCopyStatus();
    drawUsage();
}

/** Count an export in this browser's tally (used while the worker is not answering). */
function _recordExportLocally(copies) {
    try {
        localStorage.setItem(LOCAL_USAGE_KEY, recordLocalExport(localStorage.getItem(LOCAL_USAGE_KEY), { copies }));
    } catch { /* storage full or blocked: the meter just shows less */ }
}

/**
 * Export with the copy allowance: reserve the copies on the worker first. A
 * refusal (429) stops the export and says when the allowance resets; a failed
 * export gives its copies back. An unconfigured or unreachable worker never
 * stops an export.
 */
async function exportWithAllowance() {
    const copies = requestedExportCopies(document.getElementById('bulkCount')?.value);
    const r = await reserveCopies(copies, { worked: 0 });
    if (r.status === 'limit') {
        // The refusal carries this week's and month's counts: show them on the meter.
        if (r.body?.used) { _usageStatus = r.body; drawUsage(); }
        // A refused export opens Plan and usage with the reason (maths-suite #292).
        openPlanDialog({ notice: copyLimitMessage(r.body) });
        return false;
    }
    const done = await exportPDF({ copies });
    if (!done) await releaseCopies(r.token, 0);
    // No worker answered, so nothing counted the export: count it in this browser.
    if (done && r.status === 'unchecked' && getCurrentTier() !== TIER.ADMIN) _recordExportLocally(copies);
    refreshUsage();
    return done;
}

// ---- Account: sign in by email link, Google or Microsoft ------------------

/**
 * Account card in the Plan and usage dialog: sign-in options, or the signed-in
 * email with Sign out. Hidden in admin mode. Sign-in buttons are disabled until
 * a worker is configured.
 */
function renderAccountPanel(adminOn) {
    const panel = document.getElementById('account-panel');
    if (!panel) return;
    panel.hidden = adminOn;
    if (adminOn) return;

    const email = signedInEmail();
    const ready = signInAvailable();
    const out = document.getElementById('account-out');
    const inn = document.getElementById('account-in');
    if (out) out.style.display = email ? 'none' : '';
    if (inn) inn.style.display = email ? '' : 'none';
    const who = document.getElementById('account-email');
    if (who) who.textContent = email ?? '';
    for (const id of ['signin-email-btn', 'signin-google-btn', 'signin-microsoft-btn']) {
        const btn = document.getElementById(id);
        if (btn) btn.disabled = !ready;
    }
    const note = document.getElementById('account-note');
    if (note) note.textContent = ready ? '' : 'Sign-in is not available yet.';
}

function setSigninStatus(message, ok) {
    const el = document.getElementById('signin-status');
    if (!el) return;
    el.textContent = message;
    el.dataset.state = ok ? 'ok' : 'error';
}

/** Emails a sign-in link to the address typed in the account card. */
async function handleSignInEmail() {
    const input = document.getElementById('signin-email');
    const btn   = document.getElementById('signin-email-btn');
    if (btn) btn.disabled = true;
    try {
        const r = await requestEmailLink(input?.value ?? '');
        setSigninStatus(r.message, r.ok);
    } finally {
        if (btn) btn.disabled = !signInAvailable();
    }
}

/** Sends the browser to Google or Microsoft to sign in. */
async function handleProviderSignIn(provider) {
    const r = await providerSignInUrl(provider);
    if (!r.ok) { setSigninStatus(r.message, false); return; }
    window.location.assign(r.url);
}

/** Signs this browser out and returns it to the free plan. */
async function handleSignOut() {
    await signOut();
    renderTierUI();
    showToast('Signed out. This browser is now on the free plan.', 'success');
}

// ---- Stripe Checkout and the billing portal --------------------------------

/**
 * Start Stripe Checkout for a Pro plan. Shows "not available yet" when that
 * plan has no Price ID or worker yet.
 * @param {HTMLButtonElement} btn
 * @param {'monthly'|'yearly'} [interval='monthly']
 */
async function _handleUpgradeClick(btn, interval = 'monthly') {
    if (!isPlanConfigured(interval)) {
        showToast('Pro is not available yet. Check back soon.', 'info');
        return;
    }
    const label = btn.textContent;
    btn.disabled    = true;
    btn.textContent = 'Opening checkout…';
    try {
        await initiateCheckout(TIER.PRO, interval);
    } catch (_e) {
        showToast('Could not start checkout. Please try again.', 'error');
        btn.disabled    = false;
        btn.textContent = label;
    }
}

/** Open the Stripe billing portal for a Pro subscriber (cancel, card, plan). */
async function _handleManageBilling(btn) {
    const label = btn.textContent;
    btn.disabled    = true;
    btn.textContent = 'Opening billing…';
    try {
        await openCustomerPortal();
    } catch (_e) {
        showToast('Could not open billing. Please try again.', 'error');
        btn.disabled    = false;
        btn.textContent = label;
    }
}

// ---- Admin mode (owner and QA testing) -------------------------------------

/**
 * Ctrl/Cmd+Shift+A: ask for the admin secret and switch on Admin (every
 * feature, no limits) when it matches. In Admin, the same keys offer to leave.
 * Not a security boundary: tier logic runs in the browser.
 */
async function promptAdminKey() {
    if (isAdmin()) {
        if (window.confirm('Leave Admin mode and return to the free plan?')) {
            disableAdminMode();
            renderTierUI();
            showToast('Admin mode off. This browser is on the free plan.', 'info');
        }
        return;
    }
    const key = window.prompt('Enter the admin key to unlock every option:');
    if (key == null) return;
    if (await unlockAdmin(key)) {
        renderTierUI();
        showToast('Admin mode on: every feature unlocked, no copy limit.', 'success');
    } else {
        showToast('That admin key is not right.', 'error');
    }
}

/** Unlock Admin from a ?admin=<secret> URL parameter, then remove it from the address. */
async function _checkAdminKeyParam() {
    try {
        const params = new URLSearchParams(window.location.search);
        const k = params.get('admin');
        if (!k) return;
        params.delete('admin');
        const q = params.toString();
        window.history.replaceState({}, '', window.location.pathname + (q ? `?${q}` : '') + window.location.hash);
        if (!isAdmin()) await unlockAdmin(k);
    } catch (_e) { /* ignore */ }
}

// =============================================================
// Expose public API on window (called by HTML onclick attributes)
// =============================================================
// The HTML has inline onclick="..." handlers that were written before
// the modularisation. Rather than rewrite every handler in the HTML
// (a separate, mechanical task), we expose a single namespace object.
window._puzzleApp = {
    // Generation
    generateAll,
    // Word management
    addWordRow, updateWord, delWord, moveWordUp, moveWordDown, clearList,
    // Word import/export
    openModal: (el) => openModal(el),
    closeModal,
    processImport: () => processImport(generateAll),
    downloadConfig,
    loadConfigFromFile: (inp) => {
        const f = inp.files[0];
        if (f) handleDroppedFile(f, (parsed) => { applyStateToDOM(parsed); generateAll(); }, () => processImport(generateAll));
        inp.value = '';
    },
    // PDF export (reserves copies against the allowance first)
    exportPDF: exportWithAllowance,
    // UI controls
    toggleDarkMode,
    toggleSidebar,
    switchTab,
    adjustZoom: (d) => adjustZoom(d),
    resetZoom,
    showPage,
    autoFit,
    updateUI,
    updateGridStyles,
    updateGlobalFontScale,
    updateTitleScale,
    updatePaperSize,
    updatePageScales,
    focusPage,
    updateNotesStyles: () => { syncSettingsFromDOM(); updateNotesStyles(state.settings); saveState(); },
    updateNotesInstruction,
    handleImage,
    updateOpacity,
    clearWatermark,
    hardReset: () => hardReset(),
    undo: () => undo(() => { saveState(); generateAll(); }),
    redo: () => redo(() => { saveState(); generateAll(); }),
    // AI generation
    openAIModal,
    closeAIModal,
    onAIProviderChange,
    toggleAIKeyVisibility,
    runAIGenerate,
    aiSelectAll,
    aiSelectNone,
    aiImportSelected,
    // Plan, usage and account
    openPlanDialog,
    closePlanDialog,
    setPlanInterval,
    showUpgradePrompt,
    handleSignInEmail,
    handleProviderSignIn,
    handleSignOut,
};

// Also expose functions that are called directly without namespace
// (legacy inline handlers like onclick="showPage(1)")
Object.assign(window, {
    generateAll,
    addWordRow,
    updateWord,
    delWord,
    clearList,
    openModal: (el) => openModal(el),
    closeModal,
    processImport: () => processImport(generateAll),
    downloadConfig,
    exportPDF: exportWithAllowance,
    toggleDarkMode,
    toggleSidebar,
    switchTab,
    adjustZoom: (d) => adjustZoom(d),
    resetZoom,
    showPage,
    autoFit,
    updateUI,
    updateGridStyles,
    updateGlobalFontScale,
    updateTitleScale,
    updatePaperSize,
    updatePageScales,
    focusPage,
    updateNotesStyles: () => { syncSettingsFromDOM(); updateNotesStyles(state.settings); saveState(); },
    updateNotesInstruction,
    handleImage,
    updateOpacity,
    clearWatermark,
    hardReset: () => hardReset(),
    undo: () => undo(() => { saveState(); generateAll(); }),
    redo: () => redo(() => { saveState(); generateAll(); }),
    loadConfigFromFile: (inp) => window._puzzleApp.loadConfigFromFile(inp),
    // AI generation
    openAIModal,
    closeAIModal,
    onAIProviderChange,
    toggleAIKeyVisibility,
    runAIGenerate,
    aiSelectAll,
    aiSelectNone,
    aiImportSelected,
    // Plan, usage and account
    openPlanDialog,
    closePlanDialog,
    setPlanInterval,
    showUpgradePrompt,
    handleSignInEmail,
    handleProviderSignIn,
    handleSignOut,
    // Called directly from HTML oninput/onchange attributes:
    debouncedGenerate,
    renderActivePage,
    debouncedUpdateUI,
    saveState,
});

// =============================================================
// Initialisation
// =============================================================
window.addEventListener('load', async () => {
    const overlay = document.getElementById('loading-overlay');
    try {
        pruneExpiredSession();
        // Finish a sign-in from an email link or a Google / Microsoft redirect
        // (?signin=… / ?signin_error=…).
        const signin = await handleSignInReturn({
            search:  window.location.search,
            replace: () => window.history.replaceState({}, '', window.location.pathname + window.location.hash),
        });
        if (signin.status !== 'none') {
            showToast(signin.message, signin.status === 'error' ? 'warning' : 'success');
        }
        // A Stripe Checkout return (?stripe_session=…) before anything is drawn,
        // so the first render already shows the new plan.
        if (await handleCheckoutReturn()) {
            showToast('Subscription active. Welcome to Pro!', 'success');
        } else {
            // Re-check the stored session in the background, so a renewal or a
            // cancellation (seen by the worker's webhooks) shows on this load.
            refreshSession().then(() => renderTierUI()).catch(() => {});
        }
        await _checkAdminKeyParam();

        const saved = loadRawState();
        if (saved) applyStateToDOM(saved);
        // On a phone the sidebar would otherwise open over the whole preview.
        if (window.innerWidth <= 900) document.body.classList.add('sidebar-closed');

        // Restore watermark images in DOM from state (applyStateToDOM set state.watermarkSrc)
        if (state.watermarkSrc) {
            document.querySelectorAll('.watermark-img').forEach(img => {
                if (!img.closest('#page5')) { img.src = state.watermarkSrc; img.style.display = 'block'; }
            });
        }

        pushHistory();
        setPlanHandlers({ upgrade: _handleUpgradeClick, manageBilling: _handleManageBilling });
        bindPlanDialog();
        renderTierUI();
        // The meter draws the copies the next export will use, from this field.
        document.getElementById('bulkCount')?.addEventListener('input', drawUsage);

        await generateAll();
        updateGridStyles();
        updatePageScales();
        updateGlobalFontScale();
        updateTitleScale();
        updatePaperSize();
        updateUI();
        initZoom();

        await new Promise(r => setTimeout(r, 300));
        if (overlay) overlay.style.opacity = '0';
        setTimeout(() => {
            if (overlay) { overlay.style.display = 'none'; overlay.style.opacity = '1'; }
        }, 300);
    } catch (e) {
        console.error('Init failed', e);
        if (overlay) overlay.style.display = 'none';
        showToast('Failed to load saved settings.', 'error');
    }

    // Global keyboard shortcuts
    document.addEventListener('keydown', e => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') addWordRow();
        if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 'A' || e.key === 'a')) {
            e.preventDefault(); promptAdminKey();
        }
        if (e.key === 'Escape') {
            const modal = document.getElementById('modal-overlay');
            const modalOpen = modal && modal.style.display === 'flex';
            if (modalOpen) closeModal();
            const aiModal = document.getElementById('ai-modal-overlay');
            const aiOpen = aiModal && aiModal.style.display === 'flex';
            if (aiOpen) closeAIModal();
            // Escape closes whatever is on top: a dialog first, then the open phone drawer.
            if (!modalOpen && !aiOpen && !document.querySelector('dialog[open]')) closeSidebarOnNarrow();
        }
        const tag = document.activeElement?.tagName;
        const inText = tag === 'INPUT' || tag === 'TEXTAREA' || document.activeElement?.isContentEditable;
        if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey && !inText) {
            e.preventDefault(); undo(() => { saveState(); generateAll(); });
        }
        if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || (e.key === 'z' && e.shiftKey)) && !inText) {
            e.preventDefault(); redo(() => { saveState(); generateAll(); });
        }
        // 1-5 keys: jump to page (when not in a text field)
        if (!inText && !e.ctrlKey && !e.metaKey && !e.altKey) {
            const n = parseInt(e.key, 10);
            if (n >= 1 && n <= 6) showPage(n);
        }
    });

    // Flush pending saves immediately before the page unloads (bypasses 500ms debounce)
    window.addEventListener('beforeunload', saveStateNow);

    setupSidebarResize();
    setupToggleState();
    setupSortableList();
    setupDragAndDrop(file =>
        handleDroppedFile(
            file,
            (parsed) => { applyStateToDOM(parsed); generateAll(); },
            () => processImport(generateAll)
        )
    );
});

window.addEventListener('orientationchange', () => {
    setTimeout(() => {
        if (window.innerWidth <= 900) document.body.classList.add('sidebar-closed');
    }, 100);
});
