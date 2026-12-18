(() => {
'use strict';

const SCRIPT_BASE = (() => {
  const src = typeof document !== 'undefined' ? document.currentScript?.src : '';
  if (src) return new URL('./', src).href;
  const base = typeof location !== 'undefined' && location.href ? location.href : 'http://localhost/';
  return new URL('./assets/', base).href;
})();

const MIN_INTERVAL = 60_000 / 300;
const MAX_INTERVAL = 60_000 / 45;
const TEMPO_HISTORY = 7;
const DOUBLE_TAP_MS = 320;
const HINT_KEY = 'mygo.wotagei.bpm-hint-seen';
const BODY_SCALE = .59;
const DEPTH = [0, 0, -.08, -.115, -.16, -.215, .025, .025, -.075, -.075, 0, 0];
const CALL_FLIGHT_BEATS = .8;
const CALL_LANDING_MS = 125;
const RETRACTED_ARMS = [.43, -.59, -.18, .27, -.72, -.36];
const CALL_POSES = {
  'call-offbeat-strike': {
    label: '里打', category: 'call',
    repeatBeats: 2, reachBeat: .36, retractBeat: .55, restBeat: .93, returnMs: 165,
    ready: RETRACTED_ARMS, strike: [.38, -1.05, -.36, .33, -1.26, -.76],
  },
  'call-offbeat-hop': {
    label: '里跳', category: 'call', jump: true,
    repeatBeats: 2, reachBeat: .34, retractBeat: .65, restBeat: .95, returnMs: 165,
    ready: RETRACTED_ARMS, strike: [.35, -1.28, -.21, .32, -1.64, -.50],
  },
  'call-quick-swing': {
    label: '快挥', category: 'call',
    repeatBeats: 1, reachBeat: .19, retractBeat: .25, restBeat: .54, returnMs: 125,
    ready: [.42, -.76, -.19, .33, -1.07, -.38], strike: [.38, -.93, -.38, .34, -1.17, -.76],
  },
};

const toggle = document.querySelector('#wotageiToggle');
const actions = document.querySelector('#wotageiActions');
const more = document.querySelector('#wotageiMore');
const stopBtn = document.querySelector('#wotageiStop');
const extras = document.querySelector('#wotageiExtras');
const oad = document.querySelector('#wotageiOad');
const hint = document.querySelector('#wotageiBpmHint');
const tempo = document.querySelector('#wotageiTempo');
const beats = document.querySelector('#wotageiBeats');
const status = document.querySelector('#wotageiStatus');
const OAD_IDS = ['extra-oad-l1', 'extra-oad-r1', 'extra-oad-l2', 'extra-oad-r2'];
const CORE_IDS = new Set(['raisnake', 'longmao', 'muramasa', 'romance', ...OAD_IDS]);
const GRAB_ID = 'extra-抢不到包';
const names = {
  raisnake: '雷蛇',
  longmao: '龙茅',
  muramasa: '村正',
  romance: '罗曼斯',
  'extra-oad-l1': 'OAD 左',
  'extra-oad-r1': 'OAD 右',
  'extra-oad-l2': 'OAD 左',
  'extra-oad-r2': 'OAD 右',
  'extra-禅蛇': '禅蛇',
  'extra-黑白双翼': '黑白双翼',
  'extra-阿里十字': '阿里十字',
  'extra-天照': '天照',
  'extra-印度舞': '印度舞',
  'extra-村正改': '村正改',
  'extra-领家大明神召唤仪式': '领家大明神召唤仪式',
  'extra-滋贺蛇': '滋贺蛇',
  'extra-六甲颪': '六甲颪',
  'extra-关西式八尺镜': '关西式八尺镜',
  'extra-村正式诸刃': '村正式诸刃',
  'extra-诸刃之剑': '诸刃之剑',
  'extra-诸刃之双剑': '诸刃之双剑',
  'extra-诸刃之龙枪': '诸刃之龙枪',
  'extra-诸刃罗曼斯': '诸刃罗曼斯',
  'extra-近藤天音蛇': '近藤天音蛇',
  'extra-魔境之舞': '魔境之舞',
  'extra-抢不到包': '草拟马我抢不到包',
};
let poses;
let loading;
let loadFailed = false;
let requested;
let active;
let queued;
let elapsedBeats = 0;
let lastUpdate = 0;
let lastTap;
let lastTechniqueTap = { id: null, at: 0 };
const tempoInput = document.getElementById('bpm');
const stageTempo = window.mygoStageTempo ?? {
  read: () => Number(tempoInput?.value) || 140,
  setFromBeat(value) {
    const next = Math.max(Number(tempoInput?.min ?? 80), Math.min(Number(tempoInput?.max ?? 220), Math.round(value)));
    if (tempoInput) {
      tempoInput.value = String(next);
      tempoInput.dispatchEvent(new Event('input', { bubbles: true }));
    } else {
      adoptTempo(next, performance.now());
    }
    updateActions();
  },
};
let bpm = stageTempo.read();
let tempoEntered = false;
let hintSeen = false;
try { hintSeen = localStorage.getItem(HINT_KEY) === '1'; } catch {}
const intervals = [];

function adoptTempo(next, now) {
  if (bpm === next) return;
  advance(now);
  bpm = next;
  if (active?.category === 'call') {
    if (active.releasedAfter != null) return;
    // Preserve progress through the repeat interval when the tempo changes.
    active.pressedAt = now - (now - active.pressedAt) * active.bpm / next;
    active.bpm = next;
  }
  if (active) publishMotion(now);
}

tempoInput?.addEventListener('input', () => {
  adoptTempo(Number(tempoInput.value) || bpm, performance.now());
  updateActions();
});

function name(id) {
  const motion = (poses ?? CALL_POSES)[id];
  return names[id] ?? motion?.label ?? id;
}

function catalog() {
  return Object.entries(poses ?? CALL_POSES)
    .filter(([id]) => !OAD_IDS.includes(id))
    .map(([id, motion]) => ({
      id, label: name(id), zh: name(id), category: motion.category ?? 'wotagei', hold: motion.category === 'call',
    }));
}

function setStatus(message) {
  if (status.value !== message) status.value = message;
}

function updateActions() {
  const playingTechnique = active && active.category !== 'call';
  for (const button of actions.querySelectorAll('[data-technique]')) {
    const id = button.dataset.technique;
    button.textContent = name(id);
    button.setAttribute('aria-pressed', String(active?.id === id));
    button.classList.toggle('queued', queued === id);
  }
  toggle.textContent = '地下艺';
  actions.setAttribute('aria-label', toggle.textContent);
  const extraLabel = '更多地下艺';
  more.setAttribute('aria-label', extraLabel);
  more.title = extraLabel;
  extras.setAttribute('aria-label', extraLabel);
  const hintText = '跟着节拍点 BPM 按钮（至少三下）测速，或按住左右滑动直接调速。';
  if (hint.textContent !== hintText) hint.textContent = hintText;
  tempo.title = '点按打拍测 BPM，按住左右滑动调速';
  tempo.textContent = bpm + ' BPM';
  beats.value = active?.beats ? active.beats + ' 拍' : '— 拍';
  beats.setAttribute('aria-label', '当前技拍数');
  if (oad) {
    oad.disabled = !OAD_IDS.every(id => poses?.[id]);
    oad.setAttribute('aria-pressed', String(OAD_IDS.includes(active?.id)));
  }
  if (stopBtn) {
    stopBtn.hidden = !(playingTechnique || queued || requested);
    stopBtn.textContent = '停止';
    stopBtn.title = '停止当前地下艺';
  }
  if (loadFailed) setStatus('动作加载失败，重新打开可重试');
  else if (requested) setStatus('加载中');
  else if (queued) setStatus('接 ' + name(queued));
  else if (playingTechnique) setStatus('正在打 ' + name(active.id));
  else setStatus('');
}

function broadcast(kind, data) {
  try { window.__emitAct?.(kind, data); } catch {}
}

function start(id) {
  if (!poses?.[id]) return;
  active = { id, ...poses[id] };
  if (!circleEnabled) broadcast('wot', { i: id, b: active.beats, v: bpm });
  if (!tempoEntered && !hintSeen) {
    hintSeen = true;
    try { localStorage.setItem(HINT_KEY, '1'); } catch {}
    hint.hidden = false;
    setTimeout(() => { hint.hidden = true; }, 6500);
  }
}

function advance(now) {
  if (!active || now <= lastUpdate) return;
  if (active.category === 'call') {
    if (active.releasedAfter == null || now - active.pressedAt < active.releasedAfter + active.returnMs) return;
    elapsedBeats = 0;
  } else {
    elapsedBeats += (now - lastUpdate) * bpm / 60_000;
    lastUpdate = now;
    if (elapsedBeats < active.beats) return;
    elapsedBeats -= active.beats;
  }
  lastUpdate = now;
  active = undefined;
  if (!circleEnabled) broadcast('wote', {});
  if (queued) {
    start(queued);
    queued = undefined;
    if (elapsedBeats >= active.beats) active = undefined;
  }
  publishMotion();
  updateActions();
}

function loadTechniqueBundle(key, path) {
  const existing = window.__WOTAGEI_POSES__?.[key];
  if (existing?.techniques) return Promise.resolve(existing.techniques);
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = new URL(path, SCRIPT_BASE).href;
    script.async = true;
    script.onload = () => {
      const data = window.__WOTAGEI_POSES__?.[key];
      if (data?.techniques) resolve(data.techniques);
      else {
        script.remove?.();
        reject(new Error('Missing pose bundle: ' + key));
      }
    };
    script.onerror = () => {
      script.remove?.();
      reject(new Error('Failed to load ' + path));
    };
    (document.head || document.documentElement).appendChild(script);
  });
}

function addExtraButtons(motions) {
  extras.textContent = '';
  for (const [id, motion] of Object.entries(motions)) {
    if (CORE_IDS.has(id) || motion.category === 'call') continue;
    const button = document.createElement('button');
    button.className = 'b';
    button.type = 'button';
    button.dataset.technique = id;
    button.textContent = name(id) || motion.label;
    extras.append(button);
  }
  more.hidden = !extras.childElementCount;
}

function showExtras(open) {
  extras.hidden = !open;
  more.setAttribute('aria-expanded', String(open));
}

async function loadPoses() {
  try {
    const [core, extra] = await Promise.all([
      loadTechniqueBundle('public', './wotagei-public-poses.js'),
      loadTechniqueBundle('extra', './wotagei-extra-poses.js?v=3').catch(error => {
        console.warn('Extra wotagei motion:', error);
        return {};
      }),
    ]);
    poses = { ...core, ...extra, ...CALL_POSES };
    addExtraButtons(poses);
    for (const [id, motion] of Object.entries(poses)) {
      if (motion.category === 'call') continue;
      motion.turns = id === 'extra-印度舞';
      if (!motion.reviewed) motion.frames = cleanTracking(motion.frames, motion.turns);
    }
    const id = requested;
    requested = undefined;
    if (queued && !Object.hasOwn(poses, queued)) queued = undefined;
    if (id && Object.hasOwn(poses, id)) selectTechnique(id);
  } catch (error) {
    requested = undefined;
    queued = undefined;
    loadFailed = true;
    console.error('Wotagei motion:', error);
  } finally {
    loading = undefined;
    updateActions();
    if (poses) window.dispatchEvent?.(new Event('mygo:techniquesloaded'));
  }
}

