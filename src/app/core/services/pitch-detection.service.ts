import { Injectable, NgZone, signal } from '@angular/core';
import { Subject } from 'rxjs';
import { AudioService } from './audio.service';
import { Strike, StrikeDetector } from '../audio/strike-detector';
import { DetectedNote, LYRE_NOTES, Note, noteFromMidi } from '../models/note.model';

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

/** Tiempo mínimo que una nota permanece en pantalla, aunque se apague antes */
const NOTE_HOLD_MS = 700;
/** Cada cuánto se refina la afinación de la nota que resuena */
const SUSTAIN_INTERVAL_MS = 100;

/**
 * PitchDetectionService
 * Convierte el audio de AudioService en golpes sobre teclas de la lira.
 *
 * - `strikes$` emite una vez por golpe: es lo que debe usar la práctica.
 * - `detectedNote` es la última nota mientras resuena: sirve para mostrarla.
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

  private readonly _strikes = new Subject<DetectedNote>();
  readonly strikes$ = this._strikes.asObservable();

  // ── Internos ──────────────────────────────────────────────────
  private detector: StrikeDetector | null = null;
  private lastSustainCheck = 0;

  /** Teclas activas cargadas desde lyre-keys.json, ordenadas por rangeMin */
  private lyreKeys: LyreKeyConfig[] = [];
  private readonly configLoaded: Promise<void>;

  constructor(private audioService: AudioService, private zone: NgZone) {
    this.configLoaded = this._loadLyreConfig();
  }

  // ── API Pública ───────────────────────────────────────────────

  async startDetection(): Promise<void> {
    if (this.isDetecting()) return;
    this.isDetecting.set(true);

    await this.configLoaded;
    // Se pudo detener mientras cargaba la configuración
    if (!this.isDetecting()) return;

    const quarterTone = Math.pow(2, 1 / 24);
    this.detector = new StrikeDetector({
      sampleRate: this.audioService.sampleRate,
      freqMin: this.lyreKeys[0]?.rangeMin ?? LYRE_NOTES[0].frequency / quarterTone,
      freqMax: this.lyreKeys[this.lyreKeys.length - 1]?.rangeMax
        ?? LYRE_NOTES[LYRE_NOTES.length - 1].frequency * quarterTone,
    });
    this.audioService.onSamples = samples => this._process(samples);
  }

  stopDetection(): void {
    this.audioService.onSamples = null;
    this.detector = null;
    this.isDetecting.set(false);
    this.detectedNote.set(null);
  }

  // ── Internos ──────────────────────────────────────────────────

  /** Carga lyre-keys.json y construye la tabla de rangos */
  private async _loadLyreConfig(): Promise<void> {
    try {
      const response = await fetch('assets/config/lyre-keys.json');
      const config: LyreConfig = await response.json();
      this.lyreKeys = config.keys
        .filter(k => k.enabled)
        .sort((a, b) => a.rangeMin - b.rangeMin);
    } catch {
      console.warn('[PitchDetection] No se pudo cargar lyre-keys.json. Usando cálculo MIDI.');
    }
  }

  /** Se ejecuta fuera de la zona de Angular: solo entra en ella cuando hay cambios */
  private _process(samples: Float32Array): void {
    if (!this.detector) return;

    for (const strike of this.detector.push(samples)) {
      const detected = this._toDetectedNote(strike);
      if (!detected) continue;
      this.zone.run(() => {
        this.detectedNote.set(detected);
        this._strikes.next(detected);
      });
    }
    this._updateSustain();
  }

  /** Refina la afinación mientras la nota resuena y la retira cuando se apaga */
  private _updateSustain(): void {
    const current = this.detectedNote();
    const now = Date.now();
    if (!this.detector || !current || now - this.lastSustainCheck < SUSTAIN_INTERVAL_MS) return;
    this.lastSustainCheck = now;

    const frequency = this.detector.trackSustain(current.detectedFrequency);
    if (frequency !== null) {
      const cents = this._getCents(frequency, current.note.frequency);
      if (cents !== current.cents) {
        this.zone.run(() => this.detectedNote.set({ ...current, detectedFrequency: frequency, cents }));
      }
    } else if (now - current.timestamp > NOTE_HOLD_MS) {
      this.zone.run(() => this.detectedNote.set(null));
    }
  }

  private _toDetectedNote(strike: Strike): DetectedNote | null {
    const note = this._frequencyToNote(strike.frequency);
    return note && {
      note,
      detectedFrequency: strike.frequency,
      cents: this._getCents(strike.frequency, note.frequency),
      clarity: strike.clarity,
      timestamp: Date.now() - strike.latencyMs,
    };
  }

  /**
   * Convierte frecuencia Hz a Note usando el mapa de rangos del JSON, o null si
   * cae en una tecla desactivada. Sin configuración usa el cálculo MIDI estándar.
   */
  private _frequencyToNote(frequency: number): Note | null {
    if (this.lyreKeys.length === 0) {
      return noteFromMidi(Math.round(69 + 12 * Math.log2(frequency / 440)));
    }
    const key = this.lyreKeys.find(k => frequency >= k.rangeMin && frequency < k.rangeMax);
    if (!key) return null;
    const { name, nameEn, octave, midi, accidental } = key;
    return { name, nameEn, octave, frequency: key.frequency, midi, accidental };
  }

  private _getCents(detectedFreq: number, idealFreq: number): number {
    return Math.round(1200 * Math.log2(detectedFreq / idealFreq));
  }
}
