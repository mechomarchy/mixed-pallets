import {
  DEFAULT_EDIT_PIN,
  TARGET_LEFT_ROWS,
  loadState,
  normalizeItem,
  normalizeState,
  parseNullableCount,
  parsePalletNumber,
  saveState,
  uid,
} from './data.js?v=2';
import {
  BoardSyncManager,
  DEFAULT_BOARD_ID,
  DEFAULT_FIREBASE_URL,
} from './sync.js?v=2';

// ---------- Application State ----------
const THEME_STORAGE_KEY = 'mixed-pallets:theme';
const EDIT_UNLOCKED_KEY = 'mixed-pallets:edit-unlocked:v1';
const VALID_THEMES = ['tokyo-night', 'nord', 'white'];
const THEME_META_COLORS = {
  'tokyo-night': '#13141c',
  nord: '#222730',
  white: '#f5f5f5',
};

const FIELD_ORDER = ['name', 'ordered', 'onHand', 'pallet'];

let state = loadState();
let activeFilter = 'all'; // 'all' | 'open'
let activeTheme = (() => {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    return VALID_THEMES.includes(saved) ? saved : 'nord';
  } catch {
    return 'nord';
  }
})();
let isEditUnlocked = (() => {
  try {
    return localStorage.getItem(EDIT_UNLOCKED_KEY) === 'true';
  } catch {
    return false;
  }
})();

let historyStack = [];
let openPopoverCtx = null;
let toastTimer = null;
let pendingRemoteState = null;
let isDraggingNow = false;
let syncManager = null;

// ---------- DOM References ----------
const leftCardEl = document.getElementById('leftCard');
const rightCardEl = document.getElementById('rightCard');
const shipDateInput = document.getElementById('shipDateInput');
const orderNumInput = document.getElementById('orderNumInput');
const clearOrderBtn = document.getElementById('clearOrderBtn');
const filterPillsEl = document.getElementById('filterPills');
const themeSwitcherEl = document.getElementById('themeSwitcher');
const themeColorMeta = document.getElementById('themeColorMeta');
const syncPillBtn = document.getElementById('syncPillBtn');
const syncLabelEl = document.getElementById('syncLabel');
const lockPillBtn = document.getElementById('lockPillBtn');
const lockIconEl = document.getElementById('lockIcon');
const lockLabelEl = document.getElementById('lockLabel');
const installAppBtn = document.getElementById('installAppBtn');

const popoverBackdrop = document.getElementById('popoverBackdrop');
const popoverEl = document.getElementById('popover');
const toastEl = document.getElementById('toast');

// ---------- History & Persistence ----------
function cloneState(s) {
  return JSON.parse(JSON.stringify(s));
}

function pushUndoSnapshot(snapshot = null) {
  historyStack.push(snapshot || cloneState(state));
  if (historyStack.length > 50) historyStack.shift();
}

function mutate(fn, toastMessage = null) {
  if (!isEditUnlocked) return;
  pushUndoSnapshot();
  fn();
  saveState(state);
  if (syncManager) syncManager.schedulePush();
  render();
  if (toastMessage) {
    showToast(toastMessage, true);
  }
}

function undo() {
  if (!isEditUnlocked) return;
  if (!historyStack.length) return;
  closePopover();
  state = historyStack.pop();
  saveState(state);
  if (syncManager) syncManager.schedulePush();
  render();
  showToast('Undid last change', false);
}

function setEditUnlocked(unlocked) {
  isEditUnlocked = Boolean(unlocked);
  try {
    localStorage.setItem(EDIT_UNLOCKED_KEY, isEditUnlocked ? 'true' : 'false');
  } catch {}
  applyEditLockUI();
  closePopover();
  render();
  if (isEditUnlocked && syncManager && syncManager.isConfigured()) {
    syncManager.pullNow(true).then((res) => {
      if (res?.ok && !res.hasData) {
        syncManager.pushNow();
      }
    });
  }
}

function applyEditLockUI() {
  document.body.classList.toggle('is-readonly', !isEditUnlocked);

  for (const inp of [shipDateInput, orderNumInput]) {
    if (inp) {
      inp.readOnly = !isEditUnlocked;
      inp.tabIndex = isEditUnlocked ? 0 : -1;
    }
  }

  if (lockPillBtn && lockIconEl && lockLabelEl) {
    lockPillBtn.classList.toggle('is-unlocked', isEditUnlocked);
    lockLabelEl.textContent = isEditUnlocked ? 'Edit' : 'View';
    lockPillBtn.title = isEditUnlocked
      ? 'Editing unlocked — click to lock or change PIN'
      : 'Read-only mode — click to unlock editing';
    lockIconEl.innerHTML = isEditUnlocked
      ? '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></svg>'
      : '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>';
  }
}

function canApplyRemoteNow() {
  if (isDraggingNow) return false;
  if (!popoverEl.hidden) return false;
  if (document.activeElement && document.activeElement.tagName === 'INPUT') return false;
  return true;
}

function applyPendingRemoteIfSafe() {
  if (!pendingRemoteState || !canApplyRemoteNow()) return;
  const incoming = pendingRemoteState;
  pendingRemoteState = null;
  state = normalizeState(incoming);
  saveState(state);
  render();
}

function showToast(message, showUndo = false) {
  clearTimeout(toastTimer);
  toastEl.innerHTML = '';
  const span = document.createElement('span');
  span.textContent = message;
  toastEl.appendChild(span);

  if (showUndo && historyStack.length > 0) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-undo';
    btn.textContent = 'Undo';
    btn.addEventListener('click', () => {
      toastEl.hidden = true;
      undo();
    });
    toastEl.appendChild(btn);
  }

  toastEl.hidden = false;
  toastTimer = setTimeout(() => {
    toastEl.hidden = true;
  }, 4200);
}

// ---------- SVG Icons ----------
function createCheckSvg() {
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('width', '19');
  svg.setAttribute('height', '19');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');

  const path = document.createElementNS(svgNS, 'path');
  path.setAttribute('d', 'M4.5 13.5L9.5 18.8L19.8 5.2');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '2.8');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(path);
  return svg;
}

function createDragSvg() {
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('width', '12');
  svg.setAttribute('height', '16');
  svg.setAttribute('viewBox', '0 0 12 16');
  svg.setAttribute('fill', 'currentColor');
  svg.setAttribute('aria-hidden', 'true');
  const coords = [
    [3.5, 3.5], [8.5, 3.5],
    [3.5, 8], [8.5, 8],
    [3.5, 12.5], [8.5, 12.5],
  ];
  for (const [cx, cy] of coords) {
    const c = document.createElementNS(svgNS, 'circle');
    c.setAttribute('cx', String(cx));
    c.setAttribute('cy', String(cy));
    c.setAttribute('r', '1.3');
    svg.appendChild(c);
  }
  return svg;
}

function createPencilSvg() {
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('width', '13');
  svg.setAttribute('height', '13');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.innerHTML =
    '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/>';
  return svg;
}

// ---------- Helpers ----------
function getAllItemsFlat() {
  return [
    ...(state.columns.left || []).map((item) => ({ col: 'left', item })),
    ...(state.columns.right || []).map((item) => ({ col: 'right', item })),
  ];
}

