import * as THREE from 'three';
import type { TrainId } from '../types/train';

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function makeRng(seedStart: number): () => number {
  let seed = seedStart;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

export interface PBRMapSet {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

/**
 * High-detail crushed granite railway ballast (albedo + bump map)
 */
export function createBallastMaps(): PBRMapSet {
  const [cA, ctxA] = makeCanvas(512, 512);
  const [cB, ctxB] = makeCanvas(512, 512);

  ctxA.fillStyle = '#47433e';
  ctxA.fillRect(0, 0, 512, 512);
  ctxB.fillStyle = '#555555';
  ctxB.fillRect(0, 0, 512, 512);

  const rand = makeRng(2026);
  for (let i = 0; i < 9500; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const rx = 1.6 + rand() * 4.5;
    const ry = rx * (0.55 + rand() * 0.55);
    const ang = rand() * Math.PI;
    const tone = Math.floor(48 + rand() * 78);
    const warm = Math.floor((rand() - 0.35) * 16);

    ctxA.fillStyle = `rgb(${tone + warm}, ${tone + Math.floor(warm * 0.6)}, ${tone - 3})`;
    ctxA.beginPath();
    ctxA.ellipse(x, y, rx, ry, ang, 0, Math.PI * 2);
    ctxA.fill();

    const bumpVal = Math.floor(90 + rand() * 155);
    ctxB.fillStyle = `rgb(${bumpVal},${bumpVal},${bumpVal})`;
    ctxB.beginPath();
    ctxB.ellipse(x, y, rx * 0.9, ry * 0.9, ang, 0, Math.PI * 2);
    ctxB.fill();
  }

  const map = new THREE.CanvasTexture(cA);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(22, 2.2);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;

  const bumpMap = new THREE.CanvasTexture(cB);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(22, 2.2);
  bumpMap.anisotropy = 8;

  return { map, bumpMap };
}

/**
 * Natural weathered earth & dry hillside grass ground (NOT saturated plastic green!)
 */
export function createTerrainTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(512, 512);
  ctx.fillStyle = '#6c7259';
  ctx.fillRect(0, 0, 512, 512);

  const rand = makeRng(8848);
  for (let i = 0; i < 6000; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const w = 3 + rand() * 18;
    const h = 3 + rand() * 18;
    const base = 88 + Math.floor(rand() * 34);
    ctx.fillStyle = `rgba(${base + 4}, ${base + 8}, ${base - 14}, 0.25)`;
    ctx.fillRect(x, y, w, h);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(36, 20);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/**
 * Heavy weathered riveted black iron texture (albedo + bump) for real steam locomotive
 */
export function createWeatheredIronMaps(): PBRMapSet {
  const [cA, ctxA] = makeCanvas(512, 512);
  const [cB, ctxB] = makeCanvas(512, 512);

  const grad = ctxA.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, '#26292e');
  grad.addColorStop(0.5, '#1d2024');
  grad.addColorStop(1, '#14161a');
  ctxA.fillStyle = grad;
  ctxA.fillRect(0, 0, 512, 512);

  ctxB.fillStyle = '#808080';
  ctxB.fillRect(0, 0, 512, 512);

  const rand = makeRng(1829);
  for (let i = 0; i < 1200; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const alpha = 0.02 + rand() * 0.05;
    ctxA.fillStyle = rand() > 0.5 ? `rgba(120,115,108,${alpha})` : `rgba(8,8,10,${alpha * 1.4})`;
    ctxA.fillRect(x, y, 4 + rand() * 24, 2 + rand() * 16);
  }

  // Steel boiler plate seams & crisp raised rivets
  for (let x = 64; x < 512; x += 128) {
    ctxA.fillStyle = '#0e1013';
    ctxA.fillRect(x - 1, 0, 2, 512);
    ctxB.fillStyle = '#404040';
    ctxB.fillRect(x - 1, 0, 2, 512);

    for (let y = 10; y < 512; y += 16) {
      for (const dx of [-7, 7]) {
        ctxA.fillStyle = '#363b42';
        ctxA.beginPath();
        ctxA.arc(x + dx, y, 2.3, 0, Math.PI * 2);
        ctxA.fill();

        ctxB.fillStyle = '#e6e6e6';
        ctxB.beginPath();
        ctxB.arc(x + dx, y, 2.5, 0, Math.PI * 2);
        ctxB.fill();
      }
    }
  }

  const map = new THREE.CanvasTexture(cA);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;

  const bumpMap = new THREE.CanvasTexture(cB);
  bumpMap.wrapS = bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.anisotropy = 8;

  return { map, bumpMap };
}

export function createWoodTexture(baseHex = '#523823', grainHex = '#321f10'): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = grainHex;
  for (let y = 0; y < 256; y += 5) {
    ctx.globalAlpha = 0.28 + ((y * 13) % 9) * 0.03;
    ctx.lineWidth = 1 + (y % 2);
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(85, y + Math.sin(y * 0.18) * 3, 170, y - Math.cos(y * 0.15) * 3, 256, y);
    ctx.stroke();
  }
  ctx.globalAlpha = 0.4;
  ctx.fillStyle = '#1f1309';
  for (let y = 0; y < 256; y += 42) {
    ctx.fillRect(0, y, 256, 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * High-res 2048x1024 DF4B classic green/yellow diesel locomotive side livery
 */
export function createDF4BSideTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(2048, 1024);

  // Authentic Chinese Railway dark forest green with vertical metallic tonal shading
  const grad = ctx.createLinearGradient(0, 0, 0, 1024);
  grad.addColorStop(0, '#1e4a2f');
  grad.addColorStop(0.28, '#1a4229');
  grad.addColorStop(0.75, '#153722');
  grad.addColorStop(1, '#102819');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 2048, 1024);

  // Subtle industrial weathering & panel joints
  ctx.strokeStyle = 'rgba(0,0,0,0.28)';
  ctx.lineWidth = 3;
  for (let x = 128; x < 2048; x += 256) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 1024);
    ctx.stroke();
  }

  // Upper thin cream pinstripe
  ctx.fillStyle = '#e5cb6d';
  ctx.fillRect(0, 210, 2048, 16);

  // Lower iconic twin cream-yellow waist stripes
  ctx.fillStyle = '#f2e4b0';
  ctx.fillRect(0, 686, 2048, 16);
  ctx.fillStyle = '#e3c45a';
  ctx.fillRect(0, 718, 2048, 44);

  // Side corridor recessed inspection grilles & engine room cooling shutters
  for (let gx = 420; gx <= 1520; gx += 220) {
    ctx.fillStyle = '#0f2317';
    ctx.fillRect(gx, 265, 168, 310);
    ctx.strokeStyle = '#2d6340';
    ctx.lineWidth = 4;
    ctx.strokeRect(gx, 265, 168, 310);
    for (let ly = 282; ly < 562; ly += 16) {
      ctx.fillStyle = '#08140d';
      ctx.fillRect(gx + 10, ly, 148, 6);
      ctx.fillStyle = '#224730';
      ctx.fillRect(gx + 10, ly + 6, 148, 3);
    }
  }

  // Crisp cast-metal crimson & gold number plate "DF4B-1893"
  ctx.fillStyle = '#991b1b';
  ctx.fillRect(140, 460, 224, 86);
  ctx.strokeStyle = '#f0d878';
  ctx.lineWidth = 6;
  ctx.strokeRect(140, 460, 224, 86);
  ctx.fillStyle = '#fff9df';
  ctx.font = '700 38px "PingFang SC", "SF Pro Display", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('DF4B-1893', 252, 504);

  // Builder emblem text
  ctx.fillStyle = '#e5cb6d';
  ctx.font = '600 28px "PingFang SC", sans-serif';
  ctx.fillText('东 风 4B 型 内 燃 机 车', 1024, 845);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * High-res 2048x1024 YZ25B green passenger coach body livery
 */
export function createYZ25BSideTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(2048, 1024);

  const grad = ctx.createLinearGradient(0, 0, 0, 1024);
  grad.addColorStop(0, '#1e5032');
  grad.addColorStop(0.55, '#19452a');
  grad.addColorStop(1, '#12321f');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 2048, 1024);

  // Upper & lower iconic yellow waist stripes
  ctx.fillStyle = '#e8cf6d';
  ctx.fillRect(0, 165, 2048, 16);
  ctx.fillRect(0, 668, 2048, 48);

  // Welded vertical sheet seams
  ctx.strokeStyle = 'rgba(0,0,0,0.2)';
  ctx.lineWidth = 3;
  for (let x = 128; x < 2048; x += 256) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 1024);
    ctx.stroke();
  }

  // Authentic Chinese Railway white stencil markings below waist stripe
  ctx.fillStyle = '#f6f3e2';
  ctx.font = '700 44px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('中 国 铁 路', 1024, 800);

  ctx.font = '700 36px "PingFang SC", sans-serif';
  ctx.fillText('硬 座 车    YZ25B    348219', 1024, 875);

  // Small end stencil "定员 118 人"
  ctx.font = '600 24px "PingFang SC", sans-serif';
  ctx.fillStyle = 'rgba(246, 243, 226, 0.85)';
  ctx.fillText('定员 118 人 · 自重 43.5 t', 290, 860);
  ctx.fillText('最高运行速度 120 km/h', 1750, 860);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Crisp 2048x1024 CR400AF pearl-white side carbody livery (sharp vector edges, zero blur!)
 */
