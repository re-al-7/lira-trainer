import { LYRE_NOTES, Note } from './note.model';

/** Una tecla de assets/config/lyre-keys.json */
export interface LyreKeyConfig extends Note {
  key: number;
  /** Ventana de frecuencias que se asigna a la tecla, en Hz */
  rangeMin: number;
  rangeMax: number;
  enabled: boolean;
  comment?: string;
}

/** Frecuencia medida de cada tecla (Hz), por número MIDI */
export type KeyFrequencies = Record<number, number>;

/** Desviación máxima respecto a lo esperado para aceptar que sonó la tecla pedida */
export const MAX_DEVIATION_CENTS = 60;
/** Separación mínima entre dos teclas contiguas; menos indica que se repitió la anterior */
export const MIN_SEPARATION_CENTS = 40;

export function centsBetween(frequency: number, reference: number): number {
  return 1200 * Math.log2(frequency / reference);
}

function shiftCents(frequency: number, cents: number): number {
  return frequency * Math.pow(2, cents / 1200);
}

/** Teclas con afinación estándar, por si no se puede leer el JSON */
export function defaultLyreKeys(): LyreKeyConfig[] {
  return LYRE_NOTES.map((note, i) => ({
    ...note,
    key: i + 1,
    rangeMin: shiftCents(note.frequency, -50),
    rangeMax: shiftCents(note.frequency, 50),
    enabled: true,
  }));
}

/** Desafinación general de la lira: mediana de lo que se desvían las teclas medidas, en cents */
export function overallOffset(keys: LyreKeyConfig[], measured: KeyFrequencies): number {
  const offsets = keys
    .filter(k => measured[k.midi] !== undefined)
    .map(k => centsBetween(measured[k.midi], k.frequency))
    .sort((a, b) => a - b);
  if (offsets.length === 0) return 0;
  const middle = offsets.length >> 1;
  return offsets.length % 2 ? offsets[middle] : (offsets[middle - 1] + offsets[middle]) / 2;
}

/**
 * Ajusta las ventanas de detección a las frecuencias medidas. El límite entre dos
 * teclas contiguas queda a mitad de camino entre ambas. Las teclas sin medir se
 * suponen tan desafinadas como el resto. `frequency` sigue siendo la ideal.
 */
export function calibrateKeys(keys: LyreKeyConfig[], measured: KeyFrequencies): LyreKeyConfig[] {
  if (!keys.some(k => measured[k.midi] !== undefined)) return keys;

  const offset = overallOffset(keys, measured);
  const sorted = [...keys].sort((a, b) => a.midi - b.midi);
  const real = sorted.map(k => measured[k.midi] ?? shiftCents(k.frequency, offset));

  return sorted.map((key, i) => ({
    ...key,
    rangeMin: sorted[i - 1]?.midi === key.midi - 1
      ? Math.sqrt(real[i - 1] * real[i])
      : shiftCents(real[i], -MAX_DEVIATION_CENTS),
    rangeMax: sorted[i + 1]?.midi === key.midi + 1
      ? Math.sqrt(real[i] * real[i + 1])
      : shiftCents(real[i], MAX_DEVIATION_CENTS),
  }));
}

/** Copia de las mediciones sin la de una tecla */
export function withoutKey(measured: KeyFrequencies, midi: number): KeyFrequencies {
  const rest = { ...measured };
  delete rest[midi];
  return rest;
}

/** Indica si `frequency` puede ser la tecla `target`, dadas las ya medidas */
export function matchesKey(
  keys: LyreKeyConfig[], measured: KeyFrequencies, target: LyreKeyConfig, frequency: number,
): boolean {
  const others = withoutKey(measured, target.midi);
  const deviation = centsBetween(frequency, target.frequency) - overallOffset(keys, others);
  const below = others[target.midi - 1];
  const above = others[target.midi + 1];
  return Math.abs(deviation) <= MAX_DEVIATION_CENTS
    && (below === undefined || centsBetween(frequency, below) >= MIN_SEPARATION_CENTS)
    && (above === undefined || centsBetween(above, frequency) >= MIN_SEPARATION_CENTS);
}

/** Tecla más cercana a una frecuencia, dada la desafinación general */
export function nearestKey(keys: LyreKeyConfig[], measured: KeyFrequencies, frequency: number): LyreKeyConfig {
  const offset = overallOffset(keys, measured);
  const distance = (k: LyreKeyConfig) =>
    Math.abs(centsBetween(frequency, measured[k.midi] ?? shiftCents(k.frequency, offset)));
  return keys.reduce((best, k) => distance(k) < distance(best) ? k : best, keys[0]);
}
