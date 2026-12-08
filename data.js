// Initial Mixed Pallets state seeded directly from 12.10.26.xlsx
export const STORAGE_KEY = 'mixed-pallets:v1';
export const DEFAULT_EDIT_PIN = '5313';
export const TARGET_LEFT_ROWS = 11;

export function createDefaultState() {
  return {
    version: 3,
    editPin: DEFAULT_EDIT_PIN,
    shipDate: '12/10/26',
    orderNumber: '3214093F',
    columns: {
      left: [
        { id: 'mp-cuban', name: 'Cuban', ordered: 8, onHand: null, onHandPartial: false, completed: false, pallet: null },
        { id: 'mp-multigrain', name: 'Multigrain', ordered: 4, onHand: null, onHandPartial: false, completed: false, pallet: null },
        { id: 'mp-focaccia-half', name: 'Focaccia 1/2', ordered: 12, onHand: null, onHandPartial: false, completed: false, pallet: null },
        { id: 'mp-gourmet-brioche', name: 'Gourmet Brioche', ordered: 6, onHand: null, onHandPartial: false, completed: false, pallet: null },
        { id: 'mp-ciabatta', name: 'Ciabatta', ordered: 20, onHand: null, onHandPartial: false, completed: false, pallet: null },
        { id: 'mp-focaccia-square', name: 'Focaccia Square', ordered: 8, onHand: null, onHandPartial: false, completed: false, pallet: null },
        { id: 'mp-ind-cheesecake', name: 'Ind Cheesecake', ordered: 8, onHand: null, onHandPartial: false, completed: false, pallet: null },
        { id: 'mp-lobster-roll', name: 'Lobster Roll', ordered: 4, onHand: null, onHandPartial: false, completed: false, pallet: null },
        { id: 'mp-jalapeno-ched', name: 'Jalapeno Ched', ordered: 4, onHand: null, onHandPartial: false, completed: false, pallet: null },
        { id: 'mp-raspberry-scone', name: 'Raspberry Scone', ordered: 9, onHand: null, onHandPartial: false, completed: false, pallet: null },
        { id: 'mp-almond-half', name: 'Almond 1/2 Sheet', ordered: 8, onHand: null, onHandPartial: false, completed: false, pallet: null },
      ],
      right: [
        { id: 'mp-homestyle', name: 'Homestyle', ordered: 12, onHand: null, onHandPartial: false, completed: false, pallet: null },
        { id: 'mp-muddy-cow', name: 'Muddy Cow', ordered: 5, onHand: null, onHandPartial: false, completed: false, pallet: null },
        { id: 'mp-biscuit', name: 'Biscuit', ordered: 16, onHand: null, onHandPartial: false, completed: false, pallet: null },
        { id: 'mp-cc-wheat', name: 'C&C Wheat', ordered: 4, onHand: null, onHandPartial: false, completed: false, pallet: null },
        { id: 'mp-coffee-cake-loaf', name: 'Coffee Cake Loaf', ordered: 10, onHand: null, onHandPartial: false, completed: false, pallet: null },
        { id: 'mp-cc-white', name: 'C&C White', ordered: 4, onHand: null, onHandPartial: false, completed: false, pallet: null },
        { id: 'mp-key-lime', name: 'Key Lime', ordered: 9, onHand: null, onHandPartial: false, completed: false, pallet: null },
        { id: 'mp-cinnamon-cobb', name: 'Cinnamon Cobb', ordered: 6, onHand: null, onHandPartial: false, completed: false, pallet: null },
        { id: 'mp-triple-chocolate', name: 'Triple Chocolate', ordered: 9, onHand: null, onHandPartial: false, completed: false, pallet: null },
        { id: 'mp-caramel-brownie', name: 'Caramel Brownie', ordered: 9, onHand: null, onHandPartial: false, completed: false, pallet: null },
        { id: 'mp-cranberry-roll', name: 'Cranberry Roll', ordered: 12, onHand: null, onHandPartial: false, completed: false, pallet: null },
      ],
    },
  };
}