function getItem(colKey, itemId) {
  return (state.columns[colKey] || []).find((i) => i.id === itemId) || null;
}

function isOnHandMet(item) {
  return item.ordered !== null && item.ordered > 0 && item.onHand !== null && item.onHand >= item.ordered;
}

function isRowBlank(item) {
  return (
    !item.name.trim() &&
    item.ordered === null &&
    item.onHand === null &&
    !item.completed &&
    item.pallet === null
  );
}

function applyAutoCompletion(item, prevMet) {
  const nowMet = isOnHandMet(item);
  if (nowMet) {
    item.completed = true;
  } else if (prevMet && !nowMet) {
    item.completed = false;
  }
}

function matchesFilter(item) {
  if (activeFilter === 'all') return true;
  if (activeFilter === 'open') {
    return item.ordered !== null && item.ordered > 0 && !item.completed;
  }
  return true;
}

function getPalletColorClass(pallet) {
  if (!pallet || pallet < 1) return '';
  const bucket = ((pallet - 1) % 7) + 1;
  return `plt-${bucket}`;
}

function focusCell(itemId, field, selectAll = true) {
  const sel = `input[data-item-id="${CSS.escape(itemId)}"][data-field="${field}"]`;
  const el = document.querySelector(sel);
  if (!el) return false;
  el.focus();
  if (selectAll && el.value) {
    el.select();
  }
  return true;
}

// Update only the visual classes of a single row in-place (no DOM rebuild -> never drops focus!)
function syncRowVisuals(rowEl, item) {
  rowEl.classList.toggle('is-dimmed', !matchesFilter(item));

  const nameWrap = rowEl.querySelector('.product-name-wrap');
  if (nameWrap) {
    nameWrap.classList.toggle('state-complete', item.completed);
    nameWrap.classList.toggle(
      'state-ordered',
      !item.completed && item.ordered !== null && item.ordered > 0
    );
    nameWrap.classList.toggle(
      'is-unassigned',
      !item.completed && (item.ordered === null || item.ordered === 0)
    );
  }

  const orderedInput = rowEl.querySelector('input[data-field="ordered"]');
  if (orderedInput) {
    orderedInput.classList.toggle('is-empty', item.ordered === null);
  }

  const onHandInput = rowEl.querySelector('input[data-field="onHand"]');
  if (onHandInput) {
    onHandInput.classList.toggle('is-empty', item.onHand === null);
    onHandInput.classList.toggle('is-met', isOnHandMet(item));
  }

  const checkBtn = rowEl.querySelector('.check-btn');
  if (checkBtn) {
    checkBtn.classList.toggle('is-checked', item.completed);
    checkBtn.classList.toggle('is-unchecked', !item.completed);
    checkBtn.setAttribute('aria-pressed', String(item.completed));
    checkBtn.title = item.completed ? 'Complete (click to uncheck)' : 'Mark complete';
  }

  const palletInput = rowEl.querySelector('input[data-field="pallet"]');
  if (palletInput) {
    palletInput.classList.toggle('is-empty', item.pallet === null);
    for (let i = 1; i <= 7; i++) {
      palletInput.classList.remove(`plt-${i}`);
    }
    const cls = getPalletColorClass(item.pallet);
    if (cls) palletInput.classList.add(cls);
  }
}

// ---------- Column-First Keyboard Navigation Engine ----------
// Enter & Tab cycle TOP-TO-BOTTOM through the SAME column (Left 1..N -> Right 1..M)!
function handleColumnAdvance(colKey, itemId, field, direction, keyType) {
  const flat = getAllItemsFlat();
  const flatIdx = flat.findIndex((entry) => entry.item.id === itemId);
  if (flatIdx === -1) return;

  const currentItem = flat[flatIdx].item;

  // Special workflow for Product Name column when pressing Enter at the very end of the list:
  if (field === 'name' && direction === 1 && keyType === 'enter' && flatIdx === flat.length - 1) {
    // If the user hit Enter on a trailing blank row (finished typing names!), remove it & jump to Ordered #1!
    if (isRowBlank(currentItem) && flat.length > 1) {
      const firstId = flat[0].item.id;
      state.columns[colKey] = state.columns[colKey].filter((i) => i.id !== itemId);
      saveState(state);
      if (syncManager) syncManager.schedulePush();
      render();
      focusCell(firstId, 'ordered', true);
      return;
    }

    // Otherwise, append the next blank row seamlessly (flow into Right once Left hits TARGET_LEFT_ROWS!)
    if (currentItem.name.trim()) {
      const nextCol =
        colKey === 'left' &&
        state.columns.left.length >= TARGET_LEFT_ROWS &&
        state.columns.right.length === 0
          ? 'right'
          : colKey;
      const newItem = normalizeItem({ id: uid('mp'), name: '' });
      pushUndoSnapshot();
      state.columns[nextCol].push(newItem);
      saveState(state);
      if (syncManager) syncManager.schedulePush();
      render();
      focusCell(newItem.id, 'name', false);
      return;
    }
  }

  // Normal vertical movement within the same column across Left -> Right
  const nextFlatIdx = flatIdx + direction;
  if (nextFlatIdx >= 0 && nextFlatIdx < flat.length) {
    focusCell(flat[nextFlatIdx].item.id, field, true);
    return;
  }

  // Reached bottom or top of the current column:
  // On Tab or Enter (not Arrow keys), cleanly roll over to the next/previous column's top/bottom!
  if (keyType === 'tab' || keyType === 'enter') {
    const fieldIdx = FIELD_ORDER.indexOf(field);
    const nextFieldIdx = fieldIdx + direction;
    if (nextFieldIdx >= 0 && nextFieldIdx < FIELD_ORDER.length) {
      const targetEntry = direction === 1 ? flat[0] : flat[flat.length - 1];
      if (targetEntry) {
        focusCell(targetEntry.item.id, FIELD_ORDER[nextFieldIdx], true);
      }
      return;
    }
    // End of last column (Pallet) on Enter: blur cleanly
    if (keyType === 'enter' && direction === 1) {
      document.activeElement?.blur();
    }
  }
}

// ---------- Rendering ----------
function renderHeaderAndControls() {
  if (document.activeElement !== shipDateInput) {
    shipDateInput.value = state.shipDate || '';
  }
  if (document.activeElement !== orderNumInput) {
    orderNumInput.value = state.orderNumber || '';
  }

  for (const pill of filterPillsEl.querySelectorAll('.pill')) {
    pill.classList.toggle('active', pill.dataset.filter === activeFilter);
  }
}

