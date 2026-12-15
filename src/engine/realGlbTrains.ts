import * as THREE from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  CATENARY_WIRE_Y,
  RAIL_TOP_Y,
  type HotspotDefinition,
} from '../types/train';
import type { TrainAudioEngine } from './audioEngine';
import type { ParticleSystem } from './particles';
import { loadPhotoMap, loadScannedPBR } from './realAssets';
import { tagInteractive, type TrainBuilderResult, type TrainUpdateContext } from './trains/types';

const gltfLoader = new GLTFLoader();
gltfLoader.setMeshoptDecoder(MeshoptDecoder);
const gltfCache = new Map<string, Promise<GLTF>>();

const ASSET_BASE = import.meta.env.BASE_URL;

function resolveAssetUrl(url: string): string {
  return url.startsWith('/') ? `${ASSET_BASE}${url.slice(1)}` : url;
}

function fetchCachedGLTF(url: string): Promise<GLTF> {
  const resolved = resolveAssetUrl(url);
  let promise = gltfCache.get(resolved);
  if (!promise) {
    promise = new Promise<GLTF>((resolve, reject) => {
      gltfLoader.load(resolved, resolve, undefined, reject);
    });
    gltfCache.set(resolved, promise);
  }
  return promise;
}

interface NormalizedCarResult {
  wrapper: THREE.Group;
  modelRoot: THREE.Object3D;
  cutawayMaterials: THREE.MeshStandardMaterial[];
  namedNodes: Map<string, THREE.Object3D>;
  boxSize: THREE.Vector3;
}

interface NormalizeOptions {
  url: string;
  targetLengthM: number;
  centerX: number;
  flip180?: boolean;
  hideNamePatterns?: RegExp[];
  hideMaterialPatterns?: RegExp[];
  cutawayNamePatterns?: RegExp[];
  cutawayMaterialPatterns?: RegExp[];
  enhanceDF4DPBR?: boolean;
  defaultAction: string;
  defaultLabel: string;
  onLoaded?: (res: NormalizedCarResult) => void;
}

/**
 * Loads (from cache) and clones a real studio/museum .glb car, strips baked ground/wireframes,
 * aligns longest axis along X facing +X, scales uniformly to exact metric length,
 * and plants its wheel bottoms flush onto RAIL_TOP_Y (1435mm gauge).
 */
