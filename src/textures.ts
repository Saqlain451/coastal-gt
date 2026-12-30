import * as THREE from 'three';

function hash2(x: number, y: number): number {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function configureTexture(
  canvas: HTMLCanvasElement,
  isColor: boolean,
  anisotropy: number,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export interface PBRSet {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

/**
 * Generates sharp procedural coastal highway asphalt PBR maps:
 * - Two travel lanes with realistic darker tire-wear tracks
 * - Solid white edge lines + rumble strip blocks
 * - Double amber center lines (authentic Pacific Coast Highway)
 * - Aggregate stone grain & micro normal/roughness
 */
export function createAsphaltTextures(maxAnisotropy: number): PBRSet {
  const W = 1024;
  const H = 1024;
  const [albedoC, aCtx] = makeCanvas(W, H);
  const [normalC, nCtx] = makeCanvas(W, H);
  const [roughC, rCtx] = makeCanvas(W, H);

  // Base weathered asphalt
  aCtx.fillStyle = '#36393f';
  aCtx.fillRect(0, 0, W, H);
  nCtx.fillStyle = 'rgb(128,128,255)';
  nCtx.fillRect(0, 0, W, H);
  rCtx.fillStyle = '#d4d4d4'; // ~0.83 roughness base
  rCtx.fillRect(0, 0, W, H);

  // Subtle longitudinal tire-wear grooves (brighter/smoother slightly in centers of lanes)
  const laneCenters = [W * 0.31, W * 0.69];
  for (const cx of laneCenters) {
    for (const wheelOff of [-W * 0.055, W * 0.055]) {
      const grad = aCtx.createLinearGradient(cx + wheelOff - 42, 0, cx + wheelOff + 42, 0);
      grad.addColorStop(0, 'rgba(26,28,32,0)');
      grad.addColorStop(0.5, 'rgba(24,26,30,0.42)');
      grad.addColorStop(1, 'rgba(26,28,32,0)');
      aCtx.fillStyle = grad;
      aCtx.fillRect(cx + wheelOff - 42, 0, 84, H);

      // Slightly lower roughness where tires polish aggregate
      const rGrad = rCtx.createLinearGradient(cx + wheelOff - 42, 0, cx + wheelOff + 42, 0);
      rGrad.addColorStop(0, 'rgba(150,150,150,0)');
      rGrad.addColorStop(0.5, 'rgba(120,120,120,0.45)');
      rGrad.addColorStop(1, 'rgba(150,150,150,0)');
      rCtx.fillStyle = rGrad;
      rCtx.fillRect(cx + wheelOff - 42, 0, 84, H);
    }
  }

  // Slightly dustier/lighter outer shoulders
  const leftSh = aCtx.createLinearGradient(0, 0, W * 0.14, 0);
  leftSh.addColorStop(0, 'rgba(116,110,98,0.45)');
  leftSh.addColorStop(1, 'rgba(116,110,98,0)');
  aCtx.fillStyle = leftSh;
  aCtx.fillRect(0, 0, W * 0.14, H);

  const rightSh = aCtx.createLinearGradient(W * 0.86, 0, W, 0);
  rightSh.addColorStop(0, 'rgba(116,110,98,0)');
  rightSh.addColorStop(1, 'rgba(116,110,98,0.45)');
  aCtx.fillStyle = rightSh;
  aCtx.fillRect(W * 0.86, 0, W * 0.14, H);

  // Fine stone aggregate speckling (fast ImageData pass)
  const aImg = aCtx.getImageData(0, 0, W, H);
  const nImg = nCtx.getImageData(0, 0, W, H);
  const rImg = rCtx.getImageData(0, 0, W, H);
  const ad = aImg.data;
  const nd = nImg.data;
  const rd = rImg.data;

  for (let y = 0; y < H; y++) {
    const seamFactor = Math.abs((y % 256) - 128) < 2 ? 0.85 : 1.0;
    for (let x = 0; x < W; x++) {
      const idx = (y * W + x) * 4;
      const g1 = hash2(x * 0.7, y * 0.7) - 0.5;
      const g2 = hash2(Math.floor(x / 3), Math.floor(y / 3)) - 0.5;
      const grain = (g1 * 22 + g2 * 12) * seamFactor;

      ad[idx] = Math.max(0, Math.min(255, ad[idx] * seamFactor + grain));
      ad[idx + 1] = Math.max(0, Math.min(255, ad[idx + 1] * seamFactor + grain));
      ad[idx + 2] = Math.max(0, Math.min(255, ad[idx + 2] * seamFactor + grain));

      const nx = Math.max(0, Math.min(255, 128 + (hash2(x + 1, y) - hash2(x - 1, y)) * 46));
      const ny = Math.max(0, Math.min(255, 128 + (hash2(x, y + 1) - hash2(x, y - 1)) * 46));
      nd[idx] = nx;
      nd[idx + 1] = ny;
      nd[idx + 2] = 240;

      rd[idx] = rd[idx + 1] = rd[idx + 2] = Math.max(95, Math.min(248, rd[idx] + g1 * 28));
    }
  }
  aCtx.putImageData(aImg, 0, 0);
  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  // Subtle tar crack lines
  aCtx.strokeStyle = 'rgba(18,19,22,0.55)';
  aCtx.lineWidth = 2;
  aCtx.beginPath();
  aCtx.moveTo(W * 0.22, 0);
  aCtx.bezierCurveTo(W * 0.25, H * 0.3, W * 0.19, H * 0.65, W * 0.23, H);
  aCtx.stroke();

  // Solid white outer lane edge lines
  aCtx.fillStyle = '#dde0e2';
  const edgeOffset = W * 0.125;
  aCtx.fillRect(edgeOffset - 7, 0, 14, H);
  aCtx.fillRect(W - edgeOffset - 7, 0, 14, H);

  // Painted paint-grit roughness on markings
  rCtx.fillStyle = '#9e9e9e';
  rCtx.fillRect(edgeOffset - 7, 0, 14, H);
  rCtx.fillRect(W - edgeOffset - 7, 0, 14, H);

  // Rumble strip grooves just outside the white edge lines
  for (let y = 0; y < H; y += 28) {
    aCtx.fillStyle = 'rgba(22,24,28,0.65)';
    aCtx.fillRect(edgeOffset - 30, y, 18, 12);
    aCtx.fillRect(W - edgeOffset + 12, y, 18, 12);
    nCtx.fillStyle = 'rgb(128,96,245)';
    nCtx.fillRect(edgeOffset - 30, y, 18, 6);
    nCtx.fillRect(W - edgeOffset + 12, y, 18, 6);
    nCtx.fillStyle = 'rgb(128,160,245)';
    nCtx.fillRect(edgeOffset - 30, y + 6, 18, 6);
    nCtx.fillRect(W - edgeOffset + 12, y + 6, 18, 6);
  }

  // Double amber Pacific Coast Highway centerline
  aCtx.fillStyle = '#d49a3a';
  aCtx.fillRect(W / 2 - 14, 0, 9, H);
  aCtx.fillRect(W / 2 + 5, 0, 9, H);

  // Slight realistic dashed wear breaks on paint
  for (let i = 0; i < 65; i++) {
    const px = hash2(i, 3.1) > 0.5 ? W / 2 - 14 : W / 2 + 5;
    const py = hash2(i, 7.7) * H;
    aCtx.fillStyle = 'rgba(54,57,63,0.45)';
    aCtx.fillRect(px, py, 10, 4 + hash2(i, 9.2) * 14);
  }

  return {
    map: configureTexture(albedoC, true, maxAnisotropy, 1, 1),
    normalMap: configureTexture(normalC, false, maxAnisotropy, 1, 1),
    roughnessMap: configureTexture(roughC, false, maxAnisotropy, 1, 1),
  };
}

export function createConcreteTextures(maxAnisotropy: number, repeatX = 4, repeatY = 2): PBRSet {
  const S = 512;
  const [aC, aCtx] = makeCanvas(S, S);
  const [nC, nCtx] = makeCanvas(S, S);
  const [rC, rCtx] = makeCanvas(S, S);

  aCtx.fillStyle = '#737678';
  aCtx.fillRect(0, 0, S, S);
  nCtx.fillStyle = 'rgb(128,128,255)';
  nCtx.fillRect(0, 0, S, S);
  rCtx.fillStyle = '#dadada';
  rCtx.fillRect(0, 0, S, S);

  // Vertical formwork panels & horizontal staining
  for (let x = 0; x < S; x += 128) {
    aCtx.fillStyle = 'rgba(30,32,34,0.22)';
    aCtx.fillRect(x, 0, 3, S);
    nCtx.fillStyle = 'rgb(100,128,248)';
    nCtx.fillRect(x, 0, 3, S);
  }

  const grad = aCtx.createLinearGradient(0, S, 0, S * 0.5);
  grad.addColorStop(0, 'rgba(32,30,28,0.48)');
  grad.addColorStop(1, 'rgba(32,30,28,0)');
  aCtx.fillStyle = grad;
  aCtx.fillRect(0, S * 0.5, S, S * 0.5);

  const aImg = aCtx.getImageData(0, 0, S, S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const idx = (y * S + x) * 4;
      const g = (hash2(x * 0.6, y * 0.6) - 0.5) * 18;
      aImg.data[idx] = Math.max(0, Math.min(255, aImg.data[idx] + g));
      aImg.data[idx + 1] = Math.max(0, Math.min(255, aImg.data[idx + 1] + g));
      aImg.data[idx + 2] = Math.max(0, Math.min(255, aImg.data[idx + 2] + g));
    }
  }
  aCtx.putImageData(aImg, 0, 0);

  return {
    map: configureTexture(aC, true, maxAnisotropy, repeatX, repeatY),
    normalMap: configureTexture(nC, false, maxAnisotropy, repeatX, repeatY),
    roughnessMap: configureTexture(rC, false, maxAnisotropy, repeatX, repeatY),
  };
}

export function createRockTextures(maxAnisotropy: number): PBRSet {
  const S = 512;
  const [aC, aCtx] = makeCanvas(S, S);
  const [nC, nCtx] = makeCanvas(S, S);
  const [rC, rCtx] = makeCanvas(S, S);

  const aImg = aCtx.createImageData(S, S);
  const nImg = nCtx.createImageData(S, S);
  const rImg = rCtx.createImageData(S, S);

  // Tileable multi-octave fractured granite/basalt heightfield (NO artificial horizontal stripes!)
  const heights = new Float32Array(S * S);
  const cracks = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const nx = x / S;
      const ny = y / S;
      const wx = fbm2(nx * 5.0 + 2.1, ny * 5.0 + 7.3, 3) * 0.25;
      const wy = fbm2(nx * 5.0 + 9.4, ny * 5.0 + 1.7, 3) * 0.25;
      const macro = fbm2((nx + wx) * 6.0, (ny + wy) * 6.0, 4);
      const ridge = 1.0 - Math.abs(fbm2((nx + wy) * 10.0 + 4.2, (ny - wx) * 10.0 + 3.8, 3) * 2.0 - 1.0);
      const crack = Math.pow(ridge, 6.0);
      const grit = (hash2(x * 1.1, y * 1.1) - 0.5) * 0.12;
      heights[y * S + x] = Math.max(0, Math.min(1, macro * 0.72 + (1 - crack) * 0.22 + grit));
      cracks[y * S + x] = crack;
    }
  }

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const idx = (y * S + x) * 4;
      const h = heights[y * S + x];
      const crack = cracks[y * S + x];
      const lichen = fbm2((x / S) * 14.0 + 19.2, (y / S) * 14.0 + 5.7, 3);
      const grain = (hash2(x * 0.9, y * 0.9) - 0.5) * 14;

      let r = 88 + h * 62 + grain;
      let g = 86 + h * 58 + grain;
      let b = 82 + h * 52 + grain;

      const fissureAO = 1.0 - crack * 0.58;
      r *= fissureAO;
      g *= fissureAO;
      b *= fissureAO;

      if (lichen > 0.62 && crack < 0.25) {
        const lm = Math.min(1, (lichen - 0.62) * 3.8);
        r = r * (1 - lm * 0.45) + 112 * (lm * 0.45);
        g = g * (1 - lm * 0.45) + 120 * (lm * 0.45);
        b = b * (1 - lm * 0.45) + 96 * (lm * 0.45);
      }

      aImg.data[idx] = Math.max(18, Math.min(220, r));
      aImg.data[idx + 1] = Math.max(18, Math.min(220, g));
      aImg.data[idx + 2] = Math.max(18, Math.min(220, b));
      aImg.data[idx + 3] = 255;

      const hx0 = heights[y * S + ((x - 1 + S) % S)];
      const hx1 = heights[y * S + ((x + 1) % S)];
      const hy0 = heights[((y - 1 + S) % S) * S + x];
      const hy1 = heights[((y + 1) % S) * S + x];
      nImg.data[idx] = Math.max(0, Math.min(255, 128 + (hx0 - hx1) * 420));
      nImg.data[idx + 1] = Math.max(0, Math.min(255, 128 + (hy0 - hy1) * 420));
      nImg.data[idx + 2] = 232;
      nImg.data[idx + 3] = 255;

      const rough = THREE.MathUtils.lerp(182, 242, Math.max(crack, lichen > 0.62 ? 0.6 : 0));
      rImg.data[idx] = rImg.data[idx + 1] = rImg.data[idx + 2] = Math.round(rough);
      rImg.data[idx + 3] = 255;
    }
  }
  aCtx.putImageData(aImg, 0, 0);
  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: configureTexture(aC, true, maxAnisotropy, 1, 1),
    normalMap: configureTexture(nC, false, maxAnisotropy, 1, 1),
    roughnessMap: configureTexture(rC, false, maxAnisotropy, 1, 1),
  };
}

