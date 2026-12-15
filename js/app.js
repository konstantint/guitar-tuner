/**
 * Pro Guitar Tuner — Main Application Controller, Physics Loop & Custom UI Renderers
 */

import { PitchAudioEngine } from './pitch-detector.js';
import { GuitarStringSynth } from './synth.js';
import {
  TuningManager,
  NOTE_NAMES_SHARP,
  NOTE_NAMES_FLAT,
  midiToNoteInfo,
  noteComponentsToMidi,
  formatTuningNotes,
  parseTuningShorthand,
  encodeTuningToHash,
} from './tunings.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

// LCD Backlight Color Palettes [inner, mid, outer, rim]
const LCD_PALETTES = {
  inTune: ['#36fc30', '#17df14', '#0a9c08', '#054a04'],
  close: ['#ffe942', '#e8b612', '#a87806', '#4d3302'],
  off: ['#ff713b', '#e03914', '#9e1b06', '#4a0902'],
  standby: ['#27d422', '#13ad10', '#097807', '#043b03'],
};

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(r, g, b) {
  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((x) => x.toString(16).padStart(2, '0'))
      .join('')
  );
}

class ProGuitarTunerApp {
  constructor() {
    this.tuningMgr = new TuningManager();
    this.audioEngine = new PitchAudioEngine();
    this.synth = new GuitarStringSynth();

    this.audioEngine.setGateLevel(this.tuningMgr.prefs.gateLevel);

    // Tuning mode: null = Auto Chromatic + Smart String Match; integer 0..N-1 = locked string index (in tuning.midi)
    this.lockedMidiIndex = null;

    // Physics state for Analog Needle (in cents, -52.5 .. +52.5)
    this.needleCents = 0;
    this.needleVelocity = 0;
    this.targetCents = 0;

    // Physics state for Chromatic Note Wheel (pitch class 0..12, 9.0 = A)
    this.wheelPos = 9.0; // Starts at A (matching reference.png!)
    this.wheelVelocity = 0;
    this.targetWheelPos = 9.0;

    // Displayed note state (starts on A2 like reference.png)
    this.displayMidi = 45; // A2
    this.hasActiveSignal = false;
    this.lastSignalTime = 0;
    this.bootSweepActive = false;
    this.demoSweepAnim = null;

    // Smooth RGB interpolation state for LCD backlight
    this.currentLcdRgb = LCD_PALETTES.inTune.map(hexToRgb);
    this.targetLcdPalette = LCD_PALETTES.inTune.map(hexToRgb);

    // Per-string vibration amplitude & phase (indexed by display row 0..N-1 top-to-bottom)
    this.stringVibrations = [];

    // Custom Tuning Builder working state
    this.builderMidi = [...this.tuningMgr.activeTuning.midi];
    this.builderEditingId = null;

    this._cacheDom();
    this._buildDialTicks();
    this._buildLcdSegments();
    this._bindEvents();
    this._syncPreferencesUI();
    this.renderActiveTuning();
    this.updateLcdCharacter(this.displayMidi);

    this.lastFrameTime = performance.now();
    requestAnimationFrame((ts) => this._animationLoop(ts));
  }

  _cacheDom() {
    this.dom = {
      micToggleBtn: document.getElementById('mic-toggle-btn'),
      micBtnLabel: document.getElementById('mic-btn-label'),
      tapStartPill: document.getElementById('tap-to-start-pill'),
      dialTapZone: document.getElementById('dial-tap-zone'),
      freqReadout: document.getElementById('freq-readout'),
      centsReadout: document.getElementById('cents-readout'),
      modeLockBtn: document.getElementById('mode-lock-btn'),
      modeLockLabel: document.getElementById('mode-lock-label'),
      demoToggleBtn: document.getElementById('demo-toggle-btn'),
      demoStrip: document.getElementById('demo-strip'),
      demoPluckBtn: document.getElementById('demo-pluck-btn'),
      demoAutotuneBtn: document.getElementById('demo-autotune-btn'),
      demoDetuneSlider: document.getElementById('demo-detune-slider'),
      demoDetuneVal: document.getElementById('demo-detune-val'),

      dialTicksGroup: document.getElementById('dial-ticks-group'),
      needleGroup: document.getElementById('needle-group'),
      needleShadowGroup: document.getElementById('needle-shadow-group'),
      dialZeroBeam: document.getElementById('dial-zero-beam'),
      lcdStops: [
        document.getElementById('lcd-stop-inner'),
        document.getElementById('lcd-stop-mid'),
        document.getElementById('lcd-stop-outer'),
        document.getElementById('lcd-stop-rim'),
      ],
      lcdSegmentsRoot: document.getElementById('lcd-segments-root'),
      inputLevelFill: document.getElementById('input-level-fill'),

      noteWheelViewport: document.getElementById('notewheel-viewport'),
      noteWheelCanvas: document.getElementById('notewheel-canvas'),
      settingsGearBtn: document.getElementById('settings-gear-btn'),

      tuningPlateBtn: document.getElementById('tuning-plate-btn'),
      plateCategoryText: document.getElementById('plate-category-text'),
      plateTuningName: document.getElementById('plate-tuning-name'),
      fretboard: document.getElementById('fretboard'),
      stringsCanvas: document.getElementById('strings-canvas'),
      stringPillsLayer: document.getElementById('string-pills-layer'),

      // Modal elements
      settingsModal: document.getElementById('settings-modal'),
      modalCloseBtn: document.getElementById('modal-close-btn'),
      modalTabs: Array.from(document.querySelectorAll('.modal-tab')),
      tabPanes: {
        presets: document.getElementById('tab-presets'),
        custom: document.getElementById('tab-custom'),
        calibration: document.getElementById('tab-calibration'),
      },
      tuningsListContainer: document.getElementById('tunings-list-container'),
      newCustomFromCurrentBtn: document.getElementById('new-custom-from-current-btn'),
      shareTuningBtn: document.getElementById('share-tuning-btn'),

      // Custom builder inputs
      customNameInput: document.getElementById('custom-name-input'),
      customCategoryInput: document.getElementById('custom-category-input'),
      customShorthandInput: document.getElementById('custom-shorthand-input'),
      applyShorthandBtn: document.getElementById('apply-shorthand-btn'),
      stringCountBtns: document.getElementById('string-count-btns'),
      strumPreviewBtn: document.getElementById('strum-preview-btn'),
      customStringsEditor: document.getElementById('custom-strings-editor'),
      customBuilderError: document.getElementById('custom-builder-error'),
      saveCustomTuningBtn: document.getElementById('save-custom-tuning-btn'),
      applyTempTuningBtn: document.getElementById('apply-temp-tuning-btn'),

      // Calibration inputs
      a4DecBtn: document.getElementById('a4-dec-btn'),
      a4IncBtn: document.getElementById('a4-inc-btn'),
      a4ValDisplay: document.getElementById('a4-val-display'),
      a4Slider: document.getElementById('a4-slider'),
      a4Chips: Array.from(document.querySelectorAll('.chip-btn[data-a4]')),
      accidentalToggle: document.getElementById('accidental-toggle'),
      toneEnabledToggle: document.getElementById('tone-enabled-toggle'),
      gateSlider: document.getElementById('gate-slider'),
      gateValDisplay: document.getElementById('gate-val-display'),

      toastBanner: document.getElementById('toast-banner'),
    };
  }

