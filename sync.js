/* ==========================================================================
   LIVE MULTI-DEVICE SYNC ENGINE (FIREBASE REALTIME DATABASE REST + SSE)
   - Symmetric peer sync: PC, coworker's PC, and phones stay synced live.
   - Zero external SDK / zero build step: pure fetch() + native EventSource.
   - Pulls existing cloud state on startup so new devices never overwrite it.
   - Read-only devices listen live via SSE without pushing writes.
   - Automatically reconnects when phones wake from sleep or leave the freezer.
   - Keeps per-device UI preferences (active filter, edit lock) local.
   ========================================================================== */

const SYNC_CONFIG_KEY = 'mixed-pallets:sync:v1';

// Pre-configured with Carl's existing Firebase Realtime Database project
export const DEFAULT_FIREBASE_URL = 'https://scrabble-scorekeeper-9949c-default-rtdb.firebaseio.com';
export const DEFAULT_BOARD_ID = 'MAIN';

function generateDeviceId() {
  return 'dev_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

export function normalizeDbUrl(raw) {
  let s = (raw || '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  s = s.replace(/\/+$/, '');
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:' && u.hostname !== 'localhost' && u.hostname !== '127.0.0.1') {
      return '';
    }
    return u.origin;
  } catch {
    return '';
  }
}

export function normalizeBoardId(raw) {
  return (raw || '').toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 24);
}

function isValidRemotePayload(data) {
  if (!data || typeof data !== 'object') return false;
  if (data.columns && typeof data.columns === 'object') return true;
  if (typeof data.version === 'number' && typeof data.shipDate === 'string') return true;
  return false;
}

export class BoardSyncManager {
  constructor(callbacks = {}) {
    this.onRemoteState = callbacks.onRemoteState || (() => {});
    this.onStatusChange = callbacks.onStatusChange || (() => {});
    this.getLocalSharedState = callbacks.getLocalSharedState || (() => null);

    this.config = this._loadConfig();
    this.status = 'local'; // 'local' | 'connecting' | 'live' | 'offline' | 'permission' | 'error'
    this.statusMessage = 'Local only';
    this.lastSyncAt = null;
    this.localRevision = 0;

    this._eventSource = null;
    this._pushTimer = null;
    this._reconnectTimer = null;
    this._pollTimer = null;
    this._reconnectDelay = 1500;
    this._pendingPush = false;

    this._bindLifecycleEvents();
  }

