// Tauri v2 IPC Bridge — exposes identical window.desktopCat and window.settingsApi
// contracts backed by Rust commands/events (zero Electron dependency!).

(function initTauriBridge() {
  if (!window.__TAURI__ || !window.__TAURI__.core || !window.__TAURI__.event) return;
  const { invoke } = window.__TAURI__.core;
  const { listen } = window.__TAURI__.event;

  function on(eventName, cb) {
    listen(eventName, (event) => cb(event.payload)).catch((err) => {
      console.warn('Tauri listen failed:', eventName, err);
    });
  }

  window.desktopCat = {
    setIgnoreMouseEvents: (ignore) => {
      invoke('set_ignore_mouse', { ignore: Boolean(ignore) }).catch(() => {});
    },
    openContextMenu: () => {
      invoke('open_context_menu').catch(() => {});
    },
    notifyState: (state) => {
      invoke('cat_state_changed', { state: String(state || 'sit') }).catch(() => {});
    },
    notifyStatus: (status) => {
      invoke('cat_status_update', { status }).catch(() => {});
    },
    setToysActive: (active) => {
      invoke('set_toys_active', { active: Boolean(active) }).catch(() => {});
    },
    getDisplayInfo: () => invoke('get_display_info'),
    onCommand: (cb) => on('cat-command', cb),
    onCursorMove: (cb) => on('cursor-move', cb),
    onDisplayChanged: (cb) => on('display-changed', cb),
    onWindowLedges: (cb) => on('window-ledges', cb),
    onUiTargets: (cb) => on('ui-targets', cb),
    onAiAppStatus: (cb) => on('ai-app-status', cb),
  };

  window.settingsApi = {
    getState: () => invoke('settings_get_state'),
    updateConfig: (patch) => {
      invoke('settings_update_config', { patch }).catch(() => {});
    },
    sendAction: (action) => {
      invoke('settings_action', { action: String(action || '') }).catch(() => {});
    },
    onStatusUpdate: (cb) => on('settings-status', cb),
    onConfigUpdate: (cb) => on('settings-config', cb),
  };
})();