function ensurePoses() {
  if (poses || loading) return;
  loadFailed = false;
  loading = loadPoses();
  updateActions();
}

// Double tap: cut the current technique and start the new one right away.
function interruptTechnique(id) {
  if (!poses) {
    requested = id;
    queued = undefined;
    ensurePoses();
    updateActions();
    return;
  }
  const now = performance.now();
  elapsedBeats = 0;
  lastUpdate = now;
  queued = undefined;
  start(id);
  publishMotion();
  updateActions();
}

function selectTechnique(id) {
  if (!poses) {
    if (requested) queued = id;
    else requested = id;
    ensurePoses();
  } else {
    const now = performance.now();
    advance(now);
    if (active) {
      queued = id;
    } else {
      elapsedBeats = 0;
      lastUpdate = now;
      start(id);
    }
    publishMotion();
  }
  updateActions();
}

function acceptTap(now) {
  const interval = now - (lastTap ?? -Infinity);
  if (interval < MIN_INTERVAL) return;
  advance(now);
  lastTap = now;
  if (interval > MAX_INTERVAL) {
    intervals.length = 0;
  } else {
    intervals.push(interval);
    if (intervals.length > TEMPO_HISTORY) intervals.shift();
    if (intervals.length >= 2) {
      const sorted = [...intervals].sort((a, b) => a - b);
      const period = (sorted[Math.floor(sorted.length / 2)] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2;
      tempoEntered = true;
      hint.hidden = true;
      stageTempo.setFromBeat(60_000 / period);
    }
  }
  updateActions();
}

function midpoint(a, b) {
  return a.map((value, axis) => (value + b[axis]) * .5);
}

const distance = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const bilateral = [[0,1], [6,7], [2,3], [4,5], [8,9], [10,11]];

// Use both neighbors to identify isolated association errors and point spikes.
// When the two sides are genuinely crossing, the matched neighbors disagree,
// so their geometry cannot justify relabeling the current frame.
function cleanTracking(frames, turns = false) {
  const clean = frames.map(frame => [...frame]);
  const protectedFrames = frames.map((_, i) => turns && [i - 1, i, i + 1].some(index =>
    index >= 0 && index < frames.length && turnAngle(frames, index) > .35));
  for (let i = 1; i < frames.length - 1; i++) {
    if (protectedFrames[i]) continue;
    const before = frames[i - 1], current = frames[i], after = frames[i + 1];
    for (const [left, right] of bilateral) {
      if (distance(before[left], after[left]) > .26 || distance(before[right], after[right]) > .26) continue;
      const direct = distance(current[left], midpoint(before[left], after[left])) +
        distance(current[right], midpoint(before[right], after[right]));
      const swapped = distance(current[right], midpoint(before[left], after[left])) +
        distance(current[left], midpoint(before[right], after[right]));
      if (direct > .48 && swapped < .24 && swapped < direct * .48) {
        clean[i][left] = current[right];
        clean[i][right] = current[left];
      }
    }
  }
  return clean.map((frame, i) => {
    if (i === 0 || i === clean.length - 1 || protectedFrames[i]) return frame;
    const before = clean[i - 1], after = clean[i + 1];
    return frame.map((point, joint) => {
      const adjacent = distance(before[joint], after[joint]);
      const expected = midpoint(before[joint], after[joint]);
      const gap = distance(point, expected);
      const threshold = joint < 6 ? .50 : .34;
      const other = joint ^ 1;
      const coherent = distance(frame[other], midpoint(before[other], after[other])) < threshold;
      return coherent && adjacent < .24 && gap > threshold && gap > adjacent * 2.5 ? expected : point;
    });
  });
}

function turnAngle(frames, frame) {
  const aperture = (index) => {
    const joints = frames[Math.min(frames.length - 1, Math.max(0, index))];
    return (joints[0][0] - joints[1][0]) * .65 + (joints[6][0] - joints[7][0]) * .35;
  };
  const index = Math.floor(frame);
  const weight = frame - index;
  const facing = offset => (aperture(offset - 1) + 2 * aperture(offset) + aperture(offset + 1)) / 4;
  const width = facing(index) * (1 - weight) + facing(index + 1) * weight;
  return Math.acos(Math.max(-1, Math.min(1, width / .32)));
}

// Resolve the anchor before the seated avatar is rotated around its circle position.
function projectPose(points2d, x, elevation, z, root, yaw = 0) {
  const heel = Math.max(points2d[10][1], points2d[11][1]);
  const rootX = root === 'feet' ? (points2d[10][0] + points2d[11][0]) * .5 : 0;
  const cosYaw = Math.cos(yaw), sinYaw = Math.sin(yaw);
  const points = points2d.map(([px, py, pz], joint) => [
    x - (px - rootX) * BODY_SCALE,
    elevation + .05 + (heel - py) * BODY_SCALE,
    z + (pz === undefined
      ? DEPTH[joint] * cosYaw + (joint % 2 ? -.12 : .12) * sinYaw
      : pz * BODY_SCALE),
  ]);
  return { points, hip: midpoint(points[6], points[7]), chest: midpoint(points[0], points[1]), yaw, spatial: points2d[0].length === 3 };
}

function techniquePose(motion, elapsed, x, elevation, z, turns = motion.turns) {
  const { frames, beats, root } = motion;
  const frame = elapsed / beats * (frames.length - 1);
  const floor = Math.floor(frame), ceil = Math.ceil(frame);
  const first = frames[floor], next = frames[ceil];
  const weight = frame % 1;
  const points = first.map((point, joint) =>
    point.map((v, axis) => v + (next[joint][axis] - v) * weight));
  const yaw = turns ? turnAngle(frames, frame) : 0;
  return projectPose(points, x, elevation, z, root, yaw);
}

function callPose(motion, elapsed, releasedAfter, tempo, x, elevation, z) {
  const heldFor = Math.min(elapsed, releasedAfter ?? elapsed);
  const returnFor = releasedAfter == null ? 0 : Math.max(0, elapsed - releasedAfter);
  const beatMs = 60_000 / tempo;
  const phase = (heldFor / beatMs) % motion.repeatBeats;
  const retract = smooth((phase - motion.retractBeat) / (motion.restBeat - motion.retractBeat));
  const reach = smooth(phase / motion.reachBeat) * (1 - retract) * (1 - smooth(returnFor / motion.returnMs));
  const [elbowX, elbowY, elbowZ, wristX, wristY, wristZ] =
    motion.ready.map((value, axis) => value + (motion.strike[axis] - value) * reach);
  // Match the normal avatar's standing hip and chest, with the feet anchored.
  const armOffset = -.663;
  const points = [
    [.32, -1.613, 0], [-.32, -1.613, 0],
    [elbowX, elbowY + armOffset, elbowZ], [-elbowX, elbowY + armOffset, elbowZ],
    [wristX, wristY + armOffset, wristZ], [-wristX, wristY + armOffset, wristZ],
    [.21, -.63, 0], [-.21, -.63, 0],
    [.20, .26, 0], [-.20, .26, 0],
    [.23, 1.15, .02], [-.23, 1.15, .02],
  ];
  let lift = 0;
  if (motion.jump && phase < CALL_FLIGHT_BEATS) {
    const flight = phase / CALL_FLIGHT_BEATS;
    const remaining = (CALL_FLIGHT_BEATS - phase) * beatMs;
    const landingTime = Math.min(CALL_LANDING_MS, remaining * .75);
    const landing = clamp01(returnFor / landingTime);
    lift = 1.44 * flight * (1 - flight) * (1 - landing * landing);
  }
  return projectPose(points, x, elevation + lift, z);
}

function pose(now, x, elevation, z) {
  advance(now);
  if (active?.category === 'call') {
    return callPose(active, Math.max(0, now - active.pressedAt), active.releasedAfter, active.bpm, x, elevation, z);
  }
  return active ? techniquePose(active, elapsedBeats, x, elevation, z) : null;
}

function pressTechnique(id) {
  if (!Object.hasOwn(CALL_POSES, id) || (active?.id === id && active.releasedAfter == null)) return false;
  const now = performance.now();
  active = { id, ...CALL_POSES[id], pressedAt: now, bpm };
  requested = undefined;
  queued = undefined;
  elapsedBeats = 0;
  lastUpdate = now;
  lastTechniqueTap = { id: null, at: 0 };
  publishMotion(now);
  updateActions();
  return true;
}

function releaseTechnique(id) {
  if (active?.category !== 'call' || active.id !== id || active.releasedAfter != null) return false;
  const now = performance.now();
  active.releasedAfter = Math.max(0, now - active.pressedAt);
  publishMotion(now);
  updateActions();
  return true;
}

function triggerTechnique(id) {
  if (Object.hasOwn(CALL_POSES, id)) {
    if (!pressTechnique(id)) return false;
    const pressed = active;
    setTimeout(() => { if (active === pressed) releaseTechnique(id); }, 180);
    return true;
  }
  if (typeof id !== 'string' || !id || (poses && !Object.hasOwn(poses, id))) return false;
  if (id === GRAB_ID) {
    lastTechniqueTap = { id: null, at: 0 };
    if (active && active.id !== id) interruptTechnique(id);
    else selectTechnique(id);
    return true;
  }
  const now = performance.now();
  if (lastTechniqueTap.id === id && now - lastTechniqueTap.at < DOUBLE_TAP_MS) {
    lastTechniqueTap.at = 0;
    interruptTechnique(id);
  } else {
    lastTechniqueTap = { id, at: now };
    selectTechnique(id);
  }
  return true;
}

actions.addEventListener('click', event => {
  const button = event.target.closest('[data-technique]');
  if (button) triggerTechnique(button.dataset.technique);
});

function releaseCallOnBlur() {
  if (active?.category === 'call') releaseTechnique(active.id);
}
window.addEventListener('blur', releaseCallOnBlur);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) releaseCallOnBlur();
});

function stopTechnique() {
  const had = !!(active || queued || requested);
  active = undefined;
  queued = undefined;
  requested = undefined;
  elapsedBeats = 0;
  lastUpdate = performance.now();
  lastTechniqueTap = { id: null, at: 0 };
  if (had) {
    if (!circleEnabled) broadcast('wote', {});
    publishMotion();
  }
  updateActions();
}