export function createFuxingSideTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(2048, 1024);

  const grad = ctx.createLinearGradient(0, 0, 0, 1024);
  grad.addColorStop(0, '#dfe5ec');
  grad.addColorStop(0.22, '#f5f7fa');
  grad.addColorStop(0.68, '#eef2f6');
  grad.addColorStop(1, '#c3ccd6');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 2048, 1024);

  // Glossy black continuous window ribbon band (y: 300..515 -> v: 0.497..0.707)
  ctx.fillStyle = '#111720';
  ctx.fillRect(0, 304, 2048, 212);

  // Subtle dark grey window border trim
  ctx.fillStyle = '#2c3642';
  ctx.fillRect(0, 296, 2048, 8);
  ctx.fillRect(0, 516, 2048, 8);

  // Sharp "中国红" crimson waist stripe (y: 564..616)
  ctx.fillStyle = '#b91c24';
  ctx.fillRect(0, 566, 2048, 46);
  ctx.fillStyle = '#891117';
  ctx.fillRect(0, 612, 2048, 10);

  // Lower metallic charcoal aerodynamic apron skirt
  ctx.fillStyle = '#2b333d';
  ctx.fillRect(0, 855, 2048, 169);

  // Crisp CR400AF typography
  ctx.fillStyle = '#b91c24';
  ctx.font = '700 54px "PingFang SC", "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('复 兴 号', 840, 725);

  ctx.fillStyle = '#252f3a';
  ctx.font = '700 42px "SF Pro Display", "PingFang SC", sans-serif';
  ctx.fillText('CR400AF-2001', 1240, 722);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function createPlatformTexture(trainId: TrainId): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(1024, 256);
  if (trainId === 'steam') {
    ctx.fillStyle = '#756e64';
    ctx.fillRect(0, 0, 1024, 256);
    ctx.strokeStyle = 'rgba(35,30,24,0.34)';
    ctx.lineWidth = 2;
    for (let y = 0; y < 256; y += 32) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(1024, y);
      ctx.stroke();
      const offset = (y / 32) % 2 === 0 ? 0 : 32;
      for (let x = offset; x < 1024; x += 64) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x, y + 32);
        ctx.stroke();
      }
    }
    // Trackside coping border (bottom of canvas = near track +Z edge when platform is on -Z!)
    ctx.fillStyle = '#a49b8e';
    ctx.fillRect(0, 224, 1024, 32);
  } else {
    ctx.fillStyle = trainId === 'green' ? '#8c9095' : '#b4bcc4';
    ctx.fillRect(0, 0, 1024, 256);
    ctx.strokeStyle = 'rgba(36,42,48,0.16)';
    ctx.lineWidth = 2;
    for (let x = 0; x < 1024; x += 128) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, 256);
      ctx.stroke();
    }
    // Trackside tactile yellow line along bottom edge (closest to track)
    ctx.fillStyle = '#eab308';
    ctx.fillRect(0, 212, 1024, 20);
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(0, 242, 1024, 14);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(10, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function createStationSignTexture(trainId: TrainId, platformLabel?: string): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(768, 220);
  if (trainId === 'steam') {
    ctx.fillStyle = '#221c16';
    ctx.fillRect(0, 0, 768, 220);
    ctx.strokeStyle = '#c89e4b';
    ctx.lineWidth = 8;
    ctx.strokeRect(10, 10, 748, 200);
    ctx.fillStyle = '#f5e8cb';
    ctx.font = '700 56px "PingFang SC", serif';
    ctx.textAlign = 'center';
    ctx.fillText(platformLabel ?? '百年蒸汽站 · 1 站台', 384, 102);
    ctx.font = '500 26px "SF Pro Display", sans-serif';
    ctx.fillStyle = '#c89e4b';
    ctx.fillText('HERITAGE STEAM RAILWAY DEPOT', 384, 162);
  } else if (trainId === 'green') {
    ctx.fillStyle = '#144c2b';
    ctx.fillRect(0, 0, 768, 220);
    ctx.strokeStyle = '#f0ebe0';
    ctx.lineWidth = 8;
    ctx.strokeRect(10, 10, 748, 200);
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 58px "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(platformLabel ?? '向阳站 · 1 站台', 384, 102);
    ctx.font = '600 26px "PingFang SC", sans-serif';
    ctx.fillStyle = '#e8cf6d';
    ctx.fillText('XIANGYANG STATION · 普速干线客运站', 384, 162);
  } else {
    ctx.fillStyle = '#0f294a';
    ctx.fillRect(0, 0, 768, 220);
    ctx.fillStyle = '#b91c24';
    ctx.fillRect(0, 186, 768, 34);
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 58px "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(platformLabel ?? '复兴枢纽站 · 高铁 1 站台', 384, 98);
    ctx.font = '500 26px "SF Pro Display", sans-serif';
    ctx.fillStyle = '#c4daf4';
    ctx.fillText('FUXING HIGH-SPEED RAIL HUB · 350 KM/H', 384, 152);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function createPlatformDepartureBoardTexture(trainId: TrainId): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(768, 200);
  ctx.fillStyle = '#0b1018';
  ctx.fillRect(0, 0, 768, 200);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 6;
  ctx.strokeRect(4, 4, 760, 192);

  ctx.fillStyle = trainId === 'fuxing' ? '#133764' : trainId === 'green' ? '#144c2b' : '#3a291c';
  ctx.fillRect(8, 8, 752, 54);
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 30px "PingFang SC", sans-serif';
  ctx.textAlign = 'left';
  const hdr =
    trainId === 'fuxing'
      ? '2 站台  G102  开往 北京南   正在检票'
      : trainId === 'green'
        ? '2 站台  K128  开往 哈尔滨   准点候车'
        : '2 站台  S01   干线蒸汽专列   正在上水';
  ctx.fillText(hdr, 24, 45);

  ctx.fillStyle = '#f59e0b';
  ctx.font = '600 26px "PingFang SC", monospace';
  const row1 =
    trainId === 'fuxing'
      ? '1 站台  G101  CR400  6 节编组   01-06 车厢'
      : trainId === 'green'
        ? '1 站台  T48   DF4D   6 节编组   硬座 / 卧铺'
        : '1 站台  BR01  蒸汽干线 5 节编组  站台停靠';
  ctx.fillText(row1, 24, 110);

  ctx.fillStyle = '#38bdf8';
  ctx.font = '500 24px "PingFang SC", sans-serif';
  const row2 =
    trainId === 'fuxing'
      ? '3 站台  G208  14:35 发车  |  4 站台  G315  14:48 发车'
      : trainId === 'green'
        ? '3 站台  Z21   14:40 发车  |  4 站台  K59   15:05 发车'
        : '3 站台  机务段整备线       |  4 站台  复古站台候车区';
  ctx.fillText(row2, 24, 162);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

export function createLedDisplayTexture(speedKmh: number): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 64);
  ctx.fillStyle = '#080c12';
  ctx.fillRect(0, 0, 256, 64);
  ctx.strokeStyle = '#2a3c52';
  ctx.lineWidth = 3;
  ctx.strokeRect(2, 2, 252, 60);
  ctx.fillStyle = '#fb923c';
  ctx.font = '700 28px "SF Pro Display", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${Math.round(speedKmh)} km/h`, 128, 34);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createPressureGaugeTexture(): THREE.CanvasTexture {
  const [c, ctx] = makeCanvas(128, 128);
  ctx.fillStyle = '#f5eedc';
  ctx.beginPath();
  ctx.arc(64, 64, 60, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#2d241b';
  ctx.lineWidth = 5;
  ctx.stroke();

  for (let i = 0; i <= 10; i++) {
    const a = Math.PI * 0.75 + (i / 10) * Math.PI * 1.5;
    ctx.beginPath();
    ctx.moveTo(64 + Math.cos(a) * 42, 64 + Math.sin(a) * 42);
    ctx.lineTo(64 + Math.cos(a) * 53, 64 + Math.sin(a) * 53);
    ctx.strokeStyle = i >= 8 ? '#b91c1c' : '#1f2328';
    ctx.lineWidth = 3;
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(64, 64);
  ctx.lineTo(94, 38);
  ctx.strokeStyle = '#b91c1c';
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.fillStyle = '#1f2328';
  ctx.beginPath();
  ctx.arc(64, 64, 6, 0, Math.PI * 2);
  ctx.fill();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