  /**
   * Generates the -50..+50 cent arc ticks & rotated numbers (-40..+40) in SVG.
   */
  _buildDialTicks() {
    const g = this.dom.dialTicksGroup;
    g.innerHTML = '';
    const cx = 192;
    const cy = 200;
    const rOuter = 160.5;
    const degPerCent = 1.48;

    for (let c = -50; c <= 50; c++) {
      const deg = c * degPerCent;
      const rad = (deg * Math.PI) / 180;
      const sin = Math.sin(rad);
      const cos = Math.cos(rad);

      const isMajor = c % 10 === 0;
      const isMedium = !isMajor && c % 5 === 0;
      const len = isMajor ? 7.6 : isMedium ? 5.3 : 3.5;
      const rInner = rOuter - len;

      const x1 = cx + rInner * sin;
      const y1 = cy - rInner * cos;
      const x2 = cx + rOuter * sin;
      const y2 = cy - rOuter * cos;

      const line = document.createElementNS(SVG_NS, 'line');
      line.setAttribute('x1', x1.toFixed(2));
      line.setAttribute('y1', y1.toFixed(2));
      line.setAttribute('x2', x2.toFixed(2));
      line.setAttribute('y2', y2.toFixed(2));
      line.setAttribute('stroke', isMajor ? '#221f1a' : isMedium ? '#3a352c' : '#575044');
      line.setAttribute('stroke-width', isMajor ? '1.1' : isMedium ? '0.82' : '0.58');
      line.setAttribute('stroke-linecap', 'round');
      g.appendChild(line);

      if (isMajor && Math.abs(c) <= 40) {
        const rText = rOuter + 4.8;
        const tx = cx + rText * sin;
        const ty = cy - rText * cos;
        const label = document.createElementNS(SVG_NS, 'text');
        label.setAttribute('class', 'dial-tick-num');
        label.setAttribute('text-anchor', 'middle');
        label.setAttribute(
          'transform',
          `translate(${tx.toFixed(2)}, ${ty.toFixed(2)}) rotate(${deg.toFixed(2)})`
        );
        label.textContent = c > 0 ? `+${c}` : `${c}`;
        g.appendChild(label);
      }
    }
  }

  /**
   * Builds custom-etched 7/10-segment digital note + sharp/flat + 7-segment octave subscript
   * inside the circular backlit LCD (cx=192, cy=200, r=38).
   */
  _buildLcdSegments() {
    const root = this.dom.lcdSegmentsRoot;
    root.innerHTML = '';

    // Slight classic LCD italic slant around LCD center
    const container = document.createElementNS(SVG_NS, 'g');
    container.setAttribute('transform', 'translate(192, 200) skewX(-5.5) translate(-192, -200)');
    root.appendChild(container);

    // Main letter origin & dimensions: width=23, height=44 at (x=174, y=176)
    const mx = 174;
    const my = 176;
    const mw = 23;
    const mh = 44;
    const t = 4.0; // segment thickness
    const h2 = mh / 2;

    const mainPolys = {
      // Top horizontal
      a: this._hexH(mx + 2, my, mw - 4, t),
      // Upper-right vertical
      b: this._hexV(mx + mw - t / 2, my + 2, h2 - 3, t),
      // Lower-right vertical
      c: this._hexV(mx + mw - t / 2, my + h2 + 1, h2 - 3, t),
      // Bottom horizontal
      d: this._hexH(mx + 2, my + mh, mw - 4, t),
      // Lower-left vertical
      e: this._hexV(mx + t / 2, my + h2 + 1, h2 - 3, t),
      // Upper-left vertical
      f: this._hexV(mx + t / 2, my + 2, h2 - 3, t),
      // Full middle horizontal (for A, E, F)
      g: this._hexH(mx + 2.2, my + h2, mw - 4.4, t),
      // Right-half middle horizontal hook (for uppercase G and B)
      gRight: this._hexH(mx + mw * 0.34, my + h2, mw * 0.66 - 2, t),
      // Left-inset vertical spine (for crisp uppercase B and D so they never look like 8 or 0)
      iTop: this._hexV(mx + t / 2 + 4.2, my + 2.4, h2 - 3.6, t * 0.92),
      iBot: this._hexV(mx + t / 2 + 4.2, my + h2 + 1.2, h2 - 3.6, t * 0.92),
    };

    // Ghost background 7-segment mask for physical LCD glass realism
    const ghostGroup = document.createElementNS(SVG_NS, 'g');
    ghostGroup.setAttribute('fill', '#041403');
    ghostGroup.setAttribute('opacity', '0.065');
    for (const key of ['a', 'b', 'c', 'd', 'e', 'f', 'g']) {
      const p = document.createElementNS(SVG_NS, 'polygon');
      p.setAttribute('points', mainPolys[key]);
      ghostGroup.appendChild(p);
    }
    container.appendChild(ghostGroup);

    // Active main character segments
    this.mainSegEls = {};
    const activeMainGroup = document.createElementNS(SVG_NS, 'g');
    activeMainGroup.setAttribute('fill', '#071206');
    for (const [key, pts] of Object.entries(mainPolys)) {
      const p = document.createElementNS(SVG_NS, 'polygon');
      p.setAttribute('points', pts);
      p.style.display = 'none';
      activeMainGroup.appendChild(p);
      this.mainSegEls[key] = p;
    }
    container.appendChild(activeMainGroup);

    // Accidental glyphs (# and b) in upper-right of LCD (x=203..215, y=178..194)
    const sharpGroup = document.createElementNS(SVG_NS, 'g');
    sharpGroup.setAttribute('stroke', '#071206');
    sharpGroup.setAttribute('stroke-width', '1.9');
    sharpGroup.setAttribute('stroke-linecap', 'round');
    const sharpLines = [
      [206.5, 179, 206.5, 193],
      [211.5, 178, 211.5, 192],
      [203.8, 183.5, 214.2, 182.3],
      [203.8, 188.8, 214.2, 187.6],
    ];
    for (const [x1, y1, x2, y2] of sharpLines) {
      const l = document.createElementNS(SVG_NS, 'line');
      l.setAttribute('x1', x1);
      l.setAttribute('y1', y1);
      l.setAttribute('x2', x2);
      l.setAttribute('y2', y2);
      sharpGroup.appendChild(l);
    }
    sharpGroup.style.display = 'none';
    container.appendChild(sharpGroup);
    this.lcdSharpEl = sharpGroup;

    const flatEl = document.createElementNS(SVG_NS, 'path');
    flatEl.setAttribute(
      'd',
      'M 205.5,177.5 L 205.5,192.5 C 211.8,191.8 213.8,187.5 210.8,185.2 C 208.8,183.8 206.5,184.8 205.5,186.2'
    );
    flatEl.setAttribute('fill', 'none');
    flatEl.setAttribute('stroke', '#071206');
    flatEl.setAttribute('stroke-width', '2.0');
    flatEl.setAttribute('stroke-linecap', 'round');
    flatEl.setAttribute('stroke-linejoin', 'round');
    flatEl.style.display = 'none';
    container.appendChild(flatEl);
    this.lcdFlatEl = flatEl;

    // Subscript 7-Segment Octave Digit at bottom-right (x=203, y=210, w=9.5, h=16.5)
    const ox = 203.5;
    const oy = 210.5;
    const ow = 9.2;
    const oh = 16.4;
    const ot = 1.75;
    const oh2 = oh / 2;

    const octPolys = {
      a: this._hexH(ox + 0.9, oy, ow - 1.8, ot),
      b: this._hexV(ox + ow - ot / 2, oy + 0.8, oh2 - 1.2, ot),
      c: this._hexV(ox + ow - ot / 2, oy + oh2 + 0.4, oh2 - 1.2, ot),
      d: this._hexH(ox + 0.9, oy + oh, ow - 1.8, ot),
      e: this._hexV(ox + ot / 2, oy + oh2 + 0.4, oh2 - 1.2, ot),
      f: this._hexV(ox + ot / 2, oy + 0.8, oh2 - 1.2, ot),
      g: this._hexH(ox + 1.0, oy + oh2, ow - 2.0, ot),
    };

    const octGhost = document.createElementNS(SVG_NS, 'g');
    octGhost.setAttribute('fill', '#041403');
    octGhost.setAttribute('opacity', '0.065');
    for (const pts of Object.values(octPolys)) {
      const p = document.createElementNS(SVG_NS, 'polygon');
      p.setAttribute('points', pts);
      octGhost.appendChild(p);
    }
    container.appendChild(octGhost);

    this.octSegEls = {};
    const octGroup = document.createElementNS(SVG_NS, 'g');
    octGroup.setAttribute('fill', '#071206');
    for (const [key, pts] of Object.entries(octPolys)) {
      const p = document.createElementNS(SVG_NS, 'polygon');
      p.setAttribute('points', pts);
      p.style.display = 'none';
      octGroup.appendChild(p);
      this.octSegEls[key] = p;
    }
    container.appendChild(octGroup);
  }

