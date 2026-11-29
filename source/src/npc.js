// ============================================================================
// the curious little fish: the one animal that plays with the swimmer (an NPC, not a background fish)
// ============================================================================
// Sandbox only for now: dev.html?npc or index.html?npc puts it over a flat, shallow, bright patch of floor with the camera beside it.
// It takes over one clownfish (FROZ = 2: eco.js leaves it alone and marks it for a bright rim) and writes its place, heading and tail beat.
//
// It swims like a fish: always forward along its own heading, turning at a limited rate, slower in a tight turn. It never slides
// sideways or backwards and never stares head-on while moving. A fish's eyes are on its sides, so "looking at you" is passing or
// circling side-on. Every mood below only chooses a point to swim to and a pace; the steering does the rest.
// Moods follow the behaviour sheet in the design doc ("NPC 和细节清单"):
//   自己玩 -> 发现你 -> 好奇 -> 跟你玩 -> 带路 <-> 等你 -> 无聊, and 害怕 when the swimmer charges at it from close by.
// 探头 (peeking from behind coral) and steering around rocks need the reef and come with step 4 of the sheet.
const NPC_MOODS = ['自己玩', '发现你', '好奇', '跟你玩', '带路', '等你', '无聊', '害怕'];
const M_SELF = 0, M_NOTICE = 1, M_CURIOUS = 2, M_PLAY = 3, M_LEAD = 4, M_WAIT = 5, M_BORED = 6, M_AFRAID = 7;
const npc = { id: -1, mood: M_SELF, t: 0, x: 0, y: 0, z: 0, yaw: 0, pit: 0, v: 0, w: 0, gx: 0, gy: 0, gz: 0, hox: 0, hoy: 0, hoz: 0, wx: 0, wy: 0, wz: 0,
  lx: 0, lz: 0, from: 0, jolt: 0, loop: 0, dash: 0, dashed: 0, near: 0, urge: 0, met: 0, still: 0, moved: 0, fast: 0, lamp: 0, leg: 0, wand: 0, dir: 1,
  ph: 0, per: 1.5, pk: 3, arr: 0, quiet: 0, flipT: 3, lapT: 8, lap: 0, lookT: 4, look: 0, rj: 0.3, hj: 0, pause: 0, paused: 0, lowN: 0, snapT: 0, snapW: 0, fx: 0, fz: 0, wj: 2, wk: 1.8, bq: 25, wp: 0, wt: 0, sym: '', symT: -9, log: [] };
const npcRnd = (a, b) => a + Math.random() * (b - a);
let npcBubT = 0; // when the jolt's three bubbles (NPCB, main.js) are put away again

