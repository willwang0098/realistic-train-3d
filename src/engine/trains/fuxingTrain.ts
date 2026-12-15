import * as THREE from 'three';
import {
  CATENARY_WIRE_Y,
  RAIL_HALF_SPAN_M,
  RAIL_TOP_Y,
  type HotspotDefinition,
} from '../../types/train';
import type { TrainAudioEngine } from '../audioEngine';
import type { ParticleSystem } from '../particles';
import { createFuxingSideTexture, createLedDisplayTexture } from '../textures';
import { createWheelset, type WheelsetInstance } from '../wheelFactory';
import { tagInteractive, type TrainBuilderResult, type TrainUpdateContext } from './types';

function createHelicalCoil(radius: number, height: number, turns: number, mat: THREE.Material): THREE.Mesh {
  const pts: THREE.Vector3[] = [];
  const steps = turns * 10;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = t * turns * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * radius, (t - 0.5) * height, Math.sin(a) * radius));
  }
  return new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), steps, 0.02, 6, false),
    mat
  );
}

/**
 * Evaluates a point on the sculpted aerodynamic CR400AF nose hull for exact 3D trim/glass conformance!
 */
function sampleFuxingNosePoint(
  joinX: number,
  noseLen: number,
  u: number,
  v: number,
  radialOffset = 0
): THREE.Vector3 {
  const x = joinX + u * noseLen;
  const halfW = 1.68 * Math.pow(Math.max(0.015, 1 - Math.pow(u, 1.9)), 0.56) + radialOffset;
  const yBottom = 0.62 + Math.pow(u, 2.3) * 0.34;
  // Smooth CR400AF aerodynamic dolphin profile: gradual upper roof curve -> sloped windshield -> sleek duckbill snout
  const roofDrop =
    u < 0.28
      ? 0.26 * Math.pow(u / 0.28, 1.6)
      : 0.26 + 2.58 * Math.pow((u - 0.28) / 0.72, 1.28);
  const yTop = Math.max(yBottom + 0.16, 4.05 - roofDrop) + radialOffset;
  const yMid = (yBottom + yTop) * 0.5;
  const halfH = (yTop - yBottom) * 0.5;

  const ang = -Math.PI * 0.5 + v * Math.PI * 2;
  const p = 3.5 - u * 1.45;
  const cz = Math.cos(ang);
  const sy = Math.sin(ang);
  const z = Math.sign(cz) * Math.pow(Math.abs(cz), 2 / p) * halfW;
  let y = yMid + Math.sign(sy) * Math.pow(Math.abs(sy), 2 / p) * halfH;
  if (sy < -0.3) y = Math.max(yBottom, y);
  return new THREE.Vector3(x, y, z);
}

