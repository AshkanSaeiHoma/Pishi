// Windows UI Automation awareness: lets the cat notice real caption buttons (Close/Min/Max),
// browser/editor tabs, and taskbar icons — walking beside them, peeking, sniffing, or playfully batting!

(function initUiAwarenessModule(root) {
  root.CatEngineModules = root.CatEngineModules || {};

  function getEmptyTargets() {
    return { hwnd: '', fg: false, buttons: [], tabs: [], taskbar: [] };
  }

  function setHighlight(engine, target, duration = 2.8) {
    if (!target) {
      engine.uiHighlight = null;
      return;
    }
    engine.uiHighlight = {
      kind: target.kind,
      l: target.l,
      t: target.t,
      r: target.r,
      b: target.b,
      name: target.name || '',
      age: 0,
      duration,
    };
  }

  function updateUiHighlight(engine, dt) {
    if (engine.uiCooldown > 0) engine.uiCooldown = Math.max(0, engine.uiCooldown - dt);
    if (!engine.uiHighlight) return;
    engine.uiHighlight.age += dt;
    if (engine.uiHighlight.age >= engine.uiHighlight.duration) {
      engine.uiHighlight = null;
    }
  }

  function _findWindowForTargets(engine) {
    const ut = engine.uiTargets;
    if (!ut || !ut.hwnd) return null;
    return engine.windowLedges.find((w) => w.id === ut.hwnd) || null;
  }

  function _approachXForTarget(engine, target, surfaceBounds) {
    const sc = engine.config.scale;
    const cx = (target.l + target.r) * 0.5;
    if (target.kind === 'close' || target.kind === 'maximize' || target.kind === 'minimize') {
      // Stand slightly left of the caption button so the paw reaches right toward ×!
      const raw = target.l - 54 * sc;
      return Math.max(surfaceBounds.left, Math.min(surfaceBounds.right, raw));
    }
    return Math.max(surfaceBounds.left, Math.min(surfaceBounds.right, cx));
  }

  function startApproach(engine, target, winForPerch, manual = false) {
    const sc = engine.config.scale;
    engine.uiTargetPending = {
      ...target,
      winId: winForPerch ? winForPerch.id : null,
      manual,
    };
    setHighlight(engine, target, 5.0);
    engine.uiCooldown = manual ? 10 : (24 + Math.random() * 22);

    // If the target belongs to the foreground window and we're NOT perched on it yet, jump onto it!
    if (winForPerch && engine.perchWindowId !== winForPerch.id) {
      if (!engine.config.perchOnWindows && !manual) {
        engine.uiTargetPending = null;
        return false;
      }
      const destX = Math.max(
        winForPerch.l + 75 * sc,
        Math.min(winForPerch.r - 75 * sc, target.l - 52 * sc)
      );
      engine.uiJumpThenTarget = true;
      engine._startJump(destX, winForPerch.t, winForPerch.id);
      return true;
    }

    const sb = engine._getSurfaceBounds();
    const destX = _approachXForTarget(engine, target, sb);
    if (Math.abs(destX - engine.x) > 48 * sc) {
      engine.setState('walk', {
        targetX: destX,
        goal: 'ui_target',
        speedScale: manual ? 1.15 : 0.94,
        bypassGuard: manual,
      });
    } else {
      onReachedUiTarget(engine);
    }
    return true;
  }

  function triggerPeekClose(engine, manual = false) {
    if (engine.dragging || engine.config.paused || engine.laserMode) return false;
    if (!engine.config.uiAwareness && !manual) return false;

    const ut = engine.uiTargets || getEmptyTargets();
    const closeBtn =
      ut.buttons.find((b) => b.kind === 'close') ||
      ut.buttons.find((b) => b.kind === 'minimize');

    let target = closeBtn;
    let win = _findWindowForTargets(engine);

    // Geometry fallback if UIA didn't return a button yet but DWM gave captionButtons!
    if (!target) {
      const perched = engine.perchWindowId
        ? engine.windowLedges.find((w) => w.id === engine.perchWindowId)
        : null;
      const fgWin = perched || engine.windowLedges.find((w) => w.fg) || engine.windowLedges[0];
      if (fgWin && fgWin.captionButtons) {
        const cb = fgWin.captionButtons;
        target = {
          kind: 'close',
          l: Math.max(cb.l, cb.r - 46),
          t: cb.t,
          r: cb.r,
          b: cb.b,
          name: 'Close',
        };
        win = fgWin;
      }
    }

    if (!target || !win) {
      if (manual) {
        engine._say('uiClose', { duration: 3.5, customText: 'پنجره‌ای برای شیطنت کنار × پیدا نکردم!' });
      }
      return false;
    }

    return startApproach(engine, target, win, manual);
  }

  function maybeStartUiInteraction(engine) {
    if (!engine.config.uiAwareness || engine.uiCooldown > 0 || engine.dragging || engine.falling || engine.laserMode || engine.yarnBall) {
      return false;
    }
    if (engine.needs.energy < 38) return false;

    const ut = engine.uiTargets || getEmptyTargets();
    const fgWin = _findWindowForTargets(engine);
    const sass = (engine.config.sassiness ?? 50) / 100;

    // 1) Perched on foreground window -> peek at Close/Minimize button or inspect a real Tab!
    if (fgWin && engine.perchWindowId === fgWin.id) {
      const closeBtn = ut.buttons.find((b) => b.kind === 'close');
      if (closeBtn && Math.random() < 0.25 + sass * 0.35) {
        return startApproach(engine, closeBtn, fgWin, false);
      }
      if (ut.tabs.length > 0 && Math.random() < 0.42) {
        const tab = ut.tabs[Math.floor(Math.random() * ut.tabs.length)];
        return startApproach(engine, tab, fgWin, false);
      }
      const minBtn = ut.buttons.find((b) => b.kind === 'minimize');
      if (minBtn && Math.random() < 0.30) {
        return startApproach(engine, minBtn, fgWin, false);
      }
    }

    // 2) On taskbar -> patrol to a real Windows taskbar icon!
    if (!engine.perchWindowId && ut.taskbar.length > 0 && Math.random() < 0.28) {
      const sb = engine._getSurfaceBounds();
      const visible = ut.taskbar.filter((item) => {
        const cx = (item.l + item.r) * 0.5;
        return cx >= sb.left + 20 && cx <= sb.right - 20 && Math.abs(cx - engine.x) > 120 * engine.config.scale;
      });
      if (visible.length > 0) {
        const chosen = visible[Math.floor(Math.random() * visible.length)];
        return startApproach(engine, chosen, null, false);
      }
    }

    // 3) Occasional sassy jump up to the foreground window's close button!
    if (!engine.perchWindowId && fgWin && engine.config.perchOnWindows && engine.jumpCooldown <= 0 && Math.random() < 0.14 + sass * 0.14) {
      const closeBtn = ut.buttons.find((b) => b.kind === 'close');
      if (closeBtn) {
        return startApproach(engine, closeBtn, fgWin, false);
      }
    }

    return false;
  }

  function onReachedUiTarget(engine) {
    const t = engine.uiTargetPending;
    engine.uiTargetPending = null;
    engine.uiJumpThenTarget = false;
    if (!t) return false;

    const cx = (t.l + t.r) * 0.5;
    const dir = cx >= engine.x ? 1 : -1;
    engine.facing = dir;
    setHighlight(engine, t, 3.0);

    if (t.kind === 'close') {
      engine._say('uiClose', { duration: 4.2 });
      const sass = (engine.config.sassiness ?? 50) / 100;
      if (t.manual || Math.random() < 0.55 + sass * 0.35) {
        engine.setState('play_tap', { tapDir: dir, target: 'ui', bypassGuard: true });
      } else {
        engine.glanceTimer = 2.2;
        engine.setState('sit', { duration: 6.5, bypassGuard: true });
      }
      return true;
    }

    if (t.kind === 'minimize' || t.kind === 'maximize') {
      engine._say('uiMinimize', { duration: 3.8 });
      engine.setState('play_tap', { tapDir: dir, target: 'ui', bypassGuard: true });
      return true;
    }

    if (t.kind === 'tab') {
      const label = t.name && t.name.length <= 22 ? `«${t.name}» چیه؟` : null;
      engine._say('uiTab', { duration: 4.2, customText: label && Math.random() < 0.5 ? label : null });
      engine.setState(Math.random() < 0.5 ? 'sniff' : 'sit', { duration: 5.5, bypassGuard: true });
      return true;
    }

    if (t.kind === 'taskbar_item') {
      const label = t.name && t.name.length <= 18 ? `این آیکون «${t.name}» چیه؟` : null;
      engine._say('uiTaskbar', { duration: 4.0, customText: label && Math.random() < 0.45 ? label : null });
      if (Math.random() < 0.42) {
        engine.setState('play_tap', { tapDir: dir, target: 'ui', bypassGuard: true });
      } else {
        engine.setState('sniff', { bypassGuard: true });
      }
      return true;
    }

    return false;
  }

  root.CatEngineModules.uiAwareness = {
    getEmptyTargets,
    setHighlight,
    updateUiHighlight,
    triggerPeekClose,
    maybeStartUiInteraction,
    onReachedUiTarget,
  };
})(typeof window !== 'undefined' ? window : globalThis);