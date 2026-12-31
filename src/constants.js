// Shared single source of truth for defaults, bounds, states, and shortcuts.
// Works seamlessly in Electron main process (CommonJS) and renderer windows (window.CatConstants).

(function initCatConstants(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.CatConstants = api;
  }
})(typeof window !== 'undefined' ? window : globalThis, () => {
  const STOP_TOYS_SHORTCUT = 'CommandOrControl+Alt+X';
  const STOP_TOYS_SHORTCUT_LABEL = 'Ctrl+Alt+X';

  const CONFIG_BOUNDS = {
    scale: { min: 0.6, max: 1.75, step: 0.05 },
    volume: { min: 0, max: 100, step: 5 },
    sassiness: { min: 0, max: 100, step: 5 },
    vibeIntervalSec: { min: 30, max: 240, step: 10 },
    bond: { min: 10, max: 100, step: 1 },
  };

  const DEFAULT_CONFIG = {
    scale: 1.0,
    volume: 85,
    sassiness: 50,
    vibeIntervalSec: 90,
    alwaysOnTop: true,
    soundEnabled: true,
    paused: false,
    autonomous: true,
    followCursor: true,
    perchOnWindows: true,
    uiAwareness: true,
    vibeReminder: true,
    openAtLogin: false,
    bond: 55,
  };

  const STATE_LABELS = {
    idle: 'ایستاده',
    walk: 'در حال راه رفتن',
    run: 'در حال دویدن',
    stretch: 'کش‌وقوس',
    sit: 'نشسته',
    groom: 'لیس زدن پنجه',
    yawn: 'خمیازه کشیدن',
    loaf: 'استراحت (لم‌داده)',
    sleep: 'خوابیده',
    sleep_curled: 'خواب جمع‌شده',
    sniff: 'بو کشیدن',
    eat: 'در حال غذا خوردن',
    pounce: 'شکار و پرش بازیگوش',
    belly: 'غلت روی شکم',
    jump: 'در حال پرش روی پنجره',
    pet: 'در حال ناز شدن (خُرخُر)',
    swat: 'عصبی! پنجه زدن',
    play_tap: 'بازی آرام با پنجه',
    ledge_grab: 'آویزان از لبه پنجره',
    picked: 'بلند شده',
  };

  const VALID_STATES = Object.keys(STATE_LABELS);

  const POSTURE_TIER = {
    run: 'HIGH_MOTION',
    pounce: 'HIGH_MOTION',
    jump: 'HIGH_MOTION',
    walk: 'STANDING',
    idle: 'STANDING',
    sniff: 'STANDING',
    eat: 'STANDING',
    stretch: 'STANDING',
    sit: 'SEATED',
    groom: 'SEATED',
    yawn: 'SEATED',
    pet: 'SEATED',
    swat: 'SEATED',
    play_tap: 'SEATED',
    loaf: 'LOUNGING',
    belly: 'LOUNGING',
    sleep_curled: 'SLEEPING',
    sleep: 'SLEEPING',
    ledge_grab: 'AIRBORNE',
    picked: 'AIRBORNE',
  };

  const WALK_SEQUENCE = [0, 1, 2, 3, 4, 5, 6];
  // Calibrated stride-phase velocity curves (mean = 1.0) so paws lock naturally during push-off vs reach
  const WALK_STRIDE_SPEED = [0.88, 1.10, 1.14, 0.86, 1.12, 1.06, 0.84];
  const RUN_STRIDE_SPEED = [0.72, 1.12, 1.44, 0.96, 0.70, 1.06];
  const PET_SEQUENCE = [0, 1, 2, 1, 0, 3];

  const PHASE_LABELS = {
    calm_perch: 'آرام و تماشاگر',
    explore: 'گشت‌وگذار کنجکاو',
    groom_session: 'رسیدگی به خود',
    play_zoomies: 'بازیگوش و پرانرژی',
    cooldown: 'در حال آرام شدن',
    wind_down: 'آماده خوابیدن',
    rest_nap: 'خواب عمیق',
    waking_up: 'بیدار شدن تدریجی',
  };

  return {
    STOP_TOYS_SHORTCUT,
    STOP_TOYS_SHORTCUT_LABEL,
    CONFIG_BOUNDS,
    DEFAULT_CONFIG,
    STATE_LABELS,
    VALID_STATES,
    POSTURE_TIER,
    WALK_SEQUENCE,
    WALK_STRIDE_SPEED,
    RUN_STRIDE_SPEED,
    PET_SEQUENCE,
    PHASE_LABELS,
  };
});
