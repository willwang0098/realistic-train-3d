import * as THREE from 'three';
import type { HotspotDefinition, TrainInteractiveState } from '../../types/train';
import type { ParticleSystem } from '../particles';
import type { TrainAudioEngine } from '../audioEngine';

export interface TrainUpdateContext {
  dt: number;
  timeS: number;
  speedMs: number;
  travelDistM: number;
  state: TrainInteractiveState;
  particles: ParticleSystem;
  audio: TrainAudioEngine;
  contactWireZ: number;
}

export interface TrainBuilderResult {
  group: THREE.Group;
  hotspots: HotspotDefinition[];
  triggerActionEffect: (action: string, ctx: { particles: ParticleSystem; audio: TrainAudioEngine }) => void;
  update: (ctx: TrainUpdateContext) => void;
  dispose: () => void;
}

export function tagInteractive(obj: THREE.Object3D, action: string, label: string): void {
  obj.traverse((child) => {
    child.userData.action = action;
    child.userData.label = label;
  });
}
