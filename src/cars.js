// Hatchback modelled in code: a smooth lofted body with wheel arches, a glasshouse with pillars,
// alloy wheels, lamps, mirrors and number plates. No model files. Forward is +z.
// Two levels of detail: 'hi' for the player's car, 'mid' for traffic. Shapes are built once and shared.
import * as THREE from 'three';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const spow = (v, e) => Math.sign(v) * Math.pow(Math.abs(v), e);

let shadowTex = null;
function blobShadow() {
  if (shadowTex) return shadowTex;
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const g = cv.getContext('2d'), gr = g.createRadialGradient(32, 32, 4, 32, 32, 32);
  gr.addColorStop(0, 'rgba(0,0,0,0.55)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  shadowTex = new THREE.CanvasTexture(cv);
  return shadowTex;
}

/* ---------- Shape of the body ---------- */
const ZL = 1.97, W = 0.87, NEXP = 4.5, END = 0.42;   // half length, half width, how square the section is, length of the rounded ends
const WHEEL_X = 0.77, WHEEL_Y = 0.3, WHEEL_Z = 1.28, WHEEL_R = 0.3;
const ARCH_R = 0.385, WELL_X = 0.56, CLAD_Y = 0.37;  // wheel arch radius, depth of the wheel well, top of the dark lower cladding
const DETAIL = {
  hi: { ns: 150, m: 104, snap: 0.022, gh: 0.04, side: 9, corner: 6, roof: 16, wheel: 48, decal: 2 },
  mid: { ns: 76, m: 56, snap: 0.04, gh: 0.085, side: 5, corner: 3, roof: 8, wheel: 20, decal: 1 },
};

// A height profile along the car: straight lines between key points, with the corners rounded off
function softProfile(keys, soft) {
  const lin = z => {
    if (z <= keys[0][0]) return keys[0][1];
    for (let i = 1; i < keys.length; i++) if (z <= keys[i][0]) { const a = keys[i - 1], b = keys[i]; return a[1] + (b[1] - a[1]) * (z - a[0]) / (b[0] - a[0]); }
    return keys[keys.length - 1][1];
  };
  return z => { let s = 0, w = 0; for (let k = -4; k <= 4; k++) { const ww = 5 - Math.abs(k); s += ww * lin(z + k * soft / 4); w += ww; } return s / w; };
}
const topF = softProfile([[-1.97, 0.87], [-1.72, 0.9], [-1.3, 0.92], [0.95, 0.92], [1.4, 0.875], [1.75, 0.81], [1.97, 0.76]], 0.16);   // bonnet, waist, tail
const botF = softProfile([[-1.97, 0.33], [-1.6, 0.24], [-1.05, 0.2], [1.05, 0.2], [1.6, 0.22], [1.97, 0.3]], 0.16);
const roofF = softProfile([[-1.84, 0.84], [-1.22, 1.47], [-0.4, 1.5], [0.25, 1.455], [0.99, 0.86]], 0.14);                             // rear screen, roof, windscreen

// Cross-section of the lower body at z: a rounded box of half width w, centred at height yc, half height hh
function section(z) {
  const az = Math.abs(z), u = clamp((az - (ZL - END)) / END, 0, 1), er = Math.pow(1 - Math.pow(u, 2.4), 1 / 2.4);
  const top = topF(z), bot = botF(z);
  return { w: W * (1 - 0.05 * smooth(0.9, ZL, az)) * er, yc: (top + bot) / 2, hh: (top - bot) / 2 * (0.8 + 0.2 * er) };
}
const inside = (x, y, z) => { const s = section(z); return s.w > 1e-6 && Math.pow(Math.abs(x) / s.w, NEXP) + Math.pow(Math.abs(y - s.yc) / s.hh, NEXP) < 1; };
// Where the nose (sign 1) or tail (sign -1) surface is, at a given x and height
function endZ(x, y, sign) { let a = 1.0, b = ZL; for (let i = 0; i < 28; i++) { const m = (a + b) / 2; if (inside(x, y, sign * m)) a = m; else b = m; } return sign * (a + b) / 2; }
// How far out the body side is, at a given height and z
function sideX(y, z) { const s = section(z); return s.w * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(y - s.yc) / s.hh, NEXP)), 1 / NEXP); }

