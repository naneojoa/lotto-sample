/**
 * Procedural Web Audio API Sound Effects for Lotto Draw Machine
 * Zero external audio assets required.
 */
export class LottoAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.blowerGain = null;
    this.blowerFilter = null;
    this.blowerStarted = false;
  }

  init() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
    if (!this.blowerStarted && this.ctx) {
      this.setupBlowerNoise();
    }
  }

  setupBlowerNoise() {
    const bufferSize = this.ctx.sampleRate * 2;
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      // Pink-ish noise smoothing for realistic air rush
      data[i] = (lastOut + 0.05 * white) / 1.05;
      lastOut = data[i];
    }

    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;

    this.blowerFilter = this.ctx.createBiquadFilter();
    this.blowerFilter.type = 'bandpass';
    this.blowerFilter.frequency.value = 260;
    this.blowerFilter.Q.value = 0.8;

    this.blowerGain = this.ctx.createGain();
    this.blowerGain.gain.value = 0;

    noise.connect(this.blowerFilter);
    this.blowerFilter.connect(this.blowerGain);
    this.blowerGain.connect(this.ctx.destination);
    noise.start();
    this.blowerStarted = true;
  }

  setBlowerLevel(power) {
    if (!this.ctx || !this.blowerGain) return;
    const targetGain = this.muted ? 0 : power * 0.14;
    this.blowerGain.gain.setTargetAtTime(targetGain, this.ctx.currentTime, 0.1);
    this.blowerFilter.frequency.setTargetAtTime(220 + power * 380, this.ctx.currentTime, 0.1);
  }

  playBallDrawn(isBonus = false) {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = isBonus ? 'triangle' : 'sine';
    const baseFreq = isBonus ? 783.99 : 587.33; // G5 or D5
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.5, now + 0.14);

    gain.gain.setValueAtTime(0.18, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.46);
  }

  playCompleteFanfare() {
    if (this.muted || !this.ctx) return;
    const notes = [523.25, 659.25, 783.99, 1046.5]; // C5 E5 G5 C6
    notes.forEach((freq, idx) => {
      const now = this.ctx.currentTime + idx * 0.11;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.15, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.56);
    });
  }

  setMuted(muted) {
    this.muted = muted;
    if (muted && this.blowerGain && this.ctx) {
      this.blowerGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05);
    }
  }
}
