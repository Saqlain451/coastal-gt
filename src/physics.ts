import initJolt from 'jolt-physics';
import * as THREE from 'three';
import { CoastalRoad, ROAD_HALF_WIDTH, RoadZone, samplePuddleDepth } from './road';
import { TrafficCar } from './world';

export interface DriverAssists {
  abs: boolean;
  tcs: boolean;
  esc: boolean;
}

export interface AssistActivity {
  abs: boolean;
  tcs: boolean;
  esc: boolean;
}

export interface WheelTelemetry {
  name: 'FL' | 'FR' | 'RL' | 'RR';
  localAttach: THREE.Vector3;
  compression: number; // meters
  worldContact: THREE.Vector3;
  steerAngle: number; // radians
  spinAngle: number; // radians
  omega: number; // rad/s
  load: number; // Newtons
  slipRatio: number;
  slipAngle: number;
  grounded: boolean;
  puddleDepth: number; // 0..1 standing water under this exact tire
}

export interface CarInput {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (left) .. +1 (right)
  handbrake: boolean;
}

export type DriftScenario =
  | 'none'
  | 'handbrake'
  | 'power'
  | 'wet'
  | 'trailbrake'
  | 'shoulder'
  | 'limit';

export interface CarTelemetry {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  speedMs: number;
  speedKmh: number;
  rpm: number;
  gear: number; // -1 = R, 0 = N, 1..6
  throttleApplied: number;
  brakeApplied: number;
  steerAngle: number;
  gLat: number;
  gLong: number;
  tireSlipMax: number;
  revLimiter: boolean;
  roadS: number;
  zone: RoadZone;
  lateralOffset: number;
  wheels: WheelTelemetry[];
  assistsActive: AssistActivity;
  impactStrength: number; // transient peak impulse this frame
  lastShiftTime: number;
  distanceMeters: number;
  peakSpeedKmh: number;
  driftAngleDeg: number;
  isDrifting: boolean;
  driftScenario: DriftScenario;
  driftIntensity: number; // 0..1 continuous natural slip factor
  driftScore: number;
  brakeTemp: number; // 0..1 glow intensity
  turboBoost: number; // 0..1
  wetness: number; // 0..1
  maxPuddleDepth: number; // 0..1 deepest puddle under any tire this frame
}

const LAYER_NON_MOVING = 0;
const LAYER_MOVING = 1;
const NUM_OBJECT_LAYERS = 2;

// Realistic GT Coupe specifications (~1,420 kg RWD / flat-6)
const CAR_MASS = 1420; // kg
const WHEEL_RADIUS = 0.345; // m
const WHEEL_INERTIA = 4.2; // kg*m^2 (includes flywheel + driveshaft + diff effective inertia!)
const SUSP_REST_LENGTH = 0.34; // m
const SUSP_STIFFNESS = 46000; // N/m (firm sporty GT coilovers)
const SUSP_DAMP_COMP = 4200; // N*s/m
const SUSP_DAMP_REBOUND = 6200; // N*s/m
const ANTI_ROLL_STIFFNESS = 14500; // N/m

// 6-speed close-ratio sports gearbox
const GEAR_RATIOS = [-2.95, 0, 2.92, 1.98, 1.46, 1.15, 0.94, 0.78];
const FINAL_DRIVE = 3.42;
const IDLE_RPM = 900;
const REDLINE_RPM = 7950;
const MAX_RPM = 8150;

function engineTorqueAtRpm(rpm: number): number {
  // Natural + mildly boosted flat-6 torque curve (peak ~515 Nm @ 5,200 rpm)
  const r = THREE.MathUtils.clamp(rpm, 800, MAX_RPM);
  if (r < 2200) return 260 + ((r - 800) / 1400) * 145;
  if (r < 5200) return 405 + ((r - 2200) / 3000) * 110;
  if (r < 7200) return 515 - ((r - 5200) / 2000) * 55;
  return 460 - ((r - 7200) / 950) * 105;
}

export class CarPhysics {
  private readonly road: CoastalRoad;
  private jolt: Awaited<ReturnType<typeof initJolt>> | null = null;
  private joltInterface: InstanceType<Awaited<ReturnType<typeof initJolt>>['JoltInterface']> | null = null;
  private bodyInterface: ReturnType<InstanceType<Awaited<ReturnType<typeof initJolt>>['PhysicsSystem']>['GetBodyInterface']> | null = null;
  private carBodyId: ReturnType<InstanceType<Awaited<ReturnType<typeof initJolt>>['Body']>['GetID']> | null = null;
  private trafficBodyIds: Array<ReturnType<InstanceType<Awaited<ReturnType<typeof initJolt>>['Body']>['GetID']>> = [];

  // Reusable Jolt math vectors (avoid per-frame WASM heap allocations!)
  private tmpForce: InstanceType<Awaited<ReturnType<typeof initJolt>>['Vec3']> | null = null;
  private tmpPoint: InstanceType<Awaited<ReturnType<typeof initJolt>>['RVec3']> | null = null;
  private tmpTorque: InstanceType<Awaited<ReturnType<typeof initJolt>>['Vec3']> | null = null;
  private tmpPos: InstanceType<Awaited<ReturnType<typeof initJolt>>['RVec3']> | null = null;
  private tmpRot: InstanceType<Awaited<ReturnType<typeof initJolt>>['Quat']> | null = null;

  public assists: DriverAssists = { abs: true, tcs: true, esc: true };
  public autoGearbox = true;
  public wetness = 1.0;

  private driftAngleDeg = 0;
  private isDrifting = false;
  private driftScenario: DriftScenario = 'none';
  private driftIntensity = 0;
  private driftScore = 0;
  private brakeTemp = 0;
  private turboBoost = 0;
  private maxPuddleDepth = 0;

