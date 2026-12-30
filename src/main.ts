import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { CarAudio } from './audio';
import { GTCoupe } from './car';
import { CarInput, CarPhysics, CarTelemetry } from './physics';
import { CoastalRoad } from './road';
import './style.css';
import { CoastalWorld, LightingPreset } from './world';

type CameraMode = 'chase' | 'cockpit' | 'hood' | 'bumper';
const CAMERA_ORDER: CameraMode[] = ['chase', 'cockpit', 'hood', 'bumper'];
const CAMERA_LABELS: Record<CameraMode, string> = {
  chase: 'Chase',
  cockpit: 'Cockpit',
  hood: 'Hood',
  bumper: 'Bumper',
};
const LIGHTING_ORDER: LightingPreset[] = ['storm', 'sunset', 'day', 'night'];

// DOM references
const canvas = document.getElementById('scene-canvas') as HTMLCanvasElement;
const introOverlay = document.getElementById('intro-overlay') as HTMLDivElement;
const startBtn = document.getElementById('start-btn') as HTMLButtonElement;
const introCamBtn = document.getElementById('intro-cam-btn') as HTMLButtonElement;
const hud = document.getElementById('hud') as HTMLDivElement;

const camBtn = document.getElementById('cam-btn') as HTMLButtonElement;
const camLabel = document.getElementById('cam-label') as HTMLSpanElement;
const gearboxBtn = document.getElementById('gearbox-btn') as HTMLButtonElement;
const gearboxLabel = document.getElementById('gearbox-label') as HTMLSpanElement;
const audioBtn = document.getElementById('audio-btn') as HTMLButtonElement;
const audioLabel = document.getElementById('audio-label') as HTMLSpanElement;
const timeBtn = document.getElementById('time-btn') as HTMLButtonElement;
const timeLabel = document.getElementById('time-label') as HTMLSpanElement;
const paintBtn = document.getElementById('paint-btn') as HTMLButtonElement | null;
const paintLabel = document.getElementById('paint-label') as HTMLSpanElement | null;
const resetBtn = document.getElementById('reset-btn') as HTMLButtonElement;

const assistAbsBtn = document.getElementById('assist-abs') as HTMLButtonElement;
const assistTcsBtn = document.getElementById('assist-tcs') as HTMLButtonElement;
const assistEscBtn = document.getElementById('assist-esc') as HTMLButtonElement;
const driftBadge = document.getElementById('drift-badge') as HTMLDivElement | null;
const driftLblEl = document.getElementById('drift-lbl') as HTMLSpanElement | null;
const driftAngleEl = document.getElementById('drift-angle') as HTMLSpanElement | null;
const driftScoreEl = document.getElementById('drift-score') as HTMLSpanElement | null;

const zoneDot = document.getElementById('zone-dot') as HTMLSpanElement;
const zoneLabel = document.getElementById('zone-label') as HTMLSpanElement;
const distanceLabel = document.getElementById('distance-label') as HTMLSpanElement;
const topspeedLabel = document.getElementById('topspeed-label') as HTMLSpanElement;
const headingLabel = document.getElementById('heading-label') as HTMLSpanElement;
const fpsLabel = document.getElementById('fps-label') as HTMLSpanElement;

const speedVal = document.getElementById('speed-val') as HTMLSpanElement;
const gearVal = document.getElementById('gear-val') as HTMLSpanElement;
const rpmVal = document.getElementById('rpm-val') as HTMLSpanElement;
const rpmArc = document.getElementById('rpm-arc') as unknown as SVGPathElement;
const tachTicks = document.getElementById('tach-ticks') as unknown as SVGGElement;

