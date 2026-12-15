import type { TrainId } from '../types/train';

export class TrainAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  // Continuous engine loop nodes
  private loopSource: AudioBufferSourceNode | null = null;
  private loopFilter: BiquadFilterNode | null = null;
  private loopGain: GainNode | null = null;

  // Fuxing traction inverter / electric hum oscillator
  private inverterOsc: OscillatorNode | null = null;
  private inverterGain: GainNode | null = null;

  private muted = false;
  private initialized = false;

  public unlock(): void {
    if (this.initialized) {
      if (this.ctx?.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.36;
    this.masterGain.connect(this.ctx.destination);

    // Precompute 2-second filtered pink/brown noise buffer for steam & rolling wind
    const sampleRate = this.ctx.sampleRate;
    const len = sampleRate * 2;
    this.noiseBuffer = this.ctx.createBuffer(1, len, sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      lastOut = (lastOut + 0.045 * white) / 1.045;
      data[i] = lastOut * 2.8;
    }

    // Continuous rumble / airflow node
    this.loopSource = this.ctx.createBufferSource();
    this.loopSource.buffer = this.noiseBuffer;
    this.loopSource.loop = true;

    this.loopFilter = this.ctx.createBiquadFilter();
    this.loopFilter.type = 'lowpass';
    this.loopFilter.frequency.value = 180;

    this.loopGain = this.ctx.createGain();
    this.loopGain.gain.value = 0.0;

    this.loopSource.connect(this.loopFilter);
    this.loopFilter.connect(this.loopGain);
    this.loopGain.connect(this.masterGain);
    this.loopSource.start();

    // Fuxing IGBT inverter subtle harmonic tone
    this.inverterOsc = this.ctx.createOscillator();
    this.inverterOsc.type = 'triangle';
    this.inverterOsc.frequency.value = 110;
    this.inverterGain = this.ctx.createGain();
    this.inverterGain.gain.value = 0;
    this.inverterOsc.connect(this.inverterGain);
    this.inverterGain.connect(this.masterGain);
    this.inverterOsc.start();

    this.initialized = true;
  }

  public setMuted(mute: boolean): void {
    this.muted = mute;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(mute ? 0 : 0.36, this.ctx.currentTime, 0.06);
    }
  }

  public updateContinuous(
    trainId: TrainId,
    speedKmh: number,
    options: { fireboxOpen: boolean; gridPowered: boolean }
  ): void {
    if (!this.initialized || !this.ctx || !this.loopGain || !this.loopFilter || !this.inverterGain || !this.inverterOsc) {
      return;
    }
    const now = this.ctx.currentTime;

    if (trainId === 'steam') {
      // Firebox warm draft + speed wind
      const fireAmb = options.fireboxOpen ? 0.14 : 0.04;
      const speedAmb = Math.min(0.2, (speedKmh / 48) * 0.16);
      this.loopFilter.frequency.setTargetAtTime(options.fireboxOpen ? 360 : 210, now, 0.1);
      this.loopGain.gain.setTargetAtTime(fireAmb + speedAmb, now, 0.1);
      this.inverterGain.gain.setTargetAtTime(0, now, 0.05);
    } else if (trainId === 'green') {
      // Diesel idle rumble + rolling air
      const norm = Math.min(1, speedKmh / 120);
      this.loopFilter.frequency.setTargetAtTime(110 + norm * 320, now, 0.12);
      this.loopGain.gain.setTargetAtTime(0.08 + norm * 0.24, now, 0.12);
      // Subtle low diesel cylinder pulse on oscillator
      this.inverterOsc.type = 'sawtooth';
      this.inverterOsc.frequency.setTargetAtTime(28 + norm * 42, now, 0.15);
      this.inverterGain.gain.setTargetAtTime(0.05 + norm * 0.05, now, 0.15);
    } else {
      // Fuxing CR400AF aerodynamic whoosh + smooth traction inverter whine at low-mid acceleration
      const norm = Math.min(1, speedKmh / 350);
      this.loopFilter.frequency.setTargetAtTime(260 + norm * 920, now, 0.12);
      this.loopGain.gain.setTargetAtTime(norm * 0.24, now, 0.12);

      this.inverterOsc.type = 'sine';
      if (options.gridPowered && speedKmh > 1 && speedKmh < 160) {
        const freq = 140 + (speedKmh / 160) * 340;
        this.inverterOsc.frequency.setTargetAtTime(freq, now, 0.08);
        this.inverterGain.gain.setTargetAtTime(0.055, now, 0.08);
      } else {
        this.inverterGain.gain.setTargetAtTime(0, now, 0.12);
      }
    }
  }

  public playSteamChuff(intensity = 1): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(620, now);
    filter.frequency.exponentialRampToValueAtTime(280, now + 0.15);
    filter.Q.value = 1.4;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.28 * intensity, now + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.17);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now, Math.random() * 1.2, 0.2);
  }

  public playRailJointClack(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    // Authentic "况且—况且" double axle click-clack
    [0, 0.11].forEach((delay, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(idx === 0 ? 155 : 132, now + delay);
      osc.frequency.exponentialRampToValueAtTime(52, now + delay + 0.065);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.22, now + delay);
      gain.gain.exponentialRampToValueAtTime(0.001, now + delay + 0.08);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now + delay);
      osc.stop(now + delay + 0.09);
    });
  }

  public playWhistle(trainId: TrainId): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    const freqs =
      trainId === 'steam'
        ? [523.25, 659.25, 783.99] // Warm multi-chime brass steam whistle
        : trainId === 'green'
          ? [311.13, 392.0] // Classic Chinese DF4 twin air horn
          : [440.0, 554.37]; // Clean modern Fuxing EMU horn

    const duration = trainId === 'steam' ? 1.15 : 0.95;

    freqs.forEach((f) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      osc.type = trainId === 'fuxing' ? 'triangle' : 'sawtooth';
      osc.frequency.setValueAtTime(f * 0.97, now);
      osc.frequency.linearRampToValueAtTime(f, now + 0.09);

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = trainId === 'fuxing' ? 1600 : 1250;

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.16, now + 0.06);
      gain.gain.setValueAtTime(0.15, now + duration - 0.18);
      gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now);
      osc.stop(now + duration + 0.03);
    });
  }

  public playSteamVent(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.value = 1100;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.32, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.95);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now, 0, 1.0);
  }

  public playDoorSound(opening: boolean): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    // Gentle friendly chime + mechanical slide
    const notes = opening ? [659.25, 880] : [880, 587.33];
    notes.forEach((f, i) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(f, now + i * 0.11);
      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.001, now + i * 0.11);
      gain.gain.linearRampToValueAtTime(0.14, now + i * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.11 + 0.24);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(now + i * 0.11);
      osc.stop(now + i * 0.11 + 0.26);
    });
  }

  public playElectricArc(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;

    // Sharp electric zap click + brief 100Hz hum
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 3400;
    filter.Q.value = 2.5;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.28, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now, Math.random(), 0.2);

    const buzz = this.ctx.createOscillator();
    buzz.type = 'sawtooth';
    buzz.frequency.value = 100;
    const bGain = this.ctx.createGain();
    bGain.gain.setValueAtTime(0.08, now);
    bGain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    buzz.connect(bGain);
    bGain.connect(this.masterGain);
    buzz.start(now);
    buzz.stop(now + 0.28);
  }

  public playCoalStoke(): void {
    this.unlock();
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1400;
    filter.Q.value = 0.8;

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    src.start(now, 0.2, 0.38);
  }
}
