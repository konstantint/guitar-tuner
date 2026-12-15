/**
 * Studio-Grade Guitar Pitch Detection Engine
 * Uses FFT-accelerated exact McLeod Pitch Method (MPM / NSDF) with parabolic
 * peak interpolation and 5-frame median outlier filtering.
 */

const WINDOW_SIZE = 4096;
const FFT_SIZE = 8192; // 2 * WINDOW_SIZE for linear (non-circular) autocorrelation
const MIN_FREQ_HZ = 27.5; // A0 (covers bass, drop tunings, 7/8-string, baritone)
const MAX_FREQ_HZ = 1400.0; // F6 (covers high guitar frets & ukulele)

/**
 * Precomputed bit-reversal permutation and twiddle factors for zero-alloc Radix-2 FFT.
 */
class FastFFT {
  constructor(size) {
    this.size = size;
    this.bitRev = new Uint32Array(size);
    const bits = Math.round(Math.log2(size));
    for (let i = 0; i < size; i++) {
      let x = i;
      let y = 0;
      for (let b = 0; b < bits; b++) {
        y = (y << 1) | (x & 1);
        x >>= 1;
      }
      this.bitRev[i] = y;
    }

    // Precompute cos/sin tables per stage
    this.cosTable = new Float64Array(size / 2);
    this.sinTable = new Float64Array(size / 2);
    for (let i = 0; i < size / 2; i++) {
      const angle = (-2 * Math.PI * i) / size;
      this.cosTable[i] = Math.cos(angle);
      this.sinTable[i] = Math.sin(angle);
    }
  }

  transform(re, im, inverse = false) {
    const n = this.size;
    const bitRev = this.bitRev;

    for (let i = 0; i < n; i++) {
      const j = bitRev[i];
      if (j > i) {
        const tr = re[i];
        re[i] = re[j];
        re[j] = tr;
        const ti = im[i];
        im[i] = im[j];
        im[j] = ti;
      }
    }

    const sign = inverse ? -1 : 1;
    const cosTab = this.cosTable;
    const sinTab = this.sinTable;

    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1;
      const step = n / len;
      for (let i = 0; i < n; i += len) {
        let k = 0;
        for (let j = i; j < i + half; j++) {
          const wRe = cosTab[k];
          const wIm = sign * sinTab[k];
          k += step;

          const m = j + half;
          const tRe = wRe * re[m] - wIm * im[m];
          const tIm = wRe * im[m] + wIm * re[m];

          re[m] = re[j] - tRe;
          im[m] = im[j] - tIm;
          re[j] += tRe;
          im[j] += tIm;
        }
      }
    }

    if (inverse) {
      const invN = 1 / n;
      for (let i = 0; i < n; i++) {
        re[i] *= invN;
        im[i] *= invN;
      }
    }
  }
}

/**
 * Pure MPM/NSDF detector function (can also be unit-tested standalone on Float32Array buffers).
 */
export class MpmDetector {
  constructor(windowSize = WINDOW_SIZE) {
    this.windowSize = windowSize;
    this.fftSize = windowSize * 2;
    this.fft = new FastFFT(this.fftSize);
    this.re = new Float64Array(this.fftSize);
    this.im = new Float64Array(this.fftSize);
    this.clean = new Float64Array(windowSize);
    this.nsdf = new Float64Array(windowSize);
  }