function mountNormalizedCar(parent: THREE.Group, opts: NormalizeOptions): void {
  const wrapper = new THREE.Group();
  wrapper.position.x = opts.centerX;
  parent.add(wrapper);

  const df4dMetalPBR = opts.enhanceDF4DPBR ? loadScannedPBR('metal', 4, 2) : null;

  void fetchCachedGLTF(opts.url)
    .then((gltf) => {
      const root = gltf.scene.clone(true);
      const namedNodes = new Map<string, THREE.Object3D>();
      const cutawayMaterials: THREE.MeshStandardMaterial[] = [];
      const cutawayMatMap = new Map<THREE.Material, THREE.MeshStandardMaterial>();
      const df4dEnhancedMap = new Map<THREE.Material, THREE.Material>();

      // Pass 1: Strip baked tracks / SketchUp wireframe lines, enhance PBR, clone cutaway materials
      root.traverse((obj) => {
        if (obj.name) namedNodes.set(obj.name, obj);

        const nm = obj.name || '';
        if (
          (obj as THREE.Line).isLine ||
          (obj as THREE.LineSegments).isLineSegments ||
          opts.hideNamePatterns?.some((re) => re.test(nm))
        ) {
          obj.visible = false;
          return;
        }

        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];

          if (
            opts.hideMaterialPatterns &&
            mats.length > 0 &&
            mats.every((m) => m && opts.hideMaterialPatterns!.some((re) => re.test(m.name || '')))
          ) {
            mesh.visible = false;
            return;
          }

          mesh.castShadow = true;
          mesh.receiveShadow = true;

          let isCutaway = false;
          let cur: THREE.Object3D | null = mesh;
          while (cur) {
            if (opts.cutawayNamePatterns?.some((re) => re.test(cur!.name || ''))) {
              isCutaway = true;
              break;
            }
            cur = cur.parent;
          }

          const newMats = mats.map((m) => {
            if (!m) return m;

            // Upgrade DF4D SketchUp flat materials with real metallic normal/roughness & dark gunmetal bogies!
            if (opts.enhanceDF4DPBR && df4dMetalPBR && (m as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
              let upgraded = df4dEnhancedMap.get(m);
              if (!upgraded) {
                const sm = (m as THREE.MeshStandardMaterial).clone();
                const col = sm.color;
                // Detect bright pale-grey / cyan-tinted SketchUp chassis/bogie materials and ground them to dark forged steel
                const isPaleNeutral =
                  Math.abs(col.r - col.g) < 0.08 &&
                  Math.abs(col.g - col.b) < 0.08 &&
                  col.r > 0.35 &&
                  col.r < 0.78;
                const isCyanArtifact = col.b > col.r + 0.12 && col.g > col.r + 0.1;
                if (isCyanArtifact || isPaleNeutral) {
                  sm.color.setHex(0x3a4048);
                  sm.metalness = 0.72;
                  sm.roughness = 0.44;
                } else {
                  sm.metalness = Math.max(sm.metalness, 0.24);
                  sm.roughness = Math.min(sm.roughness, 0.42);
                }
                sm.normalMap = df4dMetalPBR.normalMap;
                sm.normalScale = new THREE.Vector2(0.18, 0.18);
                df4dEnhancedMap.set(m, sm);
                upgraded = sm;
              }
              return upgraded;
            }

            const matMatches = opts.cutawayMaterialPatterns?.some((re) => re.test(m.name || '')) ?? false;
            if ((isCutaway || matMatches) && (m as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
              let cloned = cutawayMatMap.get(m);
              if (!cloned) {
                cloned = (m as THREE.MeshStandardMaterial).clone();
                cloned.transparent = true;
                cloned.opacity = 1.0;
                cutawayMatMap.set(m, cloned);
                cutawayMaterials.push(cloned);
              }
              return cloned;
            }
            return m;
          });
          mesh.material = Array.isArray(mesh.material) ? newMats : newMats[0];
        }
      });

      // Pass 2: Compute visible bounding box
      root.updateMatrixWorld(true);
      const box = new THREE.Box3();
      const tmpBox = new THREE.Box3();
      root.traverse((obj) => {
        if (!obj.visible) return;
        let p: THREE.Object3D | null = obj.parent;
        while (p) {
          if (!p.visible) return;
          p = p.parent;
        }
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
          if (mesh.geometry.boundingBox) {
            tmpBox.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
            box.union(tmpBox);
          }
        }
      });

      const rawSize = new THREE.Vector3();
      box.getSize(rawSize);

      const innerPivot = new THREE.Group();
      innerPivot.add(root);

      const isZLongest = rawSize.z > rawSize.x;
      let rotY = isZLongest ? Math.PI / 2 : 0;
      if (opts.flip180) rotY += Math.PI;
      innerPivot.rotation.y = rotY;
      innerPivot.updateMatrixWorld(true);

      const rotBox = new THREE.Box3();
      innerPivot.traverse((obj) => {
        if (!obj.visible) return;
        let p: THREE.Object3D | null = obj.parent;
        while (p) {
          if (!p.visible) return;
          p = p.parent;
        }
        if ((obj as THREE.Mesh).isMesh) {
          const mesh = obj as THREE.Mesh;
          if (mesh.geometry.boundingBox) {
            tmpBox.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
            rotBox.union(tmpBox);
          }
        }
      });

      const rotSize = new THREE.Vector3();
      const rotCenter = new THREE.Vector3();
      rotBox.getSize(rotSize);
      rotBox.getCenter(rotCenter);

      const scale = opts.targetLengthM / Math.max(0.01, rotSize.x);
      innerPivot.scale.setScalar(scale);

      innerPivot.position.set(
        -rotCenter.x * scale,
        RAIL_TOP_Y - 0.02 - rotBox.min.y * scale,
        -rotCenter.z * scale
      );

      tagInteractive(innerPivot, opts.defaultAction, opts.defaultLabel);
      wrapper.add(innerPivot);

      opts.onLoaded?.({
        wrapper,
        modelRoot: innerPivot,
        cutawayMaterials,
        namedNodes,
        boxSize: rotSize.clone().multiplyScalar(scale),
      });
    })
    .catch((err) => {
      console.error(`Failed to load GLB ${opts.url}:`, err);
    });
}

