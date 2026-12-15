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
import { createLedDisplayTexture, createPressureGaugeTexture } from './textures';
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
  cutawayAllOpaque?: boolean;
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
      const df4dEnhancedMap = new Map<THREE.Material, THREE.MeshStandardMaterial>();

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

            const stdMat = m as THREE.MeshStandardMaterial;
            const matMatches = opts.cutawayMaterialPatterns?.some((re) => re.test(m.name || '')) ?? false;
            const shouldCutaway =
              (isCutaway || matMatches || Boolean(opts.cutawayAllOpaque)) && stdMat.isMeshStandardMaterial;

            // Upgrade DF4D SketchUp flat materials with real metallic normal/roughness & dark gunmetal bogies
            if (opts.enhanceDF4DPBR && df4dMetalPBR && stdMat.isMeshStandardMaterial) {
              let upgraded = df4dEnhancedMap.get(m);
              if (!upgraded) {
                const sm = stdMat.clone();
                const col = sm.color;
                const isGlass = sm.name === 'PaletteMaterial002' || sm.transparent;
                if (isGlass) {
                  sm.transparent = true;
                  sm.opacity = 0.24;
                  sm.roughness = 0.08;
                  sm.metalness = 0.15;
                } else {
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
                  if (shouldCutaway) {
                    sm.transparent = true;
                    sm.opacity = 1.0;
                    cutawayMaterials.push(sm);
                  }
                }
                df4dEnhancedMap.set(m, sm);
                upgraded = sm;
              }
              return upgraded;
            }

            if (shouldCutaway) {
              let cloned = cutawayMatMap.get(m);
              if (!cloned) {
                cloned = stdMat.clone();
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
// SHARED REALISTIC HARDWARE OVERLAYS:
// 1. Visible Luminous Headlight Lenses + Additive Forward Beam Cones
// 2. Articulated Platform-Side Sliding / Bi-Fold Boarding Doors + Steps
// =========================================================================
interface HeadlightRig {
  update: (on: boolean) => void;
}

function createVisibleHeadlightRig(
  parent: THREE.Group,
  colorHex: number,
  lamps: Array<{ x: number; y: number; z: number; radius: number; hasCone?: boolean }>,
  spotPos: [number, number, number],
  spotTarget: [number, number, number]
): HeadlightRig {
  const spot = new THREE.SpotLight(colorHex, 24, 72, Math.PI / 5.5, 0.45, 1.0);
  spot.position.set(...spotPos);
  spot.target.position.set(...spotTarget);
  parent.add(spot, spot.target);

  const lensMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: colorHex,
    emissiveIntensity: 3.6,
    roughness: 0.1,
    metalness: 0.1,
  });

  const coneMat = new THREE.MeshBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 0.16,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const coneGeo = new THREE.ConeGeometry(1.55, 14.0, 20, 1, true);
  coneGeo.rotateZ(Math.PI / 2); // Tip at +X? Wait: Cone apex is +Y, rotateZ(PI/2) puts apex at -X, base at +X!
  coneGeo.translate(7.0, 0, 0);

  const visualMeshes: THREE.Object3D[] = [];
  for (const lamp of lamps) {
    const lens = new THREE.Mesh(new THREE.SphereGeometry(lamp.radius, 12, 12), lensMat);
    lens.scale.set(0.35, 1, 1);
    lens.position.set(lamp.x, lamp.y, lamp.z);
    tagInteractive(lens, 'headlight', '开关车头大灯');
    parent.add(lens);
    visualMeshes.push(lens);

    if (lamp.hasCone) {
      const cone = new THREE.Mesh(coneGeo, coneMat);
      cone.position.set(lamp.x + 0.04, lamp.y, lamp.z);
      parent.add(cone);
      visualMeshes.push(cone);
    }
  }

  return {
    update: (on: boolean) => {
      spot.intensity = on ? 24 : 0;
      lensMat.emissiveIntensity = on ? 3.8 : 0.0;
      lensMat.color.setHex(on ? 0xffffff : 0x333842);
      coneMat.opacity = on ? 0.17 : 0;
      for (const m of visualMeshes) {
        if (m instanceof THREE.Mesh && m.geometry === coneGeo) {
          m.visible = on;
        }
      }
    },
  };
}

interface BoardingDoorRig {
  update: (openFraction: number) => void;
}

