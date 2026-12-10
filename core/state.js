// =============================================================
// core/state.js — Single source of truth for all app state
// =============================================================
// State lives here; the DOM is a VIEW of this object, not the
// canonical store. saveState() serialises this directly.
// applyState() writes here first, then syncs the DOM.

export const state = {
    // --- Content ---
    words: [
        { word: 'GALAXY', clue: 'A system of millions of stars' },
        { word: 'PLANET', clue: 'Celestial body orbiting a star' },
        { word: 'ORBIT',  clue: 'The curved path of a celestial object' },
        { word: 'COMET',  clue: 'Object of ice and dust' },
        { word: 'NEBULA', clue: 'Cloud of gas and dust' },
        { word: 'GRAVITY',clue: 'Force that attracts objects' },
    ],

    // --- Generated puzzle data ---
    puzzleData: { ws: null, cw: null, scr: null, notes: null },

    // --- UI navigation ---
    activePage: 1,
    currentZoom: 1,

    // --- Watermark ---
    watermarkSrc: '',

    // --- Settings (mirrors sidebar controls) ---
    settings: {
        theme:          'light',
        title:          'Vocabulary Quiz',
        sub:            'Unit Review',
        font:           "'Inter', sans-serif",
        globalFontScale: 1,
        scales: { notes: 1, ws: 1, cw: 1, scr: 1, key: 1 },
        wsSize:         15,
        wsGridScale:    null,
        cwGridScale:    null,
        wsDiag:         true,
        wsBack:         true,
        wsInternalGrid: false,
        wsOpacity:      1,
        wsLineWidth:    1,
        wsHardFiller:   false,
        wsCustomFillers:'',
        wsUseClues:     false,
        cwOpacity:      1,
        cwLineWidth:    1,
        cwShowBank:     false,
        // Retired. The compiler fits grid + clues on one sheet at 8-25 words,
        // and splitting them put the grid and its clues on two different
        // physical sheets when duplexed — students flipped paper for every
        // clue. Kept as a field only so saved sessions can be migrated off it.
        cwSeparateClues: false,
        scrShowHint:    false,
        scrShowBank:    true,   // word bank under the scramble (scaffolding)
        showExample:    true,
        showLetterCount: true,
        wmOpacity:      0.15,
        titleScale:     1,
        paperSize:      'a4',
        notesConfig: {
            termWidth:  27,
            showTerm:   true,
            showDef:    true,
            shuffle:    false,
        },
        opts: { ws: true, cw: true, scr: true, notes: true, key: true, blank: false },
        // Blank working page (opts.blank): ruled lines or a 5 mm grid, one or two columns.
        blankWorkPattern: 'lines',
        blankWorkLayout:  'full',
        // Duplex printing safety. A class set is almost always printed
        // double-sided, so a teacher key on the back of a student page hands
        // out the answers with the worksheet.
        keysAtEnd:      true,   // all answer keys in an appendix after every set
        duplexSafe:     true,   // pad each student set to an even page count
        setSeparator:   false,  // blank sheet after each set, to split a stack by eye
        pageOrder:      ['notes','ws','cw','scr','blank','key'],
        sidebarWidth:   '480px',
        aiConfig: {
            provider: 'google',
            model:    'gemini-2.0-flash',
            saveKey:  true,
        },
    },
};

// ---- Mutation helpers ----------------------------------------

export function setWords(newWords) {
    state.words = newWords;
}

export function setPuzzleData(newData) {
    state.puzzleData = newData;
}

export function setActivePage(n) {
    state.activePage = n;
}

export function setZoom(z) {
    state.currentZoom = Math.max(0.25, Math.min(2, z));
}

export function setWatermark(src) {
    state.watermarkSrc = src;
}

export function updateSetting(key, value) {
    state.settings[key] = value;
}

export function updateNestedSetting(parent, key, value) {
    if (state.settings[parent]) state.settings[parent][key] = value;
}

// ---- DOM sync helpers ----------------------------------------
// Read current DOM control values into state.settings so that
// saveState() never needs to touch the DOM.