function valueNoise2(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi);
  const b = hash2(xi + 1, yi);
  const c = hash2(xi, yi + 1);
  const d = hash2(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbm2(x: number, y: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amp * valueNoise2(x * freq, y * freq);
    freq *= 2.02;
    amp *= 0.5;
  }
  return sum;
}

/**
 * Procedural coastal hillside / chaparral PBR texture set (golden grass + olive scrub + grit soil)
 * Designed to eliminate horizontal striping on large embankment meshes.
 */
export function createHillsideTextures(maxAnisotropy: number): PBRSet {
  const S = 512;
  const [aC, aCtx] = makeCanvas(S, S);
  const [nC, nCtx] = makeCanvas(S, S);
  const [rC, rCtx] = makeCanvas(S, S);

  const aImg = aCtx.createImageData(S, S);
  const nImg = nCtx.createImageData(S, S);
  const rImg = rCtx.createImageData(S, S);

  const heights = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      // Seamless periodic sampling blend via fbm on wrapped coords
      const nx = x / S;
      const ny = y / S;
      const h = fbm2(nx * 10, ny * 10, 4) * 0.72 + hash2(x * 0.9, y * 0.9) * 0.28;
      heights[y * S + x] = h;
    }
  }

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const idx = (y * S + x) * 4;
      const h = heights[y * S + x];
      const scrub = fbm2((x / S) * 6 + 13.7, (y / S) * 6 + 4.1, 3);

      // Blend sandy ochre earth, dry golden coastal grass, and muted olive scrub
      let r = 114 + h * 46;
      let g = 104 + h * 36;
      let b = 74 + h * 24;
      if (scrub > 0.54) {
        const k = Math.min(1, (scrub - 0.54) * 3.5);
        r = r * (1 - k) + (68 + h * 24) * k;
        g = g * (1 - k) + (88 + h * 28) * k;
        b = b * (1 - k) + (52 + h * 18) * k;
      }

      aImg.data[idx] = Math.max(20, Math.min(240, r));
      aImg.data[idx + 1] = Math.max(20, Math.min(240, g));
      aImg.data[idx + 2] = Math.max(18, Math.min(230, b));
      aImg.data[idx + 3] = 255;

      const hx0 = heights[y * S + ((x - 1 + S) % S)];
      const hx1 = heights[y * S + ((x + 1) % S)];
      const hy0 = heights[((y - 1 + S) % S) * S + x];
      const hy1 = heights[((y + 1) % S) * S + x];
      nImg.data[idx] = Math.max(0, Math.min(255, 128 + (hx0 - hx1) * 260));
      nImg.data[idx + 1] = Math.max(0, Math.min(255, 128 + (hy0 - hy1) * 260));
      nImg.data[idx + 2] = 235;
      nImg.data[idx + 3] = 255;

      const rv = Math.max(175, Math.min(250, 210 + (0.5 - h) * 55));
      rImg.data[idx] = rImg.data[idx + 1] = rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }
  aCtx.putImageData(aImg, 0, 0);
  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: configureTexture(aC, true, maxAnisotropy, 1, 1),
    normalMap: configureTexture(nC, false, maxAnisotropy, 1, 1),
    roughnessMap: configureTexture(rC, false, maxAnisotropy, 1, 1),
  };
}

