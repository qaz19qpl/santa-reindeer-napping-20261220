// Santa's reindeer caught napping on Christmas Eve.
// A wordless, code-drawn picture: one reindeer fast asleep in its half-on
// harness, head on a gift sack, while Santa checks his watch beside the
// loaded, waiting sleigh. Pure Node, no dependencies: a tiny supersampled
// rasteriser plus a hand-rolled PNG encoder. Deterministic output.
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync, chmodSync } from "node:fs";
import { join } from "node:path";

const W = 1024, H = 1024, SS = 2;               // output size, supersample factor
const CW = W * SS, CH = H * SS;
const px = new Uint8ClampedArray(CW * CH * 4);

type Col = [number, number, number, number?];
const C = (r: number, g: number, b: number, a = 255): Col => [r, g, b, a];

// ---------- palette ----------
const ink      = C(46, 30, 38);        // warm dark outline
const skyTop   = C(18, 26, 66);
const skyMid   = C(38, 52, 110);
const skyLow   = C(86, 92, 158);
const snowHi   = C(246, 249, 255);
const snowMid  = C(214, 228, 250);
const snowSh   = C(168, 190, 230);
const pineD    = C(22, 74, 62);
const pineM    = C(32, 104, 80);
const pineL    = C(52, 140, 102);
const trunk    = C(94, 58, 40);
const fur      = C(166, 106, 66);      // reindeer coat
const furD     = C(128, 76, 46);
const furL     = C(198, 140, 92);
const cream    = C(244, 224, 192);
const muzzle   = C(226, 182, 140);
const antler   = C(214, 186, 146);
const antlerD  = C(176, 146, 104);
const hoof     = C(70, 48, 44);
const red      = C(196, 40, 48);
const redD     = C(148, 26, 38);
const redL     = C(228, 84, 84);
const gold     = C(244, 186, 64);
const goldD    = C(196, 138, 36);
const green    = C(38, 128, 84);
const teal     = C(36, 140, 150);
const purple   = C(122, 84, 168);
const pink     = C(238, 150, 164);
const skin     = C(246, 196, 160);
const white    = C(252, 252, 250);
const moonC    = C(250, 238, 196);

// ---------- raster core ----------
function blend(x: number, y: number, col: Col) {
  if (x < 0 || y < 0 || x >= CW || y >= CH) return;
  const i = (y * CW + x) * 4, a = (col[3] ?? 255) / 255;
  px[i]     = col[0] * a + px[i]     * (1 - a);
  px[i + 1] = col[1] * a + px[i + 1] * (1 - a);
  px[i + 2] = col[2] * a + px[i + 2] * (1 - a);
  px[i + 3] = 255;
}
function bbox(minx: number, miny: number, maxx: number, maxy: number,
              test: (x: number, y: number) => boolean, col: Col) {
  const x0 = Math.max(0, Math.floor(minx * SS)), x1 = Math.min(CW - 1, Math.ceil(maxx * SS));
  const y0 = Math.max(0, Math.floor(miny * SS)), y1 = Math.min(CH - 1, Math.ceil(maxy * SS));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++)
    if (test(x / SS, y / SS)) blend(x, y, col);
}
function ellipse(cx: number, cy: number, rx: number, ry: number, col: Col, rot = 0) {
  const r = Math.max(rx, ry), cs = Math.cos(rot), sn = Math.sin(rot);
  bbox(cx - r, cy - r, cx + r, cy + r, (x, y) => {
    const dx = x - cx, dy = y - cy;
    const u = (dx * cs + dy * sn) / rx, v = (-dx * sn + dy * cs) / ry;
    return u * u + v * v <= 1;
  }, col);
}
const circle = (cx: number, cy: number, r: number, col: Col) => ellipse(cx, cy, r, r, col);
function poly(pts: [number, number][], col: Col) {
  let minx = 1e9, miny = 1e9, maxx = -1e9, maxy = -1e9;
  for (const [x, y] of pts) { minx = Math.min(minx, x); maxx = Math.max(maxx, x); miny = Math.min(miny, y); maxy = Math.max(maxy, y); }
  bbox(minx, miny, maxx, maxy, (x, y) => {
    let inside = false;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, yi] = pts[i], [xj, yj] = pts[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }, col);
}
function segDist(x: number, y: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1;
  let t = ((x - ax) * dx + (y - ay) * dy) / L2; t = Math.max(0, Math.min(1, t));
  const ex = ax + t * dx - x, ey = ay + t * dy - y;
  return Math.hypot(ex, ey);
}
function stroke(pts: [number, number][], w: number, col: Col) {
  const r = w / 2;
  let minx = 1e9, miny = 1e9, maxx = -1e9, maxy = -1e9;
  for (const [x, y] of pts) { minx = Math.min(minx, x); maxx = Math.max(maxx, x); miny = Math.min(miny, y); maxy = Math.max(maxy, y); }
  bbox(minx - r, miny - r, maxx + r, maxy + r, (x, y) => {
    for (let i = 0; i + 1 < pts.length; i++)
      if (segDist(x, y, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]) <= r) return true;
    return pts.length === 1 && Math.hypot(x - pts[0][0], y - pts[0][1]) <= r;
  }, col);
}
const line = (ax: number, ay: number, bx: number, by: number, w: number, col: Col) =>
  stroke([[ax, ay], [bx, by]], w, col);