/* ---------- Mesh helpers ---------- */
// Triangles of an indexed surface as flat arrays; faces(i) says which material each triangle gets (or -1 to drop it)
function soup(pos, nor, index, pick) {
  const out = [];
  for (let t = 0; t < index.length; t += 3) {
    const m = pick ? pick(t / 3) : 0; if (m < 0) continue;
    (out[m] || (out[m] = { pos: [], nor: [], m })).pos.push(...[0, 1, 2].flatMap(k => { const v = index[t + k] * 3; return [pos[v], pos[v + 1], pos[v + 2]]; }));
    out[m].nor.push(...[0, 1, 2].flatMap(k => { const v = index[t + k] * 3; return [nor[v], nor[v + 1], nor[v + 2]]; }));
  }
  return out.filter(Boolean);
}
// A three.js shape, moved into place, as a part for merging
function prim(geo, m, { p = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1] } = {}) {
  geo.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...p), new THREE.Quaternion().setFromEuler(new THREE.Euler(...r)), new THREE.Vector3(...s)));
  const g = geo.index ? geo.toNonIndexed() : geo;
  return { pos: g.attributes.position.array, nor: g.attributes.normal.array, m };
}
// Join parts into one geometry, one group per material, so a whole car body is a handful of draw calls
function merge(parts, nMat) {
  let n = 0; for (const p of parts) n += p.pos.length;
  const pos = new Float32Array(n), nor = new Float32Array(n), geo = new THREE.BufferGeometry();
  let o = 0;
  for (let m = 0; m < nMat; m++) {
    const start = o;
    for (const p of parts) if (p.m === m) { pos.set(p.pos, o); nor.set(p.nor, o); o += p.pos.length; }
    if (o > start) geo.addGroup(start / 3, (o - start) / 3, m);
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  return geo;
}
// Smooth normals for a grid surface; turns the faces round if they point the wrong way at vertex `probe`
function gridNormals(pos, index, probe, want) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(new THREE.BufferAttribute(index, 1));
  g.computeVertexNormals();
  const nor = g.attributes.normal.array;
  if (nor[probe * 3] * want[0] + nor[probe * 3 + 1] * want[1] + nor[probe * 3 + 2] * want[2] < 0) {
    for (let t = 0; t < index.length; t += 3) { const a = index[t]; index[t] = index[t + 1]; index[t + 1] = a; }
    for (let i = 0; i < nor.length; i++) nor[i] = -nor[i];
  }
  return nor;
}
function gridIndex(rows, cols, wrap) {
  const nc = wrap ? cols : cols - 1, index = new Uint32Array((rows - 1) * nc * 6); let p = 0;
  for (let i = 0; i < rows - 1; i++) for (let j = 0; j < nc; j++) {
    const a = i * cols + j, b = i * cols + (j + 1) % cols, c = a + cols, d = b + cols;
    index[p++] = a; index[p++] = c; index[p++] = b; index[p++] = b; index[p++] = c; index[p++] = d;
  }
  return index;
}