const gforceDot = document.getElementById('gforce-dot') as unknown as SVGCircleElement;
const gforceReadout = document.getElementById('gforce-readout') as HTMLSpanElement;
const barThrottle = document.getElementById('bar-throttle') as HTMLDivElement;
const barBrake = document.getElementById('bar-brake') as HTMLDivElement;
const barSteer = document.getElementById('bar-steer') as HTMLDivElement;
const toast = document.getElementById('toast') as HTMLDivElement;
const minimapCanvas = document.getElementById('minimap-canvas') as HTMLCanvasElement;
const minimapCtx = minimapCanvas.getContext('2d')!;
const rainOverlay = document.getElementById('rain-overlay') as HTMLCanvasElement | null;
const rainCtx = rainOverlay ? rainOverlay.getContext('2d') : null;
interface GlassDrop { x: number; y: number; r: number; speed: number; alpha: number; }
const glassDrops: GlassDrop[] = [];
for (let i = 0; i < 62; i++) {
  glassDrops.push({
    x: Math.random(),
    y: Math.random(),
    r: 1.5 + Math.random() * 2.6,
    speed: 0.08 + Math.random() * 0.14,
    alpha: 0.22 + Math.random() * 0.28,
  });
}

function updateWindshieldRain(dt: number, speedKmh: number, active: boolean, timeSec: number): void {
  if (!rainOverlay || !rainCtx) return;
  if (rainOverlay.width !== window.innerWidth || rainOverlay.height !== window.innerHeight) {
    rainOverlay.width = window.innerWidth;
    rainOverlay.height = window.innerHeight;
  }
  const W = rainOverlay.width;
  const H = rainOverlay.height;
  rainCtx.clearRect(0, 0, W, H);
  if (!active) return;

  // Wiper sweep phase matching real Ferrari wiper rhythm
  const wiperAngle = (Math.sin(timeSec * 3.2) * 0.5 + 0.5) * Math.PI;
  const speedPush = Math.min(2.4, speedKmh / 90);

  for (const d of glassDrops) {
    // At high speed raindrops streak upward/outward from the center of the windshield
    const dx = (d.x - 0.5) * speedPush * 0.25 * dt;
    const dy = (d.speed * (0.6 - speedPush * 0.85)) * dt;
    d.x += dx;
    d.y += dy;
    if (d.y > 1 || d.y < 0 || d.x < 0 || d.x > 1) {
      d.x = Math.random();
      d.y = Math.random() * 0.85;
      d.alpha = 0.2 + Math.random() * 0.28;
    }

    // Soft wiper clear arc
    const px = d.x * W;
    const py = d.y * H;
    const ang = Math.atan2(H - py, px - W * 0.5);
    if (Math.abs(ang - wiperAngle) < 0.14 && H - py < H * 0.82) {
      d.alpha *= 0.25;
    } else {
      d.alpha = Math.min(0.45, d.alpha + dt * 0.18);
    }

    rainCtx.fillStyle = `rgba(215, 230, 245, ${d.alpha})`;
    rainCtx.beginPath();
    rainCtx.ellipse(px, py, d.r, d.r * (1.2 + speedPush * 0.9), 0, 0, Math.PI * 2);
    rainCtx.fill();
  }
}

// Build crisp SVG tach tick marks
const ARC_TOTAL_LEN = rpmArc.getTotalLength();
rpmArc.style.strokeDasharray = `${ARC_TOTAL_LEN}`;
rpmArc.style.strokeDashoffset = `${ARC_TOTAL_LEN}`;

for (let i = 0; i <= 8; i++) {
  const frac = i / 8;
  const pt = rpmArc.getPointAtLength(frac * ARC_TOTAL_LEN);
  const cx = 90;
  const cy = 86;
  const dx = pt.x - cx;
  const dy = pt.y - cy;
  const len = Math.hypot(dx, dy) || 1;
  const nx = dx / len;
  const ny = dy / len;

  const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
  line.setAttribute('x1', `${pt.x - nx * 11}`);
  line.setAttribute('y1', `${pt.y - ny * 11}`);
  line.setAttribute('x2', `${pt.x - nx * 5}`);
  line.setAttribute('y2', `${pt.y - ny * 5}`);
  line.setAttribute('stroke', i >= 7 ? '#d94a38' : 'rgba(232,234,237,0.35)');
  line.setAttribute('stroke-width', '1.5');
  tachTicks.appendChild(line);
}

// Renderer & Scene
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, window.innerWidth / window.innerHeight, 0.12, 3200);

