import { Injectable, signal } from '@angular/core';
import { KeyFrequencies } from '../models/lyre-key.model';

export interface Calibration {
  /** Fecha en que se hizo (ISO 8601) */
  date: string;
  frequencies: KeyFrequencies;
}

const STORAGE_KEY = 'lira-calibration';

/** Guarda en el navegador la frecuencia real de cada tecla de la lira */
@Injectable({ providedIn: 'root' })
export class CalibrationService {
  private readonly _calibration = signal<Calibration | null>(this._load());
  readonly calibration = this._calibration.asReadonly();

  /** Devuelve false si el navegador no permitió guardarla: valdrá solo hasta recargar */
  save(frequencies: KeyFrequencies): boolean {
    const calibration: Calibration = { date: new Date().toISOString(), frequencies };
    this._calibration.set(calibration);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(calibration));
      return true;
    } catch {
      return false;
    }
  }

  clear(): void {
    this._calibration.set(null);
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Almacenamiento bloqueado: no había nada guardado
    }
  }

  private _load(): Calibration | null {
    try {
      const data = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
      const values = Object.values(data?.frequencies ?? {});
      const isValid = values.length > 0
        && values.every(f => typeof f === 'number' && f > 0 && Number.isFinite(f))
        && !Number.isNaN(Date.parse(data.date));
      return isValid ? data : null;
    } catch {
      return null;
    }
  }
}