function renderColumnCard(colKey, cardEl) {
  cardEl.innerHTML = '';

  // Minimal aligned column headers: Product | Ordered | On Hand | Done | Pallet
  const labels = document.createElement('div');
  labels.className = 'column-labels';
  labels.innerHTML = `
    <span class="col-lbl-drag" aria-hidden="true"></span>
    <span class="col-lbl-product">Product</span>
    <span class="col-lbl-center">Ordered</span>
    <span class="col-lbl-center">On Hand</span>
    <span class="col-lbl-center">Done</span>
    <span class="col-lbl-center">Pallet</span>
    <span class="col-lbl-edit" aria-hidden="true"></span>
  `;
  cardEl.appendChild(labels);

  const listEl = document.createElement('div');
  listEl.className = 'item-list';
  listEl.dataset.column = colKey;

  const items = state.columns[colKey] || [];
  if (items.length === 0) {
    const hint = document.createElement('div');
    hint.className = 'empty-col-hint';
    hint.textContent =
      colKey === 'right'
        ? `Items ${TARGET_LEFT_ROWS + 1}+ continue here automatically, or click + Add item`
        : 'Click + Add item to start your list';
    listEl.appendChild(hint);
  } else {
    for (let idx = 0; idx < items.length; idx++) {
      listEl.appendChild(renderItemRow(colKey, items[idx], idx));
    }
  }

  cardEl.appendChild(listEl);

  // Add Item Button (hidden in Read-Only mode via CSS)
  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'add-item-btn';
  addBtn.innerHTML = '<span>+</span><span>Add item</span>';
  addBtn.addEventListener('click', () => {
    if (!isEditUnlocked) return;
    const newItem = normalizeItem({ id: uid('mp'), name: '' });
    mutate(() => {
      state.columns[colKey].push(newItem);
    });
    focusCell(newItem.id, 'name', false);
  });
  cardEl.appendChild(addBtn);
}

function bindCellInputLifecycle(inputEl, colKey, itemId, field, rowEl) {
  let snapshotBeforeFocus = null;
  let valueBeforeFocus = null;

  inputEl.addEventListener('focus', () => {
    if (!isEditUnlocked) return;
    snapshotBeforeFocus = cloneState(state);
    const current = getItem(colKey, itemId);
    valueBeforeFocus = current ? current[field] : null;
    if (field !== 'name' && inputEl.value) {
      queueMicrotask(() => inputEl.select());
    }
  });

  inputEl.addEventListener('input', () => {
    if (!isEditUnlocked) return;
    const target = getItem(colKey, itemId);
    if (!target) return;

    if (field === 'name') {
      target.name = inputEl.value;
    } else if (field === 'ordered') {
      const cleaned = inputEl.value.replace(/[^0-9]/g, '');
      if (inputEl.value !== cleaned) inputEl.value = cleaned;
      const prevMet = isOnHandMet(target);
      target.ordered = parseNullableCount(cleaned);
      applyAutoCompletion(target, prevMet);
    } else if (field === 'onHand') {
      const cleaned = inputEl.value.replace(/[^0-9]/g, '');
      if (inputEl.value !== cleaned) inputEl.value = cleaned;
      const prevMet = isOnHandMet(target);
      target.onHand = parseNullableCount(cleaned);
      applyAutoCompletion(target, prevMet);
    } else if (field === 'pallet') {
      const cleaned = inputEl.value.replace(/[^0-9]/g, '').slice(0, 2);
      if (inputEl.value !== cleaned) inputEl.value = cleaned;
      target.pallet = parsePalletNumber(cleaned);
    }

    syncRowVisuals(rowEl, target);
    saveState(state);
    if (syncManager) syncManager.schedulePush();
  });

  inputEl.addEventListener('blur', () => {
    if (!isEditUnlocked) return;
    const target = getItem(colKey, itemId);
    if (target) {
      if (field === 'name') {
        const trimmed = inputEl.value.trim();
        if (target.name !== trimmed) {
          target.name = trimmed;
          inputEl.value = trimmed;
          saveState(state);
          if (syncManager) syncManager.schedulePush();
        }
      }
      if (snapshotBeforeFocus && target[field] !== valueBeforeFocus) {
        pushUndoSnapshot(snapshotBeforeFocus);
      }
    }
    snapshotBeforeFocus = null;
    setTimeout(applyPendingRemoteIfSafe, 140);
  });

  inputEl.addEventListener('keydown', (e) => {
    if (!isEditUnlocked) return;

    if (e.key === 'Enter') {
      e.preventDefault();
      // Commit snapshot if value changed before moving
      const target = getItem(colKey, itemId);
      if (target && snapshotBeforeFocus && target[field] !== valueBeforeFocus) {
        pushUndoSnapshot(snapshotBeforeFocus);
        snapshotBeforeFocus = null;
        valueBeforeFocus = target[field];
      }
      handleColumnAdvance(colKey, itemId, field, e.shiftKey ? -1 : 1, 'enter');
    } else if (e.key === 'Tab') {
      e.preventDefault();
      const target = getItem(colKey, itemId);
      if (target && snapshotBeforeFocus && target[field] !== valueBeforeFocus) {
        pushUndoSnapshot(snapshotBeforeFocus);
        snapshotBeforeFocus = null;
        valueBeforeFocus = target[field];
      }
      handleColumnAdvance(colKey, itemId, field, e.shiftKey ? -1 : 1, 'tab');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      handleColumnAdvance(colKey, itemId, field, 1, 'arrow');
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      handleColumnAdvance(colKey, itemId, field, -1, 'arrow');
    } else if (e.key === 'Escape') {
      e.preventDefault();
      const target = getItem(colKey, itemId);
      const flat = getAllItemsFlat();
      if (field === 'name' && target && isRowBlank(target) && flat.length > 1) {
        state.columns[colKey] = state.columns[colKey].filter((i) => i.id !== itemId);
        saveState(state);
        if (syncManager) syncManager.schedulePush();
        render();
        return;
      }
      inputEl.blur();
    } else if (e.key === 'Backspace' && field === 'name' && inputEl.value === '') {
      const flat = getAllItemsFlat();
      const target = getItem(colKey, itemId);
      if (target && isRowBlank(target) && flat.length > 1) {
        e.preventDefault();
        const flatIdx = flat.findIndex((entry) => entry.item.id === itemId);
        const prevEntry = flat[Math.max(0, flatIdx - 1)];
        pushUndoSnapshot();
        state.columns[colKey] = state.columns[colKey].filter((i) => i.id !== itemId);
        saveState(state);
        if (syncManager) syncManager.schedulePush();
        render();
        if (prevEntry && prevEntry.item.id !== itemId) {
          focusCell(prevEntry.item.id, 'name', false);
        }
      }
    }
  });
}

