import { Injectable, signal, computed, effect } from '@angular/core';
import { AudioService } from './audio.service';
import { DetectedNote, Note, ALL_NOTES_NAMES_ES, ALL_NOTES_NAMES_EN } from '../models/note.model';

/**
 * PitchDetectionService
 * Usa el algoritmo McLeod Pitch Method (MPM) para detectar la frecuencia
 * fundamental del audio capturado por AudioService.
 *
 * IMPORTANTE: Pitchy se importa dinámicamente para compatibilidad con
 * el bundle de Angular. Instalar: npm install pitchy
 */
@Injectable({ providedIn: 'root' })
export class PitchDetectionService {

  // ── Estado público ────────────────────────────────────────────
  readonly detectedNote = signal<DetectedNote | null>(null);
  readonly isDetecting = signal(false);

  /** Umbral mínimo de claridad para considerar válida la detección */
  readonly clarityThreshold = signal(0.85);

  /** Buffer de suavizado: evita flickering mostrando la nota más frecuente
   *  Lira = instrumento percusivo de decaimiento rápido.
   *  5 muestras × 60ms = 300ms máximo para registrar (antes era 12 × 80ms = 960ms)
   */
  private smoothingBuffer: string[] = [];
  private readonly SMOOTHING_SIZE = 5;

  /** Persistencia de nota: mantiene la nota visible por más tiempo */
  private lastNote: DetectedNote | null = null;
  private noteHoldTimeout: ReturnType<typeof setTimeout> | null = null;
  private readonly NOTE_HOLD_DURATION_MS = 700;

  // ── Internos ──────────────────────────────────────────────────
  private pitchyModule: any = null;
  private pitchDetector: any = null; // cacheado — no recrear cada 60ms
  private intervalId: ReturnType<typeof setInterval> | null = null;

  constructor(private audioService: AudioService) {}

  // ── API Pública ───────────────────────────────────────────────

  async startDetection(): Promise<void> {
    if (this.isDetecting()) return;

    // Carga dinámica de Pitchy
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

    // Cachear detector para no crearlo en cada ciclo de detección
    this.pitchDetector = this.pitchyModule.PitchDetector.forFloat32Array(
      this.audioService.pcmBuffer.length
    );

    // Detectar cada 60ms (~16 veces/seg) — más responsivo para notas cortas de lira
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

  private _detect(): void {
    if (!this.audioService.isListening() || !this.pitchDetector) return;

    const buffer = this.audioService.pcmBuffer;
    const sampleRate = this.audioService.sampleRate;

    try {
      const [rawFrequency, clarity] = this.pitchDetector.findPitch(buffer, sampleRate);

      // Rango de lira de 26 teclas: Do5 (523 Hz) a Do#7 (2217 Hz)
      // Piso en 480 Hz para tolerar notas levemente desafinadas abajo
      if (clarity < this.clarityThreshold() || rawFrequency < 480 || rawFrequency > 2320) {
        if (this.smoothingBuffer.length > 0) {
          this.smoothingBuffer.shift();
        }
        if (this.smoothingBuffer.length === 0 && !this.lastNote) {
          this.detectedNote.set(null);
        }
        return;
      }

      // ── Corrección de octava para notas bajas ──────────────────
      // Las barras metálicas de la lira son inarmónicas. Pitchy a veces detecta
      // el 2° armónico (≈2× fundamental) en vez del fundamental, especialmente
      // para Do5-Re5 donde ese armónico cae en 1040-1174 Hz con alta claridad.
      // Si la frecuencia detectada es exactamente el doble de una nota válida
      // del rango bajo de la lira (480-700 Hz), preferimos el fundamental.
      const frequency = this._correctOctaveError(rawFrequency);

      const note = this._frequencyToNote(frequency);
      const cents = this._getCents(frequency, note.frequency);

      // Suavizado: añadir al buffer y tomar la nota más frecuente
      const noteKey = `${note.name}${note.octave}`;
      this.smoothingBuffer.push(noteKey);
      if (this.smoothingBuffer.length > this.SMOOTHING_SIZE) {
        this.smoothingBuffer.shift();
      }

      const dominantKey = this._mostFrequent(this.smoothingBuffer);
      if (dominantKey !== noteKey) return; // No es la nota dominante aún

      const detectedNote: DetectedNote = {
        note,
        detectedFrequency: frequency,
        cents,
        clarity,
        timestamp: Date.now()
      };

      // Guardar la nota y actualizar inmediatamente
      this.lastNote = detectedNote;
      this.detectedNote.set(detectedNote);

      // Reiniciar el timeout de persistencia cada vez que detectamos la misma nota
      if (this.noteHoldTimeout !== null) {
        clearTimeout(this.noteHoldTimeout);
      }

      // Programar limpieza de la nota después del período de hold
      this.noteHoldTimeout = setTimeout(() => {
        // Solo limpiar si sigue siendo la misma nota (no ha llegado una nueva)
        if (this.lastNote === detectedNote) {
          this.detectedNote.set(null);
          this.lastNote = null;
        }
      }, this.NOTE_HOLD_DURATION_MS);

    } catch (err) {
      // Silenciar errores de buffer — ocurren normalmente al inicio
    }
  }

  /**
   * Corrige errores de octava comunes en liras de barra metálica.
   *
   * Cuando Pitchy detecta 2× el fundamental (p.ej. Do6 en vez de Do5),
   * la mitad de la frecuencia cae en el rango bajo válido de la lira
   * (480–700 Hz). En ese caso devolvemos la mitad como frecuencia correcta.
   *
   * Solo corregimos si la mitad cae en la zona baja (evita corregir notas
   * del rango medio-alto que sí son correctas).
   */
  private _correctOctaveError(frequency: number): number {
    const half = frequency / 2;
    // Zona baja de la lira de 26 teclas: Do5(523)–Re5(587) ± margen
    if (half >= 480 && half <= 650) {
      // Verificar que la media cae más cerca de una nota MIDI entera
      // que la frecuencia original (ambas son válidas, preferimos la baja)
      const midiOrig = 69 + 12 * Math.log2(frequency / 440);
      const midiHalf = 69 + 12 * Math.log2(half / 440);
      const centsOrig = Math.abs((midiOrig - Math.round(midiOrig)) * 100);
      const centsHalf = Math.abs((midiHalf - Math.round(midiHalf)) * 100);
      // Si la mitad es igual o más afinada que el valor doble, preferirla
      if (centsHalf <= centsOrig + 15) return half;
    }
    return frequency;
  }

  /**
   * Convierte frecuencia Hz a objeto Note usando la fórmula MIDI.
   * MIDI = 69 + 12 * log2(freq / 440)
   */
  private _frequencyToNote(frequency: number): Note {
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
   * Calcula desviación en cents entre la frecuencia detectada
   * y la frecuencia ideal de la nota.
   * 100 cents = 1 semitono. Rango: -50 a +50.
   */
  private _getCents(detectedFreq: number, idealFreq: number): number {
    return Math.round(1200 * Math.log2(detectedFreq / idealFreq));
  }

  private _mostFrequent(arr: string[]): string {
    const counts: Record<string, number> = {};
    let max = 0;
    let result = arr[0];
    for (const item of arr) {
      counts[item] = (counts[item] ?? 0) + 1;
      if (counts[item] > max) {
        max = counts[item];
        result = item;
      }
    }
    return result;
  }
}
