import * as THREE from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { CarTelemetry } from './physics';
import { createContactShadowTexture, createFabricTextures, createWaterRingTexture } from './textures';

interface SmokeParticle {
  sprite: THREE.Sprite;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

interface VaporParticle {
  sprite: THREE.Sprite;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  startScale: number;
  endScale: number;
  baseOpacity: number;
}

interface ArmRig {
  side: -1 | 1;
  shoulderLocal: THREE.Vector3;
  upperMesh: THREE.Mesh;
  elbowJoint: THREE.Mesh;
  forearmMesh: THREE.Mesh;
  wristJoint: THREE.Mesh;
  handGroup: THREE.Group;
  upperLen: number;
  forearmLen: number;
}

interface ExhaustTipRig {
  localPos: THREE.Vector3;
  outerFlame: THREE.Mesh;
  innerFlame: THREE.Mesh;
  outerMat: THREE.ShaderMaterial;
  innerMat: THREE.ShaderMaterial;
  heatRingMat: THREE.MeshStandardMaterial;
  flameLife: number;
  flameMaxLife: number;
  flameScale: number;
}

interface SplashDrop {
  sprite: THREE.Sprite;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

interface WakeRing {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
}

export interface PaintSwatch {
  name: string;
  hex: number;
  metalness: number;
  roughness: number;
}

export const PAINT_SWATCHES: PaintSwatch[] = [
  { name: 'Rosso Corsa', hex: 0xc2181d, metalness: 0.58, roughness: 0.2 },
  { name: 'Grigio Titanio', hex: 0x9aa4b2, metalness: 0.85, roughness: 0.2 },
  { name: 'Giallo Modena', hex: 0xd9a11e, metalness: 0.48, roughness: 0.22 },
  { name: 'Blu Corsa', hex: 0x1e4d92, metalness: 0.72, roughness: 0.19 },
  { name: 'Nero Daytona', hex: 0x1f2228, metalness: 0.78, roughness: 0.18 },
];

function createSoftSmokeTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, 'rgba(232,235,238,0.85)');
  grad.addColorStop(0.5, 'rgba(218,222,228,0.35)');
  grad.addColorStop(1, 'rgba(218,222,228,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Full-detail Ferrari 458 Italia glTF model (CC BY 4.0, vicent091036):
 * - Exterior: clearcoat metallic paint (P), articulated wheels/steering/suspension,
 *   glowing round LED taillights + center CHMSL brake light, heated glowing brake discs,
 *   volumetric headlight beam cones, exhaust backfire flame flash, animated wipers in Storm rain,
 *   persistent InstancedMesh rubber skidmarks, and wet spray / dry drift smoke plumes.
 * - Interior: animated Ferrari steering wheel with F1-style shift LEDs (`steering_red_lights`),
 *   live animated yellow tachometer dial (sweeping red needle + redline + gear),
 *   and live flanking Left/Right Ferrari TFT LCD screens (speed, gear, assists, boost, brake temp, trip).
 */
export class GTCoupe {
  public readonly root = new THREE.Group();
  public readonly bodyGroup = new THREE.Group();
  public readonly cockpitAnchor = new THREE.Object3D();
  public readonly hoodAnchor = new THREE.Object3D();
  public readonly bumperAnchor = new THREE.Object3D();
  public readonly smokeGroup = new THREE.Group();

  private paintMat: THREE.MeshPhysicalMaterial;
  private brakeMat: THREE.MeshStandardMaterial;
  private chmslMat: THREE.MeshStandardMaterial;
  private rotorGlowMat: THREE.MeshStandardMaterial;
  private shiftLedMat: THREE.MeshStandardMaterial;
  private headlightMat: THREE.MeshStandardMaterial;

  private wheelSteerPivots: Array<THREE.Object3D | null> = [null, null, null, null];
  private wheelSpinNodes: Array<THREE.Object3D | null> = [null, null, null, null];
  private steeringWheelNode: THREE.Object3D | null = null;
  private wipersNode: THREE.Object3D | null = null;
  private wipersBaseQuat = new THREE.Quaternion();
  private steeringBaseQuat = new THREE.Quaternion();
  private wheelBaseY: number[] = [0.358, 0.36, 0.358, 0.358];

  private readonly headSpotL: THREE.SpotLight;
  private readonly headSpotR: THREE.SpotLight;
  private readonly beamCones: THREE.Mesh[] = [];

  // Real-world Ferrari 458 triple-center exhaust system
  private readonly exhaustRigs: ExhaustTipRig[] = [];
  private readonly exhaustLight: THREE.PointLight;
  private readonly vaporPool: VaporParticle[] = [];
  private vaporCursor = 0;
  private vaporTimer = 0;
  private exhaustHeat = 0;
  private exhaustPopTimers: number[] = [];
  private pendingAudioPop = 0;
  private revLimiterPopCooldown = 0;
  private lastSeenShift = -10;
  private prevThrottle = 0;
  private carModelOffsetY = -0.4;

  // Live Ferrari 458 Cockpit Instrument Cluster (Tach + Left TFT + Right TFT)
  private readonly cockpitClusterGroup = new THREE.Group();
  private readonly tachCtx: CanvasRenderingContext2D;
  private readonly tachTex: THREE.CanvasTexture;
  private readonly tftLCtx: CanvasRenderingContext2D;
  private readonly tftLTex: THREE.CanvasTexture;
  private readonly tftRCtx: CanvasRenderingContext2D;
  private readonly tftRTex: THREE.CanvasTexture;

  // Persistent rubber tire skidmark InstancedMesh pool
  private readonly skidMax = 280;
  private readonly skidMesh: THREE.InstancedMesh;
  private skidCursor = 0;
  private readonly skidDummy = new THREE.Object3D();
  private lastSkidPos: Array<THREE.Vector3 | null> = [null, null];

  private readonly smokePool: SmokeParticle[] = [];
  private smokeCursor = 0;

  // Photoscanned real human driver (`LeePerrySmith.glb` w/ real skin PBR maps + carbon GT3 helmet + live steering IK)
  private readonly driverGroup = new THREE.Group();
  private readonly driverTorso = new THREE.Group();
  private readonly driverHead = new THREE.Group();
  private armRigs: ArmRig[] = [];
  private readonly gripLeftLocal = new THREE.Vector3(-0.168, 0.012, 0.012);
  private readonly gripRightLocal = new THREE.Vector3(0.168, 0.012, 0.012);
  private readonly _ikTmp1 = new THREE.Vector3();
  private readonly _ikTmp2 = new THREE.Vector3();
  private readonly _ikTmp3 = new THREE.Vector3();
  private readonly _ikTmp4 = new THREE.Vector3();
  private readonly _ikTmp5 = new THREE.Vector3();
  private readonly _ikUp = new THREE.Vector3(0, 1, 0);
  private readonly _ikQuatInv = new THREE.Quaternion();
  private readonly _ikBasis = new THREE.Matrix4();

  // Gravity-arcing water splash plumes & expanding puddle wake rings
  private readonly splashPool: SplashDrop[] = [];
  private splashCursor = 0;
  private readonly wakePool: WakeRing[] = [];
  private wakeCursor = 0;
  private wakeTimer = 0;

  public headlightsOn = true;
  public paintIndex = 0;
  public modelTemplate: THREE.Object3D | null = null;
  private modelLoadedCallbacks: Array<(template: THREE.Object3D) => void> = [];
  private animTime = 0;

  constructor(scene: THREE.Scene) {
    this.root.add(this.bodyGroup);

    const contactTex = createContactShadowTexture();
    const contactShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(2.9, 5.65),
      new THREE.MeshBasicMaterial({ map: contactTex, transparent: true, opacity: 0.78, depthWrite: false })
    );
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.set(0, -0.37, 0.08);
    this.root.add(contactShadow);

    const initial = PAINT_SWATCHES[this.paintIndex];
    this.paintMat = new THREE.MeshPhysicalMaterial({
      color: initial.hex,
      metalness: initial.metalness,
      roughness: initial.roughness,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      envMapIntensity: 1.65,
    });

    this.brakeMat = new THREE.MeshStandardMaterial({
      color: 0x991210,
      emissive: 0xff2218,
      emissiveIntensity: 0.9,
      roughness: 0.16,
      metalness: 0.2,
    });

    this.chmslMat = new THREE.MeshStandardMaterial({
      color: 0x6e0e0b,
      emissive: 0xff1e14,
      emissiveIntensity: 0.2,
      roughness: 0.2,
    });

    this.rotorGlowMat = new THREE.MeshStandardMaterial({
      color: 0x585d64,
      metalness: 0.85,
      roughness: 0.32,
      emissive: 0xff5212,
      emissiveIntensity: 0.0,
    });

    this.shiftLedMat = new THREE.MeshStandardMaterial({
      color: 0x2b1010,
      emissive: 0xff241a,
      emissiveIntensity: 0.15,
      roughness: 0.15,
    });

    this.headlightMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xfff3dc,
      emissiveIntensity: 3.2,
      roughness: 0.1,
    });

