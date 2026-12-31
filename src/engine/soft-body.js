// Soft-body biomechanical spring-damper physics & horizontal-strip mesh deformation solver.
// Adds localized ribcage breathing (paws stay grounded!), volume-preserving squash & stretch,
// acceleration/skid torso inertia, pinned gravity pendulum dangle when picked up or ledge-grabbing,
// aerodynamic parachute spread during fast falls, and subtle purr chest vibration.
// Works seamlessly in browser renderers (window.CatEngineModules.softBody) and Node tests (module.exports).

(function initSoftBodyModule(root, factory) {
  const api = factory();
  root.CatEngineModules = root.CatEngineModules || {};
  root.CatEngineModules.softBody = api;
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis, () => {
  const DEFAULT_PROFILE = {
    breathCenterV: 0.58,
    breathSpreadV: 0.21,
    breathAmpX: 0.018,
    breathAmpY: 0.012,
    purrCenterV: 0.52,
    massScale: 1.0,
    inertiaGain: 1.0,
  };

  // Calibrated to actual British Shorthair WebP sprites (v=0 top/ears, v=1 paws/base).
  const POSTURE_PROFILES = {
    sit: { breathCenterV: 0.62, breathSpreadV: 0.19, breathAmpX: 0.022, breathAmpY: 0.014, purrCenterV: 0.56, massScale: 1.05, inertiaGain: 0.92 },
    loaf: { breathCenterV: 0.44, breathSpreadV: 0.24, breathAmpX: 0.024, breathAmpY: 0.028, purrCenterV: 0.46, massScale: 1.25, inertiaGain: 0.65 },
    sleep_curled: { breathCenterV: 0.42, breathSpreadV: 0.25, breathAmpX: 0.026, breathAmpY: 0.038, purrCenterV: 0.45, massScale: 1.35, inertiaGain: 0.50 },
    belly: { breathCenterV: 0.50, breathSpreadV: 0.24, breathAmpX: 0.024, breathAmpY: 0.032, purrCenterV: 0.52, massScale: 1.20, inertiaGain: 0.72 },
    pet: { breathCenterV: 0.60, breathSpreadV: 0.20, breathAmpX: 0.024, breathAmpY: 0.016, purrCenterV: 0.54, massScale: 1.05, inertiaGain: 0.95 },
    walk: { breathCenterV: 0.46, breathSpreadV: 0.21, breathAmpX: 0.012, breathAmpY: 0.008, purrCenterV: 0.48, massScale: 0.95, inertiaGain: 1.15 },
    run: { breathCenterV: 0.44, breathSpreadV: 0.20, breathAmpX: 0.010, breathAmpY: 0.008, purrCenterV: 0.46, massScale: 0.90, inertiaGain: 1.35 },
    idle: { breathCenterV: 0.48, breathSpreadV: 0.21, breathAmpX: 0.020, breathAmpY: 0.014, purrCenterV: 0.48, massScale: 1.0, inertiaGain: 1.0 },
    sniff: { breathCenterV: 0.48, breathSpreadV: 0.21, breathAmpX: 0.016, breathAmpY: 0.012, purrCenterV: 0.48, massScale: 1.0, inertiaGain: 0.95 },
    eat: { breathCenterV: 0.48, breathSpreadV: 0.21, breathAmpX: 0.018, breathAmpY: 0.014, purrCenterV: 0.48, massScale: 1.05, inertiaGain: 0.85 },
    groom: { breathCenterV: 0.60, breathSpreadV: 0.20, breathAmpX: 0.018, breathAmpY: 0.012, purrCenterV: 0.56, massScale: 1.05, inertiaGain: 0.85 },
    yawn: { breathCenterV: 0.58, breathSpreadV: 0.20, breathAmpX: 0.022, breathAmpY: 0.016, purrCenterV: 0.54, massScale: 1.0, inertiaGain: 0.88 },
    stretch: { breathCenterV: 0.46, breathSpreadV: 0.22, breathAmpX: 0.016, breathAmpY: 0.012, purrCenterV: 0.48, massScale: 1.0, inertiaGain: 0.90 },
    pounce: { breathCenterV: 0.46, breathSpreadV: 0.21, breathAmpX: 0.012, breathAmpY: 0.010, purrCenterV: 0.46, massScale: 0.92, inertiaGain: 1.25 },
    swat: { breathCenterV: 0.58, breathSpreadV: 0.20, breathAmpX: 0.016, breathAmpY: 0.012, purrCenterV: 0.52, massScale: 0.95, inertiaGain: 1.30 },
    play_tap: { breathCenterV: 0.58, breathSpreadV: 0.20, breathAmpX: 0.016, breathAmpY: 0.012, purrCenterV: 0.52, massScale: 0.95, inertiaGain: 1.25 },
    picked: { breathCenterV: 0.52, breathSpreadV: 0.20, breathAmpX: 0.018, breathAmpY: 0.010, purrCenterV: 0.50, massScale: 1.10, inertiaGain: 1.25 },
  };

  function getPostureProfile(key) {
    return POSTURE_PROFILES[key] || DEFAULT_PROFILE;
  }

  function createSoftBodyState() {
    return {
      // Grounded / airborne torso horizontal inertia (in logical px, positive = torso shifts right vs paws)
      lagX: 0,
      lagVx: 0,
      // Secondary bend pendulum (upper under grab anchor, lower = belly + hind paws + tail)
      upperAngle: 0,
      upperAngVel: 0,
      lowerAngle: 0,
      lowerAngVel: 0,
      // Vertical elastic stretch/compression (-0.28 squashed .. +0.20 stretched)
      stretch: 0,
      stretchVel: 0,
      // Aerodynamic parachute widening during fast fall (0..1)
      airSpread: 0,
      // Exact normalized grab anchor inside sprite cell (default: scruff of picked.webp)
      grabU: 0.48,
      grabV: 0.28,
      holdTime: 0,
      // Kinematics history for deriving real physical acceleration impulses
      prevVx: 0,
      prevVy: 0,
      prevDragVx: 0,
      prevDragVy: 0,
      // High-frequency subtle chest tremor while purring
      purrPhase: 0,
      purrAmp: 0,
      // Continuous soft squirm timer while held or ledge-grabbing
      squirmPhase: 0,
    };
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function impulse(sb, { lagVx = 0, stretchVel = 0, upperAngVel = 0, lowerAngVel = 0 } = {}) {
    if (!sb) return;
    sb.lagVx = clamp(sb.lagVx + lagVx, -260, 260);
    sb.stretchVel = clamp(sb.stretchVel + stretchVel, -4.5, 4.5);
    sb.upperAngVel = clamp(sb.upperAngVel + upperAngVel, -8.5, 8.5);
    sb.lowerAngVel = clamp(sb.lowerAngVel + lowerAngVel, -10.5, 10.5);
  }

  function setGrabAnchor(sb, normU, normV) {
    if (!sb) return;
    sb.grabU = clamp(Number.isFinite(normU) ? normU : 0.48, 0.20, 0.80);
    sb.grabV = clamp(Number.isFinite(normV) ? normV : 0.28, 0.14, 0.62);
    sb.holdTime = 0;
  }

  function stepSoftBody(engine, dt) {
    const sb = engine.softBody;
    if (!sb) return;
    const safeDt = clamp(dt || 0.016, 0.001, 0.05);
    const sc = engine.config ? engine.config.scale : 1.0;
    const key = engine.getVisualKey ? engine.getVisualKey(engine.state) : engine.state;
    const prof = getPostureProfile(key);

    // Purr micro-tremor envelope
    const isPurring = engine.state === 'pet' || (engine.state === 'belly' && engine.frameIndex === 3);
    const targetPurr = isPurring ? 1.0 : 0.0;
    sb.purrAmp += (targetPurr - sb.purrAmp) * Math.min(1, safeDt * 5.0);
    if (sb.purrAmp > 0.01) {
      sb.purrPhase += safeDt * 24.0 * Math.PI * 2;
    }

    if (engine.dragging) {
      sb.holdTime += safeDt;
      sb.squirmPhase += safeDt * (sb.holdTime > 1.8 ? 5.2 : 2.1);

      const dragVx = Number.isFinite(engine.dragVx) ? engine.dragVx : 0;
      const dragVy = Number.isFinite(engine.dragVy) ? engine.dragVy : 0;
      const ax = (dragVx - sb.prevDragVx) / safeDt;
      const ay = (dragVy - sb.prevDragVy) / safeDt;
      sb.prevDragVx = dragVx;
      sb.prevDragVy = dragVy;

      // Damped double pendulum: hand accelerates right -> torso lags left (+angle opposite vx)!
      // Calibrated so combined with subtle head tilt, the silhouette bends smoothly like real weight
      const targetUpper = clamp(-dragVx * 0.00032 - ax * 0.000032, -0.34, 0.34);
      const upperK = 36.0;
      const upperD = 6.8;
      sb.upperAngVel += (upperK * (targetUpper - sb.upperAngle) - upperD * sb.upperAngVel) * safeDt;
      sb.upperAngle = clamp(sb.upperAngle + sb.upperAngVel * safeDt, -0.40, 0.40);

      // Lower body & hind paws follow with softer spring -> authentic S-curve cat dangle!
      const squirm = sb.holdTime > 1.6
        ? Math.sin(sb.squirmPhase) * 0.085 * Math.min(1, (sb.holdTime - 1.6) * 0.7)
        : 0;
      const lowerTarget = clamp(sb.upperAngle * 1.24 + squirm - ax * 0.000028, -0.48, 0.48);
      const lowerK = 22.0;
      const lowerD = 4.6;
      sb.lowerAngVel += (lowerK * (lowerTarget - sb.lowerAngle) - lowerD * sb.lowerAngVel) * safeDt;
      sb.lowerAngle = clamp(sb.lowerAngle + sb.lowerAngVel * safeDt, -0.56, 0.56);

      // Vertical elastic stretch when lifted quickly or bounced up/down!
      const stretchTarget = clamp(ay * -0.000045 + (sb.holdTime > 1.6 ? Math.sin(sb.squirmPhase * 1.7) * 0.025 : 0.03), -0.14, 0.16);
      sb.stretchVel += (62.0 * (stretchTarget - sb.stretch) - 8.2 * sb.stretchVel) * safeDt;
      sb.stretch = clamp(sb.stretch + sb.stretchVel * safeDt, -0.22, 0.22);

      sb.lagX *= Math.exp(-10 * safeDt);
      sb.lagVx *= Math.exp(-10 * safeDt);
      sb.airSpread *= Math.exp(-8 * safeDt);
      sb.prevVx = dragVx;
      sb.prevVy = dragVy;
      return;
    }

    sb.holdTime = 0;
    sb.prevDragVx = 0;
    sb.prevDragVy = 0;

    if (engine.state === 'ledge_grab' && engine.ledgeGrab) {
      sb.squirmPhase += safeDt * 7.8;
      const lg = engine.ledgeGrab;
      const sway = Math.sin(sb.squirmPhase) * 0.10 + (lg.swayOffset || 0);
      sb.upperAngVel += (28.0 * (sway * 0.45 - sb.upperAngle) - 4.8 * sb.upperAngVel) * safeDt;
      sb.upperAngle = clamp(sb.upperAngle + sb.upperAngVel * safeDt, -0.5, 0.5);
      sb.lowerAngVel += (19.0 * (sway - sb.lowerAngle) - 3.8 * sb.lowerAngVel) * safeDt;
      sb.lowerAngle = clamp(sb.lowerAngle + sb.lowerAngVel * safeDt, -0.65, 0.65);
      // Slight pull-up compression near end of scramble
      const pullStretch = lg.phase === 'climb' ? -0.10 : 0.08 + Math.sin(sb.squirmPhase * 1.5) * 0.035;
      sb.stretchVel += (55.0 * (pullStretch - sb.stretch) - 8.0 * sb.stretchVel) * safeDt;
      sb.stretch = clamp(sb.stretch + sb.stretchVel * safeDt, -0.22, 0.20);
      sb.lagX *= Math.exp(-10 * safeDt);
      sb.airSpread *= Math.exp(-8 * safeDt);
      return;
    }

    // Track real world velocity & acceleration (cat movement + window slip/drag!)
    const curVx = (engine.vx || 0) + (engine.slipVx || 0) + (engine.perchWinVx || 0) * 0.35;
    const curVy = engine.vy || 0;
    const ax = clamp((curVx - sb.prevVx) / safeDt, -6000, 6000);
    const ay = clamp((curVy - sb.prevVy) / safeDt, -6000, 6000);
    sb.prevVx = curVx;
    sb.prevVy = curVy;

    if (engine.falling) {
      // Aerodynamic parachute widening when falling fast!
      const speedNorm = clamp((Math.max(0, curVy) - 240 * sc) / (980 * sc), 0, 1);
      sb.airSpread += (speedNorm - sb.airSpread) * Math.min(1, safeDt * 6.0);

      // Gentle body elongation in early arc, flattening out near terminal speed
      const airStretch = -speedNorm * 0.09 + (curVy < -120 * sc ? 0.06 : 0.0);
      sb.stretchVel += (48.0 * (airStretch - sb.stretch) - 8.5 * sb.stretchVel) * safeDt;
      sb.stretch = clamp(sb.stretch + sb.stretchVel * safeDt, -0.20, 0.16);

      // Righting reflex torso lag against angular spin
      const spinTarget = clamp(-curVx * 0.00024, -0.32, 0.32);
      sb.upperAngVel += (26.0 * (spinTarget - sb.upperAngle) - 5.2 * sb.upperAngVel) * safeDt;
      sb.upperAngle = clamp(sb.upperAngle + sb.upperAngVel * safeDt, -0.40, 0.40);
      sb.lowerAngVel += (18.0 * (spinTarget * 1.15 - sb.lowerAngle) - 4.4 * sb.lowerAngVel) * safeDt;
      sb.lowerAngle = clamp(sb.lowerAngle + sb.lowerAngVel * safeDt, -0.50, 0.50);
      sb.lagX *= Math.exp(-8 * safeDt);
      return;
    }

    // Grounded / jumping / perched soft-body dynamics!
    sb.airSpread *= Math.exp(-9 * safeDt);
    sb.upperAngVel += (-34.0 * sb.upperAngle - 8.5 * sb.upperAngVel) * safeDt;
    sb.upperAngle += sb.upperAngVel * safeDt;
    sb.lowerAngVel += (-26.0 * sb.lowerAngle - 7.0 * sb.lowerAngVel) * safeDt;
    sb.lowerAngle += sb.lowerAngVel * safeDt;

    // Horizontal torso inertia: accelerating right pushes fuzzy torso backward (negative lagX)!
    const facing = engine.visualFacing >= 0 ? 1 : -1;
    const localAx = ax * facing; // convert to sprite-local axis (renderer flips by visualFacing)
    const driveLag = clamp(-localAx * 0.0068 * prof.inertiaGain * sc, -24 * sc, 24 * sc);
    // Skid adds an authentic bracing lean backward while paws slide forward!
    const skidLean = engine.skidTimer > 0 ? clamp(-(engine.vx || 0) * facing * 0.045, -18 * sc, 18 * sc) : 0;
    const lagTarget = clamp(driveLag + skidLean, -26 * sc, 26 * sc);

    const kLag = 140.0 / prof.massScale;
    const dLag = 14.5 / Math.sqrt(prof.massScale);
    sb.lagVx += (kLag * (lagTarget - sb.lagX) - dLag * sb.lagVx) * safeDt;
    sb.lagX = clamp(sb.lagX + sb.lagVx * safeDt, -30 * sc, 30 * sc);

    // Subtle vertical spring driven by engine.squash (landing energy / jump crouch) + ay
    const squashTarget = clamp(-(engine.squash || 0) * 0.95 + ay * -0.000008, -0.26, 0.22);
    const kStretch = 165.0 / prof.massScale;
    const dStretch = 15.0 / Math.sqrt(prof.massScale);
    sb.stretchVel += (kStretch * (squashTarget - sb.stretch) - dStretch * sb.stretchVel) * safeDt;
    sb.stretch = clamp(sb.stretch + sb.stretchVel * safeDt, -0.30, 0.24);
  }

  // Computes horizontal strip transforms partitioning v in [0, 1].
  // Each strip transforms sprite-local coords (width=drawW, height=drawH, anchor at (-anchorX, -anchorY)).
  // Guarantees paws at v=1 stay locked when grounded, and grabV stays locked when picked up!
  function computeStripTransforms(engine, key, breathAmt, drawW, drawH, numStrips = 22) {
    const sb = engine.softBody;
    if (!sb) return { active: false, strips: null };
    const prof = getPostureProfile(key);
    const purrOffset = sb.purrAmp > 0.02
      ? Math.sin(sb.purrPhase) * 0.65 * sb.purrAmp * (engine.config ? engine.config.scale : 1)
      : 0;

    const isDragging = Boolean(engine.dragging);
    const isLedgeGrab = engine.state === 'ledge_grab' && Boolean(engine.ledgeGrab);
    const isFalling = Boolean(engine.falling);

    // Quick skip when completely static
    const mag = Math.abs(breathAmt) + Math.abs(sb.lagX) + Math.abs(sb.stretch) +
      Math.abs(sb.upperAngle) + Math.abs(sb.lowerAngle) + sb.airSpread + Math.abs(purrOffset);
    if (!isDragging && !isLedgeGrab && mag < 0.0012) {
      return { active: false, strips: null };
    }

    const n = Math.max(8, numStrips);
    const strips = new Array(n);

    // Pass 1: compute per-strip local scaleX, heightMod, and horizontal shift dx
    const hMods = new Float32Array(n);
    const rawDx = new Float32Array(n);
    const scaleXs = new Float32Array(n);

    for (let i = 0; i < n; i++) {
      const v0 = i / n;
      const v1 = (i + 1) / n;
      const vc = (v0 + v1) * 0.5;

      // Localized ribcage gaussian envelope (zero at v=0 ears and v=1 paws!)
      const bDist = (vc - prof.breathCenterV) / prof.breathSpreadV;
      const endFade = Math.pow(Math.max(0, Math.sin(vc * Math.PI)), 0.45);
      const breathW = Math.exp(-0.5 * bDist * bDist) * endFade;

      const pDist = (vc - prof.purrCenterV) / 0.16;
      const purrW = Math.exp(-0.5 * pDist * pDist);

      if (isDragging) {
        const gv = sb.grabV;
        let dx = 0;
        let hm = 1.0;
        let sx = 1.0 + breathAmt * breathW * 1.45;
        if (vc >= gv) {
          const u = (vc - gv) / Math.max(0.08, 1 - gv);
          // Weighted cat S-curve dangle beneath the hand!
          dx = drawH * (u * Math.sin(sb.upperAngle) * 0.22 + u * u * Math.sin(sb.lowerAngle) * 0.20);
          hm = 1.0 + sb.stretch * (0.4 + 0.9 * u);
          sx *= 1.0 / Math.sqrt(Math.max(0.78, hm));
        } else {
          // Head & ears stay upright and slightly counter-stabilized above the hand
          const u = (gv - vc) / Math.max(0.08, gv);
          dx = -drawH * u * Math.sin(sb.upperAngle) * 0.08;
          hm = 1.0 + sb.stretch * 0.10;
        }
        rawDx[i] = dx + purrOffset * purrW;
        hMods[i] = clamp(hm, 0.78, 1.24);
        scaleXs[i] = clamp(sx, 0.84, 1.18);
      } else if (isLedgeGrab) {
        const gv = 0.22; // Front paws clamped near window lip!
        let dx = 0;
        let hm = 1.0;
        let sx = 1.0;
        if (vc >= gv) {
          const u = (vc - gv) / (1 - gv);
          dx = drawH * (u * Math.sin(sb.upperAngle) * 0.26 + u * u * Math.sin(sb.lowerAngle) * 0.34);
          hm = 1.0 + sb.stretch * (0.35 + 0.85 * u);
          sx = 1.0 / Math.sqrt(Math.max(0.80, hm));
        }
        rawDx[i] = dx;
        hMods[i] = clamp(hm, 0.80, 1.22);
        scaleXs[i] = clamp(sx, 0.85, 1.16);
      } else {
        // Grounded or falling: paws (v=1) stay 100% locked!
        const heightFromPaws = 1.0 - vc;
        // Soft cantilever curve for torso inertia (paws don't slide, chest & head flex!)
        const flexCurve = Math.pow(heightFromPaws, 1.45);
        let dx = sb.lagX * flexCurve;

        // Localized breath swelling
        const bFactor = breathAmt * 42.0; // convert ~0.015 into ~0.63 normalized amplitude
        let sx = 1.0 + bFactor * prof.breathAmpX * breathW;
        let hm = 1.0 + bFactor * prof.breathAmpY * breathW;

        // Volume-preserving squash & stretch concentrated in belly/torso!
        const bellyW = Math.pow(Math.max(0, Math.sin(vc * Math.PI)), 0.85);
        hm *= (1.0 + sb.stretch * (0.38 + 0.82 * bellyW));
        const invVol = 1.0 / Math.sqrt(Math.max(0.72, 1.0 + sb.stretch * bellyW * 0.92));
        sx *= invVol;

        // Aerodynamic parachute widening during fast fall!
        if (isFalling && sb.airSpread > 0.01) {
          sx *= (1.0 + sb.airSpread * 0.085 * bellyW);
          hm *= (1.0 - sb.airSpread * 0.045 * bellyW);
        }

        // Subtle head/tail sway from upperAngle during tumble/righting reflex
        if (Math.abs(sb.upperAngle) > 0.004 || Math.abs(sb.lowerAngle) > 0.004) {
          dx += drawH * (Math.pow(heightFromPaws, 1.2) * Math.sin(sb.upperAngle) * 0.24 -
            Math.pow(vc, 1.4) * Math.sin(sb.lowerAngle) * 0.14);
        }

        rawDx[i] = dx + purrOffset * purrW;
        hMods[i] = clamp(hm, 0.72, 1.28);
        scaleXs[i] = clamp(sx, 0.82, 1.24);
      }
    }

    // Pass 2: integrate strip Y coordinates cumulatively with exact anchor pinning
    const yEdges = new Float32Array(n + 1);
    yEdges[0] = 0;
    const stripBaseH = drawH / n;
    for (let i = 0; i < n; i++) {
      yEdges[i + 1] = yEdges[i] + stripBaseH * hMods[i];
    }

    // Anchor Y:
    // - Dragging: pin at grabV * drawH
    // - LedgeGrab: pin at 0.22 * drawH
    // - Grounded: pin strictly at bottom paws (drawH)!
    let anchorShiftY = 0;
    if (isDragging) {
      const idx = sb.grabV * n;
      const i0 = Math.min(n - 1, Math.floor(idx));
      const frac = idx - i0;
      const curGrabY = yEdges[i0] + (yEdges[i0 + 1] - yEdges[i0]) * frac;
      anchorShiftY = sb.grabV * drawH - curGrabY;
    } else if (isLedgeGrab) {
      const idx = 0.22 * n;
      const i0 = Math.min(n - 1, Math.floor(idx));
      const frac = idx - i0;
      const curY = yEdges[i0] + (yEdges[i0 + 1] - yEdges[i0]) * frac;
      anchorShiftY = 0.22 * drawH - curY;
    } else {
      anchorShiftY = drawH - yEdges[n];
    }

    for (let i = 0; i < n; i++) {
      strips[i] = {
        v0: i / n,
        v1: (i + 1) / n,
        dx: rawDx[i],
        scaleX: scaleXs[i],
        dstY0: yEdges[i] + anchorShiftY,
        dstY1: yEdges[i + 1] + anchorShiftY,
      };
    }

    return { active: true, strips, isDragging, isLedgeGrab };
  }

  return {
    DEFAULT_PROFILE,
    POSTURE_PROFILES,
    getPostureProfile,
    createSoftBodyState,
    impulse,
    setGrabAnchor,
    stepSoftBody,
    computeStripTransforms,
  };
});