function bez(p0: [number, number], p1: [number, number], p2: [number, number], p3: [number, number], n = 28): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    out.push([
      u*u*u*p0[0] + 3*u*u*t*p1[0] + 3*u*t*t*p2[0] + t*t*t*p3[0],
      u*u*u*p0[1] + 3*u*u*t*p1[1] + 3*u*t*t*p2[1] + t*t*t*p3[1],
    ]);
  }
  return out;
}
function arc(cx: number, cy: number, r: number, a0: number, a1: number, w: number, col: Col, ry?: number) {
  const pts: [number, number][] = [], n = 36;
  for (let i = 0; i <= n; i++) {
    const a = a0 + (a1 - a0) * (i / n);
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * (ry ?? r)]);
  }
  stroke(pts, w, col);
}
function rrect(x: number, y: number, w: number, h: number, r: number, col: Col) {
  bbox(x, y, x + w, y + h, (pxx, pyy) => {
    const qx = Math.max(x + r, Math.min(x + w - r, pxx));
    const qy = Math.max(y + r, Math.min(y + h - r, pyy));
    return Math.hypot(pxx - qx, pyy - qy) <= r;
  }, col);
}
function star(cx: number, cy: number, rO: number, rI: number, col: Col, rot = -Math.PI / 2) {
  const pts: [number, number][] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? rI : rO, a = rot + (i * Math.PI) / 5;
    pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  poly(pts, col);
}
// deterministic pseudo-random for stars / snow sparkle
let seed = 20261220;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

// ---------- sky ----------
for (let y = 0; y < CH; y++) {
  const t = y / CH;
  const c = t < 0.45
    ? [skyTop[0] + (skyMid[0] - skyTop[0]) * (t / 0.45), skyTop[1] + (skyMid[1] - skyTop[1]) * (t / 0.45), skyTop[2] + (skyMid[2] - skyTop[2]) * (t / 0.45)]
    : [skyMid[0] + (skyLow[0] - skyMid[0]) * ((t - 0.45) / 0.55), skyMid[1] + (skyLow[1] - skyMid[1]) * ((t - 0.45) / 0.55), skyMid[2] + (skyLow[2] - skyMid[2]) * ((t - 0.45) / 0.55)];
  for (let x = 0; x < CW; x++) {
    const i = (y * CW + x) * 4;
    px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; px[i + 3] = 255;
  }
}
// aurora ribbons
for (const [off, col] of [[0, C(90, 230, 180, 34)], [46, C(120, 200, 255, 26)], [92, C(190, 140, 255, 20)]] as [number, Col][]) {
  const pts = bez([-60, 210 + off], [300, 60 + off], [640, 250 + off], [1090, 90 + off], 18);
  stroke(pts, 44, col);
}
// stars
for (let i = 0; i < 170; i++) {
  const x = rnd() * W, y = rnd() * 560, r = 0.8 + rnd() * 2.0;
  circle(x, y, r, C(255, 250, 225, 120 + rnd() * 135));
  if (rnd() > 0.86) { line(x - 7, y, x + 7, y, 1.6, C(255, 250, 225, 150)); line(x, y - 7, x, y + 7, 1.6, C(255, 250, 225, 150)); }
}
// moon + glow (top right)
for (let r = 190; r > 96; r -= 14) circle(848, 148, r, C(250, 238, 196, 10));
circle(848, 148, 88, moonC);
circle(816, 118, 15, C(238, 222, 172));
circle(878, 178, 11, C(238, 222, 172));
circle(852, 196, 8, C(238, 222, 172));
circle(884, 116, 7, C(238, 222, 172));
// sleepy moon face: closed eye + small smile
arc(826, 140, 15, Math.PI * 0.12, Math.PI * 0.88, 5, C(150, 124, 84));
arc(862, 158, 12, Math.PI * 0.15, Math.PI * 0.85, 5, C(150, 124, 84));
ellipse(806, 162, 11, 7, C(244, 196, 160, 170));
ellipse(884, 146, 10, 6, C(244, 196, 160, 170));

// distant hills + pine forest silhouette
ellipse(180, 720, 460, 150, C(120, 140, 200));
ellipse(880, 740, 480, 160, C(104, 128, 192));
function pine(x: number, base: number, h: number, col: Col) {
  const w = h * 0.42;
  poly([[x, base - h], [x - w / 2, base], [x + w / 2, base]], col);
  poly([[x, base - h * 0.82], [x - w * 0.62, base - h * 0.28], [x + w * 0.62, base - h * 0.28]], col);
}
for (let i = 0; i < 16; i++) pine(20 + i * 66 + rnd() * 22, 668 + rnd() * 26, 90 + rnd() * 110, C(30, 56, 96));

// ---------- snow ground ----------
bbox(0, 600, W, H, (x, y) => y > 648 + 26 * Math.sin(x / 210) + 10 * Math.sin(x / 67), snowMid);
bbox(0, 640, W, H, (x, y) => y > 700 + 30 * Math.sin(x / 260 + 1.2), snowHi);
ellipse(150, 1010, 420, 90, C(232, 240, 255));
ellipse(920, 1020, 380, 95, C(226, 236, 255));
// snow sparkles
for (let i = 0; i < 130; i++) circle(rnd() * W, 690 + rnd() * 320, 1 + rnd() * 2, C(255, 255, 255, 170));

