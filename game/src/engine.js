// engine.js — a tiny hand-rolled WebGL renderer for AURALIS. No library: one shader
// (vertex colour + lambert sun + distance fog + an emissive channel packed in colour alpha),
// a geometry builder that bakes transformed primitives into flat arrays, and matrix helpers.
// Static world geometry is baked once; actors are rebaked each frame into a dynamic buffer.

export const TAU = Math.PI * 2;
export const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const dist2d = (ax, az, bx, bz) => Math.hypot(ax - bx, az - bz);

/** Deterministic seeded RNG (mulberry32) so the world is the same every visit. */
export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Hex colour -> [r,g,b] in 0..1, optionally scaled. */
export function col(hex, scale = 1) {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255 * scale, ((n >> 8) & 255) / 255 * scale, (n & 255) / 255 * scale];
}
export function mixCol(a, b, t) { return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]; }

// ---------------------------------------------------------------- matrices
export function perspective(fov, aspect, near, far) {
  const f = 1 / Math.tan(fov / 2), nf = 1 / (near - far);
  return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0];
}
export function lookAt(eye, center, up) {
  let zx = eye[0] - center[0], zy = eye[1] - center[1], zz = eye[2] - center[2];
  let l = Math.hypot(zx, zy, zz) || 1; zx /= l; zy /= l; zz /= l;
  let xx = up[1] * zz - up[2] * zy, xy = up[2] * zx - up[0] * zz, xz = up[0] * zy - up[1] * zx;
  l = Math.hypot(xx, xy, xz) || 1; xx /= l; xy /= l; xz /= l;
  const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
  return [xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0,
    -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
    -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
    -(zx * eye[0] + zy * eye[1] + zz * eye[2]), 1];
}
export function multiply(a, b) {
  const o = new Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  }
  return o;
}

