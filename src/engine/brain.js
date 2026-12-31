// Behavioral brain: posture safety graph, macro phases, needs thermodynamics, and state chooser.

(function initBrainModule(root) {
  root.CatEngineModules = root.CatEngineModules || {};
  const POSTURE_TIER = (root.CatConstants && root.CatConstants.POSTURE_TIER) || {};

  function rollPhaseDuration(phase) {
    switch (phase) {
      case 'calm_perch': return 45 + Math.random() * 55;
      case 'explore': return 35 + Math.random() * 40;
      case 'groom_session': return 26 + Math.random() * 24;
      case 'play_zoomies': return 18 + Math.random() * 18;
      case 'cooldown': return 18 + Math.random() * 16;
      case 'wind_down': return 38 + Math.random() * 32;
      case 'rest_nap': return 65 + Math.random() * 110;
      case 'waking_up': return 18 + Math.random() * 12;
      default: return 45;
    }
  }

  function enforcePostureSafety(engine, from, to) {
    const ft = POSTURE_TIER[from] || 'SEATED';
    const tt = POSTURE_TIER[to] || 'SEATED';
    if (ft === 'HIGH_MOTION' && (tt === 'LOUNGING' || tt === 'SLEEPING')) {
      engine.routineQueue.unshift({ state: 'idle', opts: { duration: 4.5 } }, { state: 'sit', opts: { duration: 12.0 } });
      return { state: 'walk', opts: { speedScale: 0.70, duration: 5.5 } };
    }
    if (tt === 'SLEEPING' && ft !== 'LOUNGING') {
      if (ft === 'STANDING') {
        engine.routineQueue.unshift({ state: 'yawn' }, { state: 'loaf', opts: { duration: 24.0 } }, { state: 'sleep_curled' });
        return { state: 'sit', opts: { duration: 10.0 } };
      }
      engine.routineQueue.unshift({ state: 'loaf', opts: { duration: 22.0 } }, { state: 'sleep_curled' });
      return { state: 'yawn' };
    }
    if (ft === 'SLEEPING' && (tt === 'HIGH_MOTION' || to === 'walk')) {
      engine.routineQueue.unshift({ state: 'yawn' }, { state: 'stretch' }, { state: 'idle', opts: { duration: 4.0 } });
      return { state: 'loaf', opts: { duration: 9.0 } };
    }
    if (ft === 'STANDING' && tt === 'LOUNGING') {
      engine.routineQueue.unshift({ state: to });
      return { state: 'sit', opts: { duration: 9.0 } };
    }
    return null;
  }

  function pickNextPhase(engine) {
    const { energy: e, groomNeed: g, boredom: b, mood: m } = engine.needs;
    const hour = new Date().getHours();
    const isNight = (hour >= 23 || hour < 7);
    if (e < (isNight ? 48 : 34) || (engine.userIdleSeconds > 95 && e < 68)) return 'wind_down';
    if (engine.phase === 'rest_nap') return 'waking_up';
    if (engine.phase === 'waking_up') return g > 40 ? 'groom_session' : 'calm_perch';
    if (engine.phase === 'cooldown') return g > 38 ? 'groom_session' : 'calm_perch';
    if (engine.phase === 'wind_down') return (engine.needs.arousal < 22 && engine.state === 'loaf') ? 'rest_nap' : 'wind_down';
    if (engine.phase === 'play_zoomies') return 'cooldown';

    const candidates = [
      ['calm_perch', 32 + (100 - b) * 0.2 + (isNight ? 18 : 0)],
      ['explore', 24 + b * 0.45 + (e > 50 ? 15 : 0)],
      ['groom_session', 10 + g * 0.72],
    ];
    if (e >= 72 && !isNight && engine.lastHighMotionAgo > 55 && engine.userIdleSeconds < 60 && m >= 55) {
      candidates.push(['play_zoomies', 18 + b * 0.35]);
    }
    if (e < (isNight ? 62 : 46) && engine.needs.arousal < 28 && engine.lastHighMotionAgo > 45) {
      candidates.push(['wind_down', 28 + (100 - e) * 0.55]);
    }
    const weighted = candidates.map(([p, w]) => [p, p === engine.phase ? w * 0.28 : w]);
    const total = weighted.reduce((a, [, w]) => a + w, 0);
    let r = Math.random() * total;
    for (const [p, w] of weighted) {
      r -= w;
      if (r <= 0) return p;
    }
    return 'calm_perch';
  }

  function chooseNextState(engine) {
    if (engine.activeGoal === 'eat_bowl' && engine.foodBowl && engine.foodBowl.fill > 0.05) {
      engine.setState('eat', { bypassGuard: true });
      return;
    }
    if (engine.routineQueue.length > 0) {
      const next = engine.routineQueue.shift();
      if (typeof next === 'string') engine.setState(next);
      else engine.setState(next.state, next.opts || {});
      return;
    }
    if (engine.state === 'eat') {
      engine.foodBowl = null;
      engine.needs.hunger = Math.min(100, engine.needs.hunger + 55);
      engine.needs.energy = Math.min(100, engine.needs.energy + 12);
      engine.needs.mood = Math.min(100, engine.needs.mood + 16);
      engine.needs.bond = Math.min(100, engine.needs.bond + 5);
      engine._say('fed', { duration: 4.5 });
      engine._enterPhase('groom_session', true);
      engine.setState('groom', { bypassGuard: true, duration: 7.5 });
      return;
    }
    if (engine.state === 'run' || engine.state === 'pounce') {
      engine._enterPhase('cooldown', true);
      const calmWalkDur = engine.state === 'run' ? (4.8 + Math.random() * 2.5) : 0;
      if (calmWalkDur > 0) {
        engine.routineQueue.push(
          { state: 'idle', opts: { duration: 4.5 + Math.random() * 2.5 } },
          { state: 'sit', opts: { duration: 12.0 + Math.random() * 8.0 } }
        );
        engine.setState('walk', { speedScale: 0.68, duration: calmWalkDur });
      } else {
        engine.routineQueue.push({ state: 'sit', opts: { duration: 12.0 + Math.random() * 8.0 } });
        engine.setState('idle', { duration: 5.0 + Math.random() * 3.0 });
      }
      return;
    }
    if (engine.state === 'swat') {
      engine._enterPhase('cooldown', true);
      const sb = engine._getSurfaceBounds();
      const awayDir = engine.x < (sb.left + sb.right) * 0.5 ? 1 : -1;
      engine.routineQueue.push({ state: 'sit', opts: { grumpy: true, duration: 11.0 } });
      engine.setState('walk', { dir: awayDir, speedScale: 0.85, duration: 4.2 });
      return;
    }
    if (engine.state === 'sleep' || engine.state === 'sleep_curled') {
      engine._enterPhase('waking_up', true);
      engine.routineQueue.push(
        { state: 'yawn' },
        { state: 'stretch' },
        { state: 'idle', opts: { duration: 4.8 } },
        { state: engine.needs.groomNeed > 38 ? 'groom' : 'sit' }
      );
      engine.setState('loaf', { duration: 10.0 + Math.random() * 5.0 });
      return;
    }
    if (engine.activeGoal === 'corner_nap') {
      engine._enterPhase('wind_down', true);
      engine.routineQueue.push({ state: 'yawn' }, { state: 'loaf', opts: { duration: 24.0 + Math.random() * 14.0 } });
      engine.setState('sit', { duration: 11.0 + Math.random() * 5.0 });
      return;
    }
    if (engine.activeGoal === 'cursor_visit') {
      engine.setState('sit', { duration: 12.0 + Math.random() * 8.0 });
      engine.glanceTimer = 2.0;
      return;
    }
    if (engine.activeGoal === 'ui_target' && engine.mods.uiAwareness && engine.mods.uiAwareness.onReachedUiTarget(engine)) {
      return;
    }
    if (engine.phaseTimer >= engine.phaseDuration || (engine.phase !== 'rest_nap' && engine.phase !== 'wind_down' && engine.needs.energy < 26)) {
      const nextPhase = pickNextPhase(engine);
      if (nextPhase !== engine.phase) {
        engine._enterPhase(nextPhase, true);
        if (nextPhase === 'wind_down') {
          const sb = engine._getSurfaceBounds();
          const corner = Math.random() < 0.5 ? sb.left + 65 : sb.right - 65;
          if (Math.abs(corner - engine.x) > 160 * engine.config.scale && POSTURE_TIER[engine.state] !== 'LOUNGING') {
            engine.setState('walk', { targetX: corner, goal: 'corner_nap', speedScale: 0.68 });
          } else if (POSTURE_TIER[engine.state] !== 'LOUNGING') {
            engine.routineQueue.push({ state: 'yawn' }, { state: 'loaf', opts: { duration: 25.0 + Math.random() * 14.0 } });
            engine.setState('sit', { duration: 10.0 });
          } else {
            engine.setState('loaf', { duration: 22.0 + Math.random() * 12.0 });
          }
          return;
        }
        if (nextPhase === 'play_zoomies') {
          engine.triggerZoomies();
          return;
        }
      }
    }

    const { energy: e, arousal, groomNeed: g, bond, mood } = engine.needs;
    if (engine.phase === 'wind_down') {
      if (engine.state === 'loaf' && engine.loafTime >= 20 && arousal < 18) {
        engine._enterPhase('rest_nap', true);
        engine.setState('sleep_curled', { duration: 55 + Math.random() * 95 });
        return;
      }
      if (engine.state === 'sit') {
        engine.routineQueue.push({ state: 'loaf', opts: { duration: 26 + Math.random() * 14 } });
        engine.setState('yawn');
        return;
      }
      if (engine.state === 'yawn' || engine.state === 'groom') {
        engine.setState('loaf', { duration: 26 + Math.random() * 14 });
        return;
      }
      engine.setState('sit', { duration: 12.0 });
      return;
    }
    if (engine.phase === 'rest_nap') {
      if (engine.state === 'loaf') engine.setState('sleep_curled', { duration: 55 + Math.random() * 95 });
      else { engine._enterPhase('waking_up', true); engine.setState('loaf', { duration: 10.0 }); }
      return;
    }
    if (engine.phase === 'cooldown') {
      if (g > 45 && engine.state === 'sit') engine.setState('groom', { duration: 8.0 });
      else engine.setState('sit', { duration: 14.0 });
      return;
    }
    if (engine.phase === 'groom_session') {
      if (engine.state === 'groom') engine.setState(Math.random() < 0.45 ? 'sit' : 'yawn', { duration: 8.0 });
      else if (engine.state === 'yawn') { engine._enterPhase('calm_perch', true); engine.setState('sit', { duration: 14.0 }); }
      else engine.setState('groom', { duration: 8.0 + Math.random() * 5.0 });
      return;
    }
    if (engine.phase === 'explore') {
      if (engine.mods.uiAwareness && engine.mods.uiAwareness.maybeStartUiInteraction(engine)) {
        return;
      }
      if (engine.config.perchOnWindows && engine.jumpCooldown <= 0 && engine.windowLedges.length > 0 && e > 50 && ['walk', 'idle'].includes(engine.state) && Math.random() < 0.30) {
        if (engine.jumpToWindow()) return;
      }
      if (engine.state === 'walk') engine.setState(Math.random() < 0.52 ? 'sniff' : 'idle', { duration: 4.5 + Math.random() * 3.0 });
      else if (engine.state === 'sniff') engine.setState('walk', { speedScale: 0.90, duration: 5.5 + Math.random() * 5.0 });
      else if (engine.state === 'sit') engine.setState('idle', { duration: 3.5 });
      else engine.setState('walk', { speedScale: 0.94, duration: 5.5 + Math.random() * 5.5 });
      return;
    }
    if (engine.config.followCursor && engine.cursorVisitCooldown <= 0 && engine.cursorMovedRecently > 0 && e > 42 && engine.state === 'sit') {
      const sb = engine._getSurfaceBounds();
      const dx = engine.lastCursorX - engine.x;
      if (Math.abs(dx) > 200 * engine.config.scale && engine.lastCursorX > sb.left && engine.lastCursorX < sb.right && Math.abs(engine.lastCursorY - engine.y) < 340) {
        engine.cursorVisitCooldown = 24 + Math.random() * 18;
        engine.setState('walk', {
          targetX: engine.lastCursorX + (dx > 0 ? -85 * engine.config.scale : 85 * engine.config.scale),
          goal: 'cursor_visit',
          speedScale: 0.90,
        });
        return;
      }
    }
    if (engine.state === 'belly' || engine.state === 'loaf') {
      if (arousal < 16 && e < 52) {
        engine._enterPhase('rest_nap', true);
        engine.setState('sleep_curled', { duration: 50 + Math.random() * 80 });
      } else {
        engine.setState('sit', { duration: 14.0 + Math.random() * 10.0 });
      }
      return;
    }
    if (engine.state === 'sit') {
      if (engine.mods.uiAwareness && Math.random() < 0.25 && engine.mods.uiAwareness.maybeStartUiInteraction(engine)) {
        return;
      }
      const r = Math.random();
      if (arousal < 30 && engine.restTime > 18 && r < 0.34) {
        engine.setState(mood > 68 && bond > 54 && Math.random() < 0.42 ? 'belly' : 'loaf');
      } else if (g > 35 && r < 0.62) {
        engine.setState('groom');
      } else if (e < 56 && engine.yawnCooldown <= 0 && r < 0.78) {
        engine.setState('yawn');
      } else {
        engine.setState('sit', { duration: 13.0 + Math.random() * 12.0 });
      }
      return;
    }
    engine.setState('sit', { duration: 13.0 + Math.random() * 11.0 });
  }

  function updateNeeds(engine, dt) {
    const n = engine.needs;
    engine.phaseTimer += dt;
    engine.lastHighMotionAgo += dt;
    engine.lastPetAtAgo += dt;
    if (engine.yawnCooldown > 0) engine.yawnCooldown = Math.max(0, engine.yawnCooldown - dt);
    if (engine.lateNightCooldown > 0) engine.lateNightCooldown = Math.max(0, engine.lateNightCooldown - dt);
    if (engine.hungryBubbleCooldown > 0) engine.hungryBubbleCooldown = Math.max(0, engine.hungryBubbleCooldown - dt);

    n.hunger = Math.max(0, n.hunger - dt * 0.09);

    const tier = POSTURE_TIER[engine.state] || 'SEATED';
    if (['SEATED', 'LOUNGING', 'SLEEPING'].includes(tier)) {
      engine.restTime += dt;
      engine.activeTime = Math.max(0, engine.activeTime - dt * 0.6);
    } else {
      engine.activeTime += dt;
      engine.restTime = 0;
    }
    if (engine.state === 'loaf') engine.loafTime += dt;

    if (engine.state === 'sleep_curled' || engine.state === 'sleep') {
      n.arousal = Math.max(0, n.arousal - dt * 3.8);
      n.energy = Math.min(100, n.energy + dt * 1.6);
      n.mood = Math.min(100, n.mood + dt * 0.45);
      n.curiosity = Math.min(100, n.curiosity + dt * 0.7);
      n.groomNeed = Math.min(100, n.groomNeed + dt * 0.65);
      n.boredom = Math.max(0, n.boredom - dt * 0.8);
    } else if (engine.state === 'loaf' || engine.state === 'belly') {
      n.arousal = Math.max(0, n.arousal - dt * 2.4);
      n.energy = Math.min(100, n.energy + dt * 0.8);
      n.mood = Math.min(100, n.mood + dt * 0.35);
      n.groomNeed = Math.min(100, n.groomNeed + dt * 0.5);
    } else if (engine.state === 'run' || engine.state === 'pounce') {
      n.energy = Math.max(0, n.energy - dt * 3.2);
      n.groomNeed = Math.min(100, n.groomNeed + dt * 2.2);
      n.mood = Math.min(100, n.mood + dt * 0.9);
      n.boredom = Math.max(0, n.boredom - dt * 5.0);
    } else if (engine.state === 'walk') {
      n.arousal = Math.max(0, n.arousal - dt * 1.8);
      n.energy = Math.max(0, n.energy - dt * 0.55);
      n.groomNeed = Math.min(100, n.groomNeed + dt * 0.9);
      n.boredom = Math.max(0, n.boredom - dt * 1.0);
    } else if (engine.state === 'groom') {
      n.arousal = Math.max(0, n.arousal - dt * 2.6);
      n.energy = Math.max(0, n.energy - dt * 0.15);
    } else if (engine.state === 'stretch') {
      n.arousal = Math.max(0, n.arousal - dt * 0.6);
      n.energy = Math.min(100, n.energy + dt * 0.6);
      n.mood = Math.min(100, n.mood + dt * 0.8);
    } else {
      n.arousal = Math.max(0, n.arousal - dt * 1.5);
      n.energy = Math.max(0, n.energy - dt * 0.08);
      n.curiosity = Math.min(100, n.curiosity + dt * 0.7);
      n.groomNeed = Math.min(100, n.groomNeed + dt * 0.45);
      n.boredom = Math.min(100, n.boredom + dt * 0.75);
    }
    n.mood += (72 - n.mood) * dt * 0.012;

    if (!engine.speechBubble && !engine.dragging && !engine.falling && !['jump', 'swat', 'pet', 'eat'].includes(engine.state)) {
      const hour = new Date().getHours();
      if (n.hunger < 25 && engine.hungryBubbleCooldown <= 0) {
        engine.hungryBubbleCooldown = 95;
        engine._say('hungry', { duration: 6.0, meow: true });
      } else if ((hour >= 0 && hour < 5) && engine.lateNightCooldown <= 0 && engine.userIdleSeconds < 30) {
        engine.lateNightCooldown = 600;
        engine._say('lateNight', { duration: 6.5 });
      } else if (engine.config.vibeReminder && engine.aiApp) {
        engine.vibeCooldown -= dt * (engine.aiFg ? 1.15 : 0.72);
        if (engine.vibeCooldown <= 0 && engine.lastPetAtAgo > 18.0) {
          engine.triggerVibePlea(false);
        }
      }
    }
  }

  root.CatEngineModules.brain = {
    rollPhaseDuration,
    enforcePostureSafety,
    pickNextPhase,
    chooseNextState,
    updateNeeds,
  };
})(typeof window !== 'undefined' ? window : globalThis);