more.addEventListener('click', () => showExtras(extras.hidden));
stopBtn?.addEventListener('click', stopTechnique);
let oadSlice = 0;
oad?.addEventListener('click', () => {
  const id = OAD_IDS[oadSlice];
  oadSlice = (oadSlice + 1) % OAD_IDS.length;
  lastTechniqueTap = { id: null, at: 0 };
  if (active && !OAD_IDS.includes(active.id)) interruptTechnique(id);
  else selectTechnique(id);
});
toggle.addEventListener('click', () => {
  actions.hidden = !actions.hidden;
  toggle.setAttribute('aria-expanded', String(!actions.hidden));
  if (actions.hidden) showExtras(false);
  else ensurePoses();
});
// Tap the BPM label to measure by hand; press and drag sideways to adjust it.
let tempoDrag = null;
function setTempoValue(value) {
  const next = Math.max(80, Math.min(220, Math.round(value)));
  tempoEntered = true;
  stageTempo.setFromBeat(next);
  adoptTempo(next, performance.now());
  hint.hidden = true;
  updateActions();
}
tempo.addEventListener('pointerdown', event => {
  event.preventDefault();
  tempo.setPointerCapture?.(event.pointerId);
  tempoDrag = { x: event.clientX, base: bpm, moved: false, id: event.pointerId };
});
tempo.addEventListener('pointermove', event => {
  if (!tempoDrag || event.pointerId !== tempoDrag.id) return;
  const dx = event.clientX - tempoDrag.x;
  if (!tempoDrag.moved && Math.abs(dx) < 6) return;
  tempoDrag.moved = true;
  setTempoValue(tempoDrag.base + dx / 3);
});
tempo.addEventListener('pointerup', event => {
  if (!tempoDrag || event.pointerId !== tempoDrag.id) return;
  const moved = tempoDrag.moved;
  tempoDrag = null;
  if (moved) return;
  acceptTap(performance.now());
});
tempo.addEventListener('pointercancel', () => { tempoDrag = null; });
window.addEventListener('mygo:stage-tempo', ({detail}) => {
  adoptTempo(detail.value, detail.now);
  tempoEntered = true;
  hint.hidden = true;
  if (detail.source !== 'beat') {
    lastTap = undefined;
    intervals.length = 0;
  }
  updateActions();
});

// Each transition carries a wall-clock phase and the queued technique, so a
// room snapshot can start rendering without having seen the original event.
const remoteTechniques = new Map();
let localMotion = null;
let motionVersion = 0;

function publishMotion(phaseTime = performance.now()) {
  const now = Date.now();
  const call = active?.category === 'call' ? active : null;
  localMotion = { at: motionVersion = Math.max(motionVersion + 1, now),
    id: active?.id || null,
    start: now - (call ? Math.max(0, phaseTime - call.pressedAt) : elapsedBeats * 60_000 / bpm),
    bpm: call?.bpm ?? bpm,
    ...(call?.releasedAfter != null ? { releasedAfter: call.releasedAfter } : {}),
    next: active ? queued : undefined,
    circleId: roomRound?.owner === selfPid() ? roomRound.id : undefined };
  window.dispatchEvent?.(new Event('mygo:motionchange'));
  if (!circleEnabled) return;
  if (window.__inRoom?.()) broadcast('wmotion', { motion: localMotion });
  acceptCircleMotion(selfPid(), localMotion);
  window.__syncPres?.();
}

function rememberMotion(pid, motion, sourceAt = motion?.at) {
  if (!motion || !Number.isFinite(motion.at) || !Number.isFinite(motion.start)
    || !(motion.bpm >= 45 && motion.bpm <= 300)) return;
  const previous = remoteTechniques.get(pid);
  if (previous && !previous.motion.legacy && previous.sourceAt >= sourceAt) return;
  remoteTechniques.set(pid, { motion, sourceAt });
  acceptCircleMotion(pid, motion);
}

function peerAct(pid, kind, act) {
  if (kind === 'wmotion') {
    const motion = act.motion;
    const serverNow = act.snow;
    if (motion && Number.isFinite(serverNow) && Number.isFinite(motion.at)) {
      const skew = serverNow - Date.now();
      rememberMotion(pid, { ...motion, at: motion.at - skew, start: motion.start - skew },
        Number.isFinite(act.sourceAt) ? act.sourceAt : motion.at - skew);
    } else if (motion) {
      rememberMotion(pid, motion);
    }
  }
  else if (kind === 'wot' && !remoteTechniques.has(pid)) {
    const now = Date.now();
    rememberMotion(pid, { id: act.i, at: now, start: now, bpm: act.v || bpm, legacy: true });
  } else if (kind === 'wote' && remoteTechniques.get(pid)?.motion.legacy) remoteTechniques.delete(pid);
  else if (kind === 'cstate' && serverAuthority) {
    if (pid === 'server') applyRound(act.round, { fromServer: true, serverNow: act.now });
  } else if (kind === 'cdeny' && serverAuthority) {
    if (pid === 'server') rejectCircleIntent(act.request, act.reason);
  }
  else if (!circleEnabled) return;
  else if (kind === 'cstate' && roomOnline.has(pid) && pid === roomPlayers[0] && act.round?.by === pid) applyRound(act.round);
  else if (kind === 'creq' && roomOnline.has(pid)) broadcast('crecover', { to: pid, round: roomRound });
  else if (kind === 'crecover' && act.to === selfPid() && roomOnline.has(pid)) {
    applyRound(act.round);
    if (recoveringRoom) {
      recoveringRoom = false;
      flushCircleIntent();
    }
  }
  else if (kind === 'cintent' && !serverAuthority && isAuthority()) reduceCircle(pid, act);
}

function motionFrame(state, now) {
  let motion = CALL_POSES[state?.id] ?? poses?.[state?.id];
  if (!motion) return null;
  let elapsed = Math.max(0, now - state.start);
  if (motion.category === 'call') {
    const releasedAfter = state.releasedAfter;
    return releasedAfter == null || elapsed < releasedAfter + motion.returnMs
      ? { motion, elapsed, releasedAfter, tempo: state.bpm } : null;
  }
  elapsed *= state.bpm / 60_000;
  if (elapsed >= motion.beats) {
    elapsed -= motion.beats;
    motion = poses[state.next];
  }
  return motion && elapsed < motion.beats ? { motion, elapsed } : null;
}

function peerPose(pid, x, elevation, z) {
  const playing = motionFrame(remoteTechniques.get(pid)?.motion, Date.now());
  if (playing?.motion.category === 'call') {
    return callPose(playing.motion, playing.elapsed, playing.releasedAfter, playing.tempo, x, elevation, z);
  }
  return playing ? techniquePose(playing.motion, playing.elapsed, x, elevation, z) : null;
}

// ---------------------------------------------------------------------------
// 开圈 (localhost only): a room-wide session with opt-in members. The opener
// decides which technique the NPCs perform; members stand on the ring and
// non-members keep their normal seat.
// ---------------------------------------------------------------------------
const circleEnabled = true;
const circleButton = circleEnabled ? document.createElement('button') : null;
const dissolveButton = circleEnabled ? document.createElement('button') : null;
const wallButton = circleEnabled ? document.createElement('button') : null;
if (circleButton) {
  circleButton.id = 'wotageiCircle';
  circleButton.type = 'button';
  circleButton.setAttribute('aria-pressed', 'false');
  circleButton.title = '开圈：点一下开圈/加人，长按退出';
  circleButton.textContent = '开圈';
  (oad || toggle).insertAdjacentElement('afterend', circleButton);
  dissolveButton.type = 'button';
  dissolveButton.id = 'wotageiDissolve';
  dissolveButton.textContent = '解散';
  dissolveButton.hidden = true;
  dissolveButton.addEventListener('click', () => {
    if (window.__inRoom?.()) sendCircle('dissolve');
    else closeCircle();
  });
  circleButton.insertAdjacentElement('afterend', dissolveButton);
  // 死墙：只有开圈后才显示；点一下开始冲，再点一下举 X 散开（3 秒）
  wallButton.type = 'button';
  wallButton.id = 'wotageiWall';
  wallButton.textContent = '死墙';
  wallButton.title = '死墙：点一下开始撞，再点一下举 X 散开';
  wallButton.hidden = true;
  wallButton.addEventListener('click', toggleDeathwall);
  dissolveButton.insertAdjacentElement('afterend', wallButton);
}

const NEUTRAL_POSE = [
  [-.22, -.95], [.22, -.95], [-.36, -.55], [.36, -.55], [-.42, -.18], [.42, -.18],
  [-.1, 0], [.1, 0], [-.12, .55], [.12, .55], [-.14, 1.15], [.14, 1.15],
];
const CIRCLE_MAX = 19;
const circle = {
  on: false, npcs: [], radius: 1.8, center: { x: 0, z: 2.6 },
  seats: new Map(), swayActors: new Map(), swayApproach: new Map(), seatedCount: 0,
};

const wallMove = () => window.CrowdMoves?.deathwall;
let soloWall = null;
let renderedWallId;
let relayWallConsent = false;
const wallStarts = new Map();
let wallSlots;

function currentWall() {
  return window.__inRoom?.() ? roomRound?.wall : soloWall;
}

function deathwallPhase(wall, now = Date.now()) {
  if (!wall) return 'idle';
  if (wall.stopAt == null) return 'running';
  return now < wall.stopAt + (wall.scatterMs ?? 3000) ? 'scattering' : 'idle';
}

function deathwallRunning() { return deathwallPhase(currentWall()) !== 'idle'; }

function seatedWallMembers(round) {
  return round.members.filter(pid => !round.walking?.includes(pid));
}

function wallScatterMs(round, now) {
  const size = seatedWallMembers(round).length + round.spawns.filter(at => at <= now).length;
  return wallMove().scatterDuration(ringRadius(size));
}

function wallParticipating(pid = selfPid()) {
  const wall = currentWall();
  return deathwallPhase(wall) !== 'idle' && !!wall.members?.some(m => m.pid === pid && m.leftAt == null);
}

function wallControlsAvailable() { return !window.__inRoom?.() || relayWallConsent; }

function wallOp() {
  const pid = selfPid();
  if (!wallControlsAvailable() || !session.active || !session.members.has(pid) || !wallMove() || roomRound?.walking?.includes(pid)) return null;
  const phase = deathwallPhase(currentWall());
  if (session.initiator === pid) return phase === 'idle' ? 'wallStart' : phase === 'running' ? 'wallStop' : null;
  if (wallParticipating(pid)) return 'wallLeave';
  return phase === 'running' ? 'wallJoin' : null;
}

function changeWall(round, pid, op, request, target, now = Date.now()) {
  const wall = round.wall;
  const phase = deathwallPhase(wall, now);
  if (op === 'wallStart') {
    if (phase !== 'idle' || round.owner !== pid || round.count + seatedWallMembers(round).length < 2) return wall;
    return { id: request, at: now, members: [{ pid, at: now, slotAt: now, leftAt: null, returnMs: null }],
      stopAt: null, scatterMs: null };
  }
  if (phase === 'idle' || wall.id !== target) return wall;
  if (op === 'wallStop') {
    return phase === 'running' && round.owner === pid
      ? { ...wall, stopAt: now, scatterMs: wallScatterMs(round, now) } : wall;
  }
  const members = [...wall.members];
  const index = members.findIndex(entry => entry.pid === pid);
  const member = members[index];
  if (op === 'wallJoin' && phase === 'running' && (!member || member.leftAt != null)) {
    const place = index >= 0 ? index : members.findIndex(entry => !round.members.includes(entry.pid));
    const joined = { pid, at: now, slotAt: members[place]?.slotAt ?? now, leftAt: null, returnMs: null };
    if (place < 0) members.push(joined);
    else members[place] = joined;
    return { ...wall, members };
  }
  if (op === 'wallLeave' && member && member.leftAt == null) {
    members[index] = { ...member, leftAt: now, returnMs: wallScatterMs(round, now) };
    return { ...wall, members };
  }
  return wall;
}