/* ---------- Lower body: nose to tail, with wheel arches and dark cladding ---------- */
const PAINT = 0, GLASS = 1, TRIM = 2, WELL = 3, CHROME = 4;
function bodyParts(D) {
  const { ns, m: M, snap } = D, K = 720;
  const pos = new Float32Array(ns * M * 3), ring = new Float32Array((K + 1) * 2), len = new Float32Array(K + 1);
  for (let i = 0; i < ns; i++) {
    const t = i / (ns - 1), z = ZL * (0.6 * (2 * t - 1) - 0.4 * Math.cos(Math.PI * t)); // stations closer together at the ends
    const s = section(z);
    // the section outline, walked from the bottom centre, then resampled so the points are evenly spaced round it
    for (let k = 0; k <= K; k++) {
      const a = -Math.PI / 2 + k / K * Math.PI * 2;
      ring[k * 2] = s.w * spow(Math.cos(a), 2 / NEXP); ring[k * 2 + 1] = s.yc + s.hh * spow(Math.sin(a), 2 / NEXP);
      len[k] = k ? len[k - 1] + Math.hypot(ring[k * 2] - ring[k * 2 - 2], ring[k * 2 + 1] - ring[k * 2 - 1]) : 0;
    }
    let k = 0;
    for (let j = 0; j < M; j++) {
      const want = len[K] * j / M; while (k < K - 1 && len[k + 1] < want) k++;
      const f = len[k + 1] > len[k] ? (want - len[k]) / (len[k + 1] - len[k]) : 0, v = (i * M + j) * 3;
      pos[v] = lerp(ring[k * 2], ring[k * 2 + 2], f); pos[v + 1] = lerp(ring[k * 2 + 1], ring[k * 2 + 3], f); pos[v + 2] = z;
    }
  }
  const index = gridIndex(ns, M, true);
  const nor = gridNormals(pos, index, ((ns >> 1) * M + (M >> 1)), [0, 1, 0]);
  // wheel arches: points just round the arch move onto its edge, points inside it are pushed in to make the well
  const flag = new Uint8Array(ns * M);
  for (let v = 0; v < ns * M; v++) {
    const x = pos[v * 3], y = pos[v * 3 + 1], z = pos[v * 3 + 2];
    if (Math.abs(x) > 0.5) for (const zw of [WHEEL_Z, -WHEEL_Z]) {
      const d = Math.hypot(z - zw, y - WHEEL_Y);
      if (d < ARCH_R - snap) { flag[v] = 2; pos[v * 3] = Math.sign(x) * Math.min(Math.abs(x), WELL_X); }
      else if (d < ARCH_R + snap) { flag[v] = 1; pos[v * 3 + 1] = WHEEL_Y + (y - WHEEL_Y) * ARCH_R / d; pos[v * 3 + 2] = zw + (z - zw) * ARCH_R / d; }
    }
    if (!flag[v] && Math.abs(y - CLAD_Y) < snap && Math.abs(nor[v * 3 + 1]) < 0.7) pos[v * 3 + 1] = CLAD_Y; // a crisp top edge for the cladding
  }
  // any point still sharing a face with the well joins the arch edge, so the edge is a clean circle
  for (let t = 0; t < index.length; t += 3) {
    const tri = [index[t], index[t + 1], index[t + 2]];
    if (tri.some(v => flag[v] === 2)) for (const v of tri) if (!flag[v]) {
      const y = pos[v * 3 + 1], z = pos[v * 3 + 2], zw = z > 0 ? WHEEL_Z : -WHEEL_Z, d = Math.hypot(z - zw, y - WHEEL_Y);
      if (d < ARCH_R * 0.8 || Math.abs(pos[v * 3]) < 0.5) continue; // the floor under the car stays where it is
      flag[v] = 1; pos[v * 3 + 1] = WHEEL_Y + (y - WHEEL_Y) * ARCH_R / d; pos[v * 3 + 2] = zw + (z - zw) * ARCH_R / d;
    }
  }
  return soup(pos, nor, index, t => {
    const a = index[t * 3], b = index[t * 3 + 1], c = index[t * 3 + 2];
    if (flag[a] === 2 || flag[b] === 2 || flag[c] === 2) return WELL;
    return Math.max(pos[a * 3 + 1], pos[b * 3 + 1], pos[c * 3 + 1]) <= CLAD_Y + 1e-4 ? TRIM : PAINT;
  });
}

