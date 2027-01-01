import { Injectable, NgZone, signal } from '@angular/core';
import { Subject } from 'rxjs';
import { AudioService } from './audio.service';
import { Strike, StrikeDetector } from '../audio/strike-detector';
import { CalibrationService } from './calibration.service';
import { DetectedNote, Note } from '../models/note.model';
import { LyreKeyConfig, calibrateKeys, defaultLyreKeys } from '../models/lyre-key.model';

/** Forma del JSON en assets/config/lyre-keys.json */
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
 * La clasificación de frecuencia → nota parte del mapa de rangos definido en
 * assets/config/lyre-keys.json y se ajusta con la calibración, si la hay.
 */
@Injectable({ providedIn: 'root' })
export class PitchDetectionService {

  // ── Estado público ────────────────────────────────────────────
  readonly detectedNote = signal<DetectedNote | null>(null);
  readonly isDetecting = signal(false);

  private readonly _strikes = new Subject<DetectedNote>();
  readonly strikes$ = this._strikes.asObservable();

  private readonly _rawStrikes = new Subject<Strike>();
  /** Todos los golpes, aunque no correspondan a ninguna tecla. Para calibrar. */
  readonly rawStrikes$ = this._rawStrikes.asObservable();

  // ── Internos ──────────────────────────────────────────────────
  private detector: StrikeDetector | null = null;
  private lastSustainCheck = 0;

  private keysRequest: Promise<LyreKeyConfig[]> | null = null;
  /** Teclas activas, con los rangos ajustados a la calibración */
  private lyreKeys: LyreKeyConfig[] = [];

  constructor(
    private audioService: AudioService,
    private calibration: CalibrationService,
    private zone: NgZone,
  ) {}

  // ── API Pública ───────────────────────────────────────────────

  /** Teclas activas, de grave a aguda, con la afinación estándar. Se leen una sola vez. */
  getKeys(): Promise<LyreKeyConfig[]> {
    this.keysRequest ??= this._loadLyreConfig();
    return this.keysRequest;
  }

  /** @param margin Semitonos que se escuchan más allá de las teclas extremas */
  async startDetection(margin = 0): Promise<void> {
    if (this.isDetecting()) return;
    this.isDetecting.set(true);

    const keys = await this.getKeys();
    // Se pudo detener mientras cargaba la configuración
    if (!this.isDetecting()) return;

    this.lyreKeys = calibrateKeys(keys, this.calibration.calibration()?.frequencies ?? {});
    const marginRatio = Math.pow(2, margin / 12);
    this.detector = new StrikeDetector({
      sampleRate: this.audioService.sampleRate,
      freqMin: this.lyreKeys[0].rangeMin / marginRatio,
      freqMax: this.lyreKeys[this.lyreKeys.length - 1].rangeMax * marginRatio,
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

  /** Lee las teclas activas de lyre-keys.json */
  private async _loadLyreConfig(): Promise<LyreKeyConfig[]> {
    try {
      const response = await fetch('assets/config/lyre-keys.json');
      const config: LyreConfig = await response.json();
      const keys = config.keys
        .filter(k => k.enabled)
        .sort((a, b) => a.midi - b.midi);
      if (keys.length > 0) return keys;
    } catch {
      // Se resuelve abajo
    }
    console.warn('[PitchDetection] lyre-keys.json no está disponible. Usando la afinación estándar.');
    return defaultLyreKeys();
  }

  /** Se ejecuta fuera de la zona de Angular: solo entra en ella cuando hay cambios */
  private _process(samples: Float32Array): void {
    if (!this.detector) return;

    for (const strike of this.detector.push(samples)) {
      this.zone.run(() => this._rawStrikes.next(strike));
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

  /** Convierte frecuencia Hz a la nota de su tecla, o null si no es de ninguna */
  private _frequencyToNote(frequency: number): Note | null {
    const key = this.lyreKeys.find(k => frequency >= k.rangeMin && frequency < k.rangeMax);
    if (!key) return null;
    const { name, nameEn, octave, midi, accidental } = key;
    return { name, nameEn, octave, frequency: key.frequency, midi, accidental };
  }

  private _getCents(detectedFreq: number, idealFreq: number): number {
    return Math.round(1200 * Math.log2(detectedFreq / idealFreq));
  }
}
