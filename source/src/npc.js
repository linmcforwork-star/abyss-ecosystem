// ============================================================================
// the curious little fish: the one animal that plays with the swimmer (an NPC, not a background fish)
// ============================================================================
// Sandbox only for now: dev.html?npc or index.html?npc puts it on the open sand of the test tank and the camera in front of it.
// It takes over one clownfish (FROZ = 2: eco.js leaves it alone) and writes its place, heading and tail beat itself.
// Moods and what changes them follow the behaviour sheet in the design doc ("NPC 和细节清单"):
//   自己玩 -> 发现你 -> 好奇 -> 跟你玩 -> 带路 <-> 等你 -> 无聊, and 害怕 when the swimmer charges at it.
// Moves: 一顿 (stops dead, fins spread, three bubbles), 歪头看, 转圈, 亮一下 (a quick spin), 一窜 (a dash, then looks back),
// 缩鳍后退, 垂头. 探头 (peeking from behind coral) needs the reef and comes with step 4 of the sheet.
const NPC_MOODS = ['自己玩', '发现你', '好奇', '跟你玩', '带路', '等你', '无聊', '害怕'];
const M_SELF = 0, M_NOTICE = 1, M_CURIOUS = 2, M_PLAY = 3, M_LEAD = 4, M_WAIT = 5, M_BORED = 6, M_AFRAID = 7;
const npc = { id: -1, mood: M_SELF, t: 0, x: 0, y: 0, z: 0, hx: 0, hy: 0, hz: 1, tx: 0, ty: 0, tz: 0, hox: 0, hoy: 0, hoz: 0, sp: 0,
  jolt: 0, spin: 0, dash: 0, look: 0, ang: 0, urge: 0, met: 0, still: 0, moved: 0, lamp: 0, leg: 0, wand: 0, beat: 0.6, pitch: 0, log: [] };
let npcBubT = 0; // when the jolt's three bubbles (NPCB, main.js) are put away again