// =========================================================================
// TRAIN 1: 5-CAR MAINLINE STEAM EXPRESS (BR 01 118 + 4 HERITAGE COACHES, ~116m!)
// =========================================================================
export function buildRealSteamTrain(): TrainBuilderResult {
  const group = new THREE.Group();
  const cutawayMats: THREE.MeshStandardMaterial[] = [];

  // Lead Heavy Steam Locomotive + Tender (x: +1.2 to +24.8 -> center +13.0)
  mountNormalizedCar(group, {
    url: '/assets/models/steam_br01.glb',
    targetLengthM: 23.6,
    centerX: 13.0,
    flip180: false,
    hideNamePatterns: [/holzschiene/i, /schienestange/i, /schienverbindung/i, /booooooden/i, /boden/i],
    hideMaterialPatterns: [/^holzschiene$/i, /^eisen$/i, /^boden$/i],
    cutawayNamePatterns: [/haus/i],
    cutawayMaterialPatterns: [/^haus$/i],
    defaultAction: 'wheels',
    defaultLabel: 'BR 01 重型蒸汽机车与红轮连杆',
    onLoaded: (res) => cutawayMats.push(...res.cutawayMaterials),
  });

  // 4 Full-Length Dark-Green Heritage Passenger Coaches trailing behind the tender!
  const coachPitch = 23.25;
  for (let i = 0; i < 4; i++) {
    const cx = -10.8 - i * coachPitch;
    mountNormalizedCar(group, {
      url: '/assets/models/green_coach.glb',
      targetLengthM: 23.0,
      centerX: cx,
      flip180: false,
      cutawayNamePatterns: [/^Main Body/i, /^Ceiling/i, /^Roof/i],
      defaultAction: 'cabin',
      defaultLabel: `蒸汽列车第 ${i + 1} 节长途客车厢`,
      onLoaded: (res) => cutawayMats.push(...res.cutawayMaterials),
    });

    if (i < 2) {
      const cLight = new THREE.PointLight(0xffdfa0, 3.8, 16, 1.4);
      cLight.position.set(cx, 3.0, 0);
      group.add(cLight);
    }
  }

  // Real Photographic Blazing Anthracite Coal Firebox mounted inside BR 01's cab (x = +10.15)
  const coalPhoto = loadPhotoMap('coal_fire.jpg', 1, 1);
  const coalBedMat = new THREE.MeshStandardMaterial({
    map: coalPhoto,
    emissiveMap: coalPhoto,
    emissive: 0xff7a22,
    emissiveIntensity: 3.5,
    roughness: 0.7,
  });

  const fireboxGroup = new THREE.Group();
  fireboxGroup.position.set(10.15, 2.25, 0);
  group.add(fireboxGroup);

  const fireBed = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.56, 0.92), coalBedMat);
  tagInteractive(fireBed, 'stoke', '往炉膛加煤');
  fireboxGroup.add(fireBed);

  const fireLight = new THREE.PointLight(0xff6a14, 10, 8, 1.4);
  fireLight.position.set(-0.55, 0.2, 0);
  fireboxGroup.add(fireLight);

  const headSpot = new THREE.SpotLight(0xffd788, 14, 52, Math.PI / 6, 0.5, 1.1);
  headSpot.position.set(24.7, 2.1, 0);
  headSpot.target.position.set(42, 0.2, 0);
  group.add(headSpot, headSpot.target);

  const invisibleMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
  const stackZone = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 1.8, 8), invisibleMat);
  stackZone.position.set(21.3, 4.4, 0);
  tagInteractive(stackZone, 'vent', '烟囱与汽缸释放高压蒸汽');
  const cabZone = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.4, 2.8), invisibleMat);
  cabZone.position.set(10.1, 2.8, 0);
  tagInteractive(cabZone, 'firebox', '打开火膛看红炭燃烧');
  const coalZone = new THREE.Mesh(new THREE.BoxGeometry(5.5, 1.6, 2.4), invisibleMat);
  coalZone.position.set(5.0, 3.2, 0);
  tagInteractive(coalZone, 'stoke', '点击煤水车给炉膛添煤');
  group.add(stackZone, cabZone, coalZone);

  const hotspots: HotspotDefinition[] = [
    {
      id: 'steam-vent',
      trainId: 'steam',
      label: '烟囱与汽缸放蒸汽',
      description: '从烟囱和汽缸排水阀喷出白色高压蒸汽',
      localPosition: [21.3, 4.55, 0],
      actionKey: 'vent',
    },
    {
      id: 'steam-whistle',
      trainId: 'steam',
      label: '黄铜蒸汽汽笛',
      description: '拉响蒸汽机车汽笛鸣笛',
      localPosition: [17.0, 4.35, 0],
      actionKey: 'whistle',
    },
    {
      id: 'steam-wheels',
      trainId: 'steam',
      label: '红轮辐大动轮与连杆',
      description: '观察三对红轮辐大动轮与工字钢轨接触',
      localPosition: [16.9, 1.05, -1.25],
      actionKey: 'wheels',
    },
    {
      id: 'steam-firebox',
      trainId: 'steam',
      label: '驾驶室烧煤火膛',
      description: '透视驾驶室看红炭燃烧',
      localPosition: [10.1, 2.55, -1.1],
      actionKey: 'firebox',
    },
    {
      id: 'steam-cabin',
      trainId: 'steam',
      label: '复古长途客车厢',
      description: '透视查看 4 节客车厢内部座椅',
      localPosition: [-10.8, 2.55, -1.35],
      actionKey: 'cabin',
    },
  ];

  let steamVentTimer = 0;
  let chuffDistAccum = 0;
  let idleSmokeTimer = 0;
  let emberTimer = 0;

  const triggerActionEffect = (
    action: string,
    { particles, audio }: { particles: ParticleSystem; audio: TrainAudioEngine }
  ) => {
    if (action === 'whistle') {
      audio.playWhistle('steam');
      for (let i = 0; i < 16; i++) {
        particles.spawnSteam(
          new THREE.Vector3(17.0, 4.3, 0),
          new THREE.Vector3((Math.random() - 0.5) * 0.4, 2.8 + Math.random() * 1.5, (Math.random() - 0.5) * 0.4),
          { startScale: 0.2, endScale: 1.35, maxAge: 1.35, opacity: 0.78 }
        );
      }
    } else if (action === 'vent') {
      steamVentTimer = 1.35;
      audio.playSteamVent();
    } else if (action === 'stoke') {
      audio.playCoalStoke();
      for (let i = 0; i < 18; i++) {
        particles.spawnEmber(
          new THREE.Vector3(10.1, 2.35, (Math.random() - 0.5) * 0.5),
          new THREE.Vector3(-0.3, 0.8 + Math.random() * 1.2, (Math.random() - 0.5) * 0.6)
        );
      }
    }
  };

  const update = (ctx: TrainUpdateContext) => {
    const { dt, timeS, speedMs, state, particles, audio } = ctx;

    if (speedMs > 0.25) {
      chuffDistAccum += speedMs * dt;
      if (chuffDistAccum >= 1.55) {
        chuffDistAccum -= 1.55;
        audio.playSteamChuff(0.65 + state.coalLevel * 0.35);
        for (let i = 0; i < 4; i++) {
          particles.spawnSteam(
            new THREE.Vector3(21.3, 4.65, 0),
            new THREE.Vector3((Math.random() - 0.5) * 0.6, 2.8 + Math.random() * 1.4, (Math.random() - 0.5) * 0.5),
            {
              startScale: 0.36,
              endScale: 2.8,
              maxAge: 2.4,
              opacity: 0.75,
              tint: state.coalLevel > 0.7 ? 0xd4dae2 : 0xf4f7fa,
            }
          );
        }
      }
    } else {
      idleSmokeTimer += dt;
      if (idleSmokeTimer > 0.22) {
        idleSmokeTimer = 0;
        particles.spawnSteam(
          new THREE.Vector3(21.3, 4.65, 0),
          new THREE.Vector3((Math.random() - 0.5) * 0.25, 1.25 + state.coalLevel * 0.4, (Math.random() - 0.5) * 0.25),
          { startScale: 0.26, endScale: 1.65, maxAge: 2.4, opacity: 0.48, tint: 0xcbd2da }
        );
      }
    }

    if (state.steamVenting || steamVentTimer > 0) {
      if (steamVentTimer > 0) steamVentTimer = Math.max(0, steamVentTimer - dt);
      for (const sign of [1, -1] as const) {
        if (Math.random() < 0.85) {
          particles.spawnSteam(
            new THREE.Vector3(20.8, 0.75, sign * 1.35),
            new THREE.Vector3(-1.4 - Math.random(), -0.25, sign * (3.2 + Math.random() * 1.4)),
            { startScale: 0.24, endScale: 1.65, maxAge: 1.0, opacity: 0.7 }
          );
        }
      }
    }

    const flicker = 0.85 + Math.sin(timeS * 17) * 0.09 + Math.cos(timeS * 29) * 0.06;
    coalBedMat.emissiveIntensity = (1.8 + state.coalLevel * 2.4) * flicker;
    fireLight.intensity = state.fireboxOpen ? 10.5 * flicker * (0.65 + state.coalLevel * 0.6) : 2.2;
    fireboxGroup.visible = state.fireboxOpen || state.cutawayMode;

    if (state.fireboxOpen) {
      emberTimer += dt;
      if (emberTimer > 0.1) {
        emberTimer = 0;
        particles.spawnEmber(
          new THREE.Vector3(10.1, 2.35, (Math.random() - 0.5) * 0.4),
          new THREE.Vector3(-0.35, 0.65 + Math.random() * 0.8, (Math.random() - 0.5) * 0.35)
        );
      }
    }

    const cabOp = state.cutawayMode ? 0.16 : 1.0;
    for (const m of cutawayMats) {
      m.opacity = THREE.MathUtils.lerp(m.opacity, cabOp, Math.min(1, dt * 8));
      m.depthWrite = m.opacity > 0.85;
    }

    headSpot.intensity = state.headlightsOn ? 14 : 0;
  };

  const dispose = () => {
    coalPhoto.dispose();
  };

  return { group, hotspots, triggerActionEffect, update, dispose };
}

