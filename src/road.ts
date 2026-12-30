import * as THREE from 'three';

export type RoadZone = 'highway' | 'tunnel' | 'bridge';

export interface RoadSample {
  s: number;
  t: number; // 0..1 normalized
  pos: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  curvature: number;
  bank: number; // radians
  zone: RoadZone;
  width: number; // drivable asphalt width (between inner guardrail faces)
}

export interface ClosestRoadPoint {
  sample: RoadSample;
  lateralOffset: number; // +right, -left
  distanceSq: number;
}

export const ROAD_HALF_WIDTH = 7.4; // 14.8 m total drivable corridor (2 lanes + wide shoulders)
export const ROAD_FULL_WIDTH = ROAD_HALF_WIDTH * 2;
export const LANE_OFFSET = 2.85; // center of each travel lane from road centerline

// Carefully sculpted closed coastal loop (~3.6 km):
// - Ocean is on the RIGHT (+X / east-south outer bay) or WEST depending on heading;
//   we place the bay/ocean at negative X / open sea side and dramatic coastal cliffs inland.
const WAYPOINTS: Array<[number, number, number]> = [
  // Start straight running north along the golden coastline (ocean on left -X)
  [0, 6.0, 0],
  [0, 6.2, -180],
  [18, 7.5, -360],
  [64, 11.0, -520],
  // Sweeping headland curve turning east
  [148, 17.0, -640],
  [270, 22.0, -700],
  [410, 24.0, -685],
  // Mountain tunnel climb & slight curve (approx t ~ 0.24..0.33)
  [540, 26.0, -620],
  [660, 26.0, -520],
  [765, 22.0, -390],
  // High cliff descent opening onto sweeping coastal canyon
  [825, 16.0, -230],
  [830, 14.0, -55],
  [785, 18.0, 120],
  // Grand south sweep towards the bay suspension bridge
  [690, 21.0, 275],
  [555, 22.0, 385],
  [390, 22.0, 440],
  // Coastal suspension bridge crossing straight over open bay water (approx t ~ 0.68..0.80)
  [220, 22.0, 442],
  [50, 22.0, 420],
  [-80, 16.0, 345],
  // Final fast flowing S-bend returning to the start straight
  [-110, 10.0, 215],
  [-48, 6.8, 110],
];

// Zone ranges along normalized arclength t in [0, 1)
export const TUNNEL_RANGE: [number, number] = [0.225, 0.312];
export const BRIDGE_RANGE: [number, number] = [0.655, 0.775];

function zoneForT(t: number): RoadZone {
  if (t >= TUNNEL_RANGE[0] && t <= TUNNEL_RANGE[1]) return 'tunnel';
  if (t >= BRIDGE_RANGE[0] && t <= BRIDGE_RANGE[1]) return 'bridge';
  return 'highway';
}

export class CoastalRoad {
  public readonly curve: THREE.CatmullRomCurve3;
  public readonly totalLength: number;
  public readonly samples: RoadSample[] = [];
  public readonly sampleCount = 720;
  public readonly bounds = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  public readonly waterLevel = 0.0;