// ---------- big decorated tree (left) ----------
function bigTree(cx: number, base: number) {
  rrect(cx - 16, base - 70, 32, 76, 8, trunk);
  const tiers: [number, number, number][] = [ // [apexY, halfW, baseY]
    [168, 74, 330], [268, 112, 452], [382, 148, 572], [486, 176, 676],
  ];
  for (const [apex, hw, by] of tiers) {
    // scalloped foliage: layered triangles + bumps
    poly([[cx, apex], [cx - hw, by], [cx + hw, by]], pineD);
    for (let i = -3; i <= 3; i++) circle(cx + i * hw / 3.4, by - 6, hw / 4.6, pineD);
    poly([[cx, apex + 12], [cx - hw * 0.8, by - 16], [cx + hw * 0.8, by - 16]], pineM);
    for (let i = -3; i <= 3; i++) circle(cx + i * hw / 4.2, by - 22, hw / 5.6, pineM);
    // snow dusting on the tier edge
    for (let i = -3; i <= 3; i++) ellipse(cx + i * hw / 3.4, by - 16, hw / 6.5, 7, C(240, 247, 255, 210));
  }
  // garland swags
  const gar: [number, number, number, number][] = [[cx - 52, 300, cx + 52, 300], [cx - 84, 420, cx + 84, 420], [cx - 118, 540, cx + 118, 540], [cx - 142, 640, cx + 142, 640]];
  for (const [x0, y0, x1, y1] of gar)
    stroke(bez([x0, y0], [cx - 30, y0 + 52], [cx + 30, y1 + 52], [x1, y1], 24), 5, gold);
  // baubles
  const baubleCols = [redL, gold, teal, pink, purple, C(255, 140, 70)];
  const spots: [number, number][] = [[-30, 268], [34, 292], [-58, 368], [12, 392], [66, 356], [-84, 472], [-18, 500], [52, 486], [96, 452], [-112, 586], [-44, 612], [30, 596], [104, 572], [-70, 648], [72, 644]];
  spots.forEach(([dx, y], i) => {
    circle(cx + dx, y, 11, baubleCols[i % baubleCols.length]);
    circle(cx + dx - 3.5, y - 3.5, 3.4, C(255, 255, 255, 200));
  });
  // warm fairy lights
  for (let i = 0; i < 34; i++) {
    const t = rnd(), y = 220 + t * 440, hw = 30 + t * 130;
    const x = cx + (rnd() * 2 - 1) * hw;
    circle(x, y, 7, C(255, 214, 120, 70));
    circle(x, y, 3, C(255, 232, 170));
  }
  star(cx, 140, 34, 14, gold);
  star(cx, 140, 22, 9, C(255, 226, 140));
  ellipse(cx, base + 8, 150, 20, snowSh); // shadow / mound
  ellipse(cx, base + 2, 132, 16, snowHi);
}
bigTree(152, 692);

// ---------- sleigh (right, loaded, waiting) ----------
function gift(x: number, y: number, w: number, h: number, box: Col, rib: Col, rot = 0) {
  const cs = Math.cos(rot), sn = Math.sin(rot);
  const P = (dx: number, dy: number): [number, number] => [x + dx * cs - dy * sn, y + dx * sn + dy * cs];
  poly([P(-w/2, -h/2), P(w/2, -h/2), P(w/2, h/2), P(-w/2, h/2)], box);
  poly([P(-w/2, -h/2), P(w/2, -h/2), P(w/2, -h/2 + 12), P(-w/2, -h/2 + 12)], C(0, 0, 0, 36));
  stroke([P(0, -h/2), P(0, h/2)], 11, rib);
  stroke([P(-w/2, 0), P(w/2, 0)], 11, rib);
  ellipse(...P(-13, -h/2 - 6), 14, 8, rib, rot - 0.5);
  ellipse(...P(13, -h/2 - 6), 14, 8, rib, rot + 0.5);
}
function sleigh() {
  // shadow
  ellipse(828, 768, 196, 26, snowSh);
  // gifts piled in the back
  gift(758, 486, 96, 84, teal, gold, -0.10);
  gift(856, 468, 110, 96, purple, pink, 0.07);
  gift(940, 500, 82, 76, green, redL, -0.06);
  gift(812, 420, 78, 66, red, gold, 0.12);
  gift(902, 412, 66, 58, C(240, 150, 60), teal, -0.14);
  // toy sack bulge
  ellipse(700, 512, 52, 58, C(146, 96, 58));
  ellipse(686, 486, 30, 26, C(168, 116, 74));
  // body: sweeping red hull
  const hull: [number, number][] = [
    ...bez([668, 540], [700, 640], [800, 676], [900, 664], 18),
    ...bez([900, 664], [972, 654], [992, 590], [984, 512], 14),
    [946, 556], [900, 584], [800, 592], [722, 578], [684, 552],
  ];
  poly(hull, redD);
  const hull2: [number, number][] = [
    ...bez([680, 538], [714, 624], [806, 656], [896, 646], 18),
    ...bez([896, 646], [956, 636], [976, 582], [970, 522], 14),
    [940, 556], [896, 580], [802, 586], [728, 572], [694, 550],
  ];
  poly(hull2, red);
  // gold trim + side swirl
  stroke(bez([694, 550], [790, 596], [896, 588], [946, 550], 24), 9, gold);
  arc(828, 612, 30, Math.PI * 0.9, Math.PI * 2.5, 7, gold);
  arc(828, 612, 16, Math.PI * 1.1, Math.PI * 2.7, 6, gold);
  star(742, 612, 17, 7, gold);
  star(920, 606, 15, 6, gold);
  // curled prow
  stroke(bez([668, 540], [628, 520], [622, 468], [656, 448], 20), 17, red);
  stroke(bez([668, 540], [628, 520], [622, 468], [656, 448], 20), 7, gold);
  circle(658, 446, 15, gold); circle(652, 440, 5, C(255, 240, 190));
  // seat back
  rrect(918, 470, 58, 110, 24, redD);
  rrect(928, 480, 40, 92, 18, red);
  // runners
  stroke(bez([640, 742], [760, 764], [920, 762], [992, 716], 26), 13, goldD);
  stroke(bez([640, 742], [760, 764], [920, 762], [992, 716], 26), 6, gold);
  stroke(bez([992, 716], [1012, 696], [1006, 668], 18), 11, goldD);
  line(716, 656, 706, 738, 12, goldD);
  line(828, 668, 826, 748, 12, goldD);
  line(934, 650, 946, 736, 12, goldD);
  // lantern hanging off the prow, warm glow
  for (let r = 92; r > 30; r -= 12) circle(648, 516, r, C(255, 196, 92, 12));
  line(656, 452, 648, 486, 5, ink);
  rrect(628, 486, 42, 56, 9, ink);
  rrect(634, 493, 30, 42, 7, C(255, 214, 120));
  ellipse(649, 514, 9, 14, C(255, 244, 200));
  rrect(624, 480, 50, 10, 5, goldD);
}
sleigh();