function wallAfterMembersLeave(round, members, now = Date.now()) {
  const wall = round.wall;
  if (!wall || deathwallPhase(wall, now) === 'idle') return wall;
  const returnMs = wallScatterMs(round, now);
  return { ...wall, members: wall.members.map(member => member.leftAt == null && !members.includes(member.pid)
    ? { ...member, leftAt: now, returnMs } : member) };
}

function toggleDeathwall() {
  const op = wallOp();
  if (!op) return;
  const wall = currentWall();
  if (window.__inRoom?.()) {
    sendCircle(op, op === 'wallStart' ? undefined : { wallId: wall.id });
  } else {
    soloWall = changeWall({
      wall, owner: session.initiator, count: circle.npcs.length, members: [...session.members],
      spawns: circle.npcs.map(npc => npc.plan.at),
    }, selfPid(), op, makeRequestId(), wall?.id);
    refreshDeathwall();
    circleLabel();
  }
}

function refreshDeathwall() {
  const wall = currentWall();
  if (wall?.id !== renderedWallId) {
    renderedWallId = wall?.id;
    wallStarts.clear();
    wallSlots = undefined;
  }
}

function deathwallSlots(wall, move) {
  const key = JSON.stringify([circle.npcs.length, wall.members.map(m => [m.pid, m.slotAt])]);
  if (wallSlots?.key === key) return wallSlots.seats;
  const opening = 1 + circle.npcs.filter(npc => npc.plan.at <= wall.at).length;
  const extent = ringRadius(opening);
  const entries = wall.members.map((member, index) => ({
    key: member.pid, order: index === 0 ? -1 : 1000 + index, at: member.slotAt - wall.at,
    angle: -Math.PI / 2 + index * 2.399963, extent, distance: extent,
  }));
  circle.npcs.forEach(({ key: npcKey, plan }, index) => {
    const radius = ringRadius(Math.max(opening, index + 2));
    const z = plan.z - ringZ(radius);
    entries.push({
      key: npcKey, order: index + 1, at: Math.max(0, plan.at - wall.at),
      angle: Math.atan2(z, plan.x), extent: radius,
      distance: plan.finish > wall.at ? Math.hypot(plan.x, z) : radius,
    });
  });
  // Guests reserve a place at their first opt-in. Keep that reservation on
  // exit so established players and NPCs do not switch paths mid-jump.
  entries.sort((a, b) => a.at - b.at || a.order - b.order);
  const slots = move.assign(entries);
  const seats = new Map(entries.map((entry, index) => [entry.key, { index, slot: slots[index] }]));
  wallSlots = { key, seats };
  return seats;
}

function deathwallActor(key, readyAt, now, anchor, seat, stopAt, scatterMs, returnToSeat = true) {
  const wall = currentWall();
  const move = wallMove();
  if (!move || !seat) return null;
  const origin = wallStarts.get(key);
  if (stopAt != null && now >= stopAt + scatterMs) {
    // A suspended tab can skip the whole return. Guests who chose to leave
    // can start surfing immediately, so their release must not teleport them.
    return wallStarts.delete(key) && returnToSeat ? seat : null;
  }
  const at = Math.max(wall.at, readyAt);
  if ((stopAt ?? now) < at) return null;
  const place = deathwallSlots(wall, move).get(key);
  if (!place) return null;
  if (origin?.at !== at) wallStarts.set(key, { at, anchor });
  const actor = { ...place, at: at - wall.at, origin: wallStarts.get(key).anchor };
  const ring = circle.center;
  const action = stopAt == null
    ? move.sample(actor, ring, now - wall.at)
    : move.scatter(actor, ring, stopAt - wall.at, now - stopAt, seat, scatterMs);
  const pose = window.CrowdMoves.pose({ ...action, yaw: 0 });
  return { ...action, pose: { ...pose, wall: true, armRaise: action.armRaise ?? 0 } };
}

function playerDeathwall(pid, x, z, facing) {
  const wall = currentWall();
  if (!wall || !session.members.has(pid) || roomRound?.walking?.includes(pid)) return null;
  const member = wall.members.find(entry => entry.pid === pid);
  if (!member) return null;
  const left = member.leftAt != null && (wall.stopAt == null || member.leftAt < wall.stopAt);
  const seat = circle.seats.get(pid);
  return deathwallActor(pid, member.at, Date.now(), { x, z, yaw: facing },
    seat && { ...seat, yaw: seat.facing },
    left ? member.leftAt : wall.stopAt, left ? member.returnMs : wall.scatterMs, member.leftAt == null);
}

window.__deathwallRunning = deathwallRunning;
window.__deathwallParticipating = wallParticipating;
const session = { active: false, initiator: null, members: new Set(), npcCount: 0 };
let soloSway = null;
const selfPid = () => window.__myPid || 'me';
const myName = () => (document.querySelector('#meName')?.value || '').trim() || '有人';

const circleCss = document.createElement('style');
circleCss.textContent = [
  '#wotageiDissolve[hidden]{display:none}',
  '#wotageiWall[hidden]{display:none}',
  '#wotageiWall:disabled{opacity:.45;cursor:not-allowed}',
  '#wotageiCircle[aria-pressed="true"]{border-color:#77bbdd;color:#77bbdd;box-shadow:inset 0 -2px #77bbdd}',
  '#circleInvite{position:fixed;left:50%;top:80px;transform:translateX(-50%);z-index:80;display:none;',
  'background:rgba(14,10,26,.96);border:1px solid #77bbdd;border-radius:12px;padding:12px 16px;',
  'color:#eef6ff;font-size:13px;box-shadow:0 10px 30px #0009;text-align:center}',
  '#circleInvite.show{display:block}',
  '#circleInvite button{margin:8px 4px 0;padding:6px 14px;border-radius:999px;border:1px solid #475472;',
  'background:#263149;color:#fff;font:inherit;font-weight:700;cursor:pointer}',
  '#circleInvite button.primary{background:#ff7890;border-color:#ff7890}',
].join('');
document.head.appendChild(circleCss);
const invite = document.createElement('div');
invite.id = 'circleInvite';
invite.innerHTML = '<div id="circleInviteText">有人发起了开圈</div><button class="primary" id="circleJoinBtn" type="button">加入</button><button id="circleIgnoreBtn" type="button">忽略</button>';
document.body.appendChild(invite);

const NPC_GREY = new THREE.MeshLambertMaterial({ color: 0x9aa3ad });
function makeNpc(plan) {
  const rig = window.__makeRig?.({ lite: true });
  const actors = window.__circleActors;
  if (!rig || !actors || !window.__scene) return null;
  const body = [rig.torso, rig.headM, rig.hairM, ...rig.limbs.flatMap(limb =>
    [limb.thigh, limb.shin, limb.foot, limb.upper, limb.fore, limb.hand, limb.finger])];
  body.forEach(mesh => { mesh.material = NPC_GREY; });
  window.__scene.add(...rig.meshes);
  return {
    rig, body, state: actors.createState(), key: "@npc:" + circle.npcs.length,
    phase: (circle.npcs.length * .17) % .5,
    idlePhase: circle.npcs.length * 2.4,
    plan, x: plan.x, z: plan.z, facing: -plan.angle, target: null, shown: false,
  };
}
function removeNpc(npc) {
  if (npc) window.__circleActors?.remove(npc.rig);
}

function memberOrder() {
  const initiator = session.initiator || selfPid();
  const others = [...session.members].filter(pid => pid !== initiator).sort();
  return [initiator, ...others];
}


const NPC_WALK_SPEED = 4.4;
const NPC_START_INTERVAL = 240;
const TAU = Math.PI * 2;
// Alternate rear, sides, and diagonals. Later passes use nearby lanes, not
// the same gate, even if several clicks reach the room arbiter together.
const NPC_GATES = [0, -Math.PI / 2, Math.PI / 2, -2.35, 2.35, -.76, .76];
const clamp01 = value => Math.min(1, Math.max(0, value));
const smooth = x => (x = clamp01(x), x * x * (3 - 2 * x));
const bearing = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
// The ring sits 10% tighter than the raw spacing so a packed circle still
// reads as one ring instead of a wide arc of gaps.
const RING_TIGHTEN = .9;
const ringRadius = slots => Math.max(1.6, Math.min(4, (slots + 2) * .23) * RING_TIGHTEN);
const ringZ = radius => 1.22 + radius;

function ringPoint(angle, radius, centerZ) {
  return { x: Math.sin(angle) * radius, z: centerZ + Math.cos(angle) * radius,
    facing: Math.atan2(-Math.sin(angle), Math.cos(angle)) };
}

function makeArrival(index, members, at) {
  const pass = Math.floor(index / NPC_GATES.length);
  const angle = NPC_GATES[index % NPC_GATES.length] + (pass === 1 ? .27 : pass === 2 ? -.27 : 0);
  const radius = ringRadius(members + index + 1);
  const centerZ = ringZ(radius);
  const seat = ringPoint(angle, radius, centerZ);
  const approach = ringPoint(angle, radius + 2.65, centerZ);
  // Start beside the actual seeded grid of spectators. Project the row
  // outward just as the rendered crowd does when it overlaps the circle.
  let nearest;
  let score = Infinity;
  for (const point of window.__circleCrowdPoints || []) {
    const { x, z } = spectatorPoint(point.x, point.z, radius);
    const dot = x * Math.sin(angle) + (z - centerZ) * Math.cos(angle);
    if (dot < radius + 1.3) continue;
    const cost = Math.hypot(approach.x - x, approach.z - z);
    if (cost < score) {
      score = cost;
      nearest = { x, z };
    }
  }
  const row = nearest ?? { x: approach.x, z: Math.max(1.04, approach.z) };
  const x = row.x + Math.cos(angle) * .52;
  const z = Math.max(1.04, row.z - Math.sin(angle) * .52);
  const distance = Math.hypot(seat.x - x, seat.z - z);
  return { at, angle, x, z, distance, finish: at + 1000 * distance / NPC_WALK_SPEED };
}

function arrivalOpening(plan, now) {
  // Keep the ring unchanged for the first half of even the shortest route.
  const lead = Math.min(300, (plan.finish - plan.at) * .5);
  return smooth(1 - (plan.finish - now) / lead);
}



