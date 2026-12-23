// =============================================================
// ui/pageOrder.js — Sortable page-order list (drag + keyboard)
// =============================================================
import { saveState } from '../core/storage.js';

export function setupSortableList() {
    const sortList = document.getElementById('page-order-list');
    if (!sortList) return;

    let draggedItem = null;

    sortList.addEventListener('dragstart', e => {
        draggedItem = e.target.closest('.sortable-item');
        if (!draggedItem) return;
        e.dataTransfer.effectAllowed = 'move';
        setTimeout(() => draggedItem && draggedItem.classList.add('dragging'), 0);
    });

    sortList.addEventListener('dragend', () => {
        if (draggedItem) draggedItem.classList.remove('dragging');
        draggedItem = null;
        saveState();
    });

    sortList.addEventListener('dragover', e => {
        e.preventDefault();
        const currentItem = document.querySelector('.dragging');
        if (!currentItem) return;
        const afterElement = _getDragAfterElement(sortList, e.clientY);
        if (afterElement == null) sortList.appendChild(currentItem);
        else sortList.insertBefore(currentItem, afterElement);
    });

    const move = (item, step) => {
        const items = [...sortList.querySelectorAll('.sortable-item')];
        const to = items.indexOf(item) + step;
        if (to < 0 || to >= items.length) return false;
        sortList.insertBefore(item, step < 0 ? items[to] : items[to].nextSibling);
        saveState();
        return true;
    };

    // Arrow buttons: dragging does not work on a touch screen. CSS hides the arrow that has
    // nowhere to go, so focus moves to the other one.
    sortList.querySelectorAll('.sortable-item').forEach(item => {
        const name = item.querySelector('span')?.textContent.trim() ?? 'page';
        for (const [step, dir] of [[-1, 'up'], [1, 'down']]) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = `sortable-move sortable-move--${dir}`;
            btn.setAttribute('aria-label', `Move ${name} ${dir}`);
            btn.title = `Move ${dir}`;
            btn.innerHTML = `<i class="fas fa-chevron-${dir}" aria-hidden="true"></i>`;
            btn.addEventListener('click', () => {
                move(item, step);
                btn.focus();   // moving the row drops focus, so put it back on the arrow
                if (document.activeElement !== btn) {
                    item.querySelector(`.sortable-move:not(.sortable-move--${dir})`)?.focus();
                }
            });
            item.appendChild(btn);
        }
    });

    // Keyboard reorder: Alt+Up / Alt+Down
    sortList.querySelectorAll('.sortable-item').forEach(item => {
        item.setAttribute('tabindex', '0');
        item.addEventListener('keydown', e => {
            if (!e.altKey || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
            e.preventDefault();
            const items = [...sortList.querySelectorAll('.sortable-item')];
            const idx   = items.indexOf(item);
            if (e.key === 'ArrowUp'   && idx > 0)              sortList.insertBefore(item, items[idx - 1]);
            else if (e.key === 'ArrowDown' && idx < items.length - 1) sortList.insertBefore(items[idx + 1], item);
            item.focus();
            saveState();
        });
    });
}

function _getDragAfterElement(container, y) {
    const draggables = [...container.querySelectorAll('.sortable-item:not(.dragging)')];
    return draggables.reduce((closest, child) => {
        const box    = child.getBoundingClientRect();
        const offset = y - box.top - box.height / 2;
        if (offset < 0 && offset > closest.offset) return { offset, element: child };
        return closest;
    }, { offset: Number.NEGATIVE_INFINITY }).element;
}
