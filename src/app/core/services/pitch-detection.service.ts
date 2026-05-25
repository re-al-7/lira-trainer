import { Injectable, signal } from '@angular/core';
import { AudioService } from './audio.service';
import { DetectedNote, Note, ALL_NOTES_NAMES_ES, ALL_NOTES_NAMES_EN } from '../models/note.model';

/** Forma del JSON en assets/config/lyre-keys.json */
interface LyreKeyConfig {
  key: number;
  name: string;
  nameEn: string;
  octave: number;
  midi: number;
  frequency: number;
  accidental: null | 'sharp' | 'flat';
  rangeMin: number;
  rangeMax: number;
  enabled: boolean;
  comment?: string;
}

interface LyreConfig {
  name: string;
  description: string;
  tuning: number;
  version: string;
  keys: LyreKeyConfig[];
}

/**
 * PitchDetectionService
 * Usa el algoritmo McLeod Pitch Method (MPM) para detectar la frecuencia
 * fundamental del audio capturado por AudioService.
 *
 * La clasificación de frecuencia → nota se realiza contra el mapa de rangos
 * definido en assets/config/lyre-keys.json. Edita ese archivo para ajustar
 * las ventanas de detección de cada tecla sin tocar código TypeScript.
 */
@Injectable({ providedIn: 'root' })
export class PitchDetectionService {

  // ── Estado público ────────────────────────────────────────────
  readonly detectedNote = signal<DetectedNote | null>(null);
  readonly isDetecting = signal(false);

  /** Umbral mínimo de claridad para considerar válida la detección */
  readonly clarityThreshold = signal(0.85);

  /** Buffer de suavizado: evita flickering mostrando la nota más frecuente */
  private smoothingBuffer: string[] = [];
  private readonly SMOOTHING_SIZE = 5;

  /** Persistencia de nota: mantiene la nota visible por más tiempo */
  private lastNote: DetectedNote | null = null;
  private noteHoldTimeout: ReturnType<typeof setTimeout> | null = null;
  private readonly NOTE_HOLD_DURATION_MS = 700;

  // ── Internos ──────────────────────────────────────────────────
  private pitchyModule: any = null;
  private pitchDetector: any = null;
  private intervalId: ReturnType<typeof setInterval> | null = null;

  /** Teclas activas cargadas desde lyre-keys.json, ordenadas por rangeMin */
  private lyreKeys: LyreKeyConfig[] = [];

  /** Límites del rango válido, derivados del JSON (primer y último rangeMin/Max) */
  private freqMin = 480;
  private freqMax = 2320;

  constructor(private audioService: AudioService) {
    this._loadLyreConfig();
  }

  // ── API Pública ───────────────────────────────────────────────

  async startDetection(): Promise<void> {
    if (this.isDetecting()) return;

    if (!this.pitchyModule) {
      try {
        this.pitchyModule = await import('pitchy');
      } catch {
        console.error('[PitchDetection] No se pudo cargar Pitchy. Ejecuta: npm install pitchy');
        return;
      }
    }

    this.isDetecting.set(true);
    this.smoothingBuffer = [];

    this.pitchDetector = this.pitchyModule.PitchDetector.forFloat32Array(
      this.audioService.pcmBuffer.length
    );

    this.intervalId = setInterval(() => this._detect(), 60);
  }

  stopDetection(): void {
    if (this.intervalId !== null) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    if (this.noteHoldTimeout !== null) {
      clearTimeout(this.noteHoldTimeout);
      this.noteHoldTimeout = null;
    }
    this.isDetecting.set(false);
    this.detectedNote.set(null);
    this.lastNote = null;
    this.smoothingBuffer = [];
    this.pitchDetector = null;
  }

  // ── Internos ──────────────────────────────────────────────────

  /** Carga lyre-keys.json y construye la tabla de rangos */
  private _loadLyreConfig(): void {
    fetch('assets/config/lyre-keys.json')
      .then(r => r.json())
      .then((config: LyreConfig) => {
        this.lyreKeys = config.keys
          .filter(k => k.enabled)
          .sort((a, b) => a.rangeMin - b.rangeMin);

        if (this.lyreKeys.length > 0) {
          this.freqMin = this.lyreKeys[0].rangeMin;
          this.freqMax = this.lyreKeys[this.lyreKeys.length - 1].rangeMax;
        }

        console.log(
          `[PitchDetection] Config cargada: "${config.name}" — ` +
          `${this.lyreKeys.length} teclas activas ` +
          `(${this.freqMin.toFixed(0)}–${this.freqMax.toFixed(0)} Hz)`
        );
      })
      .catch(() => {
        console.warn('[PitchDetection] No se pudo cargar lyre-keys.json. Usando cálculo MIDI.');
      });
  }

