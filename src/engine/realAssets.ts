import * as THREE from 'three';
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js';

const texLoader = new THREE.TextureLoader();
const rgbeLoader = new RGBELoader();

export interface ScannedPBRSet {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
}

function configureRepeat(tex: THREE.Texture, rx: number, ry: number, isColor: boolean): THREE.Texture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(rx, ry);
  tex.anisotropy = 8;
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  return tex;
}

const BASE = import.meta.env.BASE_URL;

export function loadScannedPBR(
  key: 'ballast' | 'terrain' | 'concrete' | 'wood' | 'metal' | 'rust' | 'stone_wall',
  repeatX = 1,
  repeatY = 1
): ScannedPBRSet {
  const map = configureRepeat(texLoader.load(`${BASE}assets/pbr/${key}_diff.jpg`), repeatX, repeatY, true);
  const normalMap = configureRepeat(texLoader.load(`${BASE}assets/pbr/${key}_nor.jpg`), repeatX, repeatY, false);
  const roughnessMap = configureRepeat(texLoader.load(`${BASE}assets/pbr/${key}_rough.jpg`), repeatX, repeatY, false);
  return { map, normalMap, roughnessMap };
}

export function loadPhotoMap(filename: string, repeatX = 1, repeatY = 1): THREE.Texture {
  const tex = texLoader.load(`${BASE}assets/photo/${filename}`);
  tex.wrapS = repeatX > 1 ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeatY > 1 ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = 8;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export interface LoadedHDRI {
  rawTexture: THREE.DataTexture;
  envTarget: THREE.WebGLRenderTarget;
}

export function loadRealHDRI(
  pmremGenerator: THREE.PMREMGenerator,
  filename: 'day_sky_2k.hdr' | 'dusk_sky_2k.hdr'
): Promise<LoadedHDRI> {
  return new Promise((resolve, reject) => {
    rgbeLoader.load(
      `${BASE}assets/hdri/${filename}`,
      (rawTexture) => {
        rawTexture.mapping = THREE.EquirectangularReflectionMapping;
        const envTarget = pmremGenerator.fromEquirectangular(rawTexture);
        resolve({ rawTexture, envTarget });
      },
      undefined,
      (err) => reject(err)
    );
  });
}