/**
 * Procedural fibrous pine/redwood bark PBR set
 */
export function createBarkTextures(maxAnisotropy: number): PBRSet {
  const S = 256;
  const [aC, aCtx] = makeCanvas(S, S);
  const [nC, nCtx] = makeCanvas(S, S);
  const [rC, rCtx] = makeCanvas(S, S);

  const aImg = aCtx.createImageData(S, S);
  const nImg = nCtx.createImageData(S, S);
  const rImg = rCtx.createImageData(S, S);

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const idx = (y * S + x) * 4;
      const ridge = Math.sin(x * 0.34 + fbm2(x * 0.08, y * 0.025, 3) * 5.0) * 0.5 + 0.5;
      const grit = (hash2(x, y) - 0.5) * 0.16;
      const h = Math.max(0, Math.min(1, ridge * 0.8 + grit));

      aImg.data[idx] = Math.round(52 + h * 54);
      aImg.data[idx + 1] = Math.round(38 + h * 40);
      aImg.data[idx + 2] = Math.round(28 + h * 28);
      aImg.data[idx + 3] = 255;

      const ddx = Math.cos(x * 0.34 + fbm2(x * 0.08, y * 0.025, 3) * 5.0) * 75;
      nImg.data[idx] = Math.max(0, Math.min(255, 128 - ddx));
      nImg.data[idx + 1] = 128;
      nImg.data[idx + 2] = 235;
      nImg.data[idx + 3] = 255;

      const rv = Math.round(205 + (1 - h) * 45);
      rImg.data[idx] = rImg.data[idx + 1] = rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }
  aCtx.putImageData(aImg, 0, 0);
  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: configureTexture(aC, true, maxAnisotropy, 2, 3),
    normalMap: configureTexture(nC, false, maxAnisotropy, 2, 3),
    roughnessMap: configureTexture(rC, false, maxAnisotropy, 2, 3),
  };
}