  _loadConfig() {
    const defaults = {
      dbUrl: normalizeDbUrl(DEFAULT_FIREBASE_URL),
      boardId: DEFAULT_BOARD_ID,
      enabled: true,
      deviceId: generateDeviceId(),
    };
    try {
      const raw = localStorage.getItem(SYNC_CONFIG_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          ...defaults,
          dbUrl: normalizeDbUrl(parsed.dbUrl || DEFAULT_FIREBASE_URL),
          boardId: normalizeBoardId(parsed.boardId || DEFAULT_BOARD_ID) || DEFAULT_BOARD_ID,
          enabled: parsed.enabled !== false,
          deviceId: parsed.deviceId || defaults.deviceId,
        };
      }
    } catch {}
    return defaults;
  }

  _saveConfig() {
    try {
      localStorage.setItem(SYNC_CONFIG_KEY, JSON.stringify(this.config));
    } catch {}
  }

  applyParamsFromUrl() {
    try {
      const params = new URLSearchParams(window.location.search);
      const boardParam = normalizeBoardId(params.get('board') || '');
      const dbParam = normalizeDbUrl(params.get('db') || '');
      if (!boardParam && !dbParam) return false;

      if (dbParam) this.config.dbUrl = dbParam;
      if (boardParam) this.config.boardId = boardParam;
      this.config.enabled = true;
      this._saveConfig();

      if (window.history?.replaceState) {
        const cleanUrl = window.location.pathname + window.location.hash;
        window.history.replaceState({}, document.title, cleanUrl);
      }
      return true;
    } catch {
      return false;
    }
  }

  buildShareLink() {
    if (!this.config.dbUrl || !this.config.boardId) return '';
    const base = window.location.origin + window.location.pathname;
    const params = new URLSearchParams();
    if (this.config.boardId !== DEFAULT_BOARD_ID) {
      params.set('board', this.config.boardId);
    }
    if (this.config.dbUrl !== normalizeDbUrl(DEFAULT_FIREBASE_URL)) {
      params.set('db', this.config.dbUrl);
    }
    const qs = params.toString();
    return qs ? `${base}?${qs}` : base;
  }

  isConfigured() {
    return Boolean(this.config.enabled && this.config.dbUrl && this.config.boardId);
  }

  getEndpointUrl() {
    if (!this.config.dbUrl || !this.config.boardId) return '';
    return `${this.config.dbUrl}/mixed_pallets/${encodeURIComponent(this.config.boardId)}.json`;
  }

  _setStatus(status, message) {
    this.status = status;
    this.statusMessage = message;
    this.onStatusChange({
      status: this.status,
      message: this.statusMessage,
      boardId: this.config.boardId,
      enabled: this.isConfigured(),
      lastSyncAt: this.lastSyncAt,
    });
  }

  async configure({ dbUrl, boardId, enabled }) {
    const cleanDb = normalizeDbUrl(dbUrl || this.config.dbUrl || DEFAULT_FIREBASE_URL);
    const cleanBoard = normalizeBoardId(boardId || DEFAULT_BOARD_ID) || DEFAULT_BOARD_ID;

    this.config.dbUrl = cleanDb;
    this.config.boardId = cleanBoard;
    this.config.enabled = Boolean(enabled && cleanDb && cleanBoard);
    this._saveConfig();

    this.disconnect();

    if (!this.isConfigured()) {
      this._setStatus('local', 'Local only');
      return { ok: true, mode: 'local' };
    }

    return await this.connect();
  }

  disconnect(disable = false) {
    if (this._eventSource) {
      try { this._eventSource.close(); } catch {}
      this._eventSource = null;
    }
    if (this._reconnectTimer) {
      clearTimeout(this._reconnectTimer);
      this._reconnectTimer = null;
    }
    if (this._pollTimer) {
      clearInterval(this._pollTimer);
      this._pollTimer = null;
    }
    if (this._pushTimer) {
      clearTimeout(this._pushTimer);
      this._pushTimer = null;
    }
    if (disable) {
      this.config.enabled = false;
      this._saveConfig();
      this._setStatus('local', 'Local only');
    }
  }

  async connect() {
    if (!this.isConfigured()) {
      this._setStatus('local', 'Local only');
      return { ok: true, mode: 'local' };
    }

    this._setStatus('connecting', 'Connecting…');

    // Step 1: Pull existing cloud state FIRST so joining devices never overwrite live data
    const pullResult = await this.pullNow();
    if (!pullResult.ok) {
      if (!navigator.onLine) {
        this._setStatus('offline', 'Offline — will sync when online');
        this._scheduleReconnect();
      } else if (pullResult.permissionDenied) {
        this._setStatus('permission', 'Enable mixed_pallets rule in Firebase');
      } else {
        this._setStatus('error', pullResult.error || 'Could not reach sync server');
        this._scheduleReconnect();
      }
      return pullResult;
    }

    // If cloud board is brand-new / empty AND this device is unlocked for editing, seed it
    if (!pullResult.hasData && this.getLocalSharedState()) {
      const seeded = await this.pushNow();
      if (!seeded.ok) return seeded;
    }

    // Step 2: Open live SSE stream for instant sub-second updates across all devices
    this._openStream();

    // Step 3: Gentle heartbeat pull every 20s in case a mobile OS throttles background SSE
    if (this._pollTimer) clearInterval(this._pollTimer);
    this._pollTimer = setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine && this.isConfigured()) {
        this.pullNow(true);
      }
    }, 20000);

    return { ok: true, hasData: pullResult.hasData };
  }

  async pullNow(silent = false) {
    const url = this.getEndpointUrl();
    if (!url) return { ok: false, error: 'Missing database URL or board ID' };

    try {
      const res = await fetch(url, { method: 'GET', cache: 'no-store' });
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          return {
            ok: false,
            permissionDenied: true,
            error: 'Permission denied — add mixed_pallets rule in Firebase Realtime Database',
          };
        }
        return { ok: false, error: `Database returned HTTP ${res.status}` };
      }
      const data = await res.json();
      this.lastSyncAt = Date.now();
      if (!silent) {
        this._setStatus('live', 'Live');
      }
      if (isValidRemotePayload(data)) {
        this._handleIncomingData(data);
        return { ok: true, hasData: true };
      }
      return { ok: true, hasData: false };
    } catch {
      return { ok: false, error: navigator.onLine ? 'Network error reaching Firebase' : 'Offline' };
    }
  }

  _openStream() {
    const url = this.getEndpointUrl();
    if (!url || typeof EventSource === 'undefined') return;

    if (this._eventSource) {
      try { this._eventSource.close(); } catch {}
    }

    try {
      const es = new EventSource(url);
      this._eventSource = es;

      es.addEventListener('open', () => {
        this._reconnectDelay = 1500;
        this._setStatus('live', 'Live');
      });

      es.addEventListener('put', (evt) => {
        try {
          const payload = JSON.parse(evt.data);
          this.lastSyncAt = Date.now();
          if (payload?.path === '/' && isValidRemotePayload(payload.data)) {
            this._handleIncomingData(payload.data);
          } else if (payload?.path && payload.path !== '/') {
            this.pullNow(true);
          }
        } catch {}
      });

      es.addEventListener('patch', () => {
        this.pullNow(true);
      });

      es.addEventListener('cancel', () => {
        this._setStatus('permission', 'Enable mixed_pallets rule in Firebase');
      });

      es.onerror = () => {
        if (!this.isConfigured()) return;
        if (!navigator.onLine) {
          this._setStatus('offline', 'Offline — will sync when online');
        } else {
          this._setStatus('connecting', 'Reconnecting…');
        }
        try { es.close(); } catch {}
        this._eventSource = null;
        this._scheduleReconnect();
      };
    } catch {
      this._scheduleReconnect();
    }
  }

  _scheduleReconnect() {
    if (!this.isConfigured()) return;
    if (this._reconnectTimer) clearTimeout(this._reconnectTimer);
    const delay = this._reconnectDelay;
    this._reconnectDelay = Math.min(15000, Math.round(this._reconnectDelay * 1.6));
    this._reconnectTimer = setTimeout(() => {
      if (this.isConfigured() && navigator.onLine) {
        this.connect();
      }
    }, delay);
  }

  _handleIncomingData(data) {
    if (!isValidRemotePayload(data)) return;

    // Never let an in-flight heartbeat poll overwrite unpushed local edits
    if (this._pendingPush) return;

    const rev = Number(data.revision) || 0;
    // Ignore echoes of our own writes and any stale revision already applied
    if (rev > 0 && rev <= this.localRevision) {
      return;
    }

    if (rev > this.localRevision) {
      this.localRevision = rev;
    }

    this.onRemoteState(data);
  }

  schedulePush() {
    if (!this.isConfigured()) return;
    if (!this.getLocalSharedState()) return;
    this._pendingPush = true;
    if (this._pushTimer) clearTimeout(this._pushTimer);
    this._pushTimer = setTimeout(() => {
      this.pushNow();
    }, 150);
  }

  async pushNow() {
    if (!this.isConfigured()) return { ok: false };
    const url = this.getEndpointUrl();
    const shared = this.getLocalSharedState();
    if (!url || !shared) return { ok: false };

    if (!navigator.onLine) {
      this._pendingPush = true;
      this._setStatus('offline', 'Offline — changes queued');
      return { ok: false, error: 'Offline' };
    }

    this.localRevision = Math.max(this.localRevision + 1, Date.now());
    const payload = {
      ...shared,
      revision: this.localRevision,
      updatedAt: Date.now(),
      updatedBy: this.config.deviceId,
    };

    try {
      const res = await fetch(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          this._setStatus('permission', 'Enable mixed_pallets rule in Firebase');
          return { ok: false, permissionDenied: true };
        }
        this._setStatus('error', `Sync save failed (HTTP ${res.status})`);
        return { ok: false, error: `HTTP ${res.status}` };
      }
      this._pendingPush = false;
      this.lastSyncAt = Date.now();
      this._setStatus('live', 'Live');
      return { ok: true };
    } catch {
      this._pendingPush = true;
      this._setStatus('offline', 'Offline — changes queued');
      return { ok: false };
    }
  }

  _bindLifecycleEvents() {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.isConfigured()) {
        if (this._pendingPush) {
          this.pushNow();
        } else {
          this.pullNow(true);
        }
        if (!this._eventSource || this._eventSource.readyState === EventSource.CLOSED) {
          this._openStream();
        }
      }
    });

    window.addEventListener('online', () => {
      if (!this.isConfigured()) return;
      if (this._pendingPush) {
        this.pushNow();
      }
      this.connect();
    });

    window.addEventListener('offline', () => {
      if (this.isConfigured()) {
        this._setStatus('offline', 'Offline — changes queued');
      }
    });
  }
}