function renderItemRow(colKey, item, index) {
  const row = document.createElement('div');
  row.className = 'item-row';
  row.dataset.column = colKey;
  row.dataset.itemId = item.id;
  row.dataset.index = String(index);

  // 1. Drag Handle
  const handle = document.createElement('button');
  handle.type = 'button';
  handle.className = 'drag-handle';
  handle.tabIndex = -1;
  handle.title = 'Drag to reorder or move between columns (or Alt+Arrows)';
  handle.setAttribute('aria-label', `Reorder ${item.name || 'item'}`);
  handle.appendChild(createDragSvg());
  handle.addEventListener('pointerdown', (e) => startItemPointerDrag(e, colKey, item.id, row));
  handle.addEventListener('keydown', (e) => {
    if (!isEditUnlocked || !e.altKey) return;
    if (e.key === 'ArrowUp' && index > 0) {
      e.preventDefault();
      nudgeItem(colKey, index, -1);
    } else if (e.key === 'ArrowDown' && index < state.columns[colKey].length - 1) {
      e.preventDefault();
      nudgeItem(colKey, index, 1);
    } else if (e.key === 'ArrowLeft' && colKey === 'right') {
      e.preventDefault();
      moveItemToColumn(colKey, item.id, 'left');
    } else if (e.key === 'ArrowRight' && colKey === 'left') {
      e.preventDefault();
      moveItemToColumn(colKey, item.id, 'right');
    }
  });
  row.appendChild(handle);

  // 2. Product Name Framed Inline Input
  const nameWrap = document.createElement('div');
  nameWrap.className = 'product-name-wrap';

  const nameInput = document.createElement('input');
  nameInput.type = 'text';
  nameInput.className = 'cell-name-input';
  nameInput.dataset.itemId = item.id;
  nameInput.dataset.field = 'name';
  nameInput.value = item.name;
  nameInput.placeholder = 'Product name…';
  nameInput.autocomplete = 'off';
  nameInput.spellcheck = false;
  nameInput.enterKeyHint = 'next';
  nameInput.readOnly = !isEditUnlocked;
  nameInput.tabIndex = isEditUnlocked ? 0 : -1;
  nameInput.setAttribute('aria-label', `Product name ${index + 1}`);
  bindCellInputLifecycle(nameInput, colKey, item.id, 'name', row);
  nameWrap.appendChild(nameInput);
  row.appendChild(nameWrap);

  // 3. Ordered Inline Numeric Input (Green)
  const orderedInput = document.createElement('input');
  orderedInput.type = 'text';
  orderedInput.inputMode = 'numeric';
  orderedInput.className = 'cell-num-input is-ordered';
  orderedInput.dataset.itemId = item.id;
  orderedInput.dataset.field = 'ordered';
  orderedInput.value = item.ordered === null ? '' : String(item.ordered);
  orderedInput.placeholder = '—';
  orderedInput.autocomplete = 'off';
  orderedInput.enterKeyHint = 'next';
  orderedInput.readOnly = !isEditUnlocked;
  orderedInput.tabIndex = isEditUnlocked ? 0 : -1;
  orderedInput.setAttribute('aria-label', `${item.name || 'Item'} ordered count`);
  bindCellInputLifecycle(orderedInput, colKey, item.id, 'ordered', row);
  row.appendChild(orderedInput);

  // 4. On Hand Inline Numeric Input
  const onHandInput = document.createElement('input');
  onHandInput.type = 'text';
  onHandInput.inputMode = 'numeric';
  onHandInput.className = 'cell-num-input is-onhand';
  onHandInput.dataset.itemId = item.id;
  onHandInput.dataset.field = 'onHand';
  onHandInput.value = item.onHand === null ? '' : String(item.onHand);
  onHandInput.placeholder = '—';
  onHandInput.autocomplete = 'off';
  onHandInput.enterKeyHint = 'next';
  onHandInput.readOnly = !isEditUnlocked;
  onHandInput.tabIndex = isEditUnlocked ? 0 : -1;
  onHandInput.setAttribute('aria-label', `${item.name || 'Item'} on hand count`);
  bindCellInputLifecycle(onHandInput, colKey, item.id, 'onHand', row);
  row.appendChild(onHandInput);

  // 5. Complete Checkmark Button (One-Click Toggle)
  const checkCell = document.createElement('div');
  checkCell.className = 'check-cell';
  const checkBtn = document.createElement('button');
  checkBtn.type = 'button';
  checkBtn.className = 'check-btn';
  checkBtn.tabIndex = -1;
  checkBtn.setAttribute('aria-label', `Toggle complete for ${item.name || 'item'}`);
  checkBtn.appendChild(createCheckSvg());
  checkBtn.addEventListener('click', () => {
    if (!isEditUnlocked) return;
    pushUndoSnapshot();
    const target = getItem(colKey, item.id);
    if (!target) return;
    target.completed = !target.completed;
    syncRowVisuals(row, target);
    saveState(state);
    if (syncManager) syncManager.schedulePush();
  });
  checkCell.appendChild(checkBtn);
  row.appendChild(checkCell);

  // 6. Pallet Assignment Inline Input (1–7+)
  const palletInput = document.createElement('input');
  palletInput.type = 'text';
  palletInput.inputMode = 'numeric';
  palletInput.maxLength = 2;
  palletInput.className = 'cell-pallet-input';
  palletInput.dataset.itemId = item.id;
  palletInput.dataset.field = 'pallet';
  palletInput.value = item.pallet === null ? '' : String(item.pallet);
  palletInput.placeholder = '—';
  palletInput.autocomplete = 'off';
  palletInput.enterKeyHint = 'next';
  palletInput.readOnly = !isEditUnlocked;
  palletInput.tabIndex = isEditUnlocked ? 0 : -1;
  palletInput.setAttribute('aria-label', `${item.name || 'Item'} pallet number`);
  bindCellInputLifecycle(palletInput, colKey, item.id, 'pallet', row);
  row.appendChild(palletInput);

  // 7. Row Edit / Quick Pallet Picker / Delete Button
  const editBtn = document.createElement('button');
  editBtn.type = 'button';
  editBtn.className = 'row-edit-btn';
  editBtn.tabIndex = -1;
  editBtn.title = 'Edit item, pick pallet, or delete';
  editBtn.setAttribute('aria-label', `Edit ${item.name || 'item'}`);
  editBtn.appendChild(createPencilSvg());
  editBtn.addEventListener('click', () => {
    if (!isEditUnlocked) return;
    openItemEditPopover(colKey, item.id, editBtn);
  });
  row.appendChild(editBtn);

  syncRowVisuals(row, item);
  return row;
}

function render() {
  renderHeaderAndControls();
  renderColumnCard('left', leftCardEl);
  renderColumnCard('right', rightCardEl);
}

// ---------- Popover Positioning & Lifecycle ----------
function positionPopover(anchorEl) {
  const rect = anchorEl.getBoundingClientRect();
  popoverEl.hidden = false;
  popoverBackdrop.hidden = false;

  const popRect = popoverEl.getBoundingClientRect();
  const pad = 12;

  let top = rect.bottom + 8;
  if (top + popRect.height > window.innerHeight - pad) {
    top = Math.max(pad, rect.top - popRect.height - 8);
  }
  if (top + popRect.height > window.innerHeight - pad) {
    top = Math.max(pad, window.innerHeight - popRect.height - pad);
  }

  let left = rect.left;
  if (left + popRect.width > window.innerWidth - pad) {
    left = window.innerWidth - popRect.width - pad;
  }
  left = Math.max(pad, left);

  popoverEl.style.top = `${Math.round(top)}px`;
  popoverEl.style.left = `${Math.round(left)}px`;
}

function closePopover() {
  openPopoverCtx = null;
  popoverEl.hidden = true;
  popoverBackdrop.hidden = true;
  popoverEl.innerHTML = '';
  popoverEl.onkeydown = null;
  queueMicrotask(applyPendingRemoteIfSafe);
}

popoverBackdrop.addEventListener('click', closePopover);