  private position = new THREE.Vector3(0, 6.8, -10);
  private quaternion = new THREE.Quaternion();
  private prevPhysPos = new THREE.Vector3(0, 6.8, -10);
  private prevPhysQuat = new THREE.Quaternion();
  private renderPos = new THREE.Vector3(0, 6.8, -10);
  private renderQuat = new THREE.Quaternion();
  private smoothCompVel = [0, 0, 0, 0];
  private prevVel = new THREE.Vector3();
  private smoothGLat = 0;
  private smoothGLong = 0;
  private rpm = IDLE_RPM;
  private gear = 1;
  private roadS = 10;
  private distanceMeters = 0;
  private peakSpeedKmh = 0;
  private shiftCooldown = 0;
  private lastShiftTime = -10;
  private currentTime = 0;
  private steerSmoothed = 0;
  private accumulator = 0;
  private prevSpeedForImpact = new THREE.Vector3();
  private assistsActive: AssistActivity = { abs: false, tcs: false, esc: false };
  private revLimiter = false;
  private zone: RoadZone = 'highway';
  private lateralOffset = 2.85;
  private tireSlipMax = 0;
  private impactStrength = 0;

  public readonly wheels: WheelTelemetry[] = [
    {
      name: 'FL',
      localAttach: new THREE.Vector3(-0.84, -0.08, -1.36),
      compression: 0.14,
      worldContact: new THREE.Vector3(),
      steerAngle: 0,
      spinAngle: 0,
      omega: 0,
      load: 3500,
      slipRatio: 0,
      slipAngle: 0,
      grounded: true,
      puddleDepth: 0,
    },
    {
      name: 'FR',
      localAttach: new THREE.Vector3(0.84, -0.08, -1.36),
      compression: 0.14,
      worldContact: new THREE.Vector3(),
      steerAngle: 0,
      spinAngle: 0,
      omega: 0,
      load: 3500,
      slipRatio: 0,
      slipAngle: 0,
      grounded: true,
      puddleDepth: 0,
    },
    {
      name: 'RL',
      localAttach: new THREE.Vector3(-0.86, -0.08, 1.32),
      compression: 0.14,
      worldContact: new THREE.Vector3(),
      steerAngle: 0,
      spinAngle: 0,
      omega: 0,
      load: 3500,
      slipRatio: 0,
      slipAngle: 0,
      grounded: true,
      puddleDepth: 0,
    },
    {
      name: 'RR',
      localAttach: new THREE.Vector3(0.86, -0.08, 1.32),
      compression: 0.14,
      worldContact: new THREE.Vector3(),
      steerAngle: 0,
      spinAngle: 0,
      omega: 0,
      load: 3500,
      slipRatio: 0,
      slipAngle: 0,
      grounded: true,
      puddleDepth: 0,
    },
  ];

  // Reusable Three.js scratch vectors
  private readonly _vForward = new THREE.Vector3();
  private readonly _vRight = new THREE.Vector3();
  private readonly _vUp = new THREE.Vector3();
  private readonly _vVel = new THREE.Vector3();
  private readonly _vAngVel = new THREE.Vector3();
  private readonly _vAttach = new THREE.Vector3();
  private readonly _vWheelVel = new THREE.Vector3();
  private readonly _vLever = new THREE.Vector3();
  private readonly _vForce = new THREE.Vector3();
  private readonly _vCross = new THREE.Vector3();
  private readonly _vLatDir = new THREE.Vector3();
  private readonly _vFwdDir = new THREE.Vector3();
  private readonly _qSteer = new THREE.Quaternion();

  constructor(road: CoastalRoad) {
    this.road = road;
  }

  public async init(traffic: TrafficCar[]): Promise<void> {
    const Jolt = await initJolt();
    this.jolt = Jolt;

    // 1. Collision layers & filters (per jolt-physics skill)
    const objectFilter = new Jolt.ObjectLayerPairFilterTable(NUM_OBJECT_LAYERS);
    objectFilter.EnableCollision(LAYER_NON_MOVING, LAYER_MOVING);
    objectFilter.EnableCollision(LAYER_MOVING, LAYER_MOVING);

    const bpNonMoving = new Jolt.BroadPhaseLayer(0);
    const bpMoving = new Jolt.BroadPhaseLayer(1);
    const bpInterface = new Jolt.BroadPhaseLayerInterfaceTable(NUM_OBJECT_LAYERS, 2);
    bpInterface.MapObjectToBroadPhaseLayer(LAYER_NON_MOVING, bpNonMoving);
    bpInterface.MapObjectToBroadPhaseLayer(LAYER_MOVING, bpMoving);
    Jolt.destroy(bpNonMoving);
    Jolt.destroy(bpMoving);

    const bpFilter = new Jolt.ObjectVsBroadPhaseLayerFilterTable(
      bpInterface,
      2,
      objectFilter,
      NUM_OBJECT_LAYERS
    );

    const settings = new Jolt.JoltSettings();
    settings.mObjectLayerPairFilter = objectFilter;
    settings.mBroadPhaseLayerInterface = bpInterface;
    settings.mObjectVsBroadPhaseLayerFilter = bpFilter;

    this.joltInterface = new Jolt.JoltInterface(settings);
    Jolt.destroy(settings);

    const physSys = this.joltInterface.GetPhysicsSystem();
    this.bodyInterface = physSys.GetBodyInterface();

    // Reusable temp vectors
    this.tmpForce = new Jolt.Vec3(0, 0, 0);
    this.tmpPoint = new Jolt.RVec3(0, 0, 0);
    this.tmpTorque = new Jolt.Vec3(0, 0, 0);
    this.tmpPos = new Jolt.RVec3(0, 0, 0);
    this.tmpRot = new Jolt.Quat(0, 0, 0, 1);

    // 2. Create real Jolt dynamic GT chassis body (offset CoM low for realistic cornering!)
    const halfExt = new Jolt.Vec3(0.94, 0.42, 2.15);
    const boxShapeSettings = new Jolt.BoxShapeSettings(halfExt);
    Jolt.destroy(halfExt);

    const comOffset = new Jolt.Vec3(0, -0.32, 0.08);
    const comSettings = new Jolt.OffsetCenterOfMassShapeSettings(comOffset, boxShapeSettings);
    Jolt.destroy(comOffset);
    const chassisShape = comSettings.Create().Get();
    // Note: comSettings owns ref to boxShapeSettings in Jolt; only Release chassisShape via body later.

    const startPos = new Jolt.RVec3(0, 7.2, -10);
    const startRot = new Jolt.Quat(0, 0, 0, 1);
    const carSettings = new Jolt.BodyCreationSettings(
      chassisShape,
      startPos,
      startRot,
      Jolt.EMotionType_Dynamic,
      LAYER_MOVING
    );
    Jolt.destroy(startPos);
    Jolt.destroy(startRot);

    carSettings.mOverrideMassProperties = Jolt.EOverrideMassProperties_CalculateInertia;
    carSettings.mMassPropertiesOverride.mMass = CAR_MASS;
    carSettings.mLinearDamping = 0.02;
    carSettings.mAngularDamping = 0.35;
    carSettings.mFriction = 0.35;
    carSettings.mRestitution = 0.12;
    carSettings.mAllowSleeping = false;

    const carBody = this.bodyInterface.CreateBody(carSettings);
    Jolt.destroy(carSettings);
    this.carBodyId = carBody.GetID();
    this.bodyInterface.AddBody(this.carBodyId, Jolt.EActivation_Activate);

    // 3. Build static Jolt guardrail walls along both sides of the highway loop
    this.buildJoltGuardrails(Jolt);

    // 4. Create kinematic Jolt bodies for all traffic cars so real collisions bounce & spin
    const tHalf = new Jolt.Vec3(0.96, 0.65, 2.15);
    const tShape = new Jolt.BoxShape(tHalf);
    Jolt.destroy(tHalf);

    for (const car of traffic) {
      const p = new Jolt.RVec3(car.position.x, car.position.y + 0.72, car.position.z);
      const q = new Jolt.Quat(car.quaternion.x, car.quaternion.y, car.quaternion.z, car.quaternion.w);
      const bSettings = new Jolt.BodyCreationSettings(
        tShape,
        p,
        q,
        Jolt.EMotionType_Kinematic,
        LAYER_MOVING
      );
      Jolt.destroy(p);
      Jolt.destroy(q);
      bSettings.mRestitution = 0.25;
      bSettings.mFriction = 0.4;
      const body = this.bodyInterface.CreateBody(bSettings);
      Jolt.destroy(bSettings);
      const id = body.GetID();
      this.bodyInterface.AddBody(id, Jolt.EActivation_Activate);
      this.trafficBodyIds.push(id);
    }
    tShape.Release();

    // Place player cleanly in the right travel lane facing forward
    this.resetToRoad(18);
  }

