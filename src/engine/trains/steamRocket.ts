import * as THREE from 'three';
import { RAIL_HALF_SPAN_M, RAIL_TOP_Y, type HotspotDefinition } from '../../types/train';
import type { TrainAudioEngine } from '../audioEngine';
import type { ParticleSystem } from '../particles';
import { loadPhotoMap, loadScannedPBR } from '../realAssets';
import {
  createPressureGaugeTexture,
  createWeatheredIronMaps,
  createWoodTexture,
} from '../textures';
import { createWheelset, type WheelsetInstance } from '../wheelFactory';
import { tagInteractive, type TrainBuilderResult, type TrainUpdateContext } from './types';

function createVaultedRoofGeo(length: number, width: number, archH: number): THREE.ExtrudeGeometry {
  const hw = width / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, 0);
  shape.quadraticCurveTo(0, archH, hw, 0);
  shape.lineTo(hw, 0.06);
  shape.quadraticCurveTo(0, archH + 0.06, -hw, 0.06);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, { depth: length, bevelEnabled: false });
  geo.rotateY(Math.PI / 2);
  geo.translate(-length / 2, 0, 0);
  geo.computeVertexNormals();
  return geo;
}

function addCastBogieFrame(
  parent: THREE.Group,
  centerX: number,
  axleOffsets: number[],
  wheelR: number,
  ironMat: THREE.Material,
  steelMat: THREE.Material
): void {
  const axleY = RAIL_TOP_Y + wheelR;
  const len = axleOffsets[axleOffsets.length - 1] - axleOffsets[0] + 1.05;
  for (const sign of [1, -1] as const) {
    const z = sign * (RAIL_HALF_SPAN_M + 0.21);
    const beam = new THREE.Mesh(new THREE.BoxGeometry(len, 0.2, 0.13), ironMat);
    beam.position.set(centerX, axleY + 0.12, z);
    beam.castShadow = true;
    parent.add(beam);

    for (const off of axleOffsets) {
      const axBox = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.16), ironMat);
      axBox.position.set(centerX + off, axleY, z);
      parent.add(axBox);
    }

    const coil = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.26, 12), steelMat);
    coil.position.set(centerX, axleY + 0.08, z + sign * 0.05);
    parent.add(coil);
  }
}