function layoutCircle(now = Date.now()) {
  if (!session.active) {
    circle.seats.clear();
    circle.swayActors.clear();
    circle.swayApproach.clear();
    circle.seatedCount = 0;
    return;
  }
  const members = memberOrder();
  const walking = roomRound?.walking ?? [];
  const seated = members.filter(pid => !walking.includes(pid));
  const arrivals = circle.npcs.map(npc => ({ npc, weight: arrivalOpening(npc.plan, now) }))
    .filter(seat => seat.weight > 0)
    .sort((a, b) => a.npc.plan.finish - b.npc.plan.finish);
  for (const npc of circle.npcs) {
    npc.target = null;
    npc.gateAngle = npc.plan.angle;
  }
  const order = memberSeats(seated, arrivals);
  const occupancy = order.reduce((sum, seat) => sum + seat.weight, 0);
  const radius = ringRadius(occupancy);
  const centerZ = ringZ(radius);
  circle.radius = radius;
  circle.center.z = centerZ;
  let edge = -.5;
  circle.seats.clear();
  for (const seat of order) {
    const angle = Math.PI + (edge + seat.weight / 2) * TAU / occupancy;
    edge += seat.weight;
    if (seat.npc && seat.npc.plan.finish > now) {
      seat.npc.gateAngle = seat.npc.plan.angle + bearing(angle - seat.npc.plan.angle) * seat.weight;
    } else {
      const point = ringPoint(angle, radius, centerZ);
      if (seat.npc) seat.npc.target = point;
      else circle.seats.set(seat.pid, point);
    }
  }
  if (walking.length) setWalkingSeats(members, walking, order, occupancy, radius, centerZ);
  updateCircleSway(order.filter(seat => !seat.npc || seat.npc.plan.finish <= now), now);
}

function liveSway(now = Date.now()) {
  const sway = window.__inRoom?.() ? roomRound?.sway : soloSway;
  return sway && now < sway.until && session.members.has(sway.owner) ? sway : null;
}

function swayId(seat) { return seat.npc?.key ?? seat.pid; }

function swaySegment(speed, dt, drag) {
  const t = Math.min(dt, Math.max(0, Math.log(speed/4.6)/drag));
  return [speed * -Math.expm1(-drag*t)/drag + 4.6*(dt-t), Math.max(4.6,speed*Math.exp(-drag*t))];
}

function sampleSway(sway, now) {
  const dt=Math.max(0,(now-sway.tick)/1000);
  const [a,v]=swaySegment(sway.speed,Math.min(.68,dt),.42);
  const [b,speed]=swaySegment(v,Math.max(0,dt-.68),2.2);
  return {phase:sway.phase+a+b,speed};
}

function tapSoloSway(sway,id,now) {
  let next;
  if(!sway){
    next={owner:id,at:now,tick:now,lastTap:now,phase:0,speed:5.2,end:TAU,yes:[id],arrivals:[]};
  } else {
    const {phase,speed}=sampleSway(sway,now), dt=(now-sway.lastTap)/1000;
    const goal=dt<1.3?Math.min(14.5,Math.max(4.6,1.85/Math.max(.13,dt)+1.2)):5.6;
    next={...sway,tick:now,lastTap:now,phase,
      speed:Math.min(14.5,speed*.5+goal*.5+.45),
      end:Math.min(phase+TAU*3,Math.max(sway.end,Math.ceil((phase+TAU*1.1)/TAU)*TAU))};
  }
  let lo=0, hi=(next.end-next.phase)/4.6+.01;
  for(let i=0;i<24;i++){
    const mid=(lo+hi)/2;
    if(sampleSway(next,now+1000*mid).phase<next.end)lo=mid;
    else hi=mid;
  }
  return {...next,until:now+hi*1000};
}

function swayChain(ordered,sway,agreed,isArrival) {
  const before=ordered.filter(seat=>!isArrival(seat));
  const anchor=before.findIndex(seat=>seat.pid===sway.owner);
  if(anchor<0)return [];
  const chain=[before[anchor]], used=new Set([sway.owner]), blocked=new Set();
  const count=before.length;
  for(let step=1;step<count&&blocked.size<2;step++){
    for(const direction of [-1,1]){
      if(blocked.has(direction))continue;
      const seat=before[(anchor+count+direction*step)%count], id=swayId(seat);
      if(used.has(id)||(!seat.npc&&!agreed.has(id))){
        blocked.add(direction);
        continue;
      }
      used.add(id);
      if(direction<0)chain.unshift(seat);
      else chain.push(seat);
    }
  }
  return chain;
}

function updateCircleSway(ordered, now) {
  circle.seatedCount=ordered.length;
  const map=circle.swayActors, approach=circle.swayApproach;
  map.clear();
  approach.clear();
  const sway=liveSway(now);
  if(!sway||now<sway.at||ordered.length<5)return;
  const origin=circle.seats.get(sway.owner);
  if(!origin)return;
  const agreed=new Set(sway.yes), joined=new Set(sway.arrivals);
  const isArrival=seat=> seat.npc ? seat.npc.plan.finish>sway.at : joined.has(seat.pid)&&agreed.has(seat.pid);
  const chain=swayChain(ordered,sway,agreed,isArrival);
  if(!chain.length)return;
  const angle=Math.atan2(origin.x,origin.z-circle.center.z), inner=Math.max(.82,circle.radius*.68);
  const initial=chain.length;
  const arrived=ordered.filter(isArrival).sort((a,b)=>(a.npc?.plan.finish??sway.at)-(b.npc?.plan.finish??sway.at));
  const spacing=Math.min(TAU/Math.max(5,initial+arrived.length),.58/inner);
  const point=i=>ringPoint(angle+i*spacing,inner,circle.center.z);
  const anchor=chain.findIndex(seat=>seat.pid===sway.owner);
  let lo=-anchor, hi=chain.length-anchor-1;
  const nearer=(spawn,left,right)=>
    (spawn.x-left.x)**2+(spawn.z-left.z)**2 <= (spawn.x-right.x)**2+(spawn.z-right.z)**2;
  for(const seat of arrived){
    const spawn=seat.npc?.plan??circle.seats.get(seat.pid);
    if(!spawn)continue;
    if(nearer(spawn,point(lo-1),point(hi+1))){chain.unshift(seat);lo--;}
    else{chain.push(seat);hi++;}
  }
  for(const npc of circle.npcs){
    if(npc.plan.finish<=now||npc.plan.finish<=sway.at)continue;
    const left=point(lo-1), right=point(hi+1);
    approach.set(npc.key,nearer(npc.plan,left,right)?left:right);
  }
  for(const pid of roomRound?.walking??[]){
    if(!joined.has(pid)||!agreed.has(pid))continue;
    const from=circle.seats.get(pid),left=point(lo-1),right=point(hi+1);
    if(from)approach.set(pid,nearer(from,left,right)?left:right);
  }
  const {phase,speed}=sampleSway(sway,now);
  const elapsed=(now-sway.at)/1000;
  const amt=smooth(elapsed/.24)*smooth((sway.until-now)/255);
  for(let i=0;i<chain.length;i++){
    const seat=chain[i], id=swayId(seat), base=seat.npc?.target??circle.seats.get(seat.pid);
    if(!base)continue;
    const target=point(lo+i), direct=isArrival(seat);
    map.set(id,{x:base.x+(target.x-base.x)*amt,z:base.z+(target.z-base.z)*amt,
      phase,speed,amt,direct,left:null,right:null});
  }
  for(let i=0;i<chain.length;i++){
    const frame=map.get(swayId(chain[i]));
    frame.left=i>0?map.get(swayId(chain[i-1])):null;
    frame.right=i+1<chain.length?map.get(swayId(chain[i+1])):null;
  }
}

function circleSway(id) { return circle.swayActors.get(id) || null; }

function toggleCircleSway() {
  const id = selfPid();
  if (!session.active || !session.members.has(id) || roomRound?.walking?.includes(id)) return false;
  const grouped = circle.seatedCount >= 5;
  const active = liveSway();
  if (window.__inRoom?.()) {
    if (!serverAuthority) return false;
    if (!active || active.owner === id) sendCircle('swayTap');
    else sendCircle(active.yes.includes(id) ? 'swayLeave' : 'swayJoin');
  } else {
    soloSway = tapSoloSway(active,id,Date.now());
  }
  return grouped;
}

function memberSeats(members, arrivals) {
  const order = members.map(pid => ({ pid, weight: 1 }));
  for (const seat of arrivals) {
    const phase = (seat.npc.plan.angle - Math.PI + TAU) % TAU;
    order.splice(1 + Math.floor(phase / TAU * order.length), 0, seat);
  }
  return order;
}

function setWalkingSeats(members, walking, order, occupancy, radius, centerZ) {
  if (!order.length || !(occupancy > 0)) {
    const count = Math.max(1, walking.length);
    walking.forEach((pid, index) => {
      const angle = Math.PI + index * TAU / count;
      circle.seats.set(pid, { ...ringPoint(angle, radius, centerZ), arriving: true });
    });
    return;
  }
  const offsets = new Map();
  let edge = -.5;
  const occupied = order.map(seat => {
    const angle = (edge + seat.weight / 2) * TAU / occupancy;
    edge += seat.weight;
    return angle;
  });
  const gaps = occupied.map((angle, index) =>
    (angle + (occupied[index + 1] ?? (occupied[0] + TAU))) / 2);
  for (const pid of walking) {
    const preview = memberSeats(members.filter(player => player === pid || !walking.includes(player)),
      order.filter(seat => seat.npc));
    const phase = preview.findIndex(seat => seat.pid === pid) * TAU / preview.length;
    const nearest = gaps.reduce((best, gap) =>
      Math.abs(bearing(gap - phase)) < Math.abs(bearing(best - phase)) ? gap : best, gaps[0]);
    const offset = offsets.get(nearest) ?? 0;
    offsets.set(nearest, offset + 1);
    const angle = Math.PI + nearest + (offset % 2 ? 1 : -1) * Math.ceil(offset / 2) * .16;
    circle.seats.set(pid, { ...ringPoint(angle, radius, centerZ), arriving: true });
  }
}

// Models face -Z until their rig is rotated. Use this convention for both
// their walking direction and their inward facing once on the ring.
const heading = (dx, dz) => Math.atan2(dx, -dz);

function repositionNpc(npc, target, dt) {
  const cz = circle.center.z;
  const radius = Math.hypot(npc.x, npc.z - cz);
  const angle = Math.atan2(npc.x, npc.z - cz);
  const toAngle = Math.atan2(target.x, target.z - cz);
  const turn = bearing(toAngle - angle);
  const toRadius = Math.hypot(target.x, target.z - cz);
  const distance = Math.hypot(turn * Math.max(radius,toRadius), toRadius - radius);
  const step = Math.min(1, dt * 3.5 / Math.max(.32, distance));
  const next = ringPoint(angle + turn * step, radius + (toRadius - radius) * step, cz);
  npc.x = next.x;
  npc.z = next.z;
  return distance;
}

function recordedArrival(plan, spawn) {
  // A round committed by an older client can carry an empty arrival slot, so
  // only trust a slot that still has the entrance geometry.
  return plan && ['at', 'angle', 'x', 'z', 'distance', 'finish'].every(key => Number.isFinite(plan[key]))
    && Number.isFinite(spawn ?? plan.at);
}