function createCoachBoardingDoors(
  parent: THREE.Group,
  style: 'plug' | 'hinged',
  doorSpots: Array<{ x: number; z: number }>,
  bodyHex: number,
  stripeHex: number
): BoardingDoorRig {
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x20262e, metalness: 0.72, roughness: 0.32 });
  const leafMat = new THREE.MeshStandardMaterial({ color: bodyHex, metalness: 0.35, roughness: 0.35 });
  const stripeMat = new THREE.MeshStandardMaterial({ color: stripeHex, metalness: 0.2, roughness: 0.4 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x162434,
    metalness: 0.55,
    roughness: 0.12,
    transparent: true,
    opacity: 0.72,
  });
  const stepMat = new THREE.MeshStandardMaterial({ color: 0xcbd2da, metalness: 0.78, roughness: 0.28 });
  const warnStepMat = new THREE.MeshStandardMaterial({ color: 0xeab308, roughness: 0.5 });
  const indicatorMat = new THREE.MeshStandardMaterial({
    color: 0x22c55e,
    emissive: 0x22c55e,
    emissiveIntensity: 1.8,
  });
  const voidMat = new THREE.MeshStandardMaterial({
    color: 0x3b2a18,
    emissive: 0xffcf82,
    emissiveIntensity: 0.92,
    roughness: 0.85,
  });

  const entries: Array<{
    style: 'plug' | 'hinged';
    leftPivot: THREE.Group;
    rightPivot: THREE.Group;
    stepPlate: THREE.Mesh;
  }> = [];

  for (const spot of doorSpots) {
    const g = new THREE.Group();
    g.position.set(spot.x, 1.38, spot.z);
    parent.add(g);

    // Warm illuminated vestibule entrance recess proud of carriage wall so opening the door reveals a bright lit entry!
    const recess = new THREE.Mesh(new THREE.BoxGeometry(1.16, 1.98, 0.025), voidMat);
    recess.position.set(0, 1.0, 0.015);
    g.add(recess);

    // Outer metallic doorway surround frame
    const header = new THREE.Mesh(new THREE.BoxGeometry(1.34, 0.12, 0.09), frameMat);
    header.position.set(0, 2.05, -0.02);
    const leftPost = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.04, 0.07), frameMat);
    leftPost.position.set(-0.62, 1.02, -0.015);
    const rightPost = leftPost.clone();
    rightPost.position.x = 0.62;
    const led = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.06, 0.04), indicatorMat);
    led.position.set(0, 2.05, -0.065);
    g.add(header, leftPost, rightPost, led);

    // Sliding / hinged leaves
    const buildLeaf = (dir: -1 | 1) => {
      const pivot = new THREE.Group();
      pivot.position.set(dir * 0.55, 0, -0.025);
      const panel = new THREE.Mesh(new THREE.BoxGeometry(0.55, 1.96, 0.045), leafMat);
      panel.position.set(-dir * 0.275, 0.99, 0);
      const band = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.16, 0.052), stripeMat);
      band.position.set(-dir * 0.275, 0.72, 0);
      const win = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.64, 0.056), glassMat);
      win.position.set(-dir * 0.275, 1.42, 0);
      tagInteractive(panel, 'door', '开关乘客上下车车门');
      pivot.add(panel, band, win);
      g.add(pivot);
      return pivot;
    };

    const leftPivot = buildLeaf(-1);
    const rightPivot = buildLeaf(1);

    // Retractable gap-bridging footboard step aligned cleanly onto Platform 1 coping (-Z)
    const stepPlate = new THREE.Mesh(new THREE.BoxGeometry(1.22, 0.05, 0.36), stepMat);
    stepPlate.position.set(0, -0.02, -0.14);
    const yellowEdge = new THREE.Mesh(new THREE.BoxGeometry(1.22, 0.055, 0.06), warnStepMat);
    yellowEdge.position.set(0, 0, -0.16);
    stepPlate.add(yellowEdge);
    g.add(stepPlate);

    entries.push({ style, leftPivot, rightPivot, stepPlate });
  }

  return {
    update: (openFraction: number) => {
      const open = Math.max(0, Math.min(1, openFraction));
      indicatorMat.color.setHex(open > 0.35 ? 0x22c55e : 0xef4444);
      indicatorMat.emissive.setHex(open > 0.35 ? 0x22c55e : 0xef4444);

      for (const e of entries) {
        if (e.style === 'plug') {
          // Electric plug doors slide smoothly outward (-0.08m along Z) and part horizontally (±0.54m)
          e.leftPivot.position.x = -0.55 - open * 0.54;
          e.rightPivot.position.x = 0.55 + open * 0.54;
          e.leftPivot.position.z = -0.025 - open * 0.075;
          e.rightPivot.position.z = -0.025 - open * 0.075;
        } else {
          // Classic hinged coach doors swing outward 84 degrees over the platform!
          e.leftPivot.rotation.y = open * 1.46;
          e.rightPivot.rotation.y = -open * 1.46;
        }
        e.stepPlate.position.z = -0.04 - open * 0.28;
      }
    },
  };
}

