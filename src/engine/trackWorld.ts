import * as THREE from 'three';
import {
  CATENARY_WIRE_Y,
  RAIL_HALF_SPAN_M,
  RAIL_TOP_Y,
  type TrainId,
} from '../types/train';
import { loadPhotoMap, loadScannedPBR } from './realAssets';
import {
  createPlatformDepartureBoardTexture,
  createStationSignTexture,
} from './textures';

export interface TrackWorldHandle {
  group: THREE.Group;
  stationGroup: THREE.Group;
  setTrainEra: (trainId: TrainId) => void;
  setSignalGreen: (green: boolean) => void;
  update: (travelDistM: number, stationX: number, timeS: number, trainId: TrainId) => void;
  getContactWireZAtX: (worldX: number, travelDistM: number) => number;
  dispose: () => void;
}

const TRACK_HALF_LEN = 280;
const SLEEPER_PITCH = 0.6;
const RAIL_JOINT_PITCH = 25;
const CATENARY_SPAN = 40;
const CATENARY_CYCLE = 80;
const TRACK_ZS = [0.0, 5.0, 17.6, 22.6] as const;

const STATION_CENTER_X = -32;
const STATION_LEN = 200; // Covers x = -132m to +68m (fits full 116-138m 5-6 car consists cleanly)

function createVignolesRailGeometry(length: number): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.075, 0.012);
  shape.lineTo(0.075, 0.012);
  shape.lineTo(0.075, 0.026);
  shape.lineTo(0.016, 0.042);
  shape.lineTo(0.011, 0.138);
  shape.lineTo(0.0365, 0.148);
  shape.lineTo(0.0365, 0.180);
  shape.quadraticCurveTo(0.022, 0.188, 0, 0.188);
  shape.quadraticCurveTo(-0.022, 0.188, -0.0365, 0.180);
  shape.lineTo(-0.0365, 0.148);
  shape.lineTo(-0.011, 0.138);
  shape.lineTo(-0.016, 0.042);
  shape.lineTo(-0.075, 0.026);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, { depth: length, bevelEnabled: false, steps: 1 });
  geo.rotateY(Math.PI / 2);
  geo.translate(-length / 2, 0, 0);
  geo.computeVertexNormals();
  return geo;
}

function createDistantMountainRidge(
  width: number,
  maxHeight: number,
  zDist: number,
  seedOffset: number,
  color: number
): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(width, 78, 120, 8);
  geo.rotateX(-Math.PI / 2);

  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const zEnv = Math.max(0, 1 - Math.abs(z) / 36);
    const n1 = Math.sin(x * 0.011 + seedOffset) * 0.5 + 0.5;
    const n2 = Math.sin(x * 0.029 + seedOffset * 2.1) * 0.3 + 0.3;
    const n3 = Math.cos(x * 0.067 + seedOffset * 0.7) * 0.15 + 0.15;
    const h = (n1 * 0.58 + n2 * 0.28 + n3 * 0.14) * maxHeight * Math.pow(zEnv, 1.35);
    pos.setY(i, h);
  }
  geo.computeVertexNormals();

  const mesh = new THREE.Mesh(
    geo,
    new THREE.MeshStandardMaterial({ color, roughness: 0.98, metalness: 0 })
  );
  mesh.position.set(0, -0.5, zDist);
  return mesh;
}

function createRailBedGeometry(length: number, halfTop: number, halfBot: number): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-halfBot, -0.42);
  shape.lineTo(halfBot, -0.42);
  shape.lineTo(halfTop, -0.10);
  shape.lineTo(-halfTop, -0.10);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, { depth: length, bevelEnabled: false });
  geo.rotateY(Math.PI / 2);
  geo.translate(-length / 2, 0, 0);

  const bPos = geo.getAttribute('position');
  const bUv = geo.getAttribute('uv');
  const spanZ = halfBot * 2;
  for (let i = 0; i < bPos.count; i++) {
    bUv.setXY(i, (bPos.getX(i) + length / 2) / length, (bPos.getZ(i) + halfBot) / spanZ);
  }
  bUv.needsUpdate = true;
  return geo;
}

