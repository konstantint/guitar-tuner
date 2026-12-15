/**
 * Guitar Tunings Library, Custom Tuning Parser, Persistence & URL Sharing
 */

export const NOTE_NAMES_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const NOTE_NAMES_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

const PITCH_CLASS_MAP = {
  C: 0,
  'B#': 0,
  'C#': 1,
  DB: 1,
  D: 2,
  'D#': 3,
  EB: 3,
  E: 4,
  FB: 4,
  F: 5,
  'E#': 5,
  'F#': 6,
  GB: 6,
  G: 7,
  'G#': 8,
  AB: 8,
  A: 9,
  'A#': 10,
  BB: 10,
  B: 11,
  CB: 11,
};

const STORAGE_KEY_CUSTOM = 'pgt_custom_tunings_v1';
const STORAGE_KEY_ACTIVE = 'pgt_active_tuning_id_v1';
const STORAGE_KEY_PREFS = 'pgt_preferences_v1';

/**
 * Built-in presets ordered low-to-high (string N down to string 1).
 * Note: On the horizontal fretboard UI (matching reference.png), strings render
 * top-to-bottom from highest string (1st string E4) down to lowest string (6th string E2).
 */
export const BUILTIN_TUNINGS = [
  {
    id: 'standard',
    name: 'Standard',
    category: 'Standard Guitar',
    group: '6-String Guitar',
    midi: [40, 45, 50, 55, 59, 64], // E2 A2 D3 G3 B3 E4
  },
  {
    id: 'drop-d',
    name: 'Drop D',
    category: 'Drop Tuning',
    group: '6-String Guitar',
    midi: [38, 45, 50, 55, 59, 64], // D2 A2 D3 G3 B3 E4
  },
  {
    id: 'half-step-down',
    name: 'Eb Standard',
    category: 'Half-Step Down',
    group: '6-String Guitar',
    midi: [39, 44, 49, 54, 58, 63], // D#2 G#2 C#3 F#3 A#3 D#4
  },
  {
    id: 'd-standard',
    name: 'D Standard',
    category: 'Full-Step Down',
    group: '6-String Guitar',
    midi: [38, 43, 48, 53, 57, 62], // D2 G2 C3 F3 A3 D4
  },
  {
    id: 'drop-c',
    name: 'Drop C',
    category: 'Heavy Drop',
    group: '6-String Guitar',
    midi: [36, 43, 48, 53, 57, 62], // C2 G2 C3 F3 A3 D4
  },
  {
    id: 'dadgad',
    name: 'DADGAD',
    category: 'Celtic / Modal',
    group: 'Open & Alternate',
    midi: [38, 45, 50, 55, 57, 62], // D2 A2 D3 G3 A3 D4
  },
  {
    id: 'open-g',
    name: 'Open G',
    category: 'Open Tuning',
    group: 'Open & Alternate',
    midi: [38, 43, 50, 55, 59, 62], // D2 G2 D3 G3 B3 D4
  },
  {
    id: 'open-d',
    name: 'Open D',
    category: 'Open Tuning',
    group: 'Open & Alternate',
    midi: [38, 45, 50, 54, 57, 62], // D2 A2 D3 F#3 A3 D4
  },
  {
    id: 'open-e',
    name: 'Open E',
    category: 'Open Tuning',
    group: 'Open & Alternate',
    midi: [40, 47, 52, 56, 59, 64], // E2 B2 E3 G#3 B3 E4
  },
  {
    id: 'facgce',
    name: 'FACGCE',
    category: 'Midwest / Math',
    group: 'Open & Alternate',
    midi: [41, 45, 48, 55, 60, 64], // F2 A2 C3 G3 C4 E4
  },
  {
    id: '7-string-std',
    name: '7-String Std',
    category: 'Extended Range',
    group: 'Bass, 7-String & Ukulele',
    midi: [35, 40, 45, 50, 55, 59, 64], // B1 E2 A2 D3 G3 B3 E4
  },
  {
    id: 'bass-4-std',
    name: 'Bass Standard',
    category: '4-String Bass',
    group: 'Bass, 7-String & Ukulele',
    midi: [28, 33, 38, 43], // E1 A1 D2 G2
  },
  {
    id: 'ukulele-std',
    name: 'Ukulele GCEA',
    category: 'Soprano / Tenor',
    group: 'Bass, 7-String & Ukulele',
    midi: [67, 60, 64, 69], // G4 C4 E4 A4 (re-entrant G4)
  },
];

/**
 * Convert MIDI integer (e.g. 45 = A2) to structured note metadata.
 */