function createFuxingNoseGeometry(joinX: number, noseLen: number): THREE.BufferGeometry {
  const segU = 34;
  const segV = 44;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let iu = 0; iu <= segU; iu++) {
    const u = iu / segU;
    for (let iv = 0; iv <= segV; iv++) {
      const v = iv / segV;
      const pt = sampleFuxingNosePoint(joinX, noseLen, u, v, 0);
      positions.push(pt.x, pt.y, pt.z);
      uvs.push(u, v);
    }
  }

  for (let iu = 0; iu < segU; iu++) {
    for (let iv = 0; iv < segV; iv++) {
      const a = iu * (segV + 1) + iv;
      const b = (iu + 1) * (segV + 1) + iv;
      const c = (iu + 1) * (segV + 1) + (iv + 1);
      const d = iu * (segV + 1) + (iv + 1);
      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates a razor-sharp 3D curved patch conforming tightly to the nose shell
 * (used for the dark tinted wrap-around cockpit windshield & side crimson aerodynamic ribbons — ZERO texture blur!)
 */
function createNoseConformalPatch(
  joinX: number,
  noseLen: number,
  uMin: number,
  uMax: number,
  vStartFn: (t: number) => number,
  vEndFn: (t: number) => number,
  offset = 0.018
): THREE.BufferGeometry {
  const segU = 22;
  const segV = 12;
  const positions: number[] = [];
  const indices: number[] = [];

  for (let iu = 0; iu <= segU; iu++) {
    const t = iu / segU;
    const u = THREE.MathUtils.lerp(uMin, uMax, t);
    const v0 = vStartFn(t);
    const v1 = vEndFn(t);
    for (let iv = 0; iv <= segV; iv++) {
      const s = iv / segV;
      const v = THREE.MathUtils.lerp(v0, v1, s);
      const pt = sampleFuxingNosePoint(joinX, noseLen, u, v, offset);
      positions.push(pt.x, pt.y, pt.z);
    }
  }

  for (let iu = 0; iu < segU; iu++) {
    for (let iv = 0; iv < segV; iv++) {
      const a = iu * (segV + 1) + iv;
      const b = (iu + 1) * (segV + 1) + iv;
      const c = (iu + 1) * (segV + 1) + (iv + 1);
      const d = iu * (segV + 1) + (iv + 1);
      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Authentic CR400AF tapered carbody cross-section above floor level (y >= 1.15m)
 * so lower wheel wells remain 100% OPEN and unobstructed for the CW350D bogies!
 */
function createCR400AFUpperBodyGeometry(length: number): THREE.ExtrudeGeometry {
  const hw = 1.68;
  const shape = new THREE.Shape();
  shape.moveTo(-hw + 0.04, 1.15);
  shape.lineTo(hw - 0.04, 1.15);
  shape.lineTo(hw, 1.48);
  shape.lineTo(hw - 0.04, 3.28);
  shape.quadraticCurveTo(hw - 0.14, 3.94, hw - 0.65, 4.04);
  shape.quadraticCurveTo(0, 4.13, -(hw - 0.65), 4.04);
  shape.quadraticCurveTo(-(hw - 0.14), 3.94, -(hw - 0.04), 3.28);
  shape.lineTo(-hw, 1.48);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, { depth: length, bevelEnabled: false });
  geo.rotateY(Math.PI / 2);
  geo.translate(-length / 2, 0, 0);
  geo.computeVertexNormals();

  // Map clean longitudinal (u) and full-body vertical (v from 0.56..4.12) UVs
  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    uv.setXY(i, (x + length / 2) / length, Math.max(0, Math.min(1, (y - 0.56) / 3.56)));
  }
  uv.needsUpdate = true;
  return geo;
}

function addCW350DBogie(
  parent: THREE.Group,
  centerX: number,
  axleOffsets: number[],
  wheelRadius: number,
  frameMat: THREE.Material,
  springMat: THREE.Material,
  airSpringMat: THREE.Material
): void {
  const axleY = RAIL_TOP_Y + wheelRadius;
  const damperBlueMat = new THREE.MeshStandardMaterial({
    color: 0x1d5b96,
    metalness: 0.55,
    roughness: 0.3,
  });

  for (const sign of [1, -1] as const) {
    const sideZ = sign * (RAIL_HALF_SPAN_M + 0.25);

    // Sculpted CW350D cast-steel bogie sideframe (dropped center cradle for air spring!)
    const upperBeam = new THREE.Mesh(new THREE.BoxGeometry(3.12, 0.16, 0.14), frameMat);
    upperBeam.position.set(centerX, axleY + 0.2, sideZ);
    upperBeam.castShadow = true;
    parent.add(upperBeam);

    const cradleDrop = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.22, 0.16), frameMat);
    cradleDrop.position.set(centerX, axleY + 0.08, sideZ);
    parent.add(cradleDrop);

    // Axleboxes + authentic helical primary coil springs
    for (const off of axleOffsets) {
      const ax = centerX + off;
      const axleBox = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.24, 0.19), frameMat);
      axleBox.position.set(ax, axleY, sideZ);
      axleBox.castShadow = true;
      parent.add(axleBox);

      const endCap = new THREE.Mesh(
        new THREE.CylinderGeometry(0.08, 0.08, 0.05, 16).rotateX(Math.PI / 2),
        springMat
      );
      endCap.position.set(ax, axleY, sideZ + sign * 0.1);
      parent.add(endCap);

      const coil1 = createHelicalCoil(0.062, 0.2, 4, springMat);
      coil1.position.set(ax - 0.14, axleY + 0.16, sideZ);
      const coil2 = createHelicalCoil(0.062, 0.2, 4, springMat);
      coil2.position.set(ax + 0.14, axleY + 0.16, sideZ);
      parent.add(coil1, coil2);
    }

    // Secondary pneumatic air spring bellows + longitudinal hydraulic anti-yaw damper
    const airSpring = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.26, 0.22, 20), airSpringMat);
    airSpring.position.set(centerX, axleY + 0.34, sideZ);
    const yawDamper = new THREE.Mesh(
      new THREE.CylinderGeometry(0.036, 0.036, 0.82, 12).rotateZ(Math.PI / 2),
      damperBlueMat
    );
    yawDamper.position.set(centerX + 0.52, axleY + 0.22, sideZ + sign * 0.12);
    parent.add(airSpring, yawDamper);
  }

  // Transverse bolster + traction motor gearboxes inside bogie
  const bolster = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.22, 2.02), frameMat);
  bolster.position.set(centerX, axleY + 0.22, 0);
  parent.add(bolster);
}