/**
 * Procedural 2x2 diagonal twill carbon-fiber weave PBR set for GT Coupe aero & cockpit trim
 */
export function createCarbonTextures(maxAnisotropy: number): PBRSet {
  const S = 128;
  const [aC, aCtx] = makeCanvas(S, S);
  const [nC, nCtx] = makeCanvas(S, S);
  const [rC, rCtx] = makeCanvas(S, S);

  const aImg = aCtx.createImageData(S, S);
  const nImg = nCtx.createImageData(S, S);
  const rImg = rCtx.createImageData(S, S);

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const idx = (y * S + x) * 4;
      const cell = (Math.floor(x / 8) + Math.floor(y / 8)) % 4;
      const warp = cell < 2;
      const sheen = warp
        ? 0.55 + Math.sin(((y % 8) / 8) * Math.PI) * 0.45
        : 0.35 + Math.sin(((x % 8) / 8) * Math.PI) * 0.35;

      const c = Math.round(18 + sheen * 32);
      aImg.data[idx] = c;
      aImg.data[idx + 1] = c + 2;
      aImg.data[idx + 2] = c + 5;
      aImg.data[idx + 3] = 255;

      nImg.data[idx] = Math.round(warp ? 128 : 128 + Math.cos(((x % 8) / 8) * Math.PI) * 32);
      nImg.data[idx + 1] = Math.round(warp ? 128 + Math.cos(((y % 8) / 8) * Math.PI) * 32 : 128);
      nImg.data[idx + 2] = 240;
      nImg.data[idx + 3] = 255;

      const rv = Math.round(warp ? 78 : 118);
      rImg.data[idx] = rImg.data[idx + 1] = rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }
  aCtx.putImageData(aImg, 0, 0);
  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: configureTexture(aC, true, maxAnisotropy, 6, 6),
    normalMap: configureTexture(nC, false, maxAnisotropy, 6, 6),
    roughnessMap: configureTexture(rC, false, maxAnisotropy, 6, 6),
  };
}