export function syncSettingsFromDOM() {
    const getVal = (id, def) => {
        const el = document.getElementById(id);
        return el ? el.value : def;
    };
    const getChk = (id, def) => {
        const el = document.getElementById(id);
        return el ? el.checked : def;
    };

    const s = state.settings;
    s.theme          = document.body.getAttribute('data-theme') || 'light';
    s.title          = getVal('titleInput', s.title);
    s.sub            = getVal('subInput', s.sub);
    s.font           = getVal('fontSelect', s.font);
    s.globalFontScale= parseFloat(getVal('globalFontScale', s.globalFontScale));
    s.scales = {
        notes: parseFloat(getVal('scaleNotesFont', s.scales.notes)),
        ws:    parseFloat(getVal('scaleWSFont',    s.scales.ws)),
        cw:    parseFloat(getVal('scaleCWFont',    s.scales.cw)),
        scr:   parseFloat(getVal('scaleScrFont',   s.scales.scr)),
        key:   parseFloat(getVal('scaleKeyFont',   s.scales.key)),
    };
    s.wsSize         = parseInt(getVal('wsGridSize', s.wsSize), 10);
    const _wsgs = document.getElementById('scaleSearch');
    if (_wsgs) s.wsGridScale = parseInt(_wsgs.value, 10) || null;
    const _cwgs = document.getElementById('scaleCrossword');
    if (_cwgs) s.cwGridScale = parseInt(_cwgs.value, 10) || null;
    s.wsDiag         = getChk('wsDiag', s.wsDiag);
    s.wsBack         = getChk('wsBack', s.wsBack);
    s.wsInternalGrid = getChk('wsInternalGrid', s.wsInternalGrid);
    s.wsOpacity      = parseFloat(getVal('wsOpacity', s.wsOpacity));
    s.wsLineWidth    = parseFloat(getVal('wsLineWidth', s.wsLineWidth));
    s.wsHardFiller   = getChk('wsHardFiller', s.wsHardFiller);
    s.wsCustomFillers= getVal('wsCustomFillers', s.wsCustomFillers);
    s.wsUseClues     = getChk('wsUseClues', s.wsUseClues);
    s.cwOpacity      = parseFloat(getVal('cwOpacity', s.cwOpacity));
    s.cwLineWidth    = parseFloat(getVal('cwLineWidth', s.cwLineWidth));
    s.cwShowBank     = getChk('cwShowBank', s.cwShowBank);
    s.cwSeparateClues = false;   // retired; never read from the DOM
    s.keysAtEnd  = getChk('keysAtEnd',  s.keysAtEnd);
    s.duplexSafe = getChk('duplexSafe', s.duplexSafe);
    s.setSeparator = getChk('setSeparator', s.setSeparator);
    s.scrShowHint    = getChk('scrShowHint', s.scrShowHint);
    s.scrShowBank    = getChk('scrShowBank', s.scrShowBank);
    s.showExample    = getChk('showExample', s.showExample);
    s.showLetterCount = getChk('showLetterCount', s.showLetterCount);
    s.titleScale     = parseFloat(getVal('titleScale', s.titleScale));
    s.paperSize      = getVal('paperSize', s.paperSize);
    s.wmOpacity      = parseFloat(
        document.documentElement.style.getPropertyValue('--wm-opacity') || s.wmOpacity
    );
    s.notesConfig = {
        termWidth: parseFloat(getVal('notesTermWidth', s.notesConfig.termWidth)),
        showTerm:  getChk('notesShowTerm', s.notesConfig.showTerm),
        showDef:   getChk('notesShowDef',  s.notesConfig.showDef),
        shuffle:   getChk('notesShuffle',  s.notesConfig.shuffle),
    };
    s.opts = {
        ws:    getChk('sel-ws',    s.opts.ws),
        cw:    getChk('sel-cw',    s.opts.cw),
        scr:   getChk('sel-scr',   s.opts.scr),
        notes: getChk('sel-notes', s.opts.notes),
        key:   getChk('sel-key',   s.opts.key),
        blank: getChk('sel-blank', s.opts.blank),
    };
    s.blankWorkPattern = getVal('blankWorkPattern', s.blankWorkPattern);
    s.blankWorkLayout  = getVal('blankWorkLayout',  s.blankWorkLayout);
    // page order from sortable list
    const pol = document.querySelectorAll('#page-order-list .sortable-item');
    if (pol.length) s.pageOrder = Array.from(pol).map(el => el.dataset.page);
    s.sidebarWidth = document.documentElement.style.getPropertyValue('--sidebar-width') || s.sidebarWidth;
    s.aiConfig = {
        provider: getVal('aiProvider', s.aiConfig.provider),
        model:    getVal('aiModel',    s.aiConfig.model),
        saveKey:  getChk('aiSaveKey',  s.aiConfig.saveKey),
    };
}