// ---------- Full Item Edit Popover (Quick 1-7 Pallet Picker, Move Col, Delete) ----------
function openItemEditPopover(colKey, itemId, anchorEl) {
  const item = getItem(colKey, itemId);
  if (!item) return;
  openPopoverCtx = { type: 'item', colKey, itemId, anchorEl };

  const draft = { ...item, column: colKey };

  const renderEditBody = () => {
    const palletButtons = [1, 2, 3, 4, 5, 6, 7]
      .map(
        (num) =>
          `<button type="button" class="pallet-pick-btn ${draft.pallet === num ? 'is-selected' : ''}" data-pick-pallet="${num}">${num}</button>`
      )
      .join('');

    popoverEl.innerHTML = `
      <div class="pop-header">
        <div>
          <h3 class="pop-title">${escapeHtml(draft.name || 'Edit Item')}</h3>
          <div class="pop-subtitle">${draft.column === 'left' ? 'Left Column' : 'Right Column'}</div>
        </div>
        <button type="button" class="pop-close" data-close aria-label="Close">&times;</button>
      </div>

      <div class="pop-section">
        <label class="pop-label" for="popItemName">Product Name</label>
        <input id="popItemName" type="text" class="pop-input" value="${escapeAttr(draft.name)}" placeholder="Product name" autocomplete="off" />
      </div>

      <div class="pop-section" style="display:grid; grid-template-columns:1fr 1fr; gap:10px;">
        <div>
          <label class="pop-label" for="popOrdered">Ordered</label>
          <input id="popOrdered" type="text" inputmode="numeric" class="pop-input center ink-green" value="${draft.ordered === null ? '' : draft.ordered}" placeholder="—" autocomplete="off" />
        </div>
        <div>
          <label class="pop-label" for="popOnHand">On Hand</label>
          <input id="popOnHand" type="text" inputmode="numeric" class="pop-input center ink-blue" value="${draft.onHand === null ? '' : draft.onHand}" placeholder="—" autocomplete="off" />
        </div>
      </div>

      <div class="pop-section">
        <span class="pop-label">Mixed Pallet #</span>
        <div class="pallet-picker-row">
          ${palletButtons}
          <button type="button" class="pallet-pick-btn ${draft.pallet === null ? 'is-selected' : ''}" data-pick-pallet="" title="Unassign pallet">—</button>
        </div>
      </div>

      <div class="pop-section">
        <span class="pop-label">Column</span>
        <div class="segment-group">
          <button type="button" class="seg-btn ${draft.column === 'left' ? 'active' : ''}" data-item-col="left">
            <span>Left Column</span>
            <small>← Left</small>
          </button>
          <button type="button" class="seg-btn ${draft.column === 'right' ? 'active' : ''}" data-item-col="right">
            <span>Right Column</span>
            <small>Right →</small>
          </button>
        </div>
      </div>

      <div class="pop-section">
        <button type="button" class="chip-toggle ${draft.completed ? 'active-check' : ''}" data-toggle-done style="width:100%;">
          ${draft.completed ? '✓ Marked Complete' : 'Mark Complete'}
        </button>
      </div>

      <div class="pop-footer">
        <button type="button" class="btn-danger-ghost" data-delete-item>Delete item</button>
        <button type="button" class="btn-primary" data-save-item>Save</button>
      </div>
    `;

    popoverEl.querySelector('[data-close]').addEventListener('click', closePopover);

    const nameInput = popoverEl.querySelector('#popItemName');
    const orderedInput = popoverEl.querySelector('#popOrdered');
    const onHandInput = popoverEl.querySelector('#popOnHand');

    const syncDraftInputs = () => {
      draft.name = nameInput.value;
      draft.ordered = parseNullableCount(orderedInput.value);
      draft.onHand = parseNullableCount(onHandInput.value);
    };

    for (const pBtn of popoverEl.querySelectorAll('[data-pick-pallet]')) {
      pBtn.addEventListener('click', () => {
        syncDraftInputs();
        draft.pallet = parsePalletNumber(pBtn.dataset.pickPallet);
        renderEditBody();
      });
    }

    for (const colBtn of popoverEl.querySelectorAll('[data-item-col]')) {
      colBtn.addEventListener('click', () => {
        syncDraftInputs();
        draft.column = colBtn.dataset.itemCol === 'right' ? 'right' : 'left';
        renderEditBody();
      });
    }

    popoverEl.querySelector('[data-toggle-done]').addEventListener('click', () => {
      syncDraftInputs();
      draft.completed = !draft.completed;
      renderEditBody();
    });

    popoverEl.querySelector('[data-delete-item]').addEventListener('click', () => {
      const removedName = item.name || 'item';
      closePopover();
      mutate(() => {
        state.columns[colKey] = state.columns[colKey].filter((i) => i.id !== itemId);
      }, `Deleted "${removedName}"`);
    });

    const saveItem = () => {
      syncDraftInputs();
      const prevMet = isOnHandMet(item);
      const nextItem = normalizeItem({
        id: item.id,
        name: draft.name.trim(),
        ordered: draft.ordered,
        onHand: draft.onHand,
        completed: draft.completed,
        pallet: draft.pallet,
      });
      if (draft.ordered !== item.ordered || draft.onHand !== item.onHand) {
        if (draft.completed === item.completed) {
          applyAutoCompletion(nextItem, prevMet);
        }
      }

      mutate(() => {
        if (draft.column === colKey) {
          const list = state.columns[colKey];
          const idx = list.findIndex((i) => i.id === itemId);
          if (idx !== -1) list[idx] = nextItem;
        } else {
          state.columns[colKey] = state.columns[colKey].filter((i) => i.id !== itemId);
          state.columns[draft.column].push(nextItem);
        }
      });
      closePopover();
    };

    popoverEl.querySelector('[data-save-item]').addEventListener('click', saveItem);
    popoverEl.onkeydown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closePopover();
      } else if (e.key === 'Enter' && e.target.tagName === 'INPUT') {
        e.preventDefault();
        saveItem();
      }
    };
  };

  renderEditBody();
  positionPopover(anchorEl);
}

// ---------- Cross-Column Pointer Drag-and-Drop (Live FLIP Sorting + Dashed Landing Slot) ----------
function nudgeItem(colKey, index, delta) {
  const nextIndex = index + delta;
  const list = state.columns[colKey];
  if (nextIndex < 0 || nextIndex >= list.length) return;
  mutate(() => {
    const [moved] = state.columns[colKey].splice(index, 1);
    state.columns[colKey].splice(nextIndex, 0, moved);
  });
}

function moveItemToColumn(fromCol, itemId, toCol) {
  if (fromCol === toCol) return;
  mutate(() => {
    const idx = state.columns[fromCol].findIndex((i) => i.id === itemId);
    if (idx === -1) return;
    const [moved] = state.columns[fromCol].splice(idx, 1);
    state.columns[toCol].push(moved);
  });
}