// =========================================================================
// TRAIN 1: 5-CAR MAINLINE STEAM EXPRESS (BR 01 118 + 4 HERITAGE COACHES, ~116m)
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
    cutawayNamePatterns: [/haus/i, /kessel/i, /kohletender/i],
    cutawayMaterialPatterns: [/^haus$/i],
    defaultAction: 'wheels',
    defaultLabel: 'BR 01 重型蒸汽机车与红轮连杆',
    onLoaded: (res) => cutawayMats.push(...res.cutawayMaterials),
  });

  // 4 Full-Length Dark-Green Heritage Passenger Coaches trailing behind the tender
  const coachPitch = 23.25;
  for (let i = 0; i < 4; i++) {
    const cx = -10.8 - i * coachPitch;
    mountNormalizedCar(group, {
      url: '/assets/models/green_coach.glb',
      targetLengthM: 23.0,
      centerX: cx,
      flip180: false,
      cutawayNamePatterns: [/^(Main[_ ]Body|Ceiling|Roof|Partition|Toilet)/i],
      defaultAction: 'cabin',
      defaultLabel: `蒸汽列车第 ${i + 1} 节长途客车厢`,
      onLoaded: (res) => cutawayMats.push(...res.cutawayMaterials),
    });

    if (i < 2) {
      const cLight = new THREE.PointLight(0xffdfa0, 2.2, 16, 1.8);
      cLight.position.set(cx + 3.5, 3.3, 0);
      const cLight2 = new THREE.PointLight(0xffdfa0, 2.2, 16, 1.8);
      cLight2.position.set(cx - 4.5, 3.3, 0);
      group.add(cLight, cLight2);
    }
  }

  // Real Hinged Boarding Doors on Steam Coach 1 & Coach 2 facing Platform 1 (-Z)
  const doorRig = createCoachBoardingDoors(
    group,
    'hinged',
    [
      { x: -1.1, z: -1.43 },
      { x: -19.8, z: -1.43 },
      { x: -24.35, z: -1.43 },
    ],
    0x184229,
    0xd4b458
  );

  // Real Photographic Blazing Anthracite Coal Firebox + Cast-Iron Door + Brass Gauges at BR 01's Boiler Backhead (x = 12.1)
  const coalPhoto = loadPhotoMap('coal_fire.jpg', 1, 1);
  const coalBedMat = new THREE.MeshStandardMaterial({
    map: coalPhoto,
    emissiveMap: coalPhoto,
    emissive: 0xff7a22,
    emissiveIntensity: 3.6,
    roughness: 0.7,
  });

  const fireboxGroup = new THREE.Group();
  fireboxGroup.position.set(11.95, 2.52, 0);
  group.add(fireboxGroup);

  const backheadPlate = new THREE.Mesh(
    new THREE.BoxGeometry(0.16, 1.32, 1.48),
    new THREE.MeshStandardMaterial({ color: 0x202327, metalness: 0.78, roughness: 0.45 })
  );
  backheadPlate.position.set(0.18, 0.14, 0);
  fireboxGroup.add(backheadPlate);

  const fireBed = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.7), coalBedMat);
  tagInteractive(fireBed, 'stoke', '往炉膛加煤');
  fireboxGroup.add(fireBed);

  // Hinged cast-iron furnace door swinging open to reveal burning coal
  const doorPivot = new THREE.Group();
  doorPivot.position.set(-0.08, 0, -0.36);
  const ironDoor = new THREE.Mesh(
    new THREE.BoxGeometry(0.05, 0.45, 0.72),
    new THREE.MeshStandardMaterial({ color: 0x352e2b, metalness: 0.85, roughness: 0.38 })
  );
  ironDoor.position.z = 0.36;
  tagInteractive(ironDoor, 'firebox', '开关铁炉门看燃烧煤炭');
  doorPivot.add(ironDoor);
  fireboxGroup.add(doorPivot);

  // Brass Steam Pressure Gauges + Red Regulator Handle directly above firebox
  const gaugeTex = createPressureGaugeTexture();
  const gaugeMat = new THREE.MeshStandardMaterial({ map: gaugeTex, emissive: 0xfff0d0, emissiveMap: gaugeTex, emissiveIntensity: 0.35 });
  for (const gz of [-0.36, 0.36]) {
    const bezel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.12, 0.04, 16).rotateZ(Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0xb48332, metalness: 0.85, roughness: 0.25 })
    );
    bezel.position.set(0.06, 0.48, gz);
    const dial = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.105, 0.045, 16).rotateZ(Math.PI / 2), gaugeMat);
    dial.position.set(0.05, 0.48, gz);
    fireboxGroup.add(bezel, dial);
  }
  const regulator = new THREE.Mesh(
    new THREE.CylinderGeometry(0.02, 0.02, 0.38, 8),
    new THREE.MeshStandardMaterial({ color: 0xb91c1c, metalness: 0.4, roughness: 0.35 })
  );
  regulator.position.set(0.02, 0.46, 0);
  regulator.rotation.z = 0.35;
  fireboxGroup.add(regulator);

  const fireLight = new THREE.PointLight(0xff7218, 14, 8, 1.3);
  fireLight.position.set(-0.6, 0.25, 0);
  fireboxGroup.add(fireLight);

  // Visible Front Lanterns + Beam Cones
  const headlightRig = createVisibleHeadlightRig(
    group,
    0xffd584,
    [
      { x: 24.42, y: 1.54, z: -0.96, radius: 0.17, hasCone: true },
      { x: 24.42, y: 1.54, z: 0.96, radius: 0.17, hasCone: true },
      { x: 24.1, y: 3.85, z: 0, radius: 0.15, hasCone: false },
    ],
    [24.6, 2.2, 0],
    [44, 0.2, 0]
  );

  const invisibleMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false });
  const stackZone = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 1.8, 8), invisibleMat);
  stackZone.position.set(21.3, 4.4, 0);
  tagInteractive(stackZone, 'vent', '烟囱与汽缸释放高压蒸汽');
  const cabZone = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.4, 2.8), invisibleMat);
  cabZone.position.set(11.4, 2.8, 0);
  tagInteractive(cabZone, 'cab', '进入蒸汽机车驾驶室看炉膛');
  const coalZone = new THREE.Mesh(new THREE.BoxGeometry(5.5, 1.6, 2.4), invisibleMat);
  coalZone.position.set(5.5, 3.2, 0);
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
      label: '进入驾驶室看炉膛',
      description: '进入驾驶室查看红炭燃烧与压力表',
      localPosition: [11.4, 2.65, -1.1],
      actionKey: 'cab',
    },
    {
      id: 'steam-door',
      trainId: 'steam',
      label: '开关客车车门',
      description: '开关绿皮复古客车踏板折叠车门',
      localPosition: [-1.1, 2.4, -1.55],
      actionKey: 'door',
    },
  ];

  let steamVentTimer = 0;
  let chuffDistAccum = 0;
  let idleSmokeTimer = 0;
  let emberTimer = 0;
  let lastJointBucket = 0;
  let doorAnim = 1;
  let fireboxDoorAnim = 1;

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
          new THREE.Vector3(11.75, 2.5, (Math.random() - 0.5) * 0.5),
          new THREE.Vector3(-0.35, 0.8 + Math.random() * 1.2, (Math.random() - 0.5) * 0.6)
        );
      }
    }
  };

  const update = (ctx: TrainUpdateContext) => {
    const { dt, timeS, speedMs, travelDistM, state, particles, audio } = ctx;

    const jointBucket = Math.floor(travelDistM / 25);
    if (jointBucket !== lastJointBucket) {
      lastJointBucket = jointBucket;
      if (speedMs > 1.2) audio.playRailJointClack(speedMs / 20);
    }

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
    coalBedMat.emissiveIntensity = (1.8 + state.coalLevel * 2.8) * flicker;
    fireLight.intensity = state.fireboxOpen ? 14 * flicker * (0.65 + state.coalLevel * 0.6) : 1.5;

    fireboxDoorAnim = THREE.MathUtils.lerp(fireboxDoorAnim, state.fireboxOpen ? 1 : 0, Math.min(1, dt * 8));
    doorPivot.rotation.y = -fireboxDoorAnim * 1.85;

    if (state.fireboxOpen) {
      emberTimer += dt;
      if (emberTimer > 0.1) {
        emberTimer = 0;
        particles.spawnEmber(
          new THREE.Vector3(11.75, 2.5, (Math.random() - 0.5) * 0.4),
          new THREE.Vector3(-0.35, 0.65 + Math.random() * 0.8, (Math.random() - 0.5) * 0.35)
        );
      }
    }

    doorAnim = THREE.MathUtils.lerp(doorAnim, state.doorsOpen ? 1 : 0, Math.min(1, dt * 6));
    doorRig.update(doorAnim);
    headlightRig.update(state.headlightsOn);

    const cabOp = state.cutawayMode ? 0.1 : 1.0;
    for (const m of cutawayMats) {
      m.opacity = THREE.MathUtils.lerp(m.opacity, cabOp, Math.min(1, dt * 8));
      m.depthWrite = m.opacity > 0.85;
    }
  };

  const dispose = () => {
    coalPhoto.dispose();
    gaugeTex.dispose();
  };

  return { group, hotspots, triggerActionEffect, update, dispose };
}