function syncNpcs(target, spawns = [], arrivals = []) {
  while (circle.npcs.length < target) {
    const index = circle.npcs.length;
    // The relay owns the spawn clock; keep the recorded entrance geometry and
    // only take the authoritative start time.
    let plan;
    if (recordedArrival(arrivals[index], spawns[index])) {
      // The relay owns the start time and may push it past the moment the
      // opener described the walk; shift the finish with it or the NPC gets a
      // negative walk duration and drops out of the ring ordering.
      const arrival = arrivals[index];
      const at = spawns[index] ?? arrival.at;
      plan = { ...arrival, at, finish: Math.max(at + 1, arrival.finish + (at - arrival.at)) };
    } else {
      plan = makeArrival(index, session.members.size, spawns[index] ?? Date.now());
    }
    const npc = makeNpc(plan);
    if (!npc) break;
    circle.npcs.push(npc);
  }
  while (circle.npcs.length > target) removeNpc(circle.npcs.pop());
  layoutCircle();
}

function idlePose(npc, now) {
  const t = now / 1000 * .6 + npc.idlePhase;
  const sway = Math.sin(t) * .11;
  const bob = Math.sin(t * 1.7 + 1.2) * .045;
  const points = NEUTRAL_POSE.map(point => [...point]);
  points[4][0] += sway * 1.3;
  points[5][0] -= sway * 1.3;
  points[2][0] += sway * .6;
  points[3][0] -= sway * .6;
  points[8][1] += bob;
  points[9][1] += bob;
  points[0][1] -= bob;
  points[1][1] -= bob;
  return projectPose(points, npc.x, 0, npc.z);
}

function npcTechniquePose(npc, playing) {
  if (!playing) return null;
  const { motion, elapsed } = playing;
  if (motion.category === 'call') {
    return callPose(motion, elapsed, playing.releasedAfter, playing.tempo, npc.x, 0, npc.z);
  }
  let position = (elapsed + npc.phase) % motion.beats;
  if (position < 0) position += motion.beats;
  // The circle still controls the NPC’s facing, independent of the recorded yaw.
  return techniquePose(motion, position, npc.x, 0, npc.z, false);
}

let lastNpcFrame = 0;

function drawNpcs(now) {
  const dt = Math.max(0, Math.min(.05, (now - lastNpcFrame) / 1000));
  lastNpcFrame = now;
  const wallTime = Date.now();
  const phase = deathwallPhase(currentWall(), wallTime);
  if (wallButton.dataset.phase !== phase) circleLabel();
  if (!circle.npcs.length) return;
  const playing = motionFrame(window.__inRoom?.() ? circleMotion() : localMotion, wallTime);
  const wall = currentWall();
  for (let index = 0; index < circle.npcs.length; index++) {
    const npc = circle.npcs[index];
    const { plan } = npc;
    const sway = phase === 'idle' ? circleSway(npc.key) : null;
    if (sway && npc.target) npc.target = sway;
    if (wallTime < plan.at) {
      npc.rig.meshes.forEach(mesh => { mesh.visible = false; });
      continue;
    }

    const seat = npc.target ?? ringPoint(npc.gateAngle ?? plan.angle, circle.radius, circle.center.z);
    const anchor = npc.shown ? { x: npc.x, z: npc.z, yaw: npc.facing }
      : wallTime >= plan.finish ? { ...seat, yaw: seat.facing }
        : { x: plan.x, z: plan.z, yaw: heading(seat.x - plan.x, seat.z - plan.z) };
    const action = wall && deathwallActor(npc.key, plan.at,
      wallTime, anchor, { ...seat, yaw: seat.facing }, wall.stopAt, wall.scatterMs);
    if (action) {
      npc.x = action.x;
      npc.z = action.z;
      npc.facing = action.yaw;
    }
    if (action?.pose) {
      npc.shown = true;
      npc.body.forEach(mesh => { mesh.visible = true; });
      window.__circleActors.draw(npc, session.initiator, now, dt, action.pose, null, true,
        session.initiator, npcTechniquePose(npc, playing));
      continue;
    }

    const entering = wallTime < plan.finish;
    const gate = circle.swayApproach.get(npc.key) ?? ringPoint(npc.gateAngle ?? plan.angle, circle.radius, circle.center.z);
    const progress = clamp01((wallTime - plan.at) / Math.max(1, plan.finish - plan.at));
    const initial = !npc.shown;
    let stride = 0;
    if (entering) {
      const dx = plan.x + (gate.x - plan.x) * progress - npc.x;
      const dz = plan.z + (gate.z - plan.z) * progress - npc.z;
      const distance = Math.hypot(dx, dz);
      const step = initial || distance < .001 ? 1 : Math.min(1, dt * NPC_WALK_SPEED / distance);
      npc.x += dx * step;
      npc.z += dz * step;
      if (distance > .025) npc.entryHeading = heading(dx, dz);
      else if (initial) npc.entryHeading = heading(gate.x - plan.x, gate.z - plan.z);
      stride = Math.sin((wallTime - plan.at) * .021) * Math.min(.27, (1 - progress) * plan.distance);
    } else {
      if (!npc.target) {
        // The seat may be missing when its arrival record was incomplete.
        npc.target = ringPoint(npc.gateAngle ?? plan.angle, circle.radius, circle.center.z);
      }
      if (initial) {
        // A viewer joining this circle after the walk sees the occupied seat.
        npc.x = npc.target.x;
        npc.z = npc.target.z;
      } else {
        let distance;
        if(sway?.direct){
          const dx=npc.target.x-npc.x,dz=npc.target.z-npc.z;
          distance=Math.hypot(dx,dz);
          const portion=Math.min(1,dt*4.4/Math.max(.06,distance));
          npc.x+=dx*portion;
          npc.z+=dz*portion;
        } else distance=repositionNpc(npc,npc.target,dt);
        // Small foot movements while the ring closes, with the torso inward.
        stride = Math.sin((wallTime - plan.at) * .014) * Math.min(.105, distance);
      }
    }
    const facing = entering ? npc.entryHeading
      : heading(-npc.x, circle.center.z - npc.z);
    npc.facing = facing;
    npc.shown = true;
    npc.body.forEach(mesh => { mesh.visible = true; });
    const pose = entering
      ? projectPose(NEUTRAL_POSE, npc.x, 0, npc.z)
      : npcTechniquePose(npc, playing);
    if (entering) {
      for (let side = 0; side < 2; side++) {
        const step = stride * (side ? -1 : 1);
        pose.points[10 + side][2] -= step;
        pose.points[10 + side][1] += Math.max(0, step) * .52;
        pose.points[8 + side][2] -= step * .58;
        pose.points[4 + side][2] += step * .7;
      }
    }
    window.__circleActors.draw(npc, entering ? null : session.initiator, now, dt, pose,
      () => {
        const idle = idlePose(npc, now);
        idle.points[10][1] += Math.max(0, stride) * .35;
        idle.points[11][1] += Math.max(0, -stride) * .35;
        return idle;
      }, initial, session.initiator);
  }
}

function circleLabel() {
  if (!circleButton) return;
  const member = session.members.has(selfPid());
  let label = '开圈';
  if (session.active) {
    if (session.initiator === selfPid()) label = '加人 ' + session.npcCount;
    else if (member) label = '退出开圈';
    else label = '加入';
  }
  dissolveButton.textContent = '解散';
  dissolveButton.hidden = !session.active || session.initiator !== selfPid();
  const phase = deathwallPhase(currentWall());
  const op = wallOp();
  const eligible = circle.npcs.length + seatedWallMembers({ members: [...session.members], walking: roomRound?.walking }).length > 1;
  const owner = session.initiator === selfPid();
  wallButton.dataset.phase = phase;
  wallButton.hidden = !wallControlsAvailable() || !session.active || !member || (!owner && phase === 'idle');
  wallButton.disabled = !op || (op === 'wallStart' && !eligible);
  wallButton.setAttribute('aria-pressed', String(wallParticipating()));
  wallButton.textContent = {
    wallStop: '停止',
    wallJoin: '加入死墙',
    wallLeave: '退出死墙',
    wallStart: '死墙',
  }[op] ?? (phase === 'scattering' ? '散开中' : '死墙');
  wallButton.title = wallButton.textContent;
  circleButton.textContent = label;
  circleButton.setAttribute('aria-pressed', String(member));
  circleButton.title = !session.active
    ? '点一下开圈'
    : session.initiator === selfPid()
      ? '点一下加人，长按退出'
      : member
        ? '点一下退出开圈'
        : '点一下加入开圈';
}

let inviteSender = '';
function updateInviteLocale() {
  const text = document.getElementById('circleInviteText');
  const joinBtn = document.getElementById('circleJoinBtn');
  const ignoreBtn = document.getElementById('circleIgnoreBtn');
  if (text) {
    const who = inviteSender || '有人';
    text.textContent = who + ' 发起了开圈';
  }
  if (joinBtn) joinBtn.textContent = '加入';
  if (ignoreBtn) ignoreBtn.textContent = '忽略';
}
function hideInvite() { invite.classList.remove('show'); }
function showInvite(name) {
  inviteSender = name || '';
  updateInviteLocale();
  invite.classList.add('show');
}


let roomPlayers = [];
let inRoomRoster = false;
let roomRound = null;
let roomReady = false;
let recoveringRoom = false;
let serverAuthority = false;
let needServerSync = false;
let roomOnline = new Set();
const circleIntents = [];
const circleCameraKey = 'masai.circle.cameraRound';
function savedCameraRound() {
  try { return sessionStorage.getItem(circleCameraKey); } catch { return null; }
}
let localCameraRound = savedCameraRound();
function setLocalCameraRound(id) {
  localCameraRound = id;
  try {
    if (id) sessionStorage.setItem(circleCameraKey, id);
    else sessionStorage.removeItem(circleCameraKey);
  } catch {}
}
function syncCircleCamera(round) {
  // A broadcast or roster entry is not a local decision to switch cameras.
  // Restore only this tab's previously joined round, or a confirmed local open/join.
  if (circle.on && circleIntents.some(intent =>
    (intent.op === 'open' || intent.op === 'join') && round.acks?.includes(intent.request))) {
    setLocalCameraRound(round.id);
  } else if (localCameraRound && (!circle.on || localCameraRound !== round.id)) {
    setLocalCameraRound(null);
  }
}
let intentTimer;

function roomPresence() {
  if (!circleEnabled) return {};
  return serverAuthority ? { motion: localMotion } : { round: roomRound, motion: localMotion };
}

function newerRound(a, b) {
  return a && (!b || a.rev > b.rev || (a.rev === b.rev && a.by > b.by));
}

// The relay speaks its own clock. Convert the times it sends into this
// machine's clock once, so spawns, entrance durations and the leader motion all
// share one time base with Date.now() below.
function validWallSnapshot(wall) {
  return Number.isFinite(wall.at) && (wall.stopAt == null
    || (Number.isFinite(wall.stopAt) && Number.isFinite(wall.scatterMs)))
    && Array.isArray(wall.members) && wall.members.length > 0
    && wall.members.every(member => member && typeof member.pid === 'string'
      && Number.isFinite(member.at) && Number.isFinite(member.slotAt)
      && (member.leftAt == null || (Number.isFinite(member.leftAt) && Number.isFinite(member.returnMs))));
}