  private buildJoltGuardrails(Jolt: Awaited<ReturnType<typeof initJolt>>): void {
    if (!this.bodyInterface) return;
    const step = 4; // 180 crisp wall segments per side covering the whole 3.6 km loop
    const N = this.road.sampleCount;
    const segHalfThick = 0.35;
    const segHalfHeight = 1.25;

    const lookMat = new THREE.Matrix4();
    const zero = new THREE.Vector3();
    const quat = new THREE.Quaternion();

    for (let i = 0; i < N; i += step) {
      const s0 = this.road.samples[i];
      const s1 = this.road.samples[(i + step) % N];
      const mid = new THREE.Vector3().addVectors(s0.pos, s1.pos).multiplyScalar(0.5);
      const segVec = new THREE.Vector3().subVectors(s1.pos, s0.pos);
      const segLen = segVec.length() * 0.54; // slight overlap so no gaps
      const fwd = segVec.normalize();
      const up = s0.up;
      const right = new THREE.Vector3().crossVectors(fwd, up).normalize();

      lookMat.lookAt(fwd, zero, up);
      quat.setFromRotationMatrix(lookMat);

      const wallHalf = new Jolt.Vec3(segHalfThick, segHalfHeight, segLen);
      const wallShape = new Jolt.BoxShape(wallHalf);
      Jolt.destroy(wallHalf);

      for (const side of [-1, 1]) {
        const wPos = mid.clone().addScaledVector(right, side * (ROAD_HALF_WIDTH + 0.15));
        const jp = new Jolt.RVec3(wPos.x, wPos.y + segHalfHeight - 0.1, wPos.z);
        const jq = new Jolt.Quat(quat.x, quat.y, quat.z, quat.w);
        const ws = new Jolt.BodyCreationSettings(
          wallShape,
          jp,
          jq,
          Jolt.EMotionType_Static,
          LAYER_NON_MOVING
        );
        Jolt.destroy(jp);
        Jolt.destroy(jq);
        ws.mFriction = 0.25;
        ws.mRestitution = 0.2;
        const wb = this.bodyInterface.CreateBody(ws);
        Jolt.destroy(ws);
        this.bodyInterface.AddBody(wb.GetID(), Jolt.EActivation_DontActivate);
      }
      wallShape.Release();
    }
  }

  public shiftUp(): void {
    if (this.gear < 6 && this.shiftCooldown <= 0) {
      this.gear += 1;
      this.shiftCooldown = 0.22;
      this.lastShiftTime = this.currentTime;
    }
  }

  public shiftDown(): void {
    if (this.gear > -1 && this.shiftCooldown <= 0) {
      this.gear -= 1;
      this.shiftCooldown = 0.2;
      this.lastShiftTime = this.currentTime;
    }
  }