export function buildSteamRocketTrain(): TrainBuilderResult {
  const group = new THREE.Group();

  const ironMaps = createWeatheredIronMaps();
  const woodTex = createWoodTexture('#4c331f', '#2b1b0e');
  const gaugeTex = createPressureGaugeTexture();
  const metalPBR = loadScannedPBR('metal', 3, 2);
  const woodPBR = loadScannedPBR('wood', 2, 2);
  const coalFirePhoto = loadPhotoMap('coal_fire.jpg', 1, 1);

  // Heavy matte soot-black riveted boiler iron with real scanned forged-steel normal & roughness maps!
  const boilerIronMat = new THREE.MeshStandardMaterial({
    map: ironMaps.map,
    normalMap: metalPBR.normalMap,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughnessMap: metalPBR.roughnessMap,
    metalness: 0.78,
    roughness: 0.52,
  });
  const chassisIronMat = new THREE.MeshStandardMaterial({
    color: 0x1a1d22,
    normalMap: metalPBR.normalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughnessMap: metalPBR.roughnessMap,
    metalness: 0.82,
    roughness: 0.54,
  });
  const machinedSteelMat = new THREE.MeshStandardMaterial({
    color: 0xc2cbd4,
    metalness: 0.94,
    roughness: 0.18,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xc99c3e,
    metalness: 0.88,
    roughness: 0.24,
  });
  const copperMat = new THREE.MeshStandardMaterial({
    color: 0xa65c34,
    metalness: 0.82,
    roughness: 0.3,
  });
  const crimsonWheelAccent = new THREE.MeshStandardMaterial({
    color: 0x7c1d1d,
    metalness: 0.45,
    roughness: 0.42,
  });
  const whiteTrimMat = new THREE.MeshStandardMaterial({
    color: 0xe6e8eb,
    roughness: 0.45,
    metalness: 0.1,
  });
  const heritageGreenMat = new THREE.MeshStandardMaterial({
    color: 0x203527,
    roughness: 0.46,
    metalness: 0.22,
  });
  const oakMat = new THREE.MeshStandardMaterial({
    map: woodPBR.map,
    normalMap: woodPBR.normalMap,
    roughnessMap: woodPBR.roughnessMap,
    roughness: 0.82,
    metalness: 0.05,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x22303c,
    transparent: true,
    opacity: 0.42,
    roughness: 0.08,
    metalness: 0.18,
  });

  // Cutaway transparent shells
  const cabShellMat = boilerIronMat.clone();
  cabShellMat.transparent = true;
  const coachSideMat = heritageGreenMat.clone();
  coachSideMat.transparent = true;
  const coachRoofMat = chassisIronMat.clone();
  coachRoofMat.transparent = true;

  // ================================================================
  // 1. 2-6-2 HEAVY STEAM LOCOMOTIVE RUNNING GEAR (3 COUPLED BIG DRIVERS + PONY + TRAILING)
  // ================================================================
  const driveR = 0.75; // 1.50m diameter authentic heavy steam driving wheels!
  const driveAxleY = RAIL_TOP_Y + driveR;
  const driverXs = [10.2, 8.45, 6.7];
  const crankR = 0.30;

  const wheelSets: WheelsetInstance[] = [];
  const driverWheelSets: WheelsetInstance[] = [];

  // Leading pony truck
  const ponyWs = createWheelset({ radius: 0.43, style: 'spoked', spokeCount: 10, hubColor: 0x6e1a1a });
  ponyWs.group.position.x = 12.6;
  tagInteractive(ponyWs.group, 'wheels', '先导轮与钢轨接触');
  group.add(ponyWs.group);
  wheelSets.push(ponyWs);

  // 3 Coupled Spoked Driving Wheelsets (deep railway crimson spoked centers + machined steel tyres)
  for (const dx of driverXs) {
    const dws = createWheelset({
      radius: driveR,
      style: 'spoked',
      spokeCount: 16,
      hubColor: 0x7a1c1c,
      hasCrankpin: true,
      crankRadius: crankR,
      crankPhase: 0,
    });
    dws.group.position.x = dx;
    tagInteractive(dws.group, 'wheels', '三对联动大动轮与连杆机构');
    group.add(dws.group);
    wheelSets.push(dws);
    driverWheelSets.push(dws);
  }

  // Trailing truck under firebox
  const trailWs = createWheelset({ radius: 0.46, style: 'spoked', spokeCount: 10, hubColor: 0x6e1a1a });
  trailWs.group.position.x = 4.15;
  tagInteractive(trailWs.group, 'wheels', '从动轮与轮轨接触');
  group.add(trailWs.group);
  wheelSets.push(trailWs);

  // Heavy forged steel main plate frames between wheels
  for (const sign of [1, -1] as const) {
    const mainFrame = new THREE.Mesh(new THREE.BoxGeometry(10.6, 0.42, 0.08), chassisIronMat);
    mainFrame.position.set(8.4, 1.25, sign * 0.62);
    mainFrame.castShadow = true;
    group.add(mainFrame);
  }

  // Front buffer beam, slanted iron cowcatcher (排障器) & knuckle coupler
  const frontBeam = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.42, 2.75), crimsonWheelAccent);
  frontBeam.position.set(13.85, 1.12, 0);
  frontBeam.castShadow = true;
  group.add(frontBeam);

  // Slatted forged iron cowcatcher
  const pilotGroup = new THREE.Group();
  pilotGroup.position.set(14.1, 0.34, 0);
  for (let i = -5; i <= 5; i++) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.72, 0.04), chassisIronMat);
    bar.position.set(-Math.abs(i) * 0.055 + 0.15, 0.32, i * 0.21);
    bar.rotation.z = 0.42;
    pilotGroup.add(bar);
  }
  const pilotBottom = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.08, 2.35), chassisIronMat);
  pilotBottom.position.set(0.08, 0.04, 0);
  pilotGroup.add(pilotBottom);
  group.add(pilotGroup);

  const frontCoupler = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.26, 0.32), chassisIronMat);
  frontCoupler.position.set(14.22, 1.12, 0);
  group.add(frontCoupler);

  // ================================================================
  // 2. TWIN HORIZONTAL STEAM CYLINDERS & FULL WALSCHAERTS / COUPLING RODS
  // ================================================================
  const cylX = 12.25;
  const rodLength = 2.48; // Connects middle driver (8.45) to crosshead (~10.93)

  interface RodAssembly {
    sign: 1 | -1;
    couplingRod: THREE.Mesh;
    mainRod: THREE.Mesh;
    crosshead: THREE.Mesh;
    pistonRod: THREE.Mesh;
    eccentricRod: THREE.Mesh;
  }
  const rodAssemblies: RodAssembly[] = [];

  for (const sign of [1, -1] as const) {
    const zBase = sign * 0.96;

    // Heavy horizontal steam cylinder casting + valve chest above it
    const cylGroup = new THREE.Group();
    cylGroup.position.set(cylX, driveAxleY, zBase + sign * 0.1);
    const mainCyl = new THREE.Mesh(
      new THREE.CylinderGeometry(0.36, 0.36, 1.28, 24).rotateZ(Math.PI / 2),
      boilerIronMat
    );
    mainCyl.castShadow = true;
    const valveChest = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.18, 1.18, 16).rotateZ(Math.PI / 2),
      boilerIronMat
    );
    valveChest.position.set(0, 0.42, -sign * 0.04);
    const cylEndCap = new THREE.Mesh(
      new THREE.CylinderGeometry(0.37, 0.37, 0.08, 24).rotateZ(Math.PI / 2),
      machinedSteelMat
    );
    cylEndCap.position.x = 0.65;
    cylGroup.add(mainCyl, valveChest, cylEndCap);
    tagInteractive(cylGroup, 'vent', '蒸汽汽缸与排水阀放汽');
    group.add(cylGroup);

    // Parallel steel slidebars for crosshead
    for (const dy of [0.13, -0.13]) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(1.55, 0.045, 0.05), machinedSteelMat);
      bar.position.set(10.95, driveAxleY + dy, zBase + sign * 0.08);
      group.add(bar);
    }

    // Coupling Side Rod spanning all 3 drivers (x: 6.7 to 10.2 -> len 3.65m)
    const couplingRod = new THREE.Mesh(new THREE.BoxGeometry(3.68, 0.095, 0.05), machinedSteelMat);
    couplingRod.position.set(8.45, driveAxleY, zBase - sign * 0.02);
    couplingRod.castShadow = true;
    group.add(couplingRod);

    // Main Connecting Rod from middle driver crankpin to crosshead
    const mainRod = new THREE.Mesh(new THREE.BoxGeometry(rodLength, 0.11, 0.055), machinedSteelMat);
    mainRod.position.set(9.7, driveAxleY, zBase + sign * 0.05);
    mainRod.castShadow = true;
    group.add(mainRod);

    // Sliding steel crosshead block
    const crosshead = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.24, 0.14), machinedSteelMat);
    crosshead.position.set(10.95, driveAxleY, zBase + sign * 0.08);
    crosshead.castShadow = true;
    group.add(crosshead);

    // Machined piston rod plunging into cylinder
    const pistonRod = new THREE.Mesh(
      new THREE.CylinderGeometry(0.04, 0.04, 1.0, 12).rotateZ(Math.PI / 2),
      machinedSteelMat
    );
    pistonRod.position.set(11.6, driveAxleY, zBase + sign * 0.08);
    group.add(pistonRod);

    // Walschaerts return valve rod above main rod
    const eccentricRod = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.045, 0.035), machinedSteelMat);
    eccentricRod.position.set(10.1, driveAxleY + 0.36, zBase + sign * 0.11);
    group.add(eccentricRod);

    rodAssemblies.push({ sign, couplingRod, mainRod, crosshead, pistonRod, eccentricRod });
  }

  // ================================================================
  // 3. MASSIVE RIVETED BLACK-STEEL BOILER, SMOKEBOX, DOMES, WALKWAYS & PIPING
  // ================================================================
  const boilerY = 2.66;
  const boilerR = 0.89;

  // Main cylindrical boiler barrel
  const boilerBarrel = new THREE.Mesh(
    new THREE.CylinderGeometry(boilerR, boilerR, 6.4, 40).rotateZ(Math.PI / 2),
    boilerIronMat
  );
  boilerBarrel.position.set(8.4, boilerY, 0);
  boilerBarrel.castShadow = true;
  boilerBarrel.receiveShadow = true;
  group.add(boilerBarrel);

  // Raised steel boiler jacket straps
  for (const bx of [5.8, 7.1, 8.4, 9.7, 11.0]) {
    const strap = new THREE.Mesh(
      new THREE.TorusGeometry(boilerR + 0.012, 0.018, 8, 42).rotateY(Math.PI / 2),
      chassisIronMat
    );
    strap.position.set(bx, boilerY, 0);
    group.add(strap);
  }

  // Front Smokebox (x: 11.6 to 13.45) + Hinged Front Door + Locking Handwheel
  const smokebox = new THREE.Mesh(
    new THREE.CylinderGeometry(boilerR + 0.025, boilerR + 0.025, 1.85, 36).rotateZ(Math.PI / 2),
    chassisIronMat
  );
  smokebox.position.set(12.5, boilerY, 0);
  smokebox.castShadow = true;
  group.add(smokebox);

  const smokeboxFace = new THREE.Mesh(
    new THREE.SphereGeometry(boilerR * 0.88, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.36).rotateZ(-Math.PI / 2),
    boilerIronMat
  );
  smokeboxFace.position.set(13.28, boilerY, 0);
  group.add(smokeboxFace);

  // Front door hinge straps & central locking dart wheel
  for (const hy of [-0.22, 0.22]) {
    const hinge = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.055, 1.15), machinedSteelMat);
    hinge.position.set(13.52, boilerY + hy, 0);
    group.add(hinge);
  }
  const lockWheel = new THREE.Mesh(
    new THREE.TorusGeometry(0.14, 0.02, 8, 20).rotateY(Math.PI / 2),
    machinedSteelMat
  );
  lockWheel.position.set(13.62, boilerY, 0);
  group.add(lockWheel);

  // Side Smoke Deflectors (除烟板 — iconic Chinese QJ/SY & classic mainline steam silhouette!)
  for (const sign of [1, -1] as const) {
    const deflector = new THREE.Mesh(new THREE.BoxGeometry(2.15, 1.38, 0.06), boilerIronMat);
    deflector.position.set(12.45, 2.75, sign * 1.18);
    deflector.castShadow = true;
    const defTrim = new THREE.Mesh(new THREE.BoxGeometry(2.16, 0.05, 0.07), whiteTrimMat);
    defTrim.position.set(12.45, 2.1, sign * 1.18);
    group.add(deflector, defTrim);
  }

  // Tall Cast-Iron Smokestack (x = 12.55, top y = 4.48m)
  const stackGroup = new THREE.Group();
  stackGroup.position.set(12.55, boilerY + 0.85, 0);
  const stackBase = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.34, 0.28, 24), chassisIronMat);
  const stackShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.25, 0.92, 24), chassisIronMat);
  stackShaft.position.y = 0.56;
  stackShaft.castShadow = true;
  const stackLip = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.04, 10, 24).rotateX(Math.PI / 2), chassisIronMat);
  stackLip.position.y = 1.02;
  stackGroup.add(stackBase, stackShaft, stackLip);
  tagInteractive(stackGroup, 'vent', '烟囱释放高压蒸汽');
  group.add(stackGroup);

  // Sand Dome & Steam Dome along top of boiler
  for (const [dx, r] of [
    [10.2, 0.36],
    [8.05, 0.42],
  ] as const) {
    const domeCyl = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.15, 0.46, 24), boilerIronMat);
    domeCyl.position.set(dx, boilerY + boilerR + 0.14, 0);
    const domeTop = new THREE.Mesh(new THREE.SphereGeometry(r, 24, 14), boilerIronMat);
    domeTop.position.set(dx, boilerY + boilerR + 0.36, 0);
    group.add(domeCyl, domeTop);
  }

  // Brass Steam Whistle & Safety Valves
  const whistleGroup = new THREE.Group();
  whistleGroup.position.set(6.45, boilerY + boilerR + 0.02, 0.24);
  const wBell = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.38, 16), brassMat);
  wBell.position.y = 0.24;
  const wCap = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 10), brassMat);
  wCap.position.y = 0.44;
  whistleGroup.add(wBell, wCap);
  tagInteractive(whistleGroup, 'whistle', '黄铜蒸汽汽笛鸣笛');
  group.add(whistleGroup);

  // Front Heavy Steel Headlamp mounted on upper smokebox
  const lampGroup = new THREE.Group();
  lampGroup.position.set(13.48, 3.62, 0);
  const lampBody = new THREE.Mesh(
    new THREE.CylinderGeometry(0.22, 0.24, 0.36, 20).rotateZ(Math.PI / 2),
    chassisIronMat
  );
  const lampRim = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.024, 8, 22).rotateY(Math.PI / 2), brassMat);
  lampRim.position.x = 0.18;
  const lampLensMat = new THREE.MeshStandardMaterial({
    color: 0xfff3d0,
    emissive: 0xffcf70,
    emissiveIntensity: 1.8,
  });
  const lampLens = new THREE.Mesh(new THREE.CircleGeometry(0.20, 20).rotateY(Math.PI / 2), lampLensMat);
  lampLens.position.x = 0.185;
  lampGroup.add(lampBody, lampRim, lampLens);
  tagInteractive(lampGroup, 'headlight', '机车前大灯开关');
  group.add(lampGroup);

  const headSpot = new THREE.SpotLight(0xffd27d, 10, 42, Math.PI / 6, 0.5, 1.1);
  headSpot.position.set(13.7, 3.62, 0);
  headSpot.target.position.set(28, 0.2, 0);
  group.add(headSpot, headSpot.target);

  // Side Running Boards (走台板) with white railway stripe, handrails, air tanks & copper steam pipes
  for (const sign of [1, -1] as const) {
    const walkway = new THREE.Mesh(new THREE.BoxGeometry(8.6, 0.08, 0.46), chassisIronMat);
    walkway.position.set(9.1, 2.02, sign * 1.16);
    walkway.castShadow = true;
    const walkwayTrim = new THREE.Mesh(new THREE.BoxGeometry(8.62, 0.04, 0.03), whiteTrimMat);
    walkwayTrim.position.set(9.1, 2.02, sign * 1.39);
    group.add(walkway, walkwayTrim);

    // Continuous polished steel boiler handrail
    const handrail = new THREE.Mesh(
      new THREE.CylinderGeometry(0.02, 0.02, 7.6, 10).rotateZ(Math.PI / 2),
      machinedSteelMat
    );
    handrail.position.set(9.0, 2.88, sign * 0.96);
    group.add(handrail);

    // Compressed air brake tank slung under running board
    const airDrum = new THREE.Mesh(
      new THREE.CylinderGeometry(0.18, 0.18, 1.85, 16).rotateZ(Math.PI / 2),
      chassisIronMat
    );
    airDrum.position.set(8.4, 1.76, sign * 1.05);
    group.add(airDrum);

    // External copper steam & injector pipe along boiler flank
    const pipe = new THREE.Mesh(
      new THREE.CylinderGeometry(0.034, 0.034, 6.2, 10).rotateZ(Math.PI / 2),
      copperMat
    );
    pipe.position.set(8.3, 2.38, sign * 0.94);
    group.add(pipe);
  }

  // ================================================================
  // 4. ENCLOSED RIVETED STEEL CAB + INTERACTIVE GLOWING COAL FIREBOX
  // ================================================================
  const cabCenterX = 3.75;
  const cabLen = 2.95;
  const cabW = 2.86;

  // Cab floor & front bulkhead
  const cabFloor = new THREE.Mesh(new THREE.BoxGeometry(cabLen, 0.14, cabW), oakMat);
  cabFloor.position.set(cabCenterX, 1.62, 0);
  group.add(cabFloor);

  const cabFrontWall = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.52, cabW), boilerIronMat);
  cabFrontWall.position.set(5.15, 2.88, 0);
  group.add(cabFrontWall);

  // Far cab wall (solid) & near cab wall (fades smoothly in cutaway mode!)
  const cabFarWall = new THREE.Mesh(new THREE.BoxGeometry(cabLen, 2.48, 0.1), boilerIronMat);
  cabFarWall.position.set(cabCenterX, 2.88, -cabW / 2 + 0.05);
  cabFarWall.castShadow = true;
  group.add(cabFarWall);

  const cabNearLower = new THREE.Mesh(new THREE.BoxGeometry(cabLen, 1.32, 0.1), cabShellMat);
  cabNearLower.position.set(cabCenterX, 2.3, cabW / 2 - 0.05);
  cabNearLower.castShadow = true;
  const cabNearUpper = new THREE.Mesh(new THREE.BoxGeometry(cabLen, 0.34, 0.1), cabShellMat);
  cabNearUpper.position.set(cabCenterX, 3.96, cabW / 2 - 0.05);
  const cabNearPillar = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.9, 0.1), cabShellMat);
  cabNearPillar.position.set(3.75, 3.38, cabW / 2 - 0.05);
  group.add(cabNearLower, cabNearUpper, cabNearPillar);

  // Cab arched steel roof (cutaway-capable!)
  const cabRoofGeo = createVaultedRoofGeo(cabLen + 0.45, cabW + 0.22, 0.36);
  const cabRoof = new THREE.Mesh(cabRoofGeo, cabShellMat);
  cabRoof.position.set(cabCenterX - 0.1, 4.12, 0);
  cabRoof.castShadow = true;
  tagInteractive(cabRoof, 'cab', '查看蒸汽机车驾驶室与火膛');
  group.add(cabRoof);

  // Boiler Backhead with REAL OPEN RECESSED FIREBOX CAVITY (so glowing burning coal is 100% visible!)
  const bhTop = new THREE.Mesh(new THREE.BoxGeometry(0.58, 1.12, 1.75), chassisIronMat);
  bhTop.position.set(4.92, 3.08, 0);
  const bhBottom = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.28, 1.75), chassisIronMat);
  bhBottom.position.set(4.92, 1.78, 0);
  const bhLeft = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.68, 0.5), chassisIronMat);
  bhLeft.position.set(4.92, 2.22, 0.62);
  const bhRight = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.68, 0.5), chassisIronMat);
  bhRight.position.set(4.92, 2.22, -0.62);
  const bhFireWall = new THREE.Mesh(
    new THREE.BoxGeometry(0.12, 0.72, 0.85),
    new THREE.MeshStandardMaterial({
      map: coalFirePhoto,
      emissiveMap: coalFirePhoto,
      emissive: 0xff8c38,
      emissiveIntensity: 2.8,
      roughness: 0.8,
    })
  );
  bhFireWall.position.set(5.1, 2.22, 0);
  group.add(bhTop, bhBottom, bhLeft, bhRight, bhFireWall);

  // Glowing blazing coal bed textured with real macro burning-coal photograph!
  const coalBedMat = new THREE.MeshStandardMaterial({
    map: coalFirePhoto,
    emissiveMap: coalFirePhoto,
    emissive: 0xff7722,
    emissiveIntensity: 3.1,
    roughness: 0.65,
  });
  const brightFlameMat = new THREE.MeshBasicMaterial({
    color: 0xffb338,
    transparent: true,
    opacity: 0.88,
  });
  const coalFireGroup = new THREE.Group();
  coalFireGroup.position.set(4.78, 2.02, 0);
  group.add(coalFireGroup);

  for (let i = 0; i < 24; i++) {
    const lump = new THREE.Mesh(
      new THREE.DodecahedronGeometry(0.09 + (i % 3) * 0.022, 0),
      i % 3 === 0 ? brightFlameMat : coalBedMat
    );
    lump.position.set(
      -0.12 + ((i * 23) % 5) * 0.085,
      ((i * 17) % 4) * 0.075,
      -0.31 + ((i * 41) % 7) * 0.105
    );
    lump.rotation.set(i * 0.6, i * 0.9, 0);
    coalFireGroup.add(lump);
  }
  tagInteractive(coalFireGroup, 'stoke', '往炉膛加煤');

  const fireLight = new THREE.PointLight(0xff6b1a, 7.5, 6.5, 1.4);
  fireLight.position.set(4.2, 2.25, 0);
  group.add(fireLight);

  // Interactive Hinged Cast-Iron Firebox Door (hinged on -Z far side so opening reveals blazing coal directly to viewer!)
  const fireDoorPivot = new THREE.Group();
  fireDoorPivot.position.set(4.6, 2.2, -0.38);
  const fireDoorMesh = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.62, 0.74), chassisIronMat);
  fireDoorMesh.position.set(0, 0, 0.37);
  const fireDoorHandle = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.25, 8), brassMat);
  fireDoorHandle.position.set(-0.06, 0, 0.66);
  fireDoorHandle.rotation.z = Math.PI / 2;
  fireDoorPivot.add(fireDoorMesh, fireDoorHandle);
  tagInteractive(fireDoorPivot, 'firebox', '开关铁炉门观察煤炭燃烧');
  group.add(fireDoorPivot);

  // Brass Pressure Gauges & Red Throttle Lever inside Cab
  const gaugeRim = new THREE.Mesh(
    new THREE.CylinderGeometry(0.14, 0.14, 0.06, 20).rotateZ(Math.PI / 2),
    brassMat
  );
  gaugeRim.position.set(4.6, 3.25, 0.48);
  const gaugeDial = new THREE.Mesh(
    new THREE.CircleGeometry(0.12, 20).rotateY(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ map: gaugeTex })
  );
  gaugeDial.position.set(4.565, 3.25, 0.48);
  const throttleHandle = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.65, 8), crimsonWheelAccent);
  throttleHandle.position.set(4.52, 3.12, 0.88);
  throttleHandle.rotation.z = 0.52;
  group.add(gaugeRim, gaugeDial, throttleHandle);

  // ================================================================
  // 5. HEAVY 8-WHEEL RIVETED COAL & WATER TENDER (x: -5.8m to +1.8m)
  // ================================================================
  const tenderBogieXs = [0.2, -4.1];
  const tenderAxleOffs = [-0.88, 0.88];
  for (const bx of tenderBogieXs) {
    for (const off of tenderAxleOffs) {
      const tws = createWheelset({ radius: 0.44, style: 'solid', hubColor: 0x22262b });
      tws.group.position.x = bx + off;
      tagInteractive(tws.group, 'wheels', '煤水车转向架与轮轨接触');
      group.add(tws.group);
      wheelSets.push(tws);
    }
    addCastBogieFrame(group, bx, tenderAxleOffs, 0.44, chassisIronMat, machinedSteelMat);
  }

  const tenderFrame = new THREE.Mesh(new THREE.BoxGeometry(7.6, 0.28, 2.82), chassisIronMat);
  tenderFrame.position.set(-2.0, 1.18, 0);
  tenderFrame.castShadow = true;
  group.add(tenderFrame);

  // Riveted coal/water bunker tank
  const tenderTank = new THREE.Mesh(new THREE.BoxGeometry(7.1, 1.85, 2.74), boilerIronMat);
  tenderTank.position.set(-2.0, 2.22, 0);
  tenderTank.castShadow = true;
  const tenderTrim = new THREE.Mesh(new THREE.BoxGeometry(7.14, 0.07, 2.78), crimsonWheelAccent);
  tenderTrim.position.set(-2.0, 1.62, 0);
  group.add(tenderTank, tenderTrim);

  // Heaped glossy anthracite coal chunks filling the top coal bunker
  const coalChunkMat = new THREE.MeshStandardMaterial({
    color: 0x14161a,
    roughness: 0.44,
    metalness: 0.35,
  });
  const coalHeapGroup = new THREE.Group();
  coalHeapGroup.position.set(-0.6, 3.16, 0);
  for (let i = 0; i < 36; i++) {
    const lump = new THREE.Mesh(new THREE.DodecahedronGeometry(0.18 + (i % 4) * 0.04, 0), coalChunkMat);
    const rx = -1.9 + ((i * 37) % 10) * 0.42;
    const rz = -1.0 + ((i * 53) % 7) * 0.34;
    const moundY = Math.max(0, 0.46 - Math.abs(rx) * 0.16 - Math.abs(rz) * 0.18);
    lump.position.set(rx, moundY, rz);
    lump.rotation.set(i * 0.5, i * 0.9, i * 0.3);
    lump.castShadow = true;
    coalHeapGroup.add(lump);
  }
  tagInteractive(coalHeapGroup, 'stoke', '点击煤水车煤炭堆添煤加火');
  group.add(coalHeapGroup);

  // ================================================================
  // 6. CLASSIC HERITAGE RIVETED PASSENGER CARRIAGE (x: -21.8m to -6.5m)
  // ================================================================
  const coachCenterX = -14.15;
  const coachLen = 15.2;
  const coachBogieXs = [-9.2, -19.1];
  for (const bx of coachBogieXs) {
    for (const off of [-1.15, 1.15]) {
      const cws = createWheelset({ radius: 0.46, style: 'solid', hubColor: 0x24282e });
      cws.group.position.x = bx + off;
      tagInteractive(cws.group, 'wheels', '复古客车转向架与轮轨接触');
      group.add(cws.group);
      wheelSets.push(cws);
    }
    addCastBogieFrame(group, bx, [-1.15, 1.15], 0.46, chassisIronMat, machinedSteelMat);
  }

  // Coupling bar between tender and coach
  const tenderCoupler = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.16, 0.24), chassisIronMat);
  tenderCoupler.position.set(-6.15, 1.12, 0);
  group.add(tenderCoupler);

  const coachUnderframe = new THREE.Mesh(new THREE.BoxGeometry(coachLen, 0.24, 2.92), chassisIronMat);
  coachUnderframe.position.set(coachCenterX, 1.18, 0);
  coachUnderframe.castShadow = true;
  group.add(coachUnderframe);

  // Warm illuminated vintage passenger interior (mahogany benches + brass lamps)
  const coachFloor = new THREE.Mesh(new THREE.BoxGeometry(coachLen - 0.3, 0.08, 2.76), oakMat);
  coachFloor.position.set(coachCenterX, 1.32, 0);
  group.add(coachFloor);

  const leatherSeatMat = new THREE.MeshStandardMaterial({ color: 0x66271f, roughness: 0.65 });
  for (let b = 0; b < 5; b++) {
    const bx = -9.0 - b * 2.45;
    for (const zSide of [-0.74, 0.74]) {
      const bench = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.46, 0.92), leatherSeatMat);
      bench.position.set(bx, 1.56, zSide);
      const back = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.72, 0.92), leatherSeatMat);
      back.position.set(bx + 0.24, 1.98, zSide);
      group.add(bench, back);
    }
  }
  const cabinWarmLight = new THREE.PointLight(0xffd28c, 3.2, 12, 1.6);
  cabinWarmLight.position.set(coachCenterX, 3.35, 0);
  group.add(cabinWarmLight);
  tagInteractive(coachFloor, 'cabin', '查看复古木质客舱内部');

  // Coach end walls, far wall & cutaway near wall with recessed brass-framed glass windows
  const farCoachWall = new THREE.Mesh(new THREE.BoxGeometry(coachLen, 2.55, 0.1), heritageGreenMat);
  farCoachWall.position.set(coachCenterX, 2.56, -1.42);
  farCoachWall.castShadow = true;
  group.add(farCoachWall);

  const nearCoachWall = new THREE.Mesh(new THREE.BoxGeometry(coachLen - 2.6, 2.55, 0.1), coachSideMat);
  nearCoachWall.position.set(coachCenterX - 0.8, 2.56, 1.42);
  nearCoachWall.castShadow = true;
  tagInteractive(nearCoachWall, 'cutaway', '透视客车车体看内部座椅');
  group.add(nearCoachWall);

  for (const ex of [coachCenterX + coachLen / 2 - 0.06, coachCenterX - coachLen / 2 + 0.06]) {
    const ew = new THREE.Mesh(new THREE.BoxGeometry(0.12, 2.55, 2.92), heritageGreenMat);
    ew.position.set(ex, 2.56, 0);
    group.add(ew);
  }

  // Recessed brass-framed carriage windows
  for (let w = 0; w < 5; w++) {
    const wx = -9.6 - w * 2.25;
    for (const zSide of [1.43, -1.43]) {
      const bezel = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.96, 0.12), brassMat);
      bezel.position.set(wx, 2.82, zSide);
      const pane = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.82, 0.14), glassMat);
      pane.position.set(wx, 2.82, zSide);
      group.add(bezel, pane);
    }
  }

  // Interactive Hinged Carriage Boarding Door on front vestibule (+Z side)
  const doorPivot = new THREE.Group();
  doorPivot.position.set(-7.65, 2.48, 1.42);
  const doorLeaf = new THREE.Mesh(new THREE.BoxGeometry(0.94, 2.15, 0.08), heritageGreenMat);
  doorLeaf.position.set(0.47, 0, 0);
  const doorPane = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.74, 0.11), glassMat);
  doorPane.position.set(0.47, 0.35, 0);
  const doorBrass = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 10), brassMat);
  doorBrass.position.set(0.84, -0.05, 0.07);
  doorPivot.add(doorLeaf, doorPane, doorBrass);
  tagInteractive(doorPivot, 'door', '开关客车车门');
  group.add(doorPivot);

  const coachStep = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.07, 0.36), chassisIronMat);
  coachStep.position.set(-7.18, 0.85, 1.56);
  group.add(coachStep);

  // Arched Clerestory Steel Roof
  const coachRoof = new THREE.Mesh(createVaultedRoofGeo(coachLen + 0.3, 3.04, 0.44), coachRoofMat);
  coachRoof.position.set(coachCenterX, 3.84, 0);
  coachRoof.castShadow = true;
  tagInteractive(coachRoof, 'cutaway', '透视车顶看内部客舱');
  group.add(coachRoof);

  const hotspots: HotspotDefinition[] = [
    {
      id: 'steam-firebox',
      trainId: 'steam',
      label: '驾驶室与火膛烧煤',
      description: '打开驾驶室炉门看熊熊炭火',
      localPosition: [4.2, 2.55, 1.4],
      actionKey: 'firebox',
    },
    {
      id: 'steam-vent',
      trainId: 'steam',
      label: '汽缸与烟囱放汽',
      description: '释放高压白色蒸汽',
      localPosition: [12.55, 4.45, 0],
      actionKey: 'vent',
    },
    {
      id: 'steam-whistle',
      trainId: 'steam',
      label: '黄铜汽笛',
      description: '拉响经典蒸汽汽笛鸣笛',
      localPosition: [6.45, 3.95, 0.25],
      actionKey: 'whistle',
    },
    {
      id: 'steam-wheels',
      trainId: 'steam',
      label: '联动大动轮与连杆',
      description: '近距离看三对动轮连杆与轮轨接触',
      localPosition: [8.45, 0.95, 1.15],
      actionKey: 'wheels',
    },
    {
      id: 'steam-coal',
      trainId: 'steam',
      label: '煤水车添煤',
      description: '点击煤堆给蒸汽机车添煤炭',
      localPosition: [-0.8, 3.45, 0],
      actionKey: 'stoke',
    },
    {
      id: 'steam-door',
      trainId: 'steam',
      label: '打开复古客车门',
      description: '拉开车门观察车厢内部座椅',
      localPosition: [-7.2, 2.35, 1.5],
      actionKey: 'door',
    },
  ];

  // Runtime kinematics
  let wheelAngle = 0;
  let fireDoorAngle = 0;
  let coachDoorAngle = 0;
  let steamVentTimer = 0;
  let chuffAccumAngle = 0;
  let smokeTimer = 0;
  let emberTimer = 0;

  const triggerActionEffect = (
    action: string,
    { particles, audio }: { particles: ParticleSystem; audio: TrainAudioEngine }
  ) => {
    if (action === 'whistle') {
      audio.playWhistle('steam');
      for (let i = 0; i < 16; i++) {
        particles.spawnSteam(
          new THREE.Vector3(6.45, 4.02, 0.24),
          new THREE.Vector3((Math.random() - 0.5) * 0.4, 2.8 + Math.random() * 1.5, (Math.random() - 0.5) * 0.4),
          { startScale: 0.18, endScale: 1.25, maxAge: 1.3, opacity: 0.78 }
        );
      }
    } else if (action === 'vent') {
      steamVentTimer = 1.25;
      audio.playSteamVent();
    } else if (action === 'stoke') {
      audio.playCoalStoke();
      for (let i = 0; i < 18; i++) {
        particles.spawnEmber(
          new THREE.Vector3(4.5, 2.15, (Math.random() - 0.5) * 0.45),
          new THREE.Vector3(-0.35 + Math.random() * 0.3, 0.7 + Math.random() * 1.2, (Math.random() - 0.5) * 0.5)
        );
      }
    }
  };

  const update = (ctx: TrainUpdateContext) => {
    const { dt, timeS, speedMs, state, particles, audio } = ctx;

    // 1. Pure rolling wheels + brake shoes
    for (const ws of wheelSets) {
      const dTheta = (speedMs * dt) / ws.radius;
      ws.axleGroup.rotation.z -= dTheta;
      if (ws === driverWheelSets[1]) {
        wheelAngle -= dTheta;
        chuffAccumAngle += dTheta;
      }
      ws.brakeShoes.forEach((shoe, idx) => {
        const restX = ws.brakeShoeRestOffsets[idx];
        const targetX = state.braking ? restX + 0.042 : restX;
        shoe.position.x = THREE.MathUtils.lerp(shoe.position.x, targetX, Math.min(1, dt * 10));
      });
    }

    // 2. Exact Horizontal Slider-Crank & 3-Driver Coupling Rod Kinematics!
    for (const asm of rodAssemblies) {
      const phase = asm.sign === 1 ? wheelAngle : wheelAngle + Math.PI / 2;
      const dx = Math.cos(phase) * crankR;
      const dy = Math.sin(phase) * crankR;

      // Coupling side rod orbits all 3 drivers rigidly at constant horizontal attitude!
      asm.couplingRod.position.set(8.45 + dx, driveAxleY + dy, asm.sign * 0.94);

      // Middle driver crankpin position
      const pinX = 8.45 + dx;
      const pinY = driveAxleY + dy;

      // Crosshead slides strictly horizontally at y = driveAxleY
      const chX = pinX + Math.sqrt(Math.max(0.1, rodLength * rodLength - dy * dy));
      asm.crosshead.position.set(chX, driveAxleY, asm.sign * 1.04);

      // Main connecting rod connects (pinX, pinY) -> (chX, driveAxleY)
      asm.mainRod.position.set((pinX + chX) * 0.5, (pinY + driveAxleY) * 0.5, asm.sign * 1.01);
      asm.mainRod.rotation.z = Math.atan2(driveAxleY - pinY, chX - pinX);

      // Piston rod connects crosshead into cylinder center (cylX = 12.25)
      const pLen = Math.max(0.2, cylX - chX);
      asm.pistonRod.position.set((chX + cylX) * 0.5, driveAxleY, asm.sign * 1.04);
      asm.pistonRod.scale.x = pLen;

      // Upper eccentric valve rod oscillation
      asm.eccentricRod.position.set(10.15 + dx * 0.45, driveAxleY + 0.38 + dy * 0.12, asm.sign * 1.07);
      asm.eccentricRod.rotation.z = -dy * 0.14;
    }

    // 3. Synchronized 4-beat Steam Exhaust Chuff from Smokestack
    if (speedMs > 0.25) {
      if (chuffAccumAngle >= Math.PI / 2) {
        chuffAccumAngle -= Math.PI / 2;
        audio.playSteamChuff(0.6 + state.coalLevel * 0.4);
        for (let i = 0; i < 4; i++) {
          particles.spawnSteam(
            new THREE.Vector3(12.55, 4.62, 0),
            new THREE.Vector3((Math.random() - 0.5) * 0.5, 2.5 + Math.random() * 1.3, (Math.random() - 0.5) * 0.45),
            {
              startScale: 0.34,
              endScale: 2.5,
              maxAge: 2.3,
              opacity: 0.72,
              tint: state.coalLevel > 0.7 ? 0xd6dce2 : 0xf4f6fa,
            }
          );
        }
      }
    } else {
      smokeTimer += dt;
      if (smokeTimer > 0.22) {
        smokeTimer = 0;
        particles.spawnSteam(
          new THREE.Vector3(12.55, 4.62, 0),
          new THREE.Vector3((Math.random() - 0.5) * 0.25, 1.15 + state.coalLevel * 0.4, (Math.random() - 0.5) * 0.25),
          { startScale: 0.24, endScale: 1.55, maxAge: 2.4, opacity: 0.44, tint: 0xcbd2da }
        );
      }
    }

    // 4. Cylinder Drain Cock High-Pressure Side Steam Jets
    if (state.steamVenting || steamVentTimer > 0) {
      if (steamVentTimer > 0) steamVentTimer = Math.max(0, steamVentTimer - dt);
      for (const sign of [1, -1] as const) {
        if (Math.random() < 0.82) {
          particles.spawnSteam(
            new THREE.Vector3(cylX, 0.62, sign * 1.12),
            new THREE.Vector3(-1.4 - Math.random(), -0.35, sign * (3.0 + Math.random() * 1.4)),
            { startScale: 0.22, endScale: 1.55, maxAge: 0.95, opacity: 0.68 }
          );
        }
      }
    }

    // 5. Firebox Door, Flickering Fire Glow & Embers
    fireDoorAngle = THREE.MathUtils.lerp(fireDoorAngle, state.fireboxOpen ? -1.85 : 0, Math.min(1, dt * 8));
    fireDoorPivot.rotation.y = fireDoorAngle;

    const flicker = 0.85 + Math.sin(timeS * 16) * 0.09 + Math.cos(timeS * 27) * 0.06;
    coalBedMat.emissiveIntensity = (1.6 + state.coalLevel * 2.4) * flicker;
    fireLight.intensity = state.fireboxOpen ? 8.5 * flicker * (0.65 + state.coalLevel * 0.6) : 1.5;

    if (state.fireboxOpen) {
      emberTimer += dt;
      if (emberTimer > 0.09) {
        emberTimer = 0;
        particles.spawnEmber(
          new THREE.Vector3(4.55, 2.15, (Math.random() - 0.5) * 0.35),
          new THREE.Vector3(-0.32, 0.55 + Math.random() * 0.75, (Math.random() - 0.5) * 0.3)
        );
      }
    }

    // 6. Coach Door & Cutaway Transparency (Cab + Coach)
    coachDoorAngle = THREE.MathUtils.lerp(coachDoorAngle, state.doorsOpen ? -1.55 : 0, Math.min(1, dt * 7));
    doorPivot.rotation.y = coachDoorAngle;

    const cabTargetOp = state.cutawayMode || state.fireboxOpen ? 0.22 : 1.0;
    cabShellMat.opacity = THREE.MathUtils.lerp(cabShellMat.opacity, cabTargetOp, Math.min(1, dt * 8));
    cabShellMat.depthWrite = cabShellMat.opacity > 0.85;

    const coachTargetOp = state.cutawayMode ? 0.18 : 1.0;
    coachSideMat.opacity = THREE.MathUtils.lerp(coachSideMat.opacity, coachTargetOp, Math.min(1, dt * 8));
    coachRoofMat.opacity = THREE.MathUtils.lerp(coachRoofMat.opacity, state.cutawayMode ? 0.1 : 1.0, Math.min(1, dt * 8));
    coachSideMat.depthWrite = coachSideMat.opacity > 0.85;
    coachRoofMat.depthWrite = coachRoofMat.opacity > 0.85;

    // 7. Headlamp
    headSpot.intensity = state.headlightsOn ? 11 : 0;
    lampLensMat.emissiveIntensity = state.headlightsOn ? 2.2 : 0.1;
  };

  const dispose = () => {
    ironMaps.map.dispose();
    ironMaps.bumpMap.dispose();
    woodTex.dispose();
    gaugeTex.dispose();
    coalFirePhoto.dispose();
    metalPBR.map.dispose();
    metalPBR.normalMap.dispose();
    metalPBR.roughnessMap.dispose();
    woodPBR.map.dispose();
    woodPBR.normalMap.dispose();
    woodPBR.roughnessMap.dispose();
  };

  return {
    group,
    hotspots,
    triggerActionEffect,
    update,
    dispose,
  };
}