/* ---------- Glasshouse: windscreen, side windows, pillars, roof, rear screen ---------- */
const GH_BASE = 0.8, GLASS_Y = 0.955;
function glasshouseParts(D) {
  // stations fall on the edges of the windows and pillars, so the glass has clean edges
  const marks = [0.99, 0.93, 0.72, 0.27, -0.34, -0.44, -1.12, -1.22, -1.76, -1.84], zs = [];
  for (let k = 0; k < marks.length - 1; k++) { const n = Math.max(1, Math.ceil((marks[k] - marks[k + 1]) / D.gh)); for (let i = 0; i < n; i++) zs.push(lerp(marks[k], marks[k + 1], i / n)); }
  zs.push(marks[marks.length - 1]);
  const cols = 2 * (D.side + 1 + D.corner) + D.roof - 1, pos = new Float32Array(zs.length * cols * 3);
  zs.forEach((z, i) => {
    const top = Math.max(roofF(z), GH_BASE + 0.002), h = top - GH_BASE;
    const wb = section(z).w - 0.075, wt = wb - 0.17 * clamp((top - 0.92) / 0.55, 0, 1);
    const r = Math.min(0.07, h * 0.3), yc = top - r, xs = y => lerp(wb, wt, (y - GH_BASE) / h), xc = xs(yc) - r;
    const half = [[wb, GH_BASE]];
    for (let k = 0; k < D.side; k++) { const y = lerp(Math.min(GLASS_Y, yc), yc, k / (D.side - 1)); half.push([xs(y), y]); }
    for (let k = 1; k <= D.corner; k++) { const a = k / D.corner * Math.PI / 2; half.push([xc + r * Math.cos(a), yc + r * Math.sin(a)]); }
    const pts = half.slice();
    for (let k = 1; k < D.roof; k++) { const x = lerp(xc, -xc, k / D.roof); pts.push([x, top + 0.025 * (1 - (x / xc) ** 2) * Math.min(1, h / 0.2)]); }
    for (let k = half.length - 1; k >= 0; k--) pts.push([-half[k][0], half[k][1]]);
    pts.forEach((p, j) => pos.set([p[0], p[1], z], (i * cols + j) * 3));
  });
  const index = gridIndex(zs.length, cols, false);
  const roofMid = D.side + 1 + D.corner + (D.roof >> 1);
  const nor = gridNormals(pos, index, zs.findIndex(z => z < -0.4) * cols + roofMid, [0, 1, 0]);
  const r0 = D.side + D.corner, r1 = r0 + D.roof;     // the roof strip runs between these columns
  return soup(pos, nor, index, t => {
    const q = t >> 1, i = Math.floor(q / (cols - 1)), j = q % (cols - 1), z = (zs[i] + zs[i + 1]) / 2;
    const side = (j >= 1 && j < D.side) || (j >= cols - 1 - D.side && j < cols - 2);
    if (side) return (z < 0.72 && z > -0.34) || (z < -0.44 && z > -1.12) ? GLASS : PAINT;
    if (j > r0 && j < r1 - 1) return (z < 0.93 && z > 0.27) || (z < -1.22 && z > -1.76) ? GLASS : PAINT;
    return PAINT;
  });
}

// A patch that follows the nose or tail: used for the grille, lamps and number plates
function decal(x0, x1, y0, y1, nx, ny, sign, { lift = 0.008, round = 0, uv = false } = {}) {
  const pos = new Float32Array((nx + 1) * (ny + 1) * 3), uvs = [];
  for (let i = 0; i <= nx; i++) for (let j = 0; j <= ny; j++) {
    const t = i / nx, e = Math.abs(x1) > 0.6 ? 1 - (1 - t) ** 2 : t;                // more columns where the patch wraps the corner
    const x = lerp(x0, x1, e), k = 1 - round * t ** 4, ym = (y0 + y1) / 2, y = ym + (lerp(y0, y1, j / ny) - ym) * k;
    pos.set([x, y, endZ(x, y, sign)], (i * (ny + 1) + j) * 3);
    uvs.push(x1 > x0 === sign > 0 ? t : 1 - t, j / ny);
  }
  const index = gridIndex(nx + 1, ny + 1, false);
  const nor = gridNormals(pos, index, (nx >> 1) * (ny + 1) + (ny >> 1), [0, 0, sign]);
  for (let i = 0; i < pos.length; i++) pos[i] += nor[i] * lift;
  const part = soup(pos, nor, index)[0];
  if (uv) part.uv = Array.from(index, v => [uvs[v * 2], uvs[v * 2 + 1]]).flat();
  return part;
}
function partGeo(parts, withUv) {
  const g = merge(parts.map(p => ({ ...p, m: 0 })), 1); g.clearGroups();
  if (withUv) g.setAttribute('uv', new THREE.Float32BufferAttribute(parts.flatMap(p => p.uv), 2));
  return g;
}

