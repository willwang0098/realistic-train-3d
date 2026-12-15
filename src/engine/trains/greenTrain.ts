import * as THREE from 'three';
import { RAIL_HALF_SPAN_M, RAIL_TOP_Y, type HotspotDefinition } from '../../types/train';
import type { TrainAudioEngine } from '../audioEngine';
import { loadScannedPBR } from '../realAssets';
import { createDF4BSideTexture, createYZ25BSideTexture } from '../textures';
import { createWheelset, type WheelsetInstance } from '../wheelFactory';
import { tagInteractive, type TrainBuilderResult, type TrainUpdateContext } from './types';

function createDF4BCrossSection(length: number, width: number, height: number): THREE.ExtrudeGeometry {
  const hw = width / 2;
  const shape = new THREE.Shape();
  // Bottom sill at y=0, roof crown at y=height
  shape.moveTo(-hw + 0.08, 0);
  shape.lineTo(hw - 0.08, 0);
  shape.lineTo(hw, 0.25);
  shape.lineTo(hw, height - 0.55);
  shape.quadraticCurveTo(hw, height - 0.12, hw - 0.45, height - 0.04);
  shape.quadraticCurveTo(0, height + 0.14, -(hw - 0.45), height - 0.04);
  shape.quadraticCurveTo(-hw, height - 0.12, -hw, height - 0.55);
  shape.lineTo(-hw, 0.25);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: length,
    bevelEnabled: true,
    bevelThickness: 0.04,
    bevelSize: 0.03,
    bevelSegments: 2,
  });
  geo.rotateY(Math.PI / 2);
  geo.translate(-length / 2, 0, 0);
  geo.computeVertexNormals();

  // Map clean longitudinal (u) and vertical (v) UVs so livery stripes & grilles align horizontally
  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    uv.setXY(i, (x + length / 2) / length, Math.max(0, Math.min(1, y / height)));
  }
  uv.needsUpdate = true;
  return geo;
}

function createHelicalSpringMesh(
  radius: number,
  height: number,
  turns: number,
  mat: THREE.Material
): THREE.Mesh {
  const pts: THREE.Vector3[] = [];
  const steps = turns * 10;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const ang = t * turns * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(ang) * radius, (t - 0.5) * height, Math.sin(ang) * radius));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  return new THREE.Mesh(new THREE.TubeGeometry(curve, steps, 0.024, 6, false), mat);
}

function addDetailedBogieFrame(
  parent: THREE.Group,
  centerX: number,
  axleOffsets: number[],
  wheelRadius: number,
  frameMat: THREE.Material,
  springMat: THREE.Material,
  is209T: boolean
): void {
  const axleY = RAIL_TOP_Y + wheelRadius;
  const frameLen = axleOffsets[axleOffsets.length - 1] - axleOffsets[0] + 1.15;

  for (const sign of [1, -1] as const) {
    const sideZ = sign * (RAIL_HALF_SPAN_M + 0.22);
    // Cast-steel longitudinal side frame beam
    const sideBeam = new THREE.Mesh(new THREE.BoxGeometry(frameLen, 0.22, 0.14), frameMat);
    sideBeam.position.set(centerX, axleY + 0.15, sideZ);
    sideBeam.castShadow = true;
    parent.add(sideBeam);

    // Axleboxes + primary helical coil springs at every axle
    for (const axOff of axleOffsets) {
      const ax = centerX + axOff;
      const axleBox = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.24, 0.18), frameMat);
      axleBox.position.set(ax, axleY, sideZ);
      axleBox.castShadow = true;
      parent.add(axleBox);

      const coil1 = createHelicalSpringMesh(0.065, 0.22, 4, springMat);
      coil1.position.set(ax - 0.14, axleY + 0.16, sideZ);
      const coil2 = createHelicalSpringMesh(0.065, 0.22, 4, springMat);
      coil2.position.set(ax + 0.14, axleY + 0.16, sideZ);
      parent.add(coil1, coil2);
    }

    // Center bolster secondary suspension (209T double coil springs + hydraulic damper)
    if (is209T) {
      const bolsterCoil1 = createHelicalSpringMesh(0.095, 0.34, 5, springMat);
      bolsterCoil1.position.set(centerX - 0.16, axleY + 0.12, sideZ + sign * 0.08);
      const bolsterCoil2 = createHelicalSpringMesh(0.095, 0.34, 5, springMat);
      bolsterCoil2.position.set(centerX + 0.16, axleY + 0.12, sideZ + sign * 0.08);
      parent.add(bolsterCoil1, bolsterCoil2);
    }
  }

  // Transverse bolster beam + traction motors (for Co-Co loco bogie)
  const bolster = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.26, 2.05), frameMat);
  bolster.position.set(centerX, axleY + 0.25, 0);
  parent.add(bolster);

  if (!is209T) {
    for (const axOff of axleOffsets) {
      const tm = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.95, 14).rotateX(Math.PI / 2), frameMat);
      tm.position.set(centerX + axOff - 0.28, axleY, 0);
      parent.add(tm);
    }
  }
}