// ---- Apply serialised state back to DOM ----------------------
export function applyStateToDOM(s) {
    const setVal = (id, val) => {
        const el = document.getElementById(id);
        if (el && val !== undefined) el.value = val;
    };
    const setChk = (id, val) => {
        const el = document.getElementById(id);
        if (el && val !== undefined) el.checked = val;
    };

    if (s.words && Array.isArray(s.words)) {
        state.words = s.words
            .filter(w => w && typeof w === 'object')
            .map(w => ({
                word: String(w.word || '').toUpperCase().replace(/[^A-Z]/g, ''),
                clue: String(w.clue || ''),
            }))
            .filter(w => w.word.length > 0);
    }

    // Restore watermark (can be saved at top level or inside settings)
    const wSrc = s.watermarkSrc || s.settings?.watermarkSrc;
    if (wSrc !== undefined) state.watermarkSrc = wSrc;

    // Merge settings
    if (s.settings || s /* legacy flat format */) {
        const src = s.settings || s; // support both new and legacy saves
        Object.assign(state.settings, src);
        // A session saved while the retired "clues on a separate page" option
        // was on would otherwise keep splitting the crossword forever.
        state.settings.cwSeparateClues = false;
        if (src.scales)      Object.assign(state.settings.scales,      src.scales);
        if (src.opts)        Object.assign(state.settings.opts,        src.opts);
        if (src.notesConfig) Object.assign(state.settings.notesConfig, src.notesConfig);
    }

    const cfg = state.settings;

    // Theme
    if (cfg.theme) {
        document.body.setAttribute('data-theme', cfg.theme);
        const bd = document.getElementById('btn-dark');
        if (bd) bd.innerHTML = cfg.theme === 'dark'
            ? '<i class="fas fa-sun"></i>'
            : '<i class="fas fa-moon"></i>';
    }

    setVal('titleInput',      cfg.title);
    setVal('subInput',        cfg.sub);
    setVal('fontSelect',      cfg.font);
    setVal('globalFontScale', cfg.globalFontScale);

    if (cfg.scales) {
        setVal('scaleNotesFont', cfg.scales.notes);
        setVal('scaleWSFont',    cfg.scales.ws);
        setVal('scaleCWFont',    cfg.scales.cw);
        setVal('scaleScrFont',   cfg.scales.scr);
        setVal('scaleKeyFont',   cfg.scales.key);
    }

    setVal('wsGridSize',     cfg.wsSize);
    if (cfg.wsGridScale) {
        setVal('scaleSearch', cfg.wsGridScale);
        const sp1 = document.getElementById('scaleSearchVal');
        if (sp1) sp1.textContent = cfg.wsGridScale;
    }
    if (cfg.cwGridScale) {
        setVal('scaleCrossword', cfg.cwGridScale);
        const sp2 = document.getElementById('scaleCrosswordVal');
        if (sp2) sp2.textContent = cfg.cwGridScale;
    }
    setChk('wsDiag',         cfg.wsDiag);
    setChk('wsBack',         cfg.wsBack);
    setChk('wsInternalGrid', cfg.wsInternalGrid);
    setVal('wsOpacity',      cfg.wsOpacity);
    setVal('wsLineWidth',    cfg.wsLineWidth);
    setChk('wsHardFiller',   cfg.wsHardFiller);
    setVal('wsCustomFillers',cfg.wsCustomFillers);
    setChk('wsUseClues',     cfg.wsUseClues);
    setVal('cwOpacity',      cfg.cwOpacity);
    setVal('cwLineWidth',    cfg.cwLineWidth);
    setChk('cwShowBank',     cfg.cwShowBank);
    setChk('keysAtEnd',  cfg.keysAtEnd !== false);
    setChk('duplexSafe', cfg.duplexSafe !== false);
    setChk('setSeparator', cfg.setSeparator === true);
    setChk('scrShowHint',    cfg.scrShowHint);
    setChk('scrShowBank',    cfg.scrShowBank !== false);
    setChk('showExample',    cfg.showExample);
    setChk('showLetterCount', cfg.showLetterCount !== false);
    setVal('titleScale',     cfg.titleScale);
    setVal('paperSize',      cfg.paperSize);

    if (cfg.wmOpacity !== undefined) {
        document.documentElement.style.setProperty('--wm-opacity', cfg.wmOpacity);
    }

    if (cfg.notesConfig) {
        setVal('notesTermWidth', cfg.notesConfig.termWidth);
        setChk('notesShowTerm',  cfg.notesConfig.showTerm);
        setChk('notesShowDef',   cfg.notesConfig.showDef);
        setChk('notesShuffle',   cfg.notesConfig.shuffle);
    }

    if (cfg.opts) {
        setChk('sel-ws',    cfg.opts.ws);
        setChk('sel-cw',    cfg.opts.cw);
        setChk('sel-scr',   cfg.opts.scr);
        setChk('sel-notes', cfg.opts.notes);
        setChk('sel-key',   cfg.opts.key);
        cfg.opts.blank = cfg.opts.blank ?? false;   // saved states from before the working page
        setChk('sel-blank', cfg.opts.blank);
    }
    setVal('blankWorkPattern', cfg.blankWorkPattern);
    setVal('blankWorkLayout',  cfg.blankWorkLayout);

    // Page order
    if (cfg.pageOrder && cfg.pageOrder.length > 0) {
        // A saved order from before the working page has no 'blank': put it just before the key.
        const order = cfg.pageOrder.slice();
        if (!order.includes('blank')) {
            const k = order.indexOf('key');
            order.splice(k < 0 ? order.length : k, 0, 'blank');
            cfg.pageOrder = order;
        }
        const list = document.getElementById('page-order-list');
        if (list) {
            const itemMap = {};
            Array.from(list.children).forEach(el => { itemMap[el.dataset.page] = el; });
            list.innerHTML = '';
            order.forEach(page => { if (itemMap[page]) list.appendChild(itemMap[page]); });
            Object.keys(itemMap).forEach(page => {
                if (!order.includes(page)) list.appendChild(itemMap[page]);
            });
        }
    }

    // '420px' was the old default. A saved copy of it must not pin the sheet to the old width.
    if (cfg.sidebarWidth && cfg.sidebarWidth !== '420px') {
        document.documentElement.style.setProperty('--sidebar-width', cfg.sidebarWidth);
    }

    if (cfg.aiConfig) {
        Object.assign(state.settings.aiConfig, cfg.aiConfig);
        setVal('aiProvider', cfg.aiConfig.provider);
        setVal('aiModel',    cfg.aiConfig.model);
        setChk('aiSaveKey',  cfg.aiConfig.saveKey);
    }

    if (s.zoom !== undefined || cfg.zoom !== undefined) {
        const z = s.zoom ?? cfg.zoom;
        state.currentZoom = Math.max(0.25, Math.min(2, parseFloat(z) || 1));
        document.querySelectorAll('.page').forEach(p => {
            p.style.transform = `scale(${state.currentZoom})`;
        });
    }
}