  public resetToRoad(targetS?: number): void {
    if (!this.bodyInterface || !this.carBodyId || !this.tmpPos || !this.tmpRot || !this.tmpForce) return;
    const s = targetS !== undefined ? targetS : this.roadS;
    const sample = this.road.sampleAt(s);
    const spawnPos = sample.pos.clone().addScaledVector(sample.right, 2.85).addScaledVector(sample.up, 0.85);

    const lookMat = new THREE.Matrix4();
    // Car local forward is -Z in Three.js cockpit convention!
    lookMat.lookAt(sample.tangent.clone().negate(), new THREE.Vector3(), sample.up);
    const q = new THREE.Quaternion().setFromRotationMatrix(lookMat);

    this.tmpPos.Set(spawnPos.x, spawnPos.y, spawnPos.z);
    this.tmpRot.Set(q.x, q.y, q.z, q.w);
    this.bodyInterface.SetPositionAndRotation(this.carBodyId, this.tmpPos, this.tmpRot, this.jolt!.EActivation_Activate);
    this.tmpForce.Set(0, 0, 0);
    this.bodyInterface.SetLinearVelocity(this.carBodyId, this.tmpForce);
    this.bodyInterface.SetAngularVelocity(this.carBodyId, this.tmpForce);

    this.position.copy(spawnPos);
    this.quaternion.copy(q);
    this.prevPhysPos.copy(spawnPos);
    this.prevPhysQuat.copy(q);
    this.renderPos.copy(spawnPos);
    this.renderQuat.copy(q);
    this.smoothCompVel = [0, 0, 0, 0];
    this.prevVel.set(0, 0, 0);
    this.prevSpeedForImpact.set(0, 0, 0);
    this.rpm = IDLE_RPM;
    this.gear = 1;
    this.roadS = s;
    for (const w of this.wheels) {
      w.omega = 0;
      w.compression = 0.14;
      w.slipRatio = 0;
      w.slipAngle = 0;
    }
  }

  public step(frameDt: number, input: CarInput, traffic: TrafficCar[]): CarTelemetry {
    const dtClamped = Math.min(frameDt, 0.05);
    this.currentTime += dtClamped;
    this.impactStrength = 0;

    if (!this.jolt || !this.joltInterface || !this.bodyInterface || !this.carBodyId) {
      return this.buildTelemetry(0, 0);
    }

    // Move kinematic traffic colliders into sync
    for (let i = 0; i < traffic.length; i++) {
      const car = traffic[i];
      this.tmpPos!.Set(car.position.x, car.position.y + 0.72, car.position.z);
      this.tmpRot!.Set(car.quaternion.x, car.quaternion.y, car.quaternion.z, car.quaternion.w);
      this.bodyInterface.MoveKinematic(this.trafficBodyIds[i], this.tmpPos!, this.tmpRot!, Math.max(dtClamped, 1 / 120));
    }

    const FIXED_DT = 1 / 120; // crisp 120 Hz vehicle suspension & tire dynamics!
    this.accumulator += dtClamped;

    let throttleOut = input.throttle;
    let brakeOut = input.brake;

    while (this.accumulator >= FIXED_DT) {
      this.prevPhysPos.copy(this.position);
      this.prevPhysQuat.copy(this.quaternion);
      const res = this.substep(FIXED_DT, input);
      throttleOut = res.throttleApplied;
      brakeOut = res.brakeApplied;
      this.accumulator -= FIXED_DT;
    }

    // Fixed-timestep visual interpolation eliminates ALL frame-pacing jitter on 60/75/120/144 Hz screens!
    const alpha = THREE.MathUtils.clamp(this.accumulator / FIXED_DT, 0, 1);
    this.renderPos.lerpVectors(this.prevPhysPos, this.position, alpha);
    this.renderQuat.slerpQuaternions(this.prevPhysQuat, this.quaternion, alpha);

    return this.buildTelemetry(throttleOut, brakeOut);
  }

