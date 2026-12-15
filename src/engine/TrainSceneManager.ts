import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import {
  TRAIN_SPECS,
  type CameraPresetId,
  type HotspotDefinition,
  type TimeOfDay,
  type TrainId,
  type TrainInteractiveState,
} from '../types/train';
import { TrainAudioEngine } from './audioEngine';
import { ParticleSystem } from './particles';
import { loadRealHDRI, type LoadedHDRI } from './realAssets';
import {
  buildRealGreenTrain,
  buildRealHighSpeedTrain,
  buildRealSteamTrain,
} from './realGlbTrains';
import { createTrackWorld, type TrackWorldHandle } from './trackWorld';
import type { TrainBuilderResult } from './trains/types';

export interface ProjectedHotspot extends HotspotDefinition {
  screenX: number;
  screenY: number;
  visible: boolean;
}

export interface SceneCallbacks {
  onStateSync: (snapshot: TrainInteractiveState) => void;
  onHotspotsProject: (projected: ProjectedHotspot[]) => void;
  onPartClicked: (action: string, label: string) => void;
}

export class TrainSceneManager {
  private container: HTMLElement;
  private callbacks: SceneCallbacks;

  private renderer: THREE.WebGLRenderer;
  private composer: EffectComposer;
  private gtaoPass: GTAOPass;
  private bloomPass: UnrealBloomPass;
  private composerTarget: THREE.WebGLRenderTarget;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private pmremGenerator: THREE.PMREMGenerator;
  private hdriCache: Partial<Record<TimeOfDay, LoadedHDRI>> = {};
  private currentTod: TimeOfDay = 'day';

  private hemiLight: THREE.HemisphereLight;
  private sunLight: THREE.DirectionalLight;
  private fillLight: THREE.DirectionalLight;

  private trackWorld: TrackWorldHandle;
  private particles: ParticleSystem;
  public readonly audio: TrainAudioEngine;

  private trains: Partial<Record<TrainId, TrainBuilderResult>> = {};
  private activeTrainId: TrainId = 'fuxing';
  private activeCameraPreset: CameraPresetId = 'overview';

  private state: TrainInteractiveState = {
    motionPhase: 'stopped',
    targetSpeedKmh: 0,
    actualSpeedKmh: 0,
    stationDistanceM: 0,
    signalGreen: false,
    braking: false,
    doorsOpen: true,
    cutawayMode: false,
    headlightsOn: true,
    windowsOpen: false,
    fireboxOpen: true,
    coalLevel: 0.78,
    steamVenting: false,
    wipersActive: false,
    engineHoodOpen: false,
    pantographUp: true,
    noseHatchOpen: false,
    bogieSkirtsOpen: false,
    gridPowered: true,
  };

  private travelDistM = 0;
  private stationX = 0; // 0 = train aligned squarely at platform
  private arrivalNominalDecel = 2.0;

  // Camera smooth tweening
  private tweenActive = false;
  private tweenGoalPos = new THREE.Vector3();
  private tweenGoalTarget = new THREE.Vector3();

  // Pointer interaction for raycasting vs orbiting
  private pointerDownPos = new THREE.Vector2();
  private raycaster = new THREE.Raycaster();

  private rafId = 0;
  private lastTimeMs = performance.now();
  private elapsedS = 0;
  private lastUiSyncS = 0;
  private disposed = false;

  constructor(container: HTMLElement, callbacks: SceneCallbacks, initialTrain: TrainId = 'fuxing') {
    this.container = container;
    this.callbacks = callbacks;
    this.activeTrainId = initialTrain;

    // Renderer
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);

