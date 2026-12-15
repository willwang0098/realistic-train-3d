import * as THREE from 'three';
import { RAIL_HALF_SPAN_M, RAIL_TOP_Y } from '../types/train';

export interface WheelsetOptions {
  radius: number;
  style: 'spoked' | 'solid' | 'highspeed';
  spokeCount?: number;
  hubColor?: number;
  hasCrankpin?: boolean;
  crankRadius?: number;
  crankPhase?: number;
  hasBrakeDiscs?: boolean;
  includeBrakeShoes?: boolean;
}

export interface WheelsetInstance {
  group: THREE.Group;
  axleGroup: THREE.Group;
  radius: number;
  brakeShoes: THREE.Mesh[];
  brakeShoeRestOffsets: number[];
}

function createBrakeDiscTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;

  ctx.fillStyle = '#5f6770';
  ctx.fillRect(0, 0, 256, 256);

  // Concentric brushed machining grooves of real steel brake rotor
  for (let r = 46; r < 122; r += 2) {
    const tone = 82 + ((r * 19) % 34);
    ctx.strokeStyle = `rgb(${tone},${tone + 2},${tone + 5})`;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(128, 128, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // Ventilated radial cooling slots & mounting bolt holes
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    ctx.strokeStyle = '#252a30';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(128 + Math.cos(a) * 58, 128 + Math.sin(a) * 58);
    ctx.lineTo(128 + Math.cos(a) * 108, 128 + Math.sin(a) * 108);
    ctx.stroke();

    ctx.fillStyle = '#1e2329';
    ctx.beginPath();
    ctx.arc(128 + Math.cos(a + 0.13) * 44, 128 + Math.sin(a + 0.13) * 44, 4.5, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

let cachedBrakeDiscTex: THREE.CanvasTexture | null = null;
function getBrakeDiscTexture(): THREE.CanvasTexture {
  if (!cachedBrakeDiscTex) cachedBrakeDiscTex = createBrakeDiscTexture();
  return cachedBrakeDiscTex;
}

/**
 * Generates an accurate railway steel tyre profile via LatheGeometry:
 * - Inner flange extending 28mm below tread inside the 1435mm rail gauge
 * - 1:20 tapered conical tread contacting RAIL_TOP_Y cleanly at Z = ±RAIL_HALF_SPAN_M
 */
function createTyreGeometry(radius: number): THREE.LatheGeometry {
  const flangeR = radius + 0.028;
  const treadInnerR = radius + 0.002;
  const treadOuterR = radius - 0.003;
  const innerRimR = radius - 0.056;

  const pts: THREE.Vector2[] = [
    new THREE.Vector2(innerRimR, -0.068),
    new THREE.Vector2(flangeR - 0.004, -0.068),
    new THREE.Vector2(flangeR, -0.056),
    new THREE.Vector2(flangeR - 0.004, -0.044),
    new THREE.Vector2(treadInnerR, -0.036),
    new THREE.Vector2(radius, 0.0),
    new THREE.Vector2(treadOuterR, 0.062),
    new THREE.Vector2(treadOuterR - 0.008, 0.068),
    new THREE.Vector2(innerRimR, 0.068),
    new THREE.Vector2(innerRimR, -0.068),
  ];

  const geo = new THREE.LatheGeometry(pts, 48);
  geo.rotateX(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

export function createWheelset(opts: WheelsetOptions): WheelsetInstance {
  const group = new THREE.Group();
  group.position.y = RAIL_TOP_Y + opts.radius;

  const axleGroup = new THREE.Group();
  group.add(axleGroup);

  // Polished machined forged-steel tyre (catches metallic rail-side highlights)
  const tyreSteelMat = new THREE.MeshStandardMaterial({
    color: 0xb9c3ce,
    metalness: 0.92,
    roughness: 0.22,
  });

  // Dark weathered forged-steel wheel web / hub (NOT white plastic!)
  const webMat = new THREE.MeshStandardMaterial({
    color: opts.hubColor ?? 0x262b31,
    metalness: 0.72,
    roughness: 0.42,
  });

  const axleMat = new THREE.MeshStandardMaterial({
    color: 0x2d3238,
    metalness: 0.82,
    roughness: 0.36,
  });

  const axleGeo = new THREE.CylinderGeometry(0.082, 0.082, RAIL_HALF_SPAN_M * 2 + 0.42, 20);
  axleGeo.rotateX(Math.PI / 2);
  const axle = new THREE.Mesh(axleGeo, axleMat);
  axle.castShadow = true;
  axleGroup.add(axle);

  const tyreGeo = createTyreGeometry(opts.radius);

  for (const sign of [1, -1] as const) {
    const wheelHolder = new THREE.Group();
    wheelHolder.position.z = sign * RAIL_HALF_SPAN_M;
    if (sign === -1) {
      wheelHolder.rotation.y = Math.PI;
    }

    // Outer machined conical steel tyre with inner rail flange
    const tyre = new THREE.Mesh(tyreGeo, tyreSteelMat);
    tyre.castShadow = true;
    tyre.receiveShadow = true;
    wheelHolder.add(tyre);

    if (opts.style === 'spoked') {
      const innerBandGeo = new THREE.TorusGeometry(opts.radius - 0.062, 0.024, 12, 42);
      const innerBand = new THREE.Mesh(innerBandGeo, webMat);
      innerBand.castShadow = true;
      wheelHolder.add(innerBand);

      const hubGeo = new THREE.CylinderGeometry(0.135, 0.135, 0.145, 24);
      hubGeo.rotateX(Math.PI / 2);
      const hub = new THREE.Mesh(hubGeo, webMat);
      hub.castShadow = true;
      wheelHolder.add(hub);

      const spokeCount = opts.spokeCount ?? 16;
      const spokeLen = opts.radius - 0.14;
      const spokeGeo = new THREE.CylinderGeometry(0.019, 0.028, spokeLen, 8);
      for (let i = 0; i < spokeCount; i++) {
        const ang = (i / spokeCount) * Math.PI * 2;
        const spoke = new THREE.Mesh(spokeGeo, webMat);
        const midR = 0.1 + spokeLen * 0.5;
        spoke.position.set(Math.cos(ang) * midR, Math.sin(ang) * midR, 0);
        spoke.rotation.z = ang - Math.PI / 2;
        spoke.castShadow = true;
        wheelHolder.add(spoke);
      }

      if (opts.hasCrankpin) {
        const crankR = opts.crankRadius ?? opts.radius * 0.44;
        const phase = opts.crankPhase ?? 0;

        // Cast-iron crescent counterweight opposite the crankpin
        const cwShape = new THREE.Shape();
        cwShape.absarc(0, 0, opts.radius - 0.072, phase + Math.PI - 0.78, phase + Math.PI + 0.78, false);
        cwShape.absarc(0, 0, opts.radius - 0.25, phase + Math.PI + 0.78, phase + Math.PI - 0.78, true);
        const cwGeo = new THREE.ExtrudeGeometry(cwShape, { depth: 0.07, bevelEnabled: false });
        cwGeo.translate(0, 0, -0.035);
        const cw = new THREE.Mesh(cwGeo, webMat);
        wheelHolder.add(cw);

        const bossGeo = new THREE.CylinderGeometry(0.09, 0.1, 0.12, 18);
        bossGeo.rotateX(Math.PI / 2);
        const boss = new THREE.Mesh(bossGeo, webMat);
        boss.position.set(Math.cos(phase) * crankR, Math.sin(phase) * crankR, 0.02);
        wheelHolder.add(boss);

        const pinGeo = new THREE.CylinderGeometry(0.042, 0.042, 0.14, 16);
        pinGeo.rotateX(Math.PI / 2);
        const pin = new THREE.Mesh(pinGeo, tyreSteelMat);
        pin.position.set(Math.cos(phase) * crankR, Math.sin(phase) * crankR, 0.09);
        pin.castShadow = true;
        wheelHolder.add(pin);
      }
    } else {
      // Forged S-web dark-steel wheel center dish (realistic dark contrast against gleaming outer tyre!)
      const dishGeo = new THREE.CylinderGeometry(opts.radius - 0.054, opts.radius - 0.054, 0.076, 36);
      dishGeo.rotateX(Math.PI / 2);
      const dish = new THREE.Mesh(dishGeo, webMat);
      wheelHolder.add(dish);

      const hubRing = new THREE.Mesh(
        new THREE.CylinderGeometry(0.13, 0.14, 0.142, 24).rotateX(Math.PI / 2),
        axleMat
      );
      wheelHolder.add(hubRing);

      // Ventilated slotted wheel-mounted brake discs (CR400AF authentic!)
      if (opts.hasBrakeDiscs) {
        const discMat = new THREE.MeshStandardMaterial({
          map: getBrakeDiscTexture(),
          metalness: 0.85,
          roughness: 0.3,
        });
        const discGeo = new THREE.CylinderGeometry(opts.radius - 0.082, opts.radius - 0.082, 0.104, 36);
        discGeo.rotateX(Math.PI / 2);
        const disc = new THREE.Mesh(discGeo, discMat);
        wheelHolder.add(disc);
      }
    }

    axleGroup.add(wheelHolder);
  }

  // Stationary non-rotating brake shoes / red hydraulic calipers
  const brakeShoes: THREE.Mesh[] = [];
  const brakeShoeRestOffsets: number[] = [];
  if (opts.includeBrakeShoes !== false) {
    const shoeMat = new THREE.MeshStandardMaterial({
      color: opts.style === 'highspeed' ? 0xb91c24 : 0x3b2d26,
      metalness: 0.55,
      roughness: 0.42,
    });

    for (const sign of [1, -1] as const) {
      if (opts.style === 'highspeed') {
        const caliper = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.19, 0.145), shoeMat);
        const restX = -(opts.radius - 0.13);
        caliper.position.set(restX, 0.05, sign * RAIL_HALF_SPAN_M);
        group.add(caliper);
        brakeShoes.push(caliper);
        brakeShoeRestOffsets.push(restX);
      } else {
        const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.24, 0.085), shoeMat);
        const restX = -(opts.radius + 0.055);
        shoe.position.set(restX, 0.02, sign * RAIL_HALF_SPAN_M);
        shoe.rotation.z = -0.1;
        group.add(shoe);
        brakeShoes.push(shoe);
        brakeShoeRestOffsets.push(restX);
      }
    }
  }

  return {
    group,
    axleGroup,
    radius: opts.radius,
    brakeShoes,
    brakeShoeRestOffsets,
  };
}