  private substep(dt: number, input: CarInput): { throttleApplied: number; brakeApplied: number } {
    const bi = this.bodyInterface!;
    const id = this.carBodyId!;
    const jPos = bi.GetPosition(id);
    const jRot = bi.GetRotation(id);
    const jVel = bi.GetLinearVelocity(id);
    const jAng = bi.GetAngularVelocity(id);

    this.position.set(jPos.GetX(), jPos.GetY(), jPos.GetZ());
    this.quaternion.set(jRot.GetX(), jRot.GetY(), jRot.GetZ(), jRot.GetW());
    this._vVel.set(jVel.GetX(), jVel.GetY(), jVel.GetZ());
    this._vAngVel.set(jAng.GetX(), jAng.GetY(), jAng.GetZ());

    // Measure sudden deceleration spikes for real impact thud sound (guardrail/traffic crashes)
    const dv = this._vVel.distanceTo(this.prevSpeedForImpact);
    if (dv > 3.2) {
      this.impactStrength = Math.max(this.impactStrength, Math.min(1.0, (dv - 2.5) / 14));
    }
    this.prevSpeedForImpact.copy(this._vVel);

    // Local basis (car forward = -Z, right = +X, up = +Y)
    this._vForward.set(0, 0, -1).applyQuaternion(this.quaternion);
    this._vRight.set(1, 0, 0).applyQuaternion(this.quaternion);
    this._vUp.set(0, 1, 0).applyQuaternion(this.quaternion);

    const fwdSpeed = this._vVel.dot(this._vForward);
    const latSpeed = this._vVel.dot(this._vRight);
    const speedMs = this._vVel.length();
    const speedKmh = speedMs * 3.6;

    // Distance & peak tracking
    this.distanceMeters += speedMs * dt;
    if (speedKmh > this.peakSpeedKmh) this.peakSpeedKmh = speedKmh;

    // Compute G-forces (in car local space)
    const ax = (this._vVel.x - this.prevVel.x) / dt;
    const ay = (this._vVel.y - this.prevVel.y) / dt;
    const az = (this._vVel.z - this.prevVel.z) / dt;
    this.prevVel.copy(this._vVel);
    const rawGLong = (ax * this._vForward.x + ay * this._vForward.y + az * this._vForward.z) / 9.81;
    const rawGLat = (ax * this._vRight.x + ay * this._vRight.y + az * this._vRight.z) / 9.81;
    this.smoothGLong = THREE.MathUtils.lerp(this.smoothGLong, rawGLong, 0.14);
    this.smoothGLat = THREE.MathUtils.lerp(this.smoothGLat, rawGLat, 0.14);

    // Speed-sensitive steering lock (gives full maneuverability in hairpins + razor stability at 220 km/h!)
    const maxSteerDeg = THREE.MathUtils.lerp(30, 8.5, THREE.MathUtils.clamp((speedKmh - 20) / 210, 0, 1));
    const maxSteerRad = THREE.MathUtils.degToRad(maxSteerDeg);
    const targetSteer = input.steer * maxSteerRad;
    const steerRate = Math.abs(targetSteer) > Math.abs(this.steerSmoothed) ? 5.2 : 6.8;
    this.steerSmoothed += THREE.MathUtils.clamp(targetSteer - this.steerSmoothed, -steerRate * dt, steerRate * dt);

    // Smoothly track drift angle (angle between car heading -Z and velocity vector)
    if (speedMs > 5.5 && fwdSpeed > 1.5) {
      const rawSlipDeg = THREE.MathUtils.radToDeg(Math.atan2(latSpeed, Math.max(2.5, Math.abs(fwdSpeed))));
      this.driftAngleDeg = THREE.MathUtils.lerp(this.driftAngleDeg, rawSlipDeg, 0.18);
    } else {
      this.driftAngleDeg = THREE.MathUtils.lerp(this.driftAngleDeg, 0, 0.2);
    }
    this.isDrifting = Math.abs(this.driftAngleDeg) > 9.5 && speedKmh > 26;
    if (this.isDrifting) {
      this.driftScore += Math.abs(this.driftAngleDeg) * (speedKmh / 60) * dt * 28;
    }

    // Brake disc thermal heating (heats under hard braking, cools smoothly with airflow!)
    const heatIn = input.brake * (speedKmh / 140) * 0.42;
    const coolOut = (0.08 + speedKmh / 620) * this.brakeTemp;
    this.brakeTemp = THREE.MathUtils.clamp(this.brakeTemp + (heatIn - coolOut) * dt, 0, 1);

    // Turbo boost pressure tracking
    const targetBoost = this.rpm > 2400 && input.throttle > 0.2 ? Math.min(1, ((this.rpm - 2400) / 5200) * input.throttle) : 0;
    this.turboBoost = THREE.MathUtils.lerp(this.turboBoost, targetBoost, Math.min(1, dt * 4.5));

    // Handle reverse & automatic gearbox logic
    if (this.shiftCooldown > 0) this.shiftCooldown -= dt;

    let throttle = input.throttle;
    let brake = input.brake;
    if (this.autoGearbox) {
      // Guard with total speedMs < 2.5 so braking while drifting sideways NEVER shifts into R!
      if (speedMs < 2.5 && fwdSpeed < 0.8 && brake > 0.25 && throttle < 0.05 && this.gear >= 0) {
        this.gear = -1;
        this.lastShiftTime = this.currentTime;
      } else if (this.gear === -1 && fwdSpeed > -1.0 && throttle > 0.2 && brake < 0.05) {
        this.gear = 1;
        this.lastShiftTime = this.currentTime;
      } else if (this.gear === -1) {
        throttle = input.brake;
        brake = input.throttle;
      }
    } else if (this.gear === -1) {
      throttle = input.brake;
      brake = input.throttle;
    }

    // Engine RPM coupled to rear wheel average speed (with realistic clutch slip at low RPM)
    const rearOmegaAvg = (this.wheels[2].omega + this.wheels[3].omega) * 0.5;
    const gearRatio = GEAR_RATIOS[this.gear + 1];
    const totalRatio = Math.abs(gearRatio) * FINAL_DRIVE;

    if (this.gear === 0) {
      const targetRpm = IDLE_RPM + throttle * (MAX_RPM - IDLE_RPM);
      this.rpm += (targetRpm - this.rpm) * dt * 6.5;
    } else {
      const wheelRpm = (Math.abs(rearOmegaAvg) * totalRatio * 60) / (Math.PI * 2);
      const clutchRpm = Math.max(IDLE_RPM + throttle * 1800, wheelRpm);
      this.rpm += (clutchRpm - this.rpm) * dt * 18.0;
    }
    this.rpm = THREE.MathUtils.clamp(this.rpm, IDLE_RPM, MAX_RPM);

    // Automatic shifting (gentle upshift when cruising, redline upshift at WOT!)
    if (this.autoGearbox && this.gear >= 1 && this.shiftCooldown <= 0) {
      const upThreshold = throttle > 0.65 ? 7450 : 4100 + throttle * 2600;
      const downThreshold = throttle > 0.6 ? 3700 : 2100;
      if (this.rpm > upThreshold && this.gear < 6 && speedMs > 3.5) {
        this.gear += 1;
        this.shiftCooldown = 0.28;
        this.lastShiftTime = this.currentTime;
      } else if (this.rpm < downThreshold && this.gear > 1) {
        this.gear -= 1;
        this.shiftCooldown = 0.24;
        this.lastShiftTime = this.currentTime;
      }
    }

    // Soft rev limiter ramp (no violent bang-bang pitch oscillation under full throttle!)
    this.revLimiter = this.rpm >= REDLINE_RPM;
    const revCutFactor = this.rpm > REDLINE_RPM - 220
      ? THREE.MathUtils.clamp((MAX_RPM - this.rpm) / 420, 0, 1)
      : 1.0;
    const effectiveThrottle = throttle * revCutFactor;

    // Reset assist flags for this substep
    this.assistsActive.abs = false;
    this.assistsActive.tcs = false;
    this.assistsActive.esc = false;

    // === AUTOMATIC REAL-WORLD DRIFT SCENARIO ANALYSIS (no manual toggle!) ===
    const absSteer = Math.abs(this.steerSmoothed) / Math.max(0.08, maxSteerRad);
    const absLat = Math.abs(this.lateralOffset);
    const onWetPuddle = this.wetness > 0.45 && speedKmh > 52 && absSteer > 0.28;
    const isHandbrakeSlide = input.handbrake && speedKmh > 20;
    const isPowerOversteer =
      throttle > 0.68 && absSteer > 0.34 && this.gear >= 1 && this.gear <= 3 && speedKmh > 26;
    const isTrailBrakeOrLift =
      (brake > 0.42 || (throttle < 0.1 && this.smoothGLong < -0.28)) && absSteer > 0.3 && speedKmh > 55;
    const isShoulderDrop = absLat > 4.95 && speedKmh > 30 && (absSteer > 0.2 || throttle > 0.55);
    const isHighGLimit = Math.abs(this.smoothGLat) > (this.wetness > 0.5 ? 0.68 : 0.86) && speedKmh > 48;

    let scenario: DriftScenario = 'none';
    let targetDrift = 0;
    if (isHandbrakeSlide) {
      scenario = 'handbrake';
      targetDrift = 1.0;
    } else if (isShoulderDrop) {
      scenario = 'shoulder';
      targetDrift = 0.78;
    } else if (isTrailBrakeOrLift) {
      scenario = 'trailbrake';
      targetDrift = 0.72;
    } else if (isPowerOversteer) {
      scenario = 'power';
      targetDrift = this.assists.tcs ? 0.42 : 0.92;
    } else if (onWetPuddle) {
      scenario = 'wet';
      targetDrift = this.assists.esc ? 0.46 : 0.88;
    } else if (isHighGLimit) {
      scenario = 'limit';
      targetDrift = this.assists.esc ? 0.38 : 0.82;
    }

    // Smoothly ramp physical drift state in/out so transitions feel fluid like real tires breaking away!
    const rampRate = targetDrift > this.driftIntensity ? 6.5 : 3.2;
    this.driftIntensity += (targetDrift - this.driftIntensity) * Math.min(1, dt * rampRate);
    this.driftScenario = this.driftIntensity > 0.16 ? scenario : 'none';

    // Traction Control (TCS): trims torque on excess wheelspin (allows a natural slight chirp on hard launch/power)
    let tcsFactor = 1.0;
    if (this.assists.tcs && this.gear !== 0 && speedMs > 2.5) {
      const maxDrivenSlip = Math.max(this.wheels[2].slipRatio, this.wheels[3].slipRatio);
      if (maxDrivenSlip > 0.22 && effectiveThrottle > 0.2) {
        tcsFactor = THREE.MathUtils.clamp(1.0 - (maxDrivenSlip - 0.22) * 1.65, 0.48, 1.0);
        this.assistsActive.tcs = true;
      }
    }

    // Engine drive torque delivered to rear axle
    const engTorque =
      (engineTorqueAtRpm(this.rpm) * effectiveThrottle * tcsFactor - (1 - effectiveThrottle) * Math.max(0, (this.rpm - 1100) * 0.012)) *
      gearRatio *
      FINAL_DRIVE *
      0.86; // drivetrain efficiency

    // Note: keep wheel torque sign aligned with -Z forward car basis
    const driveTorqueCheck = engTorque;
    void driveTorqueCheck;
    const centerSurf = this.road.querySurface(this.position.x, this.position.z, this.roadS);
    this.roadS = centerSurf.s;
    this.zone = centerSurf.zone;
    this.lateralOffset = centerSurf.lateralOffset;

    // 4-wheel suspension compression pass first (for real anti-roll bar calculation!)
    const prevComp = [
      this.wheels[0].compression,
      this.wheels[1].compression,
      this.wheels[2].compression,
      this.wheels[3].compression,
    ];
    const surfData = [];
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      this._vAttach.copy(w.localAttach).applyQuaternion(this.quaternion).add(this.position);
      const surf = this.road.querySurface(this._vAttach.x, this._vAttach.z, this.roadS);
      surfData.push(surf);

      const distToGround = (this._vAttach.y - surf.height) / Math.max(0.45, this._vUp.dot(surf.normal));
      const newComp = SUSP_REST_LENGTH + WHEEL_RADIUS - distToGround;
      if (newComp > 0) {
        w.grounded = true;
        w.compression = THREE.MathUtils.clamp(newComp, 0, SUSP_REST_LENGTH * 0.96);
        w.worldContact.set(this._vAttach.x, surf.height, this._vAttach.z);
      } else {
        w.grounded = false;
        w.compression = 0;
        w.load = 0;
        w.worldContact.copy(this._vAttach).addScaledVector(this._vUp, -(SUSP_REST_LENGTH + WHEEL_RADIUS));
      }
    }