// =========================================================================
// TRAIN 2: 6-CAR CHINESE GREEN EXPRESS (DF4D-0004 + 5 DARK-GREEN COACHES, ~138m!)
// =========================================================================
export function buildRealGreenTrain(): TrainBuilderResult {
  const group = new THREE.Group();
  const cutawayMats: THREE.MeshStandardMaterial[] = [];

  // Lead China DF4D-0004 Diesel Locomotive (enhanced with scanned metal PBR & dark steel bogies!)
  mountNormalizedCar(group, {
    url: '/assets/models/df4d_loco.glb',
    targetLengthM: 21.1,
    centerX: 13.5,
    flip180: false,
    enhanceDF4DPBR: true,
    hideNamePatterns: [/skp_camera/i],
    defaultAction: 'engine',
    defaultLabel: '中国东风 DF4D-0004 柴油内燃机车',
  });

  // 5 Full-Length Dark-Green Passenger Coaches with Real Sculpted Interior Seats & Tables!
  const coachPitch = 23.25;
  for (let i = 0; i < 5; i++) {
    const cx = -9.0 - i * coachPitch;
    mountNormalizedCar(group, {
      url: '/assets/models/green_coach.glb',
      targetLengthM: 23.0,
      centerX: cx,
      flip180: false,
      cutawayNamePatterns: [/^Main Body/i, /^Ceiling/i, /^Roof/i],
      defaultAction: 'cabin',
      defaultLabel: `第 ${i + 1} 节绿皮硬座客车厢`,
      onLoaded: (res) => cutawayMats.push(...res.cutawayMaterials),
    });

    if (i < 3) {
      const cLight = new THREE.PointLight(0xffe2a8, 4.2, 16, 1.4);
      cLight.position.set(cx, 3.0, 0);
      group.add(cLight);
    }
  }

  const headSpot = new THREE.SpotLight(0xffe9b5, 15, 56, Math.PI / 6, 0.5, 1.1);
  headSpot.position.set(24.1, 2.4, 0);
  headSpot.target.position.set(42, 0.2, 0);
  group.add(headSpot, headSpot.target);

  const hotspots: HotspotDefinition[] = [
    {
      id: 'green-whistle',
      trainId: 'green',
      label: '东风双音风笛',
      description: '拉响经典东风 4D 空气风笛',
      localPosition: [21.8, 4.55, 0],
      actionKey: 'whistle',
    },
    {
      id: 'green-cab',
      trainId: 'green',
      label: '东风 4D 驾驶室',
      description: '近距离观察东风 4D 司机室与车头',
      localPosition: [22.8, 3.1, -0.9],
      actionKey: 'cab',
    },
    {
      id: 'green-wheels',
      trainId: 'green',
      label: '转向架与轮轨',
      description: '贴近钢轨观察三轴转向架与轮轨接触',
      localPosition: [18.0, 0.72, -1.25],
      actionKey: 'wheels',
    },
    {
      id: 'green-cabin',
      trainId: 'green',
      label: '透视 5 节绿皮客舱',
      description: '透视车体查看真实客舱座椅与桌面',
      localPosition: [-9.0, 2.55, -1.4],
      actionKey: 'cutaway',
    },
  ];

  let lastJointBucket = 0;
  let exhaustTimer = 0;

  const triggerActionEffect = (action: string, { audio }: { audio: TrainAudioEngine }) => {
    if (action === 'whistle') {
      audio.playWhistle('green');
    }
  };

  const update = (ctx: TrainUpdateContext) => {
    const { dt, speedMs, travelDistM, state, particles, audio } = ctx;

    const jointBucket = Math.floor(travelDistM / 25);
    if (jointBucket !== lastJointBucket) {
      lastJointBucket = jointBucket;
      if (speedMs > 1.2) audio.playRailJointClack();
    }

    exhaustTimer += dt;
    const interval = speedMs > 1 ? 0.09 : 0.26;
    if (exhaustTimer > interval) {
      exhaustTimer = 0;
      particles.spawnSteam(
        new THREE.Vector3(14.6, 4.75, 0),
        new THREE.Vector3(-0.3, 1.3 + (speedMs / 33) * 1.4, (Math.random() - 0.5) * 0.3),
        {
          startScale: 0.24,
          endScale: 1.55,
          maxAge: 1.55,
          opacity: speedMs > 1 ? 0.34 : 0.2,
          tint: 0x9aa2ab,
        }
      );
    }

    const targetOp = state.cutawayMode ? 0.14 : 1.0;
    for (const m of cutawayMats) {
      m.opacity = THREE.MathUtils.lerp(m.opacity, targetOp, Math.min(1, dt * 8));
      m.depthWrite = m.opacity > 0.85;
    }

    headSpot.intensity = state.headlightsOn ? 15 : 0;
  };

  const dispose = () => {};

  return { group, hotspots, triggerActionEffect, update, dispose };
}

