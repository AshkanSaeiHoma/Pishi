(async function initSettings() {
  const api = window.settingsApi;
  const $ = (id) => document.getElementById(id);

  function renderStatus(st) {
    if (!st) return;
    $('statusText').textContent = `${st.phaseLabel || 'آرام'} • ${st.moodLabel || ''}`;
    const setBar = (vId, bId, val) => {
      const n = Math.max(0, Math.min(100, Math.round(val ?? 0)));
      $(vId).textContent = `${n}%`;
      $(bId).style.width = `${n}%`;
    };
    setBar('vEnergy', 'bEnergy', st.energy);
    setBar('vHunger', 'bHunger', st.hunger);
    setBar('vMood', 'bMood', st.mood);
    setBar('vBond', 'bBond', st.bond);
  }

  function applyConfigToUi(cfg) {
    $('rScale').value = cfg.scale;
    $('tScale').textContent = `${Math.round(cfg.scale * 100)}%`;
    $('rVol').value = cfg.volume;
    $('tVol').textContent = `${Math.round(cfg.volume)}%`;
    $('rSass').value = cfg.sassiness;
    $('tSass').textContent = `${Math.round(cfg.sassiness)}%`;
    $('rVibe').value = cfg.vibeIntervalSec;
    $('tVibe').textContent = `${cfg.vibeIntervalSec}ث`;
    $('cSound').checked = Boolean(cfg.soundEnabled);
    $('cAuto').checked = Boolean(cfg.autonomous);
    $('cVibe').checked = Boolean(cfg.vibeReminder);
    $('cPerch').checked = Boolean(cfg.perchOnWindows);
    $('cFollow').checked = Boolean(cfg.followCursor);
    $('cTop').checked = Boolean(cfg.alwaysOnTop);
    $('cLogin').checked = Boolean(cfg.openAtLogin);
  }

  const initial = await api.getState();
  applyConfigToUi(initial.config);
  renderStatus(initial.status);

  api.onStatusUpdate(renderStatus);
  api.onConfigUpdate(applyConfigToUi);

  const push = (patch) => api.updateConfig(patch);

  $('rScale').addEventListener('input', (e) => {
    const v = parseFloat(e.target.value);
    $('tScale').textContent = `${Math.round(v * 100)}%`;
    push({ scale: v });
  });
  $('rVol').addEventListener('input', (e) => {
    const v = parseInt(e.target.value, 10);
    $('tVol').textContent = `${v}%`;
    push({ volume: v });
  });
  $('rSass').addEventListener('input', (e) => {
    const v = parseInt(e.target.value, 10);
    $('tSass').textContent = `${v}%`;
    push({ sassiness: v });
  });
  $('rVibe').addEventListener('input', (e) => {
    const v = parseInt(e.target.value, 10);
    $('tVibe').textContent = `${v}ث`;
    push({ vibeIntervalSec: v });
  });
  $('cSound').addEventListener('change', (e) => push({ soundEnabled: e.target.checked }));
  $('cAuto').addEventListener('change', (e) => push({ autonomous: e.target.checked }));
  $('cVibe').addEventListener('change', (e) => push({ vibeReminder: e.target.checked }));
  $('cPerch').addEventListener('change', (e) => push({ perchOnWindows: e.target.checked }));
  $('cFollow').addEventListener('change', (e) => push({ followCursor: e.target.checked }));
  $('cTop').addEventListener('change', (e) => push({ alwaysOnTop: e.target.checked }));
  $('cLogin').addEventListener('change', (e) => push({ openAtLogin: e.target.checked }));

  document.querySelectorAll('button[data-cmd]').forEach((btn) => {
    btn.addEventListener('click', () => api.sendAction(btn.dataset.cmd));
  });
})();