    // Anti-roll bars (front & rear axles resist body roll authentically!)
    const arbFront = (this.wheels[0].compression - this.wheels[1].compression) * ANTI_ROLL_STIFFNESS;
    const arbRear = (this.wheels[2].compression - this.wheels[3].compression) * ANTI_ROLL_STIFFNESS;

    // ESC desired yaw rate vs actual Jolt yaw rate (+steerAngle turns LEFT = +angVel.y with -Z fwd, +Y up)
    const wheelbase = 2.68;
    const desiredYaw = speedMs > 3.5 ? (this.steerSmoothed * fwdSpeed) / wheelbase : 0;
    const actualYaw = this._vAngVel.y;
    const yawError = actualYaw - desiredYaw;
    let escBrakeFL = 0, escBrakeFR = 0, escBrakeRL = 0, escBrakeRR = 0;
    if (this.assists.esc && !input.handbrake && speedMs > 8.0 && Math.abs(yawError) > 0.28) {
      const escAmount = THREE.MathUtils.clamp((Math.abs(yawError) - 0.24) * 1.4, 0, 0.72);
      if (yawError > 0) {
        // Rotating left too fast -> brake front-right to stabilize
        escBrakeFR = escAmount;
        escBrakeRR = escAmount * 0.45;
      } else {
        // Rotating right too fast -> brake front-left to stabilize
        escBrakeFL = escAmount;
        escBrakeRL = escAmount * 0.45;
      }
      this.assistsActive.esc = true;
    }

    let maxSlip = 0;
    let peakPuddle = 0;