// ---------- loose harness traces (sleigh -> team), slack loops ----------
stroke(bez([676, 586], [600, 640], [560, 700], [512, 716], 26), 7, C(120, 74, 44));
stroke(bez([676, 610], [616, 676], [588, 736], [540, 748], 26), 7, C(104, 62, 38));

// ---------- awake reindeer (behind, embarrassed) ----------
function antlers(cx: number, cy: number, s: number, flip = 1, droop = 0) {
  for (const dir of [-1, 1]) {
    const bx = cx + dir * 26 * s * flip, by = cy - 34 * s;
    const main = bez([bx, by], [bx + dir * 34 * s * flip, by - 58 * s + droop],
                     [bx + dir * 58 * s * flip, by - 104 * s + droop * 1.6],
                     [bx + dir * 52 * s * flip, by - 150 * s + droop * 2.2], 20);
    stroke(main, 13 * s, antlerD);
    stroke(main, 8 * s, antler);
    const tines: [number, number, number, number][] = [
      [0.22, 34, -30, 1], [0.48, 40, -38, 1], [0.72, 34, -34, 1], [0.36, -30, -34, -1],
    ];
    for (const [t, dx, dy] of tines) {
      const p = main[Math.floor(t * (main.length - 1))];
      stroke(bez(p, [p[0] + dir * dx * 0.5 * s * flip, p[1] + dy * 0.6 * s],
                 [p[0] + dir * dx * s * flip, p[1] + dy * s],
                 [p[0] + dir * (dx + 6) * s * flip, p[1] + (dy - 16) * s], 10), 8 * s, antlerD);
      stroke(bez(p, [p[0] + dir * dx * 0.5 * s * flip, p[1] + dy * 0.6 * s],
                 [p[0] + dir * dx * s * flip, p[1] + dy * s],
                 [p[0] + dir * (dx + 6) * s * flip, p[1] + (dy - 16) * s], 10), 5 * s, antler);
    }
  }
}
function bell(x: number, y: number, r: number) {
  circle(x, y, r, goldD);
  circle(x, y - r * 0.14, r * 0.86, gold);
  arc(x, y + r * 0.1, r * 0.62, Math.PI * 0.15, Math.PI * 0.85, r * 0.22, goldD);
  circle(x, y + r * 0.52, r * 0.2, goldD);
  circle(x - r * 0.34, y - r * 0.4, r * 0.24, C(255, 244, 200));
}