/**
 * Procedural highway chevron curve-warning sign texture (black/amber arrow)
 */
export function createChevronTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const W = 256;
  const H = 256;
  const [c, ctx] = makeCanvas(W, H);
  ctx.fillStyle = '#e09a32';
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = '#181a1d';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, W - 10, H - 10);

  // Bold chevron arrow pointing right (rotate board Y as needed for left/right curves)
  ctx.fillStyle = '#15171a';
  ctx.beginPath();
  ctx.moveTo(56, 28);
  ctx.lineTo(132, 28);
  ctx.lineTo(208, 128);
  ctx.lineTo(132, 228);
  ctx.lineTo(56, 228);
  ctx.lineTo(132, 128);
  ctx.closePath();
  ctx.fill();

  return configureTexture(c, true, maxAnisotropy, 1, 1);
}

/**
 * Soft contact AO shadow blob placed directly under car & traffic chassis
 * so tires feel grounded even inside tunnel/ambient shade.
 */
export function createContactShadowTexture(): THREE.CanvasTexture {
  const W = 256;
  const H = 512;
  const [c, ctx] = makeCanvas(W, H);
  ctx.clearRect(0, 0, W, H);
  const grad = ctx.createRadialGradient(W / 2, H / 2, 18, W / 2, H / 2, H * 0.44);
  grad.addColorStop(0, 'rgba(6, 7, 10, 0.72)');
  grad.addColorStop(0.55, 'rgba(6, 7, 10, 0.36)');
  grad.addColorStop(1, 'rgba(6, 7, 10, 0)');
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.scale(0.58, 1.0);
  ctx.translate(-W / 2, -H / 2);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Procedural wet coastal mud / clay / gravel verge PBR texture set:
 * - Rich dark mud ruts, gravel grit & standing glossy puddle streaks (low roughness!)
 */
export function createMudTextures(maxAnisotropy: number): PBRSet {
  const S = 512;
  const [aC, aCtx] = makeCanvas(S, S);
  const [nC, nCtx] = makeCanvas(S, S);
  const [rC, rCtx] = makeCanvas(S, S);

  const aImg = aCtx.createImageData(S, S);
  const nImg = nCtx.createImageData(S, S);
  const rImg = rCtx.createImageData(S, S);

  const heights = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const nx = x / S;
      const ny = y / S;
      // Organic mud lumps + faint tire/drainage runoff ruts
      const ruts = Math.sin(nx * Math.PI * 6 + fbm2(nx * 4, ny * 4, 2) * 1.4) * 0.14;
      const lump = fbm2(nx * 14, ny * 14, 4) * 0.65;
      const pebbles = hash2(x * 1.3, y * 1.3) * 0.21;
      heights[y * S + x] = Math.max(0, Math.min(1, lump + ruts + pebbles));
    }
  }

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const idx = (y * S + x) * 4;
      const h = heights[y * S + x];
      // Low depressions collect shiny wet water puddles -> darker albedo + very low roughness!
      const puddle = Math.max(0, Math.min(1, (0.42 - h) * 4.2));
      const baseR = 82 + h * 46;
      const baseG = 62 + h * 34;
      const baseB = 44 + h * 24;

      aImg.data[idx] = Math.round(baseR * (1 - puddle * 0.56));
      aImg.data[idx + 1] = Math.round(baseG * (1 - puddle * 0.56));
      aImg.data[idx + 2] = Math.round(baseB * (1 - puddle * 0.52));
      aImg.data[idx + 3] = 255;

      const hx0 = heights[y * S + ((x - 1 + S) % S)];
      const hx1 = heights[y * S + ((x + 1) % S)];
      const hy0 = heights[((y - 1 + S) % S) * S + x];
      const hy1 = heights[((y + 1) % S) * S + x];
      const flat = 1 - puddle * 0.88;
      nImg.data[idx] = Math.max(0, Math.min(255, 128 + (hx0 - hx1) * 320 * flat));
      nImg.data[idx + 1] = Math.max(0, Math.min(255, 128 + (hy0 - hy1) * 320 * flat));
      nImg.data[idx + 2] = 238;
      nImg.data[idx + 3] = 255;

      // Mirror-glossy mud puddles (roughness ~0.10..0.18) vs damp mud clumps (~0.78)
      const rough = THREE.MathUtils.lerp(205, 30, puddle);
      rImg.data[idx] = rImg.data[idx + 1] = rImg.data[idx + 2] = Math.round(rough);
      rImg.data[idx + 3] = 255;
    }
  }
  aCtx.putImageData(aImg, 0, 0);
  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: configureTexture(aC, true, maxAnisotropy, 1, 1),
    normalMap: configureTexture(nC, false, maxAnisotropy, 1, 1),
    roughnessMap: configureTexture(rC, false, maxAnisotropy, 1, 1),
  };
}

