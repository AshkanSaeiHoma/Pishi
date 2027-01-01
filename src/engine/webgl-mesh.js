// Hardware-Accelerated WebGL2 2.5D Deformable Mesh Renderer for Photorealistic Cat Sprites
// Replaces stair-stepped Canvas 2D strip slicing with a seamless 26x30 triangulated mesh (1,560 tris):
// - Zero strip seams on extreme grab-dangles, skids, jumps, and ledge-scrambles
// - Independent secondary motion: live waving tail, left/right ear twitches, 2.5D head look-at tilt
// - Squishy plush cursor-brushing & poking Gaussian ripples (fur/flesh dims & rebounds!)
// - Dual-texture premultiplied GPU optical crossfade between frames (turns 7fps sprites silky smooth!)
// - Subtle dynamic rim light sheen & grounded contact AO tint matching the desktop

(function initWebGLMeshModule(root, factory) {
  const api = factory();
  root.CatEngineModules = root.CatEngineModules || {};
  root.CatEngineModules.webglMesh = api;
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis, () => {
  const GRID_X = 26;
  const GRID_Y = 30;

  // Calibrated anatomical UV zones on the actual photorealistic British Shorthair WebP sprites
  // (u=0 left, u=1 right in unflipped sprite coords where side-profile faces RIGHT; v=0 top, v=1 paws)
  const SIDE_ZONES = {
    mode: 'side',
    tailBaseU: 0.27, tailBaseV: 0.45, tailTipU: 0.03, tailTipV: 0.68, tailRadius: 0.22,
    headU: 0.84, headV: 0.29, headRadius: 0.25,
    ears: [{ u: 0.78, v: 0.11, r: 0.10, side: 1 }],
    bellyU: 0.50, bellyV: 0.58,
  };
  const UPRIGHT_ZONES = {
    mode: 'upright',
    tailBaseU: 0.68, tailBaseV: 0.82, tailTipU: 0.90, tailTipV: 0.90, tailRadius: 0.20,
    headU: 0.36, headV: 0.24, headRadius: 0.26,
    ears: [
      { u: 0.15, v: 0.10, r: 0.12, side: -1 },
      { u: 0.51, v: 0.10, r: 0.12, side: 1 },
    ],
    bellyU: 0.48, bellyV: 0.60,
  };
  const PICKED_ZONES = {
    mode: 'picked',
    tailBaseU: 0.62, tailBaseV: 0.62, tailTipU: 0.50, tailTipV: 0.92, tailRadius: 0.18,
    headU: 0.34, headV: 0.23, headRadius: 0.26,
    ears: [
      { u: 0.13, v: 0.09, r: 0.12, side: -1 },
      { u: 0.52, v: 0.09, r: 0.12, side: 1 },
    ],
    bellyU: 0.54, bellyV: 0.54,
  };
  const LOW_ZONES = {
    mode: 'low',
    tailBaseU: 0.24, tailBaseV: 0.65, tailTipU: 0.08, tailTipV: 0.76, tailRadius: 0.16,
    headU: 0.66, headV: 0.38, headRadius: 0.22,
    ears: [{ u: 0.60, v: 0.16, r: 0.11, side: 1 }],
    bellyU: 0.46, bellyV: 0.58,
  };

  const POSTURE_ZONES = {
    idle: SIDE_ZONES,
    walk: SIDE_ZONES,
    run: SIDE_ZONES,
    sniff: SIDE_ZONES,
    eat: SIDE_ZONES,
    stretch: SIDE_ZONES,
    pounce: SIDE_ZONES,
    sit: UPRIGHT_ZONES,
    groom: UPRIGHT_ZONES,
    yawn: UPRIGHT_ZONES,
    pet: UPRIGHT_ZONES,
    swat: UPRIGHT_ZONES,
    play_tap: UPRIGHT_ZONES,
    picked: PICKED_ZONES,
    loaf: LOW_ZONES,
    sleep_curled: LOW_ZONES,
    belly: LOW_ZONES,
  };

  function getZones(key) {
    return POSTURE_ZONES[key] || SIDE_ZONES;
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function smoothstep(edge0, edge1, x) {
    const t = clamp((x - edge0) / Math.max(1e-5, edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  const VS_SRC = `#version 300 es
  precision highp float;
  layout(location = 0) in vec2 a_pos;
  layout(location = 1) in vec2 a_uv;
  layout(location = 2) in float a_depth;
  uniform vec2 u_viewport;
  uniform vec2 u_pivot_px;
  out vec2 v_uv;
  out float v_depth;
  out float v_local_v;
  void main() {
    // True subtle 2.5D perspective foreshortening anchored strictly at cat paws/pivot!
    float persp = 1.0 + a_depth * 0.085;
    vec2 p = u_pivot_px + (a_pos - u_pivot_px) * persp;
    vec2 clip = (p / u_viewport) * 2.0 - 1.0;
    clip.y = -clip.y;
    gl_Position = vec4(clip, clamp(-a_depth * 0.2, -0.9, 0.9), 1.0);
    v_uv = a_uv;
    v_depth = a_depth;
    v_local_v = a_uv.y;
  }`;

  const FS_SRC = `#version 300 es
  precision highp float;
  in vec2 v_uv;
  in float v_depth;
  in float v_local_v;
  uniform sampler2D u_tex_cur;
  uniform sampler2D u_tex_prev;
  uniform vec4 u_uv_cur;   // x=u0, y=v0, z=uSpan, w=vSpan
  uniform vec4 u_uv_prev;
  uniform float u_blend;   // 1.0 = full cur, 0.0..1.0 = crossfade from prev
  uniform float u_rim_boost;
  uniform float u_purr_glow;
  uniform vec2 u_light_dir;
  uniform float u_dimple_flash;
  uniform vec2 u_dimple_uv;
  out vec4 fragColor;

  vec4 samplePremul(sampler2D tex, vec2 uv) {
    vec4 c = texture(tex, uv);
    return vec4(c.rgb * c.a, c.a);
  }

  void main() {
    vec2 uvC = u_uv_cur.xy + v_uv * u_uv_cur.zw;
    vec4 cCur = samplePremul(u_tex_cur, uvC);

    vec4 col = cCur;
    if (u_blend < 0.995) {
      vec2 uvP = u_uv_prev.xy + v_uv * u_uv_prev.zw;
      vec4 cPrev = samplePremul(u_tex_prev, uvP);
      col = mix(cPrev, cCur, u_blend);
      // Keep interior pixels crisp and solid (zero opacity dip during blink/walk crossfade!)
      float maxA = max(cPrev.a, cCur.a);
      if (maxA > 0.92 && col.a > 0.72) {
        col.rgb /= max(col.a, 0.001);
        col.a = mix(col.a, 1.0, 0.85);
        col.rgb *= col.a;
      }
    }

    if (col.a < 0.015) discard;

    // Un-premultiply for physically pleasant composited shading
    vec3 rgb = col.rgb / max(col.a, 0.001);

    // Subtle 2.5D velvet sheen + top-edge key highlight + soft paw grounding AO
    float topSheen = (1.0 - smoothstep(0.0, 0.55, v_local_v)) * (0.025 + u_rim_boost * 0.035);
    float pawAO = mix(0.91, 1.0, smoothstep(0.76, 0.98, v_local_v));
    float depthShade = 1.0 + v_depth * 0.08;

    // Subtle plush backlight edge sheen using alpha gradient
    vec2 eps = vec2(u_uv_cur.z * 0.009, u_uv_cur.w * 0.009);
    float aUp = texture(u_tex_cur, clamp(uvC - vec2(0.0, eps.y), 0.0, 1.0)).a;
    float aLight = texture(u_tex_cur, clamp(uvC - u_light_dir * eps, 0.0, 1.0)).a;
    float edgeRim = clamp((col.a - min(aUp, aLight)) * 1.4, 0.0, 1.0) * (1.0 - smoothstep(0.65, 0.95, v_local_v));

    rgb = rgb * pawAO * depthShade + vec3(0.95, 0.93, 0.90) * (topSheen * 0.55 + edgeRim * 0.085);

    // Warm velvety micro-sheen where cursor pets/brushes the fur!
    if (u_dimple_flash > 0.01) {
      float d = length((v_uv - u_dimple_uv) * vec2(1.0, 1.15));
      float glow = (1.0 - smoothstep(0.0, 0.22, d)) * u_dimple_flash * 0.065;
      rgb += vec3(0.98, 0.92, 0.86) * glow;
    }

    // Subtle warm cozy lift while purring
    if (u_purr_glow > 0.01) {
      rgb *= (1.0 + u_purr_glow * 0.025);
    }

    fragColor = vec4(clamp(rgb, 0.0, 1.0) * col.a, col.a);
  }`;

  const FS_SHADOW_SRC = `#version 300 es
  precision highp float;
  in vec2 v_uv;
  uniform float u_alpha;
  out vec4 fragColor;
  void main() {
    vec2 p = (v_uv - vec2(0.5)) * 2.0;
    float d = length(p);
    float a = (1.0 - smoothstep(0.06, 1.0, d));
    a = a * a * u_alpha;
    if (a < 0.005) discard;
    fragColor = vec4(0.03 * a, 0.045 * a, 0.075 * a, a);
  }`;

  function compileShader(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      console.error('[WebGLMesh] Shader compile error:', gl.getShaderInfoLog(sh));
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  function createMeshRenderer(canvas) {
    if (!canvas) return null;
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });
    if (!gl) {
      console.warn('[WebGLMesh] WebGL2 unavailable; using Canvas 2D fallback.');
      return null;
    }

    const vs = compileShader(gl, gl.VERTEX_SHADER, VS_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FS_SRC);
    if (!vs || !fs) return null;
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.error('[WebGLMesh] Program link error:', gl.getProgramInfoLog(prog));
      return null;
    }

    const uniforms = {
      viewport: gl.getUniformLocation(prog, 'u_viewport'),
      pivotPx: gl.getUniformLocation(prog, 'u_pivot_px'),
      texCur: gl.getUniformLocation(prog, 'u_tex_cur'),
      texPrev: gl.getUniformLocation(prog, 'u_tex_prev'),
      uvCur: gl.getUniformLocation(prog, 'u_uv_cur'),
      uvPrev: gl.getUniformLocation(prog, 'u_uv_prev'),
      blend: gl.getUniformLocation(prog, 'u_blend'),
      rimBoost: gl.getUniformLocation(prog, 'u_rim_boost'),
      purrGlow: gl.getUniformLocation(prog, 'u_purr_glow'),
      lightDir: gl.getUniformLocation(prog, 'u_light_dir'),
      dimpleFlash: gl.getUniformLocation(prog, 'u_dimple_flash'),
      dimpleUv: gl.getUniformLocation(prog, 'u_dimple_uv'),
    };

    const shVs = compileShader(gl, gl.VERTEX_SHADER, `#version 300 es
      precision highp float;
      layout(location = 0) in vec2 a_pos;
      layout(location = 1) in vec2 a_uv;
      uniform vec2 u_viewport;
      out vec2 v_uv;
      void main() {
        vec2 clip = (a_pos / u_viewport) * 2.0 - 1.0;
        clip.y = -clip.y;
        gl_Position = vec4(clip, 0.5, 1.0);
        v_uv = a_uv;
      }`);
    const shFs = compileShader(gl, gl.FRAGMENT_SHADER, FS_SHADOW_SRC);
    const shProg = (shVs && shFs) ? gl.createProgram() : null;
    if (shProg) {
      gl.attachShader(shProg, shVs);
      gl.attachShader(shProg, shFs);
      gl.linkProgram(shProg);
    }
    const shUniforms = shProg ? {
      viewport: gl.getUniformLocation(shProg, 'u_viewport'),
      alpha: gl.getUniformLocation(shProg, 'u_alpha'),
    } : null;
    const shVao = gl.createVertexArray();
    const shPosBuf = gl.createBuffer();
    const shPosData = new Float32Array(12);
    const shUvData = new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]);
    const shUvBuf = gl.createBuffer();
    gl.bindVertexArray(shVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, shPosBuf);
    gl.bufferData(gl.ARRAY_BUFFER, shPosData.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, shUvBuf);
    gl.bufferData(gl.ARRAY_BUFFER, shUvData, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    const cols = GRID_X + 1;
    const rows = GRID_Y + 1;
    const vertCount = cols * rows;
    const posData = new Float32Array(vertCount * 2);
    const uvData = new Float32Array(vertCount * 2);
    const depthData = new Float32Array(vertCount);
    const indices = new Uint16Array(GRID_X * GRID_Y * 6);

    for (let r = 0; r < rows; r++) {
      const v = r / GRID_Y;
      for (let c = 0; c < cols; c++) {
        const u = c / GRID_X;
        const i = (r * cols + c) * 2;
        uvData[i] = u;
        uvData[i + 1] = v;
      }
    }
    let ptr = 0;
    for (let r = 0; r < GRID_Y; r++) {
      for (let c = 0; c < cols - 1; c++) {
        const i0 = r * cols + c;
        const i1 = i0 + 1;
        const i2 = i0 + cols;
        const i3 = i2 + 1;
        indices[ptr++] = i0; indices[ptr++] = i2; indices[ptr++] = i1;
        indices[ptr++] = i1; indices[ptr++] = i2; indices[ptr++] = i3;
      }
    }

    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);

    const posBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, posData.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const uvBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
    gl.bufferData(gl.ARRAY_BUFFER, uvData, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 0, 0);

    const depthBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, depthBuf);
    gl.bufferData(gl.ARRAY_BUFFER, depthData.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 0, 0);

    const idxBuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);

    gl.bindVertexArray(null);

    const textures = {};
    let viewW = 1920;
    let viewH = 1080;
    let dpr = 1;
    let crossfade = {
      prevKey: null,
      prevFrame: 0,
      prevMeta: null,
      curKey: null,
      curFrame: 0,
      elapsed: 1.0,
      duration: 0.085,
    };

    function uploadTexture(key, img) {
      if (!img) return null;
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.generateMipmap(gl.TEXTURE_2D);
      textures[key] = tex;
      return tex;
    }

    function resize(w, h, devicePixelRatio) {
      viewW = Math.max(1, w);
      viewH = Math.max(1, h);
      dpr = Math.max(1, devicePixelRatio || 1);
      canvas.width = Math.round(viewW * dpr);
      canvas.height = Math.round(viewH * dpr);
      gl.viewport(0, 0, canvas.width, canvas.height);
    }

    function clear() {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }

    function drawShadow(cx, cy, rx, ry, alpha) {
      if (!shProg || !shUniforms || alpha <= 0.005 || rx <= 1 || ry <= 1) return;
      const x0 = cx - rx;
      const x1 = cx + rx;
      const y0 = cy - ry;
      const y1 = cy + ry;
      shPosData[0] = x0; shPosData[1] = y0;
      shPosData[2] = x1; shPosData[3] = y0;
      shPosData[4] = x0; shPosData[5] = y1;
      shPosData[6] = x0; shPosData[7] = y1;
      shPosData[8] = x1; shPosData[9] = y0;
      shPosData[10] = x1; shPosData[11] = y1;
      gl.useProgram(shProg);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.bindVertexArray(shVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, shPosBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, shPosData);
      gl.uniform2f(shUniforms.viewport, viewW, viewH);
      gl.uniform1f(shUniforms.alpha, alpha);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.bindVertexArray(null);
    }

    function drawCat({
      key,
      meta,
      frame,
      facing,
      posX,
      posY,
      anchorX,
      anchorY,
      extraLiftY,
      drawW,
      drawH,
      rotAngle,
      turnScaleX,
      squashX,
      squashY,
      breathAmt,
      engine,
      simDt,
      wiggleX,
    }) {
      const texCur = textures[key];
      if (!texCur) return false;

      // Smooth GPU optical crossfade tracking
      if (crossfade.curKey !== key || crossfade.curFrame !== frame) {
        crossfade.prevKey = crossfade.curKey || key;
        crossfade.prevFrame = crossfade.curKey ? crossfade.curFrame : frame;
        crossfade.prevMeta = crossfade.curKey ? (crossfade.curMeta || meta) : meta;
        crossfade.curKey = key;
        crossfade.curFrame = frame;
        crossfade.curMeta = meta;
        const isInterp = meta && meta.interpFactor > 1;
        if (crossfade.prevKey === key && key === 'walk') {
          crossfade.duration = isInterp ? 0.028 : 0.088;
        } else if (crossfade.prevKey === key && key === 'run') {
          crossfade.duration = isInterp ? 0.022 : 0.068;
        } else if (crossfade.prevKey === key && key === 'sit') {
          crossfade.duration = 0.042;
        } else if (crossfade.prevKey === key) {
          crossfade.duration = isInterp ? 0.042 : 0.115;
        } else {
          // Cross-posture transition (e.g. idle -> walk or sit -> loaf)
          crossfade.duration = 0.095;
        }
        crossfade.elapsed = 0.0;
      } else {
        crossfade.elapsed = Math.min(crossfade.duration + 0.1, crossfade.elapsed + (simDt || 0.016));
      }

      const canCrossfade = crossfade.prevKey === key && textures[crossfade.prevKey] && crossfade.elapsed < crossfade.duration;
      const blendT = canCrossfade
        ? smoothstep(0.0, 1.0, clamp(crossfade.elapsed / Math.max(0.02, crossfade.duration), 0, 1))
        : 1.0;

      const sb = engine.softBody;
      const sbMod = engine.mods && engine.mods.softBody;
      const prof = sbMod ? sbMod.getPostureProfile(key) : { breathCenterV: 0.56, breathSpreadV: 0.21, breathAmpX: 0.02, breathAmpY: 0.014, purrCenterV: 0.50 };
      const zones = getZones(key);
      const flipSign = facing >= 0 ? 1 : -1;
      const isDragging = Boolean(engine.dragging);
      const isLedgeGrab = engine.state === 'ledge_grab' && Boolean(engine.ledgeGrab);
      const isFalling = Boolean(engine.falling);
      const grabV = sb ? sb.grabV : 0.28;
      const purrOffset = sb && sb.purrAmp > 0.02 ? Math.sin(sb.purrPhase) * 0.72 * sb.purrAmp * engine.config.scale : 0;

      // Secondary VFX springs (safely defaulted if absent)
      const tailWave = sb && Number.isFinite(sb.tailAngle) ? sb.tailAngle : 0;
      const tailTip = sb && Number.isFinite(sb.tailTipLag) ? sb.tailTipLag : 0;
      const earL = sb && Number.isFinite(sb.earL) ? sb.earL : 0;
      const earR = sb && Number.isFinite(sb.earR) ? sb.earR : 0;
      const headYaw = sb && Number.isFinite(sb.headYaw) ? sb.headYaw : 0;
      const headPitch = sb && Number.isFinite(sb.headPitch) ? sb.headPitch : 0;
      const ripples = sb && Array.isArray(sb.ripples) ? sb.ripples : [];
      const bFactor = breathAmt * 44.0;

      // Rotation pivot matching exact grab anchor or grounded feet
      const pivotY = isDragging
        ? (-anchorY + grabV * drawH)
        : (isFalling ? -drawH * 0.46 : -drawH * 0.20);
      const cosR = Math.cos(rotAngle);
      const sinR = Math.sin(rotAngle);
      const scaleXAll = turnScaleX * squashX;
      const scaleYAll = squashY;
      const stretch = sb ? sb.stretch : 0;
      const lagX = sb ? sb.lagX : 0;
      const upperAngle = sb ? sb.upperAngle : 0;
      const lowerAngle = sb ? sb.lowerAngle : 0;
      const airSpread = sb ? sb.airSpread : 0;

      // Pre-compute vertical edge integration for exact paw/grab anchoring
      const rowScaleY = new Float32Array(rows);
      for (let r = 0; r < rows; r++) {
        const v = r / GRID_Y;
        const bDist = (v - prof.breathCenterV) / prof.breathSpreadV;
        const endFade = Math.pow(Math.max(0, Math.sin(v * Math.PI)), 0.45);
        const bw = Math.exp(-0.5 * bDist * bDist) * endFade;
        const bellyW = Math.pow(Math.max(0, Math.sin(v * Math.PI)), 0.85);
        let hm = 1.0;
        if (isDragging) {
          hm = v >= grabV ? (1.0 + stretch * (0.4 + 0.9 * ((v - grabV) / Math.max(0.08, 1 - grabV)))) : (1.0 + stretch * 0.10);
        } else if (isLedgeGrab) {
          hm = v >= 0.22 ? (1.0 + stretch * (0.35 + 0.85 * ((v - 0.22) / 0.78))) : 1.0;
        } else {
          hm = (1.0 + bFactor * prof.breathAmpY * bw) * (1.0 + stretch * (0.38 + 0.82 * bellyW));
          if (isFalling && airSpread > 0.01) hm *= (1.0 - airSpread * 0.045 * bellyW);
        }
        rowScaleY[r] = clamp(hm, 0.72, 1.28);
      }

      const rowY = new Float32Array(rows);
      rowY[0] = 0;
      const dyStep = drawH / GRID_Y;
      for (let r = 1; r < rows; r++) {
        rowY[r] = rowY[r - 1] + dyStep * (rowScaleY[r - 1] + rowScaleY[r]) * 0.5;
      }
      let anchorShiftY = drawH - rowY[GRID_Y];
      if (isDragging) {
        const fi = clamp(grabV * GRID_Y, 0, GRID_Y - 0.001);
        const i0 = Math.floor(fi);
        const f = fi - i0;
        anchorShiftY = grabV * drawH - (rowY[i0] + (rowY[i0 + 1] - rowY[i0]) * f);
      } else if (isLedgeGrab) {
        const fi = 0.22 * GRID_Y;
        const i0 = Math.floor(fi);
        const f = fi - i0;
        anchorShiftY = 0.22 * drawH - (rowY[i0] + (rowY[i0 + 1] - rowY[i0]) * f);
      }

      let bestRippleAmp = 0;
      let bestRippleU = 0.5;
      let bestRippleV = 0.5;
      for (let k = 0; k < ripples.length; k++) {
        if (ripples[k].amp > bestRippleAmp) {
          bestRippleAmp = ripples[k].amp;
          bestRippleU = ripples[k].u;
          bestRippleV = ripples[k].v;
        }
      }

      for (let r = 0; r < rows; r++) {
        const v = r / GRID_Y;
        const bDist = (v - prof.breathCenterV) / prof.breathSpreadV;
        const endFade = Math.pow(Math.max(0, Math.sin(v * Math.PI)), 0.45);
        const breathW = Math.exp(-0.5 * bDist * bDist) * endFade;
        const pDist = (v - prof.purrCenterV) / 0.16;
        const purrW = Math.exp(-0.5 * pDist * pDist);
        const bellyW = Math.pow(Math.max(0, Math.sin(v * Math.PI)), 0.85);
        const pawLock = (isDragging || isLedgeGrab || isFalling) ? 1.0 : (1.0 - smoothstep(0.84, 0.99, v));

        let rowDx = 0;
        let rowSx = 1.0;
        if (isDragging) {
          if (v >= grabV) {
            const u = (v - grabV) / Math.max(0.08, 1 - grabV);
            rowDx = drawH * (u * Math.sin(upperAngle) * 0.22 + u * u * Math.sin(lowerAngle) * 0.22);
            rowSx = (1.0 + breathAmt * breathW * 1.45) / Math.sqrt(Math.max(0.76, rowScaleY[r]));
          } else {
            const u = (grabV - v) / Math.max(0.08, grabV);
            rowDx = -drawH * u * Math.sin(upperAngle) * 0.08;
            rowSx = 1.0 + breathAmt * breathW * 1.25;
          }
        } else if (isLedgeGrab) {
          if (v >= 0.22) {
            const u = (v - 0.22) / 0.78;
            rowDx = drawH * (u * Math.sin(upperAngle) * 0.28 + u * u * Math.sin(lowerAngle) * 0.34);
            rowSx = 1.0 / Math.sqrt(Math.max(0.78, rowScaleY[r]));
          }
        } else {
          const heightFromPaws = 1.0 - v;
          rowDx = lagX * Math.pow(heightFromPaws, 1.45);
          rowSx = (1.0 + bFactor * prof.breathAmpX * breathW) / Math.sqrt(Math.max(0.72, 1.0 + stretch * bellyW * 0.92));
          if (isFalling && airSpread > 0.01) rowSx *= (1.0 + airSpread * 0.085 * bellyW);
          if (Math.abs(upperAngle) > 0.004 || Math.abs(lowerAngle) > 0.004) {
            rowDx += drawH * (Math.pow(heightFromPaws, 1.2) * Math.sin(upperAngle) * 0.24 - Math.pow(v, 1.4) * Math.sin(lowerAngle) * 0.14);
          }
        }

        const baseY = rowY[r] + anchorShiftY;
        for (let c = 0; c < cols; c++) {
          const u = c / GRID_X;
          const idx = r * cols + c;
          const centerX = (u - 0.5) * drawW * rowSx;
          let lx = drawW * 0.5 + centerX + rowDx + purrOffset * purrW + wiggleX;
          let ly = baseY;
          // 2.5D subtle volumetric spine depth (shoulders/head puff forward subtly!)
          let depth = Math.sin(u * Math.PI) * Math.sin(v * Math.PI) * 0.14;

          // 1) Independent live Verlet/Spring Tail Wave!
          if (zones.mode === 'side' && u < zones.tailBaseU + 0.03) {
            const tU = clamp((zones.tailBaseU - u) / Math.max(0.05, zones.tailBaseU - zones.tailTipU), 0, 1);
            // Exclude hind leg base region strictly!
            const legGuard = 1.0 - smoothstep(0.68, 0.85, v) * smoothstep(0.16, 0.28, u);
            const tw = tU * tU * legGuard;
            ly += tw * (tailWave * drawH * 0.135 + tailTip * drawH * 0.095);
            lx -= tw * Math.abs(tailWave) * drawW * 0.012;
            depth += tw * tailWave * 0.22;
          } else if (zones.mode === 'upright' || zones.mode === 'picked') {
            const dTail = Math.hypot((u - zones.tailTipU) / 0.18, (v - zones.tailTipV) / 0.16);
            if (dTail < 1.0) {
              const tw = (1.0 - dTail) * (1.0 - dTail);
              lx += tw * (tailWave * drawW * 0.09 + tailTip * drawW * 0.06);
              if (zones.mode === 'upright') ly -= tw * Math.max(0, tailWave) * drawH * 0.03;
            }
          }

          // 2) Independent 2.5D Head Look-At Micro-Tilt & Parallax Depth!
          const dh = Math.hypot((u - zones.headU) / zones.headRadius, (v - zones.headV) / (zones.headRadius * 1.15));
          if (dh < 1.0) {
            const hw = (1.0 - dh * dh);
            const hw2 = hw * hw * pawLock;
            lx += hw2 * headYaw * drawW * 0.030;
            ly += hw2 * headPitch * drawH * 0.026;
            depth += hw2 * (0.24 + Math.abs(headYaw) * 0.12);
          }

          // 3) Independent Left & Right Ear Twitch Flicks!
          for (let ei = 0; ei < zones.ears.length; ei++) {
            const ear = zones.ears[ei];
            const de = Math.hypot((u - ear.u) / ear.r, (v - ear.v) / (ear.r * 1.15));
            if (de < 1.0) {
              const ew = (1.0 - de) * (1.0 - de);
              const flick = ear.side < 0 ? earL : earR;
              lx += ew * flick * ear.side * drawW * 0.048;
              ly += ew * Math.abs(flick) * drawH * 0.036;
            }
          }

          // 4) Interactive Plush Fur/Skin Cursor Ripples (squish + rebound under mouse!)
          for (let k = 0; k < ripples.length; k++) {
            const rp = ripples[k];
            if (rp.amp <= 0.002) continue;
            const dr = Math.hypot((u - rp.u) * 1.0, (v - rp.v) * (drawH / Math.max(1, drawW)));
            if (dr < 0.24) {
              const rw = Math.exp(-dr * dr * 38.0) * rp.amp * pawLock;
              lx += rp.dx * rw;
              ly += rp.dy * rw;
              depth -= rw * 0.04;
            }
          }

          // Transform sprite-local -> screen coords matching Canvas 2D transform exactly
          let tx = (lx - anchorX) * scaleXAll;
          let ty = (ly - anchorY + extraLiftY) * scaleYAll;
          if (Math.abs(rotAngle) > 0.001) {
            const dyP = ty - pivotY;
            const rx = tx * cosR - dyP * sinR;
            const ry = tx * sinR + dyP * cosR + pivotY;
            tx = rx;
            ty = ry;
          }
          posData[idx * 2] = posX + tx;
          posData[idx * 2 + 1] = posY + ty;
          depthData[idx] = depth;
        }
      }

      gl.useProgram(prog);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, posData);
      gl.bindBuffer(gl.ARRAY_BUFFER, depthBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, depthData);

      const uSpan = 1.0 / Math.max(1, meta.frameCount);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texCur);
      gl.uniform1i(uniforms.texCur, 0);
      gl.uniform4f(uniforms.uvCur, frame * uSpan, 0.0, uSpan, 1.0);

      const prevTex = canCrossfade ? textures[crossfade.prevKey] : texCur;
      const pSpan = crossfade.prevMeta ? (1.0 / Math.max(1, crossfade.prevMeta.frameCount)) : uSpan;
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, prevTex);
      gl.uniform1i(uniforms.texPrev, 1);
      gl.uniform4f(uniforms.uvPrev, crossfade.prevFrame * pSpan, 0.0, pSpan, 1.0);

      gl.uniform2f(uniforms.viewport, viewW, viewH);
      gl.uniform2f(uniforms.pivotPx, posX, posY);
      gl.uniform1f(uniforms.blend, blendT);
      gl.uniform1f(uniforms.rimBoost, isFalling || engine.state === 'run' ? 0.9 : 0.35);
      gl.uniform1f(uniforms.purrGlow, sb ? sb.purrAmp : 0);
      gl.uniform2f(uniforms.lightDir, flipSign * 0.45, -0.88);
      gl.uniform1f(uniforms.dimpleFlash, clamp(bestRippleAmp * 3.0, 0, 1));
      gl.uniform2f(uniforms.dimpleUv, bestRippleU, bestRippleV);

      gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0);
      gl.bindVertexArray(null);
      return true;
    }

    return {
      uploadTexture,
      resize,
      clear,
      drawShadow,
      drawCat,
      getZones,
      isAnimatingCrossfade: () => crossfade.elapsed < crossfade.duration,
    };
  }

  return {
    createMeshRenderer,
    getZones,
  };
});
