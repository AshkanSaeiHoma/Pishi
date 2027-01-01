// True 14-DOF Multi-Bone Articulated Feline Physics Rig (Live2D/Spine2D-style solver)
// Computes physically coupled joints every tick using auto-detected anatomical landmarks (rig.json):
// - 4-segment traveling-wave Verlet/spring tail chain (root stiff -> tip whippy + inertia + mood curls)
// - Independent left/right ear-pinna hinge rotations + mood-driven "airplane ears" flattening
// - Head-neck ball joint with vestibulo-ocular horizon stabilization & autonomous micro-saccades
// - Plush British Shorthair soft-tissue belly pouch & cheek jiggle springs
// - 4 separated dangling/paddling leg joints when picked up or falling
// - Grounded weight-shift balancing + muscular cross-state transition anticipation/recoil
// - Live wet-eye specular catchlight offset (only active on verified open-eye frames)

(function initSkeletonRigModule(root, factory) {
  const api = factory();
  root.CatEngineModules = root.CatEngineModules || {};
  root.CatEngineModules.skeletonRig = api;
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis, () => {
  const TAIL_SEGS = 4;

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function createRigState() {
    return {
      // 4-segment hierarchical tail chain (angular deflections in radians, root -> tip)
      tailSegs: [0, 0, 0, 0],
      tailSegVels: [0, 0, 0, 0],
      tailWavePhase: 0,
      tailCurlBias: 0,
      sleepTwitchTimer: 4.5,
      sleepTwitchPulse: 0,

      // Articulated ear-pinna hinges (radians around exact ear base pivot!)
      earLAngle: 0,
      earLVel: 0,
      earRAngle: 0,
      earRVel: 0,
      earFlatten: 0, // -0.30 perked alert .. +1.0 flat airplane ears!
      earFlattenVel: 0,

      // Head-neck ball joint & vestibulo-ocular horizon stabilization
      headRoll: 0,
      headRollVel: 0,
      headParallaxX: 0,
      headParallaxY: 0,
      saccadeTimer: 2.8,
      saccadeYaw: 0,
      saccadePitch: 0,

      // Chubby British Shorthair soft-tissue belly pouch & cheek fluff jiggle (UV-normalized offsets)
      bellyX: 0,
      bellyVx: 0,
      bellyY: 0,
      bellyVy: 0,
      cheekJiggle: 0,
      cheekVel: 0,

      // 4 separated limb swing angles (radians around hip/shoulder pivot on picked/falling!)
      legAngles: { FL: 0, FR: 0, HL: 0, HR: 0 },
      legVels: { FL: 0, FR: 0, HL: 0, HR: 0 },
      kickPhase: 0,

      // Grounded living weight shift & spine curvature breath phase offset
      weightPhase: 0,
      weightShift: 0,
      chestBreath: 0,
      bellyBreath: 0,

      // Muscular cross-state transition anticipation / follow-through
      transDip: 0,
      transDipVel: 0,
      transLean: 0,
      transLeanVel: 0,
      lastState: 'sit',

      // Live eye cornea specular glint offset (-1..1 inside iris)
      eyeGlintX: 0.25,
      eyeGlintY: -0.25,
      eyeGlintAlpha: 0.42,

      // History for real acceleration impulses
      prevVx: 0,
      prevVy: 0,
      prevAx: 0,
      prevAy: 0,
      whiskerPhase: 0,
    };
  }

  function triggerTransitionImpulse(rig, prevState, nextState) {
    if (!rig || prevState === nextState) return;
    // Muscular anticipation crouch / lean / follow-through on state changes!
    if (nextState === 'pounce' || nextState === 'jump') {
      rig.transDipVel += 1.6;
      rig.transLeanVel += 1.2;
      rig.bellyVy += 0.9;
    } else if (nextState === 'run') {
      rig.transLeanVel += 1.85;
      rig.transDipVel += 0.95;
      rig.bellyVx -= 0.75;
    } else if (nextState === 'walk') {
      rig.transLeanVel += 0.85;
      rig.transDipVel += 0.45;
    } else if (nextState === 'sit' || nextState === 'loaf' || nextState === 'idle') {
      if (prevState === 'run' || prevState === 'pounce' || prevState === 'jump') {
        rig.transDipVel += 1.45;
        rig.transLeanVel -= 1.05;
        rig.bellyVx += 0.95;
        rig.bellyVy += 1.1;
        rig.cheekVel += 1.4;
      } else {
        rig.transDipVel += 0.55;
      }
    } else if (nextState === 'swat' || nextState === 'play_tap') {
      rig.transLeanVel -= 1.2;
      rig.earFlattenVel += 4.8;
      rig.cheekVel += 1.8;
    } else if (nextState === 'stretch') {
      rig.transDipVel += 0.8;
    } else if (nextState === 'picked') {
      rig.bellyVy += 1.3;
      rig.earFlattenVel += 2.6;
    } else if (nextState === 'pet') {
      // Smooth calm transition from sit -> pet without bouncy dip!
    }
  }

  function impulseJiggle(rig, { bellyVx = 0, bellyVy = 0, cheekVel = 0, earL = 0, earR = 0 } = {}) {
    if (!rig) return;
    rig.bellyVx = clamp(rig.bellyVx + bellyVx, -5, 5);
    rig.bellyVy = clamp(rig.bellyVy + bellyVy, -5, 5);
    rig.cheekVel = clamp(rig.cheekVel + cheekVel, -6, 6);
    rig.earLVel = clamp(rig.earLVel + earL, -14, 14);
    rig.earRVel = clamp(rig.earRVel + earR, -14, 14);
  }

  function stepRig(engine, dt) {
    const sb = engine.softBody;
    if (!sb) return null;
    if (!sb.rig) sb.rig = createRigState();
    const rig = sb.rig;
    const safeDt = clamp(dt || 0.016, 0.001, 0.05);
    const sc = engine.config ? engine.config.scale : 1.0;

    if (rig.lastState !== engine.state) {
      triggerTransitionImpulse(rig, rig.lastState, engine.state);
      rig.lastState = engine.state;
    }

    const isSleep = engine.state === 'sleep' || engine.state === 'sleep_curled';
    const isLoaf = engine.state === 'loaf' || engine.state === 'belly';
    const isDragging = Boolean(engine.dragging);
    const isFalling = Boolean(engine.falling);
    const isSwat = engine.state === 'swat' || engine.state === 'play_tap';
    const isRun = engine.state === 'run';
    const isPounce = engine.state === 'pounce';
    const isAlert = Boolean(engine.laserMode) || isPounce || isRun || isSwat || engine.grumpyTimer > 0;
    const isPlay = isAlert || Boolean(engine.yarnBall);
    const isHappy = engine.state === 'pet' || (engine.state === 'belly' && (engine.getKeyframeFloat ? engine.getKeyframeFloat('belly') >= 2.6 : false));
    const facing = engine.visualFacing >= 0 ? 1 : -1;

    // World kinematics -> local acceleration impulses
    const curVx = isDragging ? (engine.dragVx || 0) : ((engine.vx || 0) + (engine.slipVx || 0));
    const curVy = isDragging ? (engine.dragVy || 0) : (engine.vy || 0);
    const ax = clamp((curVx - rig.prevVx) / safeDt, -6000, 6000);
    const ay = clamp((curVy - rig.prevVy) / safeDt, -6000, 6000);
    rig.prevVx = curVx;
    rig.prevVy = curVy;
    rig.prevAx = ax;
    rig.prevAy = ay;
    const localAx = ax * facing;

    // 1) 4-Segment Traveling-Wave Verlet/Spring Tail Chain!
    let tailFreq = 1.65;
    let tailAmp = 0.20;
    let targetCurl = 0.04;
    if (isSleep) {
      tailFreq = 0.65;
      tailAmp = 0.03;
      rig.sleepTwitchTimer -= safeDt;
      if (rig.sleepTwitchTimer <= 0) {
        rig.sleepTwitchPulse = 0.32 + Math.random() * 0.24;
        rig.sleepTwitchTimer = 4.0 + Math.random() * 7.5;
      }
      rig.sleepTwitchPulse *= Math.exp(-3.6 * safeDt);
      targetCurl = -0.06;
    } else if (isLoaf) {
      tailFreq = 1.15;
      tailAmp = 0.12;
      rig.sleepTwitchPulse *= Math.exp(-5 * safeDt);
      targetCurl = 0.02;
    } else if (isSwat) {
      tailFreq = 6.8;
      tailAmp = 0.42;
      targetCurl = -0.22; // Irritated low lash!
    } else if (isPounce) {
      tailFreq = 5.6;
      tailAmp = 0.38;
      targetCurl = 0.12;
    } else if (isRun) {
      tailFreq = 4.8;
      tailAmp = 0.28;
      targetCurl = -0.05; // Streamlined horizontal counterbalance
    } else if (isHappy) {
      tailFreq = 2.6;
      tailAmp = 0.24;
      targetCurl = 0.28; // Happy question-mark curl!
    } else if (isDragging || isFalling) {
      tailFreq = 3.8;
      tailAmp = 0.30;
      targetCurl = -0.18; // Gravity droop + frantic balance wave
    } else if (engine.state === 'walk') {
      tailFreq = 3.2;
      tailAmp = 0.22;
      targetCurl = 0.10;
    }

    rig.tailWavePhase = (rig.tailWavePhase + safeDt * tailFreq) % (Math.PI * 2);
    rig.tailCurlBias += (targetCurl - rig.tailCurlBias) * Math.min(1, safeDt * 4.5);
    const whipAcc = clamp(-localAx * 0.00018 - (isDragging ? 0 : (engine.slipVx || 0) * facing * 0.0006), -0.35, 0.35);
    const vertLag = clamp(ay * 0.00012, -0.28, 0.28);

    // Root segment is stiffest; each distal segment lags more for realistic flexible feline S-curve!
    const segKs = [48, 34, 24, 17];
    const segDs = [7.4, 5.8, 4.5, 3.5];
    const segGain = [0.52, 0.85, 1.15, 1.38];
    for (let i = 0; i < TAIL_SEGS; i++) {
      const parentAng = i === 0 ? 0 : rig.tailSegs[i - 1];
      const wave = Math.sin(rig.tailWavePhase - i * 0.78) * tailAmp * segGain[i];
      const sleepTip = (isSleep && i >= 2) ? rig.sleepTwitchPulse * (i === 3 ? 1.0 : 0.45) : 0;
      const target = clamp(
        parentAng * 0.35 + wave + rig.tailCurlBias * (0.4 + i * 0.25) + whipAcc * (0.6 + i * 0.35) + vertLag * 0.5 + sleepTip,
        -0.78,
        0.78
      );
      rig.tailSegVels[i] += (segKs[i] * (target - rig.tailSegs[i]) - segDs[i] * rig.tailSegVels[i]) * safeDt;
      rig.tailSegs[i] = clamp(rig.tailSegs[i] + rig.tailSegVels[i] * safeDt, -0.85, 0.85);
    }

    // 2) Articulated Ear-Pinna Hinges + Mood-Driven "Airplane Ears"!
    let flattenTarget = 0.0;
    if (isSwat || engine.grumpyTimer > 0) flattenTarget = 0.92;
    else if (isFalling) flattenTarget = 0.68;
    else if (isRun) flattenTarget = 0.55;
    else if (isDragging) flattenTarget = clamp(Math.abs(curVx) / (580 * sc) * 0.75 + 0.16, 0.16, 0.88);
    else if (engine.state === 'sniff' || engine.laserMode) flattenTarget = -0.24; // Alert perked forward!
    else if (isSleep) flattenTarget = 0.12;
    else if (isHappy) flattenTarget = -0.10;
    else if ((engine.needs && engine.needs.patience < 38) || (engine.needs && engine.needs.mood < 32)) flattenTarget = 0.42;

    rig.earFlattenVel += (34.0 * (flattenTarget - rig.earFlatten) - 6.8 * rig.earFlattenVel) * safeDt;
    rig.earFlatten = clamp(rig.earFlatten + rig.earFlattenVel * safeDt, -0.35, 1.0);

    // Sync discrete flicks from existing softBody ear springs directly into hinge rotation!
    const sbEarL = sb.earL || 0;
    const sbEarR = sb.earR || 0;
    rig.earLVel += (120.0 * (sbEarL * 0.42 - rig.earLAngle) - 13.5 * rig.earLVel) * safeDt;
    rig.earLAngle = clamp(rig.earLAngle + rig.earLVel * safeDt, -0.62, 0.62);
    rig.earRVel += (120.0 * (sbEarR * 0.42 - rig.earRAngle) - 13.5 * rig.earRVel) * safeDt;
    rig.earRAngle = clamp(rig.earRAngle + rig.earRVel * safeDt, -0.62, 0.62);

    // 3) Head-Neck Ball Joint + Vestibulo-Ocular Horizon Stabilization + Micro-Saccades!
    if (!isSleep && !isPlay) {
      rig.saccadeTimer -= safeDt;
      if (rig.saccadeTimer <= 0) {
        rig.saccadeYaw = (Math.random() - 0.5) * 0.52;
        rig.saccadePitch = (Math.random() - 0.5) * 0.34;
        rig.saccadeTimer = 2.6 + Math.random() * 4.4;
      }
    } else if (isSleep) {
      rig.saccadeYaw = 0;
      rig.saccadePitch = 0;
    } else {
      rig.saccadeYaw *= Math.exp(-6 * safeDt);
      rig.saccadePitch *= Math.exp(-6 * safeDt);
    }

    const baseRollTarget = (isDragging || isFalling)
      ? clamp(-((engine.tiltAngle || 0) - (sb.upperAngle || 0) * 0.45) * 0.62, -0.26, 0.26)
      : clamp((sb.headYaw || 0) * 0.08 + rig.saccadeYaw * 0.06, -0.18, 0.18);
    rig.headRollVel += (44.0 * (baseRollTarget - rig.headRoll) - 8.2 * rig.headRollVel) * safeDt;
    rig.headRoll = clamp(rig.headRoll + rig.headRollVel * safeDt, -0.30, 0.30);

    // Combine deliberate cursor look-at with faint curious autonomous glances
    const lookYaw = isSleep ? 0 : clamp((sb.headYaw || 0) + rig.saccadeYaw * (1 - Math.min(1, Math.abs(sb.targetHeadYaw || 0) * 2.2)), -1, 1);
    const lookPitch = isSleep ? 0 : clamp((sb.headPitch || 0) + rig.saccadePitch * (1 - Math.min(1, Math.abs(sb.targetHeadPitch || 0) * 2.2)), -1, 1);
    rig.headParallaxX = lookYaw;
    rig.headParallaxY = lookPitch;

    // 4) Chubby British Shorthair Soft-Tissue Belly Pouch & Cheek Jiggle!
    const bTargetX = clamp(-localAx * 0.000018, -0.055, 0.055);
    const bTargetY = clamp(ay * -0.000016 + (engine.squash || 0) * 0.06, -0.055, 0.065);
    const purrBoost = sb.purrAmp > 0.02 ? Math.sin(sb.purrPhase) * 0.005 * sb.purrAmp : 0;
    rig.bellyVx += (95.0 * (bTargetX - rig.bellyX) - 7.4 * rig.bellyVx) * safeDt;
    rig.bellyX = clamp(rig.bellyX + rig.bellyVx * safeDt, -0.065, 0.065);
    rig.bellyVy += (86.0 * (bTargetY - rig.bellyY) - 6.8 * rig.bellyVy) * safeDt;
    rig.bellyY = clamp(rig.bellyY + rig.bellyVy * safeDt, -0.065, 0.075) + purrBoost * 0.25;

    const cTarget = clamp(-localAx * 0.000015 + (isSwat ? 0.015 : 0), -0.04, 0.04);
    rig.cheekVel += (120.0 * (cTarget - rig.cheekJiggle) - 9.0 * rig.cheekVel) * safeDt;
    rig.cheekJiggle = clamp(rig.cheekJiggle + rig.cheekVel * safeDt, -0.05, 0.05);

    // 5) 4-Leg Dangling & Diagonal Paddling Kinematics (picked / falling)!
    if (isDragging) {
      const hold = sb.holdTime || 0;
      const swingMag = Math.min(1.0, Math.abs(curVx) / (560 * sc));
      const paddleActive = hold > 0.75 || swingMag > 0.25;
      const paddleAmp = paddleActive ? (0.045 + Math.min(0.11, Math.max(0, (hold - 0.75) * 0.06) + swingMag * 0.08)) : 0.025;
      rig.kickPhase = (rig.kickPhase + safeDt * (paddleActive ? 6.8 : 2.2)) % (Math.PI * 2);
      const dragLag = clamp(-curVx * 0.00018, -0.14, 0.14);
      const targets = {
        FL: dragLag + Math.sin(rig.kickPhase) * paddleAmp * 0.75,
        FR: dragLag + Math.sin(rig.kickPhase + Math.PI) * paddleAmp * 0.75,
        HL: dragLag * 1.15 + Math.sin(rig.kickPhase + Math.PI * 0.9) * paddleAmp * 1.15,
        HR: dragLag * 1.15 + Math.sin(rig.kickPhase - Math.PI * 0.1) * paddleAmp * 1.15,
      };
      for (const ln of ['FL', 'FR', 'HL', 'HR']) {
        rig.legVels[ln] += (38.0 * (targets[ln] - rig.legAngles[ln]) - 6.6 * rig.legVels[ln]) * safeDt;
        rig.legAngles[ln] = clamp(rig.legAngles[ln] + rig.legVels[ln] * safeDt, -0.22, 0.22);
      }
    } else if (isFalling) {
      const spread = clamp(sb.airSpread || 0, 0, 1);
      const targets = { FL: -0.12 * spread, FR: 0.12 * spread, HL: -0.16 * spread, HR: 0.16 * spread };
      for (const ln of ['FL', 'FR', 'HL', 'HR']) {
        rig.legVels[ln] += (32.0 * (targets[ln] - rig.legAngles[ln]) - 6.5 * rig.legVels[ln]) * safeDt;
        rig.legAngles[ln] = clamp(rig.legAngles[ln] + rig.legVels[ln] * safeDt, -0.20, 0.20);
      }
    } else {
      for (const ln of ['FL', 'FR', 'HL', 'HR']) {
        rig.legVels[ln] += (-50.0 * rig.legAngles[ln] - 10.0 * rig.legVels[ln]) * safeDt;
        rig.legAngles[ln] = clamp(rig.legAngles[ln] + rig.legVels[ln] * safeDt, -0.25, 0.25);
      }
    }

    // 6) Grounded weight-shift sway & diaphragm-to-chest asymmetric breathing!
    rig.weightPhase = (rig.weightPhase + safeDt * (isSleep ? 0.22 : 0.44)) % (Math.PI * 2);
    const swayAmp = (engine.state === 'sit' || engine.state === 'idle' || engine.state === 'pet') ? 0.48 : 0.20;
    rig.weightShift = Math.sin(rig.weightPhase) * 0.010 * swayAmp;
    rig.chestBreath = Math.sin((engine.breathPhase || 0) + 0.52) * 0.5 + 0.5;
    rig.bellyBreath = Math.sin((engine.breathPhase || 0)) * 0.5 + 0.5;

    // 7) Muscular cross-state transition anticipation/follow-through springs!
    rig.transDipVel += (-145.0 * rig.transDip - 14.0 * rig.transDipVel) * safeDt;
    rig.transDip = clamp(rig.transDip + rig.transDipVel * safeDt, -0.18, 0.22);
    rig.transLeanVel += (-120.0 * rig.transLean - 12.5 * rig.transLeanVel) * safeDt;
    rig.transLean = clamp(rig.transLean + rig.transLeanVel * safeDt, -0.24, 0.24);

    // 8) Subtle cornea catchlight glint tracks cursor softly (never bright/googly!)
    rig.eyeGlintX += ((0.18 + lookYaw * 0.14) - rig.eyeGlintX) * Math.min(1, safeDt * 8.0);
    rig.eyeGlintY += ((-0.22 + lookPitch * 0.12) - rig.eyeGlintY) * Math.min(1, safeDt * 8.0);
    rig.eyeGlintAlpha = isSleep ? 0.0 : (isPlay ? 0.30 : 0.20);

    // 9) Subtle living whisker micro-tremor synced to sniff/purr/swat
    const wFreq = engine.state === 'sniff' ? 22.0 : (isSwat ? 28.0 : (sb.purrAmp > 0.05 ? 18.0 : 2.2));
    rig.whiskerPhase = (rig.whiskerPhase + safeDt * wFreq) % (Math.PI * 2);

    return rig;
  }

  return {
    TAIL_SEGS,
    createRigState,
    triggerTransitionImpulse,
    impulseJiggle,
    stepRig,
  };
});