function npcInit() {
  for (let i = 0; i < nA; i++) if (SP[i] === 0 && VR[i] === 0 && !FROZ[i]) { npc.id = i; break; }
  if (npc.id < 0) return;
  const x = 3, z = 31, fl = floorAt(x, z);
  FROZ[npc.id] = 2; LEN[npc.id] = 0.42;
  npc.x = npc.hox = x; npc.y = npc.hoy = fl + 1.5; npc.z = npc.hoz = z; npc.tx = x; npc.ty = npc.y; npc.tz = z;
  lookAt(x, fl + 1.7, z + 14, x, fl + 1.5, z);
  devEl.className = 'on';
}
const npcSet = (m) => { if (npc.mood !== m) { npc.mood = m; npc.t = 0; npc.log.push(NPC_MOODS[m]); if (npc.log.length > 40) npc.log.shift(); } };
// 一顿: stop dead, fins spread (a strong beat), three small bubbles from the head
function npcJolt() {
  npc.jolt = 0.45; const t = F[TIME];
  for (let k = 0; k < 3; k++) {
    const o = k * 8, sp = 0.9 + 0.25 * k, ht = 1.1 + 0.2 * k;
    NPCB[o] = npc.x + npc.hx * 0.15 + (k - 1) * 0.07; NPCB[o + 1] = npc.y + 0.12; NPCB[o + 2] = npc.z + npc.hz * 0.15; NPCB[o + 3] = 0.035 - 0.006 * k;
    NPCB[o + 4] = 1 - (t * sp / ht) % 1; NPCB[o + 5] = sp; NPCB[o + 6] = ht; NPCB[o + 7] = 0.05;
  }
  Q.writeBuffer(ibNpcB, 0, NPCB); npcBubT = t + 0.95;
}
function npcStep(dt) {
  if (!NPC_ON) return;
  if (npc.id < 0) { npcInit(); if (npc.id < 0) return; }
  const n = npc, cx = F[CX], cy = F[CY], cz = F[CZ];
  let dx = cx - n.x, dy = cy - n.y, dz = cz - n.z; const dist = Math.hypot(dx, dy, dz) || 1e-3; dx /= dist; dy /= dist; dz /= dist;
  const pv = Math.hypot(svx, svy, svz), closing = -(svx * dx + svy * dy + svz * dz); // how fast the swimmer comes at it
  n.t += dt; n.still = pv < 0.4 ? n.still + dt : 0; n.moved = pv > 1 ? n.moved + dt : 0;
  const lampNow = lamp ? 1 : 0, lampFlip = lampNow !== n.lamp; n.lamp = lampNow;
  if (npcBubT && F[TIME] > npcBubT) { NPCB[3] = NPCB[11] = NPCB[19] = 0; Q.writeBuffer(ibNpcB, 0, NPCB); npcBubT = 0; }
  // where it wants to be (tx ty tz), how fast, and whether it faces the swimmer (face) or where it is going
  let spd = 0.8, face = false, back = false; n.beat = 0.7; n.pitch = 0;
  const charge = closing > 4.4 && dist < 3.2 && n.mood !== M_AFRAID && n.mood !== M_LEAD;
  if (charge) { npcSet(M_AFRAID); npcJolt(); }
  switch (n.mood) {
    case M_SELF: // potters about its home, pecks at the sand now and then
      if ((n.wand -= dt) < 0) { n.wand = 2 + Math.random() * 2.5; const a = Math.random() * 6.283, r = 1 + Math.random() * 3; n.tx = n.hox + Math.cos(a) * r; n.tz = n.hoz + Math.sin(a) * r; n.ty = n.hoy + (Math.random() - 0.6) * 1.2; }
      if (dist < 8) { npcSet(M_NOTICE); npcJolt(); }
      break;
    case M_NOTICE: // 歪头看: whole body toward the swimmer, a small sideways sway, a little nearer and back again
      face = true; spd = 0.5; n.tx = n.x + dx * Math.sin(n.t * 3) * 0.3; n.ty = n.y; n.tz = n.z + dz * Math.sin(n.t * 3) * 0.3;
      if (n.t > (n.met ? 0.6 : 1.8)) npcSet(n.met ? M_PLAY : M_CURIOUS);
      break;
    case M_CURIOUS: { // comes up to 2 m in front of the swimmer and circles there, looking; the lamp fascinates it
      face = true; spd = 1.6; n.ang += dt * 0.7; const r = n.look > 0 ? 1.4 : 2;
      n.tx = cx + F[FX] * 2 + Math.cos(n.ang) * r * 0.6; n.ty = cy + F[FY] * 2 + Math.sin(n.ang * 1.3) * 0.3; n.tz = cz + F[FZ] * 2 + Math.sin(n.ang) * r * 0.6;
      if (lampFlip) { npcJolt(); n.look = 2.5; } n.look -= dt;
      if (n.moved > 0.8 || n.t > 7) { n.met = 1; npcSet(M_PLAY); }
      break; }
    case M_PLAY: { // copies the swimmer: stops when they stop, follows when they swim, circles when happy
      spd = 3.2; n.beat = 1; face = n.still > 0.5; n.ang += dt * (n.still > 0.5 ? 0.4 : 1.8);
      const r = 1.6, side = Math.sin(n.ang) * r, up = Math.cos(n.ang * 0.7) * 0.4;
      n.tx = cx + F[FX] * 2.6 + F[RX] * side; n.ty = cy + F[FY] * 2.6 + up; n.tz = cz + F[FZ] * 2.6 + F[RZ] * side;
      if (dist > 10) npcSet(M_WAIT);
      else if (n.t > 20) { npcSet(M_LEAD); n.spin = 0.5; n.dash = 0; n.urge = 0; }
      break; }
    case M_LEAD: { // 亮一下, 一窜, then off to the next good spot, glancing back every few seconds
      const a = n.leg * 2.4 + 0.6, gx = n.hox + Math.cos(a) * 14, gz = n.hoz + Math.sin(a) * 14, gy = floorAt(gx, gz) + 1.6;
      n.tx = gx; n.ty = gy; n.tz = gz; spd = 2.4; n.beat = 1.1;
      if (n.t > 0.5 && n.t - dt <= 0.5) n.dash = 0.4;
      if (n.t % 3.2 > 2.6) { face = true; spd = 0.3; }
      if (dist > 7) npcSet(M_WAIT);
      else if (Math.hypot(gx - n.x, gy - n.y, gz - n.z) < 1.5) { n.hox = gx; n.hoy = gy; n.hoz = gz; n.leg++; n.spin = 1.2; npcSet(M_SELF); n.wand = 3; }
      break; }
    case M_WAIT: // stops ahead, looks back, comes back a little and dashes again; three urgings at most
      face = true; spd = 1.2; n.tx = n.x; n.ty = n.y; n.tz = n.z;
      if (n.t > 3) { n.t = 0; n.urge++; n.tx = n.x + dx * 1.5; n.tz = n.z + dz * 1.5; n.dash = -0.4; }
      if (dist < 5) npcSet(n.urge ? M_LEAD : M_PLAY);
      else if (n.urge >= 3) npcSet(M_BORED);
      break;
    case M_BORED: // 垂头: slow, nose down, back toward home
      spd = 0.5; n.beat = 0.35; n.pitch = -0.45; n.tx = n.hox; n.ty = n.hoy - 0.6; n.tz = n.hoz;
      if (n.t > 15 && dist < 8) { npcSet(M_NOTICE); npcJolt(); }
      break;
    case M_AFRAID: // 缩鳍后退: fins tucked (a weak beat), backs off facing the swimmer
      face = true; back = true; spd = dist < 6 ? 2.6 : 0.2; n.beat = 0.25; n.tx = n.x - dx * 2; n.ty = n.y; n.tz = n.z - dz * 2;
      if (n.still > 5 || (n.t > 3 && pv < 1 && dist > 6)) npcSet(M_CURIOUS);
      break;
  }
  // moves that briefly take over
  if (n.jolt > 0) { n.jolt -= dt; spd = 0; n.beat = 2; face = true; }
  if (n.dash > 0) { n.dash -= dt; spd = 6; n.beat = 2; } else if (n.dash < 0) { n.dash += dt; if (n.dash > -0.02) n.dash = 0.35; }
  // swim toward the target, eased; never into the floor
  let vx = n.tx - n.x, vy = n.ty - n.y, vz = n.tz - n.z; const vd = Math.hypot(vx, vy, vz);
  const want = min(spd, vd * 2.5), k = 1 - exp(-dt * 5); n.sp += (want - n.sp) * k;
  if (vd > 1e-3) { const s = n.sp * dt / vd; n.x += vx * s; n.y += vy * s; n.z += vz * s; }
  const fl = floorAt(n.x, n.z) + 0.35; if (n.y < fl) n.y = fl; if (n.y > -1.5) n.y = -1.5;
  // heading: toward the swimmer, or along the way it swims; turns quickly but not instantly
  let fx = face ? dx : vd > 0.05 ? vx / vd : n.hx, fy = face ? dy * 0.6 : vd > 0.05 ? vy / vd * 0.6 : 0, fz = face ? dz : vd > 0.05 ? vz / vd : n.hz;
  if (back && !face) { fx = -fx; fz = -fz; }
  fy += n.pitch;
  if (n.spin > 0) { n.spin -= dt; const a = n.spin * 12.6, c = Math.cos(a), s = Math.sin(a), ox = fx; fx = ox * c - fz * s; fz = ox * s + fz * c; n.beat = 1.6; }
  const kt = n.spin > 0 ? 1 : 1 - exp(-dt * 7); n.hx += (fx - n.hx) * kt; n.hy += (fy - n.hy) * kt; n.hz += (fz - n.hz) * kt;
  const hl = Math.hypot(n.hx, n.hy, n.hz) || 1; n.hx /= hl; n.hy /= hl; n.hz /= hl;
  const o = n.id * 3; P[o] = n.x; P[o + 1] = n.y; P[o + 2] = n.z; Hd[o] = n.hx; Hd[o + 1] = n.hy; Hd[o + 2] = n.hz; BEAT[n.id] = n.beat;
  if (frameN % 10 === 0) devEl.textContent = `好奇小鱼 · 心情：${NPC_MOODS[n.mood]} · 离你 ${dist.toFixed(1)} 米` + (n.urge && n.mood === M_WAIT ? ` · 催了 ${n.urge} 次` : '');
}
if (NPC_ON) window.__npc = { get s() { return { mood: NPC_MOODS[npc.mood], t: +npc.t.toFixed(1), p: [npc.x, npc.y, npc.z].map((v) => +v.toFixed(1)), log: npc.log.join('>') }; } };
