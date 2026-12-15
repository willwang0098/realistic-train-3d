import type { TrainId } from '../types/train';

export interface AudioStatusSnapshot {
  unlocked: boolean;
  muted: boolean;
}

export class TrainAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private whiteNoiseBuffer: AudioBuffer | null = null;
  private brownNoiseBuffer: AudioBuffer | null = null;

  // Continuous engine & airflow loop nodes
  private loopSource: AudioBufferSourceNode | null = null;
  private loopFilter: BiquadFilterNode | null = null;
  private loopGain: GainNode | null = null;

  // Primary & harmonic continuous traction oscillators (VVVF / diesel)
  private toneOscA: OscillatorNode | null = null;
  private toneOscB: OscillatorNode | null = null;
  private toneFilter: BiquadFilterNode | null = null;
  private toneGain: GainNode | null = null;

  // Diesel pulse LFO
  private lfoOsc: OscillatorNode | null = null;
  private lfoGain: GainNode | null = null;

  private muted = false;
  private initialized = false;
  private statusListeners = new Set<(status: AudioStatusSnapshot) => void>();

  public subscribe(listener: (status: AudioStatusSnapshot) => void): () => void {
    this.statusListeners.add(listener);
    listener(this.getStatus());
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  public getStatus(): AudioStatusSnapshot {
    const running = this.initialized && this.ctx?.state === 'running';
    return {
      unlocked: Boolean(running),
      muted: this.muted,
    };
  }

  private notifyStatus(): void {
    const snap = this.getStatus();
    this.statusListeners.forEach((fn) => fn(snap));
  }

  public unlock(): Promise<boolean> {
    try {
      const nav = navigator as unknown as { audioSession?: { type: string } };
      if (nav.audioSession) {
        nav.audioSession.type = 'playback';
      }
    } catch {
      // Ignore if AudioSession API is unavailable
    }

    if (!this.initialized) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return Promise.resolve(false);

      this.ctx = new AudioCtx();
      this.ctx.addEventListener('statechange', () => this.notifyStatus());

      // Soft limiter compressor prevents distortion while allowing clear mobile/laptop volume
      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.value = -10;
      compressor.knee.value = 12;
      compressor.ratio.value = 6;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.15;
      compressor.connect(this.ctx.destination);

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.85;
      this.masterGain.connect(compressor);

      // Build 2s White Noise (crisp steam/air/arc) & Pink-Brown Noise (warm low rumble/wind)
      const sampleRate = this.ctx.sampleRate;
      const len = sampleRate * 2;
      this.whiteNoiseBuffer = this.ctx.createBuffer(1, len, sampleRate);
      this.brownNoiseBuffer = this.ctx.createBuffer(1, len, sampleRate);

      const wData = this.whiteNoiseBuffer.getChannelData(0);
      const bData = this.brownNoiseBuffer.getChannelData(0);
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        wData[i] = white * 0.72;
        // 3-pole pink-warm noise retains rich 150-900 Hz body audible on mobile speakers
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.95 * b2 + white * 0.048;
        bData[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.08) * 1.45));
      }

      // Continuous airflow / boiler hiss / rolling wind bed
      this.loopSource = this.ctx.createBufferSource();
      this.loopSource.buffer = this.brownNoiseBuffer;
      this.loopSource.loop = true;

      this.loopFilter = this.ctx.createBiquadFilter();
      this.loopFilter.type = 'lowpass';
      this.loopFilter.frequency.value = 420;

      this.loopGain = this.ctx.createGain();
      this.loopGain.gain.value = 0.0;

      this.loopSource.connect(this.loopFilter);
      this.loopFilter.connect(this.loopGain);
      this.loopGain.connect(this.masterGain);
      this.loopSource.start();

      // Continuous Dual-Oscillator Traction Bus (HSR VVVF Inverter / Diesel Engine)
      this.toneOscA = this.ctx.createOscillator();
      this.toneOscB = this.ctx.createOscillator();
      this.toneOscA.type = 'triangle';
      this.toneOscB.type = 'sine';
      this.toneOscA.frequency.value = 135;
      this.toneOscB.frequency.value = 270;

      this.toneFilter = this.ctx.createBiquadFilter();
      this.toneFilter.type = 'lowpass';
      this.toneFilter.frequency.value = 950;

      this.toneGain = this.ctx.createGain();
      this.toneGain.gain.value = 0;

      this.toneOscA.connect(this.toneFilter);
      this.toneOscB.connect(this.toneFilter);
      this.toneFilter.connect(this.toneGain);
      this.toneGain.connect(this.masterGain);

      this.lfoOsc = this.ctx.createOscillator();
      this.lfoOsc.type = 'sine';
      this.lfoOsc.frequency.value = 7;
      this.lfoGain = this.ctx.createGain();
      this.lfoGain.gain.value = 0;
      this.lfoOsc.connect(this.lfoGain);
      this.lfoGain.connect(this.toneGain.gain);

      this.toneOscA.start();
      this.toneOscB.start();
      this.lfoOsc.start();

      this.initialized = true;
    }

    if (!this.ctx) return Promise.resolve(false);

    // Trigger 1-sample silent impulse inside gesture to unlock iOS Safari WebAudio
    try {
      const dummyBuf = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
      const dummySrc = this.ctx.createBufferSource();
      dummySrc.buffer = dummyBuf;
      dummySrc.connect(this.ctx.destination);
      dummySrc.start(0);
    } catch {
      // Non-fatal
    }

    if (this.ctx.state !== 'running') {
      return this.ctx
        .resume()
        .then(() => {
          this.notifyStatus();
          return this.ctx?.state === 'running';
        })
        .catch(() => false);
    }

    this.notifyStatus();
    return Promise.resolve(true);
  }

  private withReadyAudio(fn: (ctx: AudioContext, masterGain: GainNode) => void): void {
    void this.unlock().then((ready) => {
      if (!ready || !this.ctx || !this.masterGain || this.muted) return;
      fn(this.ctx, this.masterGain);
    });
  }

  public setMuted(mute: boolean): void {
    this.muted = mute;
    if (!mute) {
      void this.unlock();
    }
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(mute ? 0 : 0.85, this.ctx.currentTime, 0.04);
    }
    this.notifyStatus();
  }

  public updateContinuous(
    trainId: TrainId,
    speedKmh: number,
    options: { fireboxOpen: boolean; gridPowered: boolean }
  ): void {
    if (
      !this.initialized ||
      !this.ctx ||
      this.ctx.state !== 'running' ||
      !this.loopGain ||
      !this.loopFilter ||
      !this.toneGain ||
      !this.toneOscA ||
      !this.toneOscB ||
      !this.toneFilter ||
      !this.lfoOsc ||
      !this.lfoGain
    ) {
      return;
    }

    const now = this.ctx.currentTime;

    if (trainId === 'steam') {
      // Warm coal firebox draft & boiler valve simmer + speed wind rush
      const fireAmb = options.fireboxOpen ? 0.24 : 0.12;
      const speedAmb = Math.min(0.32, (speedKmh / 65) * 0.28);
      this.loopFilter.frequency.setTargetAtTime(options.fireboxOpen ? 920 : 480 + speedKmh * 5, now, 0.1);
      this.loopGain.gain.setTargetAtTime(fireAmb + speedAmb, now, 0.1);
      this.toneGain.gain.setTargetAtTime(0, now, 0.06);
      this.lfoGain.gain.setTargetAtTime(0, now, 0.06);
    } else if (trainId === 'green') {
      // Authentic China DF4D V16 diesel idle & chugging rumble (78Hz + 156Hz audible on laptop/mobile speakers)
      const norm = Math.min(1, speedKmh / 120);
      this.loopFilter.frequency.setTargetAtTime(340 + norm * 750, now, 0.12);
      this.loopGain.gain.setTargetAtTime(0.16 + norm * 0.28, now, 0.12);

      this.toneOscA.type = 'sawtooth';
      this.toneOscB.type = 'triangle';
      this.toneOscA.frequency.setTargetAtTime(72 + norm * 52, now, 0.14);
      this.toneOscB.frequency.setTargetAtTime(144 + norm * 104, now, 0.14);
      this.toneFilter.frequency.setTargetAtTime(320 + norm * 480, now, 0.12);
      this.toneGain.gain.setTargetAtTime(0.08 + norm * 0.07, now, 0.14);

      this.lfoOsc.frequency.setTargetAtTime(5.8 + norm * 11.5, now, 0.12);
      this.lfoGain.gain.setTargetAtTime(0.035 + norm * 0.035, now, 0.12);
    } else {
      // High-speed electric trainset: quiet transformer idle hum + iconic IGBT VVVF inverter chord sweep + wind rush
      const norm = Math.min(1, speedKmh / 350);
      const idleAir = options.gridPowered ? 0.07 : 0.025;
      this.loopFilter.frequency.setTargetAtTime(420 + norm * 1650, now, 0.12);
      this.loopGain.gain.setTargetAtTime(idleAir + norm * 0.34, now, 0.12);

      this.toneOscA.type = 'triangle';
      this.toneOscB.type = 'sine';
      this.lfoGain.gain.setTargetAtTime(0, now, 0.06);

      if (options.gridPowered && speedKmh < 1.5) {
        // Subtle 130Hz stationary transformer & pantograph cooling blower hum
        this.toneOscA.frequency.setTargetAtTime(132, now, 0.12);
        this.toneOscB.frequency.setTargetAtTime(264, now, 0.12);
        this.toneFilter.frequency.setTargetAtTime(520, now, 0.12);
        this.toneGain.gain.setTargetAtTime(0.035, now, 0.12);
      } else if (options.gridPowered && speedKmh >= 1.5 && speedKmh < 185) {
        // Distinct HSR VVVF traction inverter rising pitch harmonic
        const baseFreq = 190 + (speedKmh / 185) * 440;
        this.toneOscA.frequency.setTargetAtTime(baseFreq, now, 0.08);
        this.toneOscB.frequency.setTargetAtTime(baseFreq * 1.498, now, 0.08);
        this.toneFilter.frequency.setTargetAtTime(1800, now, 0.08);
        this.toneGain.gain.setTargetAtTime(0.072, now, 0.08);
      } else {
        this.toneGain.gain.setTargetAtTime(0, now, 0.15);
      }
    }
  }

  public playSteamChuff(intensity = 1): void {
    this.withReadyAudio((ctx, masterGain) => {
      if (!this.whiteNoiseBuffer) return;
      const now = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = this.whiteNoiseBuffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(920, now);
      filter.frequency.exponentialRampToValueAtTime(340, now + 0.16);
      filter.Q.value = 1.1;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.42 * intensity, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(masterGain);
      src.start(now, Math.random() * 1.1, 0.22);
    });
  }

  public playRailJointClack(speedScale = 1): void {
    this.withReadyAudio((ctx, masterGain) => {
      const now = ctx.currentTime;
      const delay2 = Math.max(0.045, 0.12 / Math.max(0.6, speedScale));
      // Authentic "况且—况且" double bogie rail-joint click-clack
      [0, delay2].forEach((delay, idx) => {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(idx === 0 ? 210 : 175, now + delay);
        osc.frequency.exponentialRampToValueAtTime(72, now + delay + 0.07);

        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.32, now + delay);
        gain.gain.exponentialRampToValueAtTime(0.001, now + delay + 0.09);

        osc.connect(gain);
        gain.connect(masterGain);
        osc.start(now + delay);
        osc.stop(now + delay + 0.1);
      });
    });
  }

  public playWhistle(trainId: TrainId): void {
    this.withReadyAudio((ctx, masterGain) => {
      const now = ctx.currentTime;
      const freqs =
        trainId === 'steam'
          ? [493.88, 622.25, 739.99] // Warm multi-chime brass steam whistle
          : trainId === 'green'
            ? [329.63, 415.3] // Classic Chinese DF4 twin air horn
            : [440.0, 554.37, 659.25]; // Bright modern CR400 dual-chord EMU horn

      const duration = trainId === 'steam' ? 1.15 : 0.9;

      freqs.forEach((f) => {
        const osc = ctx.createOscillator();
        osc.type = trainId === 'fuxing' ? 'sawtooth' : 'sawtooth';
        osc.frequency.setValueAtTime(f * 0.985, now);
        osc.frequency.linearRampToValueAtTime(f, now + 0.07);

        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = trainId === 'fuxing' ? 2100 : 1650;

        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.linearRampToValueAtTime(0.24, now + 0.045);
        gain.gain.setValueAtTime(0.22, now + duration - 0.16);
        gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

        osc.connect(filter);
        filter.connect(gain);
        gain.connect(masterGain);
        osc.start(now);
        osc.stop(now + duration + 0.04);
      });
    });
  }

  public playSteamVent(): void {
    this.withReadyAudio((ctx, masterGain) => {
      if (!this.whiteNoiseBuffer) return;
      const now = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = this.whiteNoiseBuffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(2200, now);
      filter.frequency.exponentialRampToValueAtTime(950, now + 0.9);
      filter.Q.value = 0.65;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.5, now + 0.035);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.95);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(masterGain);
      src.start(now, 0, 1.0);
    });
  }

  public playDoorSound(opening: boolean): void {
    this.withReadyAudio((ctx, masterGain) => {
      const now = ctx.currentTime;
      const notes = opening ? [659.25, 880] : [880, 587.33];
      notes.forEach((f, i) => {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f, now + i * 0.11);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.001, now + i * 0.11);
        gain.gain.linearRampToValueAtTime(0.24, now + i * 0.11 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.11 + 0.25);
        osc.connect(gain);
        gain.connect(masterGain);
        osc.start(now + i * 0.11);
        osc.stop(now + i * 0.11 + 0.27);
      });
    });
  }

  public playElectricArc(): void {
    this.withReadyAudio((ctx, masterGain) => {
      if (!this.whiteNoiseBuffer) return;
      const now = ctx.currentTime;

      const src = ctx.createBufferSource();
      src.buffer = this.whiteNoiseBuffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 3200;
      filter.Q.value = 2.0;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.42, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(masterGain);
      src.start(now, Math.random(), 0.22);

      const buzz = ctx.createOscillator();
      buzz.type = 'sawtooth';
      buzz.frequency.value = 120;
      const bGain = ctx.createGain();
      bGain.gain.setValueAtTime(0.14, now);
      bGain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
      buzz.connect(bGain);
      bGain.connect(masterGain);
      buzz.start(now);
      buzz.stop(now + 0.28);
    });
  }

  public playCoalStoke(): void {
    this.withReadyAudio((ctx, masterGain) => {
      if (!this.whiteNoiseBuffer) return;
      const now = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = this.whiteNoiseBuffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 1450;
      filter.Q.value = 0.85;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.36, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);

      src.connect(filter);
      filter.connect(gain);
      gain.connect(masterGain);
      src.start(now, 0.2, 0.38);
    });
  }
}