/**
 * Soft multi-lobe volumetric sea mist / low coastal cloud texture
 */
export function createMistTexture(): THREE.CanvasTexture {
  const S = 256;
  const [c, ctx] = makeCanvas(S, S);
  ctx.clearRect(0, 0, S, S);
  const lobes = [
    [128, 128, 96, 0.34],
    [88, 140, 70, 0.24],
    [172, 134, 74, 0.24],
    [128, 98, 66, 0.18],
  ];
  for (const [cx, cy, r, a] of lobes) {
    const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, r);
    g.addColorStop(0, `rgba(218, 228, 238, ${a})`);
    g.addColorStop(0.55, `rgba(198, 212, 226, ${a * 0.42})`);
    g.addColorStop(1, 'rgba(185, 200, 218, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Procedural human skin PBR texture set:
 * - Warm natural skin albedo with subtle cheek/subsurface blush variation
 * - Fine micro-pore normal map
 * - Realistic soft dermal roughness (~0.48..0.62, never shiny plastic!)
 */
export function createSkinTextures(maxAnisotropy: number): PBRSet {
  const S = 256;
  const [aC, aCtx] = makeCanvas(S, S);
  const [nC, nCtx] = makeCanvas(S, S);
  const [rC, rCtx] = makeCanvas(S, S);

  const aImg = aCtx.createImageData(S, S);
  const nImg = nCtx.createImageData(S, S);
  const rImg = rCtx.createImageData(S, S);

  const pores = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      pores[y * S + x] = fbm2(x * 0.25, y * 0.25, 3) * 0.55 + hash2(x * 1.1, y * 1.1) * 0.45;
    }
  }

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const idx = (y * S + x) * 4;
      const p = pores[y * S + x];
      const warmth = fbm2(x * 0.04, y * 0.04, 2);

      // Warm realistic olive-peach human skin tone with subtle mottling
      aImg.data[idx] = Math.round(188 + warmth * 22 + (p - 0.5) * 14);
      aImg.data[idx + 1] = Math.round(140 + warmth * 16 + (p - 0.5) * 12);
      aImg.data[idx + 2] = Math.round(112 + warmth * 12 + (p - 0.5) * 10);
      aImg.data[idx + 3] = 255;

      const hx0 = pores[y * S + ((x - 1 + S) % S)];
      const hx1 = pores[y * S + ((x + 1) % S)];
      const hy0 = pores[((y - 1 + S) % S) * S + x];
      const hy1 = pores[((y + 1) % S) * S + x];
      nImg.data[idx] = Math.max(0, Math.min(255, 128 + (hx0 - hx1) * 75));
      nImg.data[idx + 1] = Math.max(0, Math.min(255, 128 + (hy0 - hy1) * 75));
      nImg.data[idx + 2] = 246;
      nImg.data[idx + 3] = 255;

      // Soft skin specular response (slightly lower roughness over natural oil zones)
      const rv = Math.round(126 + (1 - warmth) * 28 + (p - 0.5) * 18);
      rImg.data[idx] = rImg.data[idx + 1] = rImg.data[idx + 2] = Math.max(110, Math.min(180, rv));
      rImg.data[idx + 3] = 255;
    }
  }
  aCtx.putImageData(aImg, 0, 0);
  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: configureTexture(aC, true, maxAnisotropy, 1, 1),
    normalMap: configureTexture(nC, false, maxAnisotropy, 1, 1),
    roughnessMap: configureTexture(rC, false, maxAnisotropy, 1, 1),
  };
}

/**
 * Procedural woven Alcantara / racing jacket fabric PBR texture set
 */