  _hexH(x, cy, len, thick) {
    const r = thick / 2;
    const p = [
      [x, cy],
      [x + r, cy - r],
      [x + len - r, cy - r],
      [x + len, cy],
      [x + len - r, cy + r],
      [x + r, cy + r],
    ];
    return p.map((pt) => `${pt[0].toFixed(2)},${pt[1].toFixed(2)}`).join(' ');
  }

  _hexV(cx, y, len, thick) {
    const r = thick / 2;
    const p = [
      [cx, y],
      [cx + r, y + r],
      [cx + r, y + len - r],
      [cx, y + len],
      [cx - r, y + len - r],
      [cx - r, y + r],
    ];
    return p.map((pt) => `${pt[0].toFixed(2)},${pt[1].toFixed(2)}`).join(' ');
  }

  /**
   * Updates the 7/10-segment LCD note letter, sharp/flat icon, and octave subscript.
   */
  updateLcdCharacter(midiInt) {
    const info = midiToNoteInfo(
      midiInt,
      this.tuningMgr.prefs.useFlats,
      this.tuningMgr.prefs.a4
    );

    const LETTER_MAP = {
      A: ['a', 'b', 'c', 'e', 'f', 'g'],
      B: ['a', 'b', 'c', 'd', 'iTop', 'iBot', 'gRight'],
      C: ['a', 'd', 'e', 'f'],
      D: ['a', 'b', 'c', 'd', 'iTop', 'iBot'],
      E: ['a', 'd', 'e', 'f', 'g'],
      F: ['a', 'e', 'f', 'g'],
      G: ['a', 'c', 'd', 'e', 'f', 'gRight'],
      '-': ['g'],
    };

    const DIGIT_MAP = {
      0: ['a', 'b', 'c', 'd', 'e', 'f'],
      1: ['b', 'c'],
      2: ['a', 'b', 'g', 'e', 'd'],
      3: ['a', 'b', 'g', 'c', 'd'],
      4: ['f', 'g', 'b', 'c'],
      5: ['a', 'f', 'g', 'c', 'd'],
      6: ['a', 'f', 'g', 'e', 'c', 'd'],
      7: ['a', 'b', 'c'],
      8: ['a', 'b', 'c', 'd', 'e', 'f', 'g'],
      9: ['a', 'b', 'c', 'd', 'f', 'g'],
    };

    const litMain = new Set(LETTER_MAP[info.letter] || LETTER_MAP.A);
    for (const [k, el] of Object.entries(this.mainSegEls)) {
      el.style.display = litMain.has(k) ? 'block' : 'none';
    }

    this.lcdSharpEl.style.display = info.accidental === '#' ? 'block' : 'none';
    this.lcdFlatEl.style.display = info.accidental === 'b' ? 'block' : 'none';

    const octDigit = Math.max(0, Math.min(9, info.octave));
    const litOct = new Set(DIGIT_MAP[octDigit] || []);
    for (const [k, el] of Object.entries(this.octSegEls)) {
      el.style.display = litOct.has(k) ? 'block' : 'none';
    }
  }

  /**
   * Vintage power-on needle calibration sweep (+26 -> -18 -> 0 cents).
   */
  _runBootCalibrationSweep() {
    this.bootSweepActive = true;
    this.needleVelocity = 190;
    setTimeout(() => {
      this.bootSweepActive = false;
      if (!this.audioEngine.isMicActive && !this.audioEngine.isDemoActive) {
        this.targetCents = 0;
      }
    }, 180);
  }

  /**
   * Renders the left brushed-silver plate & all fretboard string pills for the active tuning.
   */
  renderActiveTuning() {
    const tuning = this.tuningMgr.activeTuning;
    const useFlats = this.tuningMgr.prefs.useFlats;
    const a4 = this.tuningMgr.prefs.a4;

    this.dom.plateCategoryText.textContent = tuning.category || 'Custom Guitar';
    this.dom.plateTuningName.textContent = tuning.name || 'Custom';

    // Reset lock if out of bounds
    if (this.lockedMidiIndex !== null && this.lockedMidiIndex >= tuning.midi.length) {
      this.lockedMidiIndex = null;
    }
    this._updateLockButtonUI();

    // Render string pills top-to-bottom: highest string (last in midi array) on top -> lowest string on bottom!
    const layer = this.dom.stringPillsLayer;
    layer.innerHTML = '';
    layer.classList.remove('dense-7', 'dense-8');
    const count = tuning.midi.length;
    if (count === 7) layer.classList.add('dense-7');
    if (count >= 8) layer.classList.add('dense-8');

    this.stringVibrations = new Array(count).fill(0).map(() => ({ amp: 0, phase: 0 }));
    this.pillElements = [];

    for (let row = 0; row < count; row++) {
      const midiIdx = count - 1 - row; // row 0 = 1st string (E4), row N-1 = lowest string (E2)
      const midiNote = tuning.midi[midiIdx];
      const info = midiToNoteInfo(midiNote, useFlats, a4);
      const yPct = this._getStringRowYPct(row, count);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'string-pill';
      if (this.lockedMidiIndex === midiIdx) {
        btn.classList.add('locked');
      }
      btn.style.top = `${yPct}%`;
      btn.dataset.midiIndex = String(midiIdx);
      btn.dataset.row = String(row);
      btn.title = `${info.name} (${info.frequency.toFixed(1)} Hz) — Click to play reference & lock target`;

      btn.innerHTML = `
        <span class="pill-note">${info.letter}${
          info.displayAccidental ? `<sup class="pill-acc">${info.displayAccidental}</sup>` : ''
        }</span><sub class="pill-oct">${info.octave}</sub>
        <span class="lock-badge" title="Target Locked">L</span>
      `;

      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this._handleStringPillClick(midiIdx, row);
      });