export function buildGreenTrain(): TrainBuilderResult {
  const group = new THREE.Group();

  const df4Tex = createDF4BSideTexture();
  const yz25bTex = createYZ25BSideTexture();
  const metalPBR = loadScannedPBR('metal', 4, 2);

  const locoGreenMat = new THREE.MeshStandardMaterial({
    map: df4Tex,
    normalMap: metalPBR.normalMap,
    normalScale: new THREE.Vector2(0.28, 0.28),
    roughnessMap: metalPBR.roughnessMap,
    roughness: 0.46,
    metalness: 0.26,
  });
  const solidGreenMat = new THREE.MeshStandardMaterial({
    color: 0x1b472b,
    normalMap: metalPBR.normalMap,
    normalScale: new THREE.Vector2(0.22, 0.22),
    roughness: 0.46,
    metalness: 0.24,
  });
  const creamMat = new THREE.MeshStandardMaterial({
    color: 0xe8cf6d,
    roughness: 0.45,
    metalness: 0.12,
  });
  const darkChassisMat = new THREE.MeshStandardMaterial({
    color: 0x1e2226,
    metalness: 0.65,
    roughness: 0.52,
  });
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x9aa3ad,
    metalness: 0.86,
    roughness: 0.28,
  });
  const engineMetalMat = new THREE.MeshStandardMaterial({
    color: 0x4c5864,
    metalness: 0.78,
    roughness: 0.36,
  });
  const redAccentMat = new THREE.MeshStandardMaterial({
    color: 0xa82424,
    roughness: 0.42,
    metalness: 0.2,
  });
  const roofGreyMat = new THREE.MeshStandardMaterial({
    color: 0x454c54,
    roughness: 0.58,
    metalness: 0.32,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xcbe2f0,
    transparent: true,
    opacity: 0.34,
    roughness: 0.08,
    metalness: 0.12,
  });

  // Cutaway materials
  const engineHoodMat = locoGreenMat.clone();
  engineHoodMat.transparent = true;
  const coachWallMat = new THREE.MeshStandardMaterial({
    map: yz25bTex,
    normalMap: metalPBR.normalMap,
    normalScale: new THREE.Vector2(0.22, 0.22),
    roughness: 0.44,
    metalness: 0.24,
    transparent: true,
  });
  const coachRoofMat = roofGreyMat.clone();
  coachRoofMat.transparent = true;
  const cabRoofMat = solidGreenMat.clone();
  cabRoofMat.transparent = true;

  // ================================================================
  // PART A: DONGFENG DF4B DIESEL LOCOMOTIVE (x: +0.6m to +19.2m)
  // ================================================================
  const locoCenterX = 9.9;
  const locoLen = 18.6;
  const locoR = 0.525; // 1050mm real DF4 wheel diameter!

  const wheelSets: WheelsetInstance[] = [];

  // Co-Co Bogie 1 (Front, centered at x=14.9) & Bogie 2 (Rear, centered at x=4.9)
  const locoBogieCenters = [14.9, 4.9];
  const cocoOffsets = [-1.8, 0, 1.8];
  for (const bx of locoBogieCenters) {
    for (const off of cocoOffsets) {
      const ws = createWheelset({
        radius: locoR,
        style: 'solid',
        hubColor: 0x262b30,
      });
      ws.group.position.x = bx + off;
      tagInteractive(ws.group, 'wheels', '东风4B 三轴转向架与轮轨接触');
      group.add(ws.group);
      wheelSets.push(ws);
    }
    addDetailedBogieFrame(group, bx, cocoOffsets, locoR, darkChassisMat, steelMat, false);
  }

  // Main underframe sill & massive slung diesel fuel tank + air reservoirs
  const locoUnderframe = new THREE.Mesh(new THREE.BoxGeometry(locoLen, 0.34, 3.16), darkChassisMat);
  locoUnderframe.position.set(locoCenterX, 1.24, 0);
  locoUnderframe.castShadow = true;
  group.add(locoUnderframe);

  const fuelTank = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.72, 2.35), darkChassisMat);
  fuelTank.position.set(locoCenterX, 0.72, 0);
  fuelTank.castShadow = true;
  group.add(fuelTank);

  for (const sign of [1, -1] as const) {
    const airTank = new THREE.Mesh(
      new THREE.CylinderGeometry(0.19, 0.19, 2.2, 16).rotateZ(Math.PI / 2),
      darkChassisMat
    );
    airTank.position.set(locoCenterX, 0.88, sign * 1.28);
    group.add(airTank);
  }

  // Front & Rear Pilots (排障器) + 13号车钩 + Red/Yellow Brake Hoses
  for (const endSign of [1, -1] as const) {
    const endX = locoCenterX + endSign * (locoLen / 2 + 0.05);
    const pilot = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.56, 2.9), redAccentMat);
    pilot.position.set(endX + endSign * 0.12, 0.62, 0);
    pilot.rotation.z = endSign * 0.18;
    group.add(pilot);

    const couplerHead = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.28, 0.34), darkChassisMat);
    couplerHead.position.set(endX + endSign * 0.25, 1.15, 0);
    group.add(couplerHead);

    // Coiled air brake hoses
    for (const zSide of [-0.42, 0.42]) {
      const hoseCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(endX + endSign * 0.05, 1.1, zSide),
        new THREE.Vector3(endX + endSign * 0.22, 0.75, zSide * 0.8),
        new THREE.Vector3(endX + endSign * 0.12, 0.55, zSide * 0.5),
      ]);
      const hose = new THREE.Mesh(
        new THREE.TubeGeometry(hoseCurve, 10, 0.025, 6, false),
        zSide > 0 ? redAccentMat : creamMat
      );
      group.add(hose);
    }
  }

  // Central Engine Room Body (extruded authentic DF4 cross section, cutaway-capable!)
  const engineBayGeo = createDF4BCrossSection(12.2, 3.24, 3.05);
  const engineBay = new THREE.Mesh(engineBayGeo, engineHoodMat);
  engineBay.position.set(locoCenterX, 1.4, 0);
  engineBay.castShadow = true;
  tagInteractive(engineBay, 'engine', '透视观察 V16 柴油机室');
  group.add(engineBay);

  // ==========================
  // EXPOSED 16V240ZJB V16 DIESEL ENGINE & COOLING FANS INSIDE ENGINE ROOM
  // ==========================
  const dieselGroup = new THREE.Group();
  dieselGroup.position.set(locoCenterX, 1.55, 0);
  group.add(dieselGroup);

  const engineBlock = new THREE.Mesh(new THREE.BoxGeometry(5.6, 1.15, 1.25), engineMetalMat);
  engineBlock.position.set(-0.6, 0.65, 0);
  engineBlock.castShadow = true;
  dieselGroup.add(engineBlock);

  // 8 pairs of V-angled cylinder head covers (V16!)
  for (let i = 0; i < 8; i++) {
    const cx = -2.9 + i * 0.65;
    for (const side of [1, -1] as const) {
      const cylHead = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.42, 0.42), redAccentMat);
      cylHead.position.set(cx, 1.38, side * 0.42);
      cylHead.rotation.x = side * 0.42;
      dieselGroup.add(cylHead);
    }
  }

  // Main traction generator drum + turbocharger
  const alternator = new THREE.Mesh(
    new THREE.CylinderGeometry(0.72, 0.72, 1.45, 24).rotateZ(Math.PI / 2),
    steelMat
  );
  alternator.position.set(3.0, 0.78, 0);
  dieselGroup.add(alternator);

  const exhaustManifold = new THREE.Mesh(
    new THREE.CylinderGeometry(0.22, 0.22, 4.8, 16).rotateZ(Math.PI / 2),
    darkChassisMat
  );
  exhaustManifold.position.set(-0.6, 1.78, 0);
  dieselGroup.add(exhaustManifold);
  tagInteractive(dieselGroup, 'engine', '16V240ZJB 柴油机与主发电机');

  // Roof Radiator Grilles & 2 Spinning Cooling Fans
  const coolingFans: THREE.Group[] = [];
  for (const fx of [locoCenterX - 3.6, locoCenterX - 1.4]) {
    const grilleRim = new THREE.Mesh(new THREE.CylinderGeometry(0.78, 0.82, 0.14, 24), darkChassisMat);
    grilleRim.position.set(fx, 4.54, 0);
    group.add(grilleRim);

    const fanHub = new THREE.Group();
    fanHub.position.set(fx, 4.52, 0);
    for (let b = 0; b < 6; b++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.025, 0.16), steelMat);
      blade.rotation.y = (b / 6) * Math.PI * 2;
      blade.rotation.x = 0.28;
      blade.position.set(Math.cos(blade.rotation.y) * 0.34, 0, Math.sin(blade.rotation.y) * 0.34);
      fanHub.add(blade);
    }
    group.add(fanHub);
    coolingFans.push(fanHub);
  }

  // Roof Diesel Exhaust Stack
  const exhaustStack = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.28, 0.56), darkChassisMat);
  exhaustStack.position.set(locoCenterX + 1.4, 4.58, 0);
  group.add(exhaustStack);

  // ==========================
  // FRONT & REAR STREAMLINED CAB NOSES + INTERIOR COCKPIT + HEADLIGHTS + WIPERS
  // ==========================
  const frontCabX = 17.6;
  const rearCabX = 2.2;

  const cabNoseGeo = createDF4BCrossSection(3.2, 3.24, 3.05);
  const frontCabShell = new THREE.Mesh(cabNoseGeo, cabRoofMat);
  frontCabShell.position.set(frontCabX, 1.4, 0);
  frontCabShell.castShadow = true;
  group.add(frontCabShell);

  const rearCabShell = new THREE.Mesh(cabNoseGeo, solidGreenMat);
  rearCabShell.position.set(rearCabX, 1.4, 0);
  rearCabShell.castShadow = true;
  group.add(rearCabShell);

  // Authentic sloped front nose cone & twin recessed windshields proudly mounted at front cab face (x = 19.22+)
  const frontMaskMat = new THREE.MeshStandardMaterial({ color: 0x163b23, roughness: 0.44, metalness: 0.18 });
  const frontDarkGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x101c28,
    metalness: 0.2,
    roughness: 0.08,
    clearcoat: 0.9,
    transparent: true,
    opacity: 0.72,
  });

  const noseUpper = new THREE.Mesh(new THREE.BoxGeometry(0.58, 1.42, 3.22), frontMaskMat);
  noseUpper.position.set(19.34, 2.08, 0);
  noseUpper.rotation.z = -0.14;
  group.add(noseUpper);

  const noseStripe = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.24, 3.26), creamMat);
  noseStripe.position.set(19.36, 1.9, 0);
  noseStripe.rotation.z = -0.14;
  group.add(noseStripe);

  // Classic Chinese Railway Red Star / Winged Front Emblem
  const frontBadge = new THREE.Mesh(
    new THREE.CylinderGeometry(0.18, 0.18, 0.08, 16).rotateZ(Math.PI / 2),
    redAccentMat
  );
  frontBadge.position.set(19.62, 1.9, 0);
  const badgeRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.19, 0.025, 8, 20).rotateY(Math.PI / 2),
    creamMat
  );
  badgeRing.position.set(19.66, 1.9, 0);
  group.add(frontBadge, badgeRing);

  // Twin proud recessed windshields + rubber frames + overhanging sun visors + interactive wipers
  const wiperArms: THREE.Group[] = [];
  for (const sign of [1, -1] as const) {
    const wsFrame = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.96, 1.24), darkChassisMat);
    wsFrame.position.set(19.22, 3.42, sign * 0.72);
    wsFrame.rotation.z = 0.16;
    const wsGlass = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.82, 1.1), frontDarkGlassMat);
    wsGlass.position.set(19.25, 3.42, sign * 0.72);
    wsGlass.rotation.z = 0.16;
    group.add(wsFrame, wsGlass);

    // Sun visor above windshield
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.06, 1.3), frontMaskMat);
    visor.position.set(19.32, 3.94, sign * 0.72);
    visor.rotation.z = -0.14;
    group.add(visor);

    // Articulated wiper blade clearly visible on windshield
    const wiperPivot = new THREE.Group();
    wiperPivot.position.set(19.36, 2.98, sign * 0.72);
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.66, 0.045), steelMat);
    blade.position.y = 0.33;
    wiperPivot.add(blade);
    tagInteractive(wiperPivot, 'wipers', '开关前窗雨刷');
    group.add(wiperPivot);
    wiperArms.push(wiperPivot);
  }

  // Twin Recessed Headlamps with Chrome Bezels + Marker Lamps
  const df4HeadlampMat = new THREE.MeshStandardMaterial({
    color: 0xfff8dc,
    emissive: 0xffe49e,
    emissiveIntensity: 1.8,
  });
  for (const zOff of [-0.24, 0.24]) {
    const hlRing = new THREE.Mesh(
      new THREE.CylinderGeometry(0.16, 0.17, 0.18, 18).rotateZ(Math.PI / 2),
      steelMat
    );
    hlRing.position.set(19.6, 2.52, zOff);
    const hlLens = new THREE.Mesh(new THREE.CircleGeometry(0.135, 16).rotateY(Math.PI / 2), df4HeadlampMat);
    hlLens.position.set(19.695, 2.52, zOff);
    group.add(hlRing, hlLens);
  }
  // Lower red/white corner marker lamps
  for (const zSign of [1, -1] as const) {
    const marker = new THREE.Mesh(
      new THREE.CylinderGeometry(0.08, 0.08, 0.1, 12).rotateZ(Math.PI / 2),
      redAccentMat
    );
    marker.position.set(19.65, 1.54, zSign * 1.18);
    group.add(marker);
  }
  tagInteractive(noseUpper, 'headlight', '机车前照灯');

  const df4HeadSpot = new THREE.SpotLight(0xffe6a3, 10, 48, Math.PI / 6, 0.5, 1.1);
  df4HeadSpot.position.set(19.55, 2.5, 0);
  df4HeadSpot.target.position.set(36, 0.2, 0);
  group.add(df4HeadSpot, df4HeadSpot.target);

  // Two-tone Roof Air Horn (风笛)
  const hornGroup = new THREE.Group();
  hornGroup.position.set(18.1, 4.56, 0.45);
  for (const [len, zO] of [
    [0.52, -0.08],
    [0.38, 0.08],
  ] as const) {
    const trumpet = new THREE.Mesh(
      new THREE.CylinderGeometry(0.08, 0.03, len, 12).rotateZ(-Math.PI / 2),
      steelMat
    );
    trumpet.position.set(0.15, 0.08, zO);
    hornGroup.add(trumpet);
  }
  tagInteractive(hornGroup, 'whistle', '东风内燃机车风笛鸣笛');
  group.add(hornGroup);

  // Driver's Cab Interior & Openable Cab Door (on platform side +Z)
  const cabInterior = new THREE.Group();
  cabInterior.position.set(17.95, 1.65, 0);
  group.add(cabInterior);

  const cabDesk = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.85, 2.55), darkChassisMat);
  cabDesk.position.set(0.55, 0.52, 0);
  const throttleWheel = new THREE.Mesh(
    new THREE.TorusGeometry(0.18, 0.025, 8, 18).rotateY(Math.PI / 2),
    steelMat
  );
  throttleWheel.position.set(0.24, 1.05, 0.58);
  const brakeValve = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.26, 8), redAccentMat);
  brakeValve.position.set(0.28, 1.05, 0.15);
  const driverSeat = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.72, 0.48), redAccentMat);
  driverSeat.position.set(-0.22, 0.48, 0.62);
  cabInterior.add(cabDesk, throttleWheel, brakeValve, driverSeat);
  tagInteractive(cabDesk, 'cab', '查看内燃机车驾驶室');

  const cabDoorPivot = new THREE.Group();
  cabDoorPivot.position.set(16.35, 2.48, 1.63);
  const cabDoorLeaf = new THREE.Mesh(new THREE.BoxGeometry(0.78, 1.92, 0.08), solidGreenMat);
  cabDoorLeaf.position.set(0.39, 0, 0);
  const cabDoorWin = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.62, 0.1), glassMat);
  cabDoorWin.position.set(0.39, 0.35, 0);
  cabDoorPivot.add(cabDoorLeaf, cabDoorWin);
  tagInteractive(cabDoorPivot, 'door', '开关驾驶室与客车车门');
  group.add(cabDoorPivot);

  // ================================================================
  // PART B: YZ25B GREEN PASSENGER COACH (x: -22.8m to -0.3m)
  // ================================================================
  const coachCenterX = -11.55;
  const coachLen = 22.4;
  const coachR = 0.457; // 915mm real 25B wheel diameter

  // Vestibule Accordion Bellows (折棚风挡) connecting DF4B and YZ25B
  const vestibule = new THREE.Mesh(new THREE.BoxGeometry(1.15, 2.45, 1.55), darkChassisMat);
  vestibule.position.set(0.15, 2.55, 0);
  group.add(vestibule);

  // 209T Bogies (x = -4.2 and x = -18.9)
  const coachBogieCenters = [-4.2, -18.9];
  const bogie209Offsets = [-1.2, 1.2];
  for (const bx of coachBogieCenters) {
    for (const off of bogie209Offsets) {
      const ws = createWheelset({
        radius: coachR,
        style: 'solid',
        hubColor: 0x2a2f35,
      });
      ws.group.position.x = bx + off;
      tagInteractive(ws.group, 'wheels', '209T 客车转向架与轮轨接触');
      group.add(ws.group);
      wheelSets.push(ws);
    }
    addDetailedBogieFrame(group, bx, bogie209Offsets, coachR, darkChassisMat, steelMat, true);
  }

  // Coach Underframe, Battery Boxes & Air Reservoirs
  const coachUnderframe = new THREE.Mesh(new THREE.BoxGeometry(coachLen, 0.24, 3.04), darkChassisMat);
  coachUnderframe.position.set(coachCenterX, 1.18, 0);
  coachUnderframe.castShadow = true;
  group.add(coachUnderframe);

  for (const bx of [-9.5, -13.6]) {
    const equipBox = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.56, 2.4), darkChassisMat);
    equipBox.position.set(bx, 0.86, 0);
    group.add(equipBox);
  }

  // Coach Floor & Full Nostalgic 25B Interior (Facing Green Vinyl Bench Seats, Tea Tables, Thermos, Luggage Racks, Ceiling Fans)
  const coachFloor = new THREE.Mesh(new THREE.BoxGeometry(coachLen - 0.3, 0.08, 2.9), roofGreyMat);
  coachFloor.position.set(coachCenterX, 1.32, 0);
  coachFloor.receiveShadow = true;
  group.add(coachFloor);

  const vinylSeatMat = new THREE.MeshStandardMaterial({ color: 0x206844, roughness: 0.65 });
  const tableWoodMat = new THREE.MeshStandardMaterial({ color: 0x9b6d3f, roughness: 0.55 });
  const mugMat = new THREE.MeshStandardMaterial({ color: 0xf4f5f6, roughness: 0.25 });
  const thermosMat = new THREE.MeshStandardMaterial({ color: 0xb92b27, roughness: 0.3 });

  for (let bay = 0; bay < 7; bay++) {
    const bayX = -3.8 - bay * 2.55;
    // Left (3-seat) & Right (2-seat) facing benches + small tea tables between them
    for (const zSide of [-0.72, 0.84]) {
      const seatWidth = zSide < 0 ? 1.18 : 0.88;
      const seatA = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.44, seatWidth), vinylSeatMat);
      seatA.position.set(bayX - 0.55, 1.56, zSide);
      const backA = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.68, seatWidth), vinylSeatMat);
      backA.position.set(bayX - 0.78, 1.98, zSide);

      const seatB = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.44, seatWidth), vinylSeatMat);
      seatB.position.set(bayX + 0.55, 1.56, zSide);
      const backB = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.68, seatWidth), vinylSeatMat);
      backB.position.set(bayX + 0.78, 1.98, zSide);

      group.add(seatA, backA, seatB, backB);
    }

    // Small window tea table + white enamel mug + red thermos
    const teaTable = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.05, 0.64), tableWoodMat);
    teaTable.position.set(bayX, 2.02, 1.05);
    const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.09, 10), mugMat);
    mug.position.set(bayX - 0.08, 2.09, 1.12);
    const thermos = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.058, 0.24, 12), thermosMat);
    thermos.position.set(bayX + 0.08, 2.16, 1.18);
    group.add(teaTable, mug, thermos);
  }

  // Overhead aluminum luggage racks along both sides
  for (const zSide of [-1.05, 1.05]) {
    const rack = new THREE.Mesh(new THREE.BoxGeometry(coachLen - 3.6, 0.04, 0.55), steelMat);
    rack.position.set(coachCenterX, 3.38, zSide);
    group.add(rack);
  }

  // Oscillating Ceiling Fans down center aisle
  const ceilingFans: THREE.Group[] = [];
  for (const cx of [-6.0, -11.5, -17.0]) {
    const fan = new THREE.Group();
    fan.position.set(cx, 3.85, 0);
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.22, 8), steelMat);
    stem.position.y = 0.11;
    const cage = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.015, 6, 18).rotateX(Math.PI / 2), steelMat);
    fan.add(stem, cage);
    for (let b = 0; b < 3; b++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.015, 0.08), steelMat);
      blade.rotation.y = (b / 3) * Math.PI * 2;
      fan.add(blade);
    }
    group.add(fan);
    ceilingFans.push(fan);
  }
  // Warm interior cabin illumination so seats & tea tables show softly through the glass windows!
  const coachCabinLight = new THREE.PointLight(0xffe1a6, 3.6, 16, 1.4);
  coachCabinLight.position.set(coachCenterX, 3.45, 0);
  group.add(coachCabinLight);

  // Corrugated 3D longitudinal roof ribs along 25B arched roof
  for (const rz of [-1.05, -0.7, -0.35, 0, 0.35, 0.7, 1.05]) {
    const rib = new THREE.Mesh(new THREE.BoxGeometry(coachLen - 0.6, 0.032, 0.045), roofGreyMat);
    const archOffset = (1 - (rz / 1.4) * (rz / 1.4)) * 0.14;
    rib.position.set(coachCenterX, 4.38 + archOffset, rz);
    group.add(rib);
  }

  // 3D Raised Radiator Intake Louver Frames & Handrails along DF4B Engine Bay
  for (const sign of [1, -1] as const) {
    for (const gx of [6.5, 8.2, 9.9, 11.6, 13.3]) {
      const louverFrame = new THREE.Mesh(new THREE.BoxGeometry(1.18, 1.12, 0.08), darkChassisMat);
      louverFrame.position.set(gx, 3.12, sign * 1.63);
      group.add(louverFrame);
    }
    // Cab boarding vertical grab rails
    const grabRail = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 1.65, 8), steelMat);
    grabRail.position.set(16.28, 2.32, sign * 1.67);
    group.add(grabRail);
  }

  tagInteractive(coachFloor, 'cabin', '查看 25B 硬座车厢内部');

  // Coach Far Wall, End Walls, Corrugated Arched Roof & Cutaway Near Wall
  const farCoachWall = new THREE.Mesh(new THREE.BoxGeometry(coachLen, 2.65, 0.1), coachWallMat.clone());
  (farCoachWall.material as THREE.MeshStandardMaterial).transparent = false;
  farCoachWall.position.set(coachCenterX, 2.65, -1.48);
  farCoachWall.castShadow = true;
  group.add(farCoachWall);

  const coachEndFront = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.65, 3.04), solidGreenMat);
  coachEndFront.position.set(coachCenterX + coachLen / 2 - 0.06, 2.65, 0);
  const coachEndRear = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.65, 3.04), solidGreenMat);
  coachEndRear.position.set(coachCenterX - coachLen / 2 + 0.06, 2.65, 0);
  group.add(coachEndFront, coachEndRear);

  // Near Wall (segmented cleanly to leave openable vestibule door bay at front x=-1.1 and rear x=-22.0)
  const nearBodyCenter = new THREE.Mesh(new THREE.BoxGeometry(19.2, 2.65, 0.1), coachWallMat);
  nearBodyCenter.position.set(coachCenterX, 2.65, 1.48);
  nearBodyCenter.castShadow = true;
  tagInteractive(nearBodyCenter, 'cutaway', '透视绿皮客车内部');
  group.add(nearBodyCenter);

  // Arched Roof Crown (ExtrudeGeometry) + Roof Garland Ventilators
  const coachRoofGeo = createDF4BCrossSection(coachLen, 3.08, 0.56);
  const coachRoof = new THREE.Mesh(coachRoofGeo, coachRoofMat);
  coachRoof.position.set(coachCenterX, 3.92, 0);
  coachRoof.castShadow = true;
  tagInteractive(coachRoof, 'cutaway', '透视车顶看绿皮车内');
  group.add(coachRoof);

  for (let vx = -20; vx <= -3; vx += 3.4) {
    const vent = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.19, 0.16, 12), roofGreyMat);
    vent.position.set(vx, 4.54, 0.35);
    group.add(vent);
  }

  // Interactive Double-Pane Sash Windows along Near Side (+Z)
  const movableWindowPanes: THREE.Mesh[] = [];
  const winBaseY = 2.62;
  for (let w = 0; w < 8; w++) {
    const wx = -3.4 - w * 2.32;
    for (const zSide of [1.49, -1.49]) {
      // Aluminum outer window frame
      const frame = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.98, 0.12), steelMat);
      frame.position.set(wx, 2.86, zSide);
      group.add(frame);

      // Upper fixed pane
      const upperGlass = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.42, 0.14), glassMat);
      upperGlass.position.set(wx, 3.09, zSide);
      group.add(upperGlass);

      // Lower movable sash (on near side interactive!)
      const lowerSash = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.44, 0.15), glassMat);
      lowerSash.position.set(wx, winBaseY, zSide);
      if (zSide > 0) {
        tagInteractive(lowerSash, 'windows', '推拉打开绿皮车车窗');
        movableWindowPanes.push(lowerSash);
      }
      group.add(lowerSash);
    }
  }

  // Interactive Vestibule Folding Doors + Deploying Boarding Steps (Front & Rear of 25B)
  const coachDoorPivots: THREE.Group[] = [];
  const coachStepFlaps: THREE.Mesh[] = [];
  for (const dx of [-1.25, -21.85]) {
    const doorPivot = new THREE.Group();
    doorPivot.position.set(dx - 0.45, 2.55, 1.48);
    const doorLeaf = new THREE.Mesh(new THREE.BoxGeometry(0.92, 2.15, 0.08), solidGreenMat);
    doorLeaf.position.set(0.46, 0, 0);
    const doorGlass = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.72, 0.11), glassMat);
    doorGlass.position.set(0.46, 0.35, 0);
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.18, 0.09), creamMat);
    stripe.position.set(0.46, -0.35, 0);
    doorPivot.add(doorLeaf, doorGlass, stripe);
    tagInteractive(doorPivot, 'door', '开关 25B 客车折叠车门与踏板');
    group.add(doorPivot);
    coachDoorPivots.push(doorPivot);

    // Lower steel folding boarding steps
    const step = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.08, 0.42), steelMat);
    step.position.set(dx, 0.92, 1.6);
    group.add(step);
    coachStepFlaps.push(step);
  }

  const hotspots: HotspotDefinition[] = [
    {
      id: 'green-whistle',
      trainId: 'green',
      label: '东风风笛',
      description: '拉响经典双音铁路空气风笛',
      localPosition: [18.1, 4.75, 0.45],
      actionKey: 'whistle',
    },
    {
      id: 'green-engine',
      trainId: 'green',
      label: 'V16 柴油机室',
      description: '透视机车内部 16 缸柴油机与散热风扇',
      localPosition: [9.9, 3.1, 1.65],
      actionKey: 'engine',
    },
    {
      id: 'green-cab',
      trainId: 'green',
      label: '机车驾驶室',
      description: '查看调速手轮、制动阀与风压表',
      localPosition: [17.9, 3.15, 1.2],
      actionKey: 'cab',
    },
    {
      id: 'green-door',
      trainId: 'green',
      label: '客车门与踏板',
      description: '打开折页门并放下登车踏板',
      localPosition: [-1.25, 2.35, 1.55],
      actionKey: 'door',
    },
    {
      id: 'green-windows',
      trainId: 'green',
      label: '推拉车窗与内饰',
      description: '推开绿皮车上下车窗，查看硬座与茶缸',
      localPosition: [-10.4, 2.86, 1.55],
      actionKey: 'windows',
    },
    {
      id: 'green-wheels',
      trainId: 'green',
      label: '209T 转向架',
      description: '贴近轨道观察弹簧悬挂与轮轨接触',
      localPosition: [-4.2, 0.65, 1.05],
      actionKey: 'wheels',
    },
  ];

  let lastJointBucket = 0;
  let exhaustTimer = 0;
  let doorAnim = 0;
  let winAnim = 0;
  let wiperTime = 0;

  const triggerActionEffect = (
    action: string,
    { audio }: { audio: TrainAudioEngine }
  ) => {
    if (action === 'whistle') {
      audio.playWhistle('green');
    }
  };

  const update = (ctx: TrainUpdateContext) => {
    const { dt, timeS, speedMs, travelDistM, state, particles, audio } = ctx;

    // 1. Exact wheel rolling & brake shoe clamping
    for (const ws of wheelSets) {
      ws.axleGroup.rotation.z -= (speedMs * dt) / ws.radius;
      ws.brakeShoes.forEach((shoe, idx) => {
        const restX = ws.brakeShoeRestOffsets[idx];
        const targetX = state.braking ? restX + 0.04 : restX;
        shoe.position.x = THREE.MathUtils.lerp(shoe.position.x, targetX, Math.min(1, dt * 10));
      });
    }

    // 2. Authentic "况且—况且" rail-joint clickety-clack synced every 25m
    const jointBucket = Math.floor(travelDistM / 25);
    if (jointBucket !== lastJointBucket) {
      lastJointBucket = jointBucket;
      if (speedMs > 1.2) {
        audio.playRailJointClack();
      }
    }

    // 3. Roof radiator fans + cabin ceiling fans + diesel exhaust plume
    const fanSpeed = 2.5 + (speedMs / 33) * 14;
    for (const f of coolingFans) {
      f.rotation.y += fanSpeed * dt;
    }
    for (const cf of ceilingFans) {
      cf.rotation.y += 4.5 * dt;
    }

    exhaustTimer += dt;
    const exhaustInterval = speedMs > 1 ? 0.09 : 0.25;
    if (exhaustTimer > exhaustInterval) {
      exhaustTimer = 0;
      particles.spawnSteam(
        new THREE.Vector3(locoCenterX + 1.4, 4.74, 0),
        new THREE.Vector3(-0.3, 1.2 + (speedMs / 33) * 1.4, (Math.random() - 0.5) * 0.3),
        {
          startScale: 0.22,
          endScale: 1.45,
          maxAge: 1.5,
          opacity: speedMs > 1 ? 0.34 : 0.2,
          tint: 0x9aa2ab,
        }
      );
    }

    // 4. Cutaway transparency (Engine Room & Passenger Coach)
    const engineTargetOp = state.engineHoodOpen || state.cutawayMode ? 0.16 : 1.0;
    engineHoodMat.opacity = THREE.MathUtils.lerp(engineHoodMat.opacity, engineTargetOp, Math.min(1, dt * 8));
    engineHoodMat.depthWrite = engineHoodMat.opacity > 0.85;

    const coachTargetOp = state.cutawayMode ? 0.16 : 1.0;
    coachWallMat.opacity = THREE.MathUtils.lerp(coachWallMat.opacity, coachTargetOp, Math.min(1, dt * 8));
    coachRoofMat.opacity = THREE.MathUtils.lerp(coachRoofMat.opacity, state.cutawayMode ? 0.1 : 1.0, Math.min(1, dt * 8));
    cabRoofMat.opacity = THREE.MathUtils.lerp(cabRoofMat.opacity, state.cutawayMode ? 0.25 : 1.0, Math.min(1, dt * 8));
    coachWallMat.depthWrite = coachWallMat.opacity > 0.85;
    coachRoofMat.depthWrite = coachRoofMat.opacity > 0.85;
    cabRoofMat.depthWrite = cabRoofMat.opacity > 0.85;

    // 5. Folding Doors & Boarding Steps + Cab Door
    doorAnim = THREE.MathUtils.lerp(doorAnim, state.doorsOpen ? 1 : 0, Math.min(1, dt * 7));
    cabDoorPivot.rotation.y = -doorAnim * 1.45;
    for (const dp of coachDoorPivots) {
      dp.rotation.y = doorAnim * 1.48;
    }
    for (const st of coachStepFlaps) {
      st.position.z = 1.55 + doorAnim * 0.24;
      st.position.y = 1.02 - doorAnim * 0.18;
    }

    // 6. Sliding Sash Windows
    winAnim = THREE.MathUtils.lerp(winAnim, state.windowsOpen ? 1 : 0, Math.min(1, dt * 8));
    for (const pane of movableWindowPanes) {
      pane.position.y = winBaseY + winAnim * 0.36;
    }

    // 7. Windshield Wipers
    if (state.wipersActive) {
      wiperTime += dt * 4.2;
      const sweep = Math.sin(wiperTime) * 0.68;
      for (const w of wiperArms) {
        w.rotation.x = sweep;
      }
    } else {
      for (const w of wiperArms) {
        w.rotation.x = THREE.MathUtils.lerp(w.rotation.x, -0.5, Math.min(1, dt * 8));
      }
    }

    // 8. Headlights
    df4HeadSpot.intensity = state.headlightsOn ? 11 : 0;
    df4HeadlampMat.emissiveIntensity = state.headlightsOn ? 2.2 : 0.12;
    void timeS;
  };

  const dispose = () => {
    df4Tex.dispose();
    yz25bTex.dispose();
    metalPBR.map.dispose();
    metalPBR.normalMap.dispose();
    metalPBR.roughnessMap.dispose();
  };

  return {
    group,
    hotspots,
    triggerActionEffect,
    update,
    dispose,
  };
}