export function createFabricTextures(maxAnisotropy: number): PBRSet {
  const S = 256;
  const [aC, aCtx] = makeCanvas(S, S);
  const [nC, nCtx] = makeCanvas(S, S);
  const [rC, rCtx] = makeCanvas(S, S);

  const aImg = aCtx.createImageData(S, S);
  const nImg = nCtx.createImageData(S, S);
  const rImg = rCtx.createImageData(S, S);

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const idx = (y * S + x) * 4;
      const wx = Math.sin(x * 1.4) * 0.5 + 0.5;
      const wy = Math.sin(y * 1.4) * 0.5 + 0.5;
      const weave = (wx * wy) * 0.6 + (hash2(x, y) - 0.5) * 0.25;

      // Tailored dark charcoal-espresso leather/fabric racing jacket tone
      aImg.data[idx] = Math.round(38 + weave * 20);
      aImg.data[idx + 1] = Math.round(41 + weave * 21);
      aImg.data[idx + 2] = Math.round(46 + weave * 22);
      aImg.data[idx + 3] = 255;

      nImg.data[idx] = Math.round(128 + Math.cos(x * 1.4) * 34);
      nImg.data[idx + 1] = Math.round(128 + Math.cos(y * 1.4) * 34);
      nImg.data[idx + 2] = 240;
      nImg.data[idx + 3] = 255;

      const rv = Math.round(196 + (0.5 - weave) * 36);
      rImg.data[idx] = rImg.data[idx + 1] = rImg.data[idx + 2] = Math.max(155, Math.min(242, rv));
      rImg.data[idx + 3] = 255;
    }
  }
  aCtx.putImageData(aImg, 0, 0);
  nCtx.putImageData(nImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  return {
    map: configureTexture(aC, true, maxAnisotropy, 4, 4),
    normalMap: configureTexture(nC, false, maxAnisotropy, 4, 4),
    roughnessMap: configureTexture(rC, false, maxAnisotropy, 4, 4),
  };
}

/**
 * Expanding water wake / concentric puddle ripple ring texture
 */