// =========================================================================
// TRAIN 2: 6-CAR CHINESE GREEN EXPRESS (DF4D-0004 + 5 DARK-GREEN COACHES, ~138m)
// =========================================================================
export function buildRealGreenTrain(): TrainBuilderResult {
  const group = new THREE.Group();
  const cutawayMats: THREE.MeshStandardMaterial[] = [];

  // Lead China DF4D-0004 Diesel Locomotive (body fades on cutaway to expose V16 Engine & Cab!)
  mountNormalizedCar(group, {
    url: '/assets/models/df4d_loco.glb',
    targetLengthM: 21.1,
    centerX: 13.5,
    flip180: false,
    enhanceDF4DPBR: true,
    cutawayAllOpaque: true,
    hideNamePatterns: [/skp_camera/i],
    defaultAction: 'engine',
    defaultLabel: '中国东风 DF4D-0004 柴油内燃机车',
    onLoaded: (res) => cutawayMats.push(...res.cutawayMaterials),
  });

  // Interior DF4D Driver Control Desk + Twin Gauges + V16 Diesel Engine Block visible inside / on cutaway
  const df4dInterior = new THREE.Group();
  group.add(df4dInterior);

  const gaugeTex = createPressureGaugeTexture();
  const df4dCabLight = new THREE.PointLight(0xffe6b3, 2.4, 8, 1.6);
  df4dCabLight.position.set(22.3, 3.6, 0);
  df4dInterior.add(df4dCabLight);

  const deskGroup = new THREE.Group();
  deskGroup.position.set(22.92, 2.55, 0);
  const deskMat = new THREE.MeshStandardMaterial({ color: 0x36414d, metalness: 0.45, roughness: 0.55 });
  const deskBase = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.56, 2.2), deskMat);
  deskGroup.add(deskBase);

  const hubCol = new THREE.Mesh(
    new THREE.CylinderGeometry(0.028, 0.036, 0.24, 10),
    new THREE.MeshStandardMaterial({ color: 0x1e242b, metalness: 0.75, roughness: 0.35 })
  );
  hubCol.position.set(-0.22, 0.4, -0.52);
  hubCol.rotation.z = Math.PI / 2 - 0.45;
  const wheelRim = new THREE.Mesh(
    new THREE.TorusGeometry(0.16, 0.02, 10, 24).rotateY(Math.PI / 2),
    new THREE.MeshStandardMaterial({ color: 0x15181c, metalness: 0.7, roughness: 0.3 })
  );
  wheelRim.position.set(-0.32, 0.46, -0.52);
  wheelRim.rotation.z = -0.45;
  deskGroup.add(hubCol, wheelRim);

  const dialMat = new THREE.MeshStandardMaterial({
    map: gaugeTex,
    emissive: 0xffe4a0,
    emissiveMap: gaugeTex,
    emissiveIntensity: 0.25,
  });
  for (const gz of [-0.66, -0.36, 0.35]) {
    const bezel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.088, 0.088, 0.04, 16).rotateZ(Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: 0x1f242c, metalness: 0.7, roughness: 0.4 })
    );
    bezel.position.set(-0.14, 0.36, gz);
    const gMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.045, 16).rotateZ(Math.PI / 2), dialMat);
    gMesh.position.set(-0.15, 0.36, gz);
    deskGroup.add(bezel, gMesh);
  }
  df4dInterior.add(deskGroup);

  // V16 Diesel Engine + Alternator Block in center engine bay (x = 11.5..16.5)
  const engineBlock = new THREE.Group();
  engineBlock.position.set(13.8, 2.2, 0);
  const blkMat = new THREE.MeshStandardMaterial({ color: 0x4b5563, metalness: 0.82, roughness: 0.32 });
  const valveMat = new THREE.MeshStandardMaterial({ color: 0xd97706, metalness: 0.7, roughness: 0.3 });
  const blockCore = new THREE.Mesh(new THREE.BoxGeometry(4.6, 1.35, 1.4), blkMat);
  engineBlock.add(blockCore);
  for (let c = 0; c < 8; c++) {
    const cx = -1.7 + c * 0.48;
    for (const cz of [-0.42, 0.42]) {
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.32, 0.42), valveMat);
      head.position.set(cx, 0.78, cz);
      head.rotation.x = cz > 0 ? 0.38 : -0.38;
      engineBlock.add(head);
    }
  }
  df4dInterior.add(engineBlock);

  // 5 Full-Length Dark-Green Passenger Coaches with Real Sculpted Interior Seats & Tables
  const coachPitch = 23.25;
  for (let i = 0; i < 5; i++) {
    const cx = -9.0 - i * coachPitch;
    mountNormalizedCar(group, {
      url: '/assets/models/green_coach.glb',
      targetLengthM: 23.0,
      centerX: cx,
      flip180: false,
      cutawayNamePatterns: [/^(Main[_ ]Body|Ceiling|Roof|Partition|Toilet)/i],
      defaultAction: 'cabin',
      defaultLabel: `第 ${i + 1} 节绿皮硬座客车厢`,
      onLoaded: (res) => cutawayMats.push(...res.cutawayMaterials),
    });

    if (i < 3) {
      const cLightA = new THREE.PointLight(0xffe2a8, 2.2, 16, 1.8);
      cLightA.position.set(cx + 4.0, 3.3, 0);
      const cLightB = new THREE.PointLight(0xffe2a8, 2.2, 16, 1.8);
      cLightB.position.set(cx - 4.0, 3.3, 0);
      group.add(cLightA, cLightB);
    }
  }

  // Real Articulated Hinged Boarding Doors on Green Coach 1 & Coach 2 (facing Platform 1 -Z)
  const doorRig = createCoachBoardingDoors(
    group,
    'hinged',
    [
      { x: 0.7, z: -1.43 },
      { x: -18.0, z: -1.43 },
      { x: -22.55, z: -1.43 },
    ],
    0x164a2c,
    0xe0bd4a
  );

  // Visible DF4D Roof + Nose Headlights + Beam Cones
  const headlightRig = createVisibleHeadlightRig(
    group,
    0xffe9b5,
    [
      { x: 23.58, y: 4.18, z: 0, radius: 0.19, hasCone: true },
      { x: 23.98, y: 2.04, z: -0.92, radius: 0.11, hasCone: false },
      { x: 23.98, y: 2.04, z: -1.16, radius: 0.11, hasCone: false },
      { x: 23.98, y: 2.04, z: 0.92, radius: 0.11, hasCone: false },
      { x: 23.98, y: 2.04, z: 1.16, radius: 0.11, hasCone: false },
    ],
    [24.1, 2.4, 0],
    [45, 0.2, 0]
  );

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
      label: '进入东风 4D 驾驶室',
      description: '进入司机室看操作台与前方铁轨视野',
      localPosition: [22.8, 3.2, -0.9],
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
      id: 'green-door',
      trainId: 'green',
      label: '开关绿皮车车门',
      description: '打开折页车门与踏板上下乘客',
      localPosition: [0.7, 2.35, -1.55],
      actionKey: 'door',
    },
    {
      id: 'green-cabin',
      trainId: 'green',
      label: '进入绿皮客舱',
      description: '走入车厢走廊看绿色硬座与茶桌',
      localPosition: [-4.5, 2.55, -1.4],
      actionKey: 'cabin',
    },
  ];

  let lastJointBucket = 0;
  let exhaustTimer = 0;
  let doorAnim = 1;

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
      if (speedMs > 1.2) audio.playRailJointClack(speedMs / 24);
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

    doorAnim = THREE.MathUtils.lerp(doorAnim, state.doorsOpen ? 1 : 0, Math.min(1, dt * 6));
    doorRig.update(doorAnim);
    headlightRig.update(state.headlightsOn);

    const targetOp = state.cutawayMode || state.engineHoodOpen ? 0.12 : 1.0;
    for (const m of cutawayMats) {
      m.opacity = THREE.MathUtils.lerp(m.opacity, targetOp, Math.min(1, dt * 8));
      m.depthWrite = m.opacity > 0.85;
    }
  };

  const dispose = () => {
    gaugeTex.dispose();
  };

  return { group, hotspots, triggerActionEffect, update, dispose };
}