export function midiToNoteInfo(midiInt, useFlats = false, a4 = 440) {
  const rounded = Math.round(midiInt);
  const pc = ((rounded % 12) + 12) % 12;
  const octave = Math.floor(rounded / 12) - 1;
  const fullName = useFlats ? NOTE_NAMES_FLAT[pc] : NOTE_NAMES_SHARP[pc];
  const letter = fullName[0];
  const accidental = fullName.length > 1 ? fullName[1] : '';
  const frequency = a4 * Math.pow(2, (rounded - 69) / 12);

  return {
    midi: rounded,
    pitchClass: pc,
    octave,
    letter,
    accidental, // '#', 'b', or ''
    displayAccidental: accidental === '#' ? '♯' : accidental === 'b' ? '♭' : '',
    name: `${fullName}${octave}`,
    shortName: fullName,
    frequency,
  };
}

export function noteComponentsToMidi(pitchClass, octave) {
  return (octave + 1) * 12 + pitchClass;
}

/**
 * Format an array of MIDI notes into readable string e.g. "E2  A2  D3  G3  B3  E4"
 */
export function formatTuningNotes(midiArray, useFlats = false) {
  return midiArray.map((m) => midiToNoteInfo(m, useFlats).name).join('  ');
}

/**
 * Parse user shorthand tuning notation such as:
 * - "D2 A2 D3 F#3 A3 D4"
 * - "Eb2, Ab2, Db3, Gb3, Bb3, Eb4"
 * - "DADGAD" or "FACGCE" or "BF#BEG#C#"
 * Returns array of MIDI note numbers [low .. high] or throws descriptive Error.
 */