export function createWaterRingTexture(): THREE.CanvasTexture {
  const S = 128;
  const [c, ctx] = makeCanvas(S, S);
  ctx.clearRect(0, 0, S, S);
  // Delicate thin glassy water ripple ring (no thick donut!)
  ctx.strokeStyle = 'rgba(214, 230, 246, 0.55)';
  ctx.lineWidth = 3.5;
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, S * 0.42, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(198, 220, 242, 0.25)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(S / 2, S / 2, S * 0.3, 0, Math.PI * 2);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Procedural alpha-cutout coastal pine / Monterey cypress bough texture (512x512).
 * Dense organic radiating pine needles on curved woody branchlets with natural sky gaps!
 */
export function createPineBranchTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const S = 512;
  const [c, ctx] = makeCanvas(S, S);
  ctx.clearRect(0, 0, S, S);

  const rnd = (i: number) => hash2(i * 1.73, i * 0.41);

  const drawNeedleFan = (cx: number, cy: number, baseAngle: number, len: number, shade: number, count: number) => {
    for (let i = 0; i < count; i++) {
      const spread = (i / Math.max(1, count - 1) - 0.5) * 1.85;
      const a = baseAngle + spread + (rnd(i + cx * 0.3 + cy * 0.7) - 0.5) * 0.16;
      const nl = len * (0.62 + rnd(i * 2.1 + cy) * 0.48);
      const ex = cx + Math.cos(a) * nl;
      const ey = cy + Math.sin(a) * nl;

      const r = Math.round(28 + shade * 46 + (rnd(i + 9) - 0.5) * 14);
      const g = Math.round(48 + shade * 68 + (rnd(i + 13) - 0.5) * 18);
      const b = Math.round(24 + shade * 28 + (rnd(i + 17) - 0.5) * 10);

      ctx.strokeStyle = `rgb(${r},${g},${b})`;
      ctx.lineWidth = 2.6 + rnd(i + 3) * 1.8;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.quadraticCurveTo(
        cx + Math.cos(a + 0.08) * nl * 0.5,
        cy + Math.sin(a + 0.08) * nl * 0.5,
        ex,
        ey
      );
      ctx.stroke();
    }
  };

  ctx.strokeStyle = '#3b2b1e';
  ctx.lineWidth = 10;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(256, 496);
  ctx.quadraticCurveTo(248, 310, 256, 62);
  ctx.stroke();

  const twigs: Array<{ y: number; side: number; len: number; ang: number }> = [
    { y: 410, side: -1, len: 165, ang: -2.42 },
    { y: 398, side: 1, len: 160, ang: -0.70 },
    { y: 332, side: -1, len: 155, ang: -2.30 },
    { y: 320, side: 1, len: 150, ang: -0.82 },
    { y: 254, side: -1, len: 128, ang: -2.18 },
    { y: 244, side: 1, len: 125, ang: -0.94 },
    { y: 180, side: -1, len: 96, ang: -2.05 },
    { y: 174, side: 1, len: 94, ang: -1.08 },
    { y: 118, side: -1, len: 64, ang: -1.92 },
    { y: 114, side: 1, len: 62, ang: -1.20 },
  ];

  for (const tw of twigs) {
    ctx.strokeStyle = '#403023';
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.moveTo(256, tw.y);
    ctx.lineTo(256 + Math.cos(tw.ang) * tw.len * 0.78, tw.y + Math.sin(tw.ang) * tw.len * 0.78);
    ctx.stroke();
  }

  for (const tw of twigs) {
    for (const frac of [0.22, 0.5, 0.78]) {
      const px = 256 + Math.cos(tw.ang) * tw.len * frac;
      const py = tw.y + Math.sin(tw.ang) * tw.len * frac;
      drawNeedleFan(px, py, tw.ang, 44 + frac * 18, 0.2 + frac * 0.35, 16);
    }
  }
  drawNeedleFan(256, 400, -Math.PI / 2, 52, 0.18, 18);
  drawNeedleFan(256, 290, -Math.PI / 2, 58, 0.34, 20);
  drawNeedleFan(256, 175, -Math.PI / 2, 54, 0.54, 20);
  drawNeedleFan(256, 82, -Math.PI / 2, 52, 0.76, 24);

  for (const tw of twigs) {
    const px = 256 + Math.cos(tw.ang) * tw.len * 0.85;
    const py = tw.y + Math.sin(tw.ang) * tw.len * 0.85;
    drawNeedleFan(px, py, tw.ang, 46, 0.78 + (1 - tw.y / S) * 0.25, 14);
  }
  drawNeedleFan(256, 60, -Math.PI / 2, 42, 0.92, 16);

  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = maxAnisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Procedural alpha-cutout coastal chaparral shrub / rosemary / sage bush card (256x256)
 */
export function createShrubTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const S = 256;
  const [c, ctx] = makeCanvas(S, S);
  ctx.clearRect(0, 0, S, S);

  for (let s = 0; s < 11; s++) {
    const spread = (s / 10 - 0.5) * 1.45;
    const ang = -Math.PI / 2 + spread;
    const len = 110 + hash2(s, 3.1) * 95;
    const mx = 128 + Math.cos(ang) * len * 0.52;
    const my = 248 + Math.sin(ang) * len * 0.52;
    const ex = 128 + Math.cos(ang + (hash2(s, 9.2) - 0.5) * 0.2) * len;
    const ey = 248 + Math.sin(ang + (hash2(s, 9.2) - 0.5) * 0.2) * len;

    ctx.strokeStyle = '#3f3527';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(128, 250);
    ctx.quadraticCurveTo(mx, my, ex, ey);
    ctx.stroke();

    for (let k = 0; k < 15; k++) {
      const t = 0.22 + (k / 14) * 0.82;
      const lx = (1 - t) * (1 - t) * 128 + 2 * (1 - t) * t * mx + t * t * ex;
      const ly = (1 - t) * (1 - t) * 250 + 2 * (1 - t) * t * my + t * t * ey;
      const side = k % 2 === 0 ? 1 : -1;
      const la = ang + side * (0.45 + hash2(s * 7 + k, 1.3) * 0.55);
      const lr = 8 + hash2(s * 3 + k, 4.7) * 11;
      const shade = t * 0.72 + hash2(k, s) * 0.28;

      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(la);
      ctx.fillStyle = `rgb(${Math.round(52 + shade * 58)},${Math.round(68 + shade * 62)},${Math.round(36 + shade * 28)})`;
      ctx.beginPath();
      ctx.ellipse(lr * 0.55, 0, lr, lr * 0.42, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = maxAnisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Procedural alpha-cutout wild coastal beach grass tuft & seed heads (256x256)
 */
export function createGrassTuftTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const S = 256;
  const [c, ctx] = makeCanvas(S, S);
  ctx.clearRect(0, 0, S, S);

  for (let i = 0; i < 34; i++) {
    const bx = 42 + hash2(i, 1.2) * 172;
    const h = 85 + hash2(i, 4.5) * 155;
    const bend = (hash2(i, 7.8) - 0.5) * 95 + (bx - 128) * 0.38;
    const dry = hash2(i, 11.4);

    const r = Math.round(THREE.MathUtils.lerp(56, 134, dry));
    const g = Math.round(THREE.MathUtils.lerp(76, 122, dry));
    const b = Math.round(THREE.MathUtils.lerp(36, 62, dry));

    const grad = ctx.createLinearGradient(bx, 254, bx + bend, 254 - h);
    grad.addColorStop(0, `rgb(${Math.round(r * 0.72)},${Math.round(g * 0.72)},${Math.round(b * 0.72)})`);
    grad.addColorStop(0.6, `rgb(${r},${g},${b})`);
    grad.addColorStop(1, `rgb(${Math.min(225, r + 32)},${Math.min(225, g + 28)},${Math.min(205, b + 16)})`);

    ctx.strokeStyle = grad;
    ctx.lineWidth = 3.2 + hash2(i, 2.9) * 3.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(bx, 256);
    ctx.quadraticCurveTo(bx + bend * 0.32, 254 - h * 0.55, bx + bend, 254 - h);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.anisotropy = maxAnisotropy;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}