function localizeRound(round, serverNowOverride) {
  // Older relays send a list of player IDs. Keep the enclosing circle
  // snapshot, but do not interpret an incompatible wall as live motion.
  if (round?.wall && !validWallSnapshot(round.wall)) round = { ...round, wall: null };
  const serverNow = Number.isFinite(serverNowOverride) ? serverNowOverride : round?.now;
  if (!round || !Number.isFinite(serverNow)) return round;
  const skew = serverNow - Date.now();
  const shift = value => (Number.isFinite(value) ? value - skew : value);
  const out = { ...round };
  delete out.now;
  if (round.wall) {
    // Keep the existing offset for this wall across snapshots: unrelated
    // room updates must not move an animation that is already playing.
    const previous = !needServerSync && roomRound?.wall?.id === round.wall.id ? roomRound.wall : null;
    const at = previous?.at ?? shift(round.wall.at);
    const stopAt = round.wall.stopAt == null ? null : at + round.wall.stopAt - round.wall.at;
    const members = round.wall.members.map(member => ({
      ...member, at: at + member.at - round.wall.at, slotAt: at + member.slotAt - round.wall.at,
      leftAt: member.leftAt == null ? null : at + member.leftAt - round.wall.at,
    }));
    out.wall = { ...round.wall, at, stopAt, members };
  }
  if (round.sway) out.sway = { ...round.sway, at: shift(round.sway.at), tick: shift(round.sway.tick), lastTap: shift(round.sway.lastTap), until: shift(round.sway.until) };
  if (Array.isArray(round.spawns)) out.spawns = round.spawns.map(shift);
  if (Array.isArray(round.arrivals)) {
    out.arrivals = round.arrivals.map(arrival => (arrival && typeof arrival === 'object'
      ? { ...arrival, at: shift(arrival.at), finish: shift(arrival.finish) }
      : arrival));
  }
  if (round.run) out.run = { ...round.run, at: shift(round.run.at), start: shift(round.run.start) };
  if (Number.isFinite(round.baseline) && round.baseline > 0) out.baseline = shift(round.baseline);
  return out;
}

function applyRound(round, options = {}) {
  round = localizeRound(round, options.serverNow);
  if (!round) return;
  const fromServer = options.fromServer === true;
  if (fromServer) {
    // The relay owns the session; only a newer server revision may replace it
    // unless we just reconnected and need to re-sync against a possibly restarted relay.
    if (!needServerSync && roomRound && Number.isFinite(round.rev) && Number.isFinite(roomRound.rev)
      && round.rev < roomRound.rev) return;
    needServerSync = false;
  } else if (!newerRound(round, roomRound)) return;
  const previousId = roomRound?.id;
  if (round.id && previousId && previousId !== round.id) closeCircle();
  roomRound = round;
  if (!round.id) {
    closeCircle();
  } else {
    session.active = true;
    session.initiator = round.owner;
    session.members = new Set(round.members);
    session.npcCount = npcCount(round.count);
    circle.on = session.members.has(selfPid());
    syncCircleCamera(round);
    if (circle.on) hideInvite();
    else if (round.id !== previousId) showInvite(round.name);
    syncNpcs(session.npcCount, round.spawns, round.arrivals);
    refreshDeathwall();
    circleLabel();
  }
  if (!serverAuthority) window.__syncPres?.();
  retireCircleIntents();
  clearTimeout(intentTimer);
  if (circleIntents.length && roomReady) intentTimer = setTimeout(flushCircleIntent, 0);
}

function commitRound(state) {
  const round = { ...state, rev: (roomRound?.rev ?? 0) + 1, by: selfPid() };
  applyRound(round);
  broadcast('cstate', { round });
}

function isAuthority() { return !serverAuthority && roomReady && !recoveringRoom && roomPlayers[0] === selfPid(); }

// Called after `phx_join` with the capabilities the relay accepted. When the
// relay announces `circle_v2` every circle intent is arbitrated server-side and
// no browser keeps a competing copy of the session.
function useServerCircle(capabilities) {
  serverAuthority = Array.isArray(capabilities) && capabilities.includes('circle_v2');
  relayWallConsent = Array.isArray(capabilities) && capabilities.includes('circle_wall_consent');
  if (serverAuthority) recoveringRoom = false;
}

function rejectCircleIntent(request, reason) {
  const index = circleIntents.findIndex(intent => intent.request === request);
  if (index >= 0) circleIntents.splice(index, 1);
  const message = {
    circle_exists: '这个房间已经开了圈',
    stale_circle: '圈已更换，请重新加入',
    not_owner: '只有圈主可以执行此操作',
    not_member: '你不在圈里',
    wall_empty: '圈里只有你：先加 NPC 或等人进来',
    circle_full: '圈里已经满员',
    invalid_intent: '开圈操作无效',
  }[reason];
  if (message) window.__toast?.(message);
  flushCircleIntent();
}

function reduceCircle(pid, act) {
  if (!roomOnline.has(pid)) return;
  const round = roomRound;
  if (round?.acks?.includes(act.request)) {
    if (pid !== selfPid()) broadcast('cstate', { round });
    return;
  }
  const commit = state => commitRound({ ...state, acks: [...(round?.acks ?? []).slice(-31), act.request] });
  if (act.op === 'open') {
    if (round?.id || (round?.rev || 0) !== act.rev) return;
    commit({ id: act.request, owner: pid, name: act.name, members: [pid],
      count: 0, spawns: [], run: playerMotion(pid), runOwner: pid, baseline: 0 });
    return;
  }
  if (!round?.id || act.id !== round.id) return;
  if (act.op === 'dissolve' && pid === round.owner) {
    commit({ id: null });
  } else if (['wallStart', 'wallStop', 'wallJoin', 'wallLeave'].includes(act.op)) {
    if (!seatedWallMembers(round).includes(pid)) return commit(round);
    const wall = changeWall(round, pid, act.op, act.request, act.wallId);
    commit(wall === round.wall ? round : { ...round, wall });
  } else if (act.op === 'add' && pid === round.owner && round.count < CIRCLE_MAX) {
    const now = Date.now();
    const at = Math.max(now + 115, (round.spawns.at(-1) ?? 0) + NPC_START_INTERVAL);
    const arrivals = [...(round.arrivals ?? [])];
    arrivals[round.count] = makeArrival(round.count, round.members.length, at);
    commit({ ...round, count: round.count + 1, spawns: [...round.spawns, at], arrivals });
  } else if (act.op === 'join' && !round.members.includes(pid)) {
    const walking = act.walk ? [...(round.walking ?? []), pid] : round.walking;
    commit({ ...round, members: [...round.members, pid], walking });
  } else if (act.op === 'arrived' && round.walking?.includes(pid)) {
    commit({ ...round, walking: round.walking.filter(member => member !== pid) });
  } else if (act.op === 'leave' && round.members.includes(pid)) {
    reconcileMembers(round.members.filter(member => member !== pid), commit);
  } else if (act.request && ['join', 'leave', 'arrived', 'add'].includes(act.op)) {
    commit(round);
  }
}

function reconcileMembers(members, commit = commitRound) {
  const round = roomRound;
  const ordered = roomPlayers.filter(pid => members.includes(pid));
  if (!ordered.length) {
    commit({ id: null });
    return;
  }
  const owner = ordered.includes(round.owner) ? round.owner : ordered[0];
  const baseline = owner === round.owner ? round.baseline : playerMotion(owner)?.at ?? 0;
  const walking = round.walking?.filter(pid => pid !== owner && ordered.includes(pid));
  commit({ ...round, members: ordered, owner, baseline, walking, wall: wallAfterMembersLeave(round, ordered) });
}

function roomRoster(entries) {
  if (!circleEnabled || !entries.some(entry => entry.pid === selfPid())) return;
  if (!inRoomRoster && !roomRound && session.active) closeCircle();
  inRoomRoster = true;
  const hadRoster = roomReady;
  roomReady = true;
  const previouslyOnline = roomOnline;
  roomPlayers = entries.map(entry => entry.pid);
  roomOnline = new Set(entries.filter(entry => entry.online !== false).map(entry => entry.pid));
  let latest = roomRound;
  for (const { round, online } of entries) {
    // With a relay-owned session only `cstate` snapshots are authoritative;
    // presence rounds are just what each browser last echoed.
    if (!serverAuthority && online !== false && newerRound(round, latest)) latest = round;
  }
  if (latest !== roomRound) applyRound(latest);
  const resumed = recoveringRoom && (entries.length === 1 ||
    entries.some(entry => entry.pid !== selfPid() && entry.online !== false && entry.round));
  if (resumed) recoveringRoom = false;
  for (const { pid, motion } of entries) {
    if (pid !== selfPid()) rememberMotion(pid, motion);
  }
  for (const pid of remoteTechniques.keys()) {
    if (!roomPlayers.includes(pid)) remoteTechniques.delete(pid);
  }
  if (isAuthority() && roomRound?.id) {
    const survivors = roomRound.members.filter(pid => roomPlayers.includes(pid));
    if (survivors.length !== roomRound.members.length) reconcileMembers(survivors);
    else acceptCircleMotion(roomRound.owner, playerMotion(roomRound.owner));
  }
  if (roomOnline.size > 1 && [...roomOnline].some(pid => pid !== selfPid() && !previouslyOnline.has(pid))) {
    broadcast('creq', {});
  }
  if (!hadRoster || resumed) {
    flushCircleIntent();
  } else if (roomOnline.has(roomPlayers[0]) && circleIntents.length && !intentTimer) {
    flushCircleIntent();
  }
}

function roomDisconnected() {
  roomReady = false;
  recoveringRoom = !!roomRound;
  needServerSync = true;
  clearTimeout(intentTimer);
  intentTimer = undefined;
  roomOnline.clear();
}

function leaveRoom() {
  if (session.active && session.members.has(selfPid())) leaveCircle();
  closeCircle();
  roomRound = null;
  roomPlayers = [];
  roomDisconnected();
  serverAuthority = false;
  needServerSync = false;
  circleIntents.length = 0;
  inRoomRoster = false;
  remoteTechniques.clear();
}

function npcCount(value) {
  return Math.min(CIRCLE_MAX, Math.max(0, Math.trunc(Number(value)) || 0));
}

function makeRequestId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'req-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

function retireCircleIntents() {
  while (circleIntents.length) {
    const act = circleIntents[0];
    const round = roomRound;
    if (act.op === 'arrived' && (!round?.id || !round.walking?.includes(selfPid()))) {
      circleIntents.shift();
      continue;
    }
    if (!round?.acks?.includes(act.request) &&
        (act.op === 'open' ? !round?.id :
          act.id === round?.id && (!['add', 'dissolve'].includes(act.op) || round.owner === selfPid()))) break;
    circleIntents.shift();
  }
}