function awakeReindeer() {
  ellipse(520, 700, 150, 20, snowSh);
  // far legs
  stroke([[452, 588], [446, 656], [448, 692]], 30, furD);
  stroke([[596, 584], [606, 650], [604, 690]], 30, furD);
  rrect(430, 684, 38, 18, 8, hoof); rrect(586, 682, 38, 18, 8, hoof);
  // tail
  ellipse(636, 520, 30, 42, furD, 0.5);
  ellipse(640, 512, 20, 30, cream, 0.5);
  // body
  ellipse(528, 542, 128, 82, fur, -0.06);
  ellipse(512, 522, 104, 60, furL, -0.06);
  ellipse(540, 586, 92, 40, cream, -0.04);
  // near legs (one pawing the snow, sheepish)
  stroke([[468, 600], [462, 660], [466, 694]], 34, fur);
  stroke([[576, 596], [560, 642], [520, 664]], 34, fur);       // raised, pawing
  rrect(448, 686, 40, 19, 8, hoof);
  ellipse(508, 668, 24, 13, hoof, 0.5);
  ellipse(492, 692, 44, 12, snowHi);                            // kicked-up snow
  circle(468, 676, 9, snowHi); circle(516, 680, 7, snowHi);
  // neck + head turned toward Santa (right), ears drooping
  stroke([[448, 512], [416, 452]], 74, fur);
  stroke([[446, 500], [420, 452]], 52, furL);
  antlers(404, 420, 0.82, 1, 26);                               // droopy antlers
  ellipse(356, 430, 44, 20, furD, 0.85);                        // drooped ear L
  ellipse(360, 434, 28, 11, pink, 0.85);
  ellipse(452, 424, 42, 19, furD, -0.9);                        // drooped ear R
  ellipse(448, 428, 26, 10, pink, -0.9);
  ellipse(406, 428, 56, 62, fur, 0.12);                         // head
  ellipse(392, 410, 38, 42, furL, 0.12);
  ellipse(442, 472, 42, 32, muzzle, 0.35);                      // muzzle toward Santa
  ellipse(474, 486, 17, 14, C(90, 52, 52), 0.35);               // nose (not red: that's the sleeper)
  circle(468, 480, 5, C(255, 230, 220, 190));
  // wide guilty eyes glancing right
  ellipse(404, 428, 15, 18, white);
  ellipse(442, 434, 14, 17, white);
  circle(412, 430, 7.5, ink); circle(449, 436, 7, ink);
  circle(415, 426, 2.6, white); circle(452, 432, 2.4, white);
  arc(402, 404, 17, Math.PI * 1.08, Math.PI * 1.72, 6, furD);  // raised brows
  arc(442, 410, 16, Math.PI * 1.1, Math.PI * 1.75, 6, furD);
  ellipse(378, 464, 15, 10, C(240, 150, 140, 190));             // blush
  arc(446, 500, 13, Math.PI * 1.12, Math.PI * 1.8, 5, ink);    // wobbly mouth
  // harness properly on this one: collar + bells + back strap
  arc(438, 486, 52, Math.PI * -0.15, Math.PI * 1.05, 20, red, 62);
  arc(438, 486, 52, Math.PI * -0.15, Math.PI * 1.05, 20, C(0,0,0,0), 62);
  for (let i = 0; i < 5; i++) {
    const a = 0.25 + i * 0.42;
    bell(438 + Math.cos(a) * 54, 486 + Math.sin(a) * 64, 11);
  }
  stroke(bez([470, 532], [536, 512], [596, 520], [634, 552], 20), 14, redD);
  for (let i = 0; i < 4; i++) bell(500 + i * 42, 522 + Math.sin(i * 1.2) * 7, 10);
}
awakeReindeer();