      layer.appendChild(btn);
      this.pillElements.push({ btn, midiIdx, row, midiNote });
    }
  }

  _getStringRowYPct(row, count) {
    // Matches exact string margins in reference.png (top string ~8.5%, bottom string ~91.5%)
    const padPct = count >= 7 ? 7.0 : 8.6;
    const span = 100 - 2 * padPct;
    return count === 1 ? 50 : padPct + (row / (count - 1)) * span;
  }

  _handleStringPillClick(midiIdx, row) {
    const tuning = this.tuningMgr.activeTuning;
    const midiNote = tuning.midi[midiIdx];
    const info = midiToNoteInfo(
      midiNote,
      this.tuningMgr.prefs.useFlats,
      this.tuningMgr.prefs.a4
    );

    // Toggle string lock (click once -> lock + play tone; click same locked string -> unlock to Auto)
    if (this.lockedMidiIndex === midiIdx) {
      this.lockedMidiIndex = null;
    } else {
      this.lockedMidiIndex = midiIdx;
    }
    this._updateLockButtonUI();

    for (const item of this.pillElements) {
      item.btn.classList.toggle('locked', this.lockedMidiIndex === item.midiIdx);
    }

    // Trigger string vibration & audible guitar pluck
    this.exciteStringRow(row, 1.0);
    if (this.tuningMgr.prefs.toneEnabled) {
      this.synth.pluck(info.frequency, 2.6, 0.85);
    }

    // If Demo mode is active, switch the simulated demo string to this clicked string!
    if (this.audioEngine.isDemoActive) {
      this.audioEngine.updateDemoPitch(info.frequency, parseFloat(this.dom.demoDetuneSlider.value));
      this.audioEngine.retriggerDemoEnvelope();
    } else if (!this.audioEngine.isMicActive) {
      // Preview note on the LCD & Note Wheel when idle
      this.displayMidi = midiNote;
      this.updateLcdCharacter(midiNote);
      this.targetWheelPos = ((midiNote % 12) + 12) % 12;
      this.targetCents = 0;
      this.dom.freqReadout.textContent = `${info.frequency.toFixed(1)} Hz`;
      this.dom.centsReadout.textContent = '0.0¢';
    }
  }

  exciteStringRow(row, intensity = 1.0) {
    if (this.stringVibrations[row]) {
      this.stringVibrations[row].amp = Math.min(1.4, Math.max(this.stringVibrations[row].amp, intensity));
    }
  }

  _updateLockButtonUI() {
    const tuning = this.tuningMgr.activeTuning;
    if (this.lockedMidiIndex === null) {
      this.dom.modeLockLabel.textContent = 'Auto';
      this.dom.modeLockBtn.classList.remove('active');
    } else {
      const info = midiToNoteInfo(
        tuning.midi[this.lockedMidiIndex],
        this.tuningMgr.prefs.useFlats,
        this.tuningMgr.prefs.a4
      );
      this.dom.modeLockLabel.textContent = `Lock: ${info.name}`;
      this.dom.modeLockBtn.classList.add('active');
    }
  }

  /**
   * Main 60/120Hz Animation, DSP Polling & Physics Loop.
   */
  _animationLoop(now) {
    const dt = Math.min(0.035, Math.max(0.001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;

    this._processPitchFrame(now);
    this._stepPhysics(dt);
    this._renderDialAndLcd(dt);
    this._renderNoteWheel();
    this._renderStringsCanvas(dt);

    requestAnimationFrame((ts) => this._animationLoop(ts));
  }

  _processPitchFrame(now) {
    const isListening = this.audioEngine.isMicActive || this.audioEngine.isDemoActive;
    if (!isListening) {
      this.dom.inputLevelFill.style.width = '0%';
      return;
    }

    const a4 = this.tuningMgr.prefs.a4;
    const sample = this.audioEngine.samplePitch(a4);

    // Update live audio input meter bar
    const levelPct = Math.min(100, Math.pow(sample.rms * 14, 0.65) * 100);
    this.dom.inputLevelFill.style.width = `${levelPct.toFixed(1)}%`;

    const tuning = this.tuningMgr.activeTuning;

    if (sample.frequency && sample.midi !== null) {
      this.hasActiveSignal = true;
      this.lastSignalTime = now;

      // Continuous chromatic position for the Note Wheel (always true live chromatic pitch!)
      this.targetWheelPos = ((sample.midi % 12) + 12) % 12;

      // Determine target note (Auto Chromatic vs Locked Fretboard String)
      let targetMidi;
      if (this.lockedMidiIndex !== null) {
        targetMidi = tuning.midi[this.lockedMidiIndex];
      } else {
        targetMidi = Math.round(sample.midi);
      }

      const centsOffset = (sample.midi - targetMidi) * 100;
      this.targetCents = Math.max(-52.5, Math.min(52.5, centsOffset));

      if (targetMidi !== this.displayMidi) {
        this.displayMidi = targetMidi;
        this.updateLcdCharacter(targetMidi);
      }

      // Highlight matching or closest string on the fretboard
      let closestIdx = -1;
      let closestDist = Infinity;
      for (let i = 0; i < tuning.midi.length; i++) {
        const dist = Math.abs(sample.midi - tuning.midi[i]);
        if (dist < closestDist) {
          closestDist = dist;
          closestIdx = i;
        }
      }

      const activeIdx = this.lockedMidiIndex !== null ? this.lockedMidiIndex : closestDist <= 1.5 ? closestIdx : -1;
      const absCents = Math.abs(centsOffset);

      for (const item of this.pillElements) {
        const isMatch = item.midiIdx === activeIdx;
        const stringCents = Math.abs((sample.midi - item.midiNote) * 100);
        const stringInTune = isMatch && stringCents <= 3.5;
        item.btn.classList.toggle('detected', isMatch && !stringInTune);
        item.btn.classList.toggle('in-tune', stringInTune);
        if (stringInTune) {
          this.exciteStringRow(item.row, 0.28);
        }
      }

      // Choose LCD backlight palette based on cent accuracy
      if (absCents <= 3.5) {
        this.targetLcdPalette = LCD_PALETTES.inTune.map(hexToRgb);
      } else if (absCents <= 14) {
        this.targetLcdPalette = LCD_PALETTES.close.map(hexToRgb);
      } else {
        this.targetLcdPalette = LCD_PALETTES.off.map(hexToRgb);
      }

      // Update precision top telemetry bar
      this.dom.freqReadout.textContent = `${sample.frequency.toFixed(1)} Hz`;
      const sign = centsOffset > 0.05 ? '+' : '';
      this.dom.centsReadout.textContent = `${sign}${centsOffset.toFixed(1)}¢`;
      this.dom.centsReadout.className =
        'telemetry-cents ' +
        (absCents <= 3.5 ? 'in-tune' : absCents <= 14 ? 'close-tune' : 'off-tune');
    } else {
      // Hold last pitch reading for 1100ms after pluck decays, then gently relax needle to 0
      const elapsedSinceSignal = now - this.lastSignalTime;
      if (elapsedSinceSignal > 1100) {
        this.hasActiveSignal = false;
        this.targetCents = 0;
        this.targetLcdPalette = LCD_PALETTES.standby.map(hexToRgb);
        this.dom.centsReadout.className = 'telemetry-cents';
        for (const item of this.pillElements) {
          item.btn.classList.remove('detected', 'in-tune');
        }
      }
    }
  }

  /**
   * Adaptive second-order spring-damper physics for silky-smooth, zero-jitter needle
   * and continuous shortest-arc Note Wheel motion.
   */
  _stepPhysics(dt) {
    // 1. Analog Needle Spring-Damper
    const err = this.targetCents - this.needleCents;
    // Adaptive natural frequency: rock-steady near center, brisk on peg turns
    const omega = 11.5 + Math.min(9.0, Math.abs(err) * 0.26);
    const zeta = 0.90;
    const accel = omega * omega * err - 2 * zeta * omega * this.needleVelocity;

    this.needleVelocity += accel * dt;
    this.needleCents += this.needleVelocity * dt;

    // Soft mechanical pin stops at ±52.5 cents
    if (this.needleCents < -52.5) {
      this.needleCents = -52.5;
      if (this.needleVelocity < 0) this.needleVelocity *= -0.2;
    } else if (this.needleCents > 52.5) {
      this.needleCents = 52.5;
      if (this.needleVelocity > 0) this.needleVelocity *= -0.2;
    }

    // 2. Chromatic Note Wheel Shortest-Path Wrapping Spring-Damper on [0, 12)
    const wheelErr = ((this.targetWheelPos - this.wheelPos + 18) % 12) - 6;
    const wOmega = 13.0;
    const wZeta = 0.92;
    const wAccel = wOmega * wOmega * wheelErr - 2 * wZeta * wOmega * this.wheelVelocity;
    this.wheelVelocity += wAccel * dt;
    this.wheelPos = (this.wheelPos + this.wheelVelocity * dt + 120) % 12;
  }

  _renderDialAndLcd(dt) {
    const angleDeg = this.needleCents * 1.48;
    const angleStr = angleDeg.toFixed(3);
    this.dom.needleGroup.setAttribute('transform', `rotate(${angleStr}, 192, 200)`);

    // Subtle dynamic shadow parallax shift with needle angle
    const shadowDx = 2.4 + Math.sin((angleDeg * Math.PI) / 180) * 1.3;
    this.dom.needleShadowGroup.setAttribute(
      'transform',
      `translate(${shadowDx.toFixed(2)}, 3.2) rotate(${angleStr}, 192, 200)`
    );

    // Subtle green zero-lock glow beam when actively locked near 0 cents
    const inTuneFactor =
      this.hasActiveSignal && Math.abs(this.needleCents) < 4.0
        ? Math.max(0, 1 - Math.abs(this.needleCents) / 4.0) * 0.22
        : 0;
    this.dom.dialZeroBeam.setAttribute('opacity', inTuneFactor.toFixed(3));

    // Smooth RGB interpolation of LCD radial backlight stops
    const lerpSpeed = Math.min(1, dt * 11);
    for (let s = 0; s < 4; s++) {
      const cur = this.currentLcdRgb[s];
      const tgt = this.targetLcdPalette[s];
      cur[0] += (tgt[0] - cur[0]) * lerpSpeed;
      cur[1] += (tgt[1] - cur[1]) * lerpSpeed;
      cur[2] += (tgt[2] - cur[2]) * lerpSpeed;
      this.dom.lcdStops[s].setAttribute('stop-color', rgbToHex(cur[0], cur[1], cur[2]));
    }
  }

  /**
   * High-DPI Canvas Renderer for the Scrolling Chromatic Note Wheel Drum.
   */
  _renderNoteWheel() {
    const canvas = this.dom.noteWheelCanvas;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return;

    const w = Math.round(rect.width * dpr);
    const h = Math.round(rect.height * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    const ctx = canvas.getContext('2d');
    ctx.save();
    ctx.scale(dpr, dpr);

    const cw = rect.width;
    const ch = rect.height;

    // Warm vintage metallic-parchment tape background
    const bgGrad = ctx.createLinearGradient(0, 0, 0, ch);
    bgGrad.addColorStop(0, '#dcd2ac');
    bgGrad.addColorStop(0.48, '#cfc59f');
    bgGrad.addColorStop(1, '#b8ae89');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, cw, ch);

    // Show ~5 semitones across the window (e.g. G  G#  A  A#  B just like reference.png!)
    const pxPerSemitone = cw / 4.85;
    const centerX = cw / 2;
    const noteNames = this.tuningMgr.prefs.useFlats ? NOTE_NAMES_FLAT : NOTE_NAMES_SHARP;

    // Draw notes and 10-cent ruler ticks across visible window [-3 .. +3] semitones around wheelPos
    const baseIndex = Math.floor(this.wheelPos);
    const fracOffset = this.wheelPos - baseIndex;

    ctx.textBaseline = 'alphabetic';
    for (let offset = -4; offset <= 4; offset++) {
      const semitoneIdx = (((baseIndex + offset) % 12) + 12) % 12;
      const xCenter = centerX + (offset - fracOffset) * pxPerSemitone;

      // 10 subdivisions per semitone (every 10 cents) along bottom edge
      for (let sub = 0; sub < 10; sub++) {
        const tx = xCenter + (sub / 10) * pxPerSemitone;
        if (tx < -4 || tx > cw + 4) continue;
        const isNoteTick = sub === 0;
        const isHalfTick = sub === 5;
        const tickH = isNoteTick ? 8.5 : isHalfTick ? 6.0 : 3.8;

        ctx.beginPath();
        ctx.moveTo(tx, ch);
        ctx.lineTo(tx, ch - tickH);
        ctx.strokeStyle = isNoteTick ? '#181612' : isHalfTick ? '#2d2922' : '#4a4438';
        ctx.lineWidth = isNoteTick ? 1.25 : 0.85;
        ctx.stroke();
      }

      if (xCenter < -35 || xCenter > cw + 35) continue;

      // Draw serif note name with raised superscript # / b
      const rawName = noteNames[semitoneIdx];
      const letter = rawName[0];
      const acc = rawName.length > 1 ? (rawName[1] === '#' ? '#' : '♭') : '';

      ctx.fillStyle = '#14120f';
      ctx.font = '400 22px "Crimson Pro", Georgia, serif';
      const letterW = ctx.measureText(letter).width;

      if (!acc) {
        ctx.fillText(letter, xCenter - letterW / 2, ch - 13);
      } else {
        ctx.font = '600 13.5px "Crimson Pro", Georgia, serif';
        const accW = ctx.measureText(acc).width;
        const totalW = letterW + accW * 0.85;
        const startX = xCenter - totalW / 2;

        ctx.font = '400 22px "Crimson Pro", Georgia, serif';
        ctx.fillText(letter, startX, ch - 13);

        ctx.font = '600 13.5px "Crimson Pro", Georgia, serif';
        ctx.fillText(acc, startX + letterW + 0.5, ch - 21);
      }
    }

    ctx.restore();
  }

  /**
   * High-DPI Canvas Renderer for Plain Steel & Wound Bronze Guitar Strings + Pluck Vibration.
   */
  _renderStringsCanvas(dt) {
    const canvas = this.dom.stringsCanvas;
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return;

    const w = Math.round(rect.width * dpr);
    const h = Math.round(rect.height * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }

    const ctx = canvas.getContext('2d');
    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, rect.width, rect.height);

    const tuning = this.tuningMgr.activeTuning;
    const count = tuning.midi.length;
    // Canvas starts at left=-90px relative to fretboard, so nut sits around x=89px
    const nutX = 89;

    for (let row = 0; row < count; row++) {
      const midiIdx = count - 1 - row;
      const midiNote = tuning.midi[midiIdx];
      const y = (this._getStringRowYPct(row, count) / 100) * rect.height;

      // Determine string physical thickness & wound vs plain steel texture from pitch
      const isWound = midiNote < 54; // F3 and below are wound strings (D3, A2, E2, B1, E1)
      const thickness = Math.max(
        1.9,
        Math.min(6.4, 2.1 + Math.max(0, (65 - midiNote) * 0.135))
      );

      // Step damped vibration physics
      const vib = this.stringVibrations[row] || { amp: 0, phase: 0 };
      if (vib.amp > 0.002) {
        vib.phase += dt * (52 + (midiNote - 36) * 1.8);
        vib.amp *= Math.exp(-dt * 2.5);
      } else {
        vib.amp = 0;
      }

      const maxDisp = vib.amp * 3.6 * Math.sin(vib.phase);

      // 1. Soft cast shadow onto rosewood fretboard
      ctx.beginPath();
      ctx.moveTo(0, y + 3.5);
      if (Math.abs(maxDisp) > 0.08) {
        ctx.lineTo(nutX, y + 3.5);
        ctx.quadraticCurveTo(
          nutX + (rect.width - nutX) * 0.52,
          y + 3.5 + maxDisp,
          rect.width,
          y + 3.5 + maxDisp * 0.35
        );
      } else {
        ctx.lineTo(rect.width, y + 3.5);
      }
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.58)';
      ctx.lineWidth = thickness + 1.4;
      ctx.stroke();

      // 2. Main metallic string body
      const drawStringPath = () => {
        ctx.beginPath();
        ctx.moveTo(0, y);
        if (Math.abs(maxDisp) > 0.08) {
          ctx.lineTo(nutX, y);
          ctx.quadraticCurveTo(
            nutX + (rect.width - nutX) * 0.52,
            y + maxDisp,
            rect.width,
            y + maxDisp * 0.35
          );
        } else {
          ctx.lineTo(rect.width, y);
        }
      };

      const strGrad = ctx.createLinearGradient(0, y - thickness / 2, 0, y + thickness / 2);
      if (isWound) {
        // Warm golden-nickel wound bass string sheen (matches D3/A2/E2 in reference.png!)
        strGrad.addColorStop(0, '#6c6252');
        strGrad.addColorStop(0.28, '#e3d8be');
        strGrad.addColorStop(0.55, '#b5a689');
        strGrad.addColorStop(0.85, '#6e634f');
        strGrad.addColorStop(1, '#362f25');
      } else {
        // Cool polished plain steel treble string sheen (matches E4/B3/G3 in reference.png!)
        strGrad.addColorStop(0, '#787a8c');
        strGrad.addColorStop(0.32, '#ededf5');
        strGrad.addColorStop(0.62, '#a7a9ba');
        strGrad.addColorStop(1, '#4b4c59');
      }

      drawStringPath();
      ctx.strokeStyle = strGrad;
      ctx.lineWidth = thickness;
      ctx.stroke();

      // 3. Fine vertical winding ridges on wound strings (D3, A2, E2, etc.)
      if (isWound) {
        ctx.save();
        drawStringPath();
        ctx.strokeStyle = 'rgba(32, 24, 15, 0.44)';
        ctx.lineWidth = thickness * 0.92;
        ctx.setLineDash([1.15, 1.35]);
        ctx.stroke();
        ctx.restore();
      }
    }

    ctx.restore();
  }

  /**
   * Wire up all user interactions (Mic, Demo, Fretboard Pluck, Custom Tuning Builder, Calibration).
   */
  _bindEvents() {
    const toggleMic = async () => {
      if (this.audioEngine.isMicActive) {
        this.audioEngine.stopMicrophone();
        this._syncAudioStatusUI();
        return;
      }
      try {
        this._runBootCalibrationSweep();
        await this.audioEngine.startMicrophone();
        this._syncAudioStatusUI();
        this.showToast('Microphone active — pluck a string to tune');
      } catch (err) {
        this.showToast(err.message || 'Unable to access microphone');
      }
    };

    this.dom.micToggleBtn.addEventListener('click', toggleMic);
    this.dom.tapStartPill.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleMic();
    });
    this.dom.dialTapZone.addEventListener('click', () => {
      if (!this.audioEngine.isMicActive && !this.audioEngine.isDemoActive) {
        toggleMic();
      }
    });

    // Auto vs Locked String button
    this.dom.modeLockBtn.addEventListener('click', () => {
      const tuning = this.tuningMgr.activeTuning;
      if (this.lockedMidiIndex !== null) {
        this.lockedMidiIndex = null;
      } else {
        this.lockedMidiIndex = 0; // Start lock at lowest string
      }
      this._updateLockButtonUI();
      for (const item of this.pillElements) {
        item.btn.classList.toggle('locked', this.lockedMidiIndex === item.midiIdx);
      }
    });

    // Demo Signal Mode
    this.dom.demoToggleBtn.addEventListener('click', () => {
      if (this.audioEngine.isDemoActive) {
        this.audioEngine.stopDemo();
        this._cancelDemoSweep();
        this._syncAudioStatusUI();
      } else {
        const tuning = this.tuningMgr.activeTuning;
        const targetIdx =
          this.lockedMidiIndex !== null
            ? this.lockedMidiIndex
            : Math.min(1, tuning.midi.length - 1); // Default A2 on 6-string
        const info = midiToNoteInfo(
          tuning.midi[targetIdx],
          this.tuningMgr.prefs.useFlats,
          this.tuningMgr.prefs.a4
        );
        const detune = parseFloat(this.dom.demoDetuneSlider.value);
        this.audioEngine.startDemo(info.frequency, detune);
        this._syncAudioStatusUI();
      }
    });

    this.dom.demoDetuneSlider.addEventListener('input', () => {
      this._cancelDemoSweep();
      const cents = parseFloat(this.dom.demoDetuneSlider.value);
      const sign = cents > 0 ? '+' : '';
      this.dom.demoDetuneVal.textContent = `${sign}${cents.toFixed(1)}¢`;
      this.audioEngine.updateDemoPitch(null, cents);
    });

    this.dom.demoPluckBtn.addEventListener('click', () => {
      this.audioEngine.retriggerDemoEnvelope();
      const tuning = this.tuningMgr.activeTuning;
      const idx = this.lockedMidiIndex !== null ? this.lockedMidiIndex : 1;
      const row = tuning.midi.length - 1 - Math.min(idx, tuning.midi.length - 1);
      this.exciteStringRow(row, 1.0);
      if (this.tuningMgr.prefs.toneEnabled) {
        this.synth.pluck(this.audioEngine._computeDemoFreq(), 2.2, 0.7);
      }
    });

    this.dom.demoAutotuneBtn.addEventListener('click', () => {
      this._animateDemoPegToZero();
    });

    // Pluck strings directly by clicking/strumming anywhere on the rosewood fretboard!
    this.dom.stringsCanvas.addEventListener('pointerdown', (e) => {
      const rect = this.dom.stringsCanvas.getBoundingClientRect();
      const clickY = e.clientY - rect.top;
      const clickX = e.clientX - rect.left;
      if (clickX < 84) return; // Over left tuning plate

      const tuning = this.tuningMgr.activeTuning;
      const count = tuning.midi.length;
      let bestRow = 0;
      let bestDist = Infinity;
      for (let row = 0; row < count; row++) {
        const sy = (this._getStringRowYPct(row, count) / 100) * rect.height;
        const d = Math.abs(clickY - sy);
        if (d < bestDist) {
          bestDist = d;
          bestRow = row;
        }
      }

      if (bestDist < 28) {
        const midiIdx = count - 1 - bestRow;
        const info = midiToNoteInfo(
          tuning.midi[midiIdx],
          this.tuningMgr.prefs.useFlats,
          this.tuningMgr.prefs.a4
        );
        this.exciteStringRow(bestRow, 1.15);
        if (this.tuningMgr.prefs.toneEnabled) {
          this.synth.pluck(info.frequency, 2.6, 0.88);
        }
      }
    });

    // Open Custom Tunings & Settings Modal from EITHER Gear Button OR Left Silver Tuning Plate
    this.dom.settingsGearBtn.addEventListener('click', () => this.openModal('presets'));
    this.dom.tuningPlateBtn.addEventListener('click', () => this.openModal('presets'));
    this.dom.modalCloseBtn.addEventListener('click', () => this.closeModal());
    this.dom.settingsModal.addEventListener('click', (e) => {
      if (e.target === this.dom.settingsModal) this.closeModal();
    });

    // Keyboard shortcuts (Escape closes modal, Space toggles mic when modal closed)
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !this.dom.settingsModal.classList.contains('hidden')) {
        this.closeModal();
      } else if (
        e.key === ' ' &&
        this.dom.settingsModal.classList.contains('hidden') &&
        document.activeElement?.tagName !== 'INPUT' &&
        document.activeElement?.tagName !== 'BUTTON'
      ) {
        e.preventDefault();
        toggleMic();
      }
    });

    // Modal Tab Switching
    for (const tabBtn of this.dom.modalTabs) {
      tabBtn.addEventListener('click', () => {
        this._switchModalTab(tabBtn.dataset.tab);
      });
    }

    // Presets Tab Actions
    this.dom.newCustomFromCurrentBtn.addEventListener('click', () => {
      this._loadTuningIntoBuilder(this.tuningMgr.activeTuning, true);
      this._switchModalTab('custom');
    });

    this.dom.shareTuningBtn.addEventListener('click', async () => {
      const hash = encodeTuningToHash(this.tuningMgr.activeTuning);
      const url = `${window.location.origin}${window.location.pathname}${hash}`;
      window.history.replaceState(null, '', hash);
      try {
        await navigator.clipboard.writeText(url);
        this.showToast('Custom tuning share link copied to clipboard!');
      } catch (_) {
        this.showToast('Shareable tuning link added to browser URL bar');
      }
    });

    // Custom Tuning Builder Controls
    this.dom.applyShorthandBtn.addEventListener('click', () => this._applyShorthandInput());
    this.dom.customShorthandInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this._applyShorthandInput();
      }
    });

    this.dom.stringCountBtns.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-count]');
      if (!btn) return;
      const newCount = parseInt(btn.dataset.count, 10);
      this._resizeBuilderStrings(newCount);
    });

    this.dom.strumPreviewBtn.addEventListener('click', () => {
      const a4 = this.tuningMgr.prefs.a4;
      const freqs = this.builderMidi.map((m) => midiToNoteInfo(m, false, a4).frequency);
      this.synth.strum(freqs, 70);
    });

    this.dom.saveCustomTuningBtn.addEventListener('click', () => {
      const name = this.dom.customNameInput.value.trim() || 'Custom Tuning';
      const category = this.dom.customCategoryInput.value.trim() || 'Custom Guitar';
      const saved = this.tuningMgr.saveCustomTuning(
        name,
        category,
        this.builderMidi,
        this.builderEditingId
      );
      window.history.replaceState(null, '', encodeTuningToHash(saved));
      this.renderActiveTuning();
      this.closeModal();
      this.showToast(`Activated "${saved.name}" (${formatTuningNotes(saved.midi, this.tuningMgr.prefs.useFlats)})`);
    });

    this.dom.applyTempTuningBtn.addEventListener('click', () => {
      const temp = {
        id: 'temp-session',
        name: this.dom.customNameInput.value.trim() || 'Custom',
        category: this.dom.customCategoryInput.value.trim() || 'Custom Guitar',
        group: 'Session',
        isCustom: false,
        midi: [...this.builderMidi],
      };
      this.tuningMgr.activeTuning = temp;
      this.renderActiveTuning();
      this.closeModal();
      this.showToast(`Using "${temp.name}"`);
    });

    // Calibration Controls
    const setA4 = (val) => {
      const clamped = Math.max(415, Math.min(466, Math.round(val)));
      this.tuningMgr.savePrefs({ a4: clamped });
      this._syncPreferencesUI();
      this.renderActiveTuning();
      this.updateLcdCharacter(this.displayMidi);
    };

    this.dom.a4DecBtn.addEventListener('click', () => setA4(this.tuningMgr.prefs.a4 - 1));
    this.dom.a4IncBtn.addEventListener('click', () => setA4(this.tuningMgr.prefs.a4 + 1));
    this.dom.a4Slider.addEventListener('input', () => setA4(Number(this.dom.a4Slider.value)));
    for (const chip of this.dom.a4Chips) {
      chip.addEventListener('click', () => setA4(Number(chip.dataset.a4)));
    }

    this.dom.accidentalToggle.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-acc]');
      if (!btn) return;
      this.tuningMgr.savePrefs({ useFlats: btn.dataset.acc === 'flat' });
      this._syncPreferencesUI();
      this.renderActiveTuning();
      this.updateLcdCharacter(this.displayMidi);
      this._renderTuningsList();
      this._renderBuilderStrings();
    });

    this.dom.toneEnabledToggle.addEventListener('change', () => {
      this.tuningMgr.savePrefs({ toneEnabled: this.dom.toneEnabledToggle.checked });
    });

    this.dom.gateSlider.addEventListener('input', () => {
      const level = Number(this.dom.gateSlider.value);
      this.tuningMgr.savePrefs({ gateLevel: level });
      this.audioEngine.setGateLevel(level);
      this._syncPreferencesUI();
    });
  }

  _syncAudioStatusUI() {
    const micOn = this.audioEngine.isMicActive;
    const demoOn = this.audioEngine.isDemoActive;

    this.dom.micToggleBtn.classList.toggle('active', micOn);
    this.dom.micBtnLabel.textContent = micOn ? 'Listening' : 'Start Mic';

    this.dom.demoToggleBtn.classList.toggle('active', demoOn);
    this.dom.demoStrip.classList.toggle('hidden', !demoOn);

    this.dom.tapStartPill.classList.toggle('hidden-pill', micOn || demoOn);
  }

  _animateDemoPegToZero() {
    this._cancelDemoSweep();
    const startVal = parseFloat(this.dom.demoDetuneSlider.value);
    const startTime = performance.now();
    const duration = 1250;

    const step = (now) => {
      const t = Math.min(1, (now - startTime) / duration);
      // Smooth ease-in-out cubic like turning a guitar tuning peg by hand
      const ease = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      const cur = startVal * (1 - ease);
      this.dom.demoDetuneSlider.value = cur.toFixed(2);
      const sign = cur > 0.05 ? '+' : '';
      this.dom.demoDetuneVal.textContent = `${sign}${cur.toFixed(1)}¢`;
      this.audioEngine.updateDemoPitch(null, cur);

      if (t < 1 && this.audioEngine.isDemoActive) {
        this.demoSweepAnim = requestAnimationFrame(step);
      } else {
        this.demoSweepAnim = null;
      }
    };
    this.demoSweepAnim = requestAnimationFrame(step);
  }

  _cancelDemoSweep() {
    if (this.demoSweepAnim) {
      cancelAnimationFrame(this.demoSweepAnim);
      this.demoSweepAnim = null;
    }
  }

  _syncPreferencesUI() {
    const { a4, useFlats, toneEnabled, gateLevel } = this.tuningMgr.prefs;
    this.dom.a4ValDisplay.textContent = `${a4} Hz`;
    this.dom.a4Slider.value = String(a4);
    for (const chip of this.dom.a4Chips) {
      chip.classList.toggle('active', Number(chip.dataset.a4) === a4);
    }

    for (const btn of this.dom.accidentalToggle.querySelectorAll('button')) {
      btn.classList.toggle(
        'active',
        (btn.dataset.acc === 'flat') === Boolean(useFlats)
      );
    }

    this.dom.toneEnabledToggle.checked = Boolean(toneEnabled);
    this.dom.gateSlider.value = String(gateLevel);
    const gateNames = ['Ultra Sensitive', 'Normal', 'Medium', 'High', 'Max (Noisy Room)'];
    this.dom.gateValDisplay.textContent = gateNames[gateLevel - 1] || 'Normal';
  }

  /* ========================================================================
     MODAL & CUSTOM TUNING BUILDER METHODS
     ======================================================================== */

  openModal(tabName = 'presets') {
    this._renderTuningsList();
    if (tabName === 'custom' && !this.builderEditingId) {
      this._loadTuningIntoBuilder(this.tuningMgr.activeTuning, true);
    } else {
      this._renderBuilderStrings();
    }
    this._switchModalTab(tabName);
    this.dom.settingsModal.classList.remove('hidden');
  }

  closeModal() {
    this.dom.settingsModal.classList.add('hidden');
  }

  _switchModalTab(tabName) {
    for (const tabBtn of this.dom.modalTabs) {
      const isMatch = tabBtn.dataset.tab === tabName;
      tabBtn.classList.toggle('active', isMatch);
      tabBtn.setAttribute('aria-selected', String(isMatch));
    }
    for (const [key, pane] of Object.entries(this.dom.tabPanes)) {
      const isMatch = key === tabName;
      pane.classList.toggle('hidden', !isMatch);
      pane.classList.toggle('active', isMatch);
    }
  }

  _renderTuningsList() {
    const container = this.dom.tuningsListContainer;
    container.innerHTML = '';
    const all = this.tuningMgr.getAllTunings();
    const activeId = this.tuningMgr.activeTuning?.id;
    const useFlats = this.tuningMgr.prefs.useFlats;

    // Group tunings cleanly
    const groups = new Map();
    for (const t of all) {
      const gName = t.isCustom ? 'My Custom Tunings' : t.group || 'Presets';
      if (!groups.has(gName)) groups.set(gName, []);
      groups.get(gName).push(t);
    }

    for (const [groupName, list] of groups.entries()) {
      const heading = document.createElement('div');
      heading.className = 'tunings-group-heading';
      heading.textContent = groupName;
      container.appendChild(heading);

      for (const tuning of list) {
        const card = document.createElement('div');
        card.className = 'tuning-card' + (tuning.id === activeId ? ' active' : '');

        const infoDiv = document.createElement('div');
        infoDiv.className = 'tuning-card-info';
        infoDiv.innerHTML = `
          <div class="tuning-card-title">${this._escapeHtml(tuning.name)}</div>
          <div class="tuning-card-notes">${formatTuningNotes(tuning.midi, useFlats)}</div>
        `;

        const actionsDiv = document.createElement('div');
        actionsDiv.className = 'tuning-card-actions';

        const previewBtn = document.createElement('button');
        previewBtn.type = 'button';
        previewBtn.className = 'card-icon-btn';
        previewBtn.title = 'Strum tuning preview';
        previewBtn.textContent = '♪';
        previewBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const freqs = tuning.midi.map((m) =>
            midiToNoteInfo(m, false, this.tuningMgr.prefs.a4).frequency
          );
          this.synth.strum(freqs, 65);
        });
        actionsDiv.appendChild(previewBtn);

        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'card-icon-btn';
        editBtn.textContent = tuning.isCustom ? 'Edit' : 'Clone';
        editBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this._loadTuningIntoBuilder(tuning, !tuning.isCustom);
          this._switchModalTab('custom');
        });
        actionsDiv.appendChild(editBtn);

        if (tuning.isCustom) {
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'card-icon-btn danger';
          delBtn.title = 'Delete custom tuning';
          delBtn.textContent = '✕';
          delBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.tuningMgr.deleteCustomTuning(tuning.id);
            this.renderActiveTuning();
            this._renderTuningsList();
            this.showToast(`Deleted "${tuning.name}"`);
          });
          actionsDiv.appendChild(delBtn);
        }

        card.appendChild(infoDiv);
        card.appendChild(actionsDiv);

        card.addEventListener('click', () => {
          this.tuningMgr.setActiveTuning(tuning);
          this.renderActiveTuning();
          this.closeModal();
          this.showToast(`Tuning: ${tuning.name}`);
        });

        container.appendChild(card);
      }
    }
  }

  _loadTuningIntoBuilder(tuning, asNewCopy = true) {
    this.builderMidi = [...tuning.midi];
    this.builderEditingId = asNewCopy ? null : tuning.id;
    this.dom.customNameInput.value = asNewCopy
      ? tuning.isCustom
        ? `${tuning.name} Copy`
        : `${tuning.name} Custom`
      : tuning.name;
    this.dom.customCategoryInput.value = tuning.isCustom
      ? tuning.category
      : 'Custom Guitar';
    this.dom.customShorthandInput.value = tuning.midi
      .map((m) => midiToNoteInfo(m, this.tuningMgr.prefs.useFlats).name)
      .join(' ');
    this.dom.customBuilderError.classList.add('hidden');
    this._renderBuilderStrings();
  }

  _applyShorthandInput() {
    try {
      const parsed = parseTuningShorthand(this.dom.customShorthandInput.value);
      this.builderMidi = parsed;
      this.dom.customBuilderError.classList.add('hidden');
      this._renderBuilderStrings();
      this.showToast(
        `Applied ${formatTuningNotes(parsed, this.tuningMgr.prefs.useFlats)}`
      );
    } catch (err) {
      this.dom.customBuilderError.textContent = err.message;
      this.dom.customBuilderError.classList.remove('hidden');
    }
  }

  _resizeBuilderStrings(newCount) {
    const cur = this.builderMidi;
    if (newCount === cur.length) return;
    if (newCount < cur.length) {
      this.builderMidi = cur.slice(cur.length - newCount);
    } else {
      // Prepend natural lower 4ths (5 semitones down) like 7-string B1 / 8-string F#1
      const added = [...cur];
      while (added.length < newCount) {
        added.unshift(Math.max(21, added[0] - 5));
      }
      this.builderMidi = added;
    }
    this._syncShorthandFromBuilder();
    this._renderBuilderStrings();
  }

  _syncShorthandFromBuilder() {
    this.dom.customShorthandInput.value = this.builderMidi
      .map((m) => midiToNoteInfo(m, this.tuningMgr.prefs.useFlats).name)
      .join(' ');
  }

  _renderBuilderStrings() {
    const count = this.builderMidi.length;
    for (const btn of this.dom.stringCountBtns.querySelectorAll('button')) {
      btn.classList.toggle('active', Number(btn.dataset.count) === count);
    }

    const editor = this.dom.customStringsEditor;
    editor.innerHTML = '';
    const useFlats = this.tuningMgr.prefs.useFlats;
    const noteList = useFlats ? NOTE_NAMES_FLAT : NOTE_NAMES_SHARP;
    const a4 = this.tuningMgr.prefs.a4;

    // Display top-to-bottom from String 1 (High) down to String N (Low), matching the fretboard!
    for (let row = 0; row < count; row++) {
      const midiIdx = count - 1 - row;
      const stringNum = row + 1;
      const midiVal = this.builderMidi[midiIdx];
      const info = midiToNoteInfo(midiVal, useFlats, a4);

      const rowEl = document.createElement('div');
      rowEl.className = 'string-edit-row';

      const tag = document.createElement('span');
      tag.className = 'string-num-tag';
      tag.textContent =
        row === 0
          ? `String 1 (High)`
          : row === count - 1
          ? `String ${stringNum} (Low)`
          : `String ${stringNum}`;

      const controls = document.createElement('div');
      controls.className = 'string-pitch-controls';

      const decBtn = document.createElement('button');
      decBtn.type = 'button';
      decBtn.className = 'step-btn';
      decBtn.textContent = '−';
      decBtn.title = 'Down 1 semitone';

      const noteSel = document.createElement('select');
      noteSel.className = 'pitch-select';
      noteList.forEach((nName, pc) => {
        const opt = document.createElement('option');
        opt.value = String(pc);
        opt.textContent = nName.replace('#', '♯').replace('b', '♭');
        if (pc === info.pitchClass) opt.selected = true;
        noteSel.appendChild(opt);
      });

      const octSel = document.createElement('select');
      octSel.className = 'pitch-select';
      for (let oct = 0; oct <= 6; oct++) {
        const opt = document.createElement('option');
        opt.value = String(oct);
        opt.textContent = String(oct);
        if (oct === info.octave) opt.selected = true;
        octSel.appendChild(opt);
      }

      const incBtn = document.createElement('button');
      incBtn.type = 'button';
      incBtn.className = 'step-btn';
      incBtn.textContent = '+';
      incBtn.title = 'Up 1 semitone';

      controls.append(decBtn, noteSel, octSel, incBtn);

      const hzTag = document.createElement('span');
      hzTag.className = 'string-hz-tag';
      hzTag.textContent = `${info.frequency.toFixed(1)} Hz`;

      const playBtn = document.createElement('button');
      playBtn.type = 'button';
      playBtn.className = 'play-string-btn';
      playBtn.title = 'Preview string pitch';
      playBtn.textContent = '♪';

      const updateMidi = (newMidi) => {
        const clamped = Math.max(21, Math.min(96, newMidi));
        this.builderMidi[midiIdx] = clamped;
        this._syncShorthandFromBuilder();
        this._renderBuilderStrings();
        const updated = midiToNoteInfo(clamped, useFlats, a4);
        if (this.tuningMgr.prefs.toneEnabled) {
          this.synth.pluck(updated.frequency, 1.8, 0.72);
        }
      };

      decBtn.addEventListener('click', () => updateMidi(midiVal - 1));
      incBtn.addEventListener('click', () => updateMidi(midiVal + 1));
      noteSel.addEventListener('change', () => {
        updateMidi(noteComponentsToMidi(Number(noteSel.value), Number(octSel.value)));
      });
      octSel.addEventListener('change', () => {
        updateMidi(noteComponentsToMidi(Number(noteSel.value), Number(octSel.value)));
      });
      playBtn.addEventListener('click', () => {
        this.synth.pluck(info.frequency, 2.2, 0.8);
      });

      rowEl.append(tag, controls, hzTag, playBtn);
      editor.appendChild(rowEl);
    }
  }

  showToast(message) {
    const el = this.dom.toastBanner;
    el.textContent = message;
    el.classList.remove('hidden');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      el.classList.add('hidden');
    }, 2800);
  }

  _escapeHtml(str) {
    return String(str).replace(/[&<>"']/g, (ch) => {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.proGuitarTuner = new ProGuitarTunerApp();
});