export function parseTuningShorthand(input) {
  const trimmed = (input || '').trim().replace(/♯/g, '#').replace(/♭/g, 'b');
  if (!trimmed) {
    throw new Error('Enter between 4 and 8 notes (e.g. "D2 A2 D3 F#3 A3 D4" or "DADGAD").');
  }

  let rawTokens = [];
  if (/[\s,;\-/]+/.test(trimmed)) {
    rawTokens = trimmed.split(/[\s,;\-/]+/).filter(Boolean);
  } else {
    // Compact notation without spaces, e.g. "DADGAD" or "BF#BEG#C#" or "D2A2D3G3A3D4"
    const matches = trimmed.match(/[A-Ga-g][#b]?(-?\d)?/g);
    if (!matches || matches.join('').length !== trimmed.length) {
      throw new Error(`Could not parse "${trimmed}". Use notes A–G with optional #/b and octave.`);
    }
    rawTokens = matches;
  }

  if (rawTokens.length < 4 || rawTokens.length > 8) {
    throw new Error(`Tunings must have 4 to 8 strings (found ${rawTokens.length}).`);
  }

  const parsed = rawTokens.map((tok) => {
    const m = /^([A-Ga-g])([#b]?)(-?\d)?$/.exec(tok);
    if (!m) {
      throw new Error(`Invalid note "${tok}". Example valid notes: E2, F#3, Bb2.`);
    }
    const key = (m[1].toUpperCase() + (m[2] ? m[2].toUpperCase() : ''));
    const pc = PITCH_CLASS_MAP[key];
    if (pc === undefined) {
      throw new Error(`Unrecognized pitch "${tok}".`);
    }
    const explicitOctave = m[3] !== undefined ? parseInt(m[3], 10) : null;
    return { pc, explicitOctave };
  });

  // Resolve octaves (infer smooth ascending guitar octaves when omitted)
  const midiResult = [];
  for (let i = 0; i < parsed.length; i++) {
    const { pc, explicitOctave } = parsed[i];
    if (explicitOctave !== null) {
      const midi = noteComponentsToMidi(pc, explicitOctave);
      if (midi < 21 || midi > 96) {
        throw new Error(`Note octave out of playable range (A0–C7).`);
      }
      midiResult.push(midi);
    } else if (i === 0) {
      // Smart starting octave for lowest string
      let startOct = 2;
      if (parsed.length >= 7 || pc >= 9) {
        // Starting on A, A#, B on 6/7/8 string -> A1/B1 baritone/7-string range
        startOct = pc >= 9 ? 1 : 2;
      } else if (parsed.length === 4 && pc <= 7) {
        // 4-string starting on E/D/C -> bass octave 1
        startOct = 1;
      }
      midiResult.push(noteComponentsToMidi(pc, startOct));
    } else {
      const prevMidi = midiResult[i - 1];
      let oct = Math.floor(prevMidi / 12) - 1;
      let candidate = noteComponentsToMidi(pc, oct);
      while (candidate <= prevMidi) {
        oct++;
        candidate = noteComponentsToMidi(pc, oct);
      }
      midiResult.push(candidate);
    }
  }

  return midiResult;
}

/**
 * Encode / decode shareable URL hash for custom tunings (#tuning=Name|Category|40,45,50,55,59,64)
 */
export function encodeTuningToHash(tuning) {
  const safeName = encodeURIComponent(tuning.name || 'Custom');
  const safeCat = encodeURIComponent(tuning.category || 'Custom Guitar');
  const notes = tuning.midi.map((m) => midiToNoteInfo(m, false).name).join(',');
  return `#tuning=${safeName}|${safeCat}|${encodeURIComponent(notes)}`;
}

export function decodeTuningFromHash(hashStr) {
  if (!hashStr || !hashStr.startsWith('#tuning=')) return null;
  try {
    const raw = hashStr.slice('#tuning='.length);
    const parts = raw.split('|');
    if (parts.length < 2) return null;
    const name = decodeURIComponent(parts[0]).slice(0, 28) || 'Shared Tuning';
    const category = parts.length >= 3 ? decodeURIComponent(parts[1]).slice(0, 28) : 'Shared Guitar';
    const notesPart = decodeURIComponent(parts[parts.length - 1]);
    const midi = parseTuningShorthand(notesPart.replace(/,/g, ' '));
    return {
      id: `shared-${midi.join('-')}`,
      name,
      category,
      group: 'Custom Tunings',
      isCustom: true,
      midi,
    };
  } catch (_) {
    return null;
  }
}

export class TuningManager {
  constructor() {
    this.customTunings = this._loadCustomTunings();
    this.prefs = this._loadPrefs();

    // Check URL hash first for shared custom tuning
    const shared = decodeTuningFromHash(window.location.hash);
    if (shared) {
      const existing = this.getAllTunings().find(
        (t) => t.name === shared.name && t.midi.join(',') === shared.midi.join(',')
      );
      if (existing) {
        this.activeTuning = existing;
      } else {
        this.activeTuning = this.saveCustomTuning(shared.name, shared.category, shared.midi);
      }
    } else {
      const savedId = this._safeGetStorage(STORAGE_KEY_ACTIVE);
      this.activeTuning =
        this.getAllTunings().find((t) => t.id === savedId) || BUILTIN_TUNINGS[0];
    }
  }

  _safeGetStorage(key) {
    try {
      return window.localStorage.getItem(key);
    } catch (_) {
      return null;
    }
  }

  _safeSetStorage(key, val) {
    try {
      window.localStorage.setItem(key, val);
    } catch (_) {}
  }

  _loadCustomTunings() {
    try {
      const raw = this._safeGetStorage(STORAGE_KEY_CUSTOM);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (t) =>
          t &&
          typeof t.id === 'string' &&
          typeof t.name === 'string' &&
          Array.isArray(t.midi) &&
          t.midi.length >= 4 &&
          t.midi.length <= 8
      );
    } catch (_) {
      return [];
    }
  }

  _persistCustomTunings() {
    this._safeSetStorage(STORAGE_KEY_CUSTOM, JSON.stringify(this.customTunings));
  }

  _loadPrefs() {
    const defaults = {
      a4: 440,
      useFlats: false,
      toneEnabled: true,
      gateLevel: 2,
    };
    try {
      const raw = this._safeGetStorage(STORAGE_KEY_PREFS);
      if (!raw) return defaults;
      return { ...defaults, ...JSON.parse(raw) };
    } catch (_) {
      return defaults;
    }
  }

  savePrefs(partial) {
    this.prefs = { ...this.prefs, ...partial };
    this._safeSetStorage(STORAGE_KEY_PREFS, JSON.stringify(this.prefs));
  }

  getAllTunings() {
    return [...this.customTunings, ...BUILTIN_TUNINGS];
  }

  setActiveTuning(tuningOrId) {
    const found =
      typeof tuningOrId === 'string'
        ? this.getAllTunings().find((t) => t.id === tuningOrId)
        : tuningOrId;
    if (found) {
      this.activeTuning = found;
      this._safeSetStorage(STORAGE_KEY_ACTIVE, found.id);
    }
    return this.activeTuning;
  }

  saveCustomTuning(name, category, midiArray, existingId = null) {
    const cleanName = (name || '').trim().slice(0, 26) || 'Custom Tuning';
    const cleanCat = (category || '').trim().slice(0, 26) || 'Custom Guitar';
    const midi = midiArray.map((m) => Math.max(21, Math.min(96, Math.round(m))));

    let target = existingId
      ? this.customTunings.find((t) => t.id === existingId)
      : null;

    if (target) {
      target.name = cleanName;
      target.category = cleanCat;
      target.midi = midi;
    } else {
      target = {
        id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: cleanName,
        category: cleanCat,
        group: 'My Custom Tunings',
        isCustom: true,
        midi,
      };
      this.customTunings.unshift(target);
    }

    this._persistCustomTunings();
    this.setActiveTuning(target);
    return target;
  }

  deleteCustomTuning(id) {
    this.customTunings = this.customTunings.filter((t) => t.id !== id);
    this._persistCustomTunings();
    if (this.activeTuning && this.activeTuning.id === id) {
      this.setActiveTuning(BUILTIN_TUNINGS[0]);
    }
  }
}
