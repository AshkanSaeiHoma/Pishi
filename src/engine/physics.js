// Real-time Windows edge physics, Z-order visible-segment walking, caption-button avoidance,
// Verlet-integrated yarn rope physics, and surface-colliding particles.
// Works seamlessly in browser renderers (window.CatEngineModules.physics) and Node tests (module.exports).

(function initPhysicsModule(root, factory) {
  const api = factory();
  root.CatEngineModules = root.CatEngineModules || {};
  root.CatEngineModules.physics = api;
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis, () => {
  const POSTURE_GRIP = {
    sleep_curled: 980,
    sleep: 980,
    loaf: 840,
    belly: 680,
    sit: 720,
    groom: 640,
    yawn: 660,
    pet: 760,
    swat: 520,
    play_tap: 500,
    eat: 620,
    sniff: 580,
    idle: 560,
    stretch: 520,
    walk: 440,
    run: 340,
    pounce: 280,
  };

  function getWalkableSegments(win) {
    if (!win) return [];
    if (Array.isArray(win.segments) && win.segments.length > 0) {
      return win.segments
        .map((s) => (Array.isArray(s) ? [s[0], s[1]] : [s.l, s.r]))
        .filter(([l, r]) => Number.isFinite(l) && Number.isFinite(r) && r > l)
        .sort((a, b) => a[0] - b[0]);
    }
    return [[win.l, win.r]];
  }

  function findSegmentForX(win, x, margin = 0) {
    const segs = getWalkableSegments(win);
    if (segs.length === 0) return null;
    for (const [l, r] of segs) {
      if (x >= l - 10 && x <= r + 10) {
        const innerL = Math.min((l + r) * 0.5, l + margin);
        const innerR = Math.max((l + r) * 0.5, r - margin);
        return { rawL: l, rawR: r, left: innerL, right: innerR, width: r - l };
      }
    }
    // Nearest segment fallback if window just got partially occluded
    let best = segs[0];
    let bestDist = Infinity;
    for (const seg of segs) {
      const dist = x < seg[0] ? seg[0] - x : (x > seg[1] ? x - seg[1] : 0);
      if (dist < bestDist) {
        bestDist = dist;
        best = seg;
      }
    }
    const innerL = Math.min((best[0] + best[1]) * 0.5, best[0] + margin);
    const innerR = Math.max((best[0] + best[1]) * 0.5, best[1] - margin);
    return { rawL: best[0], rawR: best[1], left: innerL, right: innerR, width: best[1] - best[0], jumped: true };
  }

  function findAdjacentHigherStep(windowLedges, currentWin, edgeX, facing, scale) {
    if (!currentWin || !Array.isArray(windowLedges)) return null;
    const probeX = edgeX + facing * 34 * scale;
    let best = null;
    let bestScore = Infinity;
    for (const w of windowLedges) {
      if (w.id === currentWin.id) continue;
      // Only consider edges close enough vertically to step/hop onto naturally
      const dy = currentWin.t - w.t; // positive = higher window above us
      if (dy < -110 * scale || dy > 145 * scale) continue;
      const segs = getWalkableSegments(w);
      for (const [sl, sr] of segs) {
        if (sr - sl < 120 * scale) continue;
        if (probeX >= sl - 18 * scale && probeX <= sr + 18 * scale) {
          const destX = Math.max(sl + 62 * scale, Math.min(sr - 62 * scale, edgeX + facing * 85 * scale));
          const score = Math.abs(dy) + Math.abs(destX - edgeX) * 0.35;
          if (score < bestScore) {
            bestScore = score;
            best = { win: w, destX, destY: w.t, dy };
          }
        }
      }
    }
    return best;
  }

  function getCaptionButtonsSafeSpan(win, scale) {
    if (!win || !win.captionButtons) return null;
    const cb = win.captionButtons;
    if (!Number.isFinite(cb.l) || !Number.isFinite(cb.r) || cb.r <= cb.l) return null;
    return {
      l: cb.l - 14 * scale,
      r: cb.r + 8 * scale,
      t: cb.t,
      b: cb.b,
      cx: (cb.l + cb.r) * 0.5,
      closeX: cb.r - 18 * scale,
    };
  }

  // Applies real-time window drag delta & acceleration to perched cat:
  // - Smooth drag: cat rides naturally, leans gently against acceleration.
  // - Fast horizontal yank: cat slips backward with posture-based friction & balance lean.
  // - Extreme yank or sudden downward drop: cat detaches and falls with inherited momentum!
  function applyPerchWindowPhysics(engine, prevWin, nextWin, dt) {
    if (!prevWin || !nextWin) return { detached: false, slipped: false };
    const safeDt = Math.max(0.008, Math.min(0.08, dt || 0.016));
    const dx = nextWin.l - prevWin.l;
    const dy = nextWin.t - prevWin.t;
    const dw = (nextWin.r - nextWin.l) - (prevWin.r - prevWin.l);

    if (Math.abs(dx) < 0.1 && Math.abs(dy) < 0.1 && Math.abs(dw) < 0.1) {
      return { detached: false, slipped: false };
    }

    const winVx = Number.isFinite(nextWin.vx) ? nextWin.vx : dx / safeDt;
    const winVy = Number.isFinite(nextWin.vy) ? nextWin.vy : dy / safeDt;

    const prevVx = Number.isFinite(engine.perchWinVx) ? engine.perchWinVx : 0;
    const prevVy = Number.isFinite(engine.perchWinVy) ? engine.perchWinVy : 0;
    const ax = (winVx - prevVx) / safeDt;
    const ay = (winVy - prevVy) / safeDt;
    engine.perchWinVx = winVx;
    engine.perchWinVy = winVy;

    // Follow window translation first (cat rides on it)
    engine.x += dx;
    engine.y = nextWin.t;

    const sc = engine.config ? engine.config.scale : 1;
    const grip = POSTURE_GRIP[engine.state] ?? 600;
    const dropAccel = ay; // positive = window accelerates downward away from paws

    // Sudden downward yank drops the cat into gravity fall!
    if (dropAccel > 4200 || (winVy > 920 && Math.abs(dy) > 10)) {
      engine.perchWindowId = null;
      engine.falling = true;
      engine.fallStartY = engine.y;
      engine.vx = winVx * 0.28;
      engine.vy = Math.max(20, winVy * 0.22);
      engine.tiltVel += Math.max(-3.0, Math.min(3.0, -winVx * 0.002));
      return { detached: true, slipped: true };
    }

    // Horizontal inertia: fast acceleration pushes cat backward along ledge
    const absAx = Math.abs(ax);
    let slipped = false;
    if (absAx > grip * 5.2 && Math.abs(dx) > 1.5) {
      const slipAccel = (absAx - grip * 4.5) * Math.sign(ax);
      const slipImpulse = Math.max(-340 * sc, Math.min(340 * sc, -slipAccel * 0.018));
      engine.slipVx = (engine.slipVx || 0) + slipImpulse;
      engine.tiltVel += Math.max(-3.6, Math.min(3.6, slipImpulse * 0.008));
      slipped = Math.abs(slipImpulse) > 22 * sc;
      if (absAx > grip * 16 && Math.abs(winVx) > 1150) {
        engine.perchWindowId = null;
        engine.falling = true;
        engine.fallStartY = engine.y;
        engine.vx = winVx * 0.35 + (engine.slipVx || 0) * 0.4;
        engine.vy = -85 * sc;
        return { detached: true, slipped: true };
      }
    } else if (Math.abs(winVx) > 40) {
      // Gentle counter-lean while riding a moving window
      const targetLean = Math.max(-0.14, Math.min(0.14, -winVx * 0.00014));
      engine.tiltVel += (targetLean - engine.tiltAngle) * 14 * safeDt;
    }

    // Check if the segment under the cat shrunk below walkable width (window resized or occluded)
    const margin = Math.min(72 * sc, Math.max(30 * sc, (nextWin.r - nextWin.l) * 0.16));
    const seg = findSegmentForX(nextWin, engine.x, margin);
    if (!seg || seg.width < 88 * sc) {
      engine.perchWindowId = null;
      engine.falling = true;
      engine.fallStartY = engine.y;
      engine.vx = (engine.slipVx || 0) * 0.3;
      engine.vy = 20;
      return { detached: true, slipped: true };
    }
    if (engine.x < seg.left) {
      engine.x = seg.left;
      engine.slipVx = Math.max(0, engine.slipVx || 0);
    } else if (engine.x > seg.right) {
      engine.x = seg.right;
      engine.slipVx = Math.min(0, engine.slipVx || 0);
    }
    return { detached: false, slipped };
  }

  // Applies decaying horizontal slip velocity from window inertia on the current ledge
  function stepCatSlip(engine, dt) {
    if (!engine.slipVx || Math.abs(engine.slipVx) < 4) {
      engine.slipVx = 0;
      return false;
    }
    engine.x += engine.slipVx * dt;
    const friction = (POSTURE_GRIP[engine.state] ?? 600) / 88;
    engine.slipVx *= Math.exp(-friction * dt);
    const sc = engine.config ? engine.config.scale : 1;
    const win = engine.perchWindowId
      ? engine.windowLedges.find((w) => w.id === engine.perchWindowId)
      : null;
    if (win) {
      const seg = findSegmentForX(win, engine.x, 42 * sc);
      if (seg) {
        if (engine.x <= seg.rawL + 22 * sc || engine.x >= seg.rawR - 22 * sc) {
          // Slipped right off the window edge!
          if (Math.abs(engine.slipVx) > 170 * sc) {
            engine.perchWindowId = null;
            engine.falling = true;
            engine.fallStartY = engine.y;
            engine.vx = engine.slipVx * 0.45;
            engine.vy = -50 * sc;
            engine.slipVx = 0;
            return true;
          }
        }
        engine.x = Math.max(seg.left, Math.min(seg.right, engine.x));
      }
    }
    return Math.abs(engine.slipVx) > 28;
  }

  // Verlet-integrated multi-segment trailing wool rope attached to the yarn ball!
  function createYarnRope(anchorX, anchorY, scale = 1.0, count = 11) {
    const segLen = 9.5 * scale;
    const nodes = [];
    for (let i = 0; i < count; i++) {
      const x = anchorX - i * segLen;
      const y = anchorY + i * 1.2 * scale;
      nodes.push({ x, y, ox: x, oy: y });
    }
    return { nodes, segLen, scale, grabbedIdx: -1 };
  }

  // Exact gravitational projectile physics for jumping between (sx, sy) and (ex, ey)
  function computeBallisticJump(sx, sy, ex, ey, gravity = 1680, clearance = 82) {
    const g = Math.max(400, gravity);
    const highest = Math.min(sy, ey);
    const apexY = highest - Math.max(28, clearance);
    const hUp = Math.max(12, sy - apexY);
    const hDown = Math.max(12, ey - apexY);
    const vy0 = -Math.sqrt(2 * g * hUp);
    const tUp = -vy0 / g;
    const tDown = Math.sqrt((2 * hDown) / g);
    const flightDur = Math.max(0.32, Math.min(1.15, tUp + tDown));
    const vx0 = (ex - sx) / flightDur;
    return { sx, sy, ex, ey, apexY, g, vx0, vy0, tUp, tDown, flightDur };
  }

  // Detects when a falling/airborne cat barely clips a visible window's top-left or top-right lip
  // so it can catch the ledge with front paws and climb up!
  function detectLedgeGrab(windowLedges, prevX, prevY, x, y, vx, vy, scale) {
    if (!Array.isArray(windowLedges) || vy < -120 * scale) return null;
    const lipBandY = 26 * scale;
    const grabReachOut = 34 * scale;
    const grabReachIn = 26 * scale;
    const sorted = [...windowLedges].sort((a, b) => a.t - b.t);
    for (const w of sorted) {
      if (y < w.t - lipBandY || y > w.t + lipBandY + 18 * scale) continue;
      if (prevY > w.t + lipBandY + 26 * scale) continue;
      const segs = getWalkableSegments(w);
      for (const [sl, sr] of segs) {
        if (sr - sl < 130 * scale) continue;
        // Left outer lip catch
        if (x >= sl - grabReachOut && x <= sl + grabReachIn && (vx >= -260 * scale || prevX < sl + grabReachIn)) {
          return { win: w, side: 'left', edgeX: sl, ledgeY: w.t, climbX: Math.min((sl + sr) * 0.5, sl + 68 * scale) };
        }
        // Right outer lip catch
        if (x >= sr - grabReachIn && x <= sr + grabReachOut && (vx <= 260 * scale || prevX > sr - grabReachIn)) {
          return { win: w, side: 'right', edgeX: sr, ledgeY: w.t, climbX: Math.max((sl + sr) * 0.5, sr - 68 * scale) };
        }
      }
    }
    return null;
  }

  // Full 2D bounding rectangles of visible windows for side-wall & top collisions
  function collectCollisionRects(windowLedges, includeWindows = true) {
    const list = [];
    if (includeWindows && Array.isArray(windowLedges)) {
      for (const w of windowLedges) {
        const segs = getWalkableSegments(w);
        const wb = Number.isFinite(w.b) ? w.b : w.t + 360;
        if (wb <= w.t + 16) continue;
        list.push({
          l: w.l,
          r: w.r,
          t: w.t,
          b: wb,
          z: w.z ?? 0,
          winId: w.id,
          vx: Number.isFinite(w.vx) ? w.vx : 0,
          vy: Number.isFinite(w.vy) ? w.vy : 0,
          segments: segs,
          isWindow: true,
        });
      }
    }
    list.sort((a, b) => a.t - b.t);
    return list;
  }

  // Resolves 2D circle vs window top & vertical side walls with real spin-to-velocity coupling!
  // Returns { hitTop, hitSide, winId, surfaceVx, impactSpeed }
  function resolveBallWindowCollisions(ball, prevX, prevY, rects, dt, restitution = 0.62, mu = 0.34) {
    const res = { hitTop: false, hitSide: false, winId: null, surfaceVx: 0, impactSpeed: 0 };
    if (!Array.isArray(rects) || rects.length === 0) return res;
    const r = ball.r;

    for (let i = 0; i < rects.length; i++) {
      const rect = rects[i];
      // 1) Visible top-edge landing/bounce (uses occluded segments!)
      const segs = rect.segments || [[rect.l, rect.r]];
      let landedTop = false;
      for (let s = 0; s < segs.length; s++) {
        const [sl, sr] = segs[s];
        if (ball.x >= sl - r * 0.35 && ball.x <= sr + r * 0.35 && prevY + r <= rect.t + 16 && ball.y + r >= rect.t) {
          ball.y = rect.t - r;
          const relVx = ball.vx - (rect.vx || 0);
          const relVy = ball.vy - (rect.vy || 0);
          const impact = Math.max(0, relVy);
          if (impact > 85) {
            ball.vy = (rect.vy || 0) - impact * restitution;
            // Tangential spin-to-velocity friction impulse!
            const contactSlip = relVx - (ball.omega || 0) * r;
            const maxJ = Math.abs(impact * (1 + restitution) * mu);
            const j = Math.max(-maxJ, Math.min(maxJ, contactSlip * 0.45));
            ball.vx -= j;
            ball.omega = (ball.omega || 0) + (j / Math.max(8, r)) * 1.65;
          } else {
            ball.vy = Math.min(0, rect.vy || 0);
            // Rolling coupling on moving window top!
            const rollingDiff = relVx - (ball.omega || 0) * r;
            ball.vx -= rollingDiff * Math.min(1, dt * 7.5);
            ball.vx -= relVx * (1 - Math.exp(-1.7 * dt));
            ball.omega = (ball.vx - (rect.vx || 0)) / Math.max(8, r);
          }
          res.hitTop = true;
          res.winId = rect.winId;
          res.surfaceVx = rect.vx || 0;
          res.impactSpeed = Math.max(res.impactSpeed, impact);
          landedTop = true;
          break;
        }
      }
      if (landedTop) continue;

      // 2) Vertical left/right side-wall bounces (when ball is below top rim & alongside window)
      if (ball.y > rect.t + r * 0.45 && ball.y < rect.b - r * 0.3) {
        if (prevX + r <= rect.l + 14 && ball.x + r >= rect.l && ball.vx > (rect.vx || 0)) {
          const impact = ball.vx - (rect.vx || 0);
          ball.x = rect.l - r;
          ball.vx = (rect.vx || 0) - impact * Math.min(0.85, restitution + 0.08);
          // Vertical spin bite when slamming a vertical edge!
          ball.omega = (ball.omega || 0) - (ball.vy / Math.max(8, r)) * 0.25;
          ball.vy *= 0.88;
          res.hitSide = true;
          res.winId = rect.winId;
          res.impactSpeed = Math.max(res.impactSpeed, Math.abs(impact));
        } else if (prevX - r >= rect.r - 14 && ball.x - r <= rect.r && ball.vx < (rect.vx || 0)) {
          const impact = (rect.vx || 0) - ball.vx;
          ball.x = rect.r + r;
          ball.vx = (rect.vx || 0) + impact * Math.min(0.85, restitution + 0.08);
          ball.omega = (ball.omega || 0) + (ball.vy / Math.max(8, r)) * 0.25;
          ball.vy *= 0.88;
          res.hitSide = true;
          res.winId = rect.winId;
          res.impactSpeed = Math.max(res.impactSpeed, Math.abs(impact));
        }
      }
    }
    return res;
  }

  function stepYarnRope(rope, anchorX, anchorY, anchorVx, surfaces, minX, maxX, dt, rects = null, opts = null) {
    if (!rope || !Array.isArray(rope.nodes) || rope.nodes.length < 2) return { fx: 0, fy: 0 };
    const nodes = rope.nodes;
    const gravity = 1180;
    const damping = Math.exp(-2.8 * dt);
    const dtSq = dt * dt;
    const grabbedIdx = (opts && Number.isInteger(opts.grabbedIdx)) ? opts.grabbedIdx : (Number.isInteger(rope.grabbedIdx) ? rope.grabbedIdx : -1);
    const grabX = opts && Number.isFinite(opts.grabX) ? opts.grabX : 0;
    const grabY = opts && Number.isFinite(opts.grabY) ? opts.grabY : 0;
    const twoWay = Boolean(opts && opts.twoWay);

    // Pin node 0 to the ball surface attachment point
    nodes[0].x = anchorX;
    nodes[0].y = anchorY;
    nodes[0].ox = anchorX;
    nodes[0].oy = anchorY;

    // Verlet integration for free nodes
    for (let i = 1; i < nodes.length; i++) {
      const n = nodes[i];
      if (i === grabbedIdx) {
        n.ox = n.x;
        n.oy = n.y;
        n.x = grabX;
        n.y = grabY;
        continue;
      }
      const vx = (n.x - n.ox) * damping;
      const vy = (n.y - n.oy) * damping;
      n.ox = n.x;
      n.oy = n.y;
      // Slight air whip opposing ball velocity
      const dragX = Math.max(-30, Math.min(30, -anchorVx * 0.042)) * dt;
      n.x += vx + dragX;
      n.y += vy + gravity * dtSq;
    }

    // Distance constraints + top & side surface collision
    // Alternating forward/backward sweeps propagate tension cleanly across the whole wool strand!
    const segLen = rope.segLen;
    let pullDx = 0;
    let pullDy = 0;
    const iters = twoWay ? 8 : 5;
    for (let iter = 0; iter < iters; iter++) {
      nodes[0].x = anchorX;
      nodes[0].y = anchorY;
      if (grabbedIdx > 0 && grabbedIdx < nodes.length) {
        nodes[grabbedIdx].x = grabX;
        nodes[grabbedIdx].y = grabY;
      }
      const forward = (iter % 2 === 0);
      for (let step = 0; step < nodes.length - 1; step++) {
        const i = forward ? (step + 1) : (nodes.length - 1 - step);
        const a = nodes[i - 1];
        const b = nodes[i];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 0.0001;
        const diff = (dist - segLen) / dist;
        if (i === 1) {
          if (twoWay) {
            pullDx += dx * diff * 0.35;
            pullDy += dy * diff * 0.35;
          }
          if (i !== grabbedIdx) {
            b.x -= dx * diff;
            b.y -= dy * diff;
          }
        } else if (i === grabbedIdx) {
          a.x += dx * diff;
          a.y += dy * diff;
        } else if (i - 1 === grabbedIdx) {
          b.x -= dx * diff;
          b.y -= dy * diff;
        } else {
          a.x += dx * diff * 0.48;
          a.y += dy * diff * 0.48;
          b.x -= dx * diff * 0.52;
          b.y -= dy * diff * 0.52;
        }

        if (i === grabbedIdx) continue;

        // Screen bounds
        if (b.x < minX) { b.x = minX; b.ox = Math.min(b.ox, minX); }
        if (b.x > maxX) { b.x = maxX; b.ox = Math.max(b.ox, maxX); }

        // Horizontal visible ledges & taskbars (draping)
        for (let s = 0; s < surfaces.length; s++) {
          const sf = surfaces[s];
          if (b.x >= sf.l && b.x <= sf.r && b.y >= sf.t - 1.5 && b.oy <= sf.t + 16) {
            b.y = sf.t - 1.5;
            b.ox = b.x - (b.x - b.ox) * 0.68;
            break;
          }
        }

        // Optional vertical window side walls so the rope wraps around window corners!
        if (rects && rects.length > 0) {
          for (let rIdx = 0; rIdx < rects.length; rIdx++) {
            const rc = rects[rIdx];
            if (b.y > rc.t + 2 && b.y < rc.b - 2) {
              if (b.x > rc.l && b.x < rc.l + 12 && b.ox <= rc.l + 4) {
                b.x = rc.l - 1;
                b.ox = b.x;
              } else if (b.x < rc.r && b.x > rc.r - 12 && b.ox >= rc.r - 4) {
                b.x = rc.r + 1;
                b.ox = b.x;
              }
            }
          }
        }
      }
    }

    // Two-way rope feedback impulse onto the ball when stretched/held!
    const gain = twoWay && grabbedIdx > 0 ? 48 : 16;
    return {
      fx: Math.max(-420, Math.min(420, pullDx * gain)),
      fy: Math.max(-420, Math.min(420, pullDy * gain)),
    };
  }

  // Collect all solid visible horizontal collision surfaces (window top segments + monitor taskbars)
  function collectCollisionSurfaces(windowLedges, monitors, includeWindows = true) {
    const list = [];
    if (includeWindows && Array.isArray(windowLedges)) {
      for (const w of windowLedges) {
        const segs = getWalkableSegments(w);
        for (const [l, r] of segs) {
          list.push({ l, r, t: w.t, winId: w.id, isWindow: true });
        }
      }
    }
    if (Array.isArray(monitors)) {
      for (const m of monitors) {
        list.push({ l: m.left, r: m.right, t: m.taskbarTop, winId: null, isWindow: false });
      }
    }
    // Sort top-most first so falling balls/ropes/crumbs hit highest visible surface first
    list.sort((a, b) => a.t - b.t);
    return list;
  }

  function stepCollidingParticle(p, surfaces, dt, rects = null) {
    const prevX = p.x;
    const prevY = p.y;
    p.vy += (p.gravity ?? 920) * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    const rad = p.size * 0.55;
    if (rects && rects.length > 0) {
      for (let i = 0; i < rects.length; i++) {
        const rc = rects[i];
        if (p.y > rc.t + 2 && p.y < rc.b - 2) {
          if (prevX + rad <= rc.l + 4 && p.x + rad >= rc.l && p.vx > 0) {
            p.x = rc.l - rad;
            p.vx = -p.vx * (p.restitution ?? 0.42);
          } else if (prevX - rad >= rc.r - 4 && p.x - rad <= rc.r && p.vx < 0) {
            p.x = rc.r + rad;
            p.vx = -p.vx * (p.restitution ?? 0.42);
          }
        }
      }
    }
    for (let i = 0; i < surfaces.length; i++) {
      const sf = surfaces[i];
      if (p.x >= sf.l && p.x <= sf.r && prevY + rad <= sf.t + 10 && p.y + rad >= sf.t) {
        p.y = sf.t - rad;
        if (Math.abs(p.vy) > 55) {
          p.vy = -p.vy * (p.restitution ?? 0.42);
          p.vx *= 0.72;
        } else {
          p.vy = 0;
          p.vx *= Math.exp(-8.5 * dt);
        }
        return true;
      }
    }
    return false;
  }

  return {
    POSTURE_GRIP,
    getWalkableSegments,
    findSegmentForX,
    findAdjacentHigherStep,
    getCaptionButtonsSafeSpan,
    applyPerchWindowPhysics,
    stepCatSlip,
    computeBallisticJump,
    detectLedgeGrab,
    createYarnRope,
    stepYarnRope,
    collectCollisionSurfaces,
    collectCollisionRects,
    resolveBallWindowCollisions,
    stepCollidingParticle,
  };
});