  /**
   * Detect fundamental pitch from a time-domain sample buffer.
   * @param {Float32Array|Float64Array} buffer - audio samples of length this.windowSize
   * @param {number} sampleRate - audio sample rate in Hz (e.g. 44100 or 48000)
   * @param {number} rmsGate - minimum RMS amplitude gate
   * @param {number} clarityGate - minimum NSDF confidence [0..1]
   * @returns {{ frequency: number, clarity: number, rms: number } | null}
   */
  detect(buffer, sampleRate, rmsGate = 0.008, clarityGate = 0.75) {
    const N = this.windowSize;
    let sum = 0;
    for (let i = 0; i < N; i++) {
      sum += buffer[i];
    }
    const mean = sum / N;

    let energySq = 0;
    const clean = this.clean;
    const re = this.re;
    const im = this.im;

    for (let i = 0; i < N; i++) {
      const v = buffer[i] - mean;
      clean[i] = v;
      re[i] = v;
      im[i] = 0;
      energySq += v * v;
    }

    const rms = Math.sqrt(energySq / N);
    if (rms < rmsGate) {
      return { frequency: null, clarity: 0, rms };
    }

    for (let i = N; i < this.fftSize; i++) {
      re[i] = 0;
      im[i] = 0;
    }

    // Autocorrelation via Wiener-Khinchin FFT
    this.fft.transform(re, im, false);
    for (let i = 0; i < this.fftSize; i++) {
      const r = re[i];
      const m = im[i];
      re[i] = r * r + m * m;
      im[i] = 0;
    }
    this.fft.transform(re, im, true);

    const minLag = Math.max(4, Math.floor(sampleRate / MAX_FREQ_HZ));
    const maxLag = Math.min(N - 4, Math.ceil(sampleRate / MIN_FREQ_HZ));
    const nsdf = this.nsdf;

    // Exact running square-sum denominator m(tau)
    let mTau = 2 * energySq;
    nsdf[0] = 1.0;
    for (let tau = 1; tau <= maxLag + 2; tau++) {
      const left = clean[N - tau];
      const right = clean[tau - 1];
      mTau -= left * left + right * right;
      nsdf[tau] = mTau > 1e-12 ? (2 * re[tau]) / mTau : 0;
    }

    // Skip initial tau=0 positive lobe until first non-positive crossing
    let tau = 1;
    while (tau <= maxLag && nsdf[tau] > 0) {
      tau++;
    }

    // Collect key maxima (peak of every positive lobe)
    const peaksTau = [];
    const peaksVal = [];
    let globalMax = 0;

    while (tau <= maxLag) {
      while (tau <= maxLag && nsdf[tau] <= 0) {
        tau++;
      }
      let lobeBestTau = -1;
      let lobeBestVal = 0;
      while (tau <= maxLag && nsdf[tau] > 0) {
        const val = nsdf[tau];
        if (val > lobeBestVal) {
          lobeBestVal = val;
          lobeBestTau = tau;
        }
        tau++;
      }
      if (lobeBestTau >= minLag && lobeBestTau <= maxLag && lobeBestVal > 0.3) {
        peaksTau.push(lobeBestTau);
        peaksVal.push(lobeBestVal);
        if (lobeBestVal > globalMax) {
          globalMax = lobeBestVal;
        }
      }
    }

    if (peaksTau.length === 0 || globalMax < clarityGate) {
      return { frequency: null, clarity: globalMax, rms };
    }

    // McLeod key maximum rule: first lobe peak >= k * globalMax
    const threshold = 0.90 * globalMax;
    let chosenTau = peaksTau[0];
    let chosenVal = peaksVal[0];
    for (let i = 0; i < peaksTau.length; i++) {
      if (peaksVal[i] >= threshold) {
        chosenTau = peaksTau[i];
        chosenVal = peaksVal[i];
        break;
      }
    }

    // Parabolic interpolation around chosenTau for sub-sample precision
    let refinedTau = chosenTau;
    if (chosenTau > 1 && chosenTau < maxLag + 1) {
      const y1 = nsdf[chosenTau - 1];
      const y2 = nsdf[chosenTau];
      const y3 = nsdf[chosenTau + 1];
      const denom = 2 * (y1 - 2 * y2 + y3);
      if (Math.abs(denom) > 1e-12) {
        const delta = (y1 - y3) / denom;
        if (Math.abs(delta) < 1) {
          refinedTau = chosenTau + delta;
        }
      }
    }

    const frequency = sampleRate / refinedTau;
    if (frequency < MIN_FREQ_HZ || frequency > MAX_FREQ_HZ || !Number.isFinite(frequency)) {
      return { frequency: null, clarity: 0, rms };
    }

    return {
      frequency,
      clarity: Math.min(1, chosenVal),
      rms,
    };
  }
}