export function parseNullableCount(val) {
  if (val === null || val === undefined || val === '') return null;
  const cleaned = String(val).replace(/[^0-9]/g, '');
  if (!cleaned) return null;
  const n = parseInt(cleaned, 10);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, n);
}

export function parseOnHandInput(val) {
  if (val === null || val === undefined) {
    return { onHand: null, onHandPartial: false };
  }
  const str = String(val).trim();
  if (!str) {
    return { onHand: null, onHandPartial: false };
  }
  const hasDot = str.includes('.');
  const digits = str.replace(/[^0-9]/g, '');
  if (!digits && !hasDot) {
    return { onHand: null, onHandPartial: false };
  }
  const num = digits === '' ? 0 : Math.max(0, parseInt(digits, 10));
  return { onHand: Number.isFinite(num) ? num : 0, onHandPartial: hasDot };
}

export function formatOnHandValue(onHand, onHandPartial) {
  if (onHand === null && !onHandPartial) return '';
  const base = onHand === null ? 0 : onHand;
  return `${base}${onHandPartial ? '.' : ''}`;
}

export function parsePalletNumber(val) {
  if (val === null || val === undefined || val === '') return null;
  const cleaned = String(val).replace(/[^0-9]/g, '');
  if (!cleaned) return null;
  const n = parseInt(cleaned, 10);
  if (!Number.isFinite(n) || n < 1) return null;
  return Math.min(99, n);
}

export function normalizeItem(raw) {
  const ordered = parseNullableCount(raw?.ordered);
  let onHand;
  let onHandPartial;
  if (typeof raw?.onHand === 'string' && raw.onHand.includes('.')) {
    const parsed = parseOnHandInput(raw.onHand);
    onHand = parsed.onHand;
    onHandPartial = parsed.onHandPartial || Boolean(raw?.onHandPartial);
  } else {
    onHand = parseNullableCount(raw?.onHand);
    onHandPartial = Boolean(raw?.onHandPartial);
    if (onHandPartial && onHand === null) {
      onHand = 0;
    }
  }
  const pallet = parsePalletNumber(raw?.pallet);
  return {
    id: String(raw?.id || uid('mp')),
    name: String(raw?.name ?? ''),
    ordered,
    onHand,
    onHandPartial,
    completed: Boolean(raw?.completed),
    pallet,
  };
}

export function normalizeState(parsed) {
  const base = createDefaultState();
  if (!parsed || typeof parsed !== 'object') return base;

  // Firebase strips empty arrays/objects; if this is a saved payload (has version or columns),
  // missing left/right means empty rather than falling back to the initial seed list.
  const hasSavedShape =
    typeof parsed.version === 'number' || (parsed.columns && typeof parsed.columns === 'object');
  const leftRaw = hasSavedShape
    ? Array.isArray(parsed.columns?.left)
      ? parsed.columns.left.filter(Boolean)
      : []
    : base.columns.left;
  const rightRaw = hasSavedShape
    ? Array.isArray(parsed.columns?.right)
      ? parsed.columns.right.filter(Boolean)
      : []
    : base.columns.right;

  const editPin =
    typeof parsed.editPin === 'string' && parsed.editPin.trim()
      ? parsed.editPin.trim()
      : DEFAULT_EDIT_PIN;

  return {
    version: 3,
    editPin,
    shipDate: typeof parsed.shipDate === 'string' ? parsed.shipDate : base.shipDate,
    orderNumber: typeof parsed.orderNumber === 'string' ? parsed.orderNumber : base.orderNumber,
    columns: {
      left: leftRaw.map((item) => normalizeItem(item)),
      right: rightRaw.map((item) => normalizeItem(item)),
    },
  };
}

export function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultState();
    return normalizeState(JSON.parse(raw));
  } catch {
    return createDefaultState();
  }
}

export function saveState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (err) {
    console.warn('Could not save Mixed Pallets state:', err);
  }
}

export function uid(prefix = 'mp') {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}