    // Real headlight SpotLights + volumetric scatter cones
    this.headSpotL = new THREE.SpotLight(0xfff1d6, 26, 95, 0.42, 0.55, 1.4);
    this.headSpotL.position.set(-0.72, 0.28, -2.05);
    this.headSpotL.target.position.set(-0.5, -0.6, -28);
    this.bodyGroup.add(this.headSpotL, this.headSpotL.target);

    this.headSpotR = new THREE.SpotLight(0xfff1d6, 26, 95, 0.42, 0.55, 1.4);
    this.headSpotR.position.set(0.72, 0.28, -2.05);
    this.headSpotR.target.position.set(0.5, -0.6, -28);
    this.bodyGroup.add(this.headSpotR, this.headSpotR.target);

    const coneGeo = new THREE.ConeGeometry(2.6, 16, 20, 1, true);
    coneGeo.rotateX(Math.PI / 2);
    coneGeo.translate(0, 0, -8.2);
    const coneMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: { uOpacity: { value: 0.14 } },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vNorm;
        varying vec3 vView;
        void main() {
          vUv = uv;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vNorm = normalize(normalMatrix * normal);
          vView = normalize(-mv.xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uOpacity;
        varying vec2 vUv;
        varying vec3 vNorm;
        varying vec3 vView;
        void main() {
          float fade = pow(1.0 - vUv.y, 1.9);
          float rim = pow(abs(dot(vNorm, vView)), 1.6);
          gl_FragColor = vec4(vec3(1.0, 0.94, 0.82), fade * rim * uOpacity);
        }
      `,
    });
    for (const sx of [-0.72, 0.72]) {
      const cone = new THREE.Mesh(coneGeo, coneMat);
      cone.position.set(sx, 0.26, -2.05);
      cone.rotation.x = -0.05;
      this.bodyGroup.add(cone);
      this.beamCones.push(cone);
    }

    // === REAL-WORLD FERRARI 458 TRIPLE-CENTER EXHAUST SYSTEM ===
    // Exact bore centers measured directly inside the 3 chrome tailpipe tips of ferrari.glb!
    const exhaustCoords: THREE.Vector3[] = [
      new THREE.Vector3(-0.088, -0.005, 2.248),
      new THREE.Vector3(0.0, -0.005, 2.262),
      new THREE.Vector3(0.088, -0.005, 2.248),
    ];

    const makeFlameShader = (coreColor: THREE.Color, tipColor: THREE.Color, isCore: boolean) =>
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        uniforms: {
          uIntensity: { value: 0.0 },
          uTime: { value: 0.0 },
          uCoreColor: { value: coreColor },
          uTipColor: { value: tipColor },
          uSeed: { value: Math.random() * 10.0 },
        },
        vertexShader: /* glsl */ `
          uniform float uTime;
          uniform float uSeed;
          varying vec2 vUv;
          varying vec3 vNorm;
          varying vec3 vView;
          void main() {
            vUv = uv;
            vec3 pos = position;
            float tipMask = smoothstep(0.0, 1.0, uv.y);
            float flick = sin(uTime * 68.0 + uSeed + uv.y * 9.0) * 0.012 + cos(uTime * 43.0 + uv.y * 14.0) * 0.008;
            pos.x += flick * tipMask;
            pos.y += cos(uTime * 57.0 + uSeed * 1.3 + uv.y * 7.0) * 0.01 * tipMask;
            vec4 mv = modelViewMatrix * vec4(pos, 1.0);
            vNorm = normalize(normalMatrix * normal);
            vView = normalize(-mv.xyz);
            gl_Position = projectionMatrix * mv;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uIntensity;
          uniform float uTime;
          uniform vec3 uCoreColor;
          uniform vec3 uTipColor;
          uniform float uSeed;
          varying vec2 vUv;
          varying vec3 vNorm;
          varying vec3 vView;
          void main() {
            float axial = 1.0 - smoothstep(0.0, 1.0, vUv.y);
            float baseFade = smoothstep(0.0, 0.14, vUv.y);
            float flicker = 0.72 + 0.28 * sin(uTime * 82.0 + vUv.y * 16.0 + uSeed);
            float fresnel = pow(abs(dot(vNorm, vView)), ${isCore ? '0.9' : '1.35'});
            float alpha = pow(axial, ${isCore ? '1.3' : '1.05'}) * baseFade * fresnel * flicker * uIntensity;
            vec3 col = mix(uTipColor, uCoreColor, pow(axial, 1.2));
            gl_FragColor = vec4(col * (${isCore ? '3.4' : '2.6'}), alpha);
          }
        `,
      });

    // Build flame cones pointing straight rearward (+Z), origin right inside the tailpipe bores
    const outerConeGeo = new THREE.ConeGeometry(0.048, 0.54, 16, 6, true);
    outerConeGeo.rotateX(Math.PI / 2); // tip points to +Z
    outerConeGeo.translate(0, 0, 0.27);

    const innerConeGeo = new THREE.ConeGeometry(0.024, 0.29, 14, 4, true);
    innerConeGeo.rotateX(Math.PI / 2);
    innerConeGeo.translate(0, 0, 0.145);

    const heatBarrelGeo = new THREE.CylinderGeometry(0.028, 0.026, 0.08, 18, 1, true);
    heatBarrelGeo.rotateX(Math.PI / 2);

    for (let i = 0; i < exhaustCoords.length; i++) {
      const tipPos = exhaustCoords[i];
      const heatRingMat = new THREE.MeshStandardMaterial({
        color: 0x161414,
        metalness: 0.72,
        roughness: 0.5,
        emissive: 0xff420c,
        emissiveIntensity: 0.0,
        side: THREE.DoubleSide,
      });
      const barrel = new THREE.Mesh(heatBarrelGeo, heatRingMat);
      barrel.position.set(tipPos.x, tipPos.y, tipPos.z - 0.042);
      this.bodyGroup.add(barrel);

      const outerMat = makeFlameShader(new THREE.Color(0xfff0a0), new THREE.Color(0xff520c), false);
      const outerFlame = new THREE.Mesh(outerConeGeo, outerMat);
      outerFlame.position.copy(tipPos);
      outerFlame.visible = false;
      this.bodyGroup.add(outerFlame);

      const innerMat = makeFlameShader(new THREE.Color(0xeef8ff), new THREE.Color(0x4ea8ff), true);
      const innerFlame = new THREE.Mesh(innerConeGeo, innerMat);
      innerFlame.position.copy(tipPos);
      innerFlame.visible = false;
      this.bodyGroup.add(innerFlame);

      this.exhaustRigs.push({
        localPos: tipPos.clone(),
        outerFlame,
        innerFlame,
        outerMat,
        innerMat,
        heatRingMat,
        flameLife: 0,
        flameMaxLife: 0.16,
        flameScale: 1,
      });
    }

    // Momentary warm rear-diffuser light illuminating the chrome pipes & wet asphalt on backfires!
    this.exhaustLight = new THREE.PointLight(0xff8428, 0, 7.5, 1.8);
    this.exhaustLight.position.set(0, 0.04, 2.48);
    this.bodyGroup.add(this.exhaustLight);

    // Continuous world-space exhaust vapor / condensation plume & soot burst pool
    const vaporTex = createSoftSmokeTexture();
    for (let i = 0; i < 72; i++) {
      const vMat = new THREE.SpriteMaterial({
        map: vaporTex,
        color: 0xdbe4ec,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(vMat);
      sprite.visible = false;
      this.smokeGroup.add(sprite);
      this.vaporPool.push({
        sprite,
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 0.9,
        startScale: 0.12,
        endScale: 0.55,
        baseOpacity: 0.25,
      });
    }

    // === LIVE ANIMATED FERRARI 458 COCKPIT INSTRUMENT CLUSTER ===
    const makeCanvas = (w: number, h: number) => {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d')!;
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      return { ctx, tex };
    };
    const tach = makeCanvas(256, 256);
    this.tachCtx = tach.ctx;
    this.tachTex = tach.tex;
    const tftL = makeCanvas(256, 160);
    this.tftLCtx = tftL.ctx;
    this.tftLTex = tftL.tex;
    const tftR = makeCanvas(256, 160);
    this.tftRCtx = tftR.ctx;
    this.tftRTex = tftR.tex;

    // Position flush over Ferrari's real yellow tach & flanking dual black TFT pods
    // (seen directly in final_step_93.png / final_step_106.png!)
    this.cockpitClusterGroup.position.set(-0.346, 0.455, -0.585);
    this.cockpitClusterGroup.rotation.x = -0.18;

    const tachDisc = new THREE.Mesh(
      new THREE.CircleGeometry(0.056, 32),
      new THREE.MeshBasicMaterial({ map: this.tachTex })
    );
    tachDisc.position.set(0, 0.008, 0.01);

    const screenL = new THREE.Mesh(
      new THREE.PlaneGeometry(0.092, 0.058),
      new THREE.MeshBasicMaterial({ map: this.tftLTex })
    );
    screenL.position.set(-0.128, -0.012, 0.002);

    const screenR = new THREE.Mesh(
      new THREE.PlaneGeometry(0.092, 0.058),
      new THREE.MeshBasicMaterial({ map: this.tftRTex })
    );
    screenR.position.set(0.128, -0.012, 0.002);

    this.cockpitClusterGroup.add(tachDisc, screenL, screenR);
    this.cockpitClusterGroup.visible = false;
    this.bodyGroup.add(this.cockpitClusterGroup);

    // Camera anchor mounts aligned precisely with ferrari.glb cockpit/hood/bumper
    this.cockpitAnchor.position.set(-0.346, 0.59, -0.06);
    this.hoodAnchor.position.set(0, 0.62, -0.82);
    this.bumperAnchor.position.set(0, 0.2, -2.26);
    this.bodyGroup.add(this.cockpitAnchor, this.hoodAnchor, this.bumperAnchor);

    // Persistent GPU-instanced dark rubber tire skidmarks
    const skidGeo = new THREE.PlaneGeometry(0.28, 0.65);
    skidGeo.rotateX(-Math.PI / 2);
    const skidMat = new THREE.MeshBasicMaterial({
      color: 0x0b0c0e,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    });
    this.skidMesh = new THREE.InstancedMesh(skidGeo, skidMat, this.skidMax);
    this.skidMesh.frustumCulled = false;
    this.skidDummy.scale.set(0, 0, 0);
    this.skidDummy.updateMatrix();
    for (let i = 0; i < this.skidMax; i++) {
      this.skidMesh.setMatrixAt(i, this.skidDummy.matrix);
    }
    this.skidMesh.instanceMatrix.needsUpdate = true;
    scene.add(this.skidMesh);

    // Soft radial-gradient billboard tire smoke & rain water-spray pool
    const smokeTex = createSoftSmokeTexture();
    for (let i = 0; i < 64; i++) {
      const sMat = new THREE.SpriteMaterial({
        map: smokeTex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(sMat);
      sprite.visible = false;
      this.smokeGroup.add(sprite);
      this.smokePool.push({ sprite, vel: new THREE.Vector3(), life: 0, maxLife: 1 });
    }

    // High-speed puddle bow-wave water splash droplets (gravity arcing!)
    for (let i = 0; i < 88; i++) {
      const dMat = new THREE.SpriteMaterial({
        map: smokeTex,
        color: 0xd8ebfc,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(dMat);
      sprite.visible = false;
      this.smokeGroup.add(sprite);
      this.splashPool.push({ sprite, vel: new THREE.Vector3(), life: 0, maxLife: 0.55 });
    }

    // Expanding concentric puddle wake rings on the asphalt behind tires
    const ringTex = createWaterRingTexture();
    const ringGeo = new THREE.PlaneGeometry(0.95, 0.95);
    ringGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < 36; i++) {
      const rMat = new THREE.MeshBasicMaterial({
        map: ringTex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -3,
      });
      const mesh = new THREE.Mesh(ringGeo, rMat);
      mesh.visible = false;
      this.smokeGroup.add(mesh);
      this.wakePool.push({ mesh, life: 0, maxLife: 0.9 });
    }

    this.buildHumanPBRDriver();

    scene.add(this.smokeGroup);
    scene.add(this.root);

    this.loadFerrariGLB();
  }

  private buildHumanPBRDriver(): void {
    // Real photoscanned human head (`LeePerrySmith.glb`) with authentic color, normal & roughness maps!
    const texLoader = new THREE.TextureLoader();
    const skinColor = texLoader.load('./models/head/Map-COL.jpg');
    skinColor.colorSpace = THREE.SRGBColorSpace;
    const skinNormal = texLoader.load('./models/head/Normal.jpg');
    skinNormal.colorSpace = THREE.NoColorSpace;
    const skinSpec = texLoader.load('./models/head/Spec.jpg');
    skinSpec.colorSpace = THREE.NoColorSpace;

    const headMat = new THREE.MeshPhysicalMaterial({
      map: skinColor,
      normalMap: skinNormal,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: skinSpec,
      color: 0xe6cbb8, // warm natural skin balance under cool Storm HDRI (no pale/grey tint!)
      roughness: 0.78,
      metalness: 0.0,
      clearcoat: 0.05,
      clearcoatRoughness: 0.7,
    });

    const fabricPBR = createFabricTextures(4);
    const jacketMat = new THREE.MeshStandardMaterial({
      map: fabricPBR.map,
      normalMap: fabricPBR.normalMap,
      normalScale: new THREE.Vector2(1.0, 1.0),
      roughnessMap: fabricPBR.roughnessMap,
      roughness: 1.0,
      metalness: 0.04,
    });
    const helmetShellMat = new THREE.MeshPhysicalMaterial({
      color: 0x16191e, // sleek matte-satin carbon-charcoal GT racing helmet
      metalness: 0.45,
      roughness: 0.24,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      envMapIntensity: 1.65,
    });
    const visorMat = new THREE.MeshPhysicalMaterial({
      color: 0x0b1118, // dark smoked iridium visor
      metalness: 0.92,
      roughness: 0.04,
      clearcoat: 1.0,
      transparent: true,
      opacity: 0.88,
      envMapIntensity: 2.0,
    });
    const gloveMat = new THREE.MeshStandardMaterial({
      color: 0x1a1c20,
      roughness: 0.58,
      metalness: 0.08,
    });
    const accentMat = new THREE.MeshStandardMaterial({ color: 0x941e1a, roughness: 0.82, metalness: 0.04 });
    const buckleMat = new THREE.MeshStandardMaterial({ color: 0x9aa0a8, roughness: 0.28, metalness: 0.88 });

    // Positioned cleanly inside the Ferrari 458 Spider bucket seat — close enough for natural bent elbows!
    this.driverGroup.position.set(-0.346, 0.105, 0.12);
    this.driverTorso.position.set(0, 0.0, 0);
    this.driverGroup.add(this.driverTorso);

    // Tailored GT racing suit torso & broad shoulders tucked naturally inside seat bolsters
    const chest = new THREE.Mesh(new THREE.CapsuleGeometry(0.145, 0.24, 8, 16), jacketMat);
    chest.scale.set(1.25, 1.0, 0.82);
    chest.position.set(0, 0.15, 0.05);
    chest.rotation.x = 0.26;
    chest.castShadow = true;
    this.driverTorso.add(chest);

    const shoulders = new THREE.Mesh(new THREE.CapsuleGeometry(0.088, 0.22, 6, 14), jacketMat);
    shoulders.rotation.z = Math.PI / 2;
    shoulders.position.set(0, 0.275, 0.06);
    shoulders.castShadow = true;
    this.driverTorso.add(shoulders);

    // Flush contoured 4-point woven Nomex shoulder harnesses hugging the curved chest & shoulders!
    for (const sx of [-0.082, 0.082]) {
      const strapCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(sx * 1.05, 0.265, 0.135), // anchored behind seat headrest pass-through
        new THREE.Vector3(sx * 1.02, 0.352, 0.042), // flush over top of shoulder
        new THREE.Vector3(sx * 0.94, 0.275, -0.044), // hugs upper collarbone
        new THREE.Vector3(sx * 0.86, 0.165, -0.068), // follows chest curve snugly
        new THREE.Vector3(sx * 0.72, 0.065, -0.058), // tucks down to lap belt buckle
      ]);
      const strapGeo = new THREE.TubeGeometry(strapCurve, 18, 0.015, 8, false);
      const strap = new THREE.Mesh(strapGeo, accentMat);
      strap.scale.set(1.5, 1.0, 0.42);
      strap.castShadow = true;
      this.driverTorso.add(strap);

      const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.022, 0.012), buckleMat);
      buckle.position.set(sx * 0.94, 0.22, -0.065);
      buckle.rotation.x = 0.22;
      this.driverTorso.add(buckle);
    }

    // Subtle matte crimson racing collar
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.068, 0.015, 8, 16), accentMat);
    collar.rotation.x = Math.PI / 2 + 0.22;
    collar.position.set(0, 0.315, 0.035);
    this.driverTorso.add(collar);

    // Head pivot — real photoscanned face inside a sleek concentric carbon GT3 full-face helmet!
    this.driverHead.position.set(0, 0.405, 0.02);
    this.driverTorso.add(this.driverHead);

    const gltfLoader = new GLTFLoader();
    gltfLoader.load(
      './models/head/LeePerrySmith.glb',
      (gltf) => {
        const headMesh = gltf.scene.children[0] as THREE.Mesh;
        headMesh.material = headMat;
        headMesh.castShadow = true;
        headMesh.receiveShadow = true;
        // Exact real adult head scale facing forward (-Z), seated cleanly inside helmet shell
        headMesh.scale.setScalar(0.033);
        headMesh.rotation.y = Math.PI;
        headMesh.position.set(0, 0.026, 0.008);
        this.driverHead.add(headMesh);

        // Unified concentric GT3 helmet group (same scale & center for shell, stripe, and smoked visor!)
        const helmetGroup = new THREE.Group();
        helmetGroup.position.set(0, 0.034, 0.014);
        helmetGroup.rotation.x = 0.12;
        helmetGroup.scale.set(0.98, 1.07, 1.13);
        this.driverHead.add(helmetGroup);

        // Upper dome (full 360°)
        const helmetCrown = new THREE.Mesh(
          new THREE.SphereGeometry(0.118, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.42),
          helmetShellMat
        );
        helmetCrown.castShadow = true;
        helmetGroup.add(helmetCrown);

        // Sides & rear shell (wraps around ears & skull, leaves crisp front visor aperture open!)
        const helmetSides = new THREE.Mesh(
          new THREE.SphereGeometry(0.118, 28, 18, Math.PI * 1.76, Math.PI * 1.48, Math.PI * 0.34, Math.PI * 0.56),
          helmetShellMat
        );
        helmetSides.castShadow = true;
        helmetGroup.add(helmetSides);

        // Full-face lower chin bar spanning front jaw cleanly
        const chinBar = new THREE.Mesh(
          new THREE.SphereGeometry(0.118, 20, 10, Math.PI * 1.24, Math.PI * 0.52, Math.PI * 0.62, Math.PI * 0.24),
          helmetShellMat
        );
        chinBar.castShadow = true;
        helmetGroup.add(chinBar);

        // Dark recessed interior liner behind chin bar so nothing leaks through cheek gap
        const visorLiner = new THREE.Mesh(
          new THREE.SphereGeometry(0.114, 24, 16),
          new THREE.MeshBasicMaterial({ color: 0x090b0f, side: THREE.BackSide })
        );
        helmetGroup.add(visorLiner);

        // Sleek concentric smoked iridium visor hugging the curved eye port (zero snout protrusion!)
        const visor = new THREE.Mesh(
          new THREE.SphereGeometry(0.1205, 24, 12, Math.PI * 1.22, Math.PI * 0.56, Math.PI * 0.36, Math.PI * 0.28),
          visorMat
        );
        helmetGroup.add(visor);

        // Matte Rosso Corsa racing center stripe following exact helmet dome curvature
        const stripe = new THREE.Mesh(
          new THREE.SphereGeometry(0.120, 10, 20, Math.PI * 0.45, Math.PI * 0.1, 0, Math.PI * 0.88),
          accentMat
        );
        stripe.rotation.y = Math.PI;
        helmetGroup.add(stripe);

        // Anodized temple visor pivot buttons
        const pivotGeo = new THREE.CylinderGeometry(0.011, 0.011, 0.012, 12);
        pivotGeo.rotateZ(Math.PI / 2);
        for (const sx of [-1, 1]) {
          const btn = new THREE.Mesh(pivotGeo, buckleMat);
          btn.position.set(sx * 0.113, 0.008, -0.022);
          helmetGroup.add(btn);
        }
      },
      undefined,
      (err) => console.warn('Could not load LeePerrySmith.glb:', err)
    );

    // === LIVE 2-BONE IK ARTICULATED ARMS (gloved hands stay physically locked onto the steering wheel rim!) ===
    const unitCylGeo = new THREE.CylinderGeometry(0.036, 0.044, 1.0, 12);
    const forearmCylGeo = new THREE.CylinderGeometry(0.029, 0.037, 1.0, 12);
    const buildArmRig = (side: -1 | 1): ArmRig => {
      const shoulderLocal = new THREE.Vector3(side * 0.175, 0.26, 0.055);
      const shoulderCap = new THREE.Mesh(new THREE.SphereGeometry(0.048, 12, 10), jacketMat);
      shoulderCap.position.copy(shoulderLocal);
      this.driverTorso.add(shoulderCap);

      const upperMesh = new THREE.Mesh(unitCylGeo, jacketMat);
      upperMesh.castShadow = true;
      this.driverTorso.add(upperMesh);

      const elbowJoint = new THREE.Mesh(new THREE.SphereGeometry(0.039, 12, 10), jacketMat);
      elbowJoint.castShadow = true;
      this.driverTorso.add(elbowJoint);

      const forearmMesh = new THREE.Mesh(forearmCylGeo, jacketMat);
      forearmMesh.castShadow = true;
      this.driverTorso.add(forearmMesh);

      const wristJoint = new THREE.Mesh(new THREE.SphereGeometry(0.031, 10, 8), gloveMat);
      this.driverTorso.add(wristJoint);

      // Sculpted racing glove gripping around the leather wheel rim (palm + curled fingers + thumb!)
      const handGroup = new THREE.Group();
      const palm = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.072, 0.058), gloveMat);
      palm.position.set(side * 0.012, 0, 0.008);
      palm.castShadow = true;
      handGroup.add(palm);

      const fingers = new THREE.Mesh(new THREE.BoxGeometry(0.042, 0.068, 0.036), gloveMat);
      fingers.position.set(-side * 0.012, 0.006, -0.022);
      fingers.rotation.y = side * 0.35;
      fingers.castShadow = true;
      handGroup.add(fingers);

      const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.011, 0.032, 4, 8), gloveMat);
      thumb.position.set(-side * 0.016, 0.034, 0.004);
      thumb.rotation.z = side * 0.5;
      handGroup.add(thumb);

      const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.031, 0.033, 0.038, 10), accentMat);
      cuff.rotation.x = Math.PI / 2;
      cuff.position.set(side * 0.01, -0.008, 0.042);
      handGroup.add(cuff);

      this.driverTorso.add(handGroup);

      return {
        side,
        shoulderLocal,
        upperMesh,
        elbowJoint,
        forearmMesh,
        wristJoint,
        handGroup,
        upperLen: 0.325,
        forearmLen: 0.315,
      };
    };
    this.armRigs = [buildArmRig(-1), buildArmRig(1)];

    this.bodyGroup.add(this.driverGroup);
  }

  private updateDriverArmIK(): void {
    if (!this.steeringWheelNode) return;
    const swPos = this.steeringWheelNode.position;
    const swQuat = this.steeringWheelNode.quaternion;
    this._ikQuatInv.copy(this.driverTorso.quaternion).invert();

    for (const rig of this.armRigs) {
      const gripLocal = rig.side === -1 ? this.gripLeftLocal : this.gripRightLocal;

      // Exact rim target in driverTorso local space (zero stale matrix lag!)
      const target = this._ikTmp1
        .copy(gripLocal)
        .applyQuaternion(swQuat)
        .add(swPos);
      target.y += this.carModelOffsetY;
      target.sub(this.driverGroup.position).sub(this.driverTorso.position).applyQuaternion(this._ikQuatInv);

      // Compute exact 2-bone IK with natural outward-downward racing elbow bend
      const toTarget = this._ikTmp2.subVectors(target, rig.shoulderLocal);
      const rawDist = toTarget.length();
      const maxReach = rig.upperLen + rig.forearmLen - 0.008;
      const dist = THREE.MathUtils.clamp(rawDist, 0.14, maxReach);
      const dir = toTarget.divideScalar(Math.max(rawDist, 1e-4));

      const cosA = THREE.MathUtils.clamp(
        (rig.upperLen * rig.upperLen + dist * dist - rig.forearmLen * rig.forearmLen) / (2 * rig.upperLen * dist),
        -1,
        1
      );
      const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));

      // Outward/downward elbow pole vector for authentic GT driving posture
      const pole = this._ikTmp3.set(rig.side * 0.62, -0.78, 0.12).normalize();
      const proj = pole.dot(dir);
      const bendDir = pole.addScaledVector(dir, -proj).normalize();

      const elbowPos = this._ikTmp4
        .copy(rig.shoulderLocal)
        .addScaledVector(dir, cosA * rig.upperLen)
        .addScaledVector(bendDir, sinA * rig.upperLen);

      const handPos = this._ikTmp5.copy(rig.shoulderLocal).addScaledVector(dir, dist);

      // Orient & scale upper arm (shoulder -> elbow)
      const upperVec = this._ikTmp2.subVectors(elbowPos, rig.shoulderLocal);
      const upperLen = Math.max(0.05, upperVec.length());
      rig.upperMesh.position.copy(rig.shoulderLocal).addScaledVector(upperVec, 0.5);
      rig.upperMesh.scale.set(1, upperLen, 1);
      rig.upperMesh.quaternion.setFromUnitVectors(this._ikUp, upperVec.divideScalar(upperLen));

      // Elbow joint
      rig.elbowJoint.position.copy(elbowPos);

      // Orient & scale forearm (elbow -> hand on wheel!)
      const foreVec = this._ikTmp2.subVectors(handPos, elbowPos);
      const foreLen = Math.max(0.05, foreVec.length());
      rig.forearmMesh.position.copy(elbowPos).addScaledVector(foreVec, 0.5);
      rig.forearmMesh.scale.set(1, foreLen, 1);
      rig.forearmMesh.quaternion.setFromUnitVectors(this._ikUp, foreVec.divideScalar(foreLen));

      // Wrist & sculpted gloved hand locked directly onto the rotating Ferrari leather rim
      rig.wristJoint.position.copy(handPos);
      rig.handGroup.position.copy(handPos);

      // Align glove orientation with steering wheel tangent so fingers wrap cleanly around the rim!
      const wheelZAxis = this._ikTmp3.set(0, 0, 1).applyQuaternion(swQuat).applyQuaternion(this._ikQuatInv).normalize();
      const wheelXAxis = this._ikTmp2.set(1, 0, 0).applyQuaternion(swQuat).applyQuaternion(this._ikQuatInv).normalize();
      const wheelYAxis = this._ikTmp4.set(0, 1, 0).applyQuaternion(swQuat).applyQuaternion(this._ikQuatInv).normalize();
      this._ikBasis.makeBasis(wheelXAxis, wheelZAxis, wheelYAxis);
      rig.handGroup.quaternion.setFromRotationMatrix(this._ikBasis);
    }
  }

  public consumeExhaustPop(): number {
    const val = this.pendingAudioPop;
    this.pendingAudioPop = 0;
    return val;
  }

  private triggerExhaustPop(intensity: number, isUpshift: boolean, tel: CarTelemetry): void {
    const s = THREE.MathUtils.clamp(intensity, 0.35, 1.35);
    this.pendingAudioPop = Math.max(this.pendingAudioPop, s);
    this.exhaustHeat = Math.min(1.0, this.exhaustHeat + 0.16 * s);

    // Fire staggered combustion bursts across the 3 Ferrari tailpipes (never identical robotic boxes!)
    for (let i = 0; i < this.exhaustRigs.length; i++) {
      const rig = this.exhaustRigs[i];
      const active = i === 1 || Math.random() < 0.78;
      if (!active) continue;
      rig.flameMaxLife = (isUpshift ? 0.16 : 0.12) + Math.random() * 0.05;
      rig.flameLife = rig.flameMaxLife;
      rig.flameScale = (0.72 + Math.random() * 0.52) * s * (i === 1 ? 1.15 : 0.92);
    }

    // Subtle dark carbon soot puff on hard high-RPM upshifts
    if (isUpshift && tel.rpm > 4800) {
      const carFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(tel.quaternion);
      for (const rig of this.exhaustRigs) {
        if (Math.random() > 0.75) continue;
        const p = this.vaporPool[this.vaporCursor % this.vaporPool.length];
        this.vaporCursor++;
        const worldTip = rig.localPos.clone().applyQuaternion(tel.quaternion).add(tel.position);
        p.sprite.position.copy(worldTip);
        p.vel.copy(carFwd).multiplyScalar(-5.5 - Math.random() * 3.0).add(new THREE.Vector3((Math.random() - 0.5) * 0.7, 0.4 + Math.random() * 0.4, (Math.random() - 0.5) * 0.7));
        (p.sprite.material as THREE.SpriteMaterial).color.setHex(0x2c2f34);
        p.startScale = 0.16;
        p.endScale = 0.72;
        p.baseOpacity = 0.34;
        p.life = 0;
        p.maxLife = 0.55 + Math.random() * 0.2;
        p.sprite.scale.setScalar(p.startScale);
        p.sprite.visible = true;
      }
    }
  }

  public onModelLoaded(cb: (template: THREE.Object3D) => void): void {
    if (this.modelTemplate) cb(this.modelTemplate);
    else this.modelLoadedCallbacks.push(cb);
  }

  public setCockpitHudVisible(visible: boolean): void {
    this.cockpitClusterGroup.visible = visible;
    // Hide exterior driver model only when seated in Cockpit view so camera never sees back of head!
    this.driverGroup.visible = !visible;
  }

  public cyclePaint(): PaintSwatch {
    this.paintIndex = (this.paintIndex + 1) % PAINT_SWATCHES.length;
    const sw = PAINT_SWATCHES[this.paintIndex];
    this.paintMat.color.setHex(sw.hex);
    this.paintMat.metalness = sw.metalness;
    this.paintMat.roughness = sw.roughness;
    return sw;
  }

  private loadFerrariGLB(): void {
    const dracoLoader = new DRACOLoader();
    dracoLoader.setDecoderPath('./draco/gltf/');

    const gltfLoader = new GLTFLoader();
    gltfLoader.setDRACOLoader(dracoLoader);

    gltfLoader.load(
      './models/ferrari.glb',
      (gltf) => {
        const rawRoot = gltf.scene.children[0];
        this.modelTemplate = rawRoot.clone(true);

        const carModel = rawRoot;
        carModel.position.set(0, -0.4, 0);

        const detailsMat = new THREE.MeshStandardMaterial({
          color: 0xd8dde4,
          metalness: 0.92,
          roughness: 0.2,
          envMapIntensity: 1.5,
        });
        const darkMetalMat = new THREE.MeshStandardMaterial({
          color: 0x26292e,
          metalness: 0.72,
          roughness: 0.35,
        });
        const glassMat = new THREE.MeshPhysicalMaterial({
          color: 0x16202a,
          metalness: 0.15,
          roughness: 0.04,
          clearcoat: 1.0,
          transparent: true,
          opacity: 0.42,
          envMapIntensity: 1.85,
        });

        carModel.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            obj.castShadow = true;
            obj.receiveShadow = true;
          }
        });

        const body = carModel.getObjectByName('body') as THREE.Mesh | undefined;
        if (body) body.material = this.paintMat;

        const glass = carModel.getObjectByName('glass') as THREE.Mesh | undefined;
        if (glass) glass.material = glassMat;

        const lightsRed = carModel.getObjectByName('lights_red') as THREE.Mesh | undefined;
        if (lightsRed) lightsRed.material = this.brakeMat;

        const chmsl = carModel.getObjectByName('brakes') as THREE.Mesh | undefined;
        if (chmsl) chmsl.material = this.chmslMat;

        const lightsFront = carModel.getObjectByName('lights') as THREE.Mesh | undefined;
        if (lightsFront) lightsFront.material = this.headlightMat;

        const shiftLeds = carModel.getObjectByName('steering_red_lights') as THREE.Mesh | undefined;
        if (shiftLeds) shiftLeds.material = this.shiftLedMat;

        const trim = carModel.getObjectByName('trim') as THREE.Mesh | undefined;
        if (trim) trim.material = darkMetalMat;

        for (const rimName of ['rim_fl', 'rim_fr', 'rim_rl', 'rim_rr']) {
          const rim = carModel.getObjectByName(rimName) as THREE.Mesh | undefined;
          if (rim) rim.material = detailsMat;
        }

        // Wire wheel steering pivots, spin nodes, AND glowing carbon-ceramic brake discs
        const wheelNames = ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'];
        wheelNames.forEach((name, idx) => {
          const wheelNode = carModel.getObjectByName(name);
          if (!wheelNode || !wheelNode.parent) return;

          // Bind glowing rotor material to each wheel's brake disc mesh
          const brakeChild = wheelNode.getObjectByName('brake') as THREE.Mesh | undefined;
          if (brakeChild) brakeChild.material = this.rotorGlowMat;

          this.wheelBaseY[idx] = wheelNode.position.y;
          const pivot = new THREE.Group();
          pivot.position.copy(wheelNode.position);
          const parent = wheelNode.parent;
          parent.add(pivot);
          wheelNode.position.set(0, 0, 0);
          pivot.add(wheelNode);

          this.wheelSteerPivots[idx] = pivot;
          this.wheelSpinNodes[idx] = wheelNode;
        });

        const sw = carModel.getObjectByName('steering_wheel');
        if (sw) {
          this.steeringWheelNode = sw;
          this.steeringBaseQuat.copy(sw.quaternion);
        }

        const wip = carModel.getObjectByName('wipers');
        if (wip) {
          this.wipersNode = wip;
          this.wipersBaseQuat.copy(wip.quaternion);
        }

        this.bodyGroup.add(carModel);

        for (const cb of this.modelLoadedCallbacks) cb(this.modelTemplate);
        this.modelLoadedCallbacks = [];
      },
      undefined,
      (err) => {
        console.error('Failed to load ferrari.glb:', err);
      }
    );
  }

  public setHeadlights(on: boolean, isNightOrTunnel: boolean): void {
    this.headlightsOn = on;
    const beam = on ? (isNightOrTunnel ? 58 : 16) : 0;
    this.headSpotL.intensity = beam;
    this.headSpotR.intensity = beam;
    this.headlightMat.emissiveIntensity = on ? 3.2 : 0.12;
    const coneOp = on ? (isNightOrTunnel ? 0.16 : 0.025) : 0.0;
    for (const c of this.beamCones) {
      c.visible = on && coneOp > 0.01;
      (c.material as THREE.ShaderMaterial).uniforms.uOpacity.value = coneOp;
    }
  }

  private drawCockpitInstruments(tel: CarTelemetry): void {
    // 1. Iconic Yellow Ferrari 458 Analog Tachometer with live red needle & gear
    const t = this.tachCtx;
    t.clearRect(0, 0, 256, 256);
    t.fillStyle = '#e5b822';
    t.beginPath();
    t.arc(128, 128, 124, 0, Math.PI * 2);
    t.fill();

    // Inner ring border
    t.strokeStyle = '#1b1d20';
    t.lineWidth = 5;
    t.beginPath();
    t.arc(128, 128, 118, 0, Math.PI * 2);
    t.stroke();

    // Tick marks 0..9 (135 deg -> 405 deg = 270 deg sweep)
    for (let i = 0; i <= 9; i++) {
      const ang = THREE.MathUtils.degToRad(135 + (i / 9) * 270);
      const isRed = i >= 8;
      t.strokeStyle = isRed ? '#c81c16' : '#181a1d';
      t.lineWidth = i % 1 === 0 ? 4 : 2;
      t.beginPath();
      t.moveTo(128 + Math.cos(ang) * 84, 128 + Math.sin(ang) * 84);
      t.lineTo(128 + Math.cos(ang) * 108, 128 + Math.sin(ang) * 108);
      t.stroke();

      t.fillStyle = isRed ? '#c81c16' : '#181a1d';
      t.font = 'bold 20px sans-serif';
      t.textAlign = 'center';
      t.textBaseline = 'middle';
      t.fillText(`${i}`, 128 + Math.cos(ang) * 66, 128 + Math.sin(ang) * 66);
    }

    // Digital gear box inside lower-right of yellow tach
    t.fillStyle = '#181a1d';
    t.fillRect(102, 162, 52, 46);
    t.fillStyle = '#f2f4f7';
    t.font = 'bold 34px monospace';
    t.textAlign = 'center';
    t.textBaseline = 'middle';
    t.fillText(tel.gear === -1 ? 'R' : tel.gear === 0 ? 'N' : `${tel.gear}`, 128, 186);

    // Sweeping red tachometer needle
    const rpmFrac = THREE.MathUtils.clamp(tel.rpm / 9000, 0, 1);
    const nAng = THREE.MathUtils.degToRad(135 + rpmFrac * 270);
    t.strokeStyle = '#d42018';
    t.lineWidth = 6;
    t.lineCap = 'round';
    t.beginPath();
    t.moveTo(128 - Math.cos(nAng) * 16, 128 - Math.sin(nAng) * 16);
    t.lineTo(128 + Math.cos(nAng) * 104, 128 + Math.sin(nAng) * 104);
    t.stroke();
    t.fillStyle = '#181a1d';
    t.beginPath();
    t.arc(128, 128, 12, 0, Math.PI * 2);
    t.fill();
    this.tachTex.needsUpdate = true;

    // 2. Left Ferrari TFT Screen (Digital Speed + Assists + Brake indicator)
    const l = this.tftLCtx;
    l.fillStyle = '#0d1014';
    l.fillRect(0, 0, 256, 160);
    l.fillStyle = '#eceef1';
    l.font = '600 72px monospace';
    l.textAlign = 'center';
    l.fillText(`${Math.round(tel.speedKmh)}`, 128, 86);
    l.fillStyle = 'rgba(236,238,241,0.5)';
    l.font = '500 20px monospace';
    l.fillText('KM/H', 128, 112);

    const scenarioLabels: Record<string, string> = {
      handbrake: 'HB DRIFT',
      power: 'POWER SLIDE',
      wet: 'WET SLIP',
      trailbrake: 'TRAIL BRAKE',
      shoulder: 'OFF-LINE',
      limit: 'OVERSTEER',
      none: 'RACE',
    };
    l.fillStyle = tel.isDrifting ? '#e09a3e' : 'rgba(236,238,241,0.34)';
    l.font = '600 16px monospace';
    l.fillText(
      tel.isDrifting
        ? `${scenarioLabels[tel.driftScenario] || 'DRIFT'} ${Math.round(Math.abs(tel.driftAngleDeg))}°`
        : tel.wetness > 0.5
        ? 'WET GRIP'
        : 'DRY GRIP',
      128,
      144
    );
    this.tftLTex.needsUpdate = true;

    // 3. Right Ferrari TFT Screen (Boost bar + Brake Temp + Peak)
    const r = this.tftRCtx;
    r.fillStyle = '#0d1014';
    r.fillRect(0, 0, 256, 160);
    r.fillStyle = 'rgba(236,238,241,0.55)';
    r.font = '500 16px monospace';
    r.textAlign = 'left';
    r.fillText('BOOST', 18, 34);
    r.fillStyle = 'rgba(236,238,241,0.12)';
    r.fillRect(18, 44, 220, 14);
    r.fillStyle = '#e09a3e';
    r.fillRect(18, 44, 220 * tel.turboBoost, 14);

    r.fillStyle = 'rgba(236,238,241,0.55)';
    r.fillText('BRAKE TEMP', 18, 88);
    r.fillStyle = 'rgba(236,238,241,0.12)';
    r.fillRect(18, 98, 220, 14);
    r.fillStyle = tel.brakeTemp > 0.55 ? '#d94a38' : '#5ab883';
    r.fillRect(18, 98, 220 * tel.brakeTemp, 14);

    r.fillStyle = 'rgba(236,238,241,0.68)';
    r.font = '500 18px monospace';
    r.fillText(`PEAK ${Math.round(tel.peakSpeedKmh)}`, 18, 142);
    this.tftRTex.needsUpdate = true;
  }

  public update(tel: CarTelemetry, dt: number, isNightOrTunnel: boolean): void {
    this.animTime += dt;
    this.root.position.copy(tel.position);
    this.root.quaternion.copy(tel.quaternion);

    // Sync real Ferrari wheel steering, spin & smoothed suspension travel
    for (let i = 0; i < 4; i++) {
      const pivot = this.wheelSteerPivots[i];
      const spinNode = this.wheelSpinNodes[i];
      const w = tel.wheels[i];
      if (pivot) {
        const targetY = this.wheelBaseY[i] + (w.compression - 0.14) * 0.42;
        pivot.position.y = THREE.MathUtils.lerp(pivot.position.y, targetY, 0.35);
        pivot.rotation.y = w.steerAngle;
      }
      if (spinNode) {
        spinNode.rotation.x = -Math.PI / 2 - w.spinAngle;
      }
    }

    // Animate real Ferrari flat-bottom steering wheel around its true steering column axis (+Y local)!
    if (this.steeringWheelNode) {
      this.steeringWheelNode.quaternion.copy(this.steeringBaseQuat);
      const wheelRot = THREE.MathUtils.clamp(-tel.steerAngle * 2.5, -1.25, 1.25);
      this.steeringWheelNode.rotateY(wheelRot);
    }

    // Animate photoscanned human driver (head tracks apex/drift, torso leans with G-forces, hands stay LOCKED to wheel via 2-bone IK!)
    if (this.driverGroup.visible) {
      const targetHeadYaw = THREE.MathUtils.clamp(
        tel.steerAngle * 1.35 - THREE.MathUtils.degToRad(tel.driftAngleDeg) * 0.32,
        -0.55,
        0.55
      );
      this.driverHead.rotation.y = THREE.MathUtils.lerp(this.driverHead.rotation.y, targetHeadYaw, Math.min(1, dt * 7));
      this.driverTorso.rotation.z = THREE.MathUtils.lerp(this.driverTorso.rotation.z, THREE.MathUtils.clamp(tel.gLat * 0.08, -0.09, 0.09), Math.min(1, dt * 6));
      this.driverTorso.rotation.x = THREE.MathUtils.lerp(this.driverTorso.rotation.x, THREE.MathUtils.clamp(tel.gLong * 0.06, -0.06, 0.06), Math.min(1, dt * 6));
      this.updateDriverArmIK();
    }

    // Animate F1-style steering wheel shift LEDs (`steering_red_lights`)
    if (tel.rpm > 5800) {
      const pulse = tel.revLimiter ? (Math.sin(this.animTime * 48) > 0 ? 4.5 : 0.2) : 2.8;
      this.shiftLedMat.emissiveIntensity = pulse;
    } else {
      this.shiftLedMat.emissiveIntensity = 0.1;
    }

    // Animate windshield wipers gently when wet / raining in Storm mode
    if (this.wipersNode) {
      this.wipersNode.quaternion.copy(this.wipersBaseQuat);
      if (tel.wetness > 0.7) {
        const sweep = (Math.sin(this.animTime * 3.2) * 0.5 + 0.5) * 0.18;
        this.wipersNode.rotateY(sweep);
      }
    }

    // Dynamic brake lights, CHMSL center third brake light & heated glowing carbon-ceramic rotors
    const brakingNow = tel.brakeApplied > 0.05;
    this.brakeMat.emissiveIntensity = brakingNow ? 5.2 : 0.9;
    this.chmslMat.emissiveIntensity = brakingNow ? 5.5 : 0.12;
    this.rotorGlowMat.emissiveIntensity = tel.brakeTemp * 3.2;

    this.setHeadlights(this.headlightsOn, isNightOrTunnel);

    // === REAL-WORLD FERRARI 458 TRIPLE-CENTER EXHAUST SIMULATION ===
    const carFwdForExhaust = new THREE.Vector3(0, 0, -1).applyQuaternion(tel.quaternion);

    // 1. Gradual thermal glow inside the 3 inconel tailpipe barrels under sustained high-RPM load
    const heatTarget = (tel.rpm / 8200) * (0.35 + tel.throttleApplied * 0.65);
    if (heatTarget > this.exhaustHeat) this.exhaustHeat = Math.min(1, this.exhaustHeat + dt * 0.12 * heatTarget);
    else this.exhaustHeat = Math.max(0, this.exhaustHeat - dt * 0.08);
    const glowIntensity = Math.pow(Math.max(0, this.exhaustHeat - 0.35) / 0.65, 1.5) * 1.45;

    // 2. Trigger events: high-RPM upshift bang, lift-off overrun crackles, and rev-limiter spit!
    const liftedHigh = this.prevThrottle > 0.56 && tel.throttleApplied < 0.22 && tel.rpm > 3900;
    const shiftedHigh = tel.lastShiftTime !== this.lastSeenShift && tel.rpm > 4500 && this.lastSeenShift >= 0;

    if (shiftedHigh) {
      this.triggerExhaustPop(0.95 + Math.min(0.4, (tel.rpm - 4500) / 5000), true, tel);
    }
    if (liftedHigh) {
      this.triggerExhaustPop(0.85, false, tel);
      // Queue 2-4 organic staggered overrun crackles as engine decelerates!
      const extraPops = tel.rpm > 6000 ? 4 : tel.rpm > 5000 ? 3 : 2;
      let acc = 0;
      for (let i = 0; i < extraPops; i++) {
        acc += 0.09 + Math.random() * 0.14;
        this.exhaustPopTimers.push(acc);
      }
    }
    if (tel.revLimiter) {
      this.revLimiterPopCooldown -= dt;
      if (this.revLimiterPopCooldown <= 0) {
        this.revLimiterPopCooldown = 0.085 + Math.random() * 0.04;
        this.triggerExhaustPop(0.75 + Math.random() * 0.3, false, tel);
      }
    } else {
      this.revLimiterPopCooldown = 0;
    }

    // Drain staggered lift-off overrun crackle queue
    for (let i = this.exhaustPopTimers.length - 1; i >= 0; i--) {
      this.exhaustPopTimers[i] -= dt;
      if (this.exhaustPopTimers[i] <= 0) {
        this.exhaustPopTimers.splice(i, 1);
        if (tel.throttleApplied < 0.3 && tel.rpm > 2800) {
          this.triggerExhaustPop(0.48 + Math.random() * 0.42, false, tel);
        }
      }
    }

    this.lastSeenShift = tel.lastShiftTime;
    this.prevThrottle = tel.throttleApplied;

    // 3. Update multi-stage blue-white / amber-orange combustion flame cones & rear diffuser light
    let maxFlameEnergy = 0;
    for (const rig of this.exhaustRigs) {
      rig.heatRingMat.emissiveIntensity = glowIntensity * 0.72 + (rig.flameLife > 0 ? 1.85 : 0);
      rig.outerMat.uniforms.uTime.value = this.animTime;
      rig.innerMat.uniforms.uTime.value = this.animTime;

      if (rig.flameLife > 0) {
        rig.flameLife = Math.max(0, rig.flameLife - dt);
        const f = rig.flameLife / Math.max(0.01, rig.flameMaxLife);
        const flicker = 0.8 + 0.25 * Math.sin(this.animTime * 90.0 + rig.localPos.x * 40.0);
        const energy = Math.pow(f, 0.7) * flicker;
        maxFlameEnergy = Math.max(maxFlameEnergy, energy);

        rig.outerFlame.visible = true;
        rig.innerFlame.visible = true;
        rig.outerMat.uniforms.uIntensity.value = energy * 0.98;
        rig.innerMat.uniforms.uIntensity.value = energy * 1.15;
        const sLen = rig.flameScale * (0.65 + f * 0.65);
        const sWid = rig.flameScale * (0.8 + (1 - f) * 0.35);
        rig.outerFlame.scale.set(sWid, sWid, sLen);
        rig.innerFlame.scale.set(sWid * 0.95, sWid * 0.95, sLen * 0.92);
      } else {
        rig.outerFlame.visible = false;
        rig.innerFlame.visible = false;
      }
    }
    this.exhaustLight.intensity = maxFlameEnergy * (isNightOrTunnel ? 18.0 : 9.0);

    // 4. Continuous real-world exhaust vapor / condensation plume pulsing from all 3 tips
    this.vaporTimer += dt;
    const coldWetFactor = tel.wetness > 0.4 || isNightOrTunnel ? 1.0 : 0.55;
    const emitInterval = THREE.MathUtils.lerp(0.068, 0.026, THREE.MathUtils.clamp((tel.rpm - 900) / 6800, 0, 1));
    if (this.vaporTimer >= emitInterval) {
      this.vaporTimer = 0;
      const tip = this.exhaustRigs[Math.floor(Math.random() * this.exhaustRigs.length)];
      const vp = this.vaporPool[this.vaporCursor % this.vaporPool.length];
      this.vaporCursor++;
      const worldTip = tip.localPos.clone().applyQuaternion(tel.quaternion).add(tel.position);
      const speedMs = tel.speedKmh / 3.6;
      const jetSpeed = 1.9 + (tel.rpm / 8000) * 6.0 + tel.throttleApplied * 3.5;
      vp.sprite.position.copy(worldTip);
      vp.vel
        .copy(carFwdForExhaust)
        .multiplyScalar(-jetSpeed + speedMs * 0.14)
        .add(new THREE.Vector3((Math.random() - 0.5) * 0.26, 0.48 + Math.random() * 0.32, (Math.random() - 0.5) * 0.26));
      (vp.sprite.material as THREE.SpriteMaterial).color.setHex(0xe8eff5);
      vp.startScale = 0.15 + tel.throttleApplied * 0.07;
      vp.endScale = 0.62 + (1 - Math.min(1, tel.speedKmh / 150)) * 0.36;
      vp.baseOpacity = (0.24 + tel.throttleApplied * 0.12) * coldWetFactor * (isNightOrTunnel ? 1.15 : 0.9);
      vp.life = 0;
      vp.maxLife = THREE.MathUtils.lerp(1.05, 0.46, Math.min(1, tel.speedKmh / 160));
      vp.sprite.scale.setScalar(vp.startScale);
      vp.sprite.visible = true;
    }

    for (const vp of this.vaporPool) {
      if (!vp.sprite.visible) continue;
      vp.life += dt;
      if (vp.life >= vp.maxLife) {
        vp.sprite.visible = false;
        continue;
      }
      const f = vp.life / vp.maxLife;
      // Air drag slows exhaust puffs and thermal buoyancy lifts them slightly
      vp.vel.multiplyScalar(1 - Math.min(0.6, dt * 2.4));
      vp.vel.y += dt * 0.6;
      vp.sprite.position.addScaledVector(vp.vel, dt);
      vp.sprite.scale.setScalar(THREE.MathUtils.lerp(vp.startScale, vp.endScale, f));
      const fadeIn = Math.min(1, f * 5.0);
      (vp.sprite.material as THREE.SpriteMaterial).opacity = fadeIn * (1 - f) * vp.baseOpacity;
    }

    // Update live Ferrari 458 cockpit gauges when inside cockpit view
    if (this.cockpitClusterGroup.visible) {
      this.drawCockpitInstruments(tel);
    }

    // Persistent rubber tire skidmarks when drifting or hard-braking (continuous stretched quads — no gaps!)
    const leavingSkids = (tel.isDrifting || (tel.brakeApplied > 0.85 && tel.speedKmh > 35)) && tel.speedKmh > 18;
    if (leavingSkids) {
      for (let idx = 0; idx < 2; idx++) {
        const w = tel.wheels[idx + 2]; // rear RL/RR (indices 2, 3)
        if (!w.grounded) continue;
        const prev = this.lastSkidPos[idx];
        if (!prev) {
          this.lastSkidPos[idx] = w.worldContact.clone();
          continue;
        }
        const segLen = prev.distanceTo(w.worldContact);
        if (segLen > 0.35 && segLen < 6.0) {
          const midX = (prev.x + w.worldContact.x) * 0.5;
          const midY = (prev.y + w.worldContact.y) * 0.5 + 0.025;
          const midZ = (prev.z + w.worldContact.z) * 0.5;
          this.skidDummy.position.set(midX, midY, midZ);
          this.skidDummy.lookAt(w.worldContact.x, midY, w.worldContact.z);
          // Stretch Z slightly past segLen so consecutive segments overlap seamlessly!
          this.skidDummy.scale.set(1, 1, (segLen / 0.65) * 1.18);
          this.skidDummy.updateMatrix();
          this.skidMesh.setMatrixAt(this.skidCursor % this.skidMax, this.skidDummy.matrix);
          this.skidMesh.instanceMatrix.needsUpdate = true;
          this.skidCursor++;
          this.lastSkidPos[idx] = w.worldContact.clone();
        }
      }
    } else {
      this.lastSkidPos[0] = null;
      this.lastSkidPos[1] = null;
    }

    // Adaptive tire smoke (dry drift) OR cool rain water-spray rooster tails (wet Storm driving!)
    const wetSpray = tel.wetness > 0.65 && tel.speedKmh > 55;
    const smokeTrigger = tel.isDrifting || tel.tireSlipMax > 0.28 || wetSpray;
    if (smokeTrigger && tel.speedKmh > 20) {
      for (const idx of [2, 3]) {
        const rate = tel.isDrifting ? 0.92 : wetSpray ? 0.55 : Math.min(0.85, (tel.tireSlipMax - 0.24) * 1.5);
        if (Math.random() < rate) {
          const p = this.smokePool[this.smokeCursor % this.smokePool.length];
          this.smokeCursor++;
          p.sprite.position.copy(tel.wheels[idx].worldContact).add(new THREE.Vector3(0, 0.24, 0));
          p.vel.set((Math.random() - 0.5) * 1.4, 0.7 + Math.random() * 0.9, (Math.random() - 0.5) * 1.4);
          p.sprite.material.color.setHex(wetSpray && !tel.isDrifting ? 0xc2d4e6 : 0xe4e6ea);
          p.life = 0;
          p.maxLife = tel.isDrifting ? 0.9 : 0.45;
          p.sprite.scale.setScalar(tel.isDrifting ? 1.15 : 0.75);
          p.sprite.visible = true;
        }
      }
    }

    // === REAL-WORLD WATER DISPLACEMENT: V-shaped bow-wave splashes & expanding puddle wake rings! ===
    this.wakeTimer += dt;
    const carRight = new THREE.Vector3(1, 0, 0).applyQuaternion(tel.quaternion);
    const carFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(tel.quaternion);

    if (tel.speedKmh > 24 && tel.maxPuddleDepth > 0.08) {
      for (let i = 0; i < 4; i++) {
        const w = tel.wheels[i];
        if (!w.grounded || w.puddleDepth < 0.12) continue;

        const sideSign = i % 2 === 0 ? -1 : 1; // outer spray wings away from body!
        const speedNorm = Math.min(1.5, tel.speedKmh / 110);
        const count = Math.random() < Math.min(0.95, w.puddleDepth * speedNorm * 1.4) ? 2 : 0;

        for (let k = 0; k < count; k++) {
          const d = this.splashPool[this.splashCursor % this.splashPool.length];
          this.splashCursor++;
          d.sprite.position.copy(w.worldContact).add(new THREE.Vector3(0, 0.12, 0));
          // Gravity-arcing V-shaped water fan shooting outward & slightly backward!
          d.vel
            .set(0, 2.2 + Math.random() * 2.4 * speedNorm, 0)
            .addScaledVector(carRight, sideSign * (2.6 + Math.random() * 2.8) * speedNorm)
            .addScaledVector(carFwd, -(2.0 + Math.random() * 3.5));
          d.life = 0;
          d.maxLife = 0.36 + Math.random() * 0.24;
          d.sprite.scale.setScalar(0.32 + w.puddleDepth * 0.42);
          d.sprite.visible = true;
        }

        // Expanding concentric wake ring decal left behind on the puddle surface
        if (this.wakeTimer > 0.075) {
          const wr = this.wakePool[this.wakeCursor % this.wakePool.length];
          this.wakeCursor++;
          wr.mesh.position.set(w.worldContact.x, w.worldContact.y + 0.022, w.worldContact.z);
          wr.mesh.scale.setScalar(0.55);
          wr.life = 0;
          wr.maxLife = 0.72 + Math.random() * 0.25;
          wr.mesh.visible = true;
        }
      }
      if (this.wakeTimer > 0.075) this.wakeTimer = 0;
    }

    // Update splash droplets with real gravity arc
    for (const d of this.splashPool) {
      if (!d.sprite.visible) continue;
      d.life += dt;
      if (d.life >= d.maxLife) {
        d.sprite.visible = false;
        continue;
      }
      const f = d.life / d.maxLife;
      d.vel.y -= 9.8 * dt;
      d.sprite.position.addScaledVector(d.vel, dt);
      d.sprite.scale.setScalar(0.36 + f * 1.15);
      d.sprite.material.opacity = (1 - f) * 0.42;
    }

    // Update expanding concentric water wake rings
    for (const wr of this.wakePool) {
      if (!wr.mesh.visible) continue;
      wr.life += dt;
      if (wr.life >= wr.maxLife) {
        wr.mesh.visible = false;
        continue;
      }
      const f = wr.life / wr.maxLife;
      wr.mesh.scale.setScalar(0.55 + f * 2.1);
      (wr.mesh.material as THREE.MeshBasicMaterial).opacity = (1 - f) * 0.26;
    }

    for (const p of this.smokePool) {
      if (!p.sprite.visible) continue;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.sprite.visible = false;
        continue;
      }
      const f = p.life / p.maxLife;
      p.sprite.position.addScaledVector(p.vel, dt);
      p.sprite.scale.setScalar(0.95 + f * 3.1);
      p.sprite.material.opacity = (1 - f) * (tel.isDrifting ? 0.34 : 0.2);
    }
  }
}