/**
 * Manages Web Audio Microphone capture + Demo Simulated Guitar Signal + Median Tracking.
 */
export class PitchAudioEngine {
  constructor() {
    this.detector = new MpmDetector(WINDOW_SIZE);
    this.audioCtx = null;
    this.analyser = null;
    this.sampleBuffer = new Float32Array(WINDOW_SIZE);

    // Microphone nodes
    this.micStream = null;
    this.micSource = null;
    this.hpFilter = null;
    this.lpFilter = null;
    this.isMicActive = false;

    // Demo signal nodes
    this.isDemoActive = false;
    this.demoBaseFreq = 110.0; // A2
    this.demoDetuneCents = -24.0;
    this.demoGain = null;
    this.demoOscs = [];
    this.demoEnvelopeAmp = 0;

    // Noise gate setting (1..5)
    this.gateLevel = 2;
    this.rmsThresholds = [0.0025, 0.0055, 0.011, 0.02, 0.035];

    // 5-frame median buffer in MIDI pitch space to reject transient pick noise
    this.midiHistory = [];
    this.maxHistory = 5;
  }

  ensureContext() {
    if (!this.audioCtx) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      this.audioCtx = new AudioContextClass();
    }
    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume();
    }
    if (!this.analyser) {
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = WINDOW_SIZE;
      this.analyser.smoothingTimeConstant = 0;

      this.hpFilter = this.audioCtx.createBiquadFilter();
      this.hpFilter.type = 'highpass';
      this.hpFilter.frequency.value = 24;
      this.hpFilter.Q.value = 0.707;

      this.lpFilter = this.audioCtx.createBiquadFilter();
      this.lpFilter.type = 'lowpass';
      this.lpFilter.frequency.value = 1800;
      this.lpFilter.Q.value = 0.707;

      this.hpFilter.connect(this.lpFilter);
      this.lpFilter.connect(this.analyser);
    }
    return this.audioCtx;
  }

  setGateLevel(level) {
    this.gateLevel = Math.max(1, Math.min(5, Math.round(level)));
  }

  async startMicrophone() {
    if (this.isDemoActive) {
      this.stopDemo();
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Microphone access requires HTTPS or localhost in a modern browser.');
    }

    const ctx = this.ensureContext();
    await ctx.resume();

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
    } catch (firstErr) {
      if (firstErr && (firstErr.name === 'NotAllowedError' || firstErr.name === 'PermissionDeniedError')) {
        throw new Error('Microphone permission was denied. Please allow microphone access.');
      }
      // Fallback for browsers/devices rejecting explicit DSP constraint flags
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    }

    this.micStream = stream;
    this.micSource = ctx.createMediaStreamSource(stream);
    this.micSource.connect(this.hpFilter);
    this.isMicActive = true;
    this.midiHistory.length = 0;
  }

  stopMicrophone() {
    if (this.micSource) {
      try {
        this.micSource.disconnect();
      } catch (_) {}
      this.micSource = null;
    }
    if (this.micStream) {
      for (const track of this.micStream.getTracks()) {
        track.stop();
      }
      this.micStream = null;
    }
    this.isMicActive = false;
    this.midiHistory.length = 0;
  }

  /**
   * Starts a realistic harmonic guitar test signal routed directly into the DSP analyser
   * (so users can test-drive needle & Note Wheel behavior even without a microphone).
   */
  startDemo(baseFreq = 110.0, detuneCents = -24.0) {
    if (this.isMicActive) {
      this.stopMicrophone();
    }
    const ctx = this.ensureContext();
    this.stopDemo();

    this.demoBaseFreq = baseFreq;
    this.demoDetuneCents = detuneCents;

    this.demoGain = ctx.createGain();
    this.demoGain.gain.value = 0.28;
    this.demoGain.connect(this.hpFilter);

    // Rich guitar-like harmonic series (fundamental + 2nd + 3rd + 4th harmonics)
    const harmonics = [
      { mult: 1, amp: 0.55, type: 'triangle' },
      { mult: 2, amp: 0.34, type: 'sine' },
      { mult: 3, amp: 0.16, type: 'sine' },
      { mult: 4, amp: 0.07, type: 'sine' },
    ];

    const actualFreq = this._computeDemoFreq();
    this.demoOscs = harmonics.map((h) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = h.type;
      osc.frequency.value = actualFreq * h.mult;
      g.gain.value = h.amp;
      osc.connect(g);
      g.connect(this.demoGain);
      osc.start();
      return { osc, gain: g, mult: h.mult };
    });

    this.isDemoActive = true;
    this.midiHistory.length = 0;
    this.retriggerDemoEnvelope();
  }

  _computeDemoFreq() {
    return this.demoBaseFreq * Math.pow(2, this.demoDetuneCents / 1200);
  }

  updateDemoPitch(baseFreq, detuneCents) {
    if (typeof baseFreq === 'number' && baseFreq > 0) {
      this.demoBaseFreq = baseFreq;
    }
    if (typeof detuneCents === 'number') {
      this.demoDetuneCents = detuneCents;
    }
    if (!this.isDemoActive || !this.audioCtx) return;
    const now = this.audioCtx.currentTime;
    const freq = this._computeDemoFreq();
    for (const item of this.demoOscs) {
      item.osc.frequency.setTargetAtTime(freq * item.mult, now, 0.018);
    }
  }

  retriggerDemoEnvelope() {
    if (!this.isDemoActive || !this.demoGain || !this.audioCtx) return;
    const now = this.audioCtx.currentTime;
    const g = this.demoGain.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(0.03, now);
    g.linearRampToValueAtTime(0.36, now + 0.025);
    g.setTargetAtTime(0.18, now + 0.04, 1.8);
  }

  stopDemo() {
    for (const item of this.demoOscs) {
      try {
        item.osc.stop();
        item.osc.disconnect();
        item.gain.disconnect();
      } catch (_) {}
    }
    this.demoOscs = [];
    if (this.demoGain) {
      try {
        this.demoGain.disconnect();
      } catch (_) {}
      this.demoGain = null;
    }
    this.isDemoActive = false;
    this.midiHistory.length = 0;
  }

  /**
   * Poll current pitch frame at 60fps.
   * Returns { frequency, midi, clarity, rms } or { frequency: null, rms }
   */
  samplePitch(a4 = 440) {
    if ((!this.isMicActive && !this.isDemoActive) || !this.analyser || !this.audioCtx) {
      return { frequency: null, midi: null, clarity: 0, rms: 0 };
    }

    this.analyser.getFloatTimeDomainData(this.sampleBuffer);
    const rmsGate = this.rmsThresholds[this.gateLevel - 1] || 0.0055;
    const result = this.detector.detect(
      this.sampleBuffer,
      this.audioCtx.sampleRate,
      rmsGate,
      0.74
    );

    if (!result || !result.frequency) {
      if (this.midiHistory.length > 0) {
        this.midiHistory.shift();
      }
      return {
        frequency: null,
        midi: null,
        clarity: result ? result.clarity : 0,
        rms: result ? result.rms : 0,
      };
    }

    const rawMidi = 69 + 12 * Math.log2(result.frequency / a4);

    // Reset history if sudden large jump (> 2.2 semitones) indicates a newly plucked string
    if (this.midiHistory.length > 0) {
      const last = this.midiHistory[this.midiHistory.length - 1];
      if (Math.abs(rawMidi - last) > 2.2) {
        this.midiHistory.length = 0;
      }
    }

    this.midiHistory.push(rawMidi);
    if (this.midiHistory.length > this.maxHistory) {
      this.midiHistory.shift();
    }

    // Median filter eliminates 1-2 frame pick-attack glitches without adding phase lag
    const sorted = this.midiHistory.slice().sort((a, b) => a - b);
    const medianMidi = sorted[Math.floor(sorted.length / 2)];
    const smoothedFreq = a4 * Math.pow(2, (medianMidi - 69) / 12);

    return {
      frequency: smoothedFreq,
      midi: medianMidi,
      clarity: result.clarity,
      rms: result.rms,
    };
  }
}
