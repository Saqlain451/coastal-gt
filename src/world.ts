import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  BRIDGE_RANGE,
  CoastalRoad,
  LANE_OFFSET,
  ROAD_FULL_WIDTH,
  ROAD_HALF_WIDTH,
  TUNNEL_RANGE,
} from './road';
import {
  createAsphaltTextures,
  createBarkTextures,
  createChevronTexture,
  createConcreteTextures,
  createContactShadowTexture,
  createGrassTuftTexture,
  createHillsideTextures,
  createMistTexture,
  createMudTextures,
  createPineBranchTexture,
  createRockTextures,
  createShrubTexture,
} from './textures';

export type LightingPreset = 'storm' | 'sunset' | 'day' | 'night';

export interface TrafficCar {
  id: number;
  s: number;
  lane: 1 | -1; // 1 = same direction as player (+right lane), -1 = oncoming (-left lane)
  targetSpeed: number;
  speed: number;
  mesh: THREE.Group;
  wheels: THREE.Object3D[];
  brakeMat: THREE.MeshStandardMaterial;
  headMat: THREE.MeshStandardMaterial;
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  halfExtents: THREE.Vector3;
}

interface PresetConfig {
  label: string;
  sunDir: THREE.Vector3;
  sunColor: number;
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  skyTop: THREE.Color;
  skyMid: THREE.Color;
  skyHorizon: THREE.Color;
  sunDiskColor: THREE.Color;
  fogColor: number;
  fogDensity: number;
  exposure: number;
  waterDeep: THREE.Color;
  waterShallow: THREE.Color;
  lampEmissive: number;
  wetness: number;
}

const PRESETS: Record<LightingPreset, PresetConfig> = {
  storm: {
    label: 'Storm',
    sunDir: new THREE.Vector3(-0.62, 0.24, -0.74).normalize(),
    sunColor: 0x9ab0c8,
    sunIntensity: 1.85,
    hemiSky: 0x5c728a,
    hemiGround: 0x26292e,
    hemiIntensity: 0.95,
    skyTop: new THREE.Color('#19222d'),
    skyMid: new THREE.Color('#32404f'),
    skyHorizon: new THREE.Color('#5a6b7c'),
    sunDiskColor: new THREE.Color('#d2e0ee'),
    fogColor: 0x455362,
    fogDensity: 0.00145,
    exposure: 1.12,
    waterDeep: new THREE.Color('#08131d'),
    waterShallow: new THREE.Color('#1c3342'),
    lampEmissive: 2.9,
    wetness: 1.0,
  },
  sunset: {
    label: 'Sunset',
    sunDir: new THREE.Vector3(-0.78, 0.16, -0.58).normalize(),
    sunColor: 0xffb36b,
    sunIntensity: 3.1,
    hemiSky: 0x6f8ab8,
    hemiGround: 0x5c4738,
    hemiIntensity: 0.72,
    skyTop: new THREE.Color('#1d2c4d'),
    skyMid: new THREE.Color('#6a5b75'),
    skyHorizon: new THREE.Color('#f09d5e'),
    sunDiskColor: new THREE.Color('#ffe1b5'),
    fogColor: 0xc28a6a,
    fogDensity: 0.00085,
    exposure: 1.08,
    waterDeep: new THREE.Color('#0c2130'),
    waterShallow: new THREE.Color('#284b5c'),
    lampEmissive: 1.4,
    wetness: 0.35,
  },
  day: {
    label: 'Day',
    sunDir: new THREE.Vector3(-0.42, 0.78, -0.45).normalize(),
    sunColor: 0xfff6e8,
    sunIntensity: 3.6,
    hemiSky: 0xaad0ff,
    hemiGround: 0x8a7d68,
    hemiIntensity: 1.35,
    skyTop: new THREE.Color('#2c69b5'),
    skyMid: new THREE.Color('#6fa6dc'),
    skyHorizon: new THREE.Color('#d2e4f2'),
    sunDiskColor: new THREE.Color('#fff9ee'),
    fogColor: 0xbdd2e4,
    fogDensity: 0.00052,
    exposure: 1.08,
    waterDeep: new THREE.Color('#0a3552'),
    waterShallow: new THREE.Color('#227691'),
    lampEmissive: 0.15,
    wetness: 0.0,
  },
  night: {
    label: 'Night',
    sunDir: new THREE.Vector3(-0.55, 0.36, -0.75).normalize(),
    sunColor: 0x8fb2e6,
    sunIntensity: 0.65,
    hemiSky: 0x20314f,
    hemiGround: 0x16181f,
    hemiIntensity: 0.45,
    skyTop: new THREE.Color('#060913'),
    skyMid: new THREE.Color('#10192b'),
    skyHorizon: new THREE.Color('#1f2d42'),
    sunDiskColor: new THREE.Color('#dbe8ff'),
    fogColor: 0x111926,
    fogDensity: 0.00125,
    exposure: 1.15,
    waterDeep: new THREE.Color('#040a14'),
    waterShallow: new THREE.Color('#0b1a29'),
    lampEmissive: 3.2,
    wetness: 0.72,
  },
};

export class CoastalWorld {
  public readonly group = new THREE.Group();
  public readonly traffic: TrafficCar[] = [];
  public readonly sunLight: THREE.DirectionalLight;
  public readonly hemiLight: THREE.HemisphereLight;
  public currentPreset: LightingPreset = 'storm';
  public wetness = 1.0;