export function buildFuxingTrain(): TrainBuilderResult {
  const group = new THREE.Group();

  const bodyTex = createFuxingSideTexture();
  let ledTex = createLedDisplayTexture(0);

  // Automotive-grade clearcoat metallic pearl white for CR400AF nose & roof
  const pearlWhiteMat = new THREE.MeshPhysicalMaterial({
    color: 0xf4f7fb,
    metalness: 0.22,
    roughness: 0.18,
    clearcoat: 0.9,
    clearcoatRoughness: 0.12,
    transparent: true,
  });
  const crimsonLacquerMat = new THREE.MeshPhysicalMaterial({
    color: 0xb91c24,
    metalness: 0.28,
    roughness: 0.2,
    clearcoat: 0.85,
    clearcoatRoughness: 0.14,
  });
  const bodyMat = new THREE.MeshPhysicalMaterial({
    map: bodyTex,
    metalness: 0.24,
    roughness: 0.2,
    clearcoat: 0.78,
    clearcoatRoughness: 0.15,
    transparent: true,
  });
  const cockpitGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x0e1824,
    metalness: 0.15,
    roughness: 0.05,
    clearcoat: 1.0,
    transparent: true,
    opacity: 0.76,
    side: THREE.DoubleSide,
  });
  const darkMetalMat = new THREE.MeshStandardMaterial({
    color: 0x222830,
    metalness: 0.76,
    roughness: 0.38,
  });
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0xc2cbd4,
    metalness: 0.92,
    roughness: 0.18,
  });
  const insulatorMat = new THREE.MeshStandardMaterial({
    color: 0xa64432,
    metalness: 0.14,
    roughness: 0.3,
  });
  const rubberMat = new THREE.MeshStandardMaterial({
    color: 0x191d22,
    roughness: 0.84,
    metalness: 0.06,
  });

  const skirtMat = new THREE.MeshStandardMaterial({
    color: 0x2c343e,
    metalness: 0.45,
    roughness: 0.28,
    transparent: true,
    opacity: 1,
  });

  // ================================================================
  // 1. CW350D HIGH-SPEED BOGIES & VENTILATED DISC BRAKES (OPEN WHEEL WELLS — ZERO CLIPPING!)
  // ================================================================
  const hsR = 0.46; // 920mm real CR400AF wheel
  const wheelSets: WheelsetInstance[] = [];
  const bogieCenters = [13.1, 2.6, -5.2, -19.8];
  const bogieOffsets = [-1.25, 1.25];

  for (const bx of bogieCenters) {
    for (const off of bogieOffsets) {
      const ws = createWheelset({
        radius: hsR,
        style: 'highspeed',
        hubColor: 0x2c323b,
        hasBrakeDiscs: true,
      });
      ws.group.position.x = bx + off;
      tagInteractive(ws.group, 'wheels', 'CW350D 转向架、通风制动盘与轮轨接触');
      group.add(ws.group);
      wheelSets.push(ws);
    }
    addCW350DBogie(group, bx, bogieOffsets, hsR, darkMetalMat, steelMat, rubberMat);
  }

  // Segmented Underbody Equipment Shrouds strictly BETWEEN bogies (never overlapping bogies!)
  const midHeadPod = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.56, 3.1), darkMetalMat);
  midHeadPod.position.set(7.85, 0.9, 0);
  midHeadPod.castShadow = true;
  const midCoachPod = new THREE.Mesh(new THREE.BoxGeometry(10.2, 0.56, 3.1), darkMetalMat);
  midCoachPod.position.set(-12.5, 0.9, 0);
  midCoachPod.castShadow = true;
  group.add(midHeadPod, midCoachPod);

  // Interactive Aerodynamic Bogie Fairing Skirts (open/fade smoothly to expose full bogie & discs!)
  const bogieSkirtPanels: THREE.Mesh[] = [];
  for (const bx of bogieCenters) {
    for (const sign of [1, -1] as const) {
      const skirt = new THREE.Mesh(new THREE.BoxGeometry(4.1, 0.54, 0.06), skirtMat);
      skirt.position.set(bx, 0.96, sign * 1.64);
      tagInteractive(skirt, 'skirts', '掀开转向架裙板看高铁轮子与制动盘');
      group.add(skirt);
      bogieSkirtPanels.push(skirt);
    }
  }

  // ================================================================
  // 2. SCULPTED AERODYNAMIC NOSE CONE + CRISP 3D CRIMSON RIBBONS + 3D GLASS COCKPIT
  // ================================================================
  const noseJoinX = 14.6;
  const noseLen = 8.2;
  const noseShell = new THREE.Mesh(createFuxingNoseGeometry(noseJoinX, noseLen), pearlWhiteMat);
  noseShell.castShadow = true;
  noseShell.receiveShadow = true;
  tagInteractive(noseShell, 'cab', '查看复兴号流线型驾驶室');
  group.add(noseShell);

  // Crisp 3D Conformal Wrap-Around Dark Glass Cockpit Canopy (ZERO blurry painted oval!)
  const windshieldPatch = new THREE.Mesh(
    createNoseConformalPatch(
      noseJoinX,
      noseLen,
      0.22,
      0.54,
      (t) => 0.34 + t * 0.05,
      (t) => 0.66 - t * 0.05,
      0.016
    ),
    cockpitGlassMat
  );
  tagInteractive(windshieldPatch, 'cab', '查看高铁数字化驾驶室');
  group.add(windshieldPatch);

  // Crisp 3D Conformal Side Cab Window Patches (connecting windshield cleanly to body black band)
  const rightCabWin = new THREE.Mesh(
    createNoseConformalPatch(noseJoinX, noseLen, 0.0, 0.25, () => 0.26, () => 0.36, 0.014),
    cockpitGlassMat
  );
  const leftCabWin = new THREE.Mesh(
    createNoseConformalPatch(noseJoinX, noseLen, 0.0, 0.25, () => 0.64, () => 0.74, 0.014),
    cockpitGlassMat
  );
  group.add(rightCabWin, leftCabWin);

  // RAZOR-SHARP 3D Conformal "中国红"飞龙侧飘带 on BOTH flanks (sweeping seamlessly from waist to nose tip!)
  const rightCrimsonRibbon = new THREE.Mesh(
    createNoseConformalPatch(
      noseJoinX,
      noseLen,
      0.0,
      0.96,
      (t) => 0.215 + Math.pow(t, 1.35) * 0.16,
      (t) => 0.242 + Math.pow(t, 1.35) * 0.195,
      0.02
    ),
    crimsonLacquerMat
  );
  const leftCrimsonRibbon = new THREE.Mesh(
    createNoseConformalPatch(
      noseJoinX,
      noseLen,
      0.0,
      0.96,
      (t) => 0.758 - Math.pow(t, 1.35) * 0.195,
      (t) => 0.785 - Math.pow(t, 1.35) * 0.16,
      0.02
    ),
    crimsonLacquerMat
  );
  group.add(rightCrimsonRibbon, leftCrimsonRibbon);

  // Sleek 3D Swept LED Headlamp Pods + Luminous White DRL Blades
  const hsHeadlightMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xeef6ff,
    emissiveIntensity: 2.4,
  });
  for (const sign of [1, -1] as const) {
    const podHousing = new THREE.Mesh(new THREE.BoxGeometry(1.05, 0.2, 0.14), darkMetalMat);
    podHousing.position.set(20.1, 1.66, sign * 1.06);
    podHousing.rotation.y = sign * -0.34;
    podHousing.rotation.z = -0.24;

    const ledBlade = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.08, 0.16), hsHeadlightMat);
    ledBlade.position.set(20.12, 1.67, sign * 1.08);
    ledBlade.rotation.y = sign * -0.34;
    ledBlade.rotation.z = -0.24;

    tagInteractive(podHousing, 'headlight', '切换 LED 头灯');
    group.add(podHousing, ledBlade);
  }
  const hsHeadSpot = new THREE.SpotLight(0xf0f7ff, 12, 60, Math.PI / 6, 0.45, 1.0);
  hsHeadSpot.position.set(21.4, 1.65, 0);
  hsHeadSpot.target.position.set(42, 0.2, 0);
  group.add(hsHeadSpot, hsHeadSpot.target);

  // Interactive Nose Cone Coupler Hatch (Two crimson clamshell doors tucked smoothly flush into nose tip!)
  const leftNosePetal = new THREE.Mesh(
    new THREE.SphereGeometry(0.36, 18, 14, 0, Math.PI * 0.5).scale(1.55, 0.72, 0.78),
    crimsonLacquerMat
  );
  leftNosePetal.position.set(22.14, 1.18, 0.11);
  const rightNosePetal = leftNosePetal.clone();
  rightNosePetal.position.z = -0.11;
  rightNosePetal.scale.z = -0.78;
  tagInteractive(leftNosePetal, 'nose', '打开车头开闭机构看自动车钩');
  tagInteractive(rightNosePetal, 'nose', '打开车头开闭机构看自动车钩');
  group.add(leftNosePetal, rightNosePetal);

  const autoCoupler = new THREE.Group();
  autoCoupler.position.set(22.1, 1.1, 0);
  const couplerShaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.08, 0.08, 0.78, 14).rotateZ(Math.PI / 2),
    steelMat
  );
  const couplerHead = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.3), darkMetalMat);
  couplerHead.position.x = 0.36;
  autoCoupler.add(couplerShaft, couplerHead);
  group.add(autoCoupler);

  // Aerodynamic Cockpit Console & Driver Seat inside Nose
  const cockpitGroup = new THREE.Group();
  cockpitGroup.position.set(17.6, 1.55, 0);
  group.add(cockpitGroup);

  const cockpitDesk = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.72, 1.88), darkMetalMat);
  cockpitDesk.position.set(0.65, 0.38, 0);
  const dmiMat = new THREE.MeshStandardMaterial({
    color: 0x0a2540,
    emissive: 0x38bdf8,
    emissiveIntensity: 1.6,
  });
  const dmiLeft = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.24, 0.34), dmiMat);
  dmiLeft.position.set(0.24, 0.84, 0.25);
  dmiLeft.rotation.z = 0.45;
  const dmiRight = dmiLeft.clone();
  dmiRight.position.z = -0.25;
  const captainSeat = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.95, 0.56), crimsonLacquerMat);
  captainSeat.position.set(-0.22, 0.52, 0);
  cockpitGroup.add(cockpitDesk, dmiLeft, dmiRight, captainSeat);
  tagInteractive(cockpitDesk, 'cab', '高铁数字化驾驶舱');

  // Head Car Main Body & Coach Body (upper shell starting cleanly at y = 1.15m above open bogie wells!)
  const headBodyShell = new THREE.Mesh(createCR400AFUpperBodyGeometry(14.2), bodyMat);
  headBodyShell.position.x = 7.5;
  headBodyShell.castShadow = true;
  tagInteractive(headBodyShell, 'cutaway', '透视复兴号客舱内部');
  group.add(headBodyShell);

  const coachBodyShell = new THREE.Mesh(createCR400AFUpperBodyGeometry(22.0), bodyMat);
  coachBodyShell.position.x = -12.2;
  coachBodyShell.castShadow = true;
  tagInteractive(coachBodyShell, 'cutaway', '透视复兴号客舱内部');
  group.add(coachBodyShell);

  // Full-width Smooth Inter-Car Gangway
  const gangway = new THREE.Mesh(createCR400AFUpperBodyGeometry(1.75), rubberMat);
  gangway.position.x = -0.4;
  group.add(gangway);

  // Individual 3D flush reflective dark-glass passenger window panes along both cars so real HDRI clouds reflect!
  const sideWindowGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x0b131d,
    metalness: 0.25,
    roughness: 0.04,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
  });
  for (const sideSign of [1, -1] as const) {
    for (let x = 3.6; x <= 13.4; x += 1.6) {
      const pane = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.68, 0.03), sideWindowGlassMat);
      pane.position.set(x, 2.66, sideSign * 1.665);
      group.add(pane);
    }
    for (let x = -4.2; x >= -21.2; x -= 1.6) {
      const pane = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.68, 0.03), sideWindowGlassMat);
      pane.position.set(x, 2.66, sideSign * 1.665);
      group.add(pane);
    }
  }

  // ================================================================
  // 3. HIGH-SPEED INTERIOR CABINS + LIVE LED SPEED SCREEN
  // ================================================================
  const seatNavyMat = new THREE.MeshStandardMaterial({ color: 0x1e3a5f, roughness: 0.65 });
  const headrestMat = new THREE.MeshStandardMaterial({ color: 0xf4f6f9, roughness: 0.45 });
  const cabinFloorMat = new THREE.MeshStandardMaterial({ color: 0x5c6670, roughness: 0.82 });
  const ledStripMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xfff8eb,
    emissiveIntensity: 1.5,
  });

  const buildCabinInterior = (startX: number, count: number, spacing: number) => {
    const floorLen = count * spacing + 1.2;
    const midX = startX - (count * spacing) / 2 + 0.5;
    const floor = new THREE.Mesh(new THREE.BoxGeometry(floorLen, 0.08, 2.95), cabinFloorMat);
    floor.position.set(midX, 1.22, 0);
    floor.receiveShadow = true;
    group.add(floor);

    for (const zSide of [-0.95, 0.95]) {
      const shelf = new THREE.Mesh(new THREE.BoxGeometry(floorLen, 0.12, 0.55), pearlWhiteMat);
      shelf.position.set(midX, 3.24, zSide);
      const cove = new THREE.Mesh(new THREE.BoxGeometry(floorLen, 0.05, 0.14), ledStripMat);
      cove.position.set(midX, 3.56, zSide * 0.6);
      group.add(shelf, cove);
    }

    for (let i = 0; i < count; i++) {
      const sx = startX - i * spacing;
      for (const zPos of [-1.05, -0.58, 0.62, 1.08]) {
        const cushion = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.16, 0.42), seatNavyMat);
        cushion.position.set(sx, 1.56, zPos);
        const backrest = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.72, 0.42), seatNavyMat);
        backrest.position.set(sx - 0.22, 1.96, zPos);
        backrest.rotation.z = 0.14;
        const antimacassar = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.22, 0.36), headrestMat);
        antimacassar.position.set(sx - 0.14, 2.2, zPos);
        group.add(cushion, backrest, antimacassar);
      }
    }
    tagInteractive(floor, 'cabin', '查看复兴号高铁客舱内部');
  };

  buildCabinInterior(13.0, 9, 1.25);
  buildCabinInterior(-3.6, 14, 1.25);

  const ledScreenMat = new THREE.MeshBasicMaterial({ map: ledTex });
  const ledBoard = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.28), ledScreenMat);
  ledBoard.position.set(13.75, 3.24, 0);
  ledBoard.rotation.y = -Math.PI / 2;
  group.add(ledBoard);

  // ================================================================
  // 4. ELECTRIC PLUG-SLIDING DOORS (ON BOTH PLATFORM SIDE & CAMERA SIDE!)
  // ================================================================
  const plugDoors: Array<{ mesh: THREE.Group; restX: number; restZ: number; sideSign: number; slideDir: number }> = [];
  for (const [dx, slideDir] of [
    [1.65, 1],
    [-2.45, -1],
  ] as const) {
    for (const sideSign of [1, -1] as const) {
      const doorGroup = new THREE.Group();
      const restZ = sideSign * 1.66;
      doorGroup.position.set(dx, 2.28, restZ);

      const doorPanel = new THREE.Mesh(new THREE.BoxGeometry(0.98, 2.12, 0.08), pearlWhiteMat);
      const doorStripe = new THREE.Mesh(new THREE.BoxGeometry(0.99, 0.16, 0.09), crimsonLacquerMat);
      doorStripe.position.y = -0.18;
      const doorWindow = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.72, 0.1), cockpitGlassMat);
      doorWindow.position.y = 0.42;
      doorGroup.add(doorPanel, doorStripe, doorWindow);

      tagInteractive(doorGroup, 'door', '开关电动塞拉门');
      group.add(doorGroup);
      plugDoors.push({ mesh: doorGroup, restX: dx, restZ, sideSign, slideDir });
    }
  }

  // ================================================================
  // 5. ROOF HIGH-VOLTAGE EQUIPMENT & SINGLE-ARM PANTOGRAPH
  // ================================================================
  const pantoX = -12.6;
  const roofWellY = 3.92;

  for (const sign of [1, -1] as const) {
    const shroud = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.26, 0.42), pearlWhiteMat);
    shroud.position.set(pantoX, 4.14, sign * 1.15);
    group.add(shroud);
  }

  const busbarCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(pantoX, 4.18, 0),
    new THREE.Vector3(pantoX + 1.8, 4.22, -0.35),
    new THREE.Vector3(pantoX + 4.2, 4.22, -0.35),
    new THREE.Vector3(pantoX + 5.8, 4.02, 0),
  ]);
  const busbar = new THREE.Mesh(new THREE.TubeGeometry(busbarCurve, 20, 0.025, 8, false), crimsonLacquerMat);
  group.add(busbar);

  for (const ix of [pantoX + 1.8, pantoX + 4.2]) {
    const postIns = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.075, 0.24, 12), insulatorMat);
    postIns.position.set(ix, 4.1, -0.35);
    group.add(postIns);
  }

  const pantoGroup = new THREE.Group();
  pantoGroup.position.set(pantoX, roofWellY, 0);
  group.add(pantoGroup);

  for (const [ix, iz] of [
    [-0.55, 0.42],
    [-0.55, -0.42],
    [0.55, 0],
  ] as const) {
    const ins = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.08, 0.22, 12), insulatorMat);
    ins.position.set(ix, 0.11, iz);
    pantoGroup.add(ins);
  }
  const pantoBaseFrame = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.06, 0.96), darkMetalMat);
  pantoBaseFrame.position.y = 0.24;
  pantoGroup.add(pantoBaseFrame);

  const lowerArmLen = 0.95;
  const upperArmLen = 0.98;

  const lowerArmPivot = new THREE.Group();
  lowerArmPivot.position.set(-0.42, 0.26, 0);
  pantoGroup.add(lowerArmPivot);

  const lowerArmBar = new THREE.Mesh(new THREE.BoxGeometry(lowerArmLen, 0.055, 0.08), crimsonLacquerMat);
  lowerArmBar.position.set(lowerArmLen / 2, 0, 0);
  lowerArmPivot.add(lowerArmBar);

  const upperArmPivot = new THREE.Group();
  upperArmPivot.position.set(lowerArmLen, 0, 0);
  lowerArmPivot.add(upperArmPivot);

  const upperArmBar = new THREE.Mesh(new THREE.BoxGeometry(upperArmLen, 0.045, 0.07), steelMat);
  upperArmBar.position.set(upperArmLen / 2, 0, 0);
  upperArmPivot.add(upperArmBar);

  const collectorHead = new THREE.Group();
  collectorHead.position.set(upperArmLen, 0, 0);
  upperArmPivot.add(collectorHead);

  const bowFrame = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.035, 1.48), steelMat);
  bowFrame.position.y = 0.04;
  const stripMat = new THREE.MeshStandardMaterial({ color: 0x22262c, metalness: 0.45, roughness: 0.35 });
  const carbonStrip1 = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.028, 1.56), stripMat);
  carbonStrip1.position.set(0.075, 0.075, 0);
  const carbonStrip2 = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.028, 1.56), stripMat);
  carbonStrip2.position.set(-0.075, 0.075, 0);
  for (const zSign of [1, -1] as const) {
    const horn = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.03, 0.16), crimsonLacquerMat);
    horn.position.set(0, 0.03, zSign * 0.84);
    horn.rotation.x = zSign * -0.45;
    collectorHead.add(horn);
  }
  collectorHead.add(bowFrame, carbonStrip1, carbonStrip2);
  tagInteractive(pantoGroup, 'pantograph', '升降受电弓与 27.5kV 电网交互');

  const energyPulseMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.92,
  });
  const energyOrbs: THREE.Mesh[] = [];
  for (let i = 0; i < 10; i++) {
    const orb = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 10), energyPulseMat);
    orb.visible = false;
    group.add(orb);
    energyOrbs.push(orb);
  }

  const hotspots: HotspotDefinition[] = [
    {
      id: 'fuxing-pantograph',
      trainId: 'fuxing',
      label: '受电弓与电网',
      description: '升降受电弓与 27.5kV 接触网取电',
      localPosition: [pantoX, 5.15, 0],
      actionKey: 'pantograph',
    },
    {
      id: 'fuxing-nose',
      trainId: 'fuxing',
      label: '车头开闭罩',
      description: '打开流线型鼻锥罩露出自动车钩',
      localPosition: [22.25, 1.18, 0.2],
      actionKey: 'nose',
    },
    {
      id: 'fuxing-cab',
      trainId: 'fuxing',
      label: '高铁驾驶舱',
      description: '查看流线型数字化驾驶台',
      localPosition: [18.0, 2.75, 0.9],
      actionKey: 'cab',
    },
    {
      id: 'fuxing-door',
      trainId: 'fuxing',
      label: '电动塞拉门',
      description: '外摆平移打开高铁客舱门',
      localPosition: [1.65, 2.35, 1.72],
      actionKey: 'door',
    },
    {
      id: 'fuxing-skirts',
      trainId: 'fuxing',
      label: '转向架与轮轨',
      description: '掀开裙板看通风制动盘与轮轨接触',
      localPosition: [13.1, 0.72, 1.65],
      actionKey: 'skirts',
    },
  ];

  let pantoAnim = 1;
  let noseAnim = 0;
  let doorAnim = 0;
  let sparkTimer = 0;
  let lastLedSpeed = -1;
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
        new THREE.Vector3(pantoX, CATENARY_WIRE_Y, 0),
        new THREE.Vector3(0, 0.2, 0),
        0.55
      );
    }
  };

  const update = (ctx: TrainUpdateContext) => {
    const { dt, timeS, speedMs, state, particles, audio, contactWireZ } = ctx;

    for (const ws of wheelSets) {
      ws.axleGroup.rotation.z -= (speedMs * dt) / ws.radius;
      ws.brakeShoes.forEach((caliper, idx) => {
        const restX = ws.brakeShoeRestOffsets[idx];
        const targetX = state.braking ? restX + 0.025 : restX;
        caliper.position.x = THREE.MathUtils.lerp(caliper.position.x, targetX, Math.min(1, dt * 10));
      });
    }

    pantoAnim = THREE.MathUtils.lerp(pantoAnim, state.pantographUp ? 1 : 0, Math.min(1, dt * 3.8));
    const lowerAng = THREE.MathUtils.lerp(0.06, 0.5887, pantoAnim);
    const upperWorldAng = Math.PI - lowerAng;
    const upperLocalAng = upperWorldAng - lowerAng;
    lowerArmPivot.rotation.z = lowerAng;
    upperArmPivot.rotation.z = upperLocalAng;
    collectorHead.rotation.z = -(lowerAng + upperLocalAng);

    const isContacted = pantoAnim > 0.94 && state.pantographUp;
    if (isContacted !== prevGridPowered) {
      prevGridPowered = isContacted;
      audio.playElectricArc();
      particles.spawnElectricSpark(
        new THREE.Vector3(pantoX, CATENARY_WIRE_Y, contactWireZ),
        new THREE.Vector3(-speedMs * 0.1, 0.25, 0),
        0.52
      );
    }

    if (isContacted) {
      const flowSpeed = 0.85 + (speedMs / 97) * 1.4;
      const bowWorldY =
        roofWellY + 0.26 + lowerArmLen * Math.sin(lowerAng) + upperArmLen * Math.sin(upperWorldAng) + 0.08;

      energyOrbs.forEach((orb, idx) => {
        orb.visible = true;
        const phase = (timeS * flowSpeed + idx / energyOrbs.length) % 1;
        if (phase < 0.35) {
          const t = phase / 0.35;
          orb.position.set(
            THREE.MathUtils.lerp(pantoX + 0.05, pantoX, t),
            THREE.MathUtils.lerp(bowWorldY, 4.18, t),
            THREE.MathUtils.lerp(contactWireZ * 0.4, 0, t)
          );
        } else if (phase < 0.72) {
          const t = (phase - 0.35) / 0.37;
          orb.position.copy(busbarCurve.getPoint(t));
        } else {
          const t = (phase - 0.72) / 0.28;
          orb.position.set(
            THREE.MathUtils.lerp(pantoX + 5.8, -5.2, t),
            THREE.MathUtils.lerp(4.02, 0.95, t),
            0
          );
        }
      });

      if (speedMs > 12) {
        sparkTimer += dt;
        const rate = 0.14 / Math.max(0.4, speedMs / 80);
        if (sparkTimer > rate && Math.random() < 0.55) {
          sparkTimer = 0;
          particles.spawnElectricSpark(
            new THREE.Vector3(pantoX, CATENARY_WIRE_Y, contactWireZ),
            new THREE.Vector3(-2.5, (Math.random() - 0.3) * 0.8, (Math.random() - 0.5) * 0.6),
            0.26
          );
        }
      }
    } else {
      energyOrbs.forEach((orb) => {
        orb.visible = false;
      });
    }

    noseAnim = THREE.MathUtils.lerp(noseAnim, state.noseHatchOpen ? 1 : 0, Math.min(1, dt * 7));
    leftNosePetal.position.z = 0.11 + noseAnim * 0.34;
    leftNosePetal.position.x = 22.14 - noseAnim * 0.18;
    leftNosePetal.rotation.y = -noseAnim * 0.68;
    rightNosePetal.position.z = -0.11 - noseAnim * 0.34;
    rightNosePetal.position.x = 22.14 - noseAnim * 0.18;
    rightNosePetal.rotation.y = noseAnim * 0.68;

    doorAnim = THREE.MathUtils.lerp(doorAnim, state.doorsOpen ? 1 : 0, Math.min(1, dt * 6));
    const popZ = Math.min(1, doorAnim * 2.5) * 0.12;
    const slideX = Math.max(0, (doorAnim - 0.22) / 0.78) * 0.92;
    for (const pd of plugDoors) {
      pd.mesh.position.z = pd.restZ + pd.sideSign * popZ;
      pd.mesh.position.x = pd.restX + pd.slideDir * slideX;
    }

    // Bogie fairing skirts lift cleanly upward & fade out when opened
    const skirtTargetOp = state.bogieSkirtsOpen || state.cutawayMode ? 0.08 : 1.0;
    skirtMat.opacity = THREE.MathUtils.lerp(skirtMat.opacity, skirtTargetOp, Math.min(1, dt * 9));
    skirtMat.depthWrite = skirtMat.opacity > 0.85;
    for (const sk of bogieSkirtPanels) {
      sk.position.y = THREE.MathUtils.lerp(sk.position.y, state.bogieSkirtsOpen ? 1.28 : 0.96, Math.min(1, dt * 8));
    }

    const bodyTargetOp = state.cutawayMode ? 0.16 : 1.0;
    bodyMat.opacity = THREE.MathUtils.lerp(bodyMat.opacity, bodyTargetOp, Math.min(1, dt * 8));
    pearlWhiteMat.opacity = THREE.MathUtils.lerp(pearlWhiteMat.opacity, state.cutawayMode ? 0.22 : 1.0, Math.min(1, dt * 8));
    bodyMat.depthWrite = bodyMat.opacity > 0.85;
    pearlWhiteMat.depthWrite = pearlWhiteMat.opacity > 0.85;

    const roundedKmh = Math.round(state.actualSpeedKmh);
    if (Math.abs(roundedKmh - lastLedSpeed) >= 1) {
      lastLedSpeed = roundedKmh;
      const oldTex = ledTex;
      ledTex = createLedDisplayTexture(roundedKmh);
      ledScreenMat.map = ledTex;
      ledScreenMat.needsUpdate = true;
      oldTex.dispose();
    }

    hsHeadSpot.intensity = state.headlightsOn ? 14 : 0;
    hsHeadlightMat.emissiveIntensity = state.headlightsOn ? 2.4 : 0.15;
  };

  const dispose = () => {
    bodyTex.dispose();
    ledTex.dispose();
  };

  return {
    group,
    hotspots,
    triggerActionEffect,
    update,
    dispose,
  };
}