function startItemPointerDrag(e, colKey, itemId, rowEl) {
  if (!isEditUnlocked) return;
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  e.preventDefault();
  closePopover();
  document.activeElement?.blur();

  const leftList = leftCardEl.querySelector('.item-list');
  const rightList = rightCardEl.querySelector('.item-list');
  if (!leftList || !rightList) return;

  const rect = rowEl.getBoundingClientRect();
  const offsetX = e.clientX - rect.left;
  const offsetY = e.clientY - rect.top;

  const serializeOrder = () =>
    'L:' +
    state.columns.left.map((i) => i.id).join(',') +
    '|R:' +
    state.columns.right.map((i) => i.id).join(',');
  const initialOrderKey = serializeOrder();

  const ghost = rowEl.cloneNode(true);
  ghost.classList.add('drag-ghost');
  ghost.style.width = `${rect.width}px`;
  ghost.style.left = `${rect.left}px`;
  ghost.style.top = `${rect.top}px`;
  document.body.appendChild(ghost);

  rowEl.classList.add('is-placeholder');
  document.body.classList.add('is-reordering');
  isDraggingNow = true;

  const animateShift = (mutateDom) => {
    const allSiblings = [
      ...Array.from(leftList.querySelectorAll('.item-row')),
      ...Array.from(rightList.querySelectorAll('.item-row')),
    ].filter((el) => el !== rowEl);
    const before = new Map(allSiblings.map((el) => [el, el.getBoundingClientRect()]));
    mutateDom();
    for (const el of allSiblings) {
      const prev = before.get(el);
      const next = el.getBoundingClientRect();
      const dx = prev.left - next.left;
      const dy = prev.top - next.top;
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
        el.style.transition = 'none';
        el.style.transform = `translate(${dx}px, ${dy}px)`;
        el.getBoundingClientRect();
        el.style.transition = 'transform 140ms cubic-bezier(0.2, 0.8, 0.2, 1)';
        el.style.transform = '';
      }
    }
  };

  const onMove = (ev) => {
    ghost.style.left = `${ev.clientX - offsetX}px`;
    ghost.style.top = `${ev.clientY - offsetY}px`;

    const leftRect = leftList.getBoundingClientRect();
    const rightRect = rightList.getBoundingClientRect();
    const isSingleCol = Math.abs(leftRect.left - rightRect.left) < 40;

    let targetList = rowEl.parentElement;
    if (isSingleCol) {
      const splitY = (leftRect.bottom + rightRect.top) / 2;
      targetList = ev.clientY <= splitY ? leftList : rightList;
    } else {
      const splitX = (leftRect.right + rightRect.left) / 2;
      targetList = ev.clientX <= splitX ? leftList : rightList;
    }

    // Remove empty hint inside target list if moving into an empty column
    const emptyHint = targetList.querySelector('.empty-col-hint');
    if (emptyHint) emptyHint.remove();

    const siblings = Array.from(targetList.querySelectorAll('.item-row')).filter(
      (el) => el !== rowEl
    );
    let insertBeforeEl = null;
    for (const sib of siblings) {
      const sRect = sib.getBoundingClientRect();
      if (ev.clientY < sRect.top + sRect.height / 2) {
        insertBeforeEl = sib;
        break;
      }
    }

    const alreadyInPlace =
      rowEl.parentElement === targetList && rowEl.nextElementSibling === insertBeforeEl;
    if (!alreadyInPlace) {
      animateShift(() => {
        targetList.insertBefore(rowEl, insertBeforeEl);
      });
    }
  };

  const onUp = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);

    const newLeftIds = Array.from(leftList.querySelectorAll('.item-row')).map(
      (el) => el.dataset.itemId
    );
    const newRightIds = Array.from(rightList.querySelectorAll('.item-row')).map(
      (el) => el.dataset.itemId
    );

    rowEl.classList.remove('is-placeholder');
    for (const el of document.querySelectorAll('.item-row')) {
      el.style.transition = '';
      el.style.transform = '';
    }
    ghost.remove();
    document.body.classList.remove('is-reordering');
    isDraggingNow = false;

    const byId = new Map([
      ...state.columns.left.map((i) => [i.id, i]),
      ...state.columns.right.map((i) => [i.id, i]),
    ]);
    const nextLeft = newLeftIds.map((id) => byId.get(id)).filter(Boolean);
    const nextRight = newRightIds.map((id) => byId.get(id)).filter(Boolean);
    const nextKey =
      'L:' + nextLeft.map((i) => i.id).join(',') + '|R:' + nextRight.map((i) => i.id).join(',');

    if (nextKey !== initialOrderKey) {
      mutate(() => {
        state.columns.left = nextLeft;
        state.columns.right = nextRight;
      });
    } else {
      render();
      applyPendingRemoteIfSafe();
    }
  };

  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
}

// ---------- Header Inputs & Filter Controls ----------
function bindTopInput(inputEl, fieldKey) {
  let before = '';
  inputEl.addEventListener('focus', () => {
    before = state[fieldKey] || '';
  });
  inputEl.addEventListener('change', () => {
    if (!isEditUnlocked) {
      inputEl.value = state[fieldKey] || '';
      return;
    }
    const val = inputEl.value.trim();
    if (val !== before) {
      mutate(() => {
        state[fieldKey] = val;
      });
    }
  });
  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') inputEl.blur();
  });
}

bindTopInput(shipDateInput, 'shipDate');
bindTopInput(orderNumInput, 'orderNumber');

filterPillsEl.addEventListener('click', (e) => {
  const btn = e.target.closest('.pill');
  if (!btn) return;
  activeFilter = btn.dataset.filter;
  render();
});

// ---------- Confirmation-Protected Clear Popover (Fresh Week Template OR Counts Only) ----------
function openClearPopover(anchorEl) {
  if (!isEditUnlocked) return;
  openPopoverCtx = { type: 'clear', anchorEl };

  const allItems = [...state.columns.left, ...state.columns.right];
  let clearMode = 'all'; // 'all' | 'counts'

  const renderClearBody = () => {
    popoverEl.innerHTML = `
      <div class="pop-header">
        <div>
          <h3 class="pop-title">Start Fresh / Clear List</h3>
          <div class="pop-subtitle">${allItems.length} product${allItems.length === 1 ? '' : 's'} currently on sheet</div>
        </div>
        <button type="button" class="pop-close" data-close aria-label="Close">&times;</button>
      </div>

      <div class="pop-section">
        <label class="clear-mode-card ${clearMode === 'all' ? 'is-selected' : ''}">
          <input type="radio" name="clearMode" value="all" ${clearMode === 'all' ? 'checked' : ''} />
          <div>
            <div class="clear-mode-title">Clear entire list (Fresh week)</div>
            <div class="clear-mode-desc">Removes all products, counts, checkmarks, and pallets so you can rapid-type this week's new list.</div>
          </div>
        </label>

        <label class="clear-mode-card ${clearMode === 'counts' ? 'is-selected' : ''}">
          <input type="radio" name="clearMode" value="counts" ${clearMode === 'counts' ? 'checked' : ''} />
          <div>
            <div class="clear-mode-title">Clear counts only (Keep products)</div>
            <div class="clear-mode-desc">Keeps existing product names and clears Ordered, On Hand, Done, and Pallet numbers.</div>
          </div>
        </label>
      </div>

      <div class="pop-section">
        <label class="clear-opt-row">
          <input type="checkbox" id="clearHeaderChk" />
          <span>Also clear Ship Date &amp; Order #</span>
        </label>
      </div>

      <div class="pop-footer">
        <button type="button" class="btn-secondary" data-close>Cancel</button>
        <button type="button" class="btn-danger-solid" data-confirm-clear>
          ${clearMode === 'all' ? 'Clear entire list' : 'Clear counts'}
        </button>
      </div>
    `;

    for (const btn of popoverEl.querySelectorAll('[data-close]')) {
      btn.addEventListener('click', closePopover);
    }

    for (const radio of popoverEl.querySelectorAll('input[name="clearMode"]')) {
      radio.addEventListener('change', () => {
        clearMode = radio.value;
        renderClearBody();
      });
    }

    popoverEl.querySelector('[data-confirm-clear]').addEventListener('click', () => {
      const clearHeader = Boolean(popoverEl.querySelector('#clearHeaderChk')?.checked);
      closePopover();

      if (clearMode === 'all') {
        const firstEmpty = normalizeItem({ id: uid('mp'), name: '' });
        mutate(() => {
          state.columns.left = [firstEmpty];
          state.columns.right = [];
          if (clearHeader) {
            state.shipDate = '';
            state.orderNumber = '';
          }
        }, 'Cleared list for a fresh week');
        focusCell(firstEmpty.id, 'name', false);
      } else {
        mutate(() => {
          for (const col of ['left', 'right']) {
            for (const item of state.columns[col]) {
              item.ordered = null;
              item.onHand = null;
              item.completed = false;
              item.pallet = null;
            }
          }
          if (clearHeader) {
            state.shipDate = '';
            state.orderNumber = '';
          }
        }, `Cleared counts (${allItems.length} products kept)`);
      }
    });

    popoverEl.onkeydown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closePopover();
      }
    };
  };

  renderClearBody();
  positionPopover(anchorEl);
}