  private readonly road: CoastalRoad;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly skyUniforms: Record<string, THREE.IUniform>;
  private readonly waterUniforms: Record<string, THREE.IUniform>;
  private readonly wetUniforms = { uWetness: { value: 1.0 }, uTime: { value: 0.0 } };
  private readonly skyMesh: THREE.Mesh;
  private readonly lampMats: THREE.MeshStandardMaterial[] = [];
  private readonly tunnelLights: THREE.PointLight[] = [];
  private pmremGen: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private envScene: THREE.Scene;
  private stormHdriTex: THREE.DataTexture | null = null;
  private stormEnvRT: THREE.WebGLRenderTarget | null = null;
  private barkMatRef: THREE.MeshStandardMaterial | null = null;
  private mudMatRef: THREE.MeshStandardMaterial | null = null;
  private rainMesh: THREE.InstancedMesh | null = null;
  private rainCount = 950;
  private rainOffsets: Float32Array = new Float32Array(0);
  private mistGroup = new THREE.Group();
  private mistSprites: Array<{ sprite: THREE.Sprite; basePos: THREE.Vector3; speed: number; phase: number }> = [];
  private nextLightning = 7.5;
  private lightningFlash = 0;

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer, road: CoastalRoad) {
    this.scene = scene;
    this.renderer = renderer;
    this.road = road;
    this.pmremGen = new THREE.PMREMGenerator(renderer);
    this.pmremGen.compileEquirectangularShader();

    const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    const asphaltPBR = createAsphaltTextures(maxAniso);
    const concretePBR = createConcreteTextures(maxAniso, 2, 16);
    const rockPBR = createRockTextures(maxAniso);
    const hillsidePBR = createHillsideTextures(maxAniso);
    const barkPBR = createBarkTextures(maxAniso);
    const mudPBR = createMudTextures(maxAniso);
    const pineTex = createPineBranchTexture(maxAniso);
    const shrubTex = createShrubTexture(maxAniso);
    const grassTex = createGrassTuftTexture(maxAniso);
    const mistTex = createMistTexture();
    const chevronTex = createChevronTexture(maxAniso);
    const contactShadowTex = createContactShadowTexture();

    // 1. Sky Dome (camera-correct procedural atmosphere per 3d-sky-background skill)
    const p = PRESETS[this.currentPreset];
    this.skyUniforms = {
      uSunDir: { value: p.sunDir.clone() },
      uTop: { value: p.skyTop.clone() },
      uMid: { value: p.skyMid.clone() },
      uHorizon: { value: p.skyHorizon.clone() },
      uSunColor: { value: p.sunDiskColor.clone() },
    };

    const skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: this.skyUniforms,
      vertexShader: /* glsl */ `
        varying vec3 vWorldDir;
        void main() {
          vWorldDir = position;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uSunDir;
        uniform vec3 uTop;
        uniform vec3 uMid;
        uniform vec3 uHorizon;
        uniform vec3 uSunColor;
        varying vec3 vWorldDir;
        void main() {
          vec3 d = normalize(vWorldDir);
          float h = clamp(d.y, 0.0, 1.0);
          vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.24, h));
          col = mix(col, uTop, smoothstep(0.18, 0.85, h));

          // Subtle lower hemisphere haze match
          if (d.y < 0.0) {
            col = mix(uHorizon * 0.72, uTop * 0.35, clamp(-d.y * 2.5, 0.0, 1.0));
          }

          // Broad atmospheric glow + tight sun disk
          float sunDot = max(dot(d, normalize(uSunDir)), 0.0);
          float halo = pow(sunDot, 12.0) * 0.42 + pow(sunDot, 160.0) * 0.65;
          float disk = smoothstep(0.9991, 0.99965, sunDot) * 2.6;
          col += uSunColor * (halo + disk);

          // Soft high wispy coastal cirrus bands
          float cloudBand = smoothstep(0.05, 0.35, h) * (1.0 - smoothstep(0.55, 0.9, h));
          if (cloudBand > 0.001) {
            vec2 cuv = d.xz / (d.y + 0.16);
            float w = sin(cuv.x * 1.4 + sin(cuv.y * 0.8)) * 0.5 + 0.5;
            w *= sin(cuv.y * 2.1 - cuv.x * 0.5) * 0.5 + 0.5;
            col = mix(col, mix(uHorizon * 1.08, uSunColor * 0.95, pow(sunDot, 4.0)), w * cloudBand * 0.24);
          }

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    this.skyMesh = new THREE.Mesh(new THREE.SphereGeometry(2200, 48, 24), skyMat);
    this.skyMesh.frustumCulled = false;
    scene.add(this.skyMesh);

    // Environment reflection scene (add warm ground bounce hemisphere for crisp bright metallic reflections!)
    this.envScene = new THREE.Scene();
    const envSky = new THREE.Mesh(new THREE.SphereGeometry(120, 24, 12), skyMat);
    this.envScene.add(envSky);
    const envGround = new THREE.Mesh(
      new THREE.PlaneGeometry(240, 240),
      new THREE.MeshBasicMaterial({ color: 0x45494f })
    );
    envGround.rotation.x = -Math.PI / 2;
    envGround.position.y = -12;
    this.envScene.add(envGround);

    // 2. Direct sun + hemisphere fill (texel-snapped shadow mapping!)
    this.sunLight = new THREE.DirectionalLight(p.sunColor, p.sunIntensity);
    this.sunLight.position.copy(p.sunDir).multiplyScalar(220);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 25;
    this.sunLight.shadow.camera.far = 480;
    const sc = 76;
    this.sunLight.shadow.camera.left = -sc;
    this.sunLight.shadow.camera.right = sc;
    this.sunLight.shadow.camera.top = sc;
    this.sunLight.shadow.camera.bottom = -sc;
    this.sunLight.shadow.bias = -0.00035;
    this.sunLight.shadow.normalBias = 0.035;
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    this.hemiLight = new THREE.HemisphereLight(p.hemiSky, p.hemiGround, p.hemiIntensity);
    scene.add(this.hemiLight);

    // 3. Realistic Rolling Coastal Ocean / Wave Shader (visible Gerstner-like swells + surf whitecaps!)
    this.waterUniforms = {
      uTime: { value: 0 },
      uSunDir: { value: p.sunDir.clone() },
      uSunColor: { value: p.sunDiskColor.clone() },
      uSkyHorizon: { value: p.skyHorizon.clone() },
      uSkyMid: { value: p.skyMid.clone() },
      uDeep: { value: p.waterDeep.clone() },
      uShallow: { value: p.waterShallow.clone() },
    };

    const waterMat = new THREE.ShaderMaterial({
      uniforms: this.waterUniforms,
      vertexShader: /* glsl */ `
        uniform float uTime;
        varying vec3 vWorldPos;
        varying float vWaveH;
        varying float vCrest;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vec2 p = wp.xz;
          // Sharpened trochodial/Gerstner rolling swells heading toward the coastal road
          float ph1 = dot(p, vec2(0.088, 0.042)) - uTime * 1.85;
          float ph2 = dot(p, vec2(0.062, -0.058)) - uTime * 1.45;
          float ph3 = dot(p, vec2(-0.045, 0.115)) - uTime * 2.35;
          float s1 = sin(ph1);
          float s2 = sin(ph2);
          float s3 = sin(ph3);
          float w = pow(s1 * 0.5 + 0.5, 1.65) * 1.15 - 0.45
                  + pow(s2 * 0.5 + 0.5, 1.5) * 0.72 - 0.28
                  + s3 * 0.22;
          wp.y += w;
          vWaveH = w;
          vCrest = clamp((s1 * 0.62 + s2 * 0.42 + s3 * 0.25), -1.0, 1.0);
          vWorldPos = wp.xyz;
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uSunColor;
        uniform vec3 uSkyHorizon;
        uniform vec3 uSkyMid;
        uniform vec3 uDeep;
        uniform vec3 uShallow;
        varying vec3 vWorldPos;
        varying float vWaveH;
        varying float vCrest;

        float oHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float oNoise(vec2 p) {
          vec2 i = floor(p); vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(oHash(i), oHash(i + vec2(1.0, 0.0)), f.x),
                     mix(oHash(i + vec2(0.0, 1.0)), oHash(i + vec2(1.0, 1.0)), f.x), f.y);
        }
        // Fast rolling Gerstner wave height + organic wind-chop (high visual clarity, fast FPS!)
        float waveSurface(vec2 p, float t) {
          float w1 = pow(sin(dot(p, vec2(0.16, 0.075)) - t * 2.15) * 0.5 + 0.5, 1.8) * 0.72;
          float w2 = pow(sin(dot(p, vec2(0.11, -0.105)) - t * 1.68 + oNoise(p * 0.05) * 1.6) * 0.5 + 0.5, 1.6) * 0.48;
          float w3 = sin(dot(p, vec2(-0.09, 0.24)) - t * 2.85) * 0.18;
          float chop = oNoise(p * 0.28 + vec2(-t * 0.55, t * 0.35)) * 0.26;
          return w1 + w2 + w3 + chop;
        }
        void main() {
          vec2 p = vWorldPos.xz;
          float e = 0.55;
          float hC = waveSurface(p, uTime);
          float hX = waveSurface(p + vec2(e, 0.0), uTime);
          float hZ = waveSurface(p + vec2(0.0, e), uTime);
          vec3 N = normalize(vec3((hC - hX) * 2.35, 1.0, (hC - hZ) * 2.35));

          vec3 V = normalize(cameraPosition - vWorldPos);
          float NoV = max(dot(N, V), 0.0);
          float fresnel = 0.04 + 0.96 * pow(1.0 - NoV, 3.8);

          // Richer trough-to-crest coastal water color (deep slate trough, sunlit turquoise-teal crest!)
          float crestMix = smoothstep(0.32, 0.96, hC + vCrest * 0.22);
          vec3 waterBody = mix(uDeep * 0.9, uShallow * 1.25, crestMix);
          vec3 reflSky = mix(uSkyHorizon * 0.96, uSkyMid * 1.15, clamp(reflect(-V, N).y * 1.5, 0.0, 1.0));
          vec3 col = mix(waterBody, reflSky, clamp(fresnel * 0.85, 0.0, 0.92));

          // Crisp rolling whitecap surf lines along wave crests!
          float foamNoise = oNoise(p * 0.42 + vec2(-uTime * 0.45, uTime * 0.25));
          float ridgeFoam = smoothstep(0.84, 1.18, hC + foamNoise * 0.34);
          col = mix(col, vec3(0.82, 0.87, 0.92), ridgeFoam * 0.62);

          // Bright glinting sunlight/sky streaks across rolling wave faces
          vec3 L = normalize(uSunDir);
          vec3 H = normalize(L + V);
          float spec = pow(max(dot(N, H), 0.0), 190.0) * 4.0 + pow(max(dot(N, H), 0.0), 28.0) * 0.34;
          col += uSunColor * spec;

          // Coastal atmospheric distance fog
          float dist = length(cameraPosition - vWorldPos);
          float fogFactor = 1.0 - exp(-pow(dist * 0.00062, 2.0));
          col = mix(col, uSkyHorizon * 0.88, clamp(fogFactor, 0.0, 0.94));

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    const ocean = new THREE.Mesh(new THREE.PlaneGeometry(3600, 3600, 168, 168), waterMat);
    ocean.rotation.x = -Math.PI / 2;
    ocean.position.set(220, road.waterLevel, -80);
    this.group.add(ocean);

    // 4. Build Highway Asphalt (with wet puddle/ripple GLSL shader!), Guardrails, Tunnel, Bridge & Scenery
    this.buildRoadSurface(asphaltPBR, concretePBR);
    this.buildGuardrailsAndPosts();
    this.buildTunnel(concretePBR, rockPBR);
    this.buildSuspensionBridge(concretePBR);
    this.buildCoastalTerrainAndProps(rockPBR, hillsidePBR, barkPBR, mudPBR, pineTex, shrubTex, grassTex, chevronTex);
    this.buildRainAndVolumetricMist(mistTex);
    this.buildTraffic(contactShadowTex);

    scene.add(this.group);
    this.applyPreset('storm');
    this.loadStormHDRI();
  }

  private loadStormHDRI(): void {
    const loader = new RGBELoader();
    loader.load(
      './hdri/storm_clouds_2k.hdr',
      (hdr) => {
        hdr.mapping = THREE.EquirectangularReflectionMapping;
        this.stormHdriTex = hdr;
        this.stormEnvRT = this.pmremGen.fromEquirectangular(hdr);
        if (this.currentPreset === 'storm') {
          this.scene.background = hdr;
          this.scene.environment = this.stormEnvRT.texture;
          this.skyMesh.visible = false;
        }
      },
      undefined,
      (err) => {
        console.warn('Storm HDRI fallback to procedural sky:', err);
      }
    );
  }

  public applyPreset(preset: LightingPreset): void {
    this.currentPreset = preset;
    const p = PRESETS[preset];
    this.wetness = p.wetness;
    this.wetUniforms.uWetness.value = p.wetness;

    this.skyUniforms.uSunDir.value.copy(p.sunDir);
    this.skyUniforms.uTop.value.copy(p.skyTop);
    this.skyUniforms.uMid.value.copy(p.skyMid);
    this.skyUniforms.uHorizon.value.copy(p.skyHorizon);
    this.skyUniforms.uSunColor.value.copy(p.sunDiskColor);

    this.waterUniforms.uSunDir.value.copy(p.sunDir);
    this.waterUniforms.uSunColor.value.copy(p.sunDiskColor);
    this.waterUniforms.uSkyHorizon.value.copy(p.skyHorizon);
    this.waterUniforms.uSkyMid.value.copy(p.skyMid);
    this.waterUniforms.uDeep.value.copy(p.waterDeep);
    this.waterUniforms.uShallow.value.copy(p.waterShallow);

    this.sunLight.color.setHex(p.sunColor);
    this.sunLight.intensity = p.sunIntensity;
    this.hemiLight.color.setHex(p.hemiSky);
    this.hemiLight.groundColor.setHex(p.hemiGround);
    this.hemiLight.intensity = p.hemiIntensity;

    this.scene.fog = new THREE.FogExp2(p.fogColor, p.fogDensity);
    this.renderer.toneMappingExposure = p.exposure;

    // Darken bark & mud with wet sheen when rainy!
    if (this.barkMatRef) {
      this.barkMatRef.roughness = THREE.MathUtils.lerp(0.95, 0.42, p.wetness);
      this.barkMatRef.color.setHex(p.wetness > 0.6 ? 0x9b9894 : 0xffffff);
    }
    if (this.mudMatRef) {
      this.mudMatRef.roughness = THREE.MathUtils.lerp(1.0, 0.58, p.wetness);
      this.mudMatRef.envMapIntensity = 0.8 + p.wetness * 1.1;
    }

    // Rain visibility & volumetric mist density match lighting preset
    if (this.rainMesh) {
      this.rainMesh.visible = preset === 'storm';
    }
    for (const m of this.mistSprites) {
      const targetOp = preset === 'storm' ? 0.24 : preset === 'night' ? 0.14 : preset === 'sunset' ? 0.1 : 0.04;
      m.sprite.material.opacity = targetOp;
    }

    for (const mat of this.lampMats) {
      mat.emissiveIntensity = p.lampEmissive;
    }

    const headIntensity = preset === 'night' ? 3.8 : preset === 'storm' ? 3.4 : preset === 'sunset' ? 1.8 : 0.35;
    for (const car of this.traffic) {
      car.headMat.emissiveIntensity = headIntensity;
    }

    // Use real photographic storm clouds HDRI in Storm mode, procedural sky otherwise!
    if (preset === 'storm' && this.stormHdriTex && this.stormEnvRT) {
      this.scene.background = this.stormHdriTex;
      this.scene.environment = this.stormEnvRT.texture;
      this.skyMesh.visible = false;
    } else {
      this.scene.background = null;
      this.skyMesh.visible = true;
      if (this.envRT) this.envRT.dispose();
      this.envRT = this.pmremGen.fromScene(this.envScene, 0.035);
      this.scene.environment = this.envRT.texture;
    }
  }

  public getPresetLabel(): string {
    return PRESETS[this.currentPreset].label;
  }

  private buildRoadSurface(
    asphaltPBR: ReturnType<typeof createAsphaltTextures>,
    concretePBR: ReturnType<typeof createConcreteTextures>
  ): void {
    const N = this.road.sampleCount;
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    // Road deck underside / retaining skirt
    const skirtPos: number[] = [];
    const skirtNorm: number[] = [];
    const skirtUV: number[] = [];
    const skirtIdx: number[] = [];

    const tileMeters = 12.0;

    for (let i = 0; i <= N; i++) {
      const s = this.road.samples[i % N];
      const v = (i / N) * (this.road.totalLength / tileMeters);

      const leftEdge = s.pos.clone().addScaledVector(s.right, -ROAD_HALF_WIDTH);
      const rightEdge = s.pos.clone().addScaledVector(s.right, ROAD_HALF_WIDTH);

      positions.push(leftEdge.x, leftEdge.y, leftEdge.z);
      positions.push(rightEdge.x, rightEdge.y, rightEdge.z);
      normals.push(s.up.x, s.up.y, s.up.z, s.up.x, s.up.y, s.up.z);
      uvs.push(0, v, 1, v);

      // Thick structural road bed skirt down 5m (22m on bridge deck looks like concrete box girder)
      const drop = s.zone === 'bridge' ? 2.4 : 8.5;
      const lp = leftEdge.clone().addScaledVector(s.right, -0.55);
      const rp = rightEdge.clone().addScaledVector(s.right, 0.55);
      skirtPos.push(lp.x, lp.y + 0.12, lp.z, lp.x, lp.y - drop, lp.z);
      skirtPos.push(rp.x, rp.y + 0.12, rp.z, rp.x, rp.y - drop, rp.z);
      const ln = s.right.clone().negate();
      skirtNorm.push(ln.x, ln.y, ln.z, ln.x, ln.y, ln.z);
      skirtNorm.push(s.right.x, s.right.y, s.right.z, s.right.x, s.right.y, s.right.z);
      skirtUV.push(v * 0.4, 0, v * 0.4, 1, v * 0.4, 0, v * 0.4, 1);

      if (i < N) {
        const a = i * 2;
        indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);

        const sa = i * 4;
        skirtIdx.push(sa, sa + 4, sa + 1, sa + 1, sa + 4, sa + 5);
        skirtIdx.push(sa + 2, sa + 3, sa + 6, sa + 3, sa + 7, sa + 6);
      }
    }

    const roadGeo = new THREE.BufferGeometry();
    roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    roadGeo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    roadGeo.setIndex(indices);

    // Wet-asphalt PBR shader with FBM puddles, darkened wet albedo, mirror roughness & raindrop ripples!
    const roadMat = new THREE.MeshStandardMaterial({
      map: asphaltPBR.map,
      normalMap: asphaltPBR.normalMap,
      normalScale: new THREE.Vector2(0.88, 0.88),
      roughnessMap: asphaltPBR.roughnessMap,
      roughness: 1.0,
      metalness: 0.08,
      envMapIntensity: 1.65,
      side: THREE.DoubleSide,
    });
    roadMat.onBeforeCompile = (shader) => {
      shader.uniforms.uWetness = this.wetUniforms.uWetness;
      shader.uniforms.uTime = this.wetUniforms.uTime;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vWetWorldPos;')
        .replace(
          '#include <worldpos_vertex>',
          '#include <worldpos_vertex>\nvWetWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;'
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          /* glsl */ `#include <common>
uniform float uWetness;
uniform float uTime;
varying vec3 vWetWorldPos;
float wetHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float wetNoise(vec2 p){
  vec2 i = floor(p); vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(wetHash(i), wetHash(i + vec2(1.0, 0.0)), f.x),
             mix(wetHash(i + vec2(0.0, 1.0)), wetHash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float wetPuddle(vec2 p){
  float n = wetNoise(p * 0.09) * 0.6 + wetNoise(p * 0.24) * 0.4;
  return smoothstep(0.46, 0.68, n) * uWetness;
}
float wetRipple(vec2 p, float t){
  vec2 cell = floor(p * 1.6);
  vec2 local = fract(p * 1.6) - 0.5;
  float phase = fract(t * 1.15 + wetHash(cell) * 6.28);
  float dist = length(local);
  return sin((dist - phase * 0.55) * 42.0) * smoothstep(0.04, 0.0, abs(dist - phase * 0.45)) * (1.0 - phase);
}`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
float puddleAmt = wetPuddle(vWetWorldPos.xz);
diffuseColor.rgb *= mix(1.0, 0.52, uWetness * 0.65 + puddleAmt * 0.35);`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
float pMask = wetPuddle(vWetWorldPos.xz);
float rip = wetRipple(vWetWorldPos.xz, uTime) * pMask;
roughnessFactor = mix(roughnessFactor, mix(roughnessFactor * 0.42, 0.055, pMask), uWetness);
roughnessFactor = clamp(roughnessFactor - rip * 0.03, 0.04, 1.0);`
        );
    };
    const roadMesh = new THREE.Mesh(roadGeo, roadMat);
    roadMesh.receiveShadow = true;
    this.group.add(roadMesh);

    const skirtGeo = new THREE.BufferGeometry();
    skirtGeo.setAttribute('position', new THREE.Float32BufferAttribute(skirtPos, 3));
    skirtGeo.setAttribute('normal', new THREE.Float32BufferAttribute(skirtNorm, 3));
    skirtGeo.setAttribute('uv', new THREE.Float32BufferAttribute(skirtUV, 2));
    skirtGeo.setIndex(skirtIdx);

    const skirtMat = new THREE.MeshStandardMaterial({
      map: concretePBR.map,
      normalMap: concretePBR.normalMap,
      roughnessMap: concretePBR.roughnessMap,
      roughness: 0.9,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });
    const skirtMesh = new THREE.Mesh(skirtGeo, skirtMat);
    skirtMesh.receiveShadow = true;
    skirtMesh.castShadow = true;
    this.group.add(skirtMesh);
  }

  private buildGuardrailsAndPosts(): void {
    const N = this.road.sampleCount;
    const railMat = new THREE.MeshStandardMaterial({
      color: 0xaab0b6,
      metalness: 0.65,
      roughness: 0.42,
    });
    const postMat = new THREE.MeshStandardMaterial({
      color: 0x676d73,
      metalness: 0.5,
      roughness: 0.55,
    });
    const reflectorMat = new THREE.MeshStandardMaterial({
      color: 0xffb347,
      emissive: 0xff8a24,
      emissiveIntensity: 0.8,
      roughness: 0.3,
    });
    this.lampMats.push(reflectorMat);

    // Continuous W-beam guardrail ribbons (left & right outside tunnel)
    const railPositions: number[] = [];
    const railIndices: number[] = [];
    let vertCursor = 0;

    for (const side of [-1, 1]) {
      for (let i = 0; i < N; i++) {
        const s0 = this.road.samples[i];
        const s1 = this.road.samples[(i + 1) % N];
        if (s0.zone === 'tunnel' && s1.zone === 'tunnel') continue;

        const offset = side * (ROAD_HALF_WIDTH + 0.12);
        const hLow = s0.zone === 'bridge' ? 0.1 : 0.42;
        const hHigh = s0.zone === 'bridge' ? 1.05 : 0.88;

        const p0 = s0.pos.clone().addScaledVector(s0.right, offset);
        const p1 = s1.pos.clone().addScaledVector(s1.right, offset);

        railPositions.push(
          p0.x, p0.y + hLow, p0.z,
          p0.x, p0.y + hHigh, p0.z,
          p1.x, p1.y + hLow, p1.z,
          p1.x, p1.y + hHigh, p1.z
        );
        railIndices.push(
          vertCursor, vertCursor + 2, vertCursor + 1,
          vertCursor + 1, vertCursor + 2, vertCursor + 3
        );
        vertCursor += 4;
      }
    }

    const railGeo = new THREE.BufferGeometry();
    railGeo.setAttribute('position', new THREE.Float32BufferAttribute(railPositions, 3));
    railGeo.setIndex(railIndices);
    railGeo.computeVertexNormals();
    const railMesh = new THREE.Mesh(railGeo, railMat);
    railMesh.material.side = THREE.DoubleSide;
    railMesh.castShadow = true;
    railMesh.receiveShadow = true;
    this.group.add(railMesh);

    // Instanced posts + amber reflectors + highway lamp poles
    const postGeo = new THREE.BoxGeometry(0.14, 0.95, 0.14);
    const refGeo = new THREE.BoxGeometry(0.08, 0.14, 0.08);
    const lampPoleGeo = new THREE.CylinderGeometry(0.09, 0.14, 7.6, 8);
    const lampArmGeo = new THREE.BoxGeometry(2.1, 0.12, 0.14);
    const lampBulbGeo = new THREE.BoxGeometry(0.75, 0.08, 0.24);
    const lampBulbMat = new THREE.MeshStandardMaterial({
      color: 0xffeed2,
      emissive: 0xffc97d,
      emissiveIntensity: 1.4,
      roughness: 0.2,
    });
    this.lampMats.push(lampBulbMat);

    const postMatrices: THREE.Matrix4[] = [];
    const refMatrices: THREE.Matrix4[] = [];
    const lampMatrices: THREE.Matrix4[] = [];
    const lampArmMatrices: THREE.Matrix4[] = [];
    const lampBulbMatrices: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();

    for (let i = 0; i < N; i += 2) {
      const s = this.road.samples[i];
      if (s.zone === 'tunnel') continue;
      for (const side of [-1, 1]) {
        const p = s.pos.clone().addScaledVector(s.right, side * (ROAD_HALF_WIDTH + 0.26));
        dummy.position.set(p.x, p.y + 0.44, p.z);
        dummy.lookAt(p.x + s.tangent.x, p.y + 0.44 + s.tangent.y, p.z + s.tangent.z);
        dummy.updateMatrix();
        postMatrices.push(dummy.matrix.clone());

        if (i % 4 === 0) {
          dummy.position.set(p.x, p.y + 0.95, p.z);
          dummy.updateMatrix();
          refMatrices.push(dummy.matrix.clone());
        }
      }

      // Street lamps every ~48m on alternating sides (both sides on bridge)
      if (i % 9 === 0) {
        const sides = s.zone === 'bridge' ? [-1, 1] : [i % 18 === 0 ? 1 : -1];
        for (const side of sides) {
          const base = s.pos.clone().addScaledVector(s.right, side * (ROAD_HALF_WIDTH + 0.65));
          dummy.position.set(base.x, base.y + 3.8, base.z);
          dummy.rotation.set(0, Math.atan2(s.tangent.x, s.tangent.z), 0);
          dummy.updateMatrix();
          lampMatrices.push(dummy.matrix.clone());

          const armPos = base.clone().addScaledVector(s.right, -side * 1.0);
          dummy.position.set(armPos.x, base.y + 7.55, armPos.z);
          dummy.rotation.set(0, Math.atan2(s.right.x, s.right.z) + Math.PI / 2, 0);
          dummy.updateMatrix();
          lampArmMatrices.push(dummy.matrix.clone());

          const bulbPos = base.clone().addScaledVector(s.right, -side * 1.75);
          dummy.position.set(bulbPos.x, base.y + 7.45, bulbPos.z);
          dummy.updateMatrix();
          lampBulbMatrices.push(dummy.matrix.clone());
        }
      }
    }

    const addInst = (geo: THREE.BufferGeometry, mat: THREE.Material, mats: THREE.Matrix4[], cast = false) => {
      const im = new THREE.InstancedMesh(geo, mat, mats.length);
      mats.forEach((m, idx) => im.setMatrixAt(idx, m));
      im.instanceMatrix.needsUpdate = true;
      im.castShadow = cast;
      this.group.add(im);
    };

    addInst(postGeo, postMat, postMatrices);
    addInst(refGeo, reflectorMat, refMatrices);
    addInst(lampPoleGeo, postMat, lampMatrices, false);
    addInst(lampArmGeo, postMat, lampArmMatrices, false);
    addInst(lampBulbGeo, lampBulbMat, lampBulbMatrices, false);
  }

  private buildTunnel(
    concretePBR: ReturnType<typeof createConcreteTextures>,
    rockPBR: ReturnType<typeof createRockTextures>
  ): void {
    const startIdx = Math.floor(TUNNEL_RANGE[0] * this.road.sampleCount);
    const endIdx = Math.floor(TUNNEL_RANGE[1] * this.road.sampleCount);
    const archSegs = 14;
    const archRadius = ROAD_HALF_WIDTH + 0.35;
    const archHeight = 6.9;

    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    const count = endIdx - startIdx + 1;
    for (let k = 0; k < count; k++) {
      const s = this.road.samples[(startIdx + k) % this.road.sampleCount];
      for (let a = 0; a <= archSegs; a++) {
        const theta = (a / archSegs) * Math.PI; // 0 (right) -> PI (left)
        const lx = Math.cos(theta) * archRadius;
        const ly = Math.sin(theta) * archHeight - 0.15;
        const p = s.pos.clone().addScaledVector(s.right, lx).addScaledVector(s.up, ly);
        const n = s.right.clone().multiplyScalar(-Math.cos(theta)).addScaledVector(s.up, -Math.sin(theta)).normalize();
        positions.push(p.x, p.y, p.z);
        normals.push(n.x, n.y, n.z);
        uvs.push(a / archSegs, k * 0.2);
      }

      if (k < count - 1) {
        const r0 = k * (archSegs + 1);
        const r1 = (k + 1) * (archSegs + 1);
        for (let a = 0; a < archSegs; a++) {
          indices.push(r0 + a, r0 + a + 1, r1 + a);
          indices.push(r0 + a + 1, r1 + a + 1, r1 + a);
        }
      }
    }

    const tunnelGeo = new THREE.BufferGeometry();
    tunnelGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    tunnelGeo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    tunnelGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    tunnelGeo.setIndex(indices);

    const tunnelMat = new THREE.MeshStandardMaterial({
      map: concretePBR.map,
      normalMap: concretePBR.normalMap,
      roughnessMap: concretePBR.roughnessMap,
      color: 0x626568,
      roughness: 0.92,
      side: THREE.DoubleSide,
    });
    const tunnelMesh = new THREE.Mesh(tunnelGeo, tunnelMat);
    tunnelMesh.receiveShadow = true;
    this.group.add(tunnelMesh);

    // Massive mountain massif completely covering the tunnel
    const midS = this.road.samples[Math.floor((startIdx + endIdx) / 2)];
    const rockMat = new THREE.MeshStandardMaterial({
      map: rockPBR.map,
      normalMap: rockPBR.normalMap,
      roughnessMap: rockPBR.roughnessMap,
      color: 0x7c7162,
      roughness: 0.95,
    });

    const mountainOffsets = [
      { idx: startIdx + 12, rx: 0, ry: 32, scale: [72, 34, 88] },
      { idx: Math.floor((startIdx + endIdx) / 2), rx: 0, ry: 40, scale: [88, 42, 108] },
      { idx: endIdx - 12, rx: 0, ry: 30, scale: [72, 32, 85] },
    ];
    for (const m of mountainOffsets) {
      const ms = this.road.samples[m.idx];
      const geo = new THREE.IcosahedronGeometry(1, 2);
      const posAttr = geo.attributes.position;
      for (let i = 0; i < posAttr.count; i++) {
        const vx = posAttr.getX(i);
        const vy = posAttr.getY(i);
        const vz = posAttr.getZ(i);
        // Carve clear arch above road center so no rock pokes into tunnel interior
        const crag = 0.88 + Math.sin(vx * 5.3 + vz * 4.1) * 0.1 + Math.cos(vy * 6.2) * 0.08;
        posAttr.setXYZ(i, vx * m.scale[0] * crag, Math.max(0.18, vy + 0.5) * m.scale[1] * crag, vz * m.scale[2] * crag);
      }
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, rockMat);
      mesh.position.set(ms.pos.x, ms.pos.y + 8.5, ms.pos.z);
      mesh.rotation.y = Math.atan2(ms.tangent.x, ms.tangent.z);
      mesh.receiveShadow = true;
      mesh.castShadow = true;
      this.group.add(mesh);
    }

    // Tunnel portal concrete collars + glowing amber overhead sodium strips
    const portalMat = new THREE.MeshStandardMaterial({ color: 0x828485, roughness: 0.88 });
    const stripGeo = new THREE.BoxGeometry(2.6, 0.12, 0.42);
    const stripMat = new THREE.MeshBasicMaterial({ color: 0xffc873 });

    for (const pIdx of [startIdx, endIdx]) {
      const ps = this.road.samples[pIdx];
      const portal = new THREE.Mesh(new THREE.TorusGeometry(archRadius + 0.7, 1.35, 10, 24, Math.PI), portalMat);
      portal.position.copy(ps.pos).addScaledVector(ps.up, -0.1);
      portal.lookAt(ps.pos.clone().add(ps.tangent));
      this.group.add(portal);
    }

    for (let k = 4; k < count - 4; k += 6) {
      const s = this.road.samples[(startIdx + k) % this.road.sampleCount];
      const strip = new THREE.Mesh(stripGeo, stripMat);
      strip.position.copy(s.pos).addScaledVector(s.up, archHeight - 0.35);
      strip.lookAt(strip.position.clone().add(s.tangent));
      this.group.add(strip);

      if (k % 12 === 4) {
        const pl = new THREE.PointLight(0xffb454, 48, 34, 1.6);
        pl.position.copy(s.pos).addScaledVector(s.up, archHeight - 1.1);
        this.group.add(pl);
        this.tunnelLights.push(pl);
      }
    }

    void midS;
  }

  private buildSuspensionBridge(concretePBR: ReturnType<typeof createConcreteTextures>): void {
    const startIdx = Math.floor(BRIDGE_RANGE[0] * this.road.sampleCount);
    const endIdx = Math.floor(BRIDGE_RANGE[1] * this.road.sampleCount);
    const spanLen = endIdx - startIdx;
    const t1Idx = startIdx + Math.floor(spanLen * 0.28);
    const t2Idx = startIdx + Math.floor(spanLen * 0.72);

    const towerMat = new THREE.MeshStandardMaterial({
      map: concretePBR.map,
      color: 0xd9d4cc, // Golden-gate / warm coastal architectural concrete-steel
      roughness: 0.62,
      metalness: 0.18,
    });
    const cableMat = new THREE.MeshStandardMaterial({
      color: 0x3b4046,
      metalness: 0.85,
      roughness: 0.32,
    });

    const towerHeight = 52;
    const towerTopsLeft: THREE.Vector3[] = [];
    const towerTopsRight: THREE.Vector3[] = [];

    for (const tIdx of [t1Idx, t2Idx]) {
      const ts = this.road.samples[tIdx];
      const pierGroup = new THREE.Group();
      pierGroup.position.copy(ts.pos);
      pierGroup.lookAt(ts.pos.clone().add(ts.tangent));

      // Concrete piers extending down into the ocean
      for (const side of [-1, 1]) {
        const legX = side * (ROAD_HALF_WIDTH + 1.55);
        const leg = new THREE.Mesh(
          new THREE.BoxGeometry(2.6, towerHeight + ts.pos.y + 8, 3.8),
          towerMat
        );
        leg.position.set(legX, (towerHeight - ts.pos.y - 8) * 0.5, 0);
        leg.castShadow = true;
        leg.receiveShadow = true;
        pierGroup.add(leg);

        // Submerged concrete footing collar
        const foot = new THREE.Mesh(new THREE.BoxGeometry(6.2, 6, 8.5), towerMat);
        foot.position.set(legX, -ts.pos.y + 1.2, 0);
        pierGroup.add(foot);
      }

      // Upper and middle horizontal cross-beams
      for (const beamY of [16, 36, towerHeight - 2]) {
        const beam = new THREE.Mesh(new THREE.BoxGeometry((ROAD_HALF_WIDTH + 1.55) * 2 + 1.2, 2.2, 2.8), towerMat);
        beam.position.set(0, beamY, 0);
        beam.castShadow = true;
        pierGroup.add(beam);
      }

      // Red aviation beacon lamps at tower peaks
      const beaconMat = new THREE.MeshBasicMaterial({ color: 0xff3b30 });
      for (const side of [-1, 1]) {
        const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.42, 8, 8), beaconMat);
        beacon.position.set(side * (ROAD_HALF_WIDTH + 1.55), towerHeight + 0.6, 0);
        pierGroup.add(beacon);
      }

      this.group.add(pierGroup);

      towerTopsLeft.push(
        ts.pos.clone().addScaledVector(ts.right, -(ROAD_HALF_WIDTH + 1.55)).add(new THREE.Vector3(0, towerHeight, 0))
      );
      towerTopsRight.push(
        ts.pos.clone().addScaledVector(ts.right, ROAD_HALF_WIDTH + 1.55).add(new THREE.Vector3(0, towerHeight, 0))
      );
    }

    // Build graceful catenary suspension cables + vertical hanger rods
    const startSample = this.road.samples[startIdx];
    const endSample = this.road.samples[endIdx];
    const anchorsLeft = [
      startSample.pos.clone().addScaledVector(startSample.right, -(ROAD_HALF_WIDTH + 1.55)).add(new THREE.Vector3(0, 1.5, 0)),
      towerTopsLeft[0],
      towerTopsLeft[1],
      endSample.pos.clone().addScaledVector(endSample.right, -(ROAD_HALF_WIDTH + 1.55)).add(new THREE.Vector3(0, 1.5, 0)),
    ];
    const anchorsRight = [
      startSample.pos.clone().addScaledVector(startSample.right, ROAD_HALF_WIDTH + 1.55).add(new THREE.Vector3(0, 1.5, 0)),
      towerTopsRight[0],
      towerTopsRight[1],
      endSample.pos.clone().addScaledVector(endSample.right, ROAD_HALF_WIDTH + 1.55).add(new THREE.Vector3(0, 1.5, 0)),
    ];

    const buildCableSpan = (pA: THREE.Vector3, pB: THREE.Vector3, sag: number, hangers: number) => {
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 20; i++) {
        const u = i / 20;
        const p = new THREE.Vector3().lerpVectors(pA, pB, u);
        p.y -= sag * 4 * u * (1 - u);
        pts.push(p);
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, 0.34, 8, false), cableMat);
      this.group.add(tube);

      const rodGeo = new THREE.CylinderGeometry(0.08, 0.08, 1, 6);
      for (let h = 1; h < hangers; h++) {
        const u = h / hangers;
        const top = curve.getPointAt(u);
        const roadY = THREE.MathUtils.lerp(startSample.pos.y, endSample.pos.y, 0.5) + 0.5;
        const len = Math.max(1, top.y - roadY);
        const rod = new THREE.Mesh(rodGeo, cableMat);
        rod.scale.y = len;
        rod.position.set(top.x, roadY + len * 0.5, top.z);
        this.group.add(rod);
      }
    };

    for (const anchors of [anchorsLeft, anchorsRight]) {
      buildCableSpan(anchors[0], anchors[1], 14, 7);
      buildCableSpan(anchors[1], anchors[2], 32, 12);
      buildCableSpan(anchors[2], anchors[3], 14, 7);
    }

    void ROAD_FULL_WIDTH;
  }

  private createCraggyRockGeometry(seedOffset = 0, flatTop = false, detail = 3): THREE.BufferGeometry {
    // mergeVertices welds un-indexed IcosahedronGeometry corners so computeVertexNormals() is TRULY smooth!
    const geo = mergeVertices(new THREE.IcosahedronGeometry(1, detail), 1e-4);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      let y = pos.getY(i);
      let z = pos.getZ(i);
      // Domain-warped organic ridge noise (weathered granite crags, NO low-poly facets or balls!)
      const qx = x + 0.35 * Math.sin(y * 2.4 + z * 1.9 + seedOffset);
      const qy = y + 0.35 * Math.cos(z * 2.1 - x * 2.3 + seedOffset * 0.7);
      const qz = z + 0.35 * Math.sin(x * 2.7 + y * 1.8 - seedOffset * 0.4);
      const n1 = Math.sin(qx * 2.6 + seedOffset) * Math.cos(qz * 2.4 - seedOffset * 0.7);
      const n2 = 1.0 - Math.abs(Math.sin(qy * 4.2 + qx * 3.1));
      const n3 = Math.cos(qz * 5.8 - qy * 3.9 + seedOffset) * 0.5;
      const disp = 0.74 + Math.abs(n1) * 0.24 + n2 * 0.14 + n3 * 0.08;
      x *= disp;
      z *= disp;
      y *= disp;
      if (flatTop && y > 0.42) y = 0.42 + (y - 0.42) * 0.32;
      pos.setXYZ(i, x, y, z);
    }
    geo.computeVertexNormals();
    return geo;
  }

  /** Creates a single organic curved coastal pine trunk with subtle root flare (merged safely). */
  private createOrganicTrunkGeometry(): THREE.BufferGeometry {
    const trunk = new THREE.CylinderGeometry(0.11, 0.36, 7.6, 9, 6);
    const pos = trunk.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      const y = pos.getY(i);
      let z = pos.getZ(i);
      const t = (y + 3.8) / 7.6; // 0 bottom -> 1 top
      // Natural gentle wind-swept lean + root buttress flare near base
      const flare = t < 0.16 ? 1.0 + Math.pow((0.16 - t) / 0.16, 2.0) * 0.55 : 1.0;
      const leanX = Math.sin(t * 2.4) * 0.24;
      const leanZ = Math.cos(t * 1.9 + 0.5) * 0.14 - 0.12;
      x = x * flare + leanX;
      z = z * flare + leanZ;
      pos.setXYZ(i, x, y + 3.4, z);
    }
    trunk.computeVertexNormals();
    return trunk;
  }

  /**
   * Builds a lush, organic multi-layered coastal pine / cypress crown made of 26 radiating
   * drooping alpha-cutout branch cards with soft upward-bent botanical normals (zero pyramid look!).
   */
  private createOrganicPineCanopyGeometry(): THREE.BufferGeometry {
    const cards: THREE.BufferGeometry[] = [];
    const makeCurvedCard = (w: number, h: number, droop: number): THREE.BufferGeometry => {
      const g = new THREE.PlaneGeometry(w, h, 2, 3);
      g.translate(0, h * 0.48, 0);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) {
        const vx = p.getX(i);
        const vy = p.getY(i);
        // Clamp t >= 0 to prevent Math.pow(negative, 1.8) === NaN!
        const t = Math.max(0, vy / h);
        p.setZ(i, -Math.pow(t, 1.8) * droop + Math.abs(vx / (w * 0.5)) * 0.14);
      }
      g.computeVertexNormals();
      return g;
    };

    const tiers = [
      { y: 2.3, count: 5, w: 3.35, h: 3.9, tilt: 1.14, droop: 0.55, rOff: 0.22 },
      { y: 3.95, count: 5, w: 2.9, h: 3.4, tilt: 1.02, droop: 0.46, rOff: 0.18 },
      { y: 5.45, count: 4, w: 2.4, h: 2.95, tilt: 0.88, droop: 0.35, rOff: 0.12 },
      { y: 6.75, count: 3, w: 1.88, h: 2.35, tilt: 0.70, droop: 0.24, rOff: 0.08 },
      { y: 7.75, count: 3, w: 1.45, h: 1.95, tilt: 0.42, droop: 0.15, rOff: 0.02 },
    ];

    let idx = 0;
    for (const tier of tiers) {
      for (let k = 0; k < tier.count; k++) {
        const yaw = (k / tier.count) * Math.PI * 2 + tier.y * 1.17;
        const card = makeCurvedCard(tier.w, tier.h, tier.droop);
        card.rotateX(tier.tilt + (Math.sin(idx * 3.1) * 0.12));
        card.rotateZ(Math.cos(idx * 2.7) * 0.1);
        card.rotateY(yaw);
        card.translate(Math.sin(yaw) * tier.rOff, tier.y + Math.sin(idx * 5.3) * 0.18, Math.cos(yaw) * tier.rOff);

        // Soft botanical normals pointing slightly outward & strongly upward so crown lights evenly!
        const nAttr = card.attributes.normal;
        const pAttr = card.attributes.position;
        const tmp = new THREE.Vector3();
        for (let i = 0; i < nAttr.count; i++) {
          tmp.set(pAttr.getX(i), Math.max(0.4, (pAttr.getY(i) - 1.5) * 0.95), pAttr.getZ(i)).normalize();
          nAttr.setXYZ(i, tmp.x, tmp.y, tmp.z);
        }
        cards.push(card);
        idx++;
      }
    }

    return mergeGeometries(cards, false)!;
  }

  /** Crossed arched alpha-cutout bush cluster (replaces low-poly green plastic blobs). */
  private createFoliageClusterGeometry(width: number, height: number, planes = 4): THREE.BufferGeometry {
    const cards: THREE.BufferGeometry[] = [];
    for (let i = 0; i < planes; i++) {
      const g = new THREE.PlaneGeometry(width, height, 2, 2);
      g.translate(0, height * 0.46, 0);
      const p = g.attributes.position;
      for (let v = 0; v < p.count; v++) {
        // Clamp t >= 0 to prevent Math.pow(negative, 1.8) === NaN!
        const t = Math.max(0, p.getY(v) / height);
        p.setZ(v, Math.pow(t, 1.8) * width * 0.12);
      }
      g.rotateY((i / planes) * Math.PI);
      const nAttr = g.attributes.normal;
      const tmp = new THREE.Vector3();
      for (let v = 0; v < nAttr.count; v++) {
        tmp.set(p.getX(v) * 0.5, 0.85, p.getZ(v) * 0.5).normalize();
        nAttr.setXYZ(v, tmp.x, tmp.y, tmp.z);
      }
      cards.push(g);
    }
    return mergeGeometries(cards, false)!;
  }

  /** Adds triplanar world-space rock grain, lichen moss top dusting & wet waterline darkening! */
  private applyTriplanarRockShader(
    mat: THREE.MeshStandardMaterial,
    texScale: number,
    waterLevel: number,
    mossStrength: number
  ): void {
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uWetness = this.wetUniforms.uWetness;
      shader.uniforms.uWaterLevel = { value: waterLevel };
      shader.uniforms.uTexScale = { value: texScale };
      shader.uniforms.uMossStrength = { value: mossStrength };
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nvarying vec3 vTriPos;\nvarying vec3 vTriNorm;'
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
#ifdef USE_INSTANCING
  vec4 twp = modelMatrix * instanceMatrix * vec4(transformed, 1.0);
  vTriNorm = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
#else
  vec4 twp = modelMatrix * vec4(transformed, 1.0);
  vTriNorm = normalize(mat3(modelMatrix) * objectNormal);
#endif
vTriPos = twp.xyz;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform float uWetness;
uniform float uWaterLevel;
uniform float uTexScale;
uniform float uMossStrength;
varying vec3 vTriPos;
varying vec3 vTriNorm;`
        )
        .replace(
          '#include <map_fragment>',
          `#ifdef USE_MAP
  vec3 blendW = abs(normalize(vTriNorm));
  blendW = pow(blendW, vec3(4.0));
  blendW /= max(0.0001, blendW.x + blendW.y + blendW.z);
  vec3 cx = texture2D(map, vTriPos.yz * uTexScale).rgb;
  vec3 cy = texture2D(map, vTriPos.xz * uTexScale).rgb;
  vec3 cz = texture2D(map, vTriPos.xy * uTexScale).rgb;
  vec3 triCol = cx * blendW.x + cy * blendW.y + cz * blendW.z;
  // Subtle organic coastal moss/lichen dusting on upward ledges
  float mossMask = smoothstep(0.56, 0.88, normalize(vTriNorm).y) * uMossStrength;
  triCol = mix(triCol, vec3(0.24, 0.29, 0.16), mossMask * 0.48);
  // Darken rock wetted by rain or coastal ocean splash line
  float shoreWet = 1.0 - smoothstep(uWaterLevel - 0.5, uWaterLevel + 4.8, vTriPos.y);
  float rockWet = max(shoreWet, uWetness * 0.52);
  triCol *= mix(1.0, 0.54, rockWet);
  diffuseColor.rgb *= triCol;
#endif`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
float shoreWetR = 1.0 - smoothstep(uWaterLevel - 0.5, uWaterLevel + 4.8, vTriPos.y);
float rockWetR = max(shoreWetR, uWetness * 0.55);
roughnessFactor = mix(roughnessFactor, 0.28, rockWetR * 0.78);`
        );
    };
  }

  /** Subtle organic wind sway + soft ambient bounce so thin backlit grass/bush cards never turn black! */
  private applyFoliageWindShader(mat: THREE.MeshStandardMaterial, amplitude: number, lift = 0.0): void {
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.wetUniforms.uTime;
      shader.uniforms.uWindAmp = { value: amplitude };
      shader.uniforms.uBounceLift = { value: lift };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;\nuniform float uWindAmp;')
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
float heightWeight = clamp(transformed.y * 0.22, 0.0, 1.0);
#ifdef USE_INSTANCING
  vec3 wOff = vec3(instanceMatrix[3][0], 0.0, instanceMatrix[3][2]);
#else
  vec3 wOff = vec3(0.0);
#endif
float sway = sin(uTime * 1.45 + wOff.x * 0.19 + wOff.z * 0.17 + transformed.y * 0.4) * uWindAmp * heightWeight;
transformed.x += sway;
transformed.z += sway * 0.55;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uBounceLift;')
        .replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
reflectedLight.indirectDiffuse += diffuseColor.rgb * uBounceLift;`
        );
    };
  }

  private buildCoastalTerrainAndProps(
    rockPBR: ReturnType<typeof createRockTextures>,
    hillsidePBR: ReturnType<typeof createHillsideTextures>,
    barkPBR: ReturnType<typeof createBarkTextures>,
    mudPBR: ReturnType<typeof createMudTextures>,
    pineTex: THREE.CanvasTexture,
    shrubTex: THREE.CanvasTexture,
    grassTex: THREE.CanvasTexture,
    chevronTex: THREE.CanvasTexture
  ): void {
    // Smooth organic granite cliffs, sea stacks & boulders with world-space triplanar PBR!
    const rockMat = new THREE.MeshStandardMaterial({
      map: rockPBR.map,
      roughnessMap: rockPBR.roughnessMap,
      color: 0xc2b6a6,
      roughness: 0.88,
      metalness: 0.04,
      envMapIntensity: 1.05,
    });
    this.applyTriplanarRockShader(rockMat, 0.065, this.road.waterLevel, 0.65);

    const seaStackMat = new THREE.MeshStandardMaterial({
      map: rockPBR.map,
      roughnessMap: rockPBR.roughnessMap,
      color: 0xa49b8e,
      roughness: 0.82,
      metalness: 0.05,
      envMapIntensity: 1.25,
    });
    this.applyTriplanarRockShader(seaStackMat, 0.085, this.road.waterLevel, 0.35);

    const boulderMat = new THREE.MeshStandardMaterial({
      map: rockPBR.map,
      roughnessMap: rockPBR.roughnessMap,
      color: 0xffffff,
      roughness: 0.84,
      metalness: 0.03,
      envMapIntensity: 1.15,
    });
    this.applyTriplanarRockShader(boulderMat, 0.38, this.road.waterLevel, 0.9);

    const barkMat = new THREE.MeshStandardMaterial({
      map: barkPBR.map,
      normalMap: barkPBR.normalMap,
      normalScale: new THREE.Vector2(1.4, 1.4),
      roughnessMap: barkPBR.roughnessMap,
      roughness: 0.52,
      envMapIntensity: 1.05,
    });
    this.barkMatRef = barkMat;

    const mudMat = new THREE.MeshStandardMaterial({
      map: mudPBR.map,
      normalMap: mudPBR.normalMap,
      normalScale: new THREE.Vector2(1.4, 1.4),
      roughnessMap: mudPBR.roughnessMap,
      roughness: 0.65,
      metalness: 0.06,
      envMapIntensity: 1.75,
      side: THREE.DoubleSide,
    });
    this.mudMatRef = mudMat;

    // Lush alpha-cutout Monterey pine/cypress needles with subtle wind sway & soft crown bounce!
    const foliageMat = new THREE.MeshStandardMaterial({
      map: pineTex,
      alphaTest: 0.36,
      side: THREE.DoubleSide,
      color: 0xffffff,
      roughness: 0.72,
      metalness: 0.0,
      envMapIntensity: 1.05,
    });
    this.applyFoliageWindShader(foliageMat, 0.14, 0.22);

    // Organic alpha-cutout coastal chaparral shrubs
    const bushMat = new THREE.MeshStandardMaterial({
      map: shrubTex,
      alphaTest: 0.34,
      side: THREE.DoubleSide,
      color: 0xffffff,
      roughness: 0.78,
      metalness: 0.0,
      envMapIntensity: 1.1,
    });
    this.applyFoliageWindShader(bushMat, 0.08, 0.36);

    // Coastal wild grass tufts breaking up the mud-to-hillside edge!
    const grassMat = new THREE.MeshStandardMaterial({
      map: grassTex,
      alphaTest: 0.32,
      side: THREE.DoubleSide,
      color: 0xffffff,
      roughness: 0.8,
      metalness: 0.0,
      envMapIntensity: 1.15,
    });
    this.applyFoliageWindShader(grassMat, 0.11, 0.45);

    // 1. Dedicated wet MUD / GRAVEL shoulder embankment strip right behind the guardrail!
    const N = this.road.sampleCount;
    const mudPos: number[] = [];
    const mudUV: number[] = [];
    const mudIdx: number[] = [];
    let mRow = 0;

    // 2. Outer chaparral hillside continuing seamlessly up into cliffs
    const vergePos: number[] = [];
    const vergeUV: number[] = [];
    const vergeIdx: number[] = [];
    let vRow = 0;

    for (let i = 0; i < N; i++) {
      const s0 = this.road.samples[i];
      const s1 = this.road.samples[(i + 1) % N];
      if (s0.zone === 'bridge' || s1.zone === 'bridge') continue;

      const m0In = s0.pos.clone().addScaledVector(s0.right, ROAD_HALF_WIDTH - 0.15);
      const m0Out = s0.pos.clone().addScaledVector(s0.right, ROAD_HALF_WIDTH + 6.8);
      const m1In = s1.pos.clone().addScaledVector(s1.right, ROAD_HALF_WIDTH - 0.15);
      const m1Out = s1.pos.clone().addScaledVector(s1.right, ROAD_HALF_WIDTH + 6.8);

      mudPos.push(
        m0In.x, m0In.y - 0.04, m0In.z,
        m0Out.x, m0Out.y + 0.42, m0Out.z,
        m1In.x, m1In.y - 0.04, m1In.z,
        m1Out.x, m1Out.y + 0.42, m1Out.z
      );
      const mu0 = i * 0.42;
      const mu1 = (i + 1) * 0.42;
      mudUV.push(mu0, 0, mu0, 1.4, mu1, 0, mu1, 1.4);
      mudIdx.push(mRow, mRow + 1, mRow + 2, mRow + 1, mRow + 3, mRow + 2);
      mRow += 4;

      const inner0 = m0Out;
      const mid0 = s0.pos.clone().addScaledVector(s0.right, ROAD_HALF_WIDTH + 22);
      const outer0 = s0.pos.clone().addScaledVector(s0.right, ROAD_HALF_WIDTH + 135);

      const inner1 = m1Out;
      const mid1 = s1.pos.clone().addScaledVector(s1.right, ROAD_HALF_WIDTH + 22);
      const outer1 = s1.pos.clone().addScaledVector(s1.right, ROAD_HALF_WIDTH + 135);

      vergePos.push(
        inner0.x, inner0.y + 0.38, inner0.z,
        mid0.x, mid0.y + 1.65, mid0.z,
        outer0.x, outer0.y + 29.0, outer0.z,
        inner1.x, inner1.y + 0.38, inner1.z,
        mid1.x, mid1.y + 1.65, mid1.z,
        outer1.x, outer1.y + 29.0, outer1.z
      );
      const u0 = i * 0.22;
      const u1 = (i + 1) * 0.22;
      vergeUV.push(u0, 0, u0, 1.1, u0, 5.5, u1, 0, u1, 1.1, u1, 5.5);
      vergeIdx.push(
        vRow, vRow + 1, vRow + 3, vRow + 1, vRow + 4, vRow + 3,
        vRow + 1, vRow + 2, vRow + 4, vRow + 2, vRow + 5, vRow + 4
      );
      vRow += 6;
    }

    const mudGeo = new THREE.BufferGeometry();
    mudGeo.setAttribute('position', new THREE.Float32BufferAttribute(mudPos, 3));
    mudGeo.setAttribute('uv', new THREE.Float32BufferAttribute(mudUV, 2));
    mudGeo.setIndex(mudIdx);
    mudGeo.computeVertexNormals();
    const mudMesh = new THREE.Mesh(mudGeo, mudMat);
    mudMesh.receiveShadow = true;
    this.group.add(mudMesh);

    const vergeGeo = new THREE.BufferGeometry();
    vergeGeo.setAttribute('position', new THREE.Float32BufferAttribute(vergePos, 3));
    vergeGeo.setAttribute('uv', new THREE.Float32BufferAttribute(vergeUV, 2));
    vergeGeo.setIndex(vergeIdx);
    vergeGeo.computeVertexNormals();

    const vergeMat = new THREE.MeshStandardMaterial({
      map: hillsidePBR.map,
      normalMap: hillsidePBR.normalMap,
      normalScale: new THREE.Vector2(1.05, 1.05),
      roughnessMap: hillsidePBR.roughnessMap,
      roughness: 0.92,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    const vergeMesh = new THREE.Mesh(vergeGeo, vergeMat);
    vergeMesh.receiveShadow = true;
    this.group.add(vergeMesh);

    // Procedural high-detail organic geometries (detail=2 smooth rocks = 4x faster, equally crisp!)
    const cliffGeo = this.createCraggyRockGeometry(1.4, true, 2);
    const stackGeo = this.createCraggyRockGeometry(4.2, false, 3);
    const boulderGeo = this.createCraggyRockGeometry(7.7, false, 2);
    const bushGeo = this.createFoliageClusterGeometry(2.15, 1.35, 4);
    const grassGeo = this.createFoliageClusterGeometry(1.05, 0.78, 3);
    const trunkGeo = this.createOrganicTrunkGeometry();
    const canopyGeo = this.createOrganicPineCanopyGeometry();

    // Curve-warning chevron sign geometry + post
    const chevPostGeo = new THREE.CylinderGeometry(0.05, 0.055, 2.0, 6);
    const chevBoardGeo = new THREE.BoxGeometry(0.75, 0.75, 0.06);
    const chevMat = new THREE.MeshStandardMaterial({
      map: chevronTex,
      emissive: 0x3b2408,
      emissiveIntensity: 0.35,
      roughness: 0.32,
      metalness: 0.15,
    });
    this.lampMats.push(chevMat);

    // Centerline reflective cat-eye road studs
    const studGeo = new THREE.BoxGeometry(0.12, 0.025, 0.18);
    const studMat = new THREE.MeshStandardMaterial({
      color: 0xffd27a,
      emissive: 0xffa833,
      emissiveIntensity: 1.4,
      roughness: 0.2,
    });
    this.lampMats.push(studMat);

    const cliffMats: THREE.Matrix4[] = [];
    const stackMats: THREE.Matrix4[] = [];
    const boulderMats: THREE.Matrix4[] = [];
    const boulderCols: THREE.Color[] = [];
    const bushMats: THREE.Matrix4[] = [];
    const bushCols: THREE.Color[] = [];
    const grassMats: THREE.Matrix4[] = [];
    const grassCols: THREE.Color[] = [];
    const trunkMats: THREE.Matrix4[] = [];
    const canopyMats: THREE.Matrix4[] = [];
    const treeCols: THREE.Color[] = [];
    const chevPostMats: THREE.Matrix4[] = [];
    const chevBoardMats: THREE.Matrix4[] = [];
    const studMats: THREE.Matrix4[] = [];

    const treePalette = [0xcad6c2, 0xb6c8b0, 0xd8d6bc, 0xa8bca2, 0xc2ceb6];
    const bushPalette = [0xd4d6bc, 0xc2caa8, 0xb4be9c, 0xd8cfa8];
    const grassPalette = [0xdcd6b4, 0xc6cc9e, 0xe2d2a0, 0xb2be92];
    const rockPalette = [0xc8c0b4, 0xb2aaa0, 0xd0c6b6, 0x9e9890];

    const dummy = new THREE.Object3D();

    for (let i = 0; i < N; i += 2) {
      const s = this.road.samples[i];

      // Centerline amber cat-eye studs every ~10m
      dummy.position.set(s.pos.x, s.pos.y + 0.015, s.pos.z);
      dummy.rotation.set(0, Math.atan2(s.tangent.x, s.tangent.z), 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      studMats.push(dummy.matrix.clone());

      if (s.zone === 'bridge' || s.zone === 'tunnel') continue;

      const h = (seed: number) => {
        const n = Math.sin(i * 12.9898 + seed * 78.233) * 43758.5453;
        return n - Math.floor(n);
      };

      // Automatic curve-warning chevron signs placed on outside edge of tight bends!
      if (i % 6 === 0 && Math.abs(s.curvature) > 0.0038) {
        const outSide = s.curvature > 0 ? -1 : 1; // outside of turn
        const cp = s.pos.clone().addScaledVector(s.right, outSide * (ROAD_HALF_WIDTH + 0.52));
        dummy.position.set(cp.x, cp.y + 1.0, cp.z);
        const yaw = Math.atan2(s.tangent.x, s.tangent.z);
        dummy.rotation.set(0, yaw, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        chevPostMats.push(dummy.matrix.clone());

        dummy.position.set(cp.x, cp.y + 1.75, cp.z);
        dummy.rotation.set(0, outSide === 1 ? yaw : yaw + Math.PI, 0);
        dummy.updateMatrix();
        chevBoardMats.push(dummy.matrix.clone());
      }

      // Rich coastal grass tufts right along guardrail shoulder & mud-to-hillside seam!
      for (let gr = 0; gr < 3; gr++) {
        const gDist = ROAD_HALF_WIDTH + 1.0 + h(110 + gr) * 8.6;
        const gp = s.pos.clone().addScaledVector(s.right, gDist);
        const gLift = gDist < ROAD_HALF_WIDTH + 6.8
          ? Math.max(0, (gDist - ROAD_HALF_WIDTH) / 6.8) * 0.42
          : 0.42 + ((gDist - ROAD_HALF_WIDTH - 6.8) / 15.2) * 1.25;
        const gs = 0.65 + h(120 + gr) * 0.85;
        dummy.position.set(gp.x, gp.y + gLift - 0.1, gp.z);
        dummy.rotation.set(0, h(130 + gr) * Math.PI * 2, 0);
        dummy.scale.set(gs * (0.9 + h(140 + gr) * 0.45), gs * (0.75 + h(150 + gr) * 0.5), gs);
        dummy.updateMatrix();
        grassMats.push(dummy.matrix.clone());
        grassCols.push(new THREE.Color(grassPalette[Math.floor(h(160 + gr) * grassPalette.length)]));
      }

      if (i % 6 === 0) {
        // STRICT clearance inland cliffs (organic smooth weathered granite)
        const sx = 20 + h(2) * 24;
        const sy = 15 + h(3) * 26;
        const sz = 24 + h(4) * 26;
        const safeDist = ROAD_HALF_WIDTH + sx * 1.2 + 12 + h(1) * 18;
        const pos = s.pos.clone().addScaledVector(s.right, safeDist);
        dummy.position.set(pos.x, pos.y + sy * 0.08 - 12, pos.z);
        dummy.rotation.set((h(5) - 0.5) * 0.14, h(6) * Math.PI * 2, (h(7) - 0.5) * 0.14);
        dummy.scale.set(sx, sy, sz);
        dummy.updateMatrix();
        cliffMats.push(dummy.matrix.clone());

        // Lush organic Monterey pines with alpha-cutout drooping needle boughs!
        for (let t = 0; t < 3; t++) {
          const tDist = ROAD_HALF_WIDTH + 5.2 + h(10 + t) * 16;
          const tp = s.pos.clone().addScaledVector(s.right, tDist);
          const groundLift = tDist < ROAD_HALF_WIDTH + 6.8
            ? ((tDist - ROAD_HALF_WIDTH) / 6.8) * 0.42
            : 0.42 + Math.min(1.3, ((tDist - ROAD_HALF_WIDTH - 6.8) / 15.2) * 1.25);
          const sc = 0.85 + h(20 + t) * 0.82;
          const ry = h(30 + t) * Math.PI * 2;
          const tiltX = (h(35 + t) - 0.5) * 0.08;
          const tiltZ = (h(36 + t) - 0.5) * 0.08;

          dummy.position.set(tp.x, tp.y + groundLift - 0.25, tp.z);
          dummy.rotation.set(tiltX, ry, tiltZ);
          dummy.scale.set(sc, sc * (0.9 + h(24 + t) * 0.28), sc);
          dummy.updateMatrix();
          trunkMats.push(dummy.matrix.clone());
          canopyMats.push(dummy.matrix.clone());
          treeCols.push(new THREE.Color(treePalette[Math.floor(h(42 + t) * treePalette.length)]));
        }

        // Embedded mossy coastal boulders (seated deeply into soil so zero floating!)
        for (let b = 0; b < 2; b++) {
          const bDist = ROAD_HALF_WIDTH + 2.6 + h(60 + b) * 11;
          const bp = s.pos.clone().addScaledVector(s.right, bDist);
          const gLift = bDist < ROAD_HALF_WIDTH + 6.8
            ? ((bDist - ROAD_HALF_WIDTH) / 6.8) * 0.42
            : 0.42 + Math.min(1.1, ((bDist - ROAD_HALF_WIDTH - 6.8) / 15.2) * 1.25);
          const bs = 0.52 + h(64 + b) * 1.05;
          dummy.position.set(bp.x, bp.y + gLift - bs * 0.16, bp.z);
          dummy.rotation.set(h(68 + b) * 0.6, h(70 + b) * Math.PI * 2, h(72 + b) * 0.6);
          dummy.scale.set(bs * 1.32, bs * 0.64, bs * 1.08);
          dummy.updateMatrix();
          boulderMats.push(dummy.matrix.clone());
          boulderCols.push(new THREE.Color(rockPalette[Math.floor(h(75 + b) * rockPalette.length)]));
        }

        // Organic alpha-cutout chaparral shrubs
        for (let sh = 0; sh < 3; sh++) {
          const shDist = ROAD_HALF_WIDTH + 3.2 + h(80 + sh) * 14;
          const shp = s.pos.clone().addScaledVector(s.right, shDist);
          const gLift = shDist < ROAD_HALF_WIDTH + 6.8
            ? ((shDist - ROAD_HALF_WIDTH) / 6.8) * 0.42
            : 0.42 + Math.min(1.2, ((shDist - ROAD_HALF_WIDTH - 6.8) / 15.2) * 1.25);
          const ss = 0.8 + h(85 + sh) * 1.1;
          dummy.position.set(shp.x, shp.y + gLift - 0.14, shp.z);
          dummy.rotation.set(0, h(90 + sh) * Math.PI * 2, 0);
          dummy.scale.set(ss * 1.15, ss * 0.9, ss * 1.15);
          dummy.updateMatrix();
          bushMats.push(dummy.matrix.clone());
          bushCols.push(new THREE.Color(bushPalette[Math.floor(h(95 + sh) * bushPalette.length)]));
        }
      }

      // Jagged sunlit sea stacks rising cleanly from the ocean with wet dark base!
      if (i % 22 === 0) {
        const sSize = 9 + h(51) * 18;
        const sDist = -(ROAD_HALF_WIDTH + sSize * 1.45 + 34 + h(50) * 95);
        const sp = s.pos.clone().addScaledVector(s.right, sDist);
        dummy.position.set(sp.x, sSize * 0.2 - 3.5, sp.z);
        dummy.rotation.set((h(53) - 0.5) * 0.2, h(52) * Math.PI * 2, (h(54) - 0.5) * 0.2);
        dummy.scale.set(sSize * 1.25, sSize * 1.05, sSize * 0.92);
        dummy.updateMatrix();
        stackMats.push(dummy.matrix.clone());
      }
    }

    const pushInst = (
      geo: THREE.BufferGeometry,
      mat: THREE.Material,
      mats: THREE.Matrix4[],
      shadow = false,
      colors?: THREE.Color[]
    ) => {
      if (mats.length === 0) return;
      const im = new THREE.InstancedMesh(geo, mat, mats.length);
      mats.forEach((m, idx) => {
        im.setMatrixAt(idx, m);
        if (colors && colors[idx]) im.setColorAt(idx, colors[idx]);
      });
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.castShadow = shadow;
      im.receiveShadow = true;
      this.group.add(im);
    };

    pushInst(cliffGeo, rockMat, cliffMats, false);
    pushInst(stackGeo, seaStackMat, stackMats, false);
    pushInst(boulderGeo, boulderMat, boulderMats, true, boulderCols);
    pushInst(bushGeo, bushMat, bushMats, false, bushCols);
    pushInst(grassGeo, grassMat, grassMats, false, grassCols);
    pushInst(trunkGeo, barkMat, trunkMats, true);
    pushInst(canopyGeo, foliageMat, canopyMats, false, treeCols);
    pushInst(chevPostGeo, barkMat, chevPostMats, true);
    pushInst(chevBoardGeo, chevMat, chevBoardMats, true);
    pushInst(studGeo, studMat, studMats, false);
  }

  private createTrafficCarMesh(colorHex: number, contactShadowTex: THREE.CanvasTexture): {
    group: THREE.Group;
    wheels: THREE.Object3D[];
    brakeMat: THREE.MeshStandardMaterial;
    headMat: THREE.MeshStandardMaterial;
  } {
    const g = new THREE.Group();
    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(2.7, 5.4),
      new THREE.MeshBasicMaterial({ map: contactShadowTex, transparent: true, opacity: 0.72, depthWrite: false })
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = 0.03;
    g.add(shadowPlane);
    const paint = new THREE.MeshPhysicalMaterial({
      color: colorHex,
      metalness: 0.45,
      roughness: 0.28,
      clearcoat: 0.85,
      clearcoatRoughness: 0.14,
    });
    const glass = new THREE.MeshStandardMaterial({ color: 0x161c22, metalness: 0.9, roughness: 0.08 });
    const trim = new THREE.MeshStandardMaterial({ color: 0x1c1e21, roughness: 0.72 });
    const headMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xfff0d4,
      emissiveIntensity: 1.6,
    });
    const brakeMat = new THREE.MeshStandardMaterial({
      color: 0x701512,
      emissive: 0xe62920,
      emissiveIntensity: 0.35,
    });

    const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.62, 4.4), paint);
    chassis.position.y = 0.64;
    chassis.castShadow = true;
    chassis.receiveShadow = true;
    g.add(chassis);

    const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.56, 2.2), glass);
    cabin.position.set(0, 1.18, -0.15);
    cabin.castShadow = true;
    g.add(cabin);

    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.12, 1.75), paint);
    roof.position.set(0, 1.46, -0.2);
    g.add(roof);

    // Front headlights (+Z forward) & rear taillights (-Z)
    for (const sx of [-0.68, 0.68]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.14, 0.08), headMat);
      hl.position.set(sx, 0.72, 2.2);
      g.add(hl);
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.12, 0.08), brakeMat);
      tl.position.set(sx, 0.76, -2.2);
      g.add(tl);
    }

    const wheels: THREE.Object3D[] = [];
    const tireGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 14);
    tireGeo.rotateZ(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(0.2, 0.2, 0.26, 8);
    rimGeo.rotateZ(Math.PI / 2);
    const rimMat = new THREE.MeshStandardMaterial({ color: 0xbac0c7, metalness: 0.85, roughness: 0.22 });

    const wheelCoords: Array<[number, number, number]> = [
      [-0.92, 0.34, 1.38],
      [0.92, 0.34, 1.38],
      [-0.92, 0.34, -1.38],
      [0.92, 0.34, -1.38],
    ];
    for (const [wx, wy, wz] of wheelCoords) {
      const wg = new THREE.Group();
      wg.position.set(wx, wy, wz);
      wg.add(new THREE.Mesh(tireGeo, trim));
      wg.add(new THREE.Mesh(rimGeo, rimMat));
      g.add(wg);
      wheels.push(wg);
    }

    return { group: g, wheels, brakeMat, headMat };
  }

  private buildTraffic(contactShadowTex: THREE.CanvasTexture): void {
    const palette = [
      0xc7cdd4, // silver
      0x2f353d, // slate grey
      0x8b2e26, // deep crimson
      0x1f3b58, // coastal blue
      0xdfdcd5, // pearl white
      0x4e5a4f, // sage metallic
      0x222428, // obsidian
    ];

    const count = 14;
    for (let i = 0; i < count; i++) {
      const lane: 1 | -1 = i % 2 === 0 ? 1 : -1;
      // Avoid spawning right on top of the player at s = 12
      const s = this.road.wrapS(120 + i * (this.road.totalLength / count));
      const { group, wheels, brakeMat, headMat } = this.createTrafficCarMesh(
        palette[i % palette.length],
        contactShadowTex
      );
      this.group.add(group);

      this.traffic.push({
        id: i,
        s,
        lane,
        targetSpeed: lane === 1 ? 22 + (i % 4) * 3.5 : 24 + (i % 3) * 3.0,
        speed: 22,
        mesh: group,
        wheels,
        brakeMat,
        headMat,
        position: new THREE.Vector3(),
        quaternion: new THREE.Quaternion(),
        halfExtents: new THREE.Vector3(0.96, 0.72, 2.2),
      });
    }
    this.updateTraffic(0, new THREE.Vector3(0, 6, 0), 0);
  }

  public updateTraffic(dt: number, playerPos: THREE.Vector3, playerS: number): void {
    const lookMat = new THREE.Matrix4();
    const zero = new THREE.Vector3(0, 0, 0);

    for (const car of this.traffic) {
      let desired = car.targetSpeed;
      let braking = false;

      // Simple smart cruise spacing behind player if in the same lane ahead
      if (car.lane === 1) {
        const ahead = this.road.wrapS(playerS - car.s);
        if (ahead > 4 && ahead < 42) {
          desired = Math.min(desired, 8 + (ahead - 4) * 0.45);
          braking = true;
        }
      }

      // Check spacing against other traffic in same lane
      for (const other of this.traffic) {
        if (other.id === car.id || other.lane !== car.lane) continue;
        const delta = car.lane === 1
          ? this.road.wrapS(other.s - car.s)
          : this.road.wrapS(car.s - other.s);
        if (delta > 3 && delta < 34) {
          desired = Math.min(desired, other.speed * 0.9);
          braking = true;
        }
      }

      const accel = desired > car.speed ? 4.2 : -9.0;
      car.speed += THREE.MathUtils.clamp(desired - car.speed, accel * dt, accel > 0 ? accel * dt : 9 * dt);
      car.speed = Math.max(0, car.speed);

      car.s = this.road.wrapS(car.s + car.lane * car.speed * dt);
      const sample = this.road.sampleAt(car.s);
      const lat = car.lane * LANE_OFFSET;
      car.position.copy(sample.pos).addScaledVector(sample.right, lat);

      const forward = sample.tangent.clone().multiplyScalar(car.lane);
      lookMat.lookAt(forward, zero, sample.up);
      car.quaternion.setFromRotationMatrix(lookMat);
      car.mesh.position.copy(car.position);
      car.mesh.quaternion.copy(car.quaternion);

      const wheelSpin = (car.speed * dt) / 0.34;
      for (const w of car.wheels) w.rotation.x += wheelSpin;

      car.brakeMat.emissiveIntensity = braking ? 2.6 : 0.35;
    }

    // Keep sky dome pinned to player + TEXEL-SNAPPED shadow frustum (zero shadow shimmering!)
    this.skyMesh.position.copy(playerPos);
    const sunDir = this.skyUniforms.uSunDir.value as THREE.Vector3;
    const frustumSize = 152; // 2 * sc (76)
    const texelSize = frustumSize / 2048;
    const snapX = Math.round(playerPos.x / texelSize) * texelSize;
    const snapY = Math.round(playerPos.y / texelSize) * texelSize;
    const snapZ = Math.round(playerPos.z / texelSize) * texelSize;
    this.sunLight.target.position.set(snapX, snapY, snapZ);
    this.sunLight.position.copy(this.sunLight.target.position).addScaledVector(sunDir, 220);
    this.sunLight.target.updateMatrixWorld();
  }

  /** Builds a seated realistic human driver silhouette with jacket, skin tone, hair/helmet & hands on wheel. */
  private createTrafficDriver(styleIdx: number, isOpenExotic: boolean): THREE.Group {
    const g = new THREE.Group();

    const jacketColors = [0x22262c, 0x2c3b52, 0x5c2626, 0x3b4a36, 0x6b5340, 0x30333a, 0x4b3f52];
    const skinColors = [0xdfb89c, 0xc99672, 0x9b6e4f, 0xe4c6ac, 0xb88462];
    const hairColors = [0x1c1714, 0x3b2a1e, 0x5c4732, 0x252424, 0x766c62];

    const jacketMat = new THREE.MeshStandardMaterial({
      color: jacketColors[styleIdx % jacketColors.length],
      roughness: 0.78,
      metalness: 0.04,
    });
    const skinMat = new THREE.MeshStandardMaterial({
      color: skinColors[styleIdx % skinColors.length],
      roughness: 0.68,
      metalness: 0.0,
    });
    const hairMat = new THREE.MeshStandardMaterial({
      color: hairColors[styleIdx % hairColors.length],
      roughness: 0.85,
    });
    const helmetMat = new THREE.MeshPhysicalMaterial({
      color: styleIdx % 2 === 0 ? 0x1a1e24 : 0xd6d8dc,
      metalness: 0.4,
      roughness: 0.22,
      clearcoat: 1.0,
    });
    const visorMat = new THREE.MeshStandardMaterial({
      color: 0x0b1016,
      metalness: 0.9,
      roughness: 0.08,
    });

    // Seated torso (+Z forward)
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.145, 0.25, 6, 10), jacketMat);
    torso.scale.set(1.22, 1.0, 0.82);
    torso.position.set(0, 0.16, -0.04);
    torso.rotation.x = -0.22;
    g.add(torso);

    const shoulders = new THREE.Mesh(new THREE.CapsuleGeometry(0.082, 0.21, 5, 10), jacketMat);
    shoulders.rotation.z = Math.PI / 2;
    shoulders.position.set(0, 0.28, -0.05);
    g.add(shoulders);

    // Head (+Z forward)
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.105, 14, 12), isOpenExotic ? helmetMat : skinMat);
    head.scale.set(0.95, 1.08, 1.06);
    head.position.set(0, 0.42, -0.02);
    g.add(head);

    if (isOpenExotic) {
      const visor = new THREE.Mesh(
        new THREE.SphereGeometry(0.108, 12, 8, Math.PI * 0.22, Math.PI * 0.56, Math.PI * 0.34, Math.PI * 0.28),
        visorMat
      );
      visor.scale.set(0.95, 1.08, 1.06);
      visor.position.set(0, 0.42, -0.02);
      g.add(visor);
    } else {
      // Natural hair cap + subtle sunglasses
      const hair = new THREE.Mesh(
        new THREE.SphereGeometry(0.11, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.54),
        hairMat
      );
      hair.scale.set(0.96, 1.04, 1.08);
      hair.position.set(0, 0.432, -0.03);
      hair.rotation.x = -0.26;
      g.add(hair);

      const shades = new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.034, 0.045), visorMat);
      shades.position.set(0, 0.43, 0.085);
      g.add(shades);
    }

    // Both arms reaching forward onto the steering wheel (+Z)
    const armGeo = new THREE.CylinderGeometry(0.032, 0.042, 0.46, 8);
    armGeo.rotateX(Math.PI / 2 - 0.14);
    for (const side of [-1, 1]) {
      const arm = new THREE.Mesh(armGeo, jacketMat);
      arm.position.set(side * 0.15, 0.27, 0.18);
      arm.rotation.y = -side * 0.18;
      g.add(arm);

      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.032, 8, 8), isOpenExotic ? visorMat : skinMat);
      hand.position.set(side * 0.115, 0.31, 0.4);
      g.add(hand);
    }

    return g;
  }

  private trafficTemplates = new Map<string, { scene: THREE.Group; seatPos: [number, number, number]; length: number }>();

  /** Normalizes any real car GLB so +Z is forward, center XZ = 0, and tires sit flush at y = 0. */
  private normalizeCarModel(raw: THREE.Object3D, targetLen: number, extraRotY = 0): THREE.Group {
    const holder = new THREE.Group();
    const inner = raw.clone(true);
    inner.rotation.y = extraRotY;
    holder.add(inner);
    holder.updateMatrixWorld(true);

    let box = new THREE.Box3().setFromObject(holder);
    let size = box.getSize(new THREE.Vector3());
    // Ensure longest horizontal dimension aligns along Z axis
    if (size.x > size.z * 1.15) {
      inner.rotation.y += Math.PI / 2;
      holder.updateMatrixWorld(true);
      box = new THREE.Box3().setFromObject(holder);
      size = box.getSize(new THREE.Vector3());
    }

    const scale = targetLen / Math.max(0.0001, size.z);
    inner.scale.multiplyScalar(scale);
    holder.updateMatrixWorld(true);
    box = new THREE.Box3().setFromObject(holder);
    const center = box.getCenter(new THREE.Vector3());
    inner.position.x -= center.x;
    inner.position.z -= center.z;
    inner.position.y -= box.min.y;
    holder.updateMatrixWorld(true);
    return holder;
  }

  /** Applies real GLB model + unique metallic paint + semi-transparent glass + seated driver to a traffic slot. */
  private applyRealTrafficCar(
    car: TrafficCar,
    kind: 'ferrari' | 'charger' | 'cherokee' | 'bmw' | 'city',
    model: THREE.Group,
    paintHex: number,
    sharedGlass: THREE.MeshPhysicalMaterial,
    sharedRim: THREE.MeshStandardMaterial,
    seatPos: [number, number, number]
  ): void {
    // Remove previous car meshes except the contact AO shadow plane at index 0
    while (car.mesh.children.length > 1) {
      car.mesh.remove(car.mesh.children[car.mesh.children.length - 1]);
    }

    const clone = model.clone(true);
    const bodyMat = new THREE.MeshPhysicalMaterial({
      color: paintHex,
      metalness: 0.72,
      roughness: 0.2,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      envMapIntensity: 1.55,
    });

    const newWheels: THREE.Object3D[] = [];
    clone.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      mesh.castShadow = true;
      mesh.receiveShadow = true;

      const name = (mesh.name || '').toLowerCase();
      const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      const mName = ((mat as THREE.Material)?.name || '').toLowerCase();

      // Track spinning wheel nodes where available
      if (kind === 'ferrari' && ['wheel_fl', 'wheel_fr', 'wheel_rl', 'wheel_rr'].includes(name)) {
        newWheels.push(mesh);
      } else if (kind === 'city' && /^wheel(fl|fr|rl|rr)$/.test(name)) {
        newWheels.push(mesh);
      }

      // Recolor primary exterior car paint while keeping iconic trim, headlights, badges & tires intact!
      if (kind === 'ferrari') {
        if (name === 'body') mesh.material = bodyMat;
        else if (name === 'glass') mesh.material = sharedGlass;
        else if (name === 'lights_red') mesh.material = car.brakeMat;
        else if (name === 'lights') mesh.material = car.headMat;
        else if (['rim_fl', 'rim_fr', 'rim_rl', 'rim_rr'].includes(name)) mesh.material = sharedRim;
      } else if (kind === 'charger') {
        if (mName.includes('color_ch')) mesh.material = bodyMat;
        else if (mName.includes('windows') || mName.includes('d_glass')) mesh.material = sharedGlass;
      } else if (kind === 'cherokee') {
        if (mName.includes('carskin')) mesh.material = bodyMat;
        else if (mName.includes('windshield') || mName.includes('window')) mesh.material = sharedGlass;
      } else if (kind === 'bmw') {
        // Preserve authentic BMW M3 GTR livery OR softly tint non-textured paint
        if (mName.includes('glass')) mesh.material = sharedGlass;
      } else if (kind === 'city') {
        if (mName.includes('body')) mesh.material = bodyMat;
        else if (mName.includes('glass')) mesh.material = sharedGlass;
      }
    });

      // Keep car meshes scaled cleanly and seat the driver INSIDE the cabin (never clipping roof/doors!)
      const driver = this.createTrafficDriver(car.id, kind === 'ferrari');
      const dScale = kind === 'ferrari' ? 0.94 : kind === 'cherokee' ? 0.88 : 0.82;
      driver.scale.setScalar(dScale);
      driver.position.set(seatPos[0], seatPos[1], seatPos[2]);
      car.mesh.add(clone);
      car.mesh.add(driver);
      car.wheels = newWheels;
  }

  public upgradeTrafficWithModel(template: THREE.Object3D): void {
    const paintColors = [
      0xdce1e8, // pearl silver
      0x2f3844, // slate blue-grey
      0x1e4b8a, // coastal sapphire
      0xdfdcd2, // glacier white
      0x264c3d, // british racing green
      0x8c5530, // bronze metallic
      0x1f2228, // obsidian black
      0x6b2824, // burgundy metallic
      0x5a6b78, // steel blue
      0xb6aca0, // warm sand silver
    ];
    const sharedGlass = new THREE.MeshPhysicalMaterial({
      color: 0x162230,
      metalness: 0.15,
      roughness: 0.05,
      clearcoat: 1.0,
      transparent: true,
      opacity: 0.42, // crystal-clear tinted glass so every driver is visible!
      envMapIntensity: 1.5,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const sharedRim = new THREE.MeshStandardMaterial({ color: 0xcbd1d8, metalness: 0.9, roughness: 0.22 });

    // First swap in the real Ferrari 458 immediately so zero placeholder boxes ever show during load
    const ferrariNorm = this.normalizeCarModel(template, 4.53, Math.PI);
    this.trafficTemplates.set('ferrari', { scene: ferrariNorm, seatPos: [0.346, 0.505, -0.1], length: 4.53 });
    for (const car of this.traffic) {
      this.applyRealTrafficCar(
        car,
        'ferrari',
        ferrariNorm,
        car.id === 2 ? 0xe4e2dc : car.id === 9 ? 0x1f4537 : paintColors[car.id % paintColors.length],
        sharedGlass,
        sharedRim,
        [0.346, 0.505, -0.1]
      );
    }

    // Load 4 additional REAL high-detail Sketchfab car GLBs in parallel to diversify the entire highway!
    const gltfLoader = new GLTFLoader();
    const specs: Array<{
      kind: 'charger' | 'cherokee' | 'bmw' | 'city';
      url: string;
      length: number;
      rotY: number;
      seatPos: [number, number, number];
      carIds: number[];
    }> = [
      {
        kind: 'charger',
        url: './models/traffic/charger_sedan.glb',
        length: 5.05,
        rotY: 0, // verified: headZ = +0.02, tailZ = -0.02 -> +Z forward
        seatPos: [0.38, 0.68, 0.08],
        carIds: [0, 4, 8, 12],
      },
      {
        kind: 'cherokee',
        url: './models/traffic/cherokee_suv.glb',
        length: 4.86,
        rotY: Math.PI, // FIXED: raw model had headZ = -2.11, tailZ = +2.29 -> flip to +Z forward!
        seatPos: [0.40, 0.90, 0.08],
        carIds: [1, 5, 10],
      },
      {
        kind: 'bmw',
        url: './models/traffic/bmw_coupe.glb',
        length: 4.62,
        rotY: 0, // verified: tailZ = -0.02 -> +Z forward
        seatPos: [0.35, 0.58, -0.06],
        carIds: [3, 7, 11],
      },
      {
        kind: 'city',
        url: './models/traffic/city_car.glb',
        length: 4.25,
        rotY: 0, // verified: WheelFL z = +133.6, WheelRL z = -110.05 -> +Z forward
        seatPos: [0.34, 0.62, -0.02],
        carIds: [6, 13],
      },
    ];

    for (const spec of specs) {
      gltfLoader.load(
        spec.url,
        (gltf) => {
          const norm = this.normalizeCarModel(gltf.scene, spec.length, spec.rotY);
          this.trafficTemplates.set(spec.kind, { scene: norm, seatPos: spec.seatPos, length: spec.length });
          for (const id of spec.carIds) {
            const car = this.traffic.find((c) => c.id === id);
            if (!car) continue;
            this.applyRealTrafficCar(
              car,
              spec.kind,
              norm,
              paintColors[id % paintColors.length],
              sharedGlass,
              sharedRim,
              spec.seatPos
            );
          }
        },
        undefined,
        (err) => console.warn(`Could not load traffic model ${spec.url}:`, err)
      );
    }
  }

  private buildRainAndVolumetricMist(mistTex: THREE.CanvasTexture): void {
    // 1. GPU-instanced delicate falling rain streaks (thin & translucent — no thick poles near lens!)
    const streakGeo = new THREE.BoxGeometry(0.007, 0.56, 0.007);
    const streakMat = new THREE.MeshBasicMaterial({
      color: 0xd8e8f8,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    });
    const rain = new THREE.InstancedMesh(streakGeo, streakMat, this.rainCount);
    rain.frustumCulled = false;
    this.rainOffsets = new Float32Array(this.rainCount * 3);
    for (let i = 0; i < this.rainCount; i++) {
      this.rainOffsets[i * 3 + 0] = (Math.random() - 0.5) * 62;
      this.rainOffsets[i * 3 + 1] = Math.random() * 28;
      this.rainOffsets[i * 3 + 2] = (Math.random() - 0.5) * 62;
    }
    this.rainMesh = rain;
    this.group.add(rain);

    // 2. Volumetric drifting coastal sea mist & low canyon fog clouds
    const N = this.road.sampleCount;
    for (let i = 0; i < N; i += 24) {
      const s = this.road.samples[i];
      if (s.zone === 'tunnel') continue;
      const mat = new THREE.SpriteMaterial({
        map: mistTex,
        color: 0xb8cadc,
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      const side = i % 48 === 0 ? -1 : 1;
      const offset = side * (ROAD_HALF_WIDTH + 24 + (i % 5) * 14);
      const basePos = s.pos.clone().addScaledVector(s.right, offset);
      basePos.y = Math.max(4, s.pos.y + (side === -1 ? -2.0 : 8.5));
      sprite.position.copy(basePos);
      const sz = 58 + (i % 3) * 28;
      sprite.scale.set(sz * 1.9, sz * 0.62, 1);
      this.mistGroup.add(sprite);
      this.mistSprites.push({ sprite, basePos, speed: 0.14 + (i % 4) * 0.04, phase: i * 0.5 });
    }
    this.group.add(this.mistGroup);
  }

  public updateVisuals(timeSec: number, inTunnel: boolean, playerPos?: THREE.Vector3): void {
    this.waterUniforms.uTime.value = timeSec;
    this.wetUniforms.uTime.value = timeSec;

    // Subtle warm glow boost inside tunnel when player is actually inside
    const targetIntensity = inTunnel ? 62 : 24;
    for (const pl of this.tunnelLights) {
      pl.intensity = THREE.MathUtils.lerp(pl.intensity, targetIntensity, 0.08);
    }

    // Update GPU-instanced falling rain centered tightly around the player
    if (this.rainMesh && this.rainMesh.visible && playerPos) {
      const dummy = new THREE.Object3D();
      const fallSpeed = 28.0;
      const windX = 3.2;
      dummy.rotation.set(0.08, 0, 0.12);
      for (let i = 0; i < this.rainCount; i++) {
        const ox = this.rainOffsets[i * 3 + 0];
        const oy = this.rainOffsets[i * 3 + 1];
        const oz = this.rainOffsets[i * 3 + 2];
        const y = ((oy - timeSec * fallSpeed) % 28 + 28) % 28 - 4;
        const x = ((ox + timeSec * windX) % 62 + 62) % 62 - 31;
        // Hide drops directly around the car OR Chase camera (~6-8m behind) so zero thick streaks hit the lens
        const dx = playerPos.x + x - (this.scene.children.length > 0 ? playerPos.x : 0);
        const nearCar = x * x + oz * oz < 36 && y < 4.5;
        const nearBehindCam = x * x + oz * oz < 121 && y < 5.5;
        dummy.position.set(playerPos.x + x, playerPos.y + y, playerPos.z + oz);
        dummy.scale.setScalar(nearCar || nearBehindCam ? 0 : 1);
        void dx;
        dummy.updateMatrix();
        this.rainMesh.setMatrixAt(i, dummy.matrix);
      }
      this.rainMesh.instanceMatrix.needsUpdate = true;
    }

    // Animate drifting volumetric coastal mist banks
    for (const m of this.mistSprites) {
      m.sprite.position.x = m.basePos.x + Math.sin(timeSec * m.speed + m.phase) * 14;
      m.sprite.position.y = m.basePos.y + Math.cos(timeSec * m.speed * 0.7 + m.phase) * 1.4;
    }

    // Occasional dramatic distant storm lightning flash in Storm mode!
    if (this.currentPreset === 'storm') {
      if (timeSec > this.nextLightning) {
        this.lightningFlash = 1.0;
        this.nextLightning = timeSec + 8.5 + Math.random() * 9.0;
      }
      if (this.lightningFlash > 0.01) {
        this.lightningFlash *= 0.84;
        this.renderer.toneMappingExposure = PRESETS.storm.exposure + this.lightningFlash * 0.65;
        this.hemiLight.intensity = PRESETS.storm.hemiIntensity + this.lightningFlash * 2.2;
      } else {
        this.renderer.toneMappingExposure = PRESETS.storm.exposure;
        this.hemiLight.intensity = PRESETS.storm.hemiIntensity;
      }
    }
  }
}