  constructor() {
    const pts = WAYPOINTS.map(([x, y, z]) => new THREE.Vector3(x, y, z));
    this.curve = new THREE.CatmullRomCurve3(pts, true, 'centripetal', 0.5);
    this.totalLength = this.curve.getLength();

    const rawPos: THREE.Vector3[] = [];
    const rawTan: THREE.Vector3[] = [];
    const worldUp = new THREE.Vector3(0, 1, 0);

    for (let i = 0; i < this.sampleCount; i++) {
      const t = i / this.sampleCount;
      const p = this.curve.getPointAt(t);
      const tan = this.curve.getTangentAt(t).normalize();
      rawPos.push(p);
      rawTan.push(tan);
      if (p.x < this.bounds.minX) this.bounds.minX = p.x;
      if (p.x > this.bounds.maxX) this.bounds.maxX = p.x;
      if (p.z < this.bounds.minZ) this.bounds.minZ = p.z;
      if (p.z > this.bounds.maxZ) this.bounds.maxZ = p.z;
    }

    for (let i = 0; i < this.sampleCount; i++) {
      const t = i / this.sampleCount;
      const s = t * this.totalLength;
      const prevTan = rawTan[(i - 1 + this.sampleCount) % this.sampleCount];
      const nextTan = rawTan[(i + 1) % this.sampleCount];
      const tan = rawTan[i].clone();

      // Signed curvature in XZ plane for subtle superelevation banking
      const dTan = new THREE.Vector3().subVectors(nextTan, prevTan);
      const rightFlat = new THREE.Vector3().crossVectors(tan, worldUp).normalize();
      const segLen = (2 * this.totalLength) / this.sampleCount;
      const curvature = dTan.dot(rightFlat) / segLen;

      // Subtle, realistic highway banking (max ~4.5 degrees, flat on bridge/tunnel entries)
      const zone = zoneForT(t);
      const bankLimit = zone === 'highway' ? 0.065 : 0.015;
      const bank = THREE.MathUtils.clamp(-curvature * 8.5, -bankLimit, bankLimit);

      const up = worldUp.clone().applyAxisAngle(tan, bank).normalize();
      const right = new THREE.Vector3().crossVectors(tan, up).normalize();
      // Re-orthogonalize up
      up.crossVectors(right, tan).normalize();

      this.samples.push({
        s,
        t,
        pos: rawPos[i].clone(),
        tangent: tan,
        right,
        up,
        curvature,
        bank,
        zone,
        width: ROAD_FULL_WIDTH,
      });
    }
  }

  public wrapS(s: number): number {
    let wrapped = s % this.totalLength;
    if (wrapped < 0) wrapped += this.totalLength;
    return wrapped;
  }

  public sampleAt(s: number): RoadSample {
    const ws = this.wrapS(s);
    const f = (ws / this.totalLength) * this.sampleCount;
    const i0 = Math.floor(f) % this.sampleCount;
    const i1 = (i0 + 1) % this.sampleCount;
    const a = f - Math.floor(f);

    const s0 = this.samples[i0];
    const s1 = this.samples[i1];

    const pos = new THREE.Vector3().lerpVectors(s0.pos, s1.pos, a);
    const tangent = new THREE.Vector3().lerpVectors(s0.tangent, s1.tangent, a).normalize();
    const up = new THREE.Vector3().lerpVectors(s0.up, s1.up, a).normalize();
    const right = new THREE.Vector3().crossVectors(tangent, up).normalize();
    up.crossVectors(right, tangent).normalize();

    return {
      s: ws,
      t: ws / this.totalLength,
      pos,
      tangent,
      right,
      up,
      curvature: THREE.MathUtils.lerp(s0.curvature, s1.curvature, a),
      bank: THREE.MathUtils.lerp(s0.bank, s1.bank, a),
      zone: s0.zone,
      width: ROAD_FULL_WIDTH,
    };
  }