clearOrderBtn.addEventListener('click', () => openClearPopover(clearOrderBtn));

// ---------- Theme Switcher (Per-Device Local) ----------
function applyTheme(themeName) {
  if (!VALID_THEMES.includes(themeName)) return;
  activeTheme = themeName;
  document.documentElement.setAttribute('data-theme', themeName);
  if (themeColorMeta && THEME_META_COLORS[themeName]) {
    themeColorMeta.setAttribute('content', THEME_META_COLORS[themeName]);
  }
  try {
    localStorage.setItem(THEME_STORAGE_KEY, themeName);
  } catch {}
  for (const chip of themeSwitcherEl.querySelectorAll('.theme-chip')) {
    chip.classList.toggle('active', chip.dataset.themeChoice === themeName);
  }
}

themeSwitcherEl.addEventListener('click', (e) => {
  const btn = e.target.closest('.theme-chip');
  if (!btn) return;
  applyTheme(btn.dataset.themeChoice);
});

applyTheme(activeTheme);

// ---------- Keyboard Shortcuts ----------
document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
    if (document.activeElement?.tagName === 'INPUT') return;
    e.preventDefault();
    undo();
  } else if (e.key === 'Escape') {
    if (!popoverEl.hidden) closePopover();
  }
});

// ---------- Escaping Helpers ----------
function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeAttr(str) {
  return escapeHtml(str).replace(/'/g, '&#39;');
}

// ---------- PWA Service Worker & Install Prompt ----------
let deferredInstallPrompt = null;

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  if (installAppBtn) installAppBtn.hidden = false;
});

window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  if (installAppBtn) installAppBtn.hidden = true;
  showToast('Mixed Pallets installed!', false);
});

if (installAppBtn) {
  installAppBtn.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    const choice = await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    if (choice.outcome === 'accepted') {
      installAppBtn.hidden = true;
    }
  });
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('Service worker registration failed:', err);
    });
  });
}

// ---------- Live Sync Popover & Initialization ----------
function updateSyncPill(info) {
  if (!syncPillBtn || !syncLabelEl) return;
  syncPillBtn.classList.remove('is-live', 'is-connecting', 'is-offline', 'is-permission', 'is-error');
  if (info.status === 'live') {
    syncPillBtn.classList.add('is-live');
    syncLabelEl.textContent = 'Live';
  } else if (info.status === 'connecting') {
    syncPillBtn.classList.add('is-connecting');
    syncLabelEl.textContent = 'Syncing…';
  } else if (info.status === 'offline') {
    syncPillBtn.classList.add('is-offline');
    syncLabelEl.textContent = 'Offline';
  } else if (info.status === 'permission') {
    syncPillBtn.classList.add('is-permission');
    syncLabelEl.textContent = 'Setup Sync';
  } else if (info.status === 'error') {
    syncPillBtn.classList.add('is-error');
    syncLabelEl.textContent = 'Sync Error';
  } else {
    syncLabelEl.textContent = 'Local';
  }
  syncPillBtn.title = `${info.message} — click for sync settings`;
}

function openSyncPopover(anchorEl) {
  openPopoverCtx = { type: 'sync', anchorEl };

  const cfg = syncManager.config;
  const st = syncManager.status;
  const shareUrl = syncManager.buildShareLink();
  const ruleSnippet = `"mixed_pallets": {\n  "$boardId": {\n    ".read": true,\n    ".write": true\n  }\n}`;

  popoverEl.innerHTML = `
    <div class="pop-header">
      <div>
        <h3 class="pop-title">Live Multi-Device Sync</h3>
        <div class="pop-subtitle">${escapeHtml(syncManager.statusMessage)}</div>
      </div>
      <button type="button" class="pop-close" data-close aria-label="Close">&times;</button>
    </div>

    ${
      st === 'permission'
        ? `
      <div class="pop-section">
        <div class="sync-alert">
          <strong>One-time Firebase rule needed:</strong><br/>
          Open your Firebase Realtime Database Rules for <code>scrabble-scorekeeper-9949c</code> and add this next to <code>"scrabble_rooms"</code> and <code>"order_boards"</code>, then click <strong>Publish</strong> and <strong>Sync now</strong>:
          <div class="rule-code-box">${escapeHtml(ruleSnippet)}</div>
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button type="button" class="btn-secondary" data-copy-rule>Copy rule</button>
            <a class="btn-secondary" style="text-decoration:none; display:inline-flex; align-items:center;" href="https://console.firebase.google.com/project/scrabble-scorekeeper-9949c/database/scrabble-scorekeeper-9949c-default-rtdb/rules" target="_blank" rel="noopener">Open Firebase Rules ↗</a>
          </div>
        </div>
      </div>
    `
        : ''
    }

    <div class="pop-section">
      <div class="toggle-card ${cfg.enabled ? 'is-on' : ''}">
        <label class="toggle-row">
          <div>
            <div class="toggle-row-title">Enable Live Sync</div>
            <div class="toggle-row-sub">Every device on the same sheet stays synced</div>
          </div>
          <input type="checkbox" class="switch" id="syncEnabledSwitch" ${cfg.enabled ? 'checked' : ''} />
        </label>
      </div>
    </div>

    <div class="pop-section">
      <label class="pop-label" for="syncBoardIdInput">Shared Board ID</label>
      <input id="syncBoardIdInput" type="text" class="pop-input" value="${escapeAttr(cfg.boardId)}" placeholder="${DEFAULT_BOARD_ID}" autocomplete="off" />
    </div>

    <div class="pop-section">
      <label class="pop-label" for="syncDbUrlInput">Firebase Realtime Database URL</label>
      <input id="syncDbUrlInput" type="url" class="pop-input" value="${escapeAttr(cfg.dbUrl)}" placeholder="${DEFAULT_FIREBASE_URL}" autocomplete="off" />
    </div>

    ${
      shareUrl
        ? `
      <div class="pop-section">
        <span class="pop-label">Coworker / Phone Link</span>
        <div class="stepper-row">
          <input type="text" class="pop-input" id="syncShareInput" value="${escapeAttr(shareUrl)}" readonly />
          <button type="button" class="btn-secondary" data-copy-share>Copy</button>
        </div>
      </div>
    `
        : ''
    }

    <div class="pop-footer">
      <button type="button" class="btn-secondary" data-sync-now>Sync now</button>
      <button type="button" class="btn-primary" data-save-sync>Save &amp; Connect</button>
    </div>
  `;

  popoverEl.querySelector('[data-close]').addEventListener('click', closePopover);

  const copyRuleBtn = popoverEl.querySelector('[data-copy-rule]');
  if (copyRuleBtn) {
    copyRuleBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(ruleSnippet);
        copyRuleBtn.textContent = 'Copied ✓';
      } catch {}
    });
  }

  const copyShareBtn = popoverEl.querySelector('[data-copy-share]');
  if (copyShareBtn) {
    copyShareBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(shareUrl);
        copyShareBtn.textContent = 'Copied ✓';
      } catch {}
    });
  }

  popoverEl.querySelector('[data-sync-now]').addEventListener('click', async () => {
    closePopover();
    const res = await syncManager.connect();
    if (res?.ok) showToast('Synced with live sheet', false);
  });

  popoverEl.querySelector('[data-save-sync]').addEventListener('click', async () => {
    const enabled = popoverEl.querySelector('#syncEnabledSwitch').checked;
    const boardId = popoverEl.querySelector('#syncBoardIdInput').value;
    const dbUrl = popoverEl.querySelector('#syncDbUrlInput').value;
    closePopover();
    const res = await syncManager.configure({ dbUrl, boardId, enabled });
    if (res?.ok && enabled) {
      showToast('Live sync connected!', false);
    }
  });

  popoverEl.onkeydown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closePopover();
    }
  };

  positionPopover(anchorEl);
}