export function createTrackWorld(): TrackWorldHandle {
  const group = new THREE.Group();

  // Real Poly Haven 3D-Scanned Photogrammetry PBR Material Sets
  const ballastPBR = loadScannedPBR('ballast', 48, 2.4);
  const yardSubgradePBR = loadScannedPBR('ballast', 54, 10);
  const terrainPBR = loadScannedPBR('terrain', 52, 32);
  const concretePBR = loadScannedPBR('concrete', 32, 2.5);
  const sleeperConcretePBR = loadScannedPBR('concrete', 1, 1);
  const woodPBR = loadScannedPBR('wood', 1, 1);
  const rustPBR = loadScannedPBR('rust', 68, 1);
  const stoneWallPBR = loadScannedPBR('stone_wall', 30, 2.2);

  // Real photographic architectural station hall facades
  const modernStationTex = loadPhotoMap('station_modern.jpg', 5, 1);
  const heritageStationTex = loadPhotoMap('station_heritage.jpg', 5, 1);

  // =========================================================================
  // 1. OUTER TERRAIN & WIDE CRUSHED-GRANITE RAILWAY CORRIDOR SUBGRADE
  // =========================================================================
  const groundGeo = new THREE.PlaneGeometry(780, 520);
  groundGeo.rotateX(-Math.PI / 2);
  const groundMat = new THREE.MeshStandardMaterial({
    map: terrainPBR.map,
    normalMap: terrainPBR.normalMap,
    normalScale: new THREE.Vector2(0.8, 0.8),
    roughnessMap: terrainPBR.roughnessMap,
    color: 0x9fa598,
    roughness: 0.96,
    metalness: 0.0,
  });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.position.set(0, -0.44, 12);
  ground.receiveShadow = true;
  group.add(ground);

  // Wide Railway Yard Subgrade Apron (z = -12.5m to +35.5m) — dark crushed granite, ZERO yellow grass between tracks!
  const yardApronGeo = new THREE.PlaneGeometry(TRACK_HALF_LEN * 2, 48);
  yardApronGeo.rotateX(-Math.PI / 2);
  const yardApronMat = new THREE.MeshStandardMaterial({
    map: yardSubgradePBR.map,
    normalMap: yardSubgradePBR.normalMap,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughnessMap: yardSubgradePBR.roughnessMap,
    color: 0x7c7f82,
    roughness: 0.96,
    metalness: 0.04,
  });
  const yardApron = new THREE.Mesh(yardApronGeo, yardApronMat);
  yardApron.position.set(0, -0.39, 11.5);
  yardApron.receiveShadow = true;
  group.add(yardApron);

  // =========================================================================
  // 2. FOUR PARALLEL MAINLINE TRACKS (Ballast Beds + Vignoles Steel Rails + Instanced Sleepers)
  // =========================================================================
  const ballastGeo = createRailBedGeometry(TRACK_HALF_LEN * 2, 1.78, 2.55);
  const ballastMat = new THREE.MeshStandardMaterial({
    map: ballastPBR.map,
    normalMap: ballastPBR.normalMap,
    normalScale: new THREE.Vector2(1.35, 1.35),
    roughnessMap: ballastPBR.roughnessMap,
    roughness: 0.96,
    metalness: 0.03,
  });

  const railGeo = createVignolesRailGeometry(TRACK_HALF_LEN * 2);
  const railBodyMat = new THREE.MeshStandardMaterial({
    map: rustPBR.map,
    normalMap: rustPBR.normalMap,
    roughnessMap: rustPBR.roughnessMap,
    color: 0x8a7566,
    metalness: 0.72,
    roughness: 0.62,
  });
  const railCrownMat = new THREE.MeshStandardMaterial({
    color: 0xdbe3ec,
    metalness: 0.96,
    roughness: 0.14,
  });
  const crownGeo = new THREE.BoxGeometry(TRACK_HALF_LEN * 2, 0.008, 0.056);
  const aoStripMat = new THREE.MeshBasicMaterial({
    color: 0x090c10,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
  });
  const aoStripGeo = new THREE.PlaneGeometry(TRACK_HALF_LEN * 2, 3.1).rotateX(-Math.PI / 2);

  for (const tz of TRACK_ZS) {
    const ballastMesh = new THREE.Mesh(ballastGeo, ballastMat);
    ballastMesh.position.z = tz;
    ballastMesh.receiveShadow = true;
    group.add(ballastMesh);

    const aoStrip = new THREE.Mesh(aoStripGeo, aoStripMat);
    aoStrip.position.set(0, -0.092, tz);
    group.add(aoStrip);

    for (const sign of [1, -1] as const) {
      const rail = new THREE.Mesh(railGeo, railBodyMat);
      rail.position.z = tz + sign * RAIL_HALF_SPAN_M;
      rail.castShadow = tz === 0;
      rail.receiveShadow = true;
      group.add(rail);

      const crown = new THREE.Mesh(crownGeo, railCrownMat);
      crown.position.set(0, RAIL_TOP_Y - 0.003, tz + sign * RAIL_HALF_SPAN_M);
      crown.receiveShadow = true;
      group.add(crown);
    }
  }

  // Concrete cable troughs nestled between Track 1–2 and Track 3–4
  const cableTroughMat = new THREE.MeshStandardMaterial({
    map: sleeperConcretePBR.map,
    normalMap: sleeperConcretePBR.normalMap,
    roughnessMap: sleeperConcretePBR.roughnessMap,
    color: 0xb6bbc0,
    roughness: 0.88,
  });
  for (const cz of [2.5, 20.1]) {
    const trough = new THREE.Mesh(new THREE.BoxGeometry(TRACK_HALF_LEN * 2, 0.24, 0.46), cableTroughMat);
    trough.position.set(0, -0.3, cz);
    trough.receiveShadow = true;
    group.add(trough);
  }

  // Instanced Sleepers & Fasteners across ALL 4 Parallel Tracks (single draw call each!)
  const sleeperGroup = new THREE.Group();
  group.add(sleeperGroup);

  const sleepersPerTrack = Math.ceil((TRACK_HALF_LEN * 2) / SLEEPER_PITCH) + 4;
  const totalSleepers = sleepersPerTrack * TRACK_ZS.length;
  const sleeperGeo = new THREE.BoxGeometry(0.24, 0.16, 2.52);

  const woodSleeperMat = new THREE.MeshStandardMaterial({
    map: woodPBR.map,
    normalMap: woodPBR.normalMap,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughnessMap: woodPBR.roughnessMap,
    roughness: 0.9,
    metalness: 0.04,
  });
  const concreteSleeperMat = new THREE.MeshStandardMaterial({
    map: sleeperConcretePBR.map,
    normalMap: sleeperConcretePBR.normalMap,
    roughnessMap: sleeperConcretePBR.roughnessMap,
    color: 0xc2c6ca,
    roughness: 0.88,
    metalness: 0.05,
  });

  const sleepersInst = new THREE.InstancedMesh(sleeperGeo, concreteSleeperMat, totalSleepers);
  sleepersInst.castShadow = false;
  sleepersInst.receiveShadow = true;

  const clipGeo = new THREE.BoxGeometry(0.18, 0.026, 0.21);
  const clipMat = new THREE.MeshStandardMaterial({
    color: 0x262a2f,
    metalness: 0.84,
    roughness: 0.42,
  });
  const clipsInst = new THREE.InstancedMesh(clipGeo, clipMat, totalSleepers * 2);

  const dummy = new THREE.Object3D();
  let sIdx = 0;
  for (const tz of TRACK_ZS) {
    for (let i = 0; i < sleepersPerTrack; i++) {
      const x = -TRACK_HALF_LEN - 1.2 + i * SLEEPER_PITCH;
      dummy.position.set(x, -0.07, tz);
      dummy.updateMatrix();
      sleepersInst.setMatrixAt(sIdx, dummy.matrix);

      dummy.position.set(x, 0.012, tz + RAIL_HALF_SPAN_M);
      dummy.updateMatrix();
      clipsInst.setMatrixAt(sIdx * 2, dummy.matrix);

      dummy.position.set(x, 0.012, tz - RAIL_HALF_SPAN_M);
      dummy.updateMatrix();
      clipsInst.setMatrixAt(sIdx * 2 + 1, dummy.matrix);

      sIdx++;
    }
  }
  sleepersInst.instanceMatrix.needsUpdate = true;
  clipsInst.instanceMatrix.needsUpdate = true;
  sleeperGroup.add(sleepersInst, clipsInst);

  // Rail Joint Fishplates every 25m on Track 1 & Track 2
  const jointGroup = new THREE.Group();
  group.add(jointGroup);
  const jointGeo = new THREE.BoxGeometry(0.48, 0.09, 0.03);
  const jointMat = new THREE.MeshStandardMaterial({
    color: 0x3f3934,
    metalness: 0.82,
    roughness: 0.46,
  });
  for (const tz of [0.0, 5.0]) {
    for (let x = -TRACK_HALF_LEN; x <= TRACK_HALF_LEN + RAIL_JOINT_PITCH; x += RAIL_JOINT_PITCH) {
      for (const sign of [1, -1] as const) {
        const plate = new THREE.Mesh(jointGeo, jointMat);
        plate.position.set(x, 0.095, tz + sign * (RAIL_HALF_SPAN_M + 0.032));
        jointGroup.add(plate);
      }
    }
  }

  // =========================================================================
  // 3. MULTI-TRACK 27.5kV OVERHEAD CATENARY PORTAL SYSTEM (All 4 Tracks!)
  //    Center twin-cantilever H-masts stand at z = +2.5m (Track 1/2) & z = +20.1m (Track 3/4)
  //    so Platform 1 foreground (-Z) is 100% UNOBSTRUCTED!
  // =========================================================================
  const catenaryGroup = new THREE.Group();
  group.add(catenaryGroup);

  const mastMat = new THREE.MeshStandardMaterial({
    color: 0x7b8691,
    metalness: 0.78,
    roughness: 0.32,
  });
  const insulatorMat = new THREE.MeshStandardMaterial({
    color: 0x9c4835,
    metalness: 0.14,
    roughness: 0.3,
  });
  const wireMat = new THREE.MeshStandardMaterial({
    color: 0x242c35,
    metalness: 0.85,
    roughness: 0.24,
  });
  const copperWireMat = new THREE.MeshStandardMaterial({
    color: 0xba7e48,
    metalness: 0.88,
    roughness: 0.22,
  });

  const STAGGER = 0.22;
  const MESSENGER_BASE_Y = CATENARY_WIRE_Y + 1.15;
  const mastXs: number[] = [];
  for (let x = -320; x <= 320; x += CATENARY_SPAN) mastXs.push(x);

  const buildTwinMastPair = (mx: number, spanIndex: number, centerMastZ: number, trackLeftZ: number, trackRightZ: number) => {
    const staggerZ = spanIndex % 2 === 0 ? STAGGER : -STAGGER;

    // Slender galvanized H-column mast in the 5m inter-track center
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.5, 0.46), concreteSleeperMat);
    base.position.set(mx, -0.1, centerMastZ);
    const col = new THREE.Mesh(new THREE.BoxGeometry(0.2, 7.6, 0.2), mastMat);
    col.position.set(mx, 3.65, centerMastZ);
    col.castShadow = centerMastZ < 10;
    catenaryGroup.add(base, col);

    // Left & Right cantilevers extending to both adjacent tracks
    for (const tz of [trackLeftZ, trackRightZ]) {
      const targetZ = tz + staggerZ;
      const dz = targetZ - centerMastZ;
      const armLen = Math.abs(dz) + 0.22;
      const dir = Math.sign(dz);

      const topArm = new THREE.Mesh(
        new THREE.CylinderGeometry(0.028, 0.028, armLen, 7).rotateX(Math.PI / 2),
        mastMat
      );
      topArm.position.set(mx, MESSENGER_BASE_Y + 0.26, centerMastZ + dir * (armLen / 2));
      topArm.rotation.x = dir * -0.13;

      const lowArm = new THREE.Mesh(
        new THREE.CylinderGeometry(0.022, 0.022, armLen, 7).rotateX(Math.PI / 2),
        mastMat
      );
      lowArm.position.set(mx, CATENARY_WIRE_Y + 0.09, centerMastZ + dir * (armLen / 2));

      const ins = new THREE.Mesh(
        new THREE.CylinderGeometry(0.068, 0.068, 0.34, 8).rotateX(Math.PI / 2),
        insulatorMat
      );
      ins.position.set(mx, CATENARY_WIRE_Y + 0.09, centerMastZ + dir * 0.55);

      catenaryGroup.add(topArm, lowArm, ins);
    }
  };

  for (let idx = 0; idx < mastXs.length; idx++) {
    const mx = mastXs[idx];
    const spanIndex = Math.round(mx / CATENARY_SPAN);
    const staggerZ = spanIndex % 2 === 0 ? STAGGER : -STAGGER;

    buildTwinMastPair(mx, spanIndex, 2.5, 0.0, 5.0);
    buildTwinMastPair(mx, spanIndex, 20.1, 17.6, 22.6);

    // Overhead steel portal cross-beam uniting the corridor every 40m
    const portalBeam = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.24, 17.8), mastMat);
    portalBeam.position.set(mx, 7.22, 11.3);
    catenaryGroup.add(portalBeam);

    // Contact wires, messenger wires & droppers across all 4 tracks
    if (idx < mastXs.length - 1) {
      const nextX = mastXs[idx + 1];
      const nextStaggerZ = (spanIndex + 1) % 2 === 0 ? STAGGER : -STAGGER;
      const midX = (mx + nextX) / 2;

      for (const tz of TRACK_ZS) {
        const p1 = new THREE.Vector3(mx, CATENARY_WIRE_Y, tz + staggerZ);
        const p2 = new THREE.Vector3(nextX, CATENARY_WIRE_Y, tz + nextStaggerZ);
        const cCurve = new THREE.LineCurve3(p1, p2);
        catenaryGroup.add(new THREE.Mesh(new THREE.TubeGeometry(cCurve, 3, 0.015, 5, false), copperWireMat));

        const mCurve = new THREE.CatmullRomCurve3([
          new THREE.Vector3(mx, MESSENGER_BASE_Y, tz + staggerZ),
          new THREE.Vector3(midX, MESSENGER_BASE_Y - 0.4, tz + (staggerZ + nextStaggerZ) / 2),
          new THREE.Vector3(nextX, MESSENGER_BASE_Y, tz + nextStaggerZ),
        ]);
        catenaryGroup.add(new THREE.Mesh(new THREE.TubeGeometry(mCurve, 8, 0.013, 5, false), wireMat));

        const dropSteps = tz <= 5.0 ? 5 : 3;
        for (let d = 1; d <= dropSteps; d++) {
          const u = d / (dropSteps + 1);
          const topPt = mCurve.getPoint(u);
          const botPt = cCurve.getPoint(u);
          const drop = new THREE.Mesh(
            new THREE.CylinderGeometry(0.006, 0.006, Math.max(0.1, topPt.y - botPt.y), 4),
            wireMat
          );
          drop.position.set(botPt.x, (topPt.y + botPt.y) / 2, botPt.z);
          catenaryGroup.add(drop);
        }
      }
    }
  }

  // =========================================================================
  // 4. OPEN MAINLINE CORRIDOR SCENERY (Sound Barriers, Organic Woodland & Urban Skyline)
  //    Eliminates ALL empty flat grass horizons even after departing the station!
  // =========================================================================
  const tracksideGroup = new THREE.Group();
  group.add(tracksideGroup);
  const SCENERY_LOOP = 240;

  // Modern Acoustic Sound Barriers flanking outer edges of the 4-track railway corridor
  const barrierConcreteMat = new THREE.MeshStandardMaterial({
    color: 0xc4c9ce,
    roughness: 0.84,
    metalness: 0.08,
  });
  const barrierGlassMat = new THREE.MeshStandardMaterial({
    color: 0x6f8599,
    metalness: 0.35,
    roughness: 0.2,
    transparent: true,
    opacity: 0.55,
  });
  const barrierPostMat = new THREE.MeshStandardMaterial({ color: 0x3b444f, metalness: 0.72, roughness: 0.38 });

  for (const bz of [-11.8, 34.4]) {
    const lowerWall = new THREE.Mesh(new THREE.BoxGeometry(TRACK_HALF_LEN * 2, 1.85, 0.24), barrierConcreteMat);
    lowerWall.position.set(0, 0.55, bz);
    const upperGlass = new THREE.Mesh(new THREE.BoxGeometry(TRACK_HALF_LEN * 2, 1.35, 0.1), barrierGlassMat);
    upperGlass.position.set(0, 2.15, bz);
    group.add(lowerWall, upperGlass);
  }

  // Instanced barrier steel H-posts every 6m
  const postCountPerSide = Math.ceil((SCENERY_LOOP * 2) / 6) + 2;
  const barrierPostsInst = new THREE.InstancedMesh(
    new THREE.BoxGeometry(0.14, 3.3, 0.28),
    barrierPostMat,
    postCountPerSide * 2
  );
  let pIdx = 0;
  for (const bz of [-11.8, 34.4]) {
    for (let i = 0; i < postCountPerSide; i++) {
      const px = -SCENERY_LOOP + i * 6;
      dummy.position.set(px, 1.25, bz);
      dummy.scale.set(1, 1, 1);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      barrierPostsInst.setMatrixAt(pIdx++, dummy.matrix);
    }
  }
  barrierPostsInst.instanceMatrix.needsUpdate = true;
  tracksideGroup.add(barrierPostsInst);

  // Organic Multi-Lobe Woodland Foliage Belt (NO geometric cones!) & Distant Urban Architecture Skyline
  const foliageGeo = new THREE.IcosahedronGeometry(1.0, 2);
  const foliageMat = new THREE.MeshStandardMaterial({
    color: 0x4c5f43,
    roughness: 0.94,
    metalness: 0.0,
  });
  const trunkGeo = new THREE.CylinderGeometry(0.16, 0.26, 2.4, 6);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4c3f34, roughness: 0.96 });

  const treeSeeds: Array<{ x: number; z: number; scale: number }> = [];
  for (let i = 0; i < 90; i++) {
    const x = -SCENERY_LOOP + ((i * 37.3) % (SCENERY_LOOP * 2));
    const side = i % 2 === 0 ? 1 : -1;
    const z = side > 0 ? 39 + (i * 11.7) % 24 : -17 - (i * 9.3) % 22;
    const scale = 1.6 + ((i * 7) % 13) * 0.14;
    treeSeeds.push({ x, z, scale });
  }

  const trunksInst = new THREE.InstancedMesh(trunkGeo, trunkMat, treeSeeds.length);
  const crownsInst = new THREE.InstancedMesh(foliageGeo, foliageMat, treeSeeds.length * 3);
  const treeColor = new THREE.Color();

  treeSeeds.forEach((t, i) => {
    dummy.position.set(t.x, 0.7, t.z);
    dummy.scale.set(t.scale * 0.55, t.scale * 0.75, t.scale * 0.55);
    dummy.rotation.set(0, i * 0.8, 0);
    dummy.updateMatrix();
    trunksInst.setMatrixAt(i, dummy.matrix);

    // 3 overlapping organic irregular lobes per tree
    const offsets = [
      [0, 2.2 * t.scale * 0.65, 0, 1.15, 0.9, 1.05],
      [0.65 * t.scale * 0.6, 1.85 * t.scale * 0.65, 0.35 * t.scale * 0.6, 0.85, 0.75, 0.85],
      [-0.55 * t.scale * 0.6, 1.95 * t.scale * 0.65, -0.4 * t.scale * 0.6, 0.9, 0.8, 0.82],
    ];
    offsets.forEach((o, k) => {
      dummy.position.set(t.x + o[0], o[1], t.z + o[2]);
      dummy.scale.set(t.scale * o[3], t.scale * o[4], t.scale * o[5]);
      dummy.rotation.set(k * 0.5, i * 1.3 + k, 0);
      dummy.updateMatrix();
      crownsInst.setMatrixAt(i * 3 + k, dummy.matrix);
      const shade = 0.82 + ((i * 5 + k * 3) % 7) * 0.05;
      treeColor.setRGB(0.28 * shade, 0.36 * shade, 0.25 * shade);
      crownsInst.setColorAt(i * 3 + k, treeColor);
    });
  });
  trunksInst.instanceMatrix.needsUpdate = true;
  crownsInst.instanceMatrix.needsUpdate = true;
  if (crownsInst.instanceColor) crownsInst.instanceColor.needsUpdate = true;
  tracksideGroup.add(trunksInst, crownsInst);

  // Distant Urban Railway Hub / City Skyline Blocks (both +Z and -Z horizons)
  const bldgGeo = new THREE.BoxGeometry(1, 1, 1);
  const bldgMat = new THREE.MeshStandardMaterial({
    color: 0x9aa4ae,
    roughness: 0.78,
    metalness: 0.16,
  });
  const bldgCount = 56;
  const bldgInst = new THREE.InstancedMesh(bldgGeo, bldgMat, bldgCount);
  const bldgColor = new THREE.Color();
  for (let i = 0; i < bldgCount; i++) {
    const side = i % 3 === 0 ? -1 : 1; // Richer urban hub skyline on +Z (viewed from Platform 1)
    const x = -230 + ((i * 29.5) % 460);
    const z = side > 0 ? 68 + ((i * 19.3) % 62) : -54 - ((i * 17.1) % 48);
    const w = 10 + ((i * 7) % 16);
    const d = 10 + ((i * 11) % 14);
    const h = 14 + ((i * 13) % 34);
    dummy.position.set(x, h / 2 - 0.4, z);
    dummy.scale.set(w, h, d);
    dummy.rotation.set(0, 0, 0);
    dummy.updateMatrix();
    bldgInst.setMatrixAt(i, dummy.matrix);

    const v = 0.62 + ((i * 3) % 5) * 0.06;
    bldgColor.setRGB(v * 0.94, v * 0.97, v * 1.03);
    bldgInst.setColorAt(i, bldgColor);
  }
  bldgInst.instanceMatrix.needsUpdate = true;
  if (bldgInst.instanceColor) bldgInst.instanceColor.needsUpdate = true;
  group.add(bldgInst);

  // Layered Atmospheric Distant Mountain Ridges on BOTH -Z and +Z horizons!
  const ridgeNegNear = createDistantMountainRidge(760, 26, -135, 1.4, 0x6c7a74);
  const ridgeNegFar = createDistantMountainRidge(860, 44, -205, 4.7, 0x8697a6);
  const ridgePosNear = createDistantMountainRidge(760, 28, 168, 2.9, 0x707e7b);
  const ridgePosFar = createDistantMountainRidge(880, 48, 232, 6.2, 0x8c9dab);
  group.add(ridgeNegNear, ridgeNegFar, ridgePosNear, ridgePosFar);

  // =========================================================================
  // 5. GRAND 3-PLATFORM MULTI-TRACK RAILWAY STATION HUB (200m Long, x = -132m..+68m)
  //    - Platform 1 (-Z): Default Hero Camera Platform + Back Hall
  //    - Island Platform 2–3 (+Z): Full Architectural Canopy, Signboards, LED Boards, Escalator Glass Hall
  //    - Platform 4 (+Z) + Opposite Grand Station Concourse Facade (200m Glass & Steel Wall!)
  //    - 2 Elevated Cross-Track Glass Skybridges / Concourses spanning all 4 Tracks!
  // =========================================================================
  const stationGroup = new THREE.Group();
  group.add(stationGroup);

  const platformDeckMat = new THREE.MeshStandardMaterial({
    map: concretePBR.map,
    normalMap: concretePBR.normalMap,
    normalScale: new THREE.Vector2(0.8, 0.8),
    roughnessMap: concretePBR.roughnessMap,
    color: 0xd4d8dc,
    roughness: 0.84,
    metalness: 0.05,
  });
  const platformStoneMat = new THREE.MeshStandardMaterial({
    map: stoneWallPBR.map,
    normalMap: stoneWallPBR.normalMap,
    normalScale: new THREE.Vector2(1.1, 1.1),
    roughnessMap: stoneWallPBR.roughnessMap,
    roughness: 0.9,
  });
  const yellowTactileMat = new THREE.MeshStandardMaterial({ color: 0xe8b61e, roughness: 0.55 });
  const whiteCopingMat = new THREE.MeshStandardMaterial({ color: 0xe1e5ea, roughness: 0.72 });
  const steelStructMat = new THREE.MeshStandardMaterial({
    color: 0x343d48,
    metalness: 0.78,
    roughness: 0.3,
  });
  const silverFrameMat = new THREE.MeshStandardMaterial({
    color: 0xb7c0c9,
    metalness: 0.65,
    roughness: 0.28,
  });
  const canopyRoofMat = new THREE.MeshStandardMaterial({
    color: 0xd8dfe6,
    metalness: 0.4,
    roughness: 0.35,
  });
  const skylightGlassMat = new THREE.MeshStandardMaterial({
    color: 0x9ec0d9,
    metalness: 0.25,
    roughness: 0.14,
    transparent: true,
    opacity: 0.62,
  });
  const concourseGlassMat = new THREE.MeshStandardMaterial({
    color: 0x5c7996,
    metalness: 0.45,
    roughness: 0.12,
    transparent: true,
    opacity: 0.74,
  });
  const warmLampMat = new THREE.MeshStandardMaterial({
    color: 0xfff7e2,
    emissive: 0xffdf9e,
    emissiveIntensity: 1.65,
  });
  const facadeMat = new THREE.MeshStandardMaterial({
    map: modernStationTex,
    roughness: 0.44,
    metalness: 0.22,
  });

  // Track adjustable platform meshes so setTrainEra shifts platform deck height cleanly per era
  const platformDeckMeshes: THREE.Mesh[] = [];
  const yellowStrips: THREE.Mesh[] = [];
  const copingStrips: THREE.Mesh[] = [];

  const addPlatformSlab = (zCenter: number, width: number, copingZs: number[], yellowZs: number[]) => {
    const deck = new THREE.Mesh(new THREE.BoxGeometry(STATION_LEN, 1.56, width), platformDeckMat);
    deck.position.set(STATION_CENTER_X, 0.52, zCenter);
    deck.receiveShadow = true;
    deck.castShadow = true;
    stationGroup.add(deck);
    platformDeckMeshes.push(deck);

    for (const cz of copingZs) {
      const coping = new THREE.Mesh(new THREE.BoxGeometry(STATION_LEN, 0.04, 0.34), whiteCopingMat);
      coping.position.set(STATION_CENTER_X, 1.29, cz);
      coping.receiveShadow = true;
      stationGroup.add(coping);
      copingStrips.push(coping);
    }

    for (const yz of yellowZs) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(STATION_LEN, 0.016, 0.24), yellowTactileMat);
      strip.position.set(STATION_CENTER_X, 1.31, yz);
      stationGroup.add(strip);
      yellowStrips.push(strip);
    }
  };

  // --- A. PLATFORM 1 (z = -9.98m to -1.78m, Hero Camera Platform) ---
  addPlatformSlab(-5.88, 8.2, [-1.94], [-2.28]);

  // Platform 1 back hall facade (z = -10.2m) & rear-supported canopy (columns at z = -8.4m, NEVER blocking camera!)
  const hall1Wall = new THREE.Mesh(new THREE.BoxGeometry(STATION_LEN, 9.6, 0.5), facadeMat);
  hall1Wall.position.set(STATION_CENTER_X, 4.9, -10.2);
  hall1Wall.receiveShadow = true;
  stationGroup.add(hall1Wall);

  const canopy1Roof = new THREE.Mesh(new THREE.BoxGeometry(STATION_LEN - 6, 0.22, 8.2), canopyRoofMat);
  canopy1Roof.position.set(STATION_CENTER_X, 7.1, -6.1);
  canopy1Roof.castShadow = true;
  stationGroup.add(canopy1Roof);

  for (let px = -120; px <= 56; px += 16) {
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 5.8, 12), steelStructMat);
    col.position.set(px, 4.2, -8.5);
    col.castShadow = true;

    const beam = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.26, 7.8), steelStructMat);
    beam.position.set(px, 6.88, -6.0);

    const lamp = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.08, 0.28), warmLampMat);
    lamp.position.set(px, 6.72, -4.4);
    stationGroup.add(col, beam, lamp);
  }

  // --- B. ISLAND PLATFORM 2–3 (z = +6.78m to +15.82m, Width 9.04m, Center z = +11.30m) ---
  // Directly across Track 1 & Track 2 — the architectural star behind our hero train!
  addPlatformSlab(11.3, 9.04, [6.94, 15.66], [7.28, 15.32]);

  // Twin winged roof canopies flanking a central translucent skylight atrium above Island Platform 2–3
  const islandWingL = new THREE.Mesh(new THREE.BoxGeometry(STATION_LEN - 6, 0.2, 3.8), canopyRoofMat);
  islandWingL.position.set(STATION_CENTER_X, 6.88, 8.55);
  islandWingL.rotation.x = 0.06;
  islandWingL.castShadow = true;

  const islandWingR = new THREE.Mesh(new THREE.BoxGeometry(STATION_LEN - 6, 0.2, 3.8), canopyRoofMat);
  islandWingR.position.set(STATION_CENTER_X, 6.88, 14.05);
  islandWingR.rotation.x = -0.06;
  islandWingR.castShadow = true;

  const islandSkylight = new THREE.Mesh(new THREE.BoxGeometry(STATION_LEN - 8, 0.14, 1.9), skylightGlassMat);
  islandSkylight.position.set(STATION_CENTER_X, 7.12, 11.3);

  const islandFasciaFront = new THREE.Mesh(new THREE.BoxGeometry(STATION_LEN - 6, 0.36, 0.14), silverFrameMat);
  islandFasciaFront.position.set(STATION_CENTER_X, 6.74, 6.65);

  const islandFasciaBack = new THREE.Mesh(new THREE.BoxGeometry(STATION_LEN - 6, 0.36, 0.14), silverFrameMat);
  islandFasciaBack.position.set(STATION_CENTER_X, 6.74, 15.95);

  stationGroup.add(islandWingL, islandWingR, islandSkylight, islandFasciaFront, islandFasciaBack);

  // Sculpted Y-branch structural steel piers + warm linear LEDs + passenger benches along Island Platform 2–3
  const benchMat = new THREE.MeshStandardMaterial({ color: 0x3b444f, metalness: 0.65, roughness: 0.38 });
  const benchSeatMat = new THREE.MeshStandardMaterial({ color: 0x9aa4ae, metalness: 0.55, roughness: 0.34 });

  for (let px = -120; px <= 56; px += 16) {
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.26, 4.1, 12), steelStructMat);
    stem.position.set(px, 3.35, 11.3);
    stem.castShadow = true;

    // Twin angled Y-struts branching up to left & right roof wings
    for (const s of [-1, 1] as const) {
      const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.13, 2.35, 8), steelStructMat);
      strut.position.set(px, 5.85, 11.3 + s * 0.95);
      strut.rotation.x = s * 0.62;
      stationGroup.add(strut);
    }

    const crossRib = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.24, 9.2), steelStructMat);
    crossRib.position.set(px, 6.68, 11.3);

    const lampL = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.08, 0.24), warmLampMat);
    lampL.position.set(px, 6.56, 8.6);
    const lampR = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.08, 0.24), warmLampMat);
    lampR.position.set(px, 6.56, 14.0);

    stationGroup.add(stem, crossRib, lampL, lampR);

    // Waiting benches between piers (skip elevator pavilion zone around x = -22)
    if (Math.abs(px + 22) > 12) {
      const bench = new THREE.Group();
      bench.position.set(px + 8, 1.32, 11.3);
      const seat = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.08, 0.85), benchSeatMat);
      seat.position.y = 0.44;
      const back = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.45, 0.08), benchSeatMat);
      back.position.set(0, 0.72, 0);
      const legL = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.44, 0.72), benchMat);
      legL.position.set(-1.3, 0.22, 0);
      const legR = legL.clone();
      legR.position.x = 1.3;
      bench.add(seat, back, legL, legR);
      stationGroup.add(bench);
    }
  }

  // Glass Escalator & Waiting Pavilion descending from main concourse onto Island Platform 2–3
  const pavilionGroup = new THREE.Group();
  pavilionGroup.position.set(-22, 1.32, 11.3);
  const pavGlass = new THREE.Mesh(new THREE.BoxGeometry(11.5, 5.6, 4.2), concourseGlassMat);
  pavGlass.position.y = 2.8;
  const pavFrameTop = new THREE.Mesh(new THREE.BoxGeometry(11.8, 0.28, 4.5), steelStructMat);
  pavFrameTop.position.y = 5.6;
  const pavFrameBot = new THREE.Mesh(new THREE.BoxGeometry(11.8, 0.35, 4.5), steelStructMat);
  pavFrameBot.position.y = 0.18;
  pavilionGroup.add(pavGlass, pavFrameTop, pavFrameBot);
  for (let mx = -5.6; mx <= 5.61; mx += 2.8) {
    for (const mz of [-2.12, 2.12]) {
      const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.12, 5.6, 0.12), steelStructMat);
      mullion.position.set(mx, 2.8, mz);
      pavilionGroup.add(mullion);
    }
  }
  stationGroup.add(pavilionGroup);

  // --- C. PLATFORM 4 (z = +24.38m to +32.4m) + OPPOSITE GRAND STATION HALL GLASS FACADE! ---
  addPlatformSlab(28.39, 8.02, [24.54], [24.88]);

  const oppHallWall = new THREE.Mesh(new THREE.BoxGeometry(STATION_LEN, 15.6, 0.6), facadeMat);
  oppHallWall.position.set(STATION_CENTER_X, 7.6, 32.6);
  oppHallWall.receiveShadow = true;
  stationGroup.add(oppHallWall);

  // Structural architectural steel mullions & upper fascia cornice across the Opposite Grand Station Hall
  const oppCornice = new THREE.Mesh(new THREE.BoxGeometry(STATION_LEN + 2, 1.15, 1.4), silverFrameMat);
  oppCornice.position.set(STATION_CENTER_X, 15.2, 32.1);
  stationGroup.add(oppCornice);

  const canopy4Roof = new THREE.Mesh(new THREE.BoxGeometry(STATION_LEN - 4, 0.22, 8.2), canopyRoofMat);
  canopy4Roof.position.set(STATION_CENTER_X, 7.1, 28.4);
  stationGroup.add(canopy4Roof);

  for (let px = -124; px <= 64; px += 16) {
    const mullion = new THREE.Mesh(new THREE.BoxGeometry(0.32, 15.6, 0.45), steelStructMat);
    mullion.position.set(px, 7.6, 32.2);
    const col4 = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 5.8, 10), steelStructMat);
    col4.position.set(px, 4.2, 29.8);
    const lamp4 = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.08, 0.28), warmLampMat);
    lamp4.position.set(px, 6.86, 26.8);
    stationGroup.add(mullion, col4, lamp4);
  }

  // --- D. TWO GRAND ELEVATED CROSS-TRACK GLASS CONCOURSE SKYBRIDGES (高架候车厅) ---
  // Spanning z = -10.4m to +33.0m (43.4m wide!) clear above 5.34m catenary wires!
  const buildElevatedConcourse = (centerX: number, depthX: number) => {
    const cGroup = new THREE.Group();
    cGroup.position.set(centerX, 0, 11.3);

    const spanZ = 43.4;
    // Steel box-girder underside soffit at y = 7.4m
    const deck = new THREE.Mesh(new THREE.BoxGeometry(depthX, 0.72, spanZ), silverFrameMat);
    deck.position.y = 7.65;
    deck.castShadow = true;
    deck.receiveShadow = true;
    cGroup.add(deck);

    // Subtle glowing warm interior concourse core visible behind tinted glass curtain walls
    const interiorGlow = new THREE.Mesh(
      new THREE.BoxGeometry(depthX - 0.9, 3.2, spanZ - 1.2),
      new THREE.MeshStandardMaterial({
        color: 0xe6ecf2,
        emissive: 0xffedd0,
        emissiveIntensity: 0.35,
        roughness: 0.6,
      })
    );
    interiorGlow.position.y = 9.75;
    cGroup.add(interiorGlow);

    // Tinted reflective architectural glass curtain walls on BOTH +X and -X faces
    for (const faceSign of [-1, 1] as const) {
      const glassWall = new THREE.Mesh(new THREE.BoxGeometry(0.12, 3.85, spanZ), concourseGlassMat);
      glassWall.position.set(faceSign * (depthX / 2), 9.9, 0);
      cGroup.add(glassWall);

      // Vertical architectural steel mullions along glass curtain wall
      for (let mz = -20; mz <= 20; mz += 4) {
        const m = new THREE.Mesh(new THREE.BoxGeometry(0.18, 3.9, 0.14), steelStructMat);
        m.position.set(faceSign * (depthX / 2 + 0.04), 9.9, mz);
        cGroup.add(m);
      }
    }

    // Iconic curved-edge white ribbed HSR concourse roof canopy
    const roofCap = new THREE.Mesh(new THREE.BoxGeometry(depthX + 1.4, 0.65, spanZ + 1.2), canopyRoofMat);
    roofCap.position.y = 12.15;
    roofCap.castShadow = true;
    cGroup.add(roofCap);

    // Top dark steel fascia trim
    const fascia = new THREE.Mesh(new THREE.BoxGeometry(depthX + 1.55, 0.24, spanZ + 1.3), steelStructMat);
    fascia.position.y = 11.82;
    cGroup.add(fascia);

    // Warm under-bridge lighting strips illuminating Tracks 1–4 below
    for (const lz of [-5.88 - 11.3, 0, 28.39 - 11.3]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(depthX - 2, 0.08, 0.45), warmLampMat);
      strip.position.set(0, 7.26, lz);
      cGroup.add(strip);
    }

    stationGroup.add(cGroup);
  };

  // Main Central Elevated Waiting Hall (x = -22m, 16m deep) + Forward Station Throat Skybridge (x = +58m, 8.5m deep)
  buildElevatedConcourse(-22, 16);
  buildElevatedConcourse(58, 8.5);

  // --- E. ILLUMINATED PLATFORM SIGNBOARDS & ELECTRONIC LED DEPARTURE BOARDS ---
  const signP1Mat = new THREE.MeshStandardMaterial({
    map: createStationSignTexture('fuxing', '复兴枢纽站 · 高铁 1 站台'),
    roughness: 0.34,
    metalness: 0.12,
  });
  const signP23Mat = new THREE.MeshStandardMaterial({
    map: createStationSignTexture('fuxing', '复兴枢纽站 · 2-3 站台'),
    roughness: 0.34,
    metalness: 0.12,
  });
  const signP4Mat = new THREE.MeshStandardMaterial({
    map: createStationSignTexture('fuxing', '复兴枢纽站 · 4 站台'),
    roughness: 0.34,
    metalness: 0.12,
  });
  const ledBoardMat = new THREE.MeshStandardMaterial({
    map: createPlatformDepartureBoardTexture('fuxing'),
    emissive: 0xffffff,
    emissiveMap: createPlatformDepartureBoardTexture('fuxing'),
    emissiveIntensity: 0.65,
    roughness: 0.28,
  });

  const mountHangingSign = (x: number, y: number, z: number, rotY: number, w: number, h: number, mat: THREE.Material) => {
    const sg = new THREE.Group();
    sg.position.set(x, y, z);
    sg.rotation.y = rotY;
    const back = new THREE.Mesh(new THREE.BoxGeometry(w + 0.2, h + 0.16, 0.16), steelStructMat);
    const faceFront = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    faceFront.position.z = 0.09;
    const faceBack = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    faceBack.position.z = -0.09;
    faceBack.rotation.y = Math.PI;
    // Ceiling hanger rods
    for (const hx of [-w * 0.36, w * 0.36]) {
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.3, 6), steelStructMat);
      rod.position.set(hx, h / 2 + 0.65, 0);
      sg.add(rod);
    }
    sg.add(back, faceFront, faceBack);
    stationGroup.add(sg);
  };

  // Platform 1 signs (visible when looking from +Z or Platform 1 down the track)
  mountHangingSign(4, 5.45, -4.6, 0, 5.6, 1.55, signP1Mat);
  mountHangingSign(-46, 5.45, -4.6, 0, 5.6, 1.55, signP1Mat);

  // Island Platform 2–3 signs & LED Departure Boards facing -Z (directly readable from Platform 1!)
  mountHangingSign(12, 5.35, 8.2, Math.PI, 5.8, 1.6, signP23Mat);
  mountHangingSign(-42, 5.35, 8.2, Math.PI, 5.8, 1.6, signP23Mat);
  mountHangingSign(28, 5.2, 8.3, Math.PI, 4.4, 1.18, ledBoardMat);
  mountHangingSign(-6, 5.2, 8.3, Math.PI, 4.4, 1.18, ledBoardMat);

  // Platform 4 signs facing -Z
  mountHangingSign(18, 5.45, 26.2, Math.PI, 5.8, 1.6, signP4Mat);
  mountHangingSign(-38, 5.45, 26.2, Math.PI, 5.8, 1.6, signP4Mat);

  // Large Illuminated Station Name Fascia on the +X face of Central Concourse & -X face of Forward Skybridge
  const bridgeSign1 = new THREE.Mesh(new THREE.PlaneGeometry(9.5, 2.5), signP23Mat);
  bridgeSign1.position.set(-13.86, 9.8, 11.3);
  bridgeSign1.rotation.y = Math.PI / 2;
  const bridgeSign2 = new THREE.Mesh(new THREE.PlaneGeometry(9.5, 2.5), signP23Mat);
  bridgeSign2.position.set(53.66, 9.8, 11.3);
  bridgeSign2.rotation.y = -Math.PI / 2;
  stationGroup.add(bridgeSign1, bridgeSign2);

  // --- F. DEPARTURE COLOR-LIGHT SIGNALS (Tracks 1 & 2 at +X end of platform) ---
  const redAspectMat = new THREE.MeshStandardMaterial({
    color: 0x440000,
    emissive: 0xff2222,
    emissiveIntensity: 2.5,
  });
  const greenAspectMat = new THREE.MeshStandardMaterial({
    color: 0x004411,
    emissive: 0x10e860,
    emissiveIntensity: 0.05,
  });

  const buildSignalMast = (x: number, z: number) => {
    const sg = new THREE.Group();
    sg.position.set(x, -0.2, z);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 5.4, 10), mastMat);
    pole.position.y = 2.7;
    pole.castShadow = true;
    const box = new THREE.Mesh(
      new THREE.BoxGeometry(0.45, 1.1, 0.45),
      new THREE.MeshStandardMaterial({ color: 0x1b2026, roughness: 0.5 })
    );
    box.position.y = 4.75;
    const redBulb = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 12), redAspectMat);
    redBulb.position.set(-0.22, 4.98, 0);
    const greenBulb = new THREE.Mesh(new THREE.SphereGeometry(0.13, 12, 12), greenAspectMat);
    greenBulb.position.set(-0.22, 4.52, 0);
    sg.add(pole, box, redBulb, greenBulb);
    stationGroup.add(sg);
  };

  buildSignalMast(46, 2.5);
  buildSignalMast(46, 20.1);

  const setSignalGreen = (green: boolean) => {
    redAspectMat.emissiveIntensity = green ? 0.05 : 2.5;
    greenAspectMat.emissiveIntensity = green ? 2.6 : 0.05;
  };

  const updateSignMat = (mat: THREE.MeshStandardMaterial, tex: THREE.CanvasTexture) => {
    const prev = mat.map;
    mat.map = tex;
    mat.needsUpdate = true;
    prev?.dispose();
  };

  const setTrainEra = (trainId: TrainId) => {
    sleepersInst.material = trainId === 'steam' ? woodSleeperMat : concreteSleeperMat;
    catenaryGroup.visible = trainId === 'fuxing';

    const p1Text =
      trainId === 'steam'
        ? '百年蒸汽枢纽 · 1 站台'
        : trainId === 'green'
          ? '向阳枢纽站 · 1 站台'
          : '复兴枢纽站 · 高铁 1 站台';
    const p23Text =
      trainId === 'steam'
        ? '百年蒸汽枢纽 · 2-3 站台'
        : trainId === 'green'
          ? '向阳枢纽站 · 2-3 站台'
          : '复兴枢纽站 · 高铁 2-3 站台';
    const p4Text =
      trainId === 'steam'
        ? '百年蒸汽枢纽 · 4 站台'
        : trainId === 'green'
          ? '向阳枢纽站 · 4 站台'
          : '复兴枢纽站 · 高铁 4 站台';

    updateSignMat(signP1Mat, createStationSignTexture(trainId, p1Text));
    updateSignMat(signP23Mat, createStationSignTexture(trainId, p23Text));
    updateSignMat(signP4Mat, createStationSignTexture(trainId, p4Text));

    const prevLed = ledBoardMat.map;
    const prevLedEm = ledBoardMat.emissiveMap;
    const newLed = createPlatformDepartureBoardTexture(trainId);
    ledBoardMat.map = newLed;
    ledBoardMat.emissiveMap = newLed;
    ledBoardMat.needsUpdate = true;
    prevLed?.dispose();
    if (prevLedEm && prevLedEm !== prevLed) prevLedEm.dispose();

    const deckMat = trainId === 'steam' ? platformStoneMat : platformDeckMat;
    const deckY = trainId === 'steam' ? 0.05 : trainId === 'green' ? 0.24 : 0.52;
    const copingY = trainId === 'steam' ? 0.82 : trainId === 'green' ? 1.01 : 1.29;
    const yellowY = trainId === 'green' ? 1.03 : 1.31;
    const showYellow = trainId !== 'steam';

    for (const d of platformDeckMeshes) {
      d.material = deckMat;
      d.position.y = deckY;
    }
    for (const c of copingStrips) c.position.y = copingY;
    for (const y of yellowStrips) {
      y.visible = showYellow;
      y.position.y = yellowY;
    }

    facadeMat.map = trainId === 'fuxing' ? modernStationTex : heritageStationTex;
    facadeMat.needsUpdate = true;

    if (trainId === 'steam') {
      canopyRoofMat.color.setHex(0x524236);
    } else if (trainId === 'green') {
      canopyRoofMat.color.setHex(0x9aa2aa);
    } else {
      canopyRoofMat.color.setHex(0xd8dfe6);
    }
  };

  const getContactWireZAtX = (worldX: number, travelDistM: number): number => {
    const shifted = worldX + travelDistM;
    const periodPos = ((shifted % CATENARY_CYCLE) + CATENARY_CYCLE) % CATENARY_CYCLE;
    const t = periodPos / CATENARY_SPAN;
    return t <= 1 ? STAGGER + (-STAGGER - STAGGER) * t : -STAGGER + (STAGGER - -STAGGER) * (t - 1);
  };

  const update = (travelDistM: number, stationX: number, _timeS: number, _trainId: TrainId) => {
    sleeperGroup.position.x = -(((travelDistM % SLEEPER_PITCH) + SLEEPER_PITCH) % SLEEPER_PITCH);
    jointGroup.position.x = -(((travelDistM % RAIL_JOINT_PITCH) + RAIL_JOINT_PITCH) % RAIL_JOINT_PITCH);
    catenaryGroup.position.x = -(((travelDistM % CATENARY_CYCLE) + CATENARY_CYCLE) % CATENARY_CYCLE);
    tracksideGroup.position.x = -(((travelDistM % SCENERY_LOOP) + SCENERY_LOOP) % SCENERY_LOOP);

    const ballastOff = (travelDistM / 11.67) % 1;
    ballastPBR.map.offset.x = ballastOff;
    ballastPBR.normalMap.offset.x = ballastOff;
    ballastPBR.roughnessMap.offset.x = ballastOff;

    const yardOff = (travelDistM / 10.37) % 1;
    yardSubgradePBR.map.offset.x = yardOff;
    yardSubgradePBR.normalMap.offset.x = yardOff;
    yardSubgradePBR.roughnessMap.offset.x = yardOff;

    const terrOff = (travelDistM / 15.0) % 1;
    terrainPBR.map.offset.x = terrOff;
    terrainPBR.normalMap.offset.x = terrOff;
    terrainPBR.roughnessMap.offset.x = terrOff;

    stationGroup.position.x = stationX;
    stationGroup.visible = Math.abs(stationX) < 420;
  };

  const dispose = () => {
    [
      ballastPBR,
      yardSubgradePBR,
      terrainPBR,
      concretePBR,
      sleeperConcretePBR,
      woodPBR,
      rustPBR,
      stoneWallPBR,
    ].forEach((set) => {
      set.map.dispose();
      set.normalMap.dispose();
      set.roughnessMap.dispose();
    });
    modernStationTex.dispose();
    heritageStationTex.dispose();
    signP1Mat.map?.dispose();
    signP23Mat.map?.dispose();
    signP4Mat.map?.dispose();
    ledBoardMat.map?.dispose();
  };

  return {
    group,
    stationGroup,
    setTrainEra,
    setSignalGreen,
    update,
    getContactWireZAtX,
    dispose,
  };
}