// =========================================================================
// TRAIN 3: 6-CAR DOUBLE-ENDED HIGH-SPEED ELECTRIC TRAINSET (~134m)
// =========================================================================
export function buildRealHighSpeedTrain(): TrainBuilderResult {
  const group = new THREE.Group();
  const cutawayMats: THREE.MeshStandardMaterial[] = [];

  let pantoNode: THREE.Object3D | null = null;
  let pantoBaseScaleY = 1;
  const doorNodes: Array<{ node: THREE.Object3D; restX: number; stepDeltaX: number }> = [];
  let wiperNode: THREE.Object3D | null = null;
  let wiperRestRotZ = 0;

  // Car 1: Front Aerodynamic Power Head Car (center +13.0 -> nose at +22.8m)
  mountNormalizedCar(group, {
    url: '/assets/models/hs_head.glb',
    targetLengthM: 19.6,
    centerX: 13.0,
    flip180: true,
    cutawayNamePatterns: [/^(Main[_ ]Body|Roof[_ ]Bits|Partition|Interior[_ ]Walls)/i],
    defaultAction: 'cab',
    defaultLabel: '高速动车组前流线车头与驾驶室',
    onLoaded: (res) => {
      cutawayMats.push(...res.cutawayMaterials);
      const pNode = res.namedNodes.get('Pantograph_33');
      if (pNode) {
        pNode.scale.y = pNode.scale.y || 1;
        pantoNode = pNode;
        pantoBaseScaleY = pNode.scale.y;
      }
      const invScale = 1 / Math.max(0.05, res.modelRoot.scale.x);
      for (const dName of ['Front_Doors_13', 'Front_Doors001_26', 'Front Doors_13', 'Front Doors.001_26']) {
        const dn = res.namedNodes.get(dName);
        if (dn) {
          doorNodes.push({ node: dn, restX: dn.position.x, stepDeltaX: 0.45 * invScale });
        }
      }
      const wNode = res.namedNodes.get('Windscreen_Wipers_18') ?? res.namedNodes.get('Windscreen Wipers_18');
      if (wNode) {
        wiperNode = wNode;
        wiperRestRotZ = wNode.rotation.z;
      }
    },
  });

  // Illuminated HSR Digital Dual-Screen Cockpit Desk mounted cleanly inside Cockpit_21
  const cabConsole = new THREE.Group();
  cabConsole.position.set(21.25, 2.48, 0);
  const screenTex = createLedDisplayTexture(0);
  const consoleDesk = new THREE.Mesh(
    new THREE.BoxGeometry(0.38, 0.16, 1.38),
    new THREE.MeshStandardMaterial({ color: 0x222933, metalness: 0.45, roughness: 0.5 })
  );
  const mfdScreen = new THREE.Mesh(
    new THREE.PlaneGeometry(0.34, 0.14),
    new THREE.MeshBasicMaterial({ map: screenTex })
  );
  mfdScreen.position.set(-0.2, 0.08, -0.22);
  mfdScreen.rotation.y = -Math.PI / 2;
  mfdScreen.rotation.x = -0.35;
  const mfdScreen2 = mfdScreen.clone();
  mfdScreen2.position.z = 0.22;
  const throttleStick = new THREE.Mesh(
    new THREE.CylinderGeometry(0.018, 0.022, 0.14, 8),
    new THREE.MeshStandardMaterial({ color: 0xdc2626, roughness: 0.35 })
  );
  throttleStick.position.set(-0.08, 0.15, -0.52);
  const cabInteriorLight = new THREE.PointLight(0xeef6ff, 2.0, 6, 1.6);
  cabInteriorLight.position.set(-0.55, 0.45, 0);
  cabConsole.add(consoleDesk, mfdScreen, mfdScreen2, throttleStick, cabInteriorLight);
  group.add(cabConsole);

  // Cars 2–5: 4 Matching White+Crimson High-Speed Passenger Coaches with Real Red Sculpted Seats
  const coachPitch = 23.25;
  for (let i = 0; i < 4; i++) {
    const cx = -8.6 - i * coachPitch;
    mountNormalizedCar(group, {
      url: '/assets/models/hs_coach.glb',
      targetLengthM: 23.0,
      centerX: cx,
      flip180: false,
      cutawayNamePatterns: [/^(Main[_ ]Body|Ceiling|Partition|Rear[_ ]Lights)/i],
      defaultAction: 'cabin',
      defaultLabel: `第 ${i + 2} 节高速客舱车厢`,
      onLoaded: (res) => cutawayMats.push(...res.cutawayMaterials),
    });

    if (i < 3) {
      const hsLightA = new THREE.PointLight(0xfff6e5, 2.4, 16, 1.8);
      hsLightA.position.set(cx + 4.5, 3.25, 0);
      const hsLightB = new THREE.PointLight(0xfff6e5, 2.4, 16, 1.8);
      hsLightB.position.set(cx - 4.5, 3.25, 0);
      group.add(hsLightA, hsLightB);
    }
  }

  // Car 6: Rear Mirrored Tail Aerodynamic Power Head (facing -X!)
  mountNormalizedCar(group, {
    url: '/assets/models/hs_head.glb',
    targetLengthM: 19.6,
    centerX: -8.6 - 3 * coachPitch - 21.6,
    flip180: false,
    cutawayNamePatterns: [/^(Main[_ ]Body|Roof[_ ]Bits|Partition|Interior[_ ]Walls)/i],
    defaultAction: 'cabin',
    defaultLabel: '高速动车组尾车动力头',
    onLoaded: (res) => cutawayMats.push(...res.cutawayMaterials),
  });

  // Real Electric Sliding Plug Doors & Retractable Steps on HSR Coaches facing Platform 1 (-Z)
  const doorRig = createCoachBoardingDoors(
    group,
    'plug',
    [
      { x: 1.35, z: -1.43 },
      { x: -17.95, z: -1.43 },
      { x: -21.9, z: -1.43 },
    ],
    0xeff3f7,
    0xb91c24
  );

  // Visible Front High-Beam LED Projector Lenses + Light Cones on HSR Nose (x = 22.42)
  const headlightRig = createVisibleHeadlightRig(
    group,
    0xf4f9ff,
    [
      { x: 22.42, y: 2.0, z: -0.78, radius: 0.13, hasCone: true },
      { x: 22.42, y: 2.0, z: 0.78, radius: 0.13, hasCone: true },
      { x: 22.44, y: 2.0, z: -0.58, radius: 0.09, hasCone: false },
      { x: 22.44, y: 2.0, z: 0.58, radius: 0.09, hasCone: false },
    ],
    [22.8, 2.0, 0],
    [46, 0.2, 0]
  );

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
      label: '进入高速驾驶舱',
      description: '坐进驾驶舱查看数字双屏控制台与铁轨视野',
      localPosition: [21.0, 2.75, -0.8],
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
      id: 'fuxing-door',
      trainId: 'fuxing',
      label: '开关塞拉车门',
      description: '打开高速动车电控塞拉门与伸缩踏板',
      localPosition: [1.35, 2.35, -1.52],
      actionKey: 'door',
    },
    {
      id: 'fuxing-cabin',
      trainId: 'fuxing',
      label: '进入高铁客舱',
      description: '走入客舱内部查看红色动车座椅与小桌板',
      localPosition: [-8.6, 2.55, -1.4],
      actionKey: 'cabin',
    },
  ];

  let pantoAnim = 1;
  let doorAnim = 1;
  let sparkTimer = 0;
  let prevGridPowered = true;
  let lastJointBucket = 0;
  let lastSpeedDisplay = -1;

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
    const { dt, timeS, speedMs, travelDistM, state, particles, audio, contactWireZ } = ctx;

    const jointBucket = Math.floor(travelDistM / 50);
    if (jointBucket !== lastJointBucket) {
      lastJointBucket = jointBucket;
      if (speedMs > 4) audio.playRailJointClack(speedMs / 22);
    }

    const kmhRound = Math.round(state.actualSpeedKmh);
    if (Math.abs(kmhRound - lastSpeedDisplay) >= 4) {
      lastSpeedDisplay = kmhRound;
      const prevMap = (mfdScreen.material as THREE.MeshBasicMaterial).map;
      const nextMap = createLedDisplayTexture(kmhRound);
      (mfdScreen.material as THREE.MeshBasicMaterial).map = nextMap;
      (mfdScreen.material as THREE.MeshBasicMaterial).needsUpdate = true;
      (mfdScreen2.material as THREE.MeshBasicMaterial).map = nextMap;
      (mfdScreen2.material as THREE.MeshBasicMaterial).needsUpdate = true;
      prevMap?.dispose();
    }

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
      d.node.position.x = d.restX + doorAnim * d.stepDeltaX;
    }
    doorRig.update(doorAnim);
    headlightRig.update(state.headlightsOn);

    if (wiperNode) {
      wiperNode.rotation.z =
        state.wipersActive || speedMs > 5
          ? wiperRestRotZ + Math.sin(timeS * 4.5) * 0.22
          : wiperRestRotZ;
    }

    const targetOp = state.cutawayMode ? 0.08 : 1.0;
    for (const m of cutawayMats) {
      m.opacity = THREE.MathUtils.lerp(m.opacity, targetOp, Math.min(1, dt * 8));
      m.depthWrite = m.opacity > 0.85;
    }
  };

  const dispose = () => {
    (mfdScreen.material as THREE.MeshBasicMaterial).map?.dispose();
  };

  return { group, hotspots, triggerActionEffect, update, dispose };
}
