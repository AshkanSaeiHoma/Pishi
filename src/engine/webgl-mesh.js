// Hardware-Accelerated WebGL2 32x36 Articulated Rig Renderer (Live2D/Spine2D-style)
// Features:
// - Seamless 32x36 triangulated mesh (2,304 tris) driven by auto-detected landmarks (rig.json)
// - True 4-segment hierarchical FK/Verlet tail skinning following exact per-frame tail centerline
// - True articulated ear-pinna hinge rotations + mood-driven "airplane ears" flattening
// - True head-neck ball joint with gyro horizon stabilization & 2.5D face depth parallax
// - True 4-separated-limb dangling & diagonal paddling on picked/falling poses
// - Chubby British Shorthair soft-tissue belly pouch & cheek jiggle springs
// - Grounded weight-shift sway + diaphragm-to-chest asymmetric breathing + muscular transition dip
// - Live projected ground silhouette cast shadow (uses the ACTUAL deformed mesh & tail!)
// - Subtle live wet-eye specular cornea catchlight glints (strictly on open-eye frames)
// - Continuous sub-frame fractional optical crossfade (locked 60 FPS fluidity on RIFE strips)

(function initWebGLMeshModule(root, factory) {
  const api = factory();
  root.CatEngineModules = root.CatEngineModules || {};
  root.CatEngineModules.webglMesh = api;
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis, () => {
  const GRID_X = 32;
  const GRID_Y = 36;

  // Fallback anatomical zones if rig.json is still loading or absent
  const SIDE_ZONES = {
    mode: 'side',
    head: { u: 0.84, v: 0.28, ru: 0.18, rv: 0.28, neckU: 0.72, neckV: 0.42 },
    ears: [{ side: 1, baseU: 0.80, baseV: 0.16, tipU: 0.78, tipV: 0.05, r: 0.125 }],
    eyes: [],
    tail: [[0.26, 0.45], [0.20, 0.52], [0.14, 0.60], [0.08, 0.65], [0.03, 0.68]],
    tailRadius: 0.11,
    belly: { u: 0.50, v: 0.58, r: 0.22 },
    legs: null,
  };
  const UPRIGHT_ZONES = {
    mode: 'upright',
    head: { u: 0.30, v: 0.24, ru: 0.28, rv: 0.22, neckU: 0.35, neckV: 0.38 },
    ears: [
      { side: -1, baseU: 0.14, baseV: 0.16, tipU: 0.09, tipV: 0.05, r: 0.135 },
      { side: 1, baseU: 0.44, baseV: 0.16, tipU: 0.49, tipV: 0.05, r: 0.135 },
    ],
    eyes: [],
    tail: [[0.64, 0.85], [0.74, 0.87], [0.84, 0.86], [0.91, 0.84], [0.95, 0.80]],
    tailRadius: 0.14,
    belly: { u: 0.48, v: 0.62, r: 0.26 },
    legs: null,
  };
  const PICKED_ZONES = {
    mode: 'picked',
    head: { u: 0.28, v: 0.23, ru: 0.28, rv: 0.21, neckU: 0.33, neckV: 0.38 },
    ears: [
      { side: -1, baseU: 0.14, baseV: 0.15, tipU: 0.09, tipV: 0.04, r: 0.135 },
      { side: 1, baseU: 0.44, baseV: 0.15, tipU: 0.49, tipV: 0.04, r: 0.135 },
    ],
    eyes: [],
    tail: [[0.62, 0.66], [0.58, 0.74], [0.53, 0.82], [0.48, 0.89], [0.43, 0.94]],
    tailRadius: 0.14,
    belly: { u: 0.56, v: 0.50, r: 0.24 },
    legs: {
      FL: { hipU: 0.18, hipV: 0.46, pawU: 0.13, pawV: 0.78, r: 0.14 },
      FR: { hipU: 0.44, hipV: 0.48, pawU: 0.43, pawV: 0.75, r: 0.14 },
      HL: { hipU: 0.36, hipV: 0.66, pawU: 0.26, pawV: 0.87, r: 0.14 },
      HR: { hipU: 0.83, hipV: 0.66, pawU: 0.86, pawV: 0.94, r: 0.15 },
    },
  };
  const LOW_ZONES = {
    mode: 'low',
    head: { u: 0.30, v: 0.38, ru: 0.22, rv: 0.26, neckU: 0.38, neckV: 0.46 },
    ears: [
      { side: -1, baseU: 0.14, baseV: 0.24, tipU: 0.10, tipV: 0.12, r: 0.12 },
      { side: 1, baseU: 0.46, baseV: 0.24, tipU: 0.50, tipV: 0.12, r: 0.12 },
    ],
    eyes: [],
    tail: [[0.86, 0.68], [0.90, 0.76], [0.92, 0.84], [0.90, 0.90], [0.85, 0.93]],
    tailRadius: 0.12,
    belly: { u: 0.52, v: 0.56, r: 0.26 },
    legs: null,
  };

  const POSTURE_DEFAULTS = {
    idle: SIDE_ZONES, walk: SIDE_ZONES, run: SIDE_ZONES, sniff: SIDE_ZONES,
    eat: SIDE_ZONES, stretch: SIDE_ZONES, pounce: SIDE_ZONES,
    sit: UPRIGHT_ZONES, groom: UPRIGHT_ZONES, yawn: UPRIGHT_ZONES,
    pet: UPRIGHT_ZONES, swat: UPRIGHT_ZONES, play_tap: UPRIGHT_ZONES,
    picked: PICKED_ZONES, loaf: LOW_ZONES, sleep_curled: LOW_ZONES, belly: LOW_ZONES,
  };

  function getZones(key) {
    return POSTURE_DEFAULTS[key] || SIDE_ZONES;
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function smoothstep(edge0, edge1, x) {
    const t = clamp((x - edge0) / Math.max(1e-5, edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  // Distance from point (px, py) to segment (ax, ay)->(bx, by), plus parameter t in [0, 1]
  function segDist(px, py, ax, ay, bx, by) {
    const vx = bx - ax;
    const vy = by - ay;
    const wx = px - ax;
    const wy = py - ay;
    const c2 = vx * vx + vy * vy;
    const t = c2 > 1e-6 ? clamp((wx * vx + wy * vy) / c2, 0, 1) : 0;
    const qx = ax + vx * t;
    const qy = ay + vy * t;
    return { dist: Math.hypot(px - qx, py - qy), t, qx, qy };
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
  uniform vec4 u_uv_cur;
  uniform vec4 u_uv_prev;
  uniform float u_blend;
  uniform float u_rim_boost;
  uniform float u_purr_glow;
  uniform vec2 u_light_dir;
  uniform float u_dimple_flash;
  uniform vec2 u_dimple_uv;
  // Live wet-eye cornea specular catchlight uniforms (up to 2 verified open eyes)
  uniform float u_eye_count;
  uniform vec4 u_eye0; // x=u, y=v, z=ru, w=rv
  uniform vec4 u_eye1;
  uniform vec2 u_glint_off;
  uniform float u_glint_alpha;
  out vec4 fragColor;

  vec4 samplePremul(sampler2D tex, vec2 uv) {
    vec4 c = texture(tex, uv);
    return vec4(c.rgb * c.a, c.a);
  }

  float eyeSpec(vec2 uv, vec4 eye) {
    vec2 r = max(vec2(0.004), eye.zw);
    vec2 gPos = eye.xy + u_glint_off * r * 0.45;
    float d = length((uv - gPos) / (r * 0.22));
    float dotHi = exp(-d * d * 4.5);
    float inIris = 1.0 - smoothstep(0.55, 0.85, length((uv - eye.xy) / r));
    return dotHi * inIris;
  }

  void main() {
    vec2 uvC = u_uv_cur.xy + v_uv * u_uv_cur.zw;
    vec4 cCur = samplePremul(u_tex_cur, uvC);

    vec4 col = cCur;
    if (u_blend < 0.995) {
      vec2 uvP = u_uv_prev.xy + v_uv * u_uv_prev.zw;
      vec4 cPrev = samplePremul(u_tex_prev, uvP);
      col = mix(cPrev, cCur, u_blend);
      float maxA = max(cPrev.a, cCur.a);
      if (maxA > 0.92 && col.a > 0.72) {
        col.rgb /= max(col.a, 0.001);
        col.a = mix(col.a, 1.0, 0.85);
        col.rgb *= col.a;
      }
    }

    if (col.a < 0.015) discard;
    vec3 rgb = col.rgb / max(col.a, 0.001);

    // Subtle 2.5D velvet sheen + paw grounding AO + depth relief
    float topSheen = (1.0 - smoothstep(0.0, 0.55, v_local_v)) * (0.025 + u_rim_boost * 0.036);
    float pawAO = mix(0.90, 1.0, smoothstep(0.75, 0.98, v_local_v));
    float depthShade = 1.0 + v_depth * 0.095;

    vec2 eps = vec2(u_uv_cur.z * 0.009, u_uv_cur.w * 0.009);
    float aUp = texture(u_tex_cur, clamp(uvC - vec2(0.0, eps.y), 0.0, 1.0)).a;
    float aLight = texture(u_tex_cur, clamp(uvC - u_light_dir * eps, 0.0, 1.0)).a;
    float edgeRim = clamp((col.a - min(aUp, aLight)) * 1.4, 0.0, 1.0) * (1.0 - smoothstep(0.65, 0.95, v_local_v));

    rgb = rgb * pawAO * depthShade + vec3(0.96, 0.94, 0.90) * (topSheen * 0.55 + edgeRim * 0.09);

    // Ultra-subtle wet-eye cornea glint strictly inside bright amber irises (never googly!)
    if (u_eye_count > 0.5 && u_glint_alpha > 0.01) {
      float spec = eyeSpec(v_uv, u_eye0);
      if (u_eye_count > 1.5) spec = max(spec, eyeSpec(v_uv, u_eye1));
      float amberMask = smoothstep(0.10, 0.28, rgb.r - rgb.b);
      rgb += vec3(1.0, 0.97, 0.90) * (spec * u_glint_alpha * amberMask * 0.34);
    }

    if (u_dimple_flash > 0.01) {
      float d = length((v_uv - u_dimple_uv) * vec2(1.0, 1.15));
      float glow = (1.0 - smoothstep(0.0, 0.22, d)) * u_dimple_flash * 0.065;
      rgb += vec3(0.98, 0.92, 0.86) * glow;
    }

    if (u_purr_glow > 0.01) {
      rgb *= (1.0 + u_purr_glow * 0.028);
    }

    fragColor = vec4(clamp(rgb, 0.0, 1.0) * col.a, col.a);
  }`;

  // Projected real-silhouette ground shadow shader (uses the ACTUAL deformed live cat mesh!)
  const VS_SIL_SHADOW_SRC = `#version 300 es
  precision highp float;
  layout(location = 0) in vec2 a_pos;
  layout(location = 1) in vec2 a_uv;
  uniform vec2 u_viewport;
  uniform float u_ground_y;
  uniform float u_skew_x;
  uniform float u_flatten_y;
  out vec2 v_uv;
  out float v_height;
  void main() {
    float h = max(0.0, u_ground_y - a_pos.y);
    vec2 p = vec2(a_pos.x + h * u_skew_x, u_ground_y - h * u_flatten_y);
    vec2 clip = (p / u_viewport) * 2.0 - 1.0;
    clip.y = -clip.y;
    gl_Position = vec4(clip, 0.6, 1.0);
    v_uv = a_uv;
    v_height = h;
  }`;

  const FS_SIL_SHADOW_SRC = `#version 300 es
  precision highp float;
  in vec2 v_uv;
  in float v_height;
  uniform sampler2D u_tex_cur;
  uniform vec4 u_uv_cur;
  uniform float u_alpha;
  out vec4 fragColor;
  void main() {
    vec2 uvC = u_uv_cur.xy + v_uv * u_uv_cur.zw;
    // Soft penumbra blur widened gently as cat parts rise higher off the taskbar!
    vec2 spread = vec2(u_uv_cur.z, u_uv_cur.w) * (0.012 + clamp(v_height * 0.00018, 0.0, 0.032));
    float a = texture(u_tex_cur, uvC).a * 0.34;
    a += texture(u_tex_cur, clamp(uvC + vec2(spread.x, 0.0), 0.0, 1.0)).a * 0.165;
    a += texture(u_tex_cur, clamp(uvC - vec2(spread.x, 0.0), 0.0, 1.0)).a * 0.165;
    a += texture(u_tex_cur, clamp(uvC + vec2(0.0, spread.y), 0.0, 1.0)).a * 0.165;
    a += texture(u_tex_cur, clamp(uvC - vec2(0.0, spread.y), 0.0, 1.0)).a * 0.165;
    float falloff = exp(-v_height * 0.0052);
    float outA = a * falloff * u_alpha;
    if (outA < 0.006) discard;
    fragColor = vec4(0.025 * outA, 0.038 * outA, 0.068 * outA, outA);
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
      eyeCount: gl.getUniformLocation(prog, 'u_eye_count'),
      eye0: gl.getUniformLocation(prog, 'u_eye0'),
      eye1: gl.getUniformLocation(prog, 'u_eye1'),
      glintOff: gl.getUniformLocation(prog, 'u_glint_off'),
      glintAlpha: gl.getUniformLocation(prog, 'u_glint_alpha'),
    };

    // Projected silhouette cast-shadow shader program
    const silVs = compileShader(gl, gl.VERTEX_SHADER, VS_SIL_SHADOW_SRC);
    const silFs = compileShader(gl, gl.FRAGMENT_SHADER, FS_SIL_SHADOW_SRC);
    const silProg = (silVs && silFs) ? gl.createProgram() : null;
    if (silProg) {
      gl.attachShader(silProg, silVs);
      gl.attachShader(silProg, silFs);
      gl.linkProgram(silProg);
    }
    const silUniforms = silProg ? {
      viewport: gl.getUniformLocation(silProg, 'u_viewport'),
      groundY: gl.getUniformLocation(silProg, 'u_ground_y'),
      skewX: gl.getUniformLocation(silProg, 'u_skew_x'),
      flattenY: gl.getUniformLocation(silProg, 'u_flatten_y'),
      texCur: gl.getUniformLocation(silProg, 'u_tex_cur'),
      uvCur: gl.getUniformLocation(silProg, 'u_uv_cur'),
      alpha: gl.getUniformLocation(silProg, 'u_alpha'),
    } : null;

    // Soft contact AO oval shadow program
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
    let rigData = null;
    let viewW = 1920;
    let viewH = 1080;
    let dpr = 1;
    let crossfade = {
      prevKey: null,
      prevFrame: 0,
      prevMeta: null,
      curKey: null,
      curFrame: 0,
      curMeta: null,
      elapsed: 1.0,
      duration: 0.085,
    };

    function setRigData(data) {
      rigData = data && data.animations ? data : null;
    }

    function sampleRigFrame(key, frameFloat, meta) {
      const fallback = getZones(key);
      const anim = rigData && rigData.animations && rigData.animations[key];
      if (!anim || !Array.isArray(anim.frames) || anim.frames.length === 0) return fallback;
      const n = anim.frames.length;
      const isLoop = Boolean(meta && meta.loop);
      const f = clamp(Number.isFinite(frameFloat) ? frameFloat : 0, 0, isLoop ? n : n - 1);
      const i0 = Math.floor(f) % n;
      const i1 = isLoop ? (i0 + 1) % n : Math.min(n - 1, i0 + 1);
      const t = f - Math.floor(f);
      const a = anim.frames[i0];
      const b = anim.frames[i1];
      if (!a || !b || t < 0.001 || i0 === i1) {
        return Object.assign({ mode: anim.mode }, a || fallback);
      }
      const nearest = t < 0.5 ? a : b;
      const tail = (a.tail && b.tail && a.tail.length === b.tail.length)
        ? a.tail.map((pt, idx) => [lerp(pt[0], b.tail[idx][0], t), lerp(pt[1], b.tail[idx][1], t)])
        : (a.tail || fallback.tail);
      const ears = (a.ears && b.ears && a.ears.length === b.ears.length)
        ? a.ears.map((e, idx) => ({
            side: e.side,
            baseU: lerp(e.baseU, b.ears[idx].baseU, t),
            baseV: lerp(e.baseV, b.ears[idx].baseV, t),
            tipU: lerp(e.tipU, b.ears[idx].tipU, t),
            tipV: lerp(e.tipV, b.ears[idx].tipV, t),
            r: lerp(e.r, b.ears[idx].r, t),
          }))
        : (a.ears || fallback.ears);
      return {
        mode: anim.mode,
        head: {
          u: lerp(a.head.u, b.head.u, t),
          v: lerp(a.head.v, b.head.v, t),
          ru: lerp(a.head.ru, b.head.ru, t),
          rv: lerp(a.head.rv, b.head.rv, t),
          neckU: lerp(a.head.neckU, b.head.neckU, t),
          neckV: lerp(a.head.neckV, b.head.neckV, t),
        },
        ears,
        eyes: nearest.eyes || [],
        tail,
        tailRadius: lerp(a.tailRadius || 0.11, b.tailRadius || 0.11, t),
        belly: {
          u: lerp(a.belly.u, b.belly.u, t),
          v: lerp(a.belly.v, b.belly.v, t),
          r: lerp(a.belly.r, b.belly.r, t),
        },
        legs: a.legs || null,
      };
    }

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
      frameFloat,
      facing,
      posX,
      posY,
      shadowGroundY,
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

      // Determine continuous sub-frame dual-texture blend vs cross-posture fade!
      const useSubFrame = (
        crossfade.curKey === key &&
        meta.frameCount > 1 &&
        Number.isFinite(frameFloat) &&
        !['sit', 'loaf'].includes(key) &&
        meta.interpFactor > 1
      );

      let frameA = frame;
      let frameB = frame;
      let texPrev = texCur;
      let prevMeta = meta;
      let blendT = 1.0;

      if (useSubFrame) {
        const n = meta.frameCount;
        const wrapped = meta.interpLoop ? (((frameFloat % n) + n) % n) : clamp(frameFloat, 0, n - 1);
        frameB = Math.floor(wrapped) % n;
        const nextF = meta.interpLoop ? (frameB + 1) % n : Math.min(n - 1, frameB + 1);
        const frac = wrapped - Math.floor(wrapped);
        frameA = frameB;
        frameB = nextF;
        blendT = smoothstep(0.0, 1.0, frac);
        crossfade.curFrame = frame;
        crossfade.elapsed = crossfade.duration + 0.1;
      } else {
        if (crossfade.curKey !== key || crossfade.curFrame !== frame) {
          crossfade.prevKey = crossfade.curKey || key;
          crossfade.prevFrame = crossfade.curKey ? crossfade.curFrame : frame;
          crossfade.prevMeta = crossfade.curKey ? (crossfade.curMeta || meta) : meta;
          crossfade.curKey = key;
          crossfade.curFrame = frame;
          crossfade.curMeta = meta;
          const isInterp = meta && meta.interpFactor > 1;
          if (crossfade.prevKey === key && key === 'walk') crossfade.duration = isInterp ? 0.028 : 0.088;
          else if (crossfade.prevKey === key && key === 'run') crossfade.duration = isInterp ? 0.022 : 0.068;
          else if (crossfade.prevKey === key && key === 'sit') crossfade.duration = 0.042;
          else if (crossfade.prevKey === key) crossfade.duration = isInterp ? 0.042 : 0.115;
          else crossfade.duration = 0.095;
          crossfade.elapsed = 0.0;
        } else {
          crossfade.elapsed = Math.min(crossfade.duration + 0.1, crossfade.elapsed + (simDt || 0.016));
        }
        const canCross = crossfade.prevKey && textures[crossfade.prevKey] && crossfade.prevKey === key && crossfade.elapsed < crossfade.duration;
        if (canCross) {
          texPrev = textures[crossfade.prevKey];
          prevMeta = crossfade.prevMeta || meta;
          frameA = crossfade.prevFrame;
          frameB = frame;
          blendT = smoothstep(0.0, 1.0, clamp(crossfade.elapsed / Math.max(0.02, crossfade.duration), 0, 1));
        }
      }

      const sb = engine.softBody;
      const sbMod = engine.mods && engine.mods.softBody;
      const rig = sb && sb.rig ? sb.rig : null;
      const prof = sbMod ? sbMod.getPostureProfile(key) : { breathCenterV: 0.56, breathSpreadV: 0.21, breathAmpX: 0.02, breathAmpY: 0.014, purrCenterV: 0.50 };
      const lm = sampleRigFrame(key, Number.isFinite(frameFloat) ? frameFloat : frame, meta);

      const flipSign = facing >= 0 ? 1 : -1;
      const isDragging = Boolean(engine.dragging);
      const isLedgeGrab = engine.state === 'ledge_grab' && Boolean(engine.ledgeGrab);
      const isFalling = Boolean(engine.falling);
      const grabV = sb ? sb.grabV : 0.28;
      // Soft symmetric breathing-like purr chest expand (ZERO horizontal shaking/buzzing!)
      const purrExpand = (sb && sb.purrAmp > 0.02) ? (Math.sin(sb.purrPhase) * 0.0055 * sb.purrAmp) : 0;

      // Secondary biomechanical channels (strictly preserve crisp natural facial proportions!)
      const isExpressiveFace = key === 'pet' || key === 'groom' || key === 'yawn' || key === 'swat' || key === 'belly';
      const faceDamp = isExpressiveFace ? 0.15 : 1.0;
      const tailSegs = rig ? rig.tailSegs : [sb ? sb.tailAngle || 0 : 0, sb ? sb.tailTipLag || 0 : 0, sb ? sb.tailTipLag || 0 : 0, sb ? sb.tailTipLag || 0 : 0];
      const earLAng = (key === 'pet' ? 0 : (rig ? rig.earLAngle : (sb ? (sb.earL || 0) * 0.30 : 0)));
      const earRAng = (key === 'pet' ? 0 : (rig ? rig.earRAngle : (sb ? (sb.earR || 0) * 0.30 : 0)));
      const earFlatten = key === 'pet' ? 0 : (rig ? rig.earFlatten : 0);
      const headRoll = (isDragging || isFalling) ? (rig ? rig.headRoll : 0) : 0;
      const headYaw = (rig ? rig.headParallaxX : (sb ? sb.headYaw || 0 : 0)) * faceDamp;
      const headPitch = (rig ? rig.headParallaxY : (sb ? sb.headPitch || 0 : 0)) * faceDamp;
      const bellyX = rig ? rig.bellyX : 0;
      const bellyY = rig ? rig.bellyY : 0;
      const cheekJiggle = isExpressiveFace ? 0 : (rig ? rig.cheekJiggle : 0);
      const weightShift = rig ? rig.weightShift : 0;
      const transDip = rig ? rig.transDip : 0;
      const transLean = rig ? rig.transLean : 0;
      const legAngles = rig ? rig.legAngles : null;
      const whiskerWave = (!isExpressiveFace && rig) ? Math.sin(rig.whiskerPhase) * (engine.state === 'sniff' ? 0.005 : 0.0012) : 0;
      const ripples = sb && Array.isArray(sb.ripples) ? sb.ripples : [];

      // Diaphragm-to-chest asymmetric breathing!
      const bFactor = breathAmt * 44.0;
      const chestFactor = rig ? bFactor * (0.65 + rig.chestBreath * 0.55) : bFactor;
      const bellyBreathFactor = rig ? bFactor * (0.65 + rig.bellyBreath * 0.55) : bFactor;

      // Pin grounded feet firmly during petting lean so paws NEVER slide or wobble on the taskbar!
      const pivotY = isDragging
        ? (-anchorY + grabV * drawH)
        : (isFalling ? -drawH * 0.46 : (engine.state === 'pet' ? 0 : -drawH * 0.20));
      const cosR = Math.cos(rotAngle);
      const sinR = Math.sin(rotAngle);
      const scaleXAll = turnScaleX * squashX;
      const scaleYAll = squashY;
      const stretch = clamp((sb ? sb.stretch : 0) - transDip * 0.35, -0.32, 0.26);
      const lagX = (sb ? sb.lagX : 0) + transLean * drawW * 0.085;
      const upperAngle = sb ? sb.upperAngle : 0;
      const lowerAngle = sb ? sb.lowerAngle : 0;
      const airSpread = sb ? sb.airSpread : 0;

      // Precompute FK cumulative tail chain rotated positions (in local px space!)
      const tailPts = lm.tail || SIDE_ZONES.tail;
      const tailLen = tailPts.length;
      const tailRotPts = new Array(tailLen);
      const tailCumAng = new Float32Array(Math.max(1, tailLen - 1));
      if (tailLen >= 2) {
        tailRotPts[0] = [tailPts[0][0] * drawW, tailPts[0][1] * drawH];
        let cum = 0;
        const segScale = lm.mode === 'side' ? 0.26 : (lm.mode === 'picked' ? 0.24 : 0.18);
        for (let s = 0; s < tailLen - 1; s++) {
          cum = clamp(cum + (tailSegs[s] || 0) * segScale, -0.68, 0.68);
          tailCumAng[s] = cum;
          const dxS = (tailPts[s + 1][0] - tailPts[s][0]) * drawW;
          const dyS = (tailPts[s + 1][1] - tailPts[s][1]) * drawH;
          const cs = Math.cos(cum);
          const sn = Math.sin(cum);
          tailRotPts[s + 1] = [
            tailRotPts[s][0] + dxS * cs - dyS * sn,
            tailRotPts[s][1] + dxS * sn + dyS * cs,
          ];
        }
      }
      const tailRad = lm.tailRadius || 0.11;

      // Vertical edge integration keeping grounded paws (or grab anchor) rock-solid!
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
          const bf = v < 0.50 ? chestFactor : bellyBreathFactor;
          hm = (1.0 + bf * prof.breathAmpY * bw) * (1.0 + stretch * (0.38 + 0.82 * bellyW));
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

      const head = lm.head || SIDE_ZONES.head;
      const belly = lm.belly || SIDE_ZONES.belly;
      const ears = lm.ears || [];
      const legs = lm.legs || null;
      const aspect = drawH / Math.max(1, drawW);
      const legKeys = (legs && legAngles) ? ['FL', 'FR', 'HL', 'HR'] : null;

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
            rowDx = drawH * (u * Math.sin(upperAngle) * 0.22 + u * u * Math.sin(lowerAngle) * 0.24);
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
          const bf = v < 0.50 ? chestFactor : bellyBreathFactor;
          rowDx = (lagX + weightShift * drawW) * Math.pow(heightFromPaws, 1.45);
          rowSx = (1.0 + bf * prof.breathAmpX * breathW) / Math.sqrt(Math.max(0.72, 1.0 + stretch * bellyW * 0.92));
          if (isFalling && airSpread > 0.01) rowSx *= (1.0 + airSpread * 0.085 * bellyW);
          if (Math.abs(upperAngle) > 0.004 || Math.abs(lowerAngle) > 0.004) {
            rowDx += drawH * (Math.pow(heightFromPaws, 1.2) * Math.sin(upperAngle) * 0.24 - Math.pow(v, 1.4) * Math.sin(lowerAngle) * 0.14);
          }
        }

        const baseY = rowY[r] + anchorShiftY;
        for (let c = 0; c < cols; c++) {
          const u = c / GRID_X;
          const idx = r * cols + c;
          const centerX = (u - 0.5) * drawW * rowSx * (1.0 + purrExpand * purrW);
          let lx = drawW * 0.5 + centerX + rowDx + wiggleX;
          let ly = baseY;
          let depth = Math.sin(u * Math.PI) * Math.sin(v * Math.PI) * 0.14;

          // 1) TRUE 4-SEGMENT HIERARCHICAL FK/VERLET TAIL SKINNING (smooth cross-segment blended!)
          if (tailLen >= 2) {
            const px = u * drawW;
            const py = v * drawH;
            const maxRadPx = tailRad * Math.min(drawW, drawH) * 1.48;
            let bestDist = Infinity;
            let accW = 0;
            let accDx = 0;
            let accDy = 0;
            let accDepth = 0;
            for (let s = 0; s < tailLen - 1; s++) {
              const ax = tailPts[s][0] * drawW;
              const ay = tailPts[s][1] * drawH;
              const bx = tailPts[s + 1][0] * drawW;
              const by = tailPts[s + 1][1] * drawH;
              const sd = segDist(px, py, ax, ay, bx, by);
              if (sd.dist < bestDist) bestDist = sd.dist;
              if (sd.dist < maxRadPx) {
                // Soft Gaussian weight across ALL nearby segments eliminates joint creases/pinches completely!
                const wSeg = Math.exp(-Math.pow(sd.dist / Math.max(4, maxRadPx * 0.55), 2));
                const segAng = tailCumAng[s];
                const cs = Math.cos(segAng);
                const sn = Math.sin(segAng);
                const relX = px - sd.qx;
                const relY = py - sd.qy;
                const anchorXRot = lerp(tailRotPts[s][0], tailRotPts[s + 1][0], sd.t);
                const anchorYRot = lerp(tailRotPts[s][1], tailRotPts[s + 1][1], sd.t);
                const txS = anchorXRot + relX * cs - relY * sn;
                const tyS = anchorYRot + relX * sn + relY * cs;
                const along = (s + sd.t) / (tailLen - 1);
                const rootFade = smoothstep(0.0, 0.28, along);
                const wFinal = wSeg * rootFade;
                accW += wFinal;
                accDx += (txS - px) * wFinal;
                accDy += (tyS - py) * wFinal;
                accDepth += Math.sin(segAng) * 0.14 * wFinal;
              }
            }
            if (accW > 0.002 && bestDist < maxRadPx) {
              const radEnv = 1.0 - smoothstep(maxRadPx * 0.42, maxRadPx, bestDist);
              const tLock = (lm.mode === 'side' || lm.mode === 'picked') ? 1.0 : (1.0 - smoothstep(0.88, 0.99, v));
              const blendEnv = radEnv * tLock;
              lx += (accDx / accW) * blendEnv;
              ly += (accDy / accW) * blendEnv;
              depth += (accDepth / accW) * blendEnv;
            }
          }

          // 2) TRUE 4-SEPARATED-LIMB DANGLING & DIAGONAL PADDLING (picked / falling)!
          if (legKeys) {
            let bestLegW = 0;
            let lDx = 0;
            let lDy = 0;
            let lDepth = 0;
            for (let li = 0; li < legKeys.length; li++) {
              const ln = legKeys[li];
              const leg = legs[ln];
              const ang = clamp(legAngles[ln] || 0, -0.22, 0.22);
              if (!leg || Math.abs(ang) < 0.002) continue;
              const hx = leg.hipU * drawW;
              const hy = leg.hipV * drawH;
              const pxL = leg.pawU * drawW;
              const pyL = leg.pawV * drawH;
              const sd = segDist(u * drawW, v * drawH, hx, hy, pxL, pyL);
              const lRadPx = leg.r * Math.min(drawW, drawH) * 0.88;
              if (sd.dist < lRadPx) {
                // Smooth hip-anchored swing with soft winner weighting so neighboring legs never tear!
                const rw = (1.0 - smoothstep(lRadPx * 0.28, lRadPx, sd.dist)) * smoothstep(0.0, 0.45, sd.t);
                if (rw > bestLegW) {
                  bestLegW = rw;
                  const dxH = u * drawW - hx;
                  const dyH = v * drawH - hy;
                  const cs = Math.cos(ang);
                  const sn = Math.sin(ang);
                  lDx = ((dxH * cs - dyH * sn) - dxH) * rw;
                  lDy = ((dxH * sn + dyH * cs) - dyH) * rw;
                  lDepth = rw * Math.sin(ang) * 0.09;
                }
              }
            }
            if (bestLegW > 0.002) {
              lx += lDx;
              ly += lDy;
              depth += lDepth;
            }
          }

          // 3) RIGID HEAD-NECK TRANSLATION / TILT (flat plateau protects eyes, nose & mouth from ANY rubber warp!)
          const duH = (u - head.u) / Math.max(0.10, head.ru);
          const dvH = (v - head.v) / Math.max(0.10, head.rv);
          const dh = Math.hypot(duH, dvH);
          // Smooth shield mask: 0 inside face disk, 1 on plush body fur -> prevents cursor ripples distorting eyes/nose!
          const faceShield = smoothstep(0.75, 1.25, dh);
          if (dh < 1.25) {
            // Flat 1.0 plateau across the entire face (eyes, nose, muzzle, cheeks move rigidly together!)
            const hw = (1.0 - smoothstep(0.78, 1.25, dh)) * pawLock;
            if (Math.abs(headRoll) > 0.002) {
              const nu = head.neckU * drawW;
              const nv = head.neckV * drawH;
              const dxN = u * drawW - nu;
              const dyN = v * drawH - nv;
              const cs = Math.cos(headRoll * 0.72);
              const sn = Math.sin(headRoll * 0.72);
              lx += ((dxN * cs - dyN * sn) - dxN) * hw;
              ly += ((dxN * sn + dyN * cs) - dyN) * hw;
            }
            lx += hw * headYaw * drawW * 0.012;
            ly += hw * headPitch * drawH * 0.008;
            if (Math.abs(cheekJiggle) > 0.001 || Math.abs(whiskerWave) > 0.001) {
              lx += hw * (cheekJiggle * 0.25 + whiskerWave) * drawW;
            }
            depth += hw * 0.16;
          }

          // 4) GENTLE ARTICULATED EAR-PINNA HINGE ROTATION (suppressed on 'pet' to keep folded ears cute!)
          if (key !== 'pet') {
            for (let ei = 0; ei < ears.length; ei++) {
              const ear = ears[ei];
              const de = Math.hypot((u - ear.tipU) / Math.max(0.06, ear.r * 1.05), (v - (ear.tipV + 0.04)) / Math.max(0.06, ear.r * 1.05));
              if (de < 1.0 && v < ear.baseV + 0.025) {
                const ew = (1.0 - smoothstep(0.15, 1.0, de)) * (1.0 - smoothstep(ear.baseV - 0.015, ear.baseV + 0.025, v));
                const rawFlick = clamp(ear.side < 0 ? earLAng : earRAng, -0.18, 0.18);
                const planeAng = ear.side * clamp(earFlatten, -0.20, 0.90) * 0.17;
                const totalAng = rawFlick + planeAng;
                const bu = ear.baseU * drawW;
                const bv = ear.baseV * drawH;
                const dxE = u * drawW - bu;
                const dyE = v * drawH - bv;
                const cs = Math.cos(totalAng);
                const sn = Math.sin(totalAng);
                lx += ((dxE * cs - dyE * sn) - dxE) * ew;
                ly += ((dxE * sn + dyE * cs) - dyE) * ew;
                if (earFlatten > 0.05) ly += ew * earFlatten * drawH * 0.008;
              }
            }
          }

          // 5) CHUBBY BRITISH SHORTHAIR BELLY POUCH SOFT-TISSUE JIGGLE!
          if (Math.abs(bellyX) > 0.001 || Math.abs(bellyY) > 0.001) {
            const db = Math.hypot((u - belly.u) / Math.max(0.10, belly.r), (v - belly.v) / Math.max(0.10, belly.r * aspect));
            if (db < 1.2) {
              const bw = Math.exp(-db * db * 2.2) * pawLock * faceShield;
              lx += bw * bellyX * drawW * 0.85;
              ly += bw * bellyY * drawH * 0.72;
              depth += bw * 0.06;
            }
          }

          // 6) PLUSH CURSOR FUR RIPPLES (only subtle push on non-resting dynamic fur; zero shaky jelly on sit/pet!)
          if (faceShield > 0.02 && !isExpressiveFace && key !== 'sit' && key !== 'idle' && key !== 'loaf' && key !== 'sleep_curled') {
            for (let k = 0; k < ripples.length; k++) {
              const rp = ripples[k];
              if (rp.amp <= 0.002) continue;
              const dr = Math.hypot((u - rp.u), (v - rp.v) * aspect);
              if (dr < 0.24) {
                const rw = Math.exp(-dr * dr * 38.0) * rp.amp * pawLock * faceShield;
                lx += rp.dx * rw * 0.35;
                ly += rp.dy * rw * 0.35;
                depth -= rw * 0.02;
              }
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

      // Upload dynamic live mesh buffers once (shared by silhouette shadow pass + main cat pass!)
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, posData);
      gl.bindBuffer(gl.ARRAY_BUFFER, depthBuf);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, depthData);

      const uSpanCur = 1.0 / Math.max(1, meta.frameCount);
      const uSpanPrev = 1.0 / Math.max(1, prevMeta.frameCount);

      // PASS 1: Real Projected Silhouette Cast Shadow beneath cat (uses live tail, swat paw, bow & air height!)
      if (silProg && silUniforms && !isDragging && engine.state !== 'picked') {
        const gY = Number.isFinite(shadowGroundY) ? shadowGroundY : posY;
        const heightAbove = Math.max(0, gY - posY);
        const shAlpha = 0.26 * Math.exp(-heightAbove * 0.0055);
        if (shAlpha > 0.015) {
          gl.useProgram(silProg);
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, texCur);
          gl.uniform1i(silUniforms.texCur, 0);
          gl.uniform4f(silUniforms.uvCur, frameB * uSpanCur, 0.0, uSpanCur, 1.0);
          gl.uniform2f(silUniforms.viewport, viewW, viewH);
          gl.uniform1f(silUniforms.groundY, gY - 1);
          gl.uniform1f(silUniforms.skewX, flipSign * 0.16);
          gl.uniform1f(silUniforms.flattenY, 0.15);
          gl.uniform1f(silUniforms.alpha, shAlpha);
          gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0);
        }
      }

      // PASS 2: Main 32x36 Articulated Photorealistic Cat Pass
      gl.useProgram(prog);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texCur);
      gl.uniform1i(uniforms.texCur, 0);
      gl.uniform4f(uniforms.uvCur, frameB * uSpanCur, 0.0, uSpanCur, 1.0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, texPrev);
      gl.uniform1i(uniforms.texPrev, 1);
      gl.uniform4f(uniforms.uvPrev, frameA * uSpanPrev, 0.0, uSpanPrev, 1.0);

      gl.uniform2f(uniforms.viewport, viewW, viewH);
      gl.uniform2f(uniforms.pivotPx, posX, posY);
      gl.uniform1f(uniforms.blend, blendT);
      gl.uniform1f(uniforms.rimBoost, isFalling || engine.state === 'run' ? 0.9 : 0.38);
      gl.uniform1f(uniforms.purrGlow, sb ? sb.purrAmp : 0);
      gl.uniform2f(uniforms.lightDir, flipSign * 0.45, -0.88);
      gl.uniform1f(uniforms.dimpleFlash, clamp(bestRippleAmp * 3.0, 0, 1));
      gl.uniform2f(uniforms.dimpleUv, bestRippleU, bestRippleV);

      // Feed verified open-eye iris bounds for subtle cornea glint (off on expressive poses!)
      const eyes = isExpressiveFace ? [] : (lm.eyes || []);
      gl.uniform1f(uniforms.eyeCount, eyes.length >= 2 ? 2.0 : (eyes.length === 1 ? 1.0 : 0.0));
      if (eyes.length >= 1) gl.uniform4f(uniforms.eye0, eyes[0].u, eyes[0].v, eyes[0].ru, eyes[0].rv);
      if (eyes.length >= 2) gl.uniform4f(uniforms.eye1, eyes[1].u, eyes[1].v, eyes[1].ru, eyes[1].rv);
      gl.uniform2f(uniforms.glintOff, rig ? rig.eyeGlintX : 0.25, rig ? rig.eyeGlintY : -0.25);
      gl.uniform1f(uniforms.glintAlpha, (rig && !isExpressiveFace) ? Math.min(0.28, rig.eyeGlintAlpha) : 0.0);

      gl.drawElements(gl.TRIANGLES, indices.length, gl.UNSIGNED_SHORT, 0);
      gl.bindVertexArray(null);
      return true;
    }

    return {
      setRigData,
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