/* ---------- Wheel: tyre with rounded shoulders, five-spoke alloy on both faces ---------- */
function wheelGeo(D) {
  const pts = [];
  for (let k = 0; k <= 22; k++) { const a = (-52 + k / 22 * 284) * Math.PI / 180; pts.push(new THREE.Vector2(0.245 + 0.055 * spow(Math.sin(a), 2 / 3), 0.11 * spow(Math.cos(a), 2 / 3))); }
  let tyre = new THREE.LatheGeometry(pts, D.wheel);
  const mid = (D.wheel >> 1) * 23 + 11, tn = tyre.attributes.normal, tp = tyre.attributes.position;
  if (tn.getX(mid) * tp.getX(mid) + tn.getZ(mid) * tp.getZ(mid) < 0) tyre = new THREE.LatheGeometry(pts.reverse(), D.wheel);
  const flat = { r: [0, 0, Math.PI / 2] }, seg = D.wheel, parts = [prim(tyre, 0, flat)];
  parts.push(prim(new THREE.CylinderGeometry(0.205, 0.205, 0.03, seg), 2, flat));                      // dark disc behind the spokes
  parts.push(prim(new THREE.CylinderGeometry(0.15, 0.15, 0.09, seg), 2, flat));                        // brake drum
  parts.push(prim(new THREE.CylinderGeometry(0.048, 0.048, 0.2, 16), 1, flat));                        // hub
  for (const s of [-1, 1]) {
    parts.push(prim(new THREE.TorusGeometry(0.2, 0.013, 8, seg), 1, { p: [s * 0.088, 0, 0], r: [0, Math.PI / 2, 0] })); // rim edge
    for (let k = 0; k < 5; k++) {
      const g = new THREE.BoxGeometry(0.02, 0.16, 0.042, 1, 4, 1); g.translate(0, 0.118, 0);
      const p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) * (1.25 - (p.getY(i) - 0.04) * 3)); // spokes taper outwards
      g.computeVertexNormals();
      parts.push(prim(g, 1, { p: [s * 0.086, 0, 0], r: [k * Math.PI * 2 / 5 + 0.3, 0, 0] }));
    }
  }
  return merge(parts, 3);
}

/* ---------- Everything that is the same on every car, built once for each level of detail ---------- */
const built = {};
function shapes(detail) {
  if (built[detail]) return built[detail];
  const D = DETAIL[detail], parts = [...bodyParts(D), ...glasshouseParts(D)], dn = D.decal;
  parts.push({ ...decal(-0.36, 0.36, 0.555, 0.665, 10 * dn, 3 * dn, 1, { lift: 0.006 }), m: TRIM });      // grille
  parts.push({ ...decal(-0.3, 0.3, 0.675, 0.69, 8 * dn, 1, 1, { lift: 0.009 }), m: CHROME });             // strip above it
  for (const s of [-1, 1]) {
    // wheel arch trim
    const xs = sideX(0.6, WHEEL_Z) - 0.014;
    for (const zw of [WHEEL_Z, -WHEEL_Z]) {
      const g = new THREE.TorusGeometry(ARCH_R, 0.022, 8, 18 * dn, Math.PI);
      parts.push(prim(g, TRIM, { p: [s * xs, WHEEL_Y, zw], r: [0, Math.PI / 2, 0], s: [1, 1, 0.6] }));
    }
    // door shut lines and handles
    for (const [z, y0] of [[0.8, 0.5], [-0.38, 0.3], [-0.86, 0.52]]) {
      const pos = [], nor = [], n = 10;
      for (let k = 0; k < n; k++) {
        const ya = lerp(y0, 0.9, k / n), yb = lerp(y0, 0.9, (k + 1) / n), q = [[z - 0.004, ya], [z + 0.004, ya], [z - 0.004, yb], [z + 0.004, yb]].map(([zz, y]) => [s * (sideX(y, zz) + 0.003), y, zz]);
        for (const v of (s > 0 ? [0, 2, 1, 1, 2, 3] : [0, 1, 2, 1, 3, 2])) { pos.push(...q[v]); nor.push(s, 0, 0); }
      }
      parts.push({ pos, nor, m: TRIM });
    }
    for (const z of [-0.2, -0.72]) parts.push(prim(new THREE.BoxGeometry(0.022, 0.024, 0.12), TRIM, { p: [s * (sideX(0.8, z) + 0.004), 0.8, z] }));
    // door mirrors
    parts.push(prim(new THREE.SphereGeometry(1, 8 * dn, 6 * dn), PAINT, { p: [s * 0.905, 1.0, 0.7], s: [0.1, 0.062, 0.05] }));
    parts.push(prim(new THREE.BoxGeometry(0.1, 0.03, 0.05), TRIM, { p: [s * 0.8, 0.975, 0.7] }));
    parts.push(prim(new THREE.CircleGeometry(1, 12), CHROME, { p: [s * 0.905, 1.0, 0.672], r: [0, Math.PI, 0], s: [0.085, 0.05, 1] })); // the mirror glass
    // wipers, resting along the foot of the windscreen
    const wz = 0.83, slope = Math.atan2(roofF(wz - 0.1) - roofF(wz + 0.1), 0.2);
    parts.push(prim(new THREE.BoxGeometry(0.46, 0.012, 0.022), TRIM, { p: [s * 0.27 - 0.06, roofF(wz) + 0.022, wz], r: [slope, 0, 0.03] }));
  }
  parts.push(prim(new THREE.CylinderGeometry(0.005, 0.007, 0.3, 6), TRIM, { p: [0, 1.6, -1.12], r: [-0.5, 0, 0] }));   // aerial
  parts.push(prim(new THREE.CylinderGeometry(0.028, 0.028, 0.1, 12), CHROME, { p: [0.45, 0.29, -1.85], r: [Math.PI / 2, 0, 0] })); // exhaust
  const two = f => [f(1), f(-1)];
  return built[detail] = {
    body: merge(parts, 5),
    head: partGeo(two(s => decal(s * 0.4, s * 0.8, 0.6, 0.705, 12 * dn, 3 * dn, 1, { round: 0.75 }))),
    tail: partGeo(two(s => decal(s * 0.46, s * 0.81, 0.67, 0.83, 10 * dn, 3 * dn, -1, { round: 0.5 }))),
    plate: partGeo([decal(0.25, -0.25, 0.42, 0.53, 6, 1, 1, { lift: 0.012, uv: true }), decal(-0.25, 0.25, 0.5, 0.61, 6, 1, -1, { lift: 0.012, uv: true })], true),
    wheel: wheelGeo(D),
  };
}