// Cinematic Post-Processing Pipeline: RenderPass -> restrained UnrealBloom -> Color Grading
const composer = new EffectComposer(renderer);
composer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
composer.setSize(window.innerWidth, window.innerHeight);

const renderPass = new RenderPass(scene, camera);
composer.addPass(renderPass);

const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  0.28, // restrained bloom strictly on bright HDR headlights, taillights, cat-eyes & lightning
  0.42,
  0.92
);
composer.addPass(bloomPass);

const ColorGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uSpeedNorm: { value: 0 },
    uContrast: { value: 1.08 },
    uSaturation: { value: 1.05 },
    uShadowTint: { value: new THREE.Vector3(0.92, 0.99, 1.07) },   // cool storm teal shadows
    uHighlightTint: { value: new THREE.Vector3(1.04, 1.0, 0.94) }, // warm amber highlights
    uVignette: { value: 0.22 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uSpeedNorm;
    uniform float uContrast;
    uniform float uSaturation;
    uniform vec3 uShadowTint;
    uniform vec3 uHighlightTint;
    uniform float uVignette;
    varying vec2 vUv;

    float cgHash(vec2 p) {
      return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
    }

    void main() {
      vec2 centered = vUv - 0.5;
      float ca = uSpeedNorm * 0.0018;
      vec2 dir = centered * ca;
      float r = texture2D(tDiffuse, vUv + dir).r;
      float g = texture2D(tDiffuse, vUv).g;
      float b = texture2D(tDiffuse, vUv - dir).b;
      vec3 col = vec3(r, g, b);

      // Filmic S-curve contrast
      col = clamp((col - 0.5) * uContrast + 0.5, 0.0, 1.0);

      // Split-tone color grading (cool shadows / warm highlights)
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      vec3 graded = col * mix(uShadowTint, uHighlightTint, smoothstep(0.18, 0.85, lum));

      // Controlled saturation balance
      graded = mix(vec3(lum), graded, uSaturation);

      // Soft optical vignette framing the cockpit & highway
      float dist = length(centered);
      graded *= 1.0 - smoothstep(0.38, 0.92, dist) * uVignette;

      // Ultra-subtle film grain
      graded += (cgHash(vUv * 800.0 + uTime) - 0.5) * 0.012;

      gl_FragColor = vec4(clamp(graded, 0.0, 1.0), 1.0);
    }
  `,
};

const gradePass = new ShaderPass(ColorGradeShader);
composer.addPass(gradePass);
composer.addPass(new OutputPass());

function applyColorGradeForPreset(preset: LightingPreset): void {
  if (preset === 'storm') {
    gradePass.uniforms.uContrast.value = 1.12;
    gradePass.uniforms.uSaturation.value = 0.96;
    gradePass.uniforms.uShadowTint.value.set(0.90, 0.99, 1.10);
    gradePass.uniforms.uHighlightTint.value.set(1.03, 1.01, 0.95);
    gradePass.uniforms.uVignette.value = 0.28;
    bloomPass.strength = 0.34;
  } else if (preset === 'sunset') {
    gradePass.uniforms.uContrast.value = 1.08;
    gradePass.uniforms.uSaturation.value = 1.1;
    gradePass.uniforms.uShadowTint.value.set(0.95, 0.94, 1.06);
    gradePass.uniforms.uHighlightTint.value.set(1.09, 1.01, 0.91);
    gradePass.uniforms.uVignette.value = 0.2;
    bloomPass.strength = 0.26;
  } else if (preset === 'day') {
    gradePass.uniforms.uContrast.value = 1.04;
    gradePass.uniforms.uSaturation.value = 1.04;
    gradePass.uniforms.uShadowTint.value.set(0.97, 0.99, 1.03);
    gradePass.uniforms.uHighlightTint.value.set(1.02, 1.01, 0.99);
    gradePass.uniforms.uVignette.value = 0.14;
    bloomPass.strength = 0.18;
  } else {
    gradePass.uniforms.uContrast.value = 1.15;
    gradePass.uniforms.uSaturation.value = 1.0;
    gradePass.uniforms.uShadowTint.value.set(0.88, 0.95, 1.12);
    gradePass.uniforms.uHighlightTint.value.set(1.08, 0.98, 0.88);
    gradePass.uniforms.uVignette.value = 0.32;
    bloomPass.strength = 0.42;
  }
}

// World systems
const road = new CoastalRoad();
const world = new CoastalWorld(scene, renderer, road);
const car = new GTCoupe(scene);
car.onModelLoaded((template) => {
  world.upgradeTrafficWithModel(template);
});
const physics = new CarPhysics(road);
const audio = new CarAudio();

// App state
let started = false;
let cameraMode: CameraMode = 'chase';
let lastShiftSeen = -10;
let toastTimer = 0;
let fpsFrames = 0;
let fpsTime = 0;

// Smooth camera state
const camPos = new THREE.Vector3(0, 10, 0);
const camLook = new THREE.Vector3(0, 6, -20);
const _tmpAnchor = new THREE.Vector3();
const _tmpFwd = new THREE.Vector3();
const _tmpUp = new THREE.Vector3();
const _tmpRight = new THREE.Vector3();
const _cockpitLook = new THREE.Vector3();
let cockpitSwayX = 0;
let cockpitSwayZ = 0;
let lastCamMode: CameraMode = 'chase';

// Input state
const keys = new Set<string>();
function showToast(msg: string): void {
  toast.textContent = msg;
  toast.classList.remove('hidden');
  toastTimer = 2.0;
}

function setCameraMode(mode: CameraMode, notify = true): void {
  cameraMode = mode;
  camLabel.textContent = CAMERA_LABELS[mode];
  car.setCockpitHudVisible(mode === 'cockpit');
  if (notify) showToast(`Camera: ${CAMERA_LABELS[mode]}`);
}

function syncAssistButtons(): void {
  assistAbsBtn.classList.toggle('active', physics.assists.abs);
  assistTcsBtn.classList.toggle('active', physics.assists.tcs);
  assistEscBtn.classList.toggle('active', physics.assists.esc);
}

function toggleAssist(key: 'abs' | 'tcs' | 'esc'): void {
  physics.assists[key] = !physics.assists[key];
  syncAssistButtons();
  showToast(`${key.toUpperCase()} ${physics.assists[key] ? 'on' : 'off'}`);
}

function cycleLighting(): void {
  const idx = (LIGHTING_ORDER.indexOf(world.currentPreset) + 1) % LIGHTING_ORDER.length;
  world.applyPreset(LIGHTING_ORDER[idx]);
  physics.wetness = world.wetness;
  applyColorGradeForPreset(LIGHTING_ORDER[idx]);
  timeLabel.textContent = world.getPresetLabel();
  showToast(`Lighting: ${world.getPresetLabel()}`);
}
applyColorGradeForPreset('storm');
physics.wetness = world.wetness;

function toggleGearbox(): void {
  physics.autoGearbox = !physics.autoGearbox;
  gearboxLabel.textContent = physics.autoGearbox ? 'Auto' : 'Manual';
  showToast(physics.autoGearbox ? 'Automatic gearbox' : 'Manual gearbox (Q / E to shift)');
}

function toggleAudio(): void {
  audio.setMuted(!audio.muted);
  audioLabel.textContent = audio.muted ? 'Off' : 'On';
}

async function beginDriving(mode?: CameraMode): Promise<void> {
  started = true;
  if (mode) setCameraMode(mode, false);
  introOverlay.classList.add('hidden');
  hud.classList.remove('hidden');
  await audio.init();
}

startBtn.addEventListener('click', () => beginDriving('chase'));
introCamBtn.addEventListener('click', () => beginDriving('cockpit'));
camBtn.addEventListener('click', () => {
  const next = CAMERA_ORDER[(CAMERA_ORDER.indexOf(cameraMode) + 1) % CAMERA_ORDER.length];
  setCameraMode(next);
});
gearboxBtn.addEventListener('click', toggleGearbox);
audioBtn.addEventListener('click', toggleAudio);
timeBtn.addEventListener('click', cycleLighting);
paintBtn?.addEventListener('click', () => {
  const sw = car.cyclePaint();
  if (paintLabel) paintLabel.textContent = sw.name;
  showToast(`Paint: ${sw.name}`);
});
resetBtn.addEventListener('click', () => {
  physics.resetToRoad();
  showToast('Car reset to highway');
});
assistAbsBtn.addEventListener('click', () => toggleAssist('abs'));
assistTcsBtn.addEventListener('click', () => toggleAssist('tcs'));
assistEscBtn.addEventListener('click', () => toggleAssist('esc'));

window.addEventListener('keydown', (e) => {
  if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
    e.preventDefault();
  }
  const firstPress = !keys.has(e.code);
  keys.add(e.code);

  if (!started) {
    if (e.code === 'Enter' || e.code === 'Space') beginDriving();
    return;
  }

  if (!firstPress) return;
  if (e.code === 'KeyC') {
    const next = CAMERA_ORDER[(CAMERA_ORDER.indexOf(cameraMode) + 1) % CAMERA_ORDER.length];
    setCameraMode(next);
  } else if (e.code === 'KeyM') toggleGearbox();
  else if (e.code === 'KeyV') toggleAudio();
  else if (e.code === 'KeyT') cycleLighting();
  else if (e.code === 'KeyP') {
    const sw = car.cyclePaint();
    if (paintLabel) paintLabel.textContent = sw.name;
    showToast(`Paint: ${sw.name}`);
  }
  else if (e.code === 'KeyR') {
    physics.resetToRoad();
    showToast('Car reset to highway');
  } else if (e.code === 'KeyL') {
    car.headlightsOn = !car.headlightsOn;
    showToast(`Headlights ${car.headlightsOn ? 'on' : 'off'}`);
  } else if (e.code === 'KeyE') physics.shiftUp();
  else if (e.code === 'KeyQ') physics.shiftDown();
  else if (e.code === 'Digit1') toggleAssist('abs');
  else if (e.code === 'Digit2') toggleAssist('tcs');
  else if (e.code === 'Digit3') toggleAssist('esc');
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
  bloomPass.setSize(window.innerWidth, window.innerHeight);
});

function readInput(): CarInput {
  if (!started) return { throttle: 0, brake: 0, steer: 0, handbrake: false };
  const throttle = keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0;
  const brake = keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0;
  let steer = 0;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) steer += 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) steer -= 1;
  const handbrake = keys.has('Space');
  return { throttle, brake, steer, handbrake };
}

function drawMinimap(tel: CarTelemetry): void {
  const W = minimapCanvas.width;
  const H = minimapCanvas.height;
  const ctx = minimapCtx;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(10, 12, 16, 0.55)';
  ctx.fillRect(0, 0, W, H);

  const pad = 16;
  const b = road.bounds;
  const spanX = b.maxX - b.minX;
  const spanZ = b.maxZ - b.minZ;
  const scale = Math.min((W - pad * 2) / spanX, (H - pad * 2) / spanZ);
  const offX = (W - spanX * scale) * 0.5 - b.minX * scale;
  const offY = (H - spanZ * scale) * 0.5 - b.minZ * scale;

  const mapX = (x: number) => x * scale + offX;
  const mapY = (z: number) => z * scale + offY;

  // Draw road loop colored subtly by zone (highway / tunnel / bridge)
  for (let i = 0; i < road.sampleCount; i += 2) {
    const s0 = road.samples[i];
    const s1 = road.samples[(i + 2) % road.sampleCount];
    ctx.beginPath();
    ctx.moveTo(mapX(s0.pos.x), mapY(s0.pos.z));
    ctx.lineTo(mapX(s1.pos.x), mapY(s1.pos.z));
    ctx.lineWidth = 3.5;
    ctx.strokeStyle =
      s0.zone === 'tunnel'
        ? '#d49a3a'
        : s0.zone === 'bridge'
        ? '#7aa8cc'
        : 'rgba(232,234,237,0.34)';
    ctx.stroke();
  }

  // Traffic dots
  ctx.fillStyle = 'rgba(232,234,237,0.52)';
  for (const t of world.traffic) {
    ctx.beginPath();
    ctx.arc(mapX(t.position.x), mapY(t.position.z), 2.1, 0, Math.PI * 2);
    ctx.fill();
  }

  // Player heading chevron
  _tmpFwd.set(0, 0, -1).applyQuaternion(tel.quaternion);
  const heading = Math.atan2(_tmpFwd.x, -_tmpFwd.z);
  const px = mapX(tel.position.x);
  const py = mapY(tel.position.z);

  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(heading);
  ctx.fillStyle = '#e09a3e';
  ctx.beginPath();
  ctx.moveTo(0, -6.5);
  ctx.lineTo(4.5, 4.5);
  ctx.lineTo(0, 2);
  ctx.lineTo(-4.5, 4.5);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Compass cardinal
  const deg = (((heading * 180) / Math.PI) % 360 + 360) % 360;
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  headingLabel.textContent = dirs[Math.round(deg / 45) % 8];
}

function updateCamera(tel: CarTelemetry, dt: number, timeSec: number): void {
  _tmpFwd.set(0, 0, -1).applyQuaternion(tel.quaternion);
  _tmpUp.set(0, 1, 0).applyQuaternion(tel.quaternion);
  _tmpRight.set(1, 0, 0).applyQuaternion(tel.quaternion);

  if (!started) {
    // Scenic low-angle golden-hour orbit around the GT on the coastal cliff road
    const a = timeSec * 0.16;
    const dist = 6.2;
    camera.position.set(
      tel.position.x + Math.sin(a - 0.5) * dist,
      tel.position.y + 1.85 + Math.sin(timeSec * 0.35) * 0.18,
      tel.position.z + Math.cos(a - 0.5) * dist
    );
    camera.fov = 48;
    camera.updateProjectionMatrix();
    camera.lookAt(tel.position.x, tel.position.y + 0.55, tel.position.z - 0.6);
    return;
  }

  // Dynamic speed FOV adds visceral sense of velocity without artificial blur
  const baseFov = cameraMode === 'cockpit' ? 62 : cameraMode === 'chase' ? 56 : 64;
  const targetFov = baseFov + Math.min(13, (tel.speedKmh / 240) * 13);
  const fovAlpha = 1 - Math.exp(-5.0 * dt);
  camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, fovAlpha);
  camera.updateProjectionMatrix();

  if (cameraMode === 'chase') {
    // Flatten horizontal heading for chase camera so tiny road pitch bumps NEVER shake the camera!
    const flatFwd = _tmpFwd.clone();
    flatFwd.y = THREE.MathUtils.clamp(flatFwd.y, -0.08, 0.08);
    flatFwd.normalize();

    const chaseDist = 5.9 + Math.min(1.1, tel.speedKmh / 240);
    const targetPos = tel.position
      .clone()
      .addScaledVector(flatFwd, -chaseDist)
      .add(new THREE.Vector3(0, 2.18, 0));
    const targetLook = tel.position.clone().addScaledVector(flatFwd, 9.0).add(new THREE.Vector3(0, 0.68, 0));

    // Framerate-independent exponential damping (butter smooth on 60/75/120/144 Hz!)
    const posAlpha = 1 - Math.exp(-10.5 * dt);
    const lookAlpha = 1 - Math.exp(-16.0 * dt);
    camPos.lerp(targetPos, posAlpha);
    camLook.lerp(targetLook, lookAlpha);
    camera.position.copy(camPos);
    camera.lookAt(camLook);
  } else if (cameraMode === 'cockpit') {
    // Compute anchor directly from THIS frame's exact interpolated pose (zero 1-frame stale matrixWorld jitter!)
    _tmpAnchor.copy(car.cockpitAnchor.position).applyQuaternion(tel.quaternion).add(tel.position);
    // Smooth, subtly damped G-force head sway (no sharp spikes or buzzing)
    const swayAlpha = 1 - Math.exp(-7.5 * dt);
    const targetSwayX = THREE.MathUtils.clamp(-tel.gLat * 0.014, -0.022, 0.022);
    const targetSwayZ = THREE.MathUtils.clamp(-tel.gLong * 0.010, -0.016, 0.016);
    cockpitSwayX = THREE.MathUtils.lerp(cockpitSwayX, targetSwayX, swayAlpha);
    cockpitSwayZ = THREE.MathUtils.lerp(cockpitSwayZ, targetSwayZ, swayAlpha);
    _tmpAnchor.addScaledVector(_tmpRight, cockpitSwayX);
    _tmpAnchor.addScaledVector(_tmpFwd, cockpitSwayZ);
    camera.position.copy(_tmpAnchor);

    // Lightly stabilize cockpit horizon vertical pitch against tiny road micro-bumps
    const targetLookDir = _tmpFwd.clone().multiplyScalar(30).addScaledVector(_tmpUp, 0.35);
    if (lastCamMode !== 'cockpit') {
      _cockpitLook.copy(targetLookDir);
    } else {
      _cockpitLook.lerp(targetLookDir, 1 - Math.exp(-22.0 * dt));
    }
    camera.lookAt(_tmpAnchor.x + _cockpitLook.x, _tmpAnchor.y + _cockpitLook.y, _tmpAnchor.z + _cockpitLook.z);
  } else if (cameraMode === 'hood') {
    // Same-frame exact pose (fixes 1-frame matrixWorld vibration on hood view too)
    _tmpAnchor.copy(car.hoodAnchor.position).applyQuaternion(tel.quaternion).add(tel.position);
    camera.position.copy(_tmpAnchor);
    camera.lookAt(_tmpAnchor.clone().addScaledVector(_tmpFwd, 34).addScaledVector(_tmpUp, -0.8));
  } else {
    // Same-frame exact pose (fixes 1-frame matrixWorld vibration on bumper view too)
    _tmpAnchor.copy(car.bumperAnchor.position).applyQuaternion(tel.quaternion).add(tel.position);
    camera.position.copy(_tmpAnchor);
    camera.lookAt(_tmpAnchor.clone().addScaledVector(_tmpFwd, 36).addScaledVector(_tmpUp, 0.25));
  }
  lastCamMode = cameraMode;
}

function updateHUD(tel: CarTelemetry, dt: number): void {
  speedVal.textContent = `${Math.round(tel.speedKmh)}`;
  gearVal.textContent = tel.gear === -1 ? 'R' : tel.gear === 0 ? 'N' : `${tel.gear}`;
  rpmVal.textContent = `${Math.round(tel.rpm)} rpm`;

  const rpmFrac = Math.max(0, Math.min(1, tel.rpm / 8000));
  rpmArc.style.strokeDashoffset = `${ARC_TOTAL_LEN * (1 - rpmFrac)}`;
  rpmArc.setAttribute('stroke', tel.rpm > 7250 ? '#d94a38' : '#e09a3e');

  // G-force ball
  const gx = THREE.MathUtils.clamp(-tel.gLat * 18, -22, 22);
  const gy = THREE.MathUtils.clamp(tel.gLong * 18, -22, 22);
  gforceDot.setAttribute('cx', `${32 + gx}`);
  gforceDot.setAttribute('cy', `${32 + gy}`);
  gforceReadout.textContent = `${Math.hypot(tel.gLat, tel.gLong).toFixed(1)} G`;

  // Pedal telemetry
  barThrottle.style.width = `${Math.round(tel.throttleApplied * 100)}%`;
  barBrake.style.width = `${Math.round(tel.brakeApplied * 100)}%`;
  const steerPct = 50 - (tel.steerAngle / 0.55) * 44;
  barSteer.style.left = `${THREE.MathUtils.clamp(steerPct, 4, 96)}%`;

  // Live amber assist intervention flashes + automatic Drift scenario readout
  assistAbsBtn.classList.toggle('intervening', tel.assistsActive.abs);
  assistTcsBtn.classList.toggle('intervening', tel.assistsActive.tcs);
  assistEscBtn.classList.toggle('intervening', tel.assistsActive.esc);
  if (driftBadge && driftLblEl && driftAngleEl && driftScoreEl) {
    if (tel.isDrifting) {
      const labels: Record<string, string> = {
        handbrake: 'Handbrake drift',
        power: 'Power oversteer',
        wet: 'Wet slip',
        trailbrake: 'Trail-brake drift',
        shoulder: 'Shoulder slip',
        limit: 'Oversteer',
        none: 'Drift',
      };
      driftBadge.classList.remove('hidden');
      driftLblEl.textContent = labels[tel.driftScenario] || 'Drift';
      driftAngleEl.textContent = `${Math.round(Math.abs(tel.driftAngleDeg))}°`;
      driftScoreEl.textContent = `${tel.driftScore.toLocaleString()} pts`;
    } else {
      driftBadge.classList.add('hidden');
    }
  }

  // Zone & trip stats
  zoneLabel.textContent =
    tel.zone === 'tunnel' ? 'Headland Tunnel' : tel.zone === 'bridge' ? 'Pacific Bay Bridge' : 'Pacific Highway';
  zoneDot.style.background = tel.zone === 'tunnel' ? '#e09a3e' : tel.zone === 'bridge' ? '#7aa8cc' : '#5ab883';
  distanceLabel.textContent = `${(tel.distanceMeters / 1000).toFixed(2)} km`;
  topspeedLabel.textContent = `Peak ${Math.round(tel.peakSpeedKmh)} km/h`;

  drawMinimap(tel);

  // Toast auto-hide
  if (toastTimer > 0) {
    toastTimer -= dt;
    if (toastTimer <= 0) toast.classList.add('hidden');
  }
}

// Boot Jolt WASM physics & start animation loop
let lastFrame = performance.now();

physics.init(world.traffic).then(() => {
  const initialTel = physics.step(1 / 60, { throttle: 0, brake: 0, steer: 0, handbrake: false }, world.traffic);
  car.update(initialTel, 1 / 60, false);

  const animate = (now: number) => {
    requestAnimationFrame(animate);
    const dt = Math.min(0.05, Math.max(0.001, (now - lastFrame) / 1000));
    lastFrame = now;
    const timeSec = now * 0.001;

    const input = readInput();
    const tel = physics.step(dt, input, world.traffic);
    world.updateTraffic(dt, tel.position, tel.roadS);

    const inTunnel = tel.zone === 'tunnel';
    const isNightOrTunnel = world.currentPreset === 'night' || world.currentPreset === 'storm' || inTunnel;
    world.updateVisuals(timeSec, inTunnel, tel.position);
    car.update(tel, dt, isNightOrTunnel);
    updateCamera(tel, dt, timeSec);
    updateWindshieldRain(dt, tel.speedKmh, started && cameraMode === 'cockpit' && world.currentPreset === 'storm' && !inTunnel, timeSec);

    gradePass.uniforms.uTime.value = timeSec;
    gradePass.uniforms.uSpeedNorm.value = Math.min(1, Math.max(0, (tel.speedKmh - 110) / 140));

    if (started) {
      updateHUD(tel, dt);
      audio.update({
        rpm: tel.rpm,
        throttle: tel.throttleApplied,
        speedKmh: tel.speedKmh,
        tireSlip: tel.tireSlipMax,
        inTunnel,
        revLimiter: tel.revLimiter,
        puddleDepth: tel.maxPuddleDepth,
        dt,
      });
      if (tel.lastShiftTime !== lastShiftSeen && lastShiftSeen >= 0) {
        audio.playGearShift();
      }
      lastShiftSeen = tel.lastShiftTime;
      if (tel.impactStrength > 0.12) {
        audio.playImpact(tel.impactStrength);
      }
      const exPop = car.consumeExhaustPop();
      if (exPop > 0) {
        audio.playExhaustPop(exPop);
      }
    }

    fpsFrames++;
    fpsTime += dt;
    if (fpsTime >= 0.5) {
      fpsLabel.textContent = `${Math.round(fpsFrames / fpsTime)} fps`;
      fpsFrames = 0;
      fpsTime = 0;
    }

    composer.render();
  };

  requestAnimationFrame(animate);
}).catch((err) => {
  console.error('Failed to initialize Jolt Physics:', err);
  showToast('Physics init error — check console');
});