// ---------- Santa (right of team, hands on hips, checking watch) ----------
function santa() {
  const x = 664;
  ellipse(x + 6, 800, 108, 20, snowSh);
  // boots + legs
  stroke([[x - 34, 690], [x - 38, 766]], 44, redD);
  stroke([[x + 40, 690], [x + 52, 760]], 44, redD);
  rrect(x - 66, 758, 62, 30, 13, ink);
  rrect(x + 28, 752, 64, 30, 13, ink);
  ellipse(x - 58, 782, 30, 9, snowHi); ellipse(x + 80, 776, 28, 9, snowHi);
  // coat body (big round belly)
  ellipse(x, 596, 96, 118, red);
  ellipse(x - 26, 566, 62, 86, redL);
  // white fur trim down the front + hem
  stroke(bez([x + 6, 492], [x + 16, 580], [x + 12, 664], [x + 2, 706], 20), 26, white);
  arc(x, 668, 92, Math.PI * 0.08, Math.PI * 0.92, 30, white, 58);
  // belt + buckle
  arc(x, 618, 94, Math.PI * 0.06, Math.PI * 0.94, 34, ink, 66);
  rrect(x - 24, 660, 52, 40, 8, gold);
  rrect(x - 13, 669, 30, 22, 5, ink);
  // left arm akimbo (hand on hip, elbow out)
  stroke(bez([x - 74, 524], [x - 152, 556], [x - 150, 628], [x - 86, 654], 20), 48, redD);
  stroke(bez([x - 74, 520], [x - 146, 552], [x - 144, 620], [x - 88, 646], 20), 36, red);
  circle(x - 82, 654, 24, white);                               // cuff
  circle(x - 74, 660, 17, skin);                                // hand on hip
  // right arm raised holding pocket watch up, other... (watch in right hand)
  stroke(bez([x + 80, 530], [x + 140, 512], [x + 158, 452], [x + 142, 404], 20), 46, red);
  circle(x + 142, 402, 24, white);
  circle(x + 140, 388, 17, skin);
  // pocket watch dangling from raised hand, chain to belt
  stroke(bez([x + 140, 392], [x + 118, 470], [x + 66, 600], [x + 30, 668], 26), 4, goldD);
  line(x + 140, 390, x + 140, 414, 6, goldD);
  circle(x + 140, 448, 37, goldD);
  circle(x + 140, 448, 33, gold);
  circle(x + 140, 448, 27, white);
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    circle(x + 140 + Math.cos(a) * 21, 448 + Math.sin(a) * 21, i % 3 ? 2.2 : 3.4, ink);
  }
  line(x + 140, 448, x + 140, 428, 5, ink);                     // hands near midnight
  line(x + 140, 448, x + 156, 440, 5, ink);
  circle(x + 140, 448, 4.5, red);
  circle(x + 140, 408, 9, goldD); circle(x + 140, 408, 5, white);
  // head, beard, hat
  ellipse(x, 452, 66, 74, white);                               // beard mass
  ellipse(x - 40, 486, 30, 46, white, 0.25);
  ellipse(x + 42, 486, 30, 46, white, -0.25);
  ellipse(x, 512, 40, 44, white);
  circle(x, 404, 52, skin);                                     // face
  ellipse(x - 30, 424, 16, 11, C(244, 150, 140, 200));          // cheeks
  ellipse(x + 32, 424, 16, 11, C(244, 150, 140, 200));
  ellipse(x, 420, 13, 11, C(238, 150, 132));                     // nose
  // eyes looking left-down at the sleeper, one brow raised
  ellipse(x - 22, 398, 11, 13, white);
  ellipse(x + 22, 398, 11, 13, white);
  circle(x - 27, 403, 5.5, ink); circle(x + 17, 403, 5.5, ink);
  circle(x - 29, 400, 2, white); circle(x + 15, 400, 2, white);
  arc(x - 22, 378, 15, Math.PI * 1.05, Math.PI * 1.8, 7, white);   // bushy brows
  arc(x + 22, 372, 15, Math.PI * 1.05, Math.PI * 1.8, 7, white);
  ellipse(x, 444, 30, 15, white);                               // moustache
  ellipse(x - 22, 440, 20, 11, white, 0.35);
  ellipse(x + 22, 440, 20, 11, white, -0.35);
  arc(x, 452, 14, Math.PI * 1.15, Math.PI * 1.75, 5, C(170, 96, 84)); // flat unimpressed mouth
  // hat flopped sideways
  poly([[x - 56, 368], [x + 56, 368], [x + 30, 292], [x - 26, 300]], red);
  stroke(bez([x + 30, 292], [x + 84, 268], [x + 118, 292], [x + 112, 338], 18), 40, red);
  circle(x + 112, 348, 24, white);                              // pompom
  rrect(x - 60, 356, 122, 30, 15, white);                       // brim
  // tapping-foot motion arcs by the boot
  arc(x + 104, 742, 26, Math.PI * -0.5, Math.PI * 0.35, 6, C(90, 110, 170, 200));
  arc(x + 104, 742, 42, Math.PI * -0.5, Math.PI * 0.35, 6, C(90, 110, 170, 140));
}
santa();

// ---------- gift-sack pillow + snoozed alarm clock (foreground props) ----------
function sackPillow() {
  ellipse(238, 876, 140, 24, snowSh);
  ellipse(238, 820, 126, 68, C(150, 100, 62));
  ellipse(212, 794, 88, 46, C(172, 120, 78));
  // sack patches + stitching
  rrect(152, 816, 54, 46, 9, teal);
  rrect(330, 828, 46, 38, 9, purple);
  stroke([[156, 820], [202, 820], [202, 858], [156, 858], [156, 820]], 3, C(255, 240, 210, 190));
  // tied neck flopping to the side
  stroke(bez([404, 772], [448, 748], [478, 762], [486, 792], 16), 34, C(150, 100, 62));
  stroke(bez([404, 772], [448, 748], [478, 762], [486, 792], 16), 20, C(172, 120, 78));
  arc(408, 772, 20, 0, Math.PI * 2, 9, redD, 24);
  // a gift poking out of the sack top
  gift(186, 752, 56, 48, green, gold, -0.18);
}
function alarmClock() {
  const x = 100, y = 892;
  ellipse(x, y + 58, 74, 15, snowSh);
  line(x - 34, y + 38, x - 48, y + 64, 9, goldD);
  line(x + 34, y + 38, x + 48, y + 64, 9, goldD);
  circle(x - 46, y - 44, 24, gold);                             // bells
  circle(x + 46, y - 44, 24, gold);
  circle(x - 52, y - 52, 7, C(255, 244, 200));
  circle(x + 40, y - 52, 7, C(255, 244, 200));
  line(x - 30, y - 30, x - 44, y - 46, 8, goldD);
  line(x + 30, y - 30, x + 44, y - 46, 8, goldD);
  circle(x, y, 56, redD);
  circle(x, y, 51, red);
  circle(x, y, 43, white);
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    circle(x + Math.cos(a) * 34, y + Math.sin(a) * 34, i % 3 ? 2.6 : 4.2, ink);
  }
  line(x, y, x - 4, y - 30, 6, ink);                            // ~midnight, long past
  line(x, y, x + 24, y + 14, 6, ink);
  circle(x, y, 5.5, red);
  // snooze Zzz-free ringing arcs, half-buried in snow
  arc(x, y, 76, Math.PI * 1.15, Math.PI * 1.6, 6, C(90, 110, 170, 190));
  arc(x, y, 94, Math.PI * 1.15, Math.PI * 1.6, 6, C(90, 110, 170, 120));
  ellipse(x - 20, y + 52, 62, 18, snowHi);
  ellipse(x + 34, y + 56, 48, 15, snowHi);
}