// a flat patch of floor 8-16 m deep (bright, colours still true), as near the middle of the map as there is one
function npcSpot() {
  let best = null, bs = 1e9;
  for (let x = -120; x <= 120; x += 6) for (let z = -120; z <= 120; z += 6) {
    const h = floorAt(x, z); if (h > -8 || h < -16) continue;
    let rough = 0; for (let a = 0; a < 8; a++) rough = max(rough, abs(floorAt(x + Math.cos(a * 0.785) * 6, z + Math.sin(a * 0.785) * 6) - h));
    const s = rough * 40 + Math.hypot(x, z); if (rough < 1.2 && s < bs) { bs = s; best = [x, h, z]; }
  }
  return best || [3, floorAt(3, 31), 31];
}
function npcInit() {
  for (let i = 0; i < nA; i++) if (SP[i] === 0 && VR[i] === 0 && !FROZ[i]) { npc.id = i; break; }
  if (npc.id < 0) return;
  const [x, fl, z] = npcSpot();
  FROZ[npc.id] = 2; LEN[npc.id] = 0.55;
  npc.x = npc.hox = x; npc.y = npc.hoy = fl + 1.6; npc.z = npc.hoz = z; npc.gx = x + 2; npc.gy = npc.y; npc.gz = z;
  lookAt(x, fl + 1.8, z + 11, x, fl + 1.6, z);
  devEl.className = 'on';
}
// 漫符: the manga mark that pops over its head when its mood changes (drawn by whoever shows the fish; '' = none)
const NPC_SYM = ['', '!', '?', '♪', '💡', '…?', '…', '💦'];
const npcMark = (m) => { npc.sym = NPC_SYM[m]; npc.symT = F[TIME]; };
const npcSet = (m) => { if (npc.mood !== m) { npc.mood = m; npc.t = 0; npc.moved = 0; npcMark(m); npc.log.push(NPC_MOODS[m]); if (npc.log.length > 40) npc.log.shift(); } };
// 一顿: stops dead for a moment, fins spread (a strong beat), three small bubbles from the head
function npcJolt() {
  const n = npc, t = F[TIME], hx = Math.cos(n.yaw), hz = Math.sin(n.yaw), big = clamp(Math.hypot(F[CX] - n.x, F[CZ] - n.z) / 4, 1, 2.2); n.jolt = 0.45; // (bubbles drawn bigger from afar so the jolt still reads)
  for (let k = 0; k < 3; k++) {
    const o = k * 8, sp = 0.9 + 0.25 * k, ht = 1.1 + 0.2 * k;
    NPCB[o] = n.x + hx * 0.2 + (k - 1) * 0.07; NPCB[o + 1] = n.y + 0.14; NPCB[o + 2] = n.z + hz * 0.2; NPCB[o + 3] = (0.04 - 0.007 * k) * big;
    NPCB[o + 4] = 1 - (t * sp / ht) % 1; NPCB[o + 5] = sp; NPCB[o + 6] = ht; NPCB[o + 7] = 0.05;
  }
  Q.writeBuffer(ibNpcB, 0, NPCB); npcBubT = t + 0.95;
}
// the next point on a circle of radius r around (cx, cz): swimming to it over and over is swimming round the circle, side-on to its centre
function npcOrbit(cx, cy, cz, r) {
  const n = npc, a = Math.atan2(n.z - cz, n.x - cx) + 0.75 * n.dir;
  n.gx = cx + Math.cos(a) * r; n.gz = cz + Math.sin(a) * r; n.gy = cy + Math.sin(F[TIME] * 0.7) * 0.25;
}
// pacing to and fro on an arc in front of the swimmer, r away from them and at most `half` radians to either side of where they look:
// the fish is side-on the whole way (one eye on the swimmer) and stays in view; at the end of the arc it turns round and comes back.
// No two passes are the same: each one is a little nearer or farther and a little longer or shorter, and (pause) it may hang a moment at the turn.
function npcArc(r, half, pause) {
  const n = npc, cx = F[CX], cz = F[CZ], a = Math.atan2(n.z - cz, n.x - cx), h = half + n.hj, d0 = n.dir;
  let rel = a - Math.atan2(F[FZ], F[FX]); rel -= Math.round(rel / 6.2832) * 6.2832;
  if (rel > h) n.dir = -1; else if (rel < -h) n.dir = 1;
  if (n.dir !== d0) { n.rj = (n.rj > 0 ? -1 : 1) * npcRnd(0.15, 0.4); n.hj = npcRnd(-0.2, 0.2); n.paused = 0; }
  else if (pause && !n.paused && rel * n.dir > h - 0.35) { n.paused = 1; n.pause = npcRnd(0.5, 1); } // hangs a moment near the end of a pass, still broadside, then turns briskly
  const rr = max(1.3, r + n.rj), b = a + min(0.9, 1.3 / rr) * n.dir;
  n.gx = cx + Math.cos(b) * rr; n.gz = cz + Math.sin(b) * rr; n.gy = F[CY] + F[FY] * rr - 0.15 + Math.sin(F[TIME] * 0.6) * 0.2;
}
// a goal that turns the fish broadside to the swimmer where it is (the "look back": one eye on you)
function npcSide() {
  const n = npc, a = Math.atan2(n.z - F[CZ], n.x - F[CX]), b = a + (Math.sin(n.yaw - a) >= 0 ? 1.5708 : -1.5708);
  n.gx = n.x + Math.cos(b) * 3; n.gz = n.z + Math.sin(b) * 3; n.gy = n.y;
}
function npcStep(dt) {
  if (!NPC_ON) return;
  if (npc.id < 0) { npcInit(); if (npc.id < 0) return; }
  const n = npc, cx = F[CX], cy = F[CY], cz = F[CZ];
  const dx = cx - n.x, dy = cy - n.y, dz = cz - n.z, dist = Math.hypot(dx, dy, dz) || 1e-3;
  // how fast the swimmer comes at it, and how fast the gap really closes (the fish moves too)
  const pv = Math.hypot(svx, svy, svz), closing = -(svx * dx + svy * dy + svz * dz) / dist, rclose = closing + (Math.cos(n.yaw) * dx + Math.sin(n.yaw) * dz) * n.v / dist;
  n.t += dt; n.still = pv < 0.4 ? n.still + dt : 0; n.moved = pv > 1 ? n.moved + dt : 0;
  const lampNow = lamp ? 1 : 0, lampFlip = lampNow !== n.lamp; n.lamp = lampNow;
  if (npcBubT && F[TIME] > npcBubT) { NPCB[3] = NPCB[11] = NPCB[19] = 0; Q.writeBuffer(ibNpcB, 0, NPCB); npcBubT = 0; }
  // each mood: where to swim (gx gy gz), how fast (pace, m/s), how sharply it may turn (turn, rad/s), nose up or down (tilt)
  let pace = 0.7, turn = 2.4, tilt = 0, steady = false;
  // 害怕: the swimmer is coming straight at it and would be on it in about a second. A startle: it snaps round to face away and shoots off, then glides
  if (closing > 2.5 && rclose > 1.5 && dist / closing < 0.8 && dist * Math.sqrt(max(0, 1 - (closing / pv) ** 2)) < 1.2 && n.mood !== M_AFRAID) { // about to be run into (would pass within 1.2 m in under a second) // (aimed at it, fast: merely setting off past it does not frighten it)
    // it does not flee straight down the swimmer's line (it would be run over): it breaks off to the side it is already on
    const px = -svz / (pv || 1), pz = svx / (pv || 1), sg = (px * -dx + pz * -dz) >= 0 ? 1 : -1; n.fx = px * sg; n.fz = pz * sg;
    npcSet(M_AFRAID); const aw = Math.atan2(-dz / dist * 4 + n.fz * 3, -dx / dist * 4 + n.fx * 3); let d = aw - n.yaw; d -= Math.round(d / 6.2832) * 6.2832;
    n.snapT = 0.07; n.snapW = d / 0.07; n.w = 0; n.jolt = n.loop = n.dash = n.pause = n.lap = n.look = n.arr = 0; // the snap round takes a few frames (the body bends), then the burst
  }
  const peck = () => { if ((n.pk -= dt) < 0.7 && n.y < floorAt(n.x, n.z) + 1) { pace = 0.04; tilt = -0.75; } if (n.pk < 0) n.pk = npcRnd(3, 4.5); }; // 啄一下: stops, nose down at the sand
  let bend = 0, hunted = false;
  const potter = (low, hx = n.hox, hz = n.hoz) => { // wanders on from point to point, each roughly ahead of it (no doubling back), never far from home; now and then a spell down at the sand
    if ((n.wand -= dt) < 0 || Math.hypot(n.gx - n.x, n.gz - n.z) < 0.4) {
      n.wand = npcRnd(3, 6); const out = Math.hypot(n.x - hx, n.z - hz) > 4;
      const a = out ? Math.atan2(hz - n.z, hx - n.x) + npcRnd(-0.8, 0.8) : n.yaw + npcRnd(-1.75, 1.75), r = npcRnd(2, 4.5);
      n.gx = n.x + Math.cos(a) * r; n.gz = n.z + Math.sin(a) * r;
      if (n.lowN > 0) n.lowN--; else if (Math.random() < low) n.lowN = 2;
      n.gy = n.lowN > 0 || low >= 1 ? floorAt(n.gx, n.gz) + 0.45 : n.hoy + npcRnd(-0.5, 0.5);
    }
    bend = 0.4 * Math.sin(n.t * 0.9); // and it never swims a ruler line
  };
  switch (n.mood) {
    case M_SELF: // potters about its home, sometimes down at the sand pecking
      potter(0.35); peck(); n.quiet -= dt; if (dist > 10) n.quiet = 0;
      if (dist < 7 && n.quiet <= 0) { npcSet(M_NOTICE); npcJolt(); }
      break;
    case M_NOTICE: // after the jolt: a quick pass, side-on, in to about 5 m where the swimmer can see it
      pace = dist > 5.5 ? 2 : 0.7; steady = dist > 5.5; npcArc(max(3.5, dist - 1.5), 1); // each step of the pass a little nearer: it spirals in, broadside
      if (n.t > (n.met ? 1 : 1.6) && (dist < 5.5 || n.t > 4)) npcSet(n.met ? M_PLAY : M_CURIOUS);
      break;
    case M_CURIOUS: // comes over and passes to and fro in front of the swimmer, hanging a moment at each end; a flick of the lamp startles it, then draws it closer
      pace = dist > 4.5 ? 1.9 : 1.25; npcArc(max(n.near > 0 ? 1.4 : 2.8, dist - 0.8), 0.75, dist < 3.6);
      if (lampFlip) { npcJolt(); npcMark(M_NOTICE); n.near = 4; } n.near -= dt;
      if (n.moved > 0.8 || (n.t > 8 && n.near <= 0)) { n.met = 1; npcSet(M_PLAY); }
      break;
    case M_PLAY: { // keeps the swimmer company: lively passes while they hang still, at their side (now left, now right) while they swim, a lap round them when happy
      if (lampFlip) { npcJolt(); npcMark(M_NOTICE); n.near = 4; } n.near -= dt;
      if (pv > 3.5) n.fast += dt; else if (pv < 3) n.fast = 0;
      if (pv < 0.6) { pace = dist > 4.5 ? 2.2 : 1.7; npcArc(n.near > 0 ? 1.4 : 2.3, 0.9, 1); }
      else { // beside them and a little ahead, three-quarter view; it cannot keep a sprint up for long and drops back until they ease off
        if ((n.flipT -= dt) < 0) { n.flipT = npcRnd(3, 5); n.dir = -n.dir; }
        // (it steers at a point well ahead of its place so its heading follows the swimmer's course, and makes up the gap with speed)
        const ah = (n.fast > 0 && n.fast < 2.5 ? 3.4 : 2.8) + 0.6 * Math.sin(F[TIME] * 0.5), sd = n.dir * 1.2, // (far enough ahead to be well inside the picture)
           sx = cx + F[FX] * ah + F[RX] * sd - n.x, sz = cz + F[FZ] * ah + F[RZ] * sd - n.z;
        n.gx = n.x + sx + F[FX] * 3.5; n.gy = cy + F[FY] * ah - 0.1; n.gz = n.z + sz + F[FZ] * 3.5; steady = pv > 1.6;
        const lag = sx * F[FX] + sz * F[FZ], out = (n.x - cx) * F[FX] + (n.z - cz) * F[FZ] < 1; // out: beside or behind the swimmer, where they cannot see it
        pace = clamp(pv + clamp(lag * 1.2, -1, out ? 3 : 1.2), 0.6, out ? 8 : n.fast < 2.5 ? 5.8 : max(4.6, 5.8 - (n.fast - 2.5) * 0.8)); // out of their sight it sprints to get back in front; // a sprint only for a moment, then it slowly drops back
      }
      // (no lap round the swimmer: in first person it would only vanish behind them. When happy it does a quick, close pass across their view instead, with a ♪)
      if ((n.lapT -= dt) < 0) { n.lap = 3; n.lapT = npcRnd(9, 14); if (dist < 4.5 && pv < 1.5) npcMark(M_PLAY); }
      if (n.lap > 0) { n.lap -= dt; if (dist < 4.5 && pv < 1.5) { pace = 2.7; npcArc(1.6, 0.9); } else n.lap = 0; }
      if (dist > 11 || (n.fast > 3 && dist > 7)) { n.wx = n.x; n.wy = n.y; n.wz = n.z; n.from = M_PLAY; n.urge = 0; n.fast = 0; n.lookT = 3; npcSet(M_WAIT); }
      else if (n.t > 20) { // 带路: somewhere ahead of where the swimmer is looking
        const a = Math.atan2(F[FZ], F[FX]) + npcRnd(-1, 1); n.lx = n.x + Math.cos(a) * 18; n.lz = n.z + Math.sin(a) * 18;
        npcSet(M_LEAD); n.loop = 1.4; n.dash = n.dashed = n.urge = n.arr = n.look = n.lap = 0; n.lookT = 3.5;
      }
      break; }
    case M_LEAD: { // a tight little loop (亮一下), a dash (一窜), then off to the next good spot; every few seconds it slows and turns broadside to look back
      const tx = n.lx, tz = n.lz, ty = max(floorAt(tx, tz), floorAt(n.x, n.z)) + 1.6;
      if (n.arr > 0) { // there: circles the spot, then goes back to its own business and leaves the swimmer be for a while
        pace = 1.8; npcOrbit(tx, ty, tz, 1.5);
        if ((n.arr -= dt) <= 0) { n.hox = tx; n.hoy = ty; n.hoz = tz; n.leg++; n.quiet = 20; npcSet(M_SELF); n.wand = 0; }
        break;
      }
      n.gx = tx; n.gy = ty; n.gz = tz; pace = dist < 5 ? clamp(pv + 0.5, 2.3, 4.5) : 2.3; steady = true;
      if (n.loop <= 0 && !n.dashed) { n.dash = 0.35; n.dashed = 1; }
      if ((n.lookT -= dt) < 0) { n.look = 1.8; n.lookT = npcRnd(4, 7); }
      if (n.look > 0) { n.look -= dt; pace = 0.5; turn = 3; steady = false; npcSide(); }
      if ((dist > 9 && n.t > 3.5) || (n.still > 2.5 && dist > 5 && n.t > 2.5)) { n.wx = n.x; n.wy = n.y; n.wz = n.z; n.from = M_LEAD; n.wp = n.wt = n.look = 0; npcSet(M_WAIT); }
      else if (Math.hypot(tx - n.x, tz - n.z) < 1.5) n.arr = 4.5;
      break; }
    case M_WAIT: { // 等你
      if (n.from === M_PLAY) { // the swimmer swam off: it stays about where it was left, pottering
        potter(0.2, n.wx, n.wz); if ((n.lookT -= dt) < 0) { n.look = 1.5; n.lookT = npcRnd(4, 6); }
        if (n.look > 0) { n.look -= dt; pace = 0.3; npcSide(); } // ...and turning broadside to look after them now and then
        if (dist < 8) { n.look = 0; npcSet(M_NOTICE); npcJolt(); } // they are back: a jolt, and straight over to play again
        else if (n.t > 40) { n.bq = 5; npcSet(M_BORED); }
        break;
      }
      // the swimmer did not follow: it comes back, passes side-on right in front of them, darts off toward the spot again, glides and looks back. Three times at most
      n.wt += dt;
      if (n.wp === 0) { pace = 2.4; steady = true; npcArc(max(2.5, dist - 0.8), 0.5); if (dist < 3.4 || n.wt > 6) { n.wp = 1; n.wt = 0; } }
      else if (n.wp === 1) { pace = n.urge > 1 ? 1.9 : 1.4; npcArc(2.5, 0.5); if (n.wt > (n.urge > 1 ? 1.2 : n.wj)) { n.wp = 2; n.wt = 0; n.dash = 0.45; } }
      else if (n.wp === 2) { n.gx = n.lx; n.gz = n.lz; n.gy = n.wy; pace = 1.7; turn = 5; steady = true; if (n.wt > n.wk) { n.wp = 3; n.wt = 0; } }
      else { pace = 0.3; npcSide(); if (n.wt > 1.5) { n.wp = 0; n.wt = 0; n.urge++; n.wj = npcRnd(1.5, 2.5); n.wk = npcRnd(1.4, 2.2); } } // (no two urgings alike; the last is shorter and brisker)
      if (pv > 1 && dist < 5 && closing > 0.3) { npcSet(M_LEAD); n.dashed = 1; n.lookT = 3; }
      else if (n.urge >= 3) { n.bq = 25; npcSet(M_BORED); }
      break; }
    case M_BORED: { // 垂头: slow and low over the sand, wandering home, pecking as it goes
      const a = Math.atan2(n.hoz - n.z, n.hox - n.x) + 0.45 * Math.sin(n.t * 0.8); pace = 0.5; tilt = -0.3;
      if (Math.hypot(n.hox - n.x, n.hoz - n.z) > 4) { n.gx = n.x + Math.cos(a) * 3; n.gz = n.z + Math.sin(a) * 3; n.gy = floorAt(n.x, n.z) + 0.45; n.wand = 0; } else potter(1);
      peck();
      if (n.t > n.bq && dist < 8 && n.moved > 0.5) { npcSet(M_NOTICE); npcJolt(); } // only when the swimmer comes to it again
      break; }
    case M_AFRAID: // shoots away, glides on, then keeps its distance, side-on, watching
      if (closing > 1.5 && dist < 5 || n.t < 2 && dist < 6.5) { // the burst dies away into a glide, but not while the swimmer is still bearing down on it: then it sprints and jinks
        hunted = closing > 1.5 && dist < 5;
        n.gx = n.x - dx / dist * 4 + n.fx * 3; n.gy = n.y; n.gz = n.z - dz / dist * 4 + n.fz * 3; turn = 8; steady = true;
        pace = hunted ? 5.6 : 1.6 + 3.4 * exp(-n.t * 2.5); if (hunted && n.t > 0.4) bend = 0.45 * Math.sin(n.t * 5); // a weave
      }
      else { pace = dist > 9 ? 1.6 : 0.7; npcArc(clamp(dist, 6.5, 8), 0.6); } // then it keeps its distance in front of the swimmer (never behind them, where they could not see it), broadside, watching
      if ((n.still > 5 && n.t > 2) || n.t > 12) npcSet(M_CURIOUS); else if (n.t > 4 && dist > 7 && rclose < 0.5 && n.met) npcSet(M_PLAY); // it was only in the way: the fright passes quickly
      break;
  }
  // moves that briefly take over
  if (n.pause > 0) { n.pause -= dt; pace = 0.15; }
  if (n.loop > 0) { n.loop -= dt; pace = 1.1; turn = 4.5; steady = true; npcOrbit(n.x - Math.sin(n.yaw) * 0.3 * n.dir, n.y, n.z + Math.cos(n.yaw) * 0.3 * n.dir, 0.3); }
  if (n.dash > 0) { n.dash -= dt; pace = 4.5; }
  if (n.jolt > 0) { n.jolt -= dt; pace = 0; }
  // burst and coast: at an easy pace a fish does not hold one speed, it kicks and glides (each kick a little different)
  n.ph += dt * 6.2832 / n.per; if (n.ph > 6.2832) { n.ph -= 6.2832; n.per = npcRnd(1.2, 2); }
  const kick = max(0, Math.sin(n.ph)), kicking = !steady && pace > 0.2 && pace < 2.5, rising = kicking && Math.cos(n.ph) > 0 && kick > 0;
  if (kicking) pace *= 0.55 + 0.9 * kick * kick; else if (steady && n.dash <= 0) pace *= 1 + (pace > 4 ? 0.12 : 0.08) * Math.sin(F[TIME] * 2.6); // even a steady cruise ripples a little
  // steering: swim forward along the heading and swing it toward the goal. The swing builds up and dies away (no instant turns), and is tied to
  // the speed by a smallest turning circle of about half a body length: a fish cannot pivot on the spot (nearly stopped it still swings slowly with its fins)
  const gx = n.gx - n.x, gz = n.gz - n.z, gd = Math.hypot(gx, gz);
  let da = gd > 0.05 ? Math.atan2(gz, gx) - n.yaw + bend : 0; da -= Math.round(da / 6.2832) * 6.2832;
  const lim = min(turn, max(0.9, n.v / 0.25));
  if (n.snapT > 0) { n.snapT -= dt; n.yaw += n.snapW * dt; n.v = max(n.v, 2.5); } // the startle
  else { n.w += ((n.loop > 0 ? 4.5 * n.dir : clamp(da * 3, -lim, lim)) - n.w) * (1 - exp(-dt * (n.loop > 0 ? 9 : turn > 4 ? 14 : 6))); n.yaw += n.w * dt; }
  // slower in a turn; a quick push on each kick and a long glide after it; gentle changes of speed except in a dash, a jolt or a fright
  const vt = n.jolt > 0 ? 0 : pace / (1 + (n.loop > 0 ? 0 : hunted ? 0.04 : 0.35) * abs(n.w)), ka = 1 - exp(-dt * (n.jolt > 0 ? 6 : rising ? 7 : kicking ? 1.2 : vt < n.v ? 2.2 : pace > 4 ? 8 : 2.6));
  const am = (n.jolt > 0 ? 10 : n.dash > 0 || hunted || (n.mood === M_AFRAID && n.t < 0.5) ? 14 : 6) * dt; n.v += clamp((vt - n.v) * ka, -am, am);
  // up and down by pitching: the nose follows the climb
  const fl = floorAt(n.x, n.z) + 0.4, gy = max(min(n.gy, -1.5), fl), climb = clamp((gy - n.y) * 1.5, -0.5, 0.5) * min(1, n.v + 0.15);
  const pt = clamp(climb / max(n.v, 0.4), -0.6, 0.6) + tilt; n.pit += (pt - n.pit) * (1 - exp(-dt * 4));
  const hx = Math.cos(n.yaw), hz = Math.sin(n.yaw);
  n.x += hx * n.v * dt; n.z += hz * n.v * dt; n.y += climb * dt; if (n.y < fl) n.y = fl;
  const cp = Math.cos(n.pit), o = n.id * 3;
  P[o] = n.x; P[o + 1] = n.y; P[o + 2] = n.z; Hd[o] = hx * cp; Hd[o + 1] = Math.sin(n.pit); Hd[o + 2] = hz * cp;
  BEAT[n.id] = n.jolt > 0 ? 2 : min(2, 0.4 + n.v * 0.4 + (kicking ? kick * 0.5 : 0));
  if (frameN % 10 === 0) devEl.textContent = `好奇小鱼 · 心情：${NPC_MOODS[n.mood]} · 离你 ${dist.toFixed(1)} 米` + (n.urge && n.mood === M_WAIT ? ` · 催了 ${n.urge} 次` : '');
}
if (NPC_ON) window.__npc = { get s() { return { mood: NPC_MOODS[npc.mood], t: +npc.t.toFixed(1), p: [npc.x, npc.y, npc.z].map((v) => +v.toFixed(1)), v: +npc.v.toFixed(2), yaw: +npc.yaw.toFixed(2), log: npc.log.join('>') }; } };