// =========================================================================
// TRAIN 3: 6-CAR DOUBLE-ENDED HIGH-SPEED ELECTRIC TRAINSET (~134m!)
//          Front Power Head + 4 High-Speed Coaches + Rear Tail Power Head!
// =========================================================================
export function buildRealHighSpeedTrain(): TrainBuilderResult {
  const group = new THREE.Group();
  const cutawayMats: THREE.MeshStandardMaterial[] = [];

  let pantoNode: THREE.Object3D | null = null;
  let pantoBaseScaleY = 1;
  const doorNodes: Array<{ node: THREE.Object3D; restZ: number }> = [];
  let wiperNode: THREE.Object3D | null = null;
  let wiperRestRotZ = 0;

  // Car 1: Front Aerodynamic Power Head Car (center +13.0 -> nose at +22.8m)
  mountNormalizedCar(group, {
    url: '/assets/models/hs_head.glb',
    targetLengthM: 19.6,
    centerX: 13.0,
    flip180: true,
    cutawayNamePatterns: [/^Main Body/i, /^Roof Bits/i],
    defaultAction: 'cab',
    defaultLabel: '高速动车组前流线车头与驾驶室',
    onLoaded: (res) => {
      cutawayMats.push(...res.cutawayMaterials);
      const pNode = res.namedNodes.get('Pantograph_33');
      if (pNode) {
        pantoNode = pNode;
        pantoBaseScaleY = pNode.scale.y || 1;
      }
      for (const dName of ['Front Doors_13', 'Front Doors.001_26']) {
        const dn = res.namedNodes.get(dName);
        if (dn) doorNodes.push({ node: dn, restZ: dn.position.z });
      }
      const wNode = res.namedNodes.get('Windscreen Wipers_18');
      if (wNode) {
        wiperNode = wNode;
        wiperRestRotZ = wNode.rotation.z;
      }
    },
  });

  // Cars 2–5: 4 Matching White+Crimson High-Speed Passenger Coaches with Real Red Sculpted Seats!
  const coachPitch = 23.25;
  for (let i = 0; i < 4; i++) {
    const cx = -8.6 - i * coachPitch;
    mountNormalizedCar(group, {
      url: '/assets/models/hs_coach.glb',
      targetLengthM: 23.0,
      centerX: cx,
      flip180: false,
      cutawayNamePatterns: [/^Main Body/i, /^Ceiling/i],
      defaultAction: 'cabin',
      defaultLabel: `第 ${i + 2} 节高速客舱车厢`,
      onLoaded: (res) => cutawayMats.push(...res.cutawayMaterials),
    });

    if (i < 3) {
      const hsLight = new THREE.PointLight(0xfff6e5, 4.4, 16, 1.4);
      hsLight.position.set(cx, 3.0, 0);
      group.add(hsLight);
    }
  }

  // Car 6: Rear Mirrored Tail Aerodynamic Power Head (facing -X!)
  mountNormalizedCar(group, {
    url: '/assets/models/hs_head.glb',
    targetLengthM: 19.6,
    centerX: -8.6 - 3 * coachPitch - 21.6,
    flip180: false,
    cutawayNamePatterns: [/^Main Body/i, /^Roof Bits/i],
    defaultAction: 'cabin',
    defaultLabel: '高速动车组尾车动力头',
    onLoaded: (res) => cutawayMats.push(...res.cutawayMaterials),
  });

  const hsHeadSpot = new THREE.SpotLight(0xf0f8ff, 16, 68, Math.PI / 6, 0.45, 1.0);
  hsHeadSpot.position.set(22.8, 1.9, 0);
  hsHeadSpot.target.position.set(44, 0.2, 0);
  group.add(hsHeadSpot, hsHeadSpot.target);

  // 27.5kV Overhead Grid Power Contact Energy Flow Orbs above Front Head's Pantograph (x = +8.1)
  const pantoWorldX = 8.1;
  const energyMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.92 });
  const energyOrbs: THREE.Mesh[] = [];
  for (let i = 0; i < 8; i++) {
    const orb = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 10), energyMat);
    orb.visible = false;
    group.add(orb);
    energyOrbs.push(orb);
  }

  const collectorContactMat = new THREE.MeshStandardMaterial({ color: 0x262b31, metalness: 0.85, roughness: 0.25 });
  const contactBridge = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.032, 1.38), collectorContactMat);
  contactBridge.position.set(pantoWorldX, CATENARY_WIRE_Y - 0.025, 0);
  group.add(contactBridge);

  const hotspots: HotspotDefinition[] = [
    {
      id: 'fuxing-pantograph',
      trainId: 'fuxing',
      label: '受电弓与 27.5kV 电网',
      description: '升降车顶受电弓，与头顶高压接触网取电',
      localPosition: [pantoWorldX, 5.15, 0],
      actionKey: 'pantograph',
    },
    {
      id: 'fuxing-cab',
      trainId: 'fuxing',
      label: '高速驾驶舱',
      description: '观察流线型车头驾驶室与雨刷',
      localPosition: [20.9, 2.75, -0.8],
      actionKey: 'cab',
    },
    {
      id: 'fuxing-wheels',
      trainId: 'fuxing',
      label: '高速转向架与轮轨',
      description: '贴近钢轨观察转向架弹簧与轮轨接触',
      localPosition: [17.5, 0.7, -1.3],
      actionKey: 'wheels',
    },
    {
      id: 'fuxing-cabin',
      trainId: 'fuxing',
      label: '透视 6 节编组客舱',
      description: '透视车体查看多节客舱真实座椅与桌面',
      localPosition: [-8.6, 2.55, -1.4],
      actionKey: 'cutaway',
    },
  ];

  let pantoAnim = 1;
  let doorAnim = 0;
  let sparkTimer = 0;
  let prevGridPowered = true;

  const triggerActionEffect = (
    action: string,
    { particles, audio }: { particles: ParticleSystem; audio: TrainAudioEngine }
  ) => {
    if (action === 'whistle') {
      audio.playWhistle('fuxing');
    } else if (action === 'pantograph') {
      audio.playElectricArc();
      particles.spawnElectricSpark(
        new THREE.Vector3(pantoWorldX, CATENARY_WIRE_Y, 0),
        new THREE.Vector3(0, 0.2, 0),
        0.55
      );
    }
  };

  const update = (ctx: TrainUpdateContext) => {
    const { dt, timeS, speedMs, state, particles, audio, contactWireZ } = ctx;

    pantoAnim = THREE.MathUtils.lerp(pantoAnim, state.pantographUp ? 1 : 0, Math.min(1, dt * 4));
    if (pantoNode) {
      pantoNode.scale.y = pantoBaseScaleY * THREE.MathUtils.lerp(0.28, 1.25, pantoAnim);
    }
    contactBridge.position.y = THREE.MathUtils.lerp(4.25, CATENARY_WIRE_Y - 0.025, pantoAnim);
    contactBridge.visible = pantoAnim > 0.15;

    const isContacted = pantoAnim > 0.92 && state.pantographUp;
    if (isContacted !== prevGridPowered) {
      prevGridPowered = isContacted;
      audio.playElectricArc();
      particles.spawnElectricSpark(
        new THREE.Vector3(pantoWorldX, CATENARY_WIRE_Y, contactWireZ),
        new THREE.Vector3(-speedMs * 0.08, 0.25, 0),
        0.55
      );
    }

    if (isContacted) {
      const flowSpeed = 0.9 + (speedMs / 97) * 1.4;
      energyOrbs.forEach((orb, idx) => {
        orb.visible = true;
        const phase = (timeS * flowSpeed + idx / energyOrbs.length) % 1;
        orb.position.set(
          THREE.MathUtils.lerp(pantoWorldX, pantoWorldX + 2.2, phase),
          THREE.MathUtils.lerp(CATENARY_WIRE_Y, 3.85, phase),
          THREE.MathUtils.lerp(contactWireZ * 0.5, 0, phase)
        );
      });

      if (speedMs > 12) {
        sparkTimer += dt;
        const rate = 0.14 / Math.max(0.4, speedMs / 80);
        if (sparkTimer > rate && Math.random() < 0.55) {
          sparkTimer = 0;
          particles.spawnElectricSpark(
            new THREE.Vector3(pantoWorldX, CATENARY_WIRE_Y, contactWireZ),
            new THREE.Vector3(-2.5, (Math.random() - 0.3) * 0.8, (Math.random() - 0.5) * 0.6),
            0.28
          );
        }
      }
    } else {
      energyOrbs.forEach((orb) => {
        orb.visible = false;
      });
    }

    doorAnim = THREE.MathUtils.lerp(doorAnim, state.doorsOpen ? 1 : 0, Math.min(1, dt * 6));
    for (const d of doorNodes) {
      d.node.position.z = d.restZ + doorAnim * 0.35;
    }

    if (wiperNode) {
      wiperNode.rotation.z =
        state.wipersActive || speedMs > 5
          ? wiperRestRotZ + Math.sin(timeS * 4.5) * 0.22
          : wiperRestRotZ;
    }

    const targetOp = state.cutawayMode ? 0.14 : 1.0;
    for (const m of cutawayMats) {
      m.opacity = THREE.MathUtils.lerp(m.opacity, targetOp, Math.min(1, dt * 8));
      m.depthWrite = m.opacity > 0.85;
    }

    hsHeadSpot.intensity = state.headlightsOn ? 16 : 0;
  };

  const dispose = () => {};

  return { group, hotspots, triggerActionEffect, update, dispose };
}