// ---------- the sleeping reindeer (hero, foreground) ----------
function sleeper() {
  ellipse(430, 884, 252, 34, snowSh);
  ellipse(430, 876, 232, 28, snowHi);
  // sprawled hind leg kicked out behind, hoof up
  stroke(bez([586, 790], [664, 806], [716, 786], [742, 736], 18), 46, furD);
  ellipse(748, 724, 30, 20, hoof, -0.7);
  ellipse(736, 742, 22, 13, C(96, 70, 64), -0.7);
  // tail flopped on snow
  ellipse(632, 716, 34, 24, furD, 0.7);
  ellipse(644, 706, 22, 15, cream, 0.7);
  // body lying on its side, big and round
  ellipse(452, 762, 196, 108, fur, -0.05);
  ellipse(430, 726, 160, 78, furL, -0.05);
  ellipse(470, 812, 150, 58, cream, -0.03);                     // belly
  // dapple spots
  for (const [x, y, r] of [[368, 706, 13], [428, 688, 10], [500, 700, 12], [548, 736, 9], [396, 742, 8]] as [number, number, number][])
    ellipse(x, y, r, r * 0.7, C(226, 192, 150, 200), -0.3);
  // front legs folded, one stretched out in front like a dog
  stroke(bez([330, 816], [268, 846], [208, 850], [164, 838], 16), 40, fur);
  ellipse(150, 836, 28, 17, hoof, 0.25);
  stroke(bez([372, 836], [330, 864], [282, 872], [244, 864], 16), 38, furD);
  ellipse(232, 862, 26, 16, hoof, 0.15);
  // hind leg tucked with hoof showing
  stroke(bez([540, 826], [520, 862], [478, 878], [442, 872], 16), 42, fur);
  ellipse(428, 870, 27, 16, hoof, 0.1);
  // striped blanket slipped half off the back
  const blanket: [number, number][] = [
    ...bez([356, 668], [450, 634], [552, 652], [612, 706], 18),
    ...bez([612, 706], [586, 764], [540, 792], [492, 788], 12),
    ...bez([492, 788], [430, 800], [380, 764], [362, 716], 12),
  ];
  poly(blanket.map(([x,y])=>[x, y+10] as [number,number]), cream);
  poly(blanket, green);
  // blanket stripes clipped by eye: arcs across it
  for (let i = 0; i < 4; i++) {
    const x0 = 392 + i * 56;
    stroke(bez([x0, 656 + i * 4], [x0 + 6, 716], [x0 - 2, 762], [x0 - 14, 790 - i * 6], 16),
           13, i % 2 ? red : gold);
  }
  poly([[612, 706], [566, 742], [600, 776]], cream);
  poly([[612, 706], [566, 742], [600, 776]], C(0,0,0,28));
  // blanket fringe + snowflake dots (shapes, no letters)
  for (let i = 0; i < 7; i++) line(388 + i * 34, 792 - Math.abs(i - 3) * 4, 384 + i * 34, 816 - Math.abs(i - 3) * 4, 6, gold);
  for (const [x, y] of [[430, 700], [516, 686], [472, 742]] as [number, number][]) {
    for (let k = 0; k < 3; k++) {
      const a = (k * Math.PI) / 3;
      line(x - Math.cos(a) * 11, y - Math.sin(a) * 11, x + Math.cos(a) * 11, y + Math.sin(a) * 11, 4, C(255, 255, 255, 220));
    }
  }
  // neck drooping down to the sack pillow
  stroke(bez([322, 720], [292, 742], [286, 762], [292, 782], 14), 92, fur);
  stroke(bez([316, 716], [292, 738], [288, 758], [294, 776], 14), 62, furL);
  // antlers: one up, one flopped onto the snow / pillow
  antlers(292, 700, 0.95, 1, 6);
  // ears: one flopped over the eye like a sleep mask
  ellipse(352, 692, 52, 24, furD, -0.55);
  ellipse(354, 696, 34, 13, pink, -0.55);
  ellipse(232, 700, 46, 22, furD, 0.9);
  ellipse(234, 706, 29, 11, pink, 0.9);
  // head resting sideways on the sack
  ellipse(296, 742, 92, 76, fur, 0.18);
  ellipse(278, 718, 64, 50, furL, 0.18);
  // muzzle pointing left-down, mouth open in a snore
  ellipse(222, 778, 56, 40, muzzle, 0.3);
  ellipse(186, 788, 24, 19, red, 0.3);                          // glowing red nose
  ellipse(186, 788, 34, 27, C(255, 90, 90, 60), 0.3);
  circle(178, 780, 7, C(255, 220, 210));
  ellipse(240, 806, 23, 15, C(120, 52, 56), 0.3);               // open mouth
  ellipse(246, 812, 15, 9, pink, 0.35);                          // tongue lolling
  // closed happy eye (curved line) + brow
  arc(288, 746, 25, Math.PI * 0.08, Math.PI * 0.92, 9, ink);
  line(264, 758, 252, 768, 6, ink); line(288, 770, 284, 784, 6, ink); line(312, 758, 322, 768, 6, ink);
  ellipse(322, 768, 20, 13, C(240, 150, 140, 200));             // rosy cheek
  // tuft of hair
  stroke(bez([292, 676], [282, 648], [262, 640], [246, 650], 12), 13, furD);
  stroke(bez([306, 674], [306, 644], [292, 630], [276, 634], 12), 12, furD);
  // harness HALF ON: collar slipped down around the neck, askew
  arc(330, 752, 74, Math.PI * -0.35, Math.PI * 0.95, 26, red, 88);
  arc(330, 752, 74, Math.PI * -0.35, Math.PI * 0.95, 8, redL, 88);
  for (let i = 0; i < 6; i++) {
    const a = -0.15 + i * 0.36;
    bell(330 + Math.cos(a) * 78, 752 + Math.sin(a) * 92, 13);
  }
  // one strap dangling loose with a bell, pooling on the snow
  stroke(bez([392, 800], [420, 852], [470, 878], [528, 872], 20), 15, redD);
  stroke(bez([392, 800], [420, 852], [470, 878], [528, 872], 20), 6, red);
  bell(536, 870, 14);
  // strap caught over one antler tine, bell hanging by the ear
  stroke(bez([392, 700], [372, 640], [340, 606], [318, 618], 16), 13, redD);
  bell(314, 632, 13);
  // belly strap undone, buckle hanging open
  stroke(bez([470, 668], [486, 740], [478, 812], [452, 856], 18), 16, C(120, 74, 44));
  rrect(434, 848, 38, 30, 7, goldD);
  rrect(443, 855, 20, 16, 4, snowHi);
}
sackPillow();
sleeper();

