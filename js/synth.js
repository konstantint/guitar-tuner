/**
 * Precision Plucked Guitar String Reference Synthesizer
 * Generates warm, pitch-exact (0.000 cent error) plucked acoustic/electric guitar tones.
 */

export class GuitarStringSynth {
  constructor() {
    this.audioCtx = null;
    this.masterGain = null;
    this.noiseBuffer = null;
    this.activeVoices = new Set();
  }

  _ensureContext() {
    if (!this.audioCtx) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      this.audioCtx = new AudioContextClass();
      this.masterGain = this.audioCtx.createGain();
      this.masterGain.gain.value = 0.42;
      this.masterGain.connect(this.audioCtx.destination);

      // Short pink-ish pick transient noise buffer (40ms)
      const len = Math.floor(this.audioCtx.sampleRate * 0.04);
      this.noiseBuffer = this.audioCtx.createBuffer(1, len, this.audioCtx.sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      let b0 = 0;
      let b1 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.96 * b0 + white * 0.18;
        b1 = 0.80 * b1 + white * 0.32;
        const env = Math.pow(1 - i / len, 2.2);
        data[i] = (b0 + b1) * env;
      }
    }
    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume();
    }
    return this.audioCtx;
  }

  /**
   * Pluck a single guitar string at exact target frequency (Hz).
   */
  pluck(frequency, duration = 2.6, velocity = 0.85) {
    if (!frequency || !Number.isFinite(frequency)) return;
    let ctx;
    try {
      ctx = this._ensureContext();
    } catch (_) {
      return;
    }

    const now = ctx.currentTime;
    const voiceGain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    // Bright initial pick attack decaying to warm fundamental sustain
    const startCutoff = Math.min(6500, frequency * 11);
    const endCutoff = Math.min(2400, Math.max(260, frequency * 2.6));
    filter.frequency.setValueAtTime(startCutoff, now);
    filter.frequency.exponentialRampToValueAtTime(endCutoff, now + duration * 0.65);
    filter.Q.value = 1.15;

    voiceGain.gain.setValueAtTime(0.0001, now);
    voiceGain.gain.linearRampToValueAtTime(0.45 * velocity, now + 0.008);
    voiceGain.gain.exponentialRampToValueAtTime(0.16 * velocity, now + 0.28);
    voiceGain.gain.exponentialRampToValueAtTime(0.0008, now + duration);

    filter.connect(voiceGain);
    voiceGain.connect(this.masterGain);

    // Pick transient click/scrape
    if (this.noiseBuffer) {
      const noiseSrc = ctx.createBufferSource();
      noiseSrc.buffer = this.noiseBuffer;
      const noiseBand = ctx.createBiquadFilter();
      noiseBand.type = 'bandpass';
      noiseBand.frequency.value = Math.min(3200, frequency * 5.5);
      noiseBand.Q.value = 1.4;
      const noiseGain = ctx.createGain();
      noiseGain.gain.value = 0.24 * velocity;
      noiseSrc.connect(noiseBand);
      noiseBand.connect(noiseGain);
      noiseGain.connect(filter);
      noiseSrc.start(now);
    }

    // Harmonic partials with faster decay on upper harmonics like real steel/bronze strings
    const partials = [
      { ratio: 1, amp: 0.62, type: 'triangle', decayRatio: 1.0 },
      { ratio: 2, amp: 0.32, type: 'sine', decayRatio: 0.78 },
      { ratio: 3, amp: 0.16, type: 'sine', decayRatio: 0.55 },
      { ratio: 4, amp: 0.08, type: 'sine', decayRatio: 0.38 },
    ];

    const nodes = [];
    for (const p of partials) {
      if (frequency * p.ratio >= ctx.sampleRate * 0.45) continue;
      const osc = ctx.createOscillator();
      const pg = ctx.createGain();
      osc.type = p.type;
      osc.frequency.setValueAtTime(frequency * p.ratio, now);

      pg.gain.setValueAtTime(p.amp, now);
      pg.gain.exponentialRampToValueAtTime(
        0.001,
        now + Math.max(0.18, duration * p.decayRatio)
      );

      osc.connect(pg);
      pg.connect(filter);
      osc.start(now);
      osc.stop(now + duration + 0.05);
      nodes.push(osc, pg);
    }

    const voice = { nodes, filter, voiceGain };
    this.activeVoices.add(voice);
    setTimeout(() => {
      try {
        filter.disconnect();
        voiceGain.disconnect();
      } catch (_) {}
      this.activeVoices.delete(voice);
    }, (duration + 0.15) * 1000);
  }

  /**
   * Strum an array of frequencies (low-to-high) with realistic guitar strum stagger.
   */
  strum(frequencies, staggerMs = 65) {
    frequencies.forEach((freq, idx) => {
      setTimeout(() => {
        this.pluck(freq, 2.5, 0.72);
      }, idx * staggerMs);
    });
  }
}