// ---------------------------------------------------------------- geometry builder
// Vertices are baked in world space. Each primitive takes a transform {x,y,z,ry,rx,rz}
// (yaw/pitch/roll in radians) so actors can be posed limb by limb.
export class Geo {
  constructor() { this.pos = []; this.nor = []; this.col = []; }
  get count() { return this.pos.length / 3; }
  vert(x, y, z, nx, ny, nz, c, e) {
    this.pos.push(x, y, z); this.nor.push(nx, ny, nz); this.col.push(c[0], c[1], c[2], e);
  }
  tri(a, b, c, color, e = 0) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    this.vert(a[0], a[1], a[2], nx, ny, nz, color, e);
    this.vert(b[0], b[1], b[2], nx, ny, nz, color, e);
    this.vert(c[0], c[1], c[2], nx, ny, nz, color, e);
  }
  quad(a, b, c, d, color, e = 0) { this.tri(a, b, c, color, e); this.tri(a, c, d, color, e); }
  /** Triangle with a colour per vertex (terrain gradient), one shared normal. */
  triC(a, b, c, ca, cb, cc, e = 0) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    this.vert(a[0], a[1], a[2], nx, ny, nz, ca, e);
    this.vert(b[0], b[1], b[2], nx, ny, nz, cb, e);
    this.vert(c[0], c[1], c[2], nx, ny, nz, cc, e);
  }
  /** Transform a local point by t (Euler rz, then rx, then ry — yaw last, so limbs pitch in facing space). */
  xf(t, x, y, z) {
    if (t.rz) { const c = Math.cos(t.rz), s = Math.sin(t.rz); const x2 = x * c - y * s; y = x * s + y * c; x = x2; }
    if (t.rx) { const c = Math.cos(t.rx), s = Math.sin(t.rx); const y2 = y * c - z * s; z = y * s + z * c; y = y2; }
    if (t.ry) { const c = Math.cos(t.ry), s = Math.sin(t.ry); const x2 = x * c + z * s; z = -x * s + z * c; x = x2; }
    return [x + (t.x || 0), y + (t.y || 0), z + (t.z || 0)];
  }
  /** Axis-aligned (then transformed) box centred at local origin, size w,h,d. Optional per-face shade. */
  box(t, w, h, d, color, e = 0) {
    const x = w / 2, y = h / 2, z = d / 2;
    const P = (px, py, pz) => this.xf(t, px, py, pz);
    const top = mixCol(color, [1, 1, 1], 0.10), bot = mixCol(color, [0, 0, 0], 0.25);
    this.quad(P(-x, y, -z), P(-x, y, z), P(x, y, z), P(x, y, -z), top, e);          // top
    this.quad(P(-x, -y, z), P(-x, -y, -z), P(x, -y, -z), P(x, -y, z), bot, e);    // bottom
    this.quad(P(-x, -y, z), P(x, -y, z), P(x, y, z), P(-x, y, z), color, e);      // +z
    this.quad(P(x, -y, -z), P(-x, -y, -z), P(-x, y, -z), P(x, y, -z), mixCol(color, [0, 0, 0], 0.12), e); // -z
    this.quad(P(x, -y, z), P(x, -y, -z), P(x, y, -z), P(x, y, z), mixCol(color, [0, 0, 0], 0.06), e);     // +x
    this.quad(P(-x, -y, -z), P(-x, -y, z), P(-x, y, z), P(-x, y, -z), mixCol(color, [0, 0, 0], 0.18), e); // -x
  }
  /** Cone / cylinder / frustum: radius bottom r0, top r1, height h, centred, seg sides. Cap optional. */
  frustum(t, r0, r1, h, seg, color, e = 0, capTop = true) {
    const y0 = -h / 2, y1 = h / 2;
    for (let i = 0; i < seg; i++) {
      const a0 = i / seg * TAU, a1 = (i + 1) / seg * TAU;
      const shade = 0.92 + 0.08 * Math.cos(a0 + 0.6);
      const c = [color[0] * shade, color[1] * shade, color[2] * shade];
      const b0 = this.xf(t, Math.sin(a0) * r0, y0, Math.cos(a0) * r0);
      const b1 = this.xf(t, Math.sin(a1) * r0, y0, Math.cos(a1) * r0);
      const t1 = this.xf(t, Math.sin(a1) * r1, y1, Math.cos(a1) * r1);
      const t0 = this.xf(t, Math.sin(a0) * r1, y1, Math.cos(a0) * r1);
      if (r1 < 0.001) this.tri(b0, b1, t0, c, e); else this.quad(b0, b1, t1, t0, c, e);
      if (capTop && r1 > 0.001) this.tri(this.xf(t, 0, y1, 0), t0, t1, mixCol(color, [1, 1, 1], 0.08), e);
    }
  }
  cone(t, r, h, seg, color, e = 0) { this.frustum(t, r, 0, h, seg, color, e, false); }
  cyl(t, r, h, seg, color, e = 0) { this.frustum(t, r, r, h, seg, color, e, true); }
  /** Low-poly sphere, squashed by sy. */
  sphere(t, r, color, e = 0, seg = 9, rings = 6, sy = 1) {
    for (let j = 0; j < rings; j++) {
      const p0 = j / rings * Math.PI, p1 = (j + 1) / rings * Math.PI;
      for (let i = 0; i < seg; i++) {
        const a0 = i / seg * TAU, a1 = (i + 1) / seg * TAU;
        const P = (p, a) => this.xf(t, Math.sin(p) * Math.sin(a) * r, Math.cos(p) * r * sy, Math.sin(p) * Math.cos(a) * r);
        const shade = 0.94 + 0.06 * Math.cos(a0);
        const c = [color[0] * shade, color[1] * shade, color[2] * shade];
        if (j === 0) this.tri(P(p0, a0), P(p1, a0), P(p1, a1), c, e);
        else if (j === rings - 1) this.tri(P(p0, a0), P(p1, a1), P(p0, a1), c, e);
        else this.quad(P(p0, a0), P(p1, a0), P(p1, a1), P(p0, a1), c, e);
      }
    }
  }
  /** Gabled roof prism: ridge along local z, width w (x), height h, depth d. */
  roof(t, w, h, d, color, e = 0) {
    const x = w / 2, z = d / 2;
    const P = (px, py, pz) => this.xf(t, px, py, pz);
    this.quad(P(-x, 0, z), P(0, h, z), P(0, h, -z), P(-x, 0, -z), mixCol(color, [0, 0, 0], 0.14), e);
    this.quad(P(0, h, z), P(x, 0, z), P(x, 0, -z), P(0, h, -z), color, e);
    this.tri(P(-x, 0, z), P(x, 0, z), P(0, h, z), mixCol(color, [1, 1, 1], 0.06), e);
    this.tri(P(x, 0, -z), P(-x, 0, -z), P(0, h, -z), mixCol(color, [0, 0, 0], 0.08), e);
  }
  /** Flat disc (blob shadow, lily pad, lava pool) at height y. */
  disc(x, y, z, r, color, e = 0, seg = 14) {
    for (let i = 0; i < seg; i++) {
      const a0 = i / seg * TAU, a1 = (i + 1) / seg * TAU;
      this.tri([x, y, z], [x + Math.sin(a0) * r, y, z + Math.cos(a0) * r], [x + Math.sin(a1) * r, y, z + Math.cos(a1) * r], color, e);
    }
  }
  /** Vertical quad (waterfall, banner, sail) facing ry. */
  panel(t, w, h, color, e = 0) {
    const x = w / 2, y = h / 2;
    const P = (px, py) => this.xf(t, px, py, 0);
    this.quad(P(-x, -y), P(x, -y), P(x, y), P(-x, y), color, e);
    this.quad(P(x, -y), P(-x, -y), P(-x, y), P(x, y), mixCol(color, [0, 0, 0], 0.1), e);
  }
}