// ---------- sleep bubbles rising from the nose (shapes, no letters) ----------
function sleepBubble(x: number, y: number, r: number, kind: number) {
  circle(x, y, r, C(210, 232, 255, 66));
  arc(x, y, r, 0, Math.PI * 2, 4, C(235, 246, 255, 190));
  circle(x - r * 0.36, y - r * 0.4, r * 0.16, C(255, 255, 255, 220));
  if (kind === 0) { // crescent moon inside
    circle(x, y, r * 0.44, C(250, 238, 196, 235));
    circle(x + r * 0.22, y - r * 0.1, r * 0.38, C(120, 150, 210, 235));
  } else if (kind === 1) {
    star(x, y, r * 0.5, r * 0.22, C(255, 226, 140, 240));
  } else { // tiny gift inside: dreaming of deliveries
    rrect(x - r * 0.34, y - r * 0.2, r * 0.68, r * 0.56, 4, C(228, 84, 84, 240));
    line(x, y - r * 0.2, x, y + r * 0.36, 5, gold);
    ellipse(x - r * 0.16, y - r * 0.3, r * 0.18, r * 0.11, gold, -0.5);
    ellipse(x + r * 0.16, y - r * 0.3, r * 0.18, r * 0.11, gold, 0.5);
  }
}
sleepBubble(158, 724, 26, 1);
sleepBubble(118, 648, 38, 0);
sleepBubble(150, 548, 54, 2);
sleepBubble(104, 434, 34, 1);
// snore puff at the nose
circle(146, 806, 17, C(235, 246, 255, 130));
circle(128, 818, 12, C(235, 246, 255, 100));

// ---------- foreground snow drifts, footprints, falling snow ----------
ellipse(60, 990, 300, 70, snowHi);
ellipse(980, 996, 320, 76, snowHi);
for (const [x, y, r] of [[618, 902, 13], [652, 928, 12], [612, 952, 13], [560, 918, 11]] as [number, number, number][])
  ellipse(x, y, r, r * 0.55, snowSh, 0.4);
for (const [x, y, r] of [[700, 906, 14], [742, 934, 13], [692, 962, 14], [636, 938, 12], [828, 916, 13], [872, 946, 12]] as [number, number, number][])
  ellipse(x, y, r, r * 0.55, C(190, 208, 240), 0.4);
alarmClock();
bell(560, 946, 15);
for (let i = 0; i < 240; i++) {
  const x = rnd() * W, y = rnd() * H, r = 1.4 + rnd() * 3.4;
  circle(x, y, r, C(255, 255, 255, 90 + rnd() * 130));
}
// ---------- downsample + PNG encode ----------
const out = new Uint8ClampedArray(W * H * 4);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  let r = 0, g = 0, b = 0;
  for (let dy = 0; dy < SS; dy++) for (let dx = 0; dx < SS; dx++) {
    const i = ((y * SS + dy) * CW + x * SS + dx) * 4;
    r += px[i]; g += px[i + 1]; b += px[i + 2];
  }
  const o = (y * W + x) * 4, n = SS * SS;
  out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = 255;
}
const crcTable = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c;
}
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
const raw = Buffer.alloc(H * (1 + W * 4));
for (let y = 0; y < H; y++) {
  raw[y * (1 + W * 4)] = 0; // filter: none
  Buffer.from(out.buffer, y * W * 4, W * 4).copy(raw, y * (1 + W * 4) + 1);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8; ihdr[9] = 6; // 8-bit RGBA
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);
const outDir = process.env.OUTPUT_DIR ?? "/output";
mkdirSync(outDir, { recursive: true });
const outPath = join(outDir, "entry.png");
writeFileSync(outPath, png);
chmodSync(outPath, 0o644);
console.log(`wrote ${outPath} (${png.length} bytes, ${W}x${H})`);