  public findClosest(x: number, z: number, hintS?: number): ClosestRoadPoint {
    let bestIdx = 0;
    let bestDistSq = Infinity;

    if (hintS !== undefined) {
      // Fast local window search around previous known s
      const centerIdx = Math.floor((this.wrapS(hintS) / this.totalLength) * this.sampleCount) % this.sampleCount;
      const window = 28;
      for (let offset = -window; offset <= window; offset++) {
        const idx = (centerIdx + offset + this.sampleCount) % this.sampleCount;
        const p = this.samples[idx].pos;
        const dx = x - p.x;
        const dz = z - p.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestIdx = idx;
        }
      }
      // Fallback to full scan if car jumped far away
      if (bestDistSq > 900) {
        for (let i = 0; i < this.sampleCount; i++) {
          const p = this.samples[i].pos;
          const dx = x - p.x;
          const dz = z - p.z;
          const d2 = dx * dx + dz * dz;
          if (d2 < bestDistSq) {
            bestDistSq = d2;
            bestIdx = i;
          }
        }
      }
    } else {
      for (let i = 0; i < this.sampleCount; i++) {
        const p = this.samples[i].pos;
        const dx = x - p.x;
        const dz = z - p.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < bestDistSq) {
          bestDistSq = d2;
          bestIdx = i;
        }
      }
    }

    // Refine s continuously along segment tangent
    const base = this.samples[bestIdx];
    const relX = x - base.pos.x;
    const relZ = z - base.pos.z;
    const proj = relX * base.tangent.x + relZ * base.tangent.z;
    const refined = this.sampleAt(base.s + proj);

    const dx = x - refined.pos.x;
    const dz = z - refined.pos.z;
    const lateralOffset = dx * refined.right.x + dz * refined.right.z;

    return {
      sample: refined,
      lateralOffset,
      distanceSq: dx * dx + dz * dz,
    };
  }

  /**
   * Returns exact ground surface height and normal for a world (x, z) point
   * near the road (used for 120 Hz raycast suspension matching the visual road).
   */
  public querySurface(x: number, z: number, hintS?: number): {
    height: number;
    normal: THREE.Vector3;
    s: number;
    zone: RoadZone;
    lateralOffset: number;
    surfaceGrip: number;
    onRoad: boolean;
  } {
    const closest = this.findClosest(x, z, hintS);
    const { sample, lateralOffset } = closest;
    const absLat = Math.abs(lateralOffset);
    const onAsphalt = absLat <= ROAD_HALF_WIDTH + 0.5;
    const onShoulder = absLat > 5.0 && absLat <= ROAD_HALF_WIDTH + 0.5;

    // Gentle rumble-strip feedback (kept subtle so highway driving stays buttery smooth)
    let rumbleBump = 0;
    if (absLat > 5.45 && absLat < 5.95) {
      rumbleBump = Math.sin(sample.s * 6.0) * 0.004;
    }

    const pointOnPlane = sample.pos
      .clone()
      .addScaledVector(sample.right, lateralOffset);

    let height = pointOnPlane.y + rumbleBump;
    let surfaceGrip = 1.0;

    if (onShoulder && ! (absLat <= 5.4)) {
      surfaceGrip = 0.88; // dustier coastal shoulder
    }
    if (!onAsphalt) {
      // Gentle drop beyond road edge in case car ever jumps guardrails
      height -= Math.min(2.0, (absLat - (ROAD_HALF_WIDTH + 0.5)) * 0.25);
      surfaceGrip = 0.62;
    }

    // Subtle bridge expansion joints for tactile feedback
    if (sample.zone === 'bridge') {
      const jointMod = Math.abs((sample.s % 28) - 14);
      if (jointMod < 0.22) height += 0.01;
    }

    return {
      height,
      normal: sample.up,
      s: sample.s,
      zone: sample.zone,
      lateralOffset,
      surfaceGrip,
      onRoad: onAsphalt,
    };
  }
}

function puddleHash(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function puddleNoise(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let fx = x - ix;
  let fy = y - iy;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  const a = puddleHash(ix, iy);
  const b = puddleHash(ix + 1, iy);
  const c = puddleHash(ix, iy + 1);
  const d = puddleHash(ix + 1, iy + 1);
  return (a + (b - a) * fx) + ((c + (d - c) * fx) - (a + (b - a) * fx)) * fy;
}

/**
 * Exact CPU twin of the GLSL wet-asphalt puddle mask (`wetPuddle` in world.ts)
 * so physics hydroplaning drag, water splash fans, wake rings, and splash audio
 * happen on the EXACT SAME visible standing puddles on the road!
 */
export function samplePuddleDepth(x: number, z: number, wetness: number): number {
  if (wetness <= 0.05) return 0;
  const n = puddleNoise(x * 0.09, z * 0.09) * 0.6 + puddleNoise(x * 0.24, z * 0.24) * 0.4;
  const t = Math.max(0, Math.min(1, (n - 0.46) / (0.68 - 0.46)));
  return t * t * (3 - 2 * t) * wetness;
}