/* ---------- Materials, and the sky they reflect ---------- */
let envTex = null;
const shiny = [];   // [material, its full reflection strength]
function reflective(m, k) { m.envMap = envTex; m.envMapIntensity = k; shiny.push([m, k]); return m; }
let shared = null;
function sharedMats() {
  return shared || (shared = {
    glass: reflective(new THREE.MeshStandardMaterial({ color: 0x0d1318, roughness: 0.06, metalness: 0.55 }), 1.2),
    trim: new THREE.MeshStandardMaterial({ color: 0x1d2023, roughness: 0.75 }),
    well: new THREE.MeshStandardMaterial({ color: 0x08090a, roughness: 1 }),
    chrome: reflective(new THREE.MeshStandardMaterial({ color: 0xd9dde0, roughness: 0.12, metalness: 1 }), 1),
    tyre: new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.92 }),
    alloy: reflective(new THREE.MeshStandardMaterial({ color: 0xb8bcc0, roughness: 0.28, metalness: 0.85 }), 0.9),
    dark: new THREE.MeshStandardMaterial({ color: 0x1a1b1d, roughness: 0.8, metalness: 0.3 }),
  });
}
// Give the paint, glass and metal a simple sky to reflect. Call once, before the first makeCar.
export function setCarEnvironment(renderer) {
  const scene = new THREE.Scene(), geo = new THREE.SphereGeometry(40, 32, 16), p = geo.attributes.position, col = [];
  const c = new THREE.Color(), top = new THREE.Color(0.3, 0.5, 0.95), hz = new THREE.Color(1.25, 1.25, 1.2), ground = new THREE.Color(0.16, 0.17, 0.13);
  for (let i = 0; i < p.count; i++) { const t = p.getY(i) / 40; if (t >= 0) c.copy(hz).lerp(top, Math.pow(t, 0.5)); else c.copy(hz).lerp(ground, smooth(0, 0.12, -t)); col.push(c.r, c.g, c.b); }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  scene.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  const sun = new THREE.Mesh(new THREE.SphereGeometry(3, 12, 8), new THREE.MeshBasicMaterial({ color: new THREE.Color(14, 13, 11) }));
  sun.position.set(-14, 30, 12); scene.add(sun);
  const pm = new THREE.PMREMGenerator(renderer); envTex = pm.fromScene(scene, 0.03).texture; pm.dispose();
  for (const [m] of shiny) { m.envMap = envTex; m.needsUpdate = true; }
}
// Dim the reflections with the daylight: 1 at midday, near 0 at night
export function setCarReflections(k) { for (const [m, full] of shiny) m.envMapIntensity = full * k; }