// ---------------------------------------------------------------- renderer
const VERT = `
attribute vec3 aPos; attribute vec3 aNor; attribute vec4 aCol;
uniform mat4 uMVP; uniform vec3 uCam;
varying vec3 vNor; varying vec4 vCol; varying float vDist;
void main(){
  gl_Position = uMVP * vec4(aPos, 1.0);
  vNor = aNor; vCol = aCol; vDist = distance(aPos, uCam);
}`;
const FRAG = `
precision mediump float;
varying vec3 vNor; varying vec4 vCol; varying float vDist;
uniform vec3 uSun; uniform vec3 uFog; uniform float uAlpha;
void main(){
  vec3 n = normalize(vNor);
  float diff = max(dot(n, uSun), 0.0);
  float hemi = 0.5 + 0.5 * n.y;
  vec3 lit = vCol.rgb * (0.40 + 0.24 * hemi + 0.52 * diff);
  lit = mix(lit, vCol.rgb * 1.25, vCol.a);            // emissive channel
  float fogF = smoothstep(420.0, 1650.0, vDist) * (1.0 - step(0.95, vCol.a));
  gl_FragColor = vec4(mix(lit, uFog, fogF), uAlpha);
}`;

export class Renderer {
  constructor(canvas) {
    const gl = canvas.getContext('webgl', { antialias: true, preserveDrawingBuffer: true });
    if (!gl) throw new Error('WebGL unavailable');
    this.gl = gl; this.canvas = canvas;
    const sh = (type, src) => {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog); gl.useProgram(prog);
    this.prog = prog;
    this.loc = {
      pos: gl.getAttribLocation(prog, 'aPos'), nor: gl.getAttribLocation(prog, 'aNor'),
      col: gl.getAttribLocation(prog, 'aCol'), mvp: gl.getUniformLocation(prog, 'uMVP'),
      cam: gl.getUniformLocation(prog, 'uCam'), sun: gl.getUniformLocation(prog, 'uSun'),
      fog: gl.getUniformLocation(prog, 'uFog'), alpha: gl.getUniformLocation(prog, 'uAlpha'),
    };
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK);
    this.sun = normalize3([-0.48, 0.82, 0.38]);
    this.fog = col('#93c8ee');
    this.buffers = new Map();
  }
  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 1.6);
    const w = Math.floor(innerWidth * dpr), h = Math.floor(innerHeight * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    this.gl.viewport(0, 0, w, h);
    this.aspect = w / h;
  }
  upload(name, geo, dynamic = false) {
    const gl = this.gl;
    let b = this.buffers.get(name);
    if (!b) { b = { pos: gl.createBuffer(), nor: gl.createBuffer(), col: gl.createBuffer(), count: 0 }; this.buffers.set(name, b); }
    const put = (buf, arr) => { gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(arr), dynamic ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW); };
    put(b.pos, geo.pos); put(b.nor, geo.nor); put(b.col, geo.col);
    b.count = geo.count;
    return b;
  }
  begin(mvp, cam) {
    const gl = this.gl;
    gl.clearColor(this.fog[0], this.fog[1], this.fog[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniformMatrix4fv(this.loc.mvp, false, mvp);
    gl.uniform3fv(this.loc.cam, cam);
    gl.uniform3fv(this.loc.sun, this.sun);
    gl.uniform3fv(this.loc.fog, this.fog);
  }
  draw(name, alpha = 1) {
    const gl = this.gl, b = this.buffers.get(name);
    if (!b || !b.count) return;
    const bind = (buf, loc, size) => { gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, size, gl.FLOAT, false, 0, 0); };
    bind(b.pos, this.loc.pos, 3); bind(b.nor, this.loc.nor, 3); bind(b.col, this.loc.col, 4);
    gl.uniform1f(this.loc.alpha, alpha);
    if (alpha < 1) { gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false); }
    gl.drawArrays(gl.TRIANGLES, 0, b.count);
    if (alpha < 1) { gl.disable(gl.BLEND); gl.depthMask(true); }
  }
}
export function normalize3(v) { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