    // Per-wheel suspension + Pacejka combined-slip tire force + real hydrodynamic puddle displacement!
    for (let i = 0; i < 4; i++) {
      const w = this.wheels[i];
      const isFront = i < 2;
      const isRear = !isFront;

      w.steerAngle = isFront ? this.steerSmoothed : 0;

      // Wheel spin update (with handbrake lock on rear!)
      const brakeBias = isFront ? 0.64 : 0.36;
      const escExtra = [escBrakeFL, escBrakeFR, escBrakeRL, escBrakeRR][i];
      let wheelBrake = Math.min(1.0, brake * brakeBias * 1.55 + escExtra);
      if (input.handbrake && isRear) wheelBrake = 1.0;

      // ABS modulates braking pressure on wheel lockup!
      if (this.assists.abs && wheelBrake > 0.15 && speedMs > 4.0 && w.slipRatio < -0.14 && !(input.handbrake && isRear)) {
        wheelBrake *= 0.22;
        this.assistsActive.abs = true;
      }

      if (!w.grounded) {
        const driveT = isRear ? engTorque * 0.5 : 0;
        const brakeT = wheelBrake * 3800 * Math.sign(w.omega);
        w.omega += ((driveT - brakeT) / WHEEL_INERTIA) * dt;
        w.omega *= 0.992;
        w.spinAngle += w.omega * dt;
        w.slipRatio = 0;
        w.slipAngle = 0;
        continue;
      }

      // Compute exact suspension vertical load (filtered critically-damped coilovers + gentle progressive bump stop)
      const rawCompVel = THREE.MathUtils.clamp((w.compression - prevComp[i]) / dt, -2.5, 2.5);
      this.smoothCompVel[i] = THREE.MathUtils.lerp(this.smoothCompVel[i], rawCompVel, 0.24);
      const compVel = this.smoothCompVel[i];
      const damp = compVel > 0 ? SUSP_DAMP_COMP : SUSP_DAMP_REBOUND;
      const bumpStop = w.compression > SUSP_REST_LENGTH * 0.8 ? (w.compression - SUSP_REST_LENGTH * 0.8) * 38000 : 0;
      const arbTerm = THREE.MathUtils.clamp(
        i === 0 ? arbFront : i === 1 ? -arbFront : i === 2 ? arbRear : -arbRear,
        -2600,
        2600
      );
      const normalLoad = Math.max(
        0,
        Math.min(11000, w.compression * SUSP_STIFFNESS + compVel * damp + bumpStop + arbTerm)
      );
      w.load = normalLoad;

      // Contact velocity at wheel hub including chassis angular velocity
      this._vAttach.copy(w.localAttach).applyQuaternion(this.quaternion).add(this.position);
      this._vLever.subVectors(w.worldContact, this.position);
      this._vCross.crossVectors(this._vAngVel, this._vLever);
      this._vWheelVel.addVectors(this._vVel, this._vCross);

      // Wheel forward/right directions rotated by steer angle
      this._qSteer.setFromAxisAngle(this._vUp, w.steerAngle);
      this._vFwdDir.copy(this._vForward).applyQuaternion(this._qSteer);
      this._vLatDir.copy(this._vRight).applyQuaternion(this._qSteer);

      const vLong = this._vWheelVel.dot(this._vFwdDir);
      const vLat = this._vWheelVel.dot(this._vLatDir);

      // Update wheel angular velocity with drive + brake + ground reaction
      const driveT = isRear ? engTorque * 0.5 : 0;
      const targetFreeOmega = vLong / WHEEL_RADIUS;
      const brakeMaxTorque = wheelBrake * 4600;
      w.omega += (driveT / WHEEL_INERTIA) * dt;
      if (brakeMaxTorque > 0) {
        const stopSign = Math.sign(w.omega || vLong || 1);
        const delta = (brakeMaxTorque / WHEEL_INERTIA) * dt;
        if (Math.abs(w.omega) <= delta && Math.abs(vLong) < 1.2) {
          w.omega = 0;
        } else {
          w.omega -= stopSign * delta;
        }
      }

      // Slip ratio & slip angle (smooth launch coupling prevents artificial stationary burnout / shudder)
      const denomLong = Math.max(2.8, Math.abs(vLong));
      const slipRatio = THREE.MathUtils.clamp((w.omega * WHEEL_RADIUS - vLong) / denomLong, -1.2, 1.2);
      const slipAngle = Math.atan2(vLat, Math.max(2.2, Math.abs(vLong)));
      w.slipRatio = slipRatio;
      w.slipAngle = slipAngle;

      // Exact CPU twin of GLSL wetPuddle() — determines standing water under THIS tire!
      const pDepth = samplePuddleDepth(w.worldContact.x, w.worldContact.z, this.wetness);
      w.puddleDepth = pDepth;
      if (pDepth > peakPuddle) peakPuddle = pDepth;

      // Hydroplaning lift above ~90 km/h inside deep standing puddles
      const hydroFactor = speedKmh > 85 && pDepth > 0.25
        ? THREE.MathUtils.clamp(((speedKmh - 85) / 110) * pDepth, 0, 0.34)
        : 0;

      // Simplified Pacejka Magic Formula driven organically by wetness + automatic scenario + hydroplaning!
      const wetGripMul = THREE.MathUtils.lerp(1.0, 0.87, this.wetness) * (1 - hydroFactor);
      let tireGripMul = isRear ? 1.42 : 1.28;
      if (this.driftIntensity > 0.05) {
        // Real weight transfer & slip-angle breakaway relaxes rear lateral grip naturally
        tireGripMul = isRear
          ? THREE.MathUtils.lerp(1.42, 0.86, this.driftIntensity)
          : THREE.MathUtils.lerp(1.28, 1.42, this.driftIntensity * 0.65);
      }
      const mu = tireGripMul * wetGripMul * surfData[i].surfaceGrip * (input.handbrake && isRear ? 0.5 : 1.0);
      const maxTireForce = normalLoad * mu;

      const pacejkaLong = Math.sin(1.32 * Math.atan(9.0 * slipRatio)) * maxTireForce;
      const pacejkaLat = -Math.sin(1.42 * Math.atan(8.6 * slipAngle)) * maxTireForce;

      // Combined-slip friction circle / ellipse so braking + turning realistically trades grip
      let fLong = pacejkaLong;
      let fLat = pacejkaLat;
      const mag = Math.hypot(fLong, fLat);
      if (mag > maxTireForce && mag > 1e-4) {
        const scale = maxTireForce / mag;
        fLong *= scale;
        fLat *= scale;
      }

      // Feed longitudinal tire reaction back into wheel inertia
      w.omega -= ((fLong * WHEEL_RADIUS) / WHEEL_INERTIA) * dt;
      // Smoothly couple wheel speed to road speed when coasting or launching gently
      if (effectiveThrottle < 0.02 && wheelBrake < 0.02) {
        w.omega = THREE.MathUtils.lerp(w.omega, targetFreeOmega, 0.35);
      } else {
        w.omega = THREE.MathUtils.lerp(w.omega, targetFreeOmega, 0.015);
      }
      w.omega = THREE.MathUtils.clamp(w.omega, -220, 220);
      w.spinAngle += w.omega * dt;

      // Track peak slip for audio squeal & tire smoke particles
      const combinedSlip = Math.hypot(slipRatio * 0.85, Math.sin(slipAngle) * 1.15);
      if (combinedSlip > maxSlip) maxSlip = combinedSlip;

      // Authentic hydrodynamic water-displacement drag on THIS specific wheel!
      // When only left or right wheels hit a puddle, the car realistically tugs toward the water.
      const waterDrag = pDepth > 0.08 && speedMs > 4.0 ? pDepth * 0.72 * speedMs * speedMs : 0;

      // Total 3D force vector for this wheel
      this._vForce
        .set(0, 0, 0)
        .addScaledVector(surfData[i].normal, normalLoad)
        .addScaledVector(this._vFwdDir, fLong - Math.sign(vLong || 1) * waterDrag)
        .addScaledVector(this._vLatDir, fLat);

      // Apply at wheel hub height (reduces artificial tipping while keeping real pitch/roll transfer!)
      const appY = this._vAttach.y - 0.14;
      this.tmpForce!.Set(this._vForce.x, this._vForce.y, this._vForce.z);
      this.tmpPoint!.Set(this._vAttach.x, appY, this._vAttach.z);
      bi.AddForce(id, this.tmpForce!, this.tmpPoint!, this.jolt!.EActivation_Activate);
    }

