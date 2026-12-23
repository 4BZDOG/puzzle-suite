// =============================================================
// ui/sidebar.js — Sidebar resize handle & tab switching
// =============================================================
import { saveState } from '../core/storage.js';

export function setupSidebarResize() {
    const resizer = document.getElementById('sidebar-resizer');
    if (!resizer) return;

    let isResizing = false;

    resizer.addEventListener('mousedown', () => {
        isResizing = true;
        document.body.style.userSelect = 'none';
        document.body.style.cursor     = 'col-resize';
        resizer.classList.add('active');
    });

    document.addEventListener('mousemove', e => {
        if (!isResizing) return;
        const newWidth = Math.max(300, Math.min(650, e.clientX));
        document.documentElement.style.setProperty('--sidebar-width', newWidth + 'px');
    });

    document.addEventListener('mouseup', () => {
        if (isResizing) {
            isResizing = false;
            document.body.style.userSelect = '';
            document.body.style.cursor     = '';
            resizer.classList.remove('active');
            saveState();
        }
    });
}

export function toggleSidebar() {
    document.body.classList.toggle('sidebar-closed');
}

/** The sidebar is a drawer over the preview on a phone or tablet (the same 900 px breakpoint as the CSS). */
export function isNarrowScreen() {
    return typeof window !== 'undefined' && window.matchMedia('(max-width: 900px)').matches;
}

/** Close the open drawer on a narrow screen, and return focus to its menu button (its own controls are hidden now). */
export function closeSidebarOnNarrow() {
    if (!isNarrowScreen() || document.body.classList.contains('sidebar-closed')) return;
    document.body.classList.add('sidebar-closed');
    document.querySelector('.toggle-sidebar')?.focus();
}

/** The menu button says whether the sidebar is open, however it was opened or closed. */
export function setupToggleState() {
    const button = document.querySelector('.toggle-sidebar');
    if (!button) return;
    const sync = () => button.setAttribute('aria-expanded', String(!document.body.classList.contains('sidebar-closed')));
    new MutationObserver(sync).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    sync();
}

export function switchTab(t) {
    ['content', 'design', 'export'].forEach(x => {
        const el = document.getElementById('panel-' + x);
        if (el) el.style.display = 'none';
    });
    const pnl = document.getElementById('panel-' + t);
    if (pnl) pnl.style.display = 'block';

    document.querySelectorAll('.nav-tab').forEach(el => {
        const isActive = el.dataset.tab === t;
        el.classList.toggle('active', isActive);
        el.setAttribute('aria-selected', isActive ? 'true' : 'false');
        el.setAttribute('tabindex', isActive ? '0' : '-1');
    });
}