function plateTexture(text) {
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 56;
  const g = cv.getContext('2d');
  g.fillStyle = '#f4f4ef'; g.fillRect(0, 0, 256, 56); g.strokeStyle = '#16181a'; g.lineWidth = 4; g.strokeRect(3, 3, 250, 50);
  g.fillStyle = '#16181a'; g.font = 'bold 33px "Barlow Condensed", Arial Narrow, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 128, 30);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
let plateNo = 0;

export function makeCar(color, detail = 'mid') {
  const g = new THREE.Group(), S = shapes(detail), M = sharedMats();
  const paint = reflective(new THREE.MeshStandardMaterial({ color, roughness: 0.3, metalness: 0.35 }), 0.85);
  g.add(new THREE.Mesh(S.body, [paint, M.glass, M.trim, M.well, M.chrome]));
  const headMat = new THREE.MeshStandardMaterial({ color: 0xfff6d8, emissive: 0xfff0c0, emissiveIntensity: 0.4, roughness: 0.15 });
  const brakeMat = new THREE.MeshStandardMaterial({ color: 0x8a1410, emissive: 0xff2010, emissiveIntensity: 0.15, roughness: 0.25 });
  g.add(new THREE.Mesh(S.head, headMat), new THREE.Mesh(S.tail, brakeMat));
  const n = plateNo++, reg = `KA ${String(1 + n * 7 % 53).padStart(2, '0')} ${'CRMHNEPZ'[n % 8]}${'RJKABDFG'[n * 3 % 8]} ${1000 + n * 2671 % 9000}`;
  g.add(new THREE.Mesh(S.plate, new THREE.MeshStandardMaterial({ map: plateTexture(reg), roughness: 0.6 })));
  const wheels = [], steer = [], wheelMats = [M.tyre, M.alloy, M.dark];
  for (const [x, z] of [[WHEEL_X, WHEEL_Z], [-WHEEL_X, WHEEL_Z], [WHEEL_X, -WHEEL_Z], [-WHEEL_X, -WHEEL_Z]]) {
    const pivot = new THREE.Group(); pivot.position.set(x, WHEEL_Y, z);
    const spin = new THREE.Mesh(S.wheel, wheelMats);
    pivot.add(spin); g.add(pivot);
    wheels.push(spin); if (z > 0) steer.push(pivot);
  }
  const sh = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 4.7), new THREE.MeshBasicMaterial({ map: blobShadow(), transparent: true, depthWrite: false }));
  sh.rotation.x = -Math.PI / 2; sh.position.y = 0.04; g.add(sh);
  return { group: g, wheels, steer, brakeMat, headMat };
}