    this.tireSlipMax = maxSlip;
    this.maxPuddleDepth = peakPuddle;

    // Aerodynamic drag & high-speed downforce (keeps the GT planted above 180 km/h)
    const dragMag = 0.34 * 1.225 * 2.15 * 0.5 * speedMs * speedMs;
    const rollResist = 160 * Math.min(1, speedMs);
    const downforce = 0.82 * speedMs * speedMs;
    if (speedMs > 0.05) {
      const fx = (-this._vVel.x / speedMs) * (dragMag + rollResist) - this._vUp.x * downforce;
      const fy = (-this._vVel.y / speedMs) * dragMag - this._vUp.y * downforce;
      const fz = (-this._vVel.z / speedMs) * (dragMag + rollResist) - this._vUp.z * downforce;
      this.tmpForce!.Set(fx, fy, fz);
      bi.AddForce(id, this.tmpForce!, this.jolt!.EActivation_Activate);
    }

    // Natural drift initiation & anti-spinout counter-steer assist when real-world slide occurs
    let driftStabilize = 0;
    if (this.driftIntensity > 0.15 && speedMs > 6.0) {
      const slipRad = THREE.MathUtils.degToRad(this.driftAngleDeg);
      if (Math.abs(slipRad) > 0.54) {
        // Gently catches extreme backward spinouts so keyboard players can hold stylish slides
        driftStabilize = Math.sign(slipRad) * (Math.abs(slipRad) - 0.54) * 3400;
      }
      if (absSteer > 0.25 && (input.handbrake || (throttle > 0.55 && this.driftScenario === 'power'))) {
        driftStabilize += this.steerSmoothed * 2300 * this.driftIntensity;
      }
    }

    // Chassis pitch/roll/yaw hydraulic damping for silky, planted real-life road composure
    this.tmpTorque!.Set(
      -this._vAngVel.x * 1650,
      -this._vAngVel.y * (180 + speedMs * 28) + driftStabilize,
      -this._vAngVel.z * 2100
    );
    bi.AddTorque(id, this.tmpTorque!, this.jolt!.EActivation_Activate);

    // Keep car upright if ever flipped violently in a crash
    if (this._vUp.y < 0.2) {
      this.resetToRoad();
    }

    // Step Jolt Physics world!
    this.joltInterface!.Step(dt, 1);

    void latSpeed;
    return { throttleApplied: effectiveThrottle, brakeApplied: brake };
  }

  private buildTelemetry(throttleApplied: number, brakeApplied: number): CarTelemetry {
    const speedMs = this._vVel.length();
    return {
      position: this.renderPos.clone(),
      quaternion: this.renderQuat.clone(),
      speedMs,
      speedKmh: speedMs * 3.6,
      rpm: this.rpm,
      gear: this.gear,
      throttleApplied,
      brakeApplied,
      steerAngle: this.steerSmoothed,
      gLat: this.smoothGLat,
      gLong: this.smoothGLong,
      tireSlipMax: this.tireSlipMax,
      revLimiter: this.revLimiter,
      roadS: this.roadS,
      zone: this.zone,
      lateralOffset: this.lateralOffset,
      wheels: this.wheels,
      assistsActive: { ...this.assistsActive },
      impactStrength: this.impactStrength,
      lastShiftTime: this.lastShiftTime,
      distanceMeters: this.distanceMeters,
      peakSpeedKmh: this.peakSpeedKmh,
      driftAngleDeg: this.driftAngleDeg,
      isDrifting: this.isDrifting,
      driftScenario: this.driftScenario,
      driftIntensity: this.driftIntensity,
      driftScore: Math.round(this.driftScore),
      brakeTemp: this.brakeTemp,
      turboBoost: this.turboBoost,
      wetness: this.wetness,
      maxPuddleDepth: this.maxPuddleDepth,
    };
  }

  public dispose(): void {
    if (this.jolt && this.joltInterface) {
      if (this.tmpForce) this.jolt.destroy(this.tmpForce);
      if (this.tmpPoint) this.jolt.destroy(this.tmpPoint);
      if (this.tmpTorque) this.jolt.destroy(this.tmpTorque);
      if (this.tmpPos) this.jolt.destroy(this.tmpPos);
      if (this.tmpRot) this.jolt.destroy(this.tmpRot);
      this.jolt.destroy(this.joltInterface);
    }
  }
}
