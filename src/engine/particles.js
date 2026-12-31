// Particle spawning & simulation for hearts, dust puffs, swat impact effects, and anger marks.

(function initParticlesModule(root) {
  root.CatEngineModules = root.CatEngineModules || {};

  function spawnHeart(engine, big = false) {
    const sc = engine.config.scale;
    engine.particles.push({
      type: 'heart',
      x: engine.x - 12 * sc + (Math.random() - 0.5) * 74 * sc,
      y: engine.y - (184 + Math.random() * 24) * sc,
      vx: (Math.random() - 0.5) * 20,
      vy: -(38 + Math.random() * 22) * sc,
      size: ((big ? 11 : 8) + Math.random() * 4.5) * sc,
      age: 0,
      life: 1.05 + Math.random() * 0.45,
      wobblePhase: Math.random() * Math.PI * 2,
    });
  }

  function spawnDust(engine, strength = 1.0) {
    const sc = engine.config.scale;
    const count = Math.min(5, Math.max(2, Math.round(2.5 * strength)));
    for (let i = 0; i < count; i++) {
      const side = (i % 2 === 0 ? -1 : 1);
      engine.particles.push({
        type: 'dust',
        x: engine.x + side * (16 + Math.random() * 22) * sc,
        y: engine.y - (2 + Math.random() * 5) * sc,
        vx: side * (24 + Math.random() * 34) * sc * strength,
        vy: -(8 + Math.random() * 14) * sc,
        size: (6 + Math.random() * 6) * sc,
        age: 0,
        life: 0.36 + Math.random() * 0.16,
      });
    }
  }

  function spawnSwatBurst(engine) {
    const sc = engine.config.scale;
    const hitX = engine.swatCursorTarget
      ? (engine.x - 116 * sc) * 0.72 + engine.swatCursorTarget.x * 0.28
      : engine.x - 118 * sc;
    const hitY = engine.swatCursorTarget
      ? (engine.y - 136 * sc) * 0.72 + engine.swatCursorTarget.y * 0.28
      : engine.y - 136 * sc;
    engine.particles.push({ type: 'swat_ring', x: hitX, y: hitY, radius: 14 * sc, maxRadius: 58 * sc, age: 0, life: 0.28 });
    engine.particles.push({ type: 'swat_slash', x: hitX, y: hitY, scale: sc, age: 0, life: 0.24, angle: -0.42 + (Math.random() - 0.5) * 0.16 });
  }

  function spawnAngerPulse(engine) {
    const sc = engine.config.scale;
    engine.particles.push({ type: 'anger_mark', x: engine.x + 28 * sc, y: engine.y - 196 * sc, scale: sc, age: 0, life: 0.95 });
  }

  function spawnKibbleCrumb(engine, bx, by) {
    const sc = engine.config.scale;
    const count = 1 + (Math.random() < 0.45 ? 1 : 0);
    for (let i = 0; i < count; i++) {
      engine.particles.push({
        type: 'kibble_crumb',
        x: bx + (Math.random() - 0.5) * 26 * sc,
        y: by - 10 * sc,
        vx: (Math.random() - 0.5) * 150 * sc,
        vy: -(85 + Math.random() * 115) * sc,
        size: (3.0 + Math.random() * 2.2) * sc,
        gravity: 960,
        restitution: 0.38,
        age: 0,
        life: 1.55 + Math.random() * 0.7,
        rot: Math.random() * Math.PI,
      });
    }
  }

  function updateParticles(engine, dt) {
    const phys = engine.mods && engine.mods.physics;
    let surfaces = null;
    let rects = null;
    for (let i = engine.particles.length - 1; i >= 0; i--) {
      const p = engine.particles[i];
      p.age += dt;
      if (p.age >= p.life) {
        engine.particles.splice(i, 1);
        continue;
      }
      if (p.type === 'heart') {
        p.x += (p.vx + Math.sin(p.age * 4.5 + p.wobblePhase) * 14) * dt;
        p.y += p.vy * dt;
        p.vy *= Math.exp(-0.55 * dt);
      } else if (p.type === 'dust') {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= Math.exp(-4.5 * dt);
      } else if (p.type === 'kibble_crumb') {
        if (phys) {
          if (!surfaces) surfaces = phys.collectCollisionSurfaces(engine.windowLedges, engine.display.monitors, engine.config.perchOnWindows);
          if (!rects && phys.collectCollisionRects) rects = phys.collectCollisionRects(engine.windowLedges, engine.config.perchOnWindows);
          phys.stepCollidingParticle(p, surfaces, dt, rects);
        } else {
          p.vy += 900 * dt;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
        }
        p.rot += p.vx * 0.025 * dt;
      } else if (p.type === 'swat_ring') {
        const t = p.age / p.life;
        p.radius = p.maxRadius * (0.25 + 0.75 * (1 - Math.pow(1 - t, 3)));
      }
    }
  }

  root.CatEngineModules.particles = {
    spawnHeart,
    spawnDust,
    spawnSwatBurst,
    spawnAngerPulse,
    spawnKibbleCrumb,
    updateParticles,
  };
})(typeof window !== 'undefined' ? window : globalThis);
