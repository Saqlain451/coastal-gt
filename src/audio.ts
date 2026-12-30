/**
 * Real-time procedural Web Audio automotive sound engine:
 * - Multi-harmonic Flat-6 / Inline-6 engine synth driven by live RPM, load & rev-limiter
 * - Turbo spool whistle + lift-off blow-off flutter
 * - Tire squeal / scrub scaled by real combined tire slip
 * - Speed-dependent wind & road rolling noise
 * - Automatic tunnel convolution reverb send when entering the mountain tunnel
 * - Impact thud & gear-shift mechanical clunk
 */
export class CarAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private osc1: OscillatorNode | null = null;
  private osc2: OscillatorNode | null = null;
  private oscSub: OscillatorNode | null = null;
  private turboOsc: OscillatorNode | null = null;
  private turboGain: GainNode | null = null;
  private tireGain: GainNode | null = null;
  private tireFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private splashGain: GainNode | null = null;
  private splashFilter: BiquadFilterNode | null = null;
  private reverbSend: GainNode | null = null;
  private initialized = false;
  public muted = false;
  private lastThrottle = 0;
  private turboBoost = 0;

  public async init(): Promise<void> {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : 0.42;
    master.connect(ctx.destination);
    this.masterGain = master;

    // Subtle tunnel reverb convolution IR (synthesized decaying noise)
    const convolver = ctx.createConvolver();
    const irLen = Math.floor(ctx.sampleRate * 1.35);
    const irBuf = ctx.createBuffer(2, irLen, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = irBuf.getChannelData(ch);
      for (let i = 0; i < irLen; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / irLen, 2.2);
      }
    }
    convolver.buffer = irBuf;
    const reverbSend = ctx.createGain();
    reverbSend.gain.value = 0.04;
    reverbSend.connect(convolver);
    convolver.connect(master);
    this.reverbSend = reverbSend;

    // Engine bus (multi-harmonic sawtooth/triangle + low-pass throttle filter + soft waveshaper)
    const engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 420;
    engineFilter.Q.value = 2.6;
    this.engineFilter = engineFilter;

    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(256);
    for (let i = 0; i < 256; i++) {
      const x = (i / 128) - 1;
      curve[i] = Math.tanh(x * 2.1);
    }
    shaper.curve = curve;

    const engineGain = ctx.createGain();
    engineGain.gain.value = 0.14;
    this.engineGain = engineGain;

    engineFilter.connect(shaper);
    shaper.connect(engineGain);
    engineGain.connect(master);
    engineGain.connect(reverbSend);

    const osc1 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.value = 55;
    const g1 = ctx.createGain();
    g1.gain.value = 0.55;
    osc1.connect(g1).connect(engineFilter);
    osc1.start();
    this.osc1 = osc1;

    const osc2 = ctx.createOscillator();
    osc2.type = 'sawtooth';
    osc2.frequency.value = 82.5;
    const g2 = ctx.createGain();
    g2.gain.value = 0.35;
    osc2.connect(g2).connect(engineFilter);
    osc2.start();
    this.osc2 = osc2;

    const oscSub = ctx.createOscillator();
    oscSub.type = 'triangle';
    oscSub.frequency.value = 27.5;
    const gSub = ctx.createGain();
    gSub.gain.value = 0.7;
    oscSub.connect(gSub).connect(engineFilter);
    oscSub.start();
    this.oscSub = oscSub;

    // Turbo spool whistle
    const turboOsc = ctx.createOscillator();
    turboOsc.type = 'sine';
    turboOsc.frequency.value = 1800;
    const turboGain = ctx.createGain();
    turboGain.gain.value = 0;
    turboOsc.connect(turboGain).connect(master);
    turboOsc.start();
    this.turboOsc = turboOsc;
    this.turboGain = turboGain;

    // Reusable noise buffer for tire scrub & wind roar
    const noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const nData = noiseBuf.getChannelData(0);
    for (let i = 0; i < nData.length; i++) nData[i] = Math.random() * 2 - 1;

    // Tire squeal / scrub
    const tireSrc = ctx.createBufferSource();
    tireSrc.buffer = noiseBuf;
    tireSrc.loop = true;
    const tireFilter = ctx.createBiquadFilter();
    tireFilter.type = 'bandpass';
    tireFilter.frequency.value = 1350;
    tireFilter.Q.value = 8.0;
    const tireGain = ctx.createGain();
    tireGain.gain.value = 0;
    tireSrc.connect(tireFilter).connect(tireGain);
    tireGain.connect(master);
    tireGain.connect(reverbSend);
    tireSrc.start();
    this.tireFilter = tireFilter;
    this.tireGain = tireGain;

    // Wind & tire-on-asphalt rolling noise
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = noiseBuf;
    windSrc.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 320;
    windFilter.Q.value = 0.8;
    const windGain = ctx.createGain();
    windGain.gain.value = 0;
    windSrc.connect(windFilter).connect(windGain).connect(master);
    windSrc.start();
    this.windFilter = windFilter;
    this.windGain = windGain;

    // Hydrodynamic puddle water-displacement splash / tire shear whoosh!
    const splashSrc = ctx.createBufferSource();
    splashSrc.buffer = noiseBuf;
    splashSrc.loop = true;
    const splashFilter = ctx.createBiquadFilter();
    splashFilter.type = 'bandpass';
    splashFilter.frequency.value = 920;
    splashFilter.Q.value = 0.65;
    const splashGain = ctx.createGain();
    splashGain.gain.value = 0;
    splashSrc.connect(splashFilter).connect(splashGain).connect(master);
    splashSrc.start();
    this.splashFilter = splashFilter;
    this.splashGain = splashGain;

    this.initialized = true;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.42, this.ctx.currentTime, 0.04);
    }
  }

  public update(params: {
    rpm: number;
    throttle: number;
    speedKmh: number;
    tireSlip: number;
    inTunnel: boolean;
    revLimiter: boolean;
    puddleDepth?: number;
    dt: number;
  }): void {
    if (!this.initialized || !this.ctx || !this.osc1 || !this.osc2 || !this.oscSub) return;
    const now = this.ctx.currentTime;
    const rpmNorm = Math.min(1.05, Math.max(0.08, params.rpm / 8000));

    // Flat-6 firing frequency (~3 firings per revolution -> rpm / 20 Hz)
    const baseFreq = Math.max(36, (params.rpm / 60) * 1.5);
    const flutter = params.revLimiter ? (Math.sin(now * 68) > 0 ? 1.0 : 0.25) : 1.0;

    this.osc1.frequency.setTargetAtTime(baseFreq, now, 0.02);
    this.osc2.frequency.setTargetAtTime(baseFreq * 1.498, now, 0.02);
    this.oscSub.frequency.setTargetAtTime(baseFreq * 0.5, now, 0.02);

    const load = 0.22 + params.throttle * 0.78;
    this.engineFilter?.frequency.setTargetAtTime(280 + rpmNorm * 1450 * load, now, 0.03);
    this.engineGain?.gain.setTargetAtTime((0.09 + rpmNorm * 0.14 + params.throttle * 0.09) * flutter, now, 0.025);

    // Turbo spool builds under throttle above 2,600 RPM
    const targetBoost = params.rpm > 2600 && params.throttle > 0.25 ? (rpmNorm * params.throttle) : 0;
    this.turboBoost += (targetBoost - this.turboBoost) * Math.min(1, params.dt * 2.4);
    if (this.lastThrottle > 0.55 && params.throttle < 0.2 && this.turboBoost > 0.35) {
      this.playBlowOff();
    }
    this.lastThrottle = params.throttle;

    this.turboOsc?.frequency.setTargetAtTime(1600 + this.turboBoost * 2400, now, 0.05);
    this.turboGain?.gain.setTargetAtTime(this.turboBoost * 0.028, now, 0.05);

    // Tire squeal from real slip intensity
    const squeal = Math.max(0, Math.min(1, (params.tireSlip - 0.18) * 1.55)) * Math.min(1, params.speedKmh / 24);
    this.tireFilter?.frequency.setTargetAtTime(1180 + squeal * 480, now, 0.03);
    this.tireGain?.gain.setTargetAtTime(squeal * 0.16, now, 0.03);

    // Wind & rolling road noise
    const speedNorm = Math.min(1.2, params.speedKmh / 220);
    this.windFilter?.frequency.setTargetAtTime(240 + speedNorm * 680, now, 0.05);
    this.windGain?.gain.setTargetAtTime(speedNorm * speedNorm * 0.18, now, 0.06);

    // Hydrodynamic puddle splash whoosh (scales cleanly with standing water depth * speed!)
    const pDepth = params.puddleDepth ?? 0;
    const splashLevel = pDepth > 0.06
      ? Math.min(1, pDepth * Math.pow(Math.min(1.2, params.speedKmh / 110), 1.4))
      : 0;
    this.splashFilter?.frequency.setTargetAtTime(680 + speedNorm * 1150, now, 0.04);
    this.splashGain?.gain.setTargetAtTime(splashLevel * 0.24, now, 0.05);

    // Smooth tunnel reverb mix
    this.reverbSend?.gain.setTargetAtTime(params.inTunnel ? 0.52 : 0.04, now, 0.12);
  }

  public playGearShift(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(120, now);
    osc.frequency.exponentialRampToValueAtTime(48, now + 0.08);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.14, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  public playImpact(strength: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const s = Math.max(0.1, Math.min(1.0, strength));
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(110, now);
    osc.frequency.exponentialRampToValueAtTime(28, now + 0.18);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.32 * s, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.24);
  }

  private playBlowOff(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(2400, now);
    osc.frequency.exponentialRampToValueAtTime(900, now + 0.18);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.045, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  /** Real-world exhaust crackle / backfire pop synced to tailpipe combustion flames. */
  public playExhaustPop(intensity = 0.8): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const s = Math.max(0.25, Math.min(1.3, intensity));
    const now = this.ctx.currentTime;

    // 1. Sharp ignition-cut low-mid exhaust bark ("BRAP!")
    const len = Math.floor(this.ctx.sampleRate * 0.085);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 1.9);
    }
    const noise = this.ctx.createBufferSource();
    noise.buffer = buf;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(340 + Math.random() * 280, now);
    filter.Q.value = 1.1;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.28 * s, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.09);

    noise.connect(filter).connect(g);
    g.connect(this.masterGain);
    if (this.reverbSend) g.connect(this.reverbSend);
    noise.start(now);

    // 2. Deep chesty tailpipe pressure thump
    const thump = this.ctx.createOscillator();
    thump.type = 'sawtooth';
    thump.frequency.setValueAtTime(98 + Math.random() * 26, now);
    thump.frequency.exponentialRampToValueAtTime(36, now + 0.09);
    const tg = this.ctx.createGain();
    tg.gain.setValueAtTime(0.16 * s, now);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    const tlp = this.ctx.createBiquadFilter();
    tlp.type = 'lowpass';
    tlp.frequency.value = 220;
    thump.connect(tlp).connect(tg);
    tg.connect(this.masterGain);
    if (this.reverbSend) tg.connect(this.reverbSend);
    thump.start(now);
    thump.stop(now + 0.11);
  }
}