    // Scene + Real Poly Haven 2K Photographic HDRI Sky & Physically Based IBL Reflections
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xcbdbe8);
    this.scene.fog = new THREE.FogExp2(0xd5e2ec, 0.0022);

    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.pmremGenerator.compileEquirectangularShader();

    // Camera & OrbitControls (widen FOV slightly on narrow portrait phones so the full train nose & hub stay framed)
    const initW = Math.max(1, container.clientWidth);
    const initH = Math.max(1, container.clientHeight);
    const initAspect = initW / initH;
    this.camera = new THREE.PerspectiveCamera(initAspect < 0.85 ? 58 : 42, initAspect, 0.1, 650);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.minDistance = 0.35;
    this.controls.maxDistance = 96;
    this.controls.maxPolarAngle = Math.PI * 0.492; // Stay cleanly above ballast ground

    // Game-Engine HDR Post-Processing Pipeline (4x MSAA + GTAO Contact Shadows + Selective HDR Bloom + ACES Output)
    this.composerTarget = new THREE.WebGLRenderTarget(initW, initH, {
      type: THREE.HalfFloatType,
      samples: 4,
    });
    this.composer = new EffectComposer(this.renderer, this.composerTarget);
    this.composer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.composer.setSize(initW, initH);

    const renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(renderPass);

    this.gtaoPass = new GTAOPass(this.scene, this.camera, initW, initH);
    this.gtaoPass.output = GTAOPass.OUTPUT.Default;
    this.gtaoPass.blendIntensity = 0.52;
    this.gtaoPass.updateGtaoMaterial({
      radius: 0.42,
      distanceExponent: 1.5,
      thickness: 1.4,
      samples: 12,
      scale: 1.0,
    });
    this.gtaoPass.updatePdMaterial({
      lumaPhi: 10,
      depthPhi: 2,
      normalPhi: 3,
      radius: 4,
      radiusExponent: 1,
      rings: 2,
      samples: 8,
    });
    this.composer.addPass(this.gtaoPass);

    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(initW, initH), 0.12, 0.35, 1.48);
    this.composer.addPass(this.bloomPass);

    const outputPass = new OutputPass();
    this.composer.addPass(outputPass);

    // Lighting — Sun positioned on -Z/+X quarter to brightly illuminate Platform 1 side + cast grounded shadows across Track 1–4!
    this.hemiLight = new THREE.HemisphereLight(0xeef6ff, 0x5c5346, 0.85);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff5e4, 2.55);
    this.sunLight.position.set(38, 44, -28);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(2048, 2048);
    this.sunLight.shadow.camera.near = 6;
    this.sunLight.shadow.camera.far = 165;
    this.sunLight.shadow.camera.left = -76;
    this.sunLight.shadow.camera.right = 56;
    this.sunLight.shadow.camera.top = 34;
    this.sunLight.shadow.camera.bottom = -34;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.03;
    this.scene.add(this.sunLight);

    this.fillLight = new THREE.DirectionalLight(0xbcd8f8, 0.55);
    this.fillLight.position.set(-28, 18, 30);
    this.scene.add(this.fillLight);

    // Subsystems
    this.trackWorld = createTrackWorld();
    this.scene.add(this.trackWorld.group);

    this.particles = new ParticleSystem(260);
    this.scene.add(this.particles.group);

    this.audio = new TrainAudioEngine();

    // Lazily build ONLY the initial active train first so textures, HDRI & train load fast over Tailscale & mobile
    this.getOrBuildTrain(this.activeTrainId);

    this.trackWorld.setTrainEra(this.activeTrainId);
    this.trackWorld.setSignalGreen(false);
    this.setTimeOfDay('day');
    this.applyCameraPreset('overview', true);

    // Listeners
    this.renderer.domElement.addEventListener('pointerdown', this.onPointerDown);
    this.renderer.domElement.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('resize', this.onResize);

    this.callbacks.onStateSync({ ...this.state });
    this.animate();
  }

  private getOrBuildTrain(id: TrainId): TrainBuilderResult {
    let existing = this.trains[id];
    if (!existing) {
      existing =
        id === 'steam'
          ? buildRealSteamTrain()
          : id === 'green'
            ? buildRealGreenTrain()
            : buildRealHighSpeedTrain();
      existing.group.visible = id === this.activeTrainId;
      this.scene.add(existing.group);
      this.trains[id] = existing;
    }
    return existing;
  }

  public getState(): TrainInteractiveState {
    return { ...this.state };
  }

  public getActiveTrainId(): TrainId {
    return this.activeTrainId;
  }

  public selectTrain(id: TrainId): void {
    if (this.activeTrainId === id) return;
    void this.audio.unlock();
    this.activeTrainId = id;
    this.getOrBuildTrain(id);
    (Object.keys(this.trains) as TrainId[]).forEach((k) => {
      const t = this.trains[k];
      if (t) t.group.visible = k === id;
    });
    this.particles.clear();
    this.trackWorld.setTrainEra(id);

    // Reset station alignment cleanly so child greets new train at platform
    this.stationX = 0;
    this.state.motionPhase = 'stopped';
    this.state.targetSpeedKmh = 0;
    this.state.actualSpeedKmh = 0;
    this.state.braking = false;
    this.state.signalGreen = false;
    this.state.doorsOpen = true;
    this.state.cutawayMode = false;
    this.state.bogieSkirtsOpen = false;
    this.state.engineHoodOpen = false;
    this.state.noseHatchOpen = false;
    if (id === 'fuxing') {
      this.state.pantographUp = true;
      this.state.gridPowered = true;
    }
    this.trackWorld.setSignalGreen(false);

    this.applyCameraPreset('overview', false);
    this.callbacks.onStateSync({ ...this.state });
  }

  public setTimeOfDay(tod: TimeOfDay): void {
    void this.audio.unlock();
    this.currentTod = tod;

    if (tod === 'day') {
      (this.scene.fog as THREE.FogExp2).color.setHex(0xd6e2ec);
      (this.scene.fog as THREE.FogExp2).density = 0.0018;
      this.hemiLight.color.setHex(0xe5f0ff);
      this.hemiLight.groundColor.setHex(0x635b4e);
      this.hemiLight.intensity = 0.78;
      this.sunLight.color.setHex(0xfff4e0);
      this.sunLight.intensity = 2.65;
      this.sunLight.position.set(38, 44, -28);
      this.fillLight.color.setHex(0x9bc0e6);
      this.fillLight.intensity = 0.52;
      this.renderer.toneMappingExposure = 0.96;
      this.bloomPass.strength = 0.12;
    } else {
      (this.scene.fog as THREE.FogExp2).color.setHex(0x3a3242);
      (this.scene.fog as THREE.FogExp2).density = 0.0028;
      this.hemiLight.color.setHex(0x7c8db0);
      this.hemiLight.groundColor.setHex(0x28211d);
      this.hemiLight.intensity = 0.62;
      this.sunLight.color.setHex(0xff9b50);
      this.sunLight.intensity = 1.9;
      this.sunLight.position.set(-42, 16, -24);
      this.fillLight.color.setHex(0x4b6a9c);
      this.fillLight.intensity = 0.45;
      this.renderer.toneMappingExposure = 1.04;
      this.bloomPass.strength = 0.28;
    }

    const applyHDRI = (loaded: LoadedHDRI) => {
      if (this.disposed || this.currentTod !== tod) return;
      this.scene.background = loaded.rawTexture;
      this.scene.environment = loaded.envTarget.texture;
    };

    const cached = this.hdriCache[tod];
    if (cached) {
      applyHDRI(cached);
      return;
    }

    const file = tod === 'day' ? 'day_sky_2k.hdr' : 'dusk_sky_2k.hdr';
    void loadRealHDRI(this.pmremGenerator, file)
      .then((loaded) => {
        if (this.disposed) {
          loaded.rawTexture.dispose();
          loaded.envTarget.dispose();
          return;
        }
        this.hdriCache[tod] = loaded;
        applyHDRI(loaded);
      })
      .catch(() => {
        // Fallback solid background if HDRI unavailable
        this.scene.background = new THREE.Color(tod === 'day' ? 0xcadceb : 0x262838);
      });
  }

  public depart(): void {
    this.audio.unlock();
    if (this.activeTrainId === 'fuxing' && !this.state.pantographUp) {
      this.callbacks.onPartClicked('pantograph', '受电弓未升起，请先升弓接通 27.5kV 电网才能发车');
      return;
    }

    const spec = TRAIN_SPECS[this.activeTrainId];
    if (this.state.doorsOpen) {
      this.state.doorsOpen = false;
      this.audio.playDoorSound(false);
    }
    this.state.braking = false;
    this.state.signalGreen = true;
    this.trackWorld.setSignalGreen(true);
    this.state.motionPhase = 'departing';
    this.state.targetSpeedKmh = spec.cruiseSpeedKmh;

    const activeTrain = this.getOrBuildTrain(this.activeTrainId);
    activeTrain.triggerActionEffect('whistle', {
      particles: this.particles,
      audio: this.audio,
    });
    if (this.activeTrainId === 'steam') {
      activeTrain.triggerActionEffect('vent', {
        particles: this.particles,
        audio: this.audio,
      });
    }
    this.callbacks.onStateSync({ ...this.state });
  }

  public arriveAtStation(): void {
    this.audio.unlock();
    if (Math.abs(this.stationX) < 1.0 && this.state.actualSpeedKmh < 1.5) {
      // Already parked cleanly at platform
      this.stationX = 0;
      this.state.actualSpeedKmh = 0;
      this.state.targetSpeedKmh = 0;
      this.state.motionPhase = 'stopped';
      this.state.doorsOpen = true;
      this.callbacks.onStateSync({ ...this.state });
      return;
    }

    const currentSpeedMs = this.state.actualSpeedKmh / 3.6;
    // Always place station cleanly ahead if already passed or too close/far
    const approachSpeedMs = Math.max(10, currentSpeedMs);
    if (this.stationX <= 12 || this.stationX > 320) {
      this.stationX = Math.max(58, Math.min(240, approachSpeedMs * 2.5));
    }

    // Ensure train has steady approach momentum if starting from standstill away from platform
    if (currentSpeedMs < 5) {
      this.state.actualSpeedKmh = approachSpeedMs * 3.6;
    }

    const vStart = Math.max(0.5, this.state.actualSpeedKmh / 3.6);
    // Exact kinematic deceleration so v hits 0 precisely at stationX = 0 without accelerating
    this.arrivalNominalDecel = (vStart * vStart) / (2 * Math.max(15, this.stationX));
    this.state.motionPhase = 'arriving';
    this.state.targetSpeedKmh = 0;
    this.state.braking = true;
    this.state.signalGreen = false;
    this.trackWorld.setSignalGreen(false);
    this.callbacks.onStateSync({ ...this.state });
  }

  public setTargetSpeed(kmh: number): void {
    this.audio.unlock();
    const spec = TRAIN_SPECS[this.activeTrainId];
    const clamped = Math.max(0, Math.min(spec.maxSpeedKmh, kmh));

    if (this.activeTrainId === 'fuxing' && !this.state.pantographUp && clamped > 0) {
      this.callbacks.onPartClicked('pantograph', '受电弓已降下断电，请先升弓连接接触网');
      return;
    }

    if (clamped > 0 && this.state.doorsOpen) {
      this.state.doorsOpen = false;
      this.audio.playDoorSound(false);
    }

    this.state.targetSpeedKmh = clamped;
    this.state.braking = clamped < this.state.actualSpeedKmh - 2;
    this.state.motionPhase = clamped > 0 ? 'cruising' : 'stopped';
    this.state.signalGreen = clamped > 0;
    this.trackWorld.setSignalGreen(clamped > 0);
    this.callbacks.onStateSync({ ...this.state });
  }

  public triggerAction(action: string, label?: string): void {
    this.audio.unlock();
    const train = this.getOrBuildTrain(this.activeTrainId);

    switch (action) {
      case 'whistle':
        train.triggerActionEffect('whistle', { particles: this.particles, audio: this.audio });
        break;
      case 'vent':
        train.triggerActionEffect('vent', { particles: this.particles, audio: this.audio });
        break;
      case 'firebox':
        this.state.fireboxOpen = !this.state.fireboxOpen;
        break;
      case 'stoke':
        this.state.fireboxOpen = true;
        this.state.coalLevel = Math.min(1, this.state.coalLevel + 0.25);
        train.triggerActionEffect('stoke', { particles: this.particles, audio: this.audio });
        break;
      case 'door':
        this.state.doorsOpen = !this.state.doorsOpen;
        this.audio.playDoorSound(this.state.doorsOpen);
        break;
      case 'cutaway':
        this.state.cutawayMode = !this.state.cutawayMode;
        break;
      case 'headlight':
        this.state.headlightsOn = !this.state.headlightsOn;
        break;
      case 'windows':
        this.state.windowsOpen = !this.state.windowsOpen;
        break;
      case 'wipers':
        this.state.wipersActive = !this.state.wipersActive;
        break;
      case 'engine':
        this.state.engineHoodOpen = !this.state.engineHoodOpen;
        if (this.state.engineHoodOpen && this.activeCameraPreset === 'overview') {
          this.applyCameraPreset('mechanism', false);
        }
        break;
      case 'pantograph':
        this.state.pantographUp = !this.state.pantographUp;
        this.state.gridPowered = this.state.pantographUp;
        train.triggerActionEffect('pantograph', { particles: this.particles, audio: this.audio });
        if (!this.state.pantographUp && this.state.targetSpeedKmh > 0) {
          // Coast to stop when losing 27.5kV catenary power!
          this.state.targetSpeedKmh = 0;
          this.state.motionPhase = 'stopped';
        }
        break;
      case 'nose':
        this.state.noseHatchOpen = !this.state.noseHatchOpen;
        break;
      case 'skirts':
        this.state.bogieSkirtsOpen = !this.state.bogieSkirtsOpen;
        break;
      case 'wheels':
        if (this.activeTrainId === 'fuxing') {
          this.state.bogieSkirtsOpen = true;
        }
        this.applyCameraPreset('wheelRail', false);
        break;
      case 'cab':
        this.state.cutawayMode = false;
        this.applyCameraPreset('cab', false);
        break;
      case 'cabin':
        this.state.cutawayMode = false;
        this.applyCameraPreset('cabin', false);
        break;
      default:
        break;
    }

    this.callbacks.onStateSync({ ...this.state });
    if (label) {
      this.callbacks.onPartClicked(action, label);
    }
  }

  public applyCameraPreset(preset: CameraPresetId, instant = false): void {
    if (!instant) void this.audio.unlock();
    this.activeCameraPreset = preset;

    const pos = new THREE.Vector3();
    const target = new THREE.Vector3();

    if (preset === 'overview') {
      // Hero Platform 1 observer view: standing ON Platform 1 (-Z) looking across our 5-6 car train
      // toward Track 2, Island Platform 2-3, elevated glass concourse, Tracks 3-4 & opposite station hall!
      if (this.activeTrainId === 'steam') {
        pos.set(34.8, 3.65, -5.6);
        target.set(0.5, 2.25, 3.5);
      } else if (this.activeTrainId === 'green') {
        pos.set(34.5, 3.65, -5.6);
        target.set(-2.5, 2.25, 3.5);
      } else {
        pos.set(33.5, 3.65, -5.6);
        target.set(-2.0, 2.25, 3.5);
      }
    } else if (preset === 'wheelRail') {
      // Unobstructed rail-level close-up from Track 1-2 inter-track corridor looking back at wheels & Platform 1
      if (this.activeTrainId === 'steam') {
        pos.set(20.6, 0.88, 3.15);
        target.set(16.9, 0.8, 0.75);
      } else if (this.activeTrainId === 'green') {
        pos.set(21.4, 0.76, 2.95);
        target.set(18.0, 0.68, 0.75);
      } else {
        pos.set(20.6, 0.76, 2.95);
        target.set(17.5, 0.68, 0.75);
      }
    } else if (preset === 'cab') {
      // Enter directly INSIDE the locomotive cab facing controls & forward track windshield view
      this.state.cutawayMode = false;
      if (this.activeTrainId === 'steam') {
        this.state.fireboxOpen = true;
        pos.set(9.88, 2.86, 0.42);
        target.set(12.05, 2.72, -0.04);
      } else if (this.activeTrainId === 'green') {
        pos.set(21.45, 3.38, 0.0);
        target.set(23.6, 3.02, 0);
      } else {
        pos.set(20.22, 2.98, 0.0);
        target.set(23.8, 2.68, 0.0);
      }
      this.callbacks.onStateSync({ ...this.state });
    } else if (preset === 'cabin') {
      // Step directly INSIDE Coach 1's center passenger aisle between seats & tables
      this.state.cutawayMode = false;
      if (this.activeTrainId === 'steam') {
        pos.set(-8.2, 2.66, 0.0);
        target.set(-4.8, 2.38, 0);
      } else if (this.activeTrainId === 'green') {
        pos.set(-6.8, 2.66, 0.0);
        target.set(-3.4, 2.38, 0);
      } else {
        pos.set(-14.6, 2.64, 0.0);
        target.set(-10.8, 2.36, 0);
      }
      this.callbacks.onStateSync({ ...this.state });
    } else if (preset === 'mechanism') {
      if (this.activeTrainId === 'steam') {
        this.state.fireboxOpen = true;
        this.state.cutawayMode = true;
        pos.set(7.6, 3.0, -4.4);
        target.set(11.9, 2.5, 0);
      } else if (this.activeTrainId === 'green') {
        this.state.engineHoodOpen = true;
        this.state.cutawayMode = true;
        pos.set(17.5, 3.85, -7.2);
        target.set(13.5, 2.35, 0);
      } else {
        this.state.cutawayMode = false;
        pos.set(13.2, 6.05, -5.2);
        target.set(8.1, 4.95, 0);
      }
      this.callbacks.onStateSync({ ...this.state });
    } else if (preset === 'platform') {
      // Standing on Platform 1 watching the full 5-6 car train depart & brake into the station hub
      pos.set(this.stationX + 30, 2.55, -4.6);
      target.set(this.stationX + 4, 2.0, 0);
    }

    if (instant) {
      this.camera.position.copy(pos);
      this.controls.target.copy(target);
      this.controls.update();
      this.tweenActive = false;
    } else {
      this.tweenGoalPos.copy(pos);
      this.tweenGoalTarget.copy(target);
      this.tweenActive = true;
    }
  }

  private onPointerDown = (e: PointerEvent) => {
    this.audio.unlock();
    this.pointerDownPos.set(e.clientX, e.clientY);
    // Cancel camera tween if user starts orbiting manually
    this.tweenActive = false;
  };

  private onPointerUp = (e: PointerEvent) => {
    const dist = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
    if (dist > 6) return; // Dragged to orbit, not a click

    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1
    );

    this.raycaster.setFromCamera(ndc, this.camera);
    const activeGroup = this.getOrBuildTrain(this.activeTrainId).group;
    const hits = this.raycaster.intersectObjects(activeGroup.children, true);

    for (const hit of hits) {
      let obj: THREE.Object3D | null = hit.object;
      while (obj && obj !== activeGroup) {
        if (obj.userData.action) {
          this.triggerAction(obj.userData.action as string, obj.userData.label as string);
          return;
        }
        obj = obj.parent;
      }
    }
  };

  private onResize = () => {
    if (!this.container || this.disposed) return;
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    const aspect = w / h;
    this.camera.fov = aspect < 0.85 ? 58 : 42;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.gtaoPass.setSize(w, h);
    this.bloomPass.setSize(w, h);
  };

  private animate = () => {
    if (this.disposed) return;
    this.rafId = requestAnimationFrame(this.animate);

    const nowMs = performance.now();
    const dt = Math.min(0.05, (nowMs - this.lastTimeMs) / 1000);
    this.lastTimeMs = nowMs;
    this.elapsedS += dt;

    // 1. Physics & Station Arrival / Departure Kinematics
    let speedMs = this.state.actualSpeedKmh / 3.6;

    if (this.state.motionPhase === 'arriving') {
      // Smooth braking curve hitting v=0 cleanly at stationX=0
      if (this.stationX <= 0.25 || (this.stationX <= 1.2 && speedMs < 0.35)) {
        this.stationX = 0;
        speedMs = 0;
        this.state.actualSpeedKmh = 0;
        this.state.motionPhase = 'stopped';
        this.state.braking = false;
        this.state.doorsOpen = true;
        this.audio.playDoorSound(true);
        this.callbacks.onStateSync({ ...this.state });
      } else {
        const desiredV = Math.sqrt(Math.max(0, 2 * this.arrivalNominalDecel * this.stationX));
        // Never accelerate above current speed during deceleration; blend smoothly downward
        if (speedMs > desiredV) {
          speedMs = Math.max(0.45, desiredV);
        } else {
          speedMs = Math.max(0.45, speedMs - this.arrivalNominalDecel * dt * 0.5);
        }
        this.state.braking = true;
      }
    } else {
      const targetMs = this.state.targetSpeedKmh / 3.6;
      const accelRate =
        this.activeTrainId === 'steam'
          ? 2.8
          : this.activeTrainId === 'green'
            ? 5.2
            : 12.5;
      const decelRate = this.activeTrainId === 'fuxing' ? 16 : 6.5;

      if (speedMs < targetMs) {
        speedMs = Math.min(targetMs, speedMs + accelRate * dt);
        this.state.braking = false;
      } else if (speedMs > targetMs) {
        speedMs = Math.max(targetMs, speedMs - decelRate * dt);
        this.state.braking = speedMs > 0.4;
      } else {
        this.state.braking = false;
      }

      if (this.state.motionPhase === 'departing' && Math.abs(speedMs - targetMs) < 0.3 && targetMs > 0) {
        this.state.motionPhase = 'cruising';
      }
      if (speedMs < 0.05 && targetMs === 0) {
        speedMs = 0;
        this.state.motionPhase = 'stopped';
        this.state.braking = false;
      }
    }

    this.state.actualSpeedKmh = speedMs * 3.6;
    this.travelDistM += speedMs * dt;
    this.stationX -= speedMs * dt;
    // If cruising indefinitely past -360m, keep station distance tracking cleanly
    if (this.state.motionPhase === 'cruising' && this.stationX < -360) {
      this.stationX = -360;
    }
    this.state.stationDistanceM = Math.max(0, Math.round(this.stationX));

    // Gently burn coal over time when moving fast in Steam mode
    if (this.activeTrainId === 'steam' && speedMs > 1) {
      this.state.coalLevel = Math.max(0.25, this.state.coalLevel - dt * 0.004);
    }

    // 2. Update track, particles, audio & active train
    this.trackWorld.update(this.travelDistM, this.stationX, this.elapsedS, this.activeTrainId);
    this.particles.update(dt, -speedMs);
    this.audio.updateContinuous(this.activeTrainId, this.state.actualSpeedKmh, {
      fireboxOpen: this.state.fireboxOpen,
      gridPowered: this.state.pantographUp,
    });

    const pantoWorldX = 8.1;
    const contactWireZ = this.trackWorld.getContactWireZAtX(pantoWorldX, this.travelDistM);
    const activeTrain = this.getOrBuildTrain(this.activeTrainId);
    activeTrain.update({
      dt,
      timeS: this.elapsedS,
      speedMs,
      travelDistM: this.travelDistM,
      state: this.state,
      particles: this.particles,
      audio: this.audio,
      contactWireZ,
    });

    // 3. Camera updates (Station Platform frame OR smooth Orbit preset tween)
    if (this.activeCameraPreset === 'platform' && !this.tweenActive) {
      const clampedStationX = THREE.MathUtils.clamp(this.stationX, -140, 140);
      this.camera.position.set(clampedStationX + 30, 2.55, -4.6);
      this.controls.target.set(Math.min(26, Math.max(-26, clampedStationX * 0.35)), 2.0, 0);
    } else if (this.tweenActive) {
      const k = Math.min(1, dt * 5.5);
      this.camera.position.lerp(this.tweenGoalPos, k);
      this.controls.target.lerp(this.tweenGoalTarget, k);
      if (this.camera.position.distanceTo(this.tweenGoalPos) < 0.04) {
        this.tweenActive = false;
      }
    }
    this.controls.update();

    // 4. Render via Game-Engine Post-Processing Composer (GTAO + HDR Bloom + ACES ToneMapping)
    this.composer.render();

    // 5. Project 3D Hotspots to screen coordinates
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    const activeHotspots = activeTrain.hotspots;
    const projected: ProjectedHotspot[] = activeHotspots.map((hs) => {
      const v = new THREE.Vector3(...hs.localPosition);
      v.project(this.camera);
      const onScreen = v.z < 1 && v.x >= -0.94 && v.x <= 0.94 && v.y >= -0.88 && v.y <= 0.88;
      return {
        ...hs,
        screenX: (v.x * 0.5 + 0.5) * w,
        screenY: (-v.y * 0.5 + 0.5) * h,
        visible: onScreen,
      };
    });
    this.callbacks.onHotspotsProject(projected);

    // Periodic state sync for live speedometer & station distance readout (~12Hz)
    if (this.elapsedS - this.lastUiSyncS > 0.08) {
      this.lastUiSyncS = this.elapsedS;
      this.callbacks.onStateSync({ ...this.state });
    }
  };

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    window.removeEventListener('resize', this.onResize);
    this.renderer.domElement.removeEventListener('pointerdown', this.onPointerDown);
    this.renderer.domElement.removeEventListener('pointerup', this.onPointerUp);
    this.controls.dispose();
    this.trackWorld.dispose();
    this.particles.dispose();
    Object.values(this.trains).forEach((t) => t?.dispose());
    Object.values(this.hdriCache).forEach((entry) => {
      entry?.rawTexture.dispose();
      entry?.envTarget.dispose();
    });
    this.pmremGenerator.dispose();
    this.gtaoPass.dispose();
    this.bloomPass.dispose();
    this.composerTarget.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