// Driver's-seat interior, right-hand drive as in India. Only shown in the inside view.
export const DRIVER = { x: -0.38, y: 1.23, z: -0.2 };
export function addInterior(c) {
  const g = new THREE.Group();
  const dash = new THREE.MeshStandardMaterial({ color: 0x2a2f35, roughness: 0.85 });
  const soft = new THREE.MeshStandardMaterial({ color: 0x1b1f23, roughness: 0.95 });
  const pillar = new THREE.MeshStandardMaterial({ color: 0x3a3f45, roughness: 0.9 });
  const add = (geo, m, x, y, z, rx = 0, ry = 0, rz = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.rotation.set(rx, ry, rz); g.add(o); return o; };
  add(new THREE.BoxGeometry(1.56, 0.24, 0.55), dash, 0, 0.87, 0.66);                 // dashboard
  add(new THREE.BoxGeometry(1.56, 0.05, 0.34), soft, 0, 1.0, 0.8, -0.2);            // dash top, sloping to the screen
  add(new THREE.BoxGeometry(0.34, 0.06, 0.14), soft, DRIVER.x, 1.02, 0.56);             // instrument hood
  add(new THREE.BoxGeometry(0.22, 0.3, 0.5), dash, 0.02, 0.72, 0.2);                  // centre console
  for (const s of [1, -1]) add(new THREE.BoxGeometry(0.07, 0.62, 0.07), pillar, s * 0.74, 1.2, 0.5, -0.62, 0, 0); // A-pillars
  add(new THREE.BoxGeometry(1.5, 0.08, 0.14), pillar, 0, 1.45, 0.22);                  // top of the windscreen
  add(new THREE.BoxGeometry(0.2, 0.055, 0.02), new THREE.MeshStandardMaterial({ color: 0x9fb4c4, roughness: 0.1, metalness: 0.8 }), 0, 1.38, 0.46);
  add(new THREE.BoxGeometry(1.52, 0.02, 1.8), new THREE.MeshStandardMaterial({ color: 0x8d9296, roughness: 1, emissive: 0x3a3d40 }), 0, 1.43, -0.35); // headliner
  add(new THREE.BoxGeometry(1.56, 0.02, 1.9), soft, 0, 0.935, -0.35); // floor and seats area, hides the body top // rear-view mirror
  for (const s of [1, -1]) add(new THREE.BoxGeometry(0.05, 0.22, 1.5), soft, s * 0.8, 0.94, -0.3); // door tops
  // steering wheel: tilt group, then a spin group that turns with the steering
  const tilt = new THREE.Group(); tilt.position.set(DRIVER.x, 0.95, 0.3); tilt.rotation.x = 0.38;
  const spin = new THREE.Group();
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x141619, roughness: 0.7 });
  spin.add(new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.022, 12, 48), wheelMat));
  for (const a of [0, 2.2, -2.2]) { const sp = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.17, 0.02), wheelMat); sp.position.set(Math.sin(a) * 0.09, -Math.cos(a) * 0.09, 0); sp.rotation.z = a; spin.add(sp); }
  spin.add(new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.04, 24).rotateX(Math.PI / 2), wheelMat));
  const mark = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.03), new THREE.MeshStandardMaterial({ color: 0xf28c2b }));
  mark.position.set(0, 0.19, 0); spin.add(mark);                                         // top-centre marker, so you can see how far it's turned
  tilt.add(spin); g.add(tilt);
  // gear lever
  add(new THREE.CylinderGeometry(0.012, 0.012, 0.2, 10), soft, 0.02, 0.9, 0.18);
  add(new THREE.SphereGeometry(0.035, 20, 14), soft, 0.02, 1.0, 0.18);
  g.visible = false;
  c.group.add(g);
  c.interior = g; c.wheelSpin = spin;
  return c;
}

// Place a car on the ground: yaw, then pitch and roll from the surface. lit = headlights and tail lights on.
export function poseCar(c, x, y, z, yaw, pitch, roll, v, steerAngle, dt, braking, lit = false) {
  const g = c.group;
  g.position.set(x, y, z);
  g.rotation.set(pitch, yaw, roll, 'YXZ');
  for (const w of c.wheels) w.rotation.x += v * dt / WHEEL_R;
  for (const p of c.steer) p.rotation.y = steerAngle;
  if (c.wheelSpin) c.wheelSpin.rotation.z = -steerAngle * 6;
  c.brakeMat.emissiveIntensity = braking ? 1.6 : lit ? 0.7 : 0.15;
  c.headMat.emissiveIntensity = lit ? 3 : 0.4;
}

// Headlight beams for the player's car: two spotlights that light the road ahead in the dark.
// They stay in the scene at zero brightness when off, so switching them never makes the
// renderer rebuild its shaders (which would stutter).
export function addHeadlights(c) {
  const beams = [];
  for (const s of [-1, 1]) {
    // bright, as real headlamps are: light reaching the road far ahead lands at a grazing angle
    const l = new THREE.SpotLight(0xfff2d6, 0, 120, 0.36, 0.65, 1.5);
    l.position.set(s * 0.6, 0.72, 1.9);
    l.target.position.set(s * 1.4, 0, 40); // aimed just below the horizon, lighting about 50 m of road
    c.group.add(l, l.target);
    beams.push(l);
  }
  c.beams = beams;
  return c;
}
export function setHeadlights(c, on) { for (const l of c.beams) l.intensity = on ? 2200 : 0; }