if (syncPillBtn) {
  syncPillBtn.addEventListener('click', () => openSyncPopover(syncPillBtn));
}

document.addEventListener('focusout', () => {
  setTimeout(applyPendingRemoteIfSafe, 140);
});

// ---------- Read-Only / Edit Lock Popover ----------
function openLockPopover(anchorEl) {
  openPopoverCtx = { type: 'lock', anchorEl };
  const currentPin = state.editPin || DEFAULT_EDIT_PIN;

  if (!isEditUnlocked) {
    popoverEl.innerHTML = `
      <div class="pop-header">
        <div>
          <h3 class="pop-title">Unlock Editing</h3>
          <div class="pop-subtitle">Sheet is read-only on this device</div>
        </div>
        <button type="button" class="pop-close" data-close aria-label="Close">&times;</button>
      </div>

      <div class="pop-section">
        <label class="pop-label" for="unlockPinInput">Enter Edit PIN</label>
        <input id="unlockPinInput" type="password" inputmode="numeric" class="pop-input center" placeholder="PIN" autocomplete="off" />
        <div class="inline-hint" id="pinErrorMsg" style="color:var(--danger); display:none; margin-top:6px;">Incorrect PIN</div>
        <div class="inline-hint" style="margin-top:6px;">Stays unlocked on this device once entered.</div>
      </div>

      <div class="pop-footer">
        <button type="button" class="btn-secondary" data-close>Cancel</button>
        <button type="button" class="btn-primary" data-unlock-submit>Unlock</button>
      </div>
    `;

    for (const c of popoverEl.querySelectorAll('[data-close]')) {
      c.addEventListener('click', closePopover);
    }

    const input = popoverEl.querySelector('#unlockPinInput');
    const errEl = popoverEl.querySelector('#pinErrorMsg');

    const tryUnlock = () => {
      if (input.value.trim() === currentPin) {
        closePopover();
        setEditUnlocked(true);
        showToast('Editing unlocked on this device', false);
      } else {
        errEl.style.display = 'block';
        input.select();
        input.focus();
      }
    };

    popoverEl.querySelector('[data-unlock-submit]').addEventListener('click', tryUnlock);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        tryUnlock();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        closePopover();
      } else {
        errEl.style.display = 'none';
      }
    });

    positionPopover(anchorEl);
    input.focus();
    return;
  }

  // Already unlocked: allow locking back to read-only OR changing the PIN
  popoverEl.innerHTML = `
    <div class="pop-header">
      <div>
        <h3 class="pop-title">Editing Unlocked</h3>
        <div class="pop-subtitle">This device can edit the shared sheet</div>
      </div>
      <button type="button" class="pop-close" data-close aria-label="Close">&times;</button>
    </div>

    <div class="pop-section">
      <label class="pop-label" for="changePinInput">Edit PIN (synced across devices)</label>
      <div class="stepper-row">
        <input id="changePinInput" type="text" inputmode="numeric" class="pop-input center" value="${escapeAttr(currentPin)}" placeholder="e.g. 5313" autocomplete="off" />
        <button type="button" class="btn-secondary" data-save-pin>Update</button>
      </div>
    </div>

    <div class="pop-footer">
      <button type="button" class="btn-secondary" data-lock-now>Lock (View only)</button>
      <button type="button" class="btn-primary" data-close>Done</button>
    </div>
  `;

  for (const c of popoverEl.querySelectorAll('[data-close]')) {
    c.addEventListener('click', closePopover);
  }

  popoverEl.querySelector('[data-lock-now]').addEventListener('click', () => {
    setEditUnlocked(false);
    showToast('Switched to view-only mode', false);
  });

  const pinInput = popoverEl.querySelector('#changePinInput');
  const savePin = () => {
    const nextPin = pinInput.value.trim();
    if (!nextPin) {
      pinInput.focus();
      return;
    }
    mutate(() => {
      state.editPin = nextPin;
    });
    closePopover();
    showToast('Updated edit PIN', false);
  };

  popoverEl.querySelector('[data-save-pin]').addEventListener('click', savePin);
  pinInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      savePin();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closePopover();
    }
  });

  positionPopover(anchorEl);
}

if (lockPillBtn) {
  lockPillBtn.addEventListener('click', () => openLockPopover(lockPillBtn));
}

applyEditLockUI();

// Initialize Sync Manager
syncManager = new BoardSyncManager({
  getLocalSharedState: () => {
    if (!isEditUnlocked) return null;
    return {
      version: 2,
      editPin: state.editPin || DEFAULT_EDIT_PIN,
      shipDate: state.shipDate || '',
      orderNumber: state.orderNumber || '',
      columns: state.columns,
    };
  },
  onRemoteState: (remoteData) => {
    if (!canApplyRemoteNow()) {
      pendingRemoteState = remoteData;
      return;
    }
    state = normalizeState(remoteData);
    saveState(state);
    render();
  },
  onStatusChange: (info) => {
    updateSyncPill(info);
  },
});

syncManager.applyParamsFromUrl();
syncManager.connect();

// ---------- Initial Render ----------
render();