  private _detect(): void {
    if (!this.audioService.isListening() || !this.pitchDetector) return;

    const buffer = this.audioService.pcmBuffer;
    const sampleRate = this.audioService.sampleRate;

    try {
      const [rawFrequency, clarity] = this.pitchDetector.findPitch(buffer, sampleRate);

      // ── DEBUG ──────────────────────────────────────────────────
      // Loguea TODA frecuencia con claridad mínima (0.5), incluso las
      // que quedan fuera del rango de la lira, para ayudar a calibrar.
      if (clarity >= 0.5) {
        const inRange = rawFrequency >= this.freqMin && rawFrequency <= this.freqMax;
        const corrected = inRange ? this._correctOctaveError(rawFrequency) : rawFrequency;
        const matchedKey = this.lyreKeys.find(k => corrected >= k.rangeMin && corrected < k.rangeMax);
        console.log(
          `[DEBUG] raw=${rawFrequency.toFixed(2)} Hz` +
          (corrected !== rawFrequency ? ` → corr=${corrected.toFixed(2)} Hz` : '') +
          ` | clarity=${clarity.toFixed(3)}` +
          (inRange
            ? ` | ${matchedKey ? `✅ ${matchedKey.name}${matchedKey.octave} (key ${matchedKey.key})` : '⚠️ sin tecla'}`
            : ` | 🚫 fuera de rango (${this.freqMin.toFixed(0)}–${this.freqMax.toFixed(0)} Hz)`)
        );
      }
      // ── FIN DEBUG ──────────────────────────────────────────────

      if (clarity < this.clarityThreshold() || rawFrequency < this.freqMin || rawFrequency > this.freqMax) {
        if (this.smoothingBuffer.length > 0) this.smoothingBuffer.shift();
        if (this.smoothingBuffer.length === 0 && !this.lastNote) this.detectedNote.set(null);
        return;
      }

      const frequency = this._correctOctaveError(rawFrequency);
      const note = this._frequencyToNote(frequency);
      const cents = this._getCents(frequency, note.frequency);

      const noteKey = `${note.name}${note.octave}`;
      this.smoothingBuffer.push(noteKey);
      if (this.smoothingBuffer.length > this.SMOOTHING_SIZE) this.smoothingBuffer.shift();

      const dominantKey = this._mostFrequent(this.smoothingBuffer);
      if (dominantKey !== noteKey) return;

      const detectedNote: DetectedNote = {
        note,
        detectedFrequency: frequency,
        cents,
        clarity,
        timestamp: Date.now()
      };

      this.lastNote = detectedNote;
      this.detectedNote.set(detectedNote);

      if (this.noteHoldTimeout !== null) clearTimeout(this.noteHoldTimeout);

      this.noteHoldTimeout = setTimeout(() => {
        if (this.lastNote === detectedNote) {
          this.detectedNote.set(null);
          this.lastNote = null;
        }
      }, this.NOTE_HOLD_DURATION_MS);

    } catch {
      // Silenciar errores de buffer — ocurren normalmente al inicio
    }
  }

  /**
   * Convierte frecuencia Hz a Note usando el mapa de rangos del JSON.
   * Si ninguna tecla coincide (config no cargada o fuera de rango),
   * cae al cálculo MIDI estándar como respaldo.
   */
  private _frequencyToNote(frequency: number): Note {
    if (this.lyreKeys.length > 0) {
      const key = this.lyreKeys.find(k => frequency >= k.rangeMin && frequency < k.rangeMax);
      if (key) {
        return {
          name: key.name,
          nameEn: key.nameEn,
          octave: key.octave,
          frequency: key.frequency,
          midi: key.midi,
          accidental: key.accidental
        };
      }
    }

    // Fallback: cálculo MIDI estándar
    const midi = Math.round(69 + 12 * Math.log2(frequency / 440));
    const octave = Math.floor(midi / 12) - 1;
    const noteIndex = midi % 12;
    return {
      name: ALL_NOTES_NAMES_ES[noteIndex],
      nameEn: ALL_NOTES_NAMES_EN[noteIndex],
      octave,
      frequency: 440 * Math.pow(2, (midi - 69) / 12),
      midi,
      accidental: ALL_NOTES_NAMES_ES[noteIndex].includes('#') ? 'sharp' : null
    };
  }

  /**
   * Corrige errores de octava comunes en liras de barra metálica.
   * Si Pitchy detecta el 2° armónico (~2× fundamental) y la mitad cae
   * en el rango bajo válido, se prefiere el fundamental.
   */
  private _correctOctaveError(frequency: number): number {
    const half = frequency / 2;
    if (half >= this.freqMin && half <= 650) {
      const midiOrig = 69 + 12 * Math.log2(frequency / 440);
      const midiHalf = 69 + 12 * Math.log2(half / 440);
      const centsOrig = Math.abs((midiOrig - Math.round(midiOrig)) * 100);
      const centsHalf = Math.abs((midiHalf - Math.round(midiHalf)) * 100);
      if (centsHalf <= centsOrig + 15) return half;
    }
    return frequency;
  }

  private _getCents(detectedFreq: number, idealFreq: number): number {
    return Math.round(1200 * Math.log2(detectedFreq / idealFreq));
  }

  private _mostFrequent(arr: string[]): string {
    const counts: Record<string, number> = {};
    let max = 0;
    let result = arr[0];
    for (const item of arr) {
      counts[item] = (counts[item] ?? 0) + 1;
      if (counts[item] > max) { max = counts[item]; result = item; }
    }
    return result;
  }
}