function flushCircleIntent() {
  clearTimeout(intentTimer);
  intentTimer = undefined;
  retireCircleIntents();
  const act = circleIntents[0];
  if (!act || !roomReady) return;
  if (!serverAuthority && (recoveringRoom || !roomOnline.has(roomPlayers[0]))) return;
  if (act.op === 'open') act.rev = roomRound?.rev ?? 0;
  // Queue time is not commit time: several quick taps would otherwise all
  // describe the same slot, share one gate and walk the same route at once.
  if (act.op === 'add') act.arrival = makeArrival(session.npcCount, session.members.size, Date.now());
  if (act.op !== 'open') {
    // An intent queued before the open committed has no circle id yet; one that
    // names a replaced circle is stale and must not be retargeted.
    const roundId = roomRound?.id ?? null;
    if (act.id == null) {
      act.id = roundId;
    } else if (act.id !== roundId) {
      circleIntents.shift();
      clearTimeout(intentTimer);
      intentTimer = undefined;
      return;
    }
  }
  const rev = roomRound?.rev ?? 0;
  if (isAuthority()) reduceCircle(selfPid(), act);
  else broadcast('cintent', act);
  // A commit will drive the next intent via applyRound. Resend the same ID
  // if its acknowledgement was lost, including after a socket reconnect.
  if ((roomRound?.rev ?? 0) === rev) intentTimer = setTimeout(flushCircleIntent, 500);
}

function sendCircle(op, fields = {}) {
  if (op === 'swayTap' ? circleIntents.filter(intent=>intent.op===op).length >= 8 : op !== 'add' && circleIntents.some(intent => intent.op === op)) return;
  const intent = { op, id: roomRound?.id, name: op === 'open' ? myName() : undefined,
    walk: op === 'join', request: makeRequestId(), ...fields };
  circleIntents.push(intent);
  if (circleIntents.length === 1) flushCircleIntent();
}

function arriveCircle(pid) {
  if (pid === selfPid() && roomRound?.walking?.includes(pid)) sendCircle('arrived');
}

function openCircle() {
  if (session.active) return;
  if (window.__inRoom?.()) {
    sendCircle('open');
    return;
  }
  session.active = true;
  session.initiator = selfPid();
  session.members = new Set([selfPid()]);
  circle.on = true;
  syncNpcs(0);
  circleLabel();
}

function addNpc() {
  if (!session.active || session.initiator !== selfPid() || session.npcCount >= CIRCLE_MAX) return;
  if (window.__inRoom?.()) sendCircle('add');
  else {
    const previous = circle.npcs.at(-1)?.plan.at ?? 0;
    const arrival = makeArrival(session.npcCount, session.members.size, Math.max(Date.now() + 115, previous + NPC_START_INTERVAL));
    session.npcCount += 1;
    syncNpcs(session.npcCount, [], [...circle.npcs.map(npc => npc.plan), arrival]);
    circleLabel();
  }
}

function joinCircle() {
  if (!session.active) return;
  hideInvite();
  sendCircle('join');
}

function leaveCircle() {
  if (!session.active) return;
  if (window.__inRoom?.()) sendCircle('leave');
  else closeCircle();
}

function closeCircle() {
  session.active = false;
  session.initiator = null;
  session.members.clear();
  session.npcCount = 0;
  circle.on = false;
  soloWall = null;
  renderedWallId = undefined;
  wallStarts.clear();
  wallSlots = undefined;
  setLocalCameraRound(null);
  soloSway = null;
  syncNpcs(0);
  hideInvite();
  circleLabel();
}

function playerMotion(pid) {
  return pid === selfPid() ? localMotion : remoteTechniques.get(pid)?.motion;
}

function newerOwnerMotion(round, motion) {
  if (!round?.id || motion?.circleId !== round.id) return false;
  // Versions only compare within a player. After handoff, the successor
  // must publish a fresh transition while they own this circle.
  const previous = round.runOwner === round.owner ? round.run?.at ?? 0 : 0;
  return motion.at > Math.max(previous, round.baseline ?? 0);
}

function circleMotion() {
  if (!roomRound?.id) return null;
  // Play the leader's transition as soon as it arrives. The room snapshot
  // remains the fallback for late joiners, reconnects and ownership handoff.
  const direct = playerMotion(roomRound.owner);
  return newerOwnerMotion(roomRound, direct) ? direct : roomRound.run;
}

function acceptCircleMotion(pid, motion) {
  if (!isAuthority() || roomRound?.owner !== pid || !newerOwnerMotion(roomRound, motion)) return;
  commitRound({ ...roomRound, run: motion, runOwner: pid });
}

document.getElementById('circleJoinBtn').addEventListener('click', joinCircle);
document.getElementById('circleIgnoreBtn').addEventListener('click', hideInvite);

function activateCircleButton(held = false) {
  const member = session.members.has(selfPid());
  if (session.active && member && (held || session.initiator !== selfPid())) {
    leaveCircle();
  } else if (!held) {
    if (!session.active) openCircle();
    else if (session.initiator === selfPid()) addNpc();
    else joinCircle();
  }
}

let circlePress = null;
if (circleButton) {
  circleLabel();
  circleButton.addEventListener('pointerdown', event => {
    if (event.button !== 0 || circlePress) return;
    event.preventDefault();
    circlePress = { id: event.pointerId, at: performance.now() };
    if (event.isTrusted) circleButton.setPointerCapture(event.pointerId);
  });
  circleButton.addEventListener('pointerup', event => {
    if (circlePress?.id !== event.pointerId) return;
    const held = performance.now() - circlePress.at >= 600;
    circlePress = null;
    // Pointer capture still delivers the release after a drag away from the button.
    const { left, right, top, bottom } = circleButton.getBoundingClientRect();
    if (event.clientX < left || event.clientX >= right || event.clientY < top || event.clientY >= bottom) return;
    activateCircleButton(held);
  });
  for (const name of ['pointercancel', 'lostpointercapture']) {
    circleButton.addEventListener(name, event => {
      if (circlePress?.id === event.pointerId) circlePress = null;
    });
  }
  // Keep Space on this control from reaching the simulator's jump shortcut.
  circleButton.addEventListener('keydown', event => {
    if (event.code !== 'Space' && event.code !== 'Enter') return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) activateCircleButton();
  });
  // A screen reader can activate the button without pointer or key events.
  circleButton.addEventListener('click', event => {
    if (event.detail === 0) activateCircleButton();
  });
}


function spectatorPoint(x, z, radius) {
  const centerZ = ringZ(radius);
  const dz = z - centerZ;
  const distance = Math.hypot(x, dz);
  const scale = Math.max(1, (radius + .78 + distance * .32) / Math.max(.01, distance));
  return { x: x * scale, z: Math.max(1.04, centerZ + dz * scale) };
}


function crowdPlace(point, now) {
  if (point.front) return point;
  if (!session.active && point.circleX === undefined) return point;
  const base = session.active ? spectatorPoint(point.x, point.z, circle.radius) : point;
  point.circleX ??= point.x;
  point.circleZ ??= point.z;
  point.circleX += (base.x - point.circleX) * .32;
  point.circleZ += (base.z - point.circleZ) * .32;
  if (!session.active && Math.hypot(point.circleX - point.x, point.circleZ - point.z) < .008) {
    point.circleX = point.circleZ = undefined;
    return point;
  }
  let x = point.circleX, z = point.circleZ;
  for (const npc of circle.npcs) {
    const { plan } = npc;
    if (now < plan.at - 140 || now > plan.finish + 300) continue;
    const target = circle.swayApproach.get(npc.key) ?? npc.target ?? ringPoint(npc.gateAngle ?? plan.angle, circle.radius, circle.center.z);
    const dx = target.x - plan.x, dz = target.z - plan.z;
    const length = Math.hypot(dx, dz) || 1;
    const sideX = dz / length, sideZ = -dx / length;
    const along = clamp01(((x - plan.x) * dx + (z - plan.z) * dz) / (length * length));
    const gapX = x - (plan.x + dx * along), gapZ = z - (plan.z + dz * along);
    if (Math.hypot(gapX, gapZ) >= .75) continue;
    const side = gapX * sideX + gapZ * sideZ;
    const reached = now - plan.at - along * (plan.finish - plan.at);
    const opening = smooth((reached + 340) / 185) * (1 - smooth((reached - 130) / 170));
    let sign = side < 0 ? -1 : 1;
    let shift = .75 - Math.abs(side);
    if (z + sideZ * shift * sign < 1.04) {
      sign = -sign;
      shift = .75 + Math.abs(side);
    }
    x += sideX * shift * sign * opening;
    z += sideZ * shift * sign * opening;
  }
  return { x, z: Math.max(1.04, z) };
}

let circleCameraActive = false;
let circleStageCamera = false;
const circleCamName=()=>document.getElementById('camName');
function toggleCircleCamera() {
  if(!circleCameraOn())return false;
  circleStageCamera=!circleStageCamera;
  return true;
}
function circleCameraLabel() {
  return circleStageCamera?'圈＋舞台':'开圈俯视';
}
function circleCameraOn() {
  return circleEnabled && session.active && session.members.has(selfPid())
    && (!window.__inRoom?.() || (roomRound?.id && localCameraRound === roomRound.id));
}
function beforeRender(camera, defaultFov, now, normalLabel, allowCircleCamera = true) {
  if (!circleEnabled) return;
  drawNpcs(now);
  const takeCamera = allowCircleCamera && Boolean(circleCameraOn());
  if (takeCamera) {
    const label=circleCameraLabel(), name=circleCamName();
    if(name&&name.textContent!==label)name.textContent=label;
    const radius = circle.radius;
    camera.up.set(0, 1, 0);
    let fov=55;
    if(circleStageCamera){
      // Pull back in portrait instead of increasing pitch: keep both the
      // near rim of the circle and the performers on stage in the same frame.
      const portrait=Math.max(0,1/Math.max(.44,camera.aspect)-1);
      const depth=5.65+radius*.22+portrait*(1.9+radius*.54);
      camera.position.set(circle.center.x,3.2+radius*.52,circle.center.z+radius+depth);
      camera.lookAt(circle.center.x,1.42,circle.center.z*.34-1.65);
      fov=52+Math.min(13,portrait*12);
    }else{
      camera.position.set(circle.center.x, 4.2 + radius * 1.1, circle.center.z + radius + 3.4);
      camera.lookAt(circle.center.x, .7, circle.center.z - radius * .55);
    }
    if (camera.fov !== fov) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  } else if (circleCameraActive) {
    const name=circleCamName();
    if(name&&typeof normalLabel==='string')name.textContent=normalLabel;
    camera.fov = defaultFov;
    camera.updateProjectionMatrix();
  }
  circleCameraActive = takeCamera;
}

function circleSeat(pid) {
  const seat = circle.seats.get(pid);
  const land = wallParticipating(pid) ? null : circleSway(pid) ?? circle.swayApproach.get(pid);
  return seat && land ? { ...seat, x:land.x, z:land.z } : seat;
}

function circleCenter() { return session.active ? circle.center : null; }

window.__circle = circle;
window.__session = session;
window.mygoWotagei = {
  playerDeathwall, wallParticipating,
  catalog, triggerTechnique, pressTechnique, releaseTechnique, tapBeat: acceptTap, stopTechnique, pose, peerPose, peerAct,
  circleSeat, circleCenter, circleCameraOn, toggleCircleCamera, activateCircleButton, arriveCircle,
  crowdPlace, circleSway, toggleCircleSway, refreshCircleLayout: layoutCircle,
  beforeRender, roomRoster, roomPresence, roomDisconnected, leaveRoom, useServerCircle,
};
updateActions();
circleLabel();
updateInviteLocale();
ensurePoses();
})();
