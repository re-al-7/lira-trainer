import { SpectrumAnalyzer, interpolatePeak } from './spectrum';

export interface Strike {
  /** Frecuencia fundamental de la barra golpeada, en Hz */
  frequency: number;
  /** Cuánto destaca el tono sobre el fondo (0-1) */
  clarity: number;
  /** Tiempo transcurrido entre el golpe real y su detección, en ms */
  latencyMs: number;
}

export interface StrikeDetectorOptions {
  sampleRate: number;
  /** Rango de fundamentales del instrumento, en Hz */
  freqMin: number;
  freqMax: number;
}

/** Muestras entre análisis de ataque (≈11 ms) */
const HOP = 512;
/** Ventana corta: localiza el golpe en el tiempo */
const ONSET_SIZE = 1024;
/** Ventana larga (≈85 ms): separa semitonos desde Do5 */
const PITCH_SIZE = 4096;
/** Muestras ignoradas antes del golpe, para que el ataque no contamine el "antes" */
const GUARD = 512;
/** Desde el "antes" hasta el "después" hay PITCH_SIZE + GUARD = 3 pasos de esta longitud */
const RING_STEP = (PITCH_SIZE + GUARD) / 3;
/** Una misma barra no se golpea dos veces antes de esto; lo que parezca serlo es batido */
const SAME_BAR_INTERVAL_MS = 160;

/** Aumento relativo del espectro que se considera un golpe */
const ONSET_RATIO = 0.15;
/**
 * Análisis recientes (≈75 ms) con cuyo máximo se compara cada bin. Dos barras
 * vecinas que resuenan juntas baten: suben y bajan, pero sin superar ese máximo.
 */
const ONSET_MEMORY = 7;
/** Un bin solo cuenta como aumento si supera esta cantidad de veces el fondo */
const ONSET_FLOOR = 3;
/** Amplitud mínima del tono nuevo (1 = máximo del micrófono) */
const MIN_AMPLITUDE = 0.002;
/** Veces que el tono debe superar la mediana del espectro: descarta ruido y palmadas */
const MIN_PROMINENCE = 8;
/** El tono nuevo debe ser al menos esta fracción de lo más fuerte que suena */
const MIN_NOVELTY = 0.1;

/**
 * Segundo modo de una barra libre: no es un armónico entero. Si aparece un tono
 * a ~2.76× de otro también nuevo, es un parcial de la misma barra.
 */
const BAR_PARTIAL = 2.756;
const BAR_PARTIAL_TOLERANCE = 0.06;
/** Fuerza mínima del fundamental respecto a su parcial */
const FUNDAMENTAL_RATIO = 0.15;

/**
 * Detecta golpes en una lira (barras metálicas) y la nota de cada uno.
 *
 * 1. Un aumento brusco del espectro marca el instante del golpe.
 * 2. Se predice cómo seguirían resonando las barras anteriores y se resta del
 *    espectro posterior al golpe: queda solo la barra recién golpeada, aunque
 *    sea la misma que ya sonaba.
 * 3. El pico restante es la nota, salvo que sea un parcial de otro más grave.
 *
 * Clase pura, sin dependencias de Angular ni de Web Audio.
 */
export class StrikeDetector {
  private readonly onsetFft = new SpectrumAnalyzer(ONSET_SIZE);
  private readonly pitchFft = new SpectrumAnalyzer(PITCH_SIZE);

  /** Últimas muestras recibidas; la más reciente al final */
  private readonly history = new Float32Array(PITCH_SIZE * 2 + GUARD + RING_STEP + HOP);
  private pendingSamples = 0;
  /** Espectros cortos de los últimos ONSET_MEMORY análisis, del más antiguo al más reciente */
  private previous: Float32Array[] = [];
  /** Muestras recibidas desde el golpe en curso, o null si no hay ninguno */
  private sinceOnset: number | null = null;
  /** Muestras recibidas en total */
  private clock = 0;
  private last: { frequency: number; at: number } | null = null;

  constructor(private readonly options: StrikeDetectorOptions) {}

  /** Procesa audio contiguo (de cualquier longitud) y devuelve los golpes encontrados */
  push(samples: Float32Array): Strike[] {
    const strikes: Strike[] = [];
    for (let offset = 0; offset < samples.length;) {
      const count = Math.min(HOP - this.pendingSamples, samples.length - offset);
      this.history.copyWithin(0, count);
      this.history.set(samples.subarray(offset, offset + count), this.history.length - count);
      this.pendingSamples += count;
      offset += count;

      if (this.pendingSamples === HOP) {
        this.pendingSamples = 0;
        this.clock += HOP;
        const strike = this.analyzeHop();
        if (strike) strikes.push(strike);
      }
    }
    return strikes;
  }

  /**
   * Frecuencia actual de una barra que sigue sonando, o null si ya se apagó.
   * Permite refinar la afinación mientras la nota resuena.
   */
  trackSustain(frequency: number): number | null {
    const mags = this.pitchFft.magnitudes(this.history, this.history.length - PITCH_SIZE);
    const semitone = Math.pow(2, 1 / 12);
    const peak = this.strongestPeak(mags, frequency / semitone, frequency * semitone);
    return peak !== null && mags[peak] >= MIN_AMPLITUDE ? this.peakFrequency(mags, peak) : null;
  }

  private analyzeHop(): Strike | null {
    const isOnset = this.detectOnset();

    if (this.sinceOnset !== null) {
      this.sinceOnset += HOP;
      if (this.sinceOnset < PITCH_SIZE) return null;
      const latencyMs = (this.sinceOnset / this.options.sampleRate) * 1000;
      const start = this.history.length - this.sinceOnset;
      this.sinceOnset = null;
      const strike = this.identify(start, latencyMs);
      return strike && !this.isEcho(strike) ? strike : null;
    }

    // El ataque cae hacia la mitad final de la ventana corta que lo delató
    if (isOnset) this.sinceOnset = HOP;
    return null;
  }

  /** Indica si `strike` es solo el batido de la barra recién golpeada */
  private isEcho(strike: Strike): boolean {
    const at = (this.clock / this.options.sampleRate) * 1000 - strike.latencyMs;
    const last = this.last;
    if (last && at - last.at < SAME_BAR_INTERVAL_MS && Math.abs(12 * Math.log2(strike.frequency / last.frequency)) < 0.5) {
      return true;
    }
    this.last = { frequency: strike.frequency, at };
    return false;
  }

  private detectOnset(): boolean {
    const mags = this.onsetFft.magnitudes(this.history, this.history.length - ONSET_SIZE);
    // El análisis inmediatamente anterior solapa con este: no sirve de referencia
    const reference = new Float32Array(mags.length);
    for (let p = 0; p < this.previous.length - 1; p++) {
      const past = this.previous[p];
      for (let i = 0; i < past.length; i++) {
        if (past[i] > reference[i]) reference[i] = past[i];
      }
    }
    const isReady = this.previous.length === ONSET_MEMORY;
    this.previous.push(mags);
    if (this.previous.length > ONSET_MEMORY) this.previous.shift();
    if (!isReady) return false;

    const binHz = this.options.sampleRate / ONSET_SIZE;
    const from = Math.floor((this.options.freqMin * 0.9) / binHz);
    const to = Math.min(mags.length, Math.ceil(10000 / binHz));
    const floor = median(reference.slice(from, to)) * ONSET_FLOOR;
    let increase = 0;
    let before = 0;
    for (let i = from; i < to; i++) {
      increase += Math.max(0, mags[i] - reference[i] - floor);
      before += reference[i];
    }
    return increase > MIN_AMPLITUDE && increase > before * ONSET_RATIO;
  }

  /** Identifica la barra golpeada en la muestra `start` del historial */
  private identify(start: number, latencyMs: number): Strike | null {
    const { freqMin, freqMax } = this.options;
    const after = this.pitchFft.magnitudes(this.history, start);
    const fresh = this.withoutResonance(start);

    let peak = this.strongestPeak(fresh, freqMin, freqMax);
    if (peak === null) return null;

    const low = this.strongestPeak(
      fresh,
      Math.max(freqMin, this.toHz(peak) / (BAR_PARTIAL * (1 + BAR_PARTIAL_TOLERANCE))),
      this.toHz(peak) / (BAR_PARTIAL * (1 - BAR_PARTIAL_TOLERANCE)),
    );
    if (low !== null && fresh[low] > fresh[peak] * FUNDAMENTAL_RATIO) peak = low;

    const band = after.slice(this.toBin(freqMin), this.toBin(freqMax * 2));
    const loudest = band.reduce((max, m) => Math.max(max, m), 0);
    const background = median(band);
    if (
      fresh[peak] < MIN_AMPLITUDE ||
      fresh[peak] < background * MIN_PROMINENCE ||
      fresh[peak] < loudest * MIN_NOVELTY
    ) return null;

    return {
      frequency: this.peakFrequency(fresh, peak),
      clarity: 1 - background / fresh[peak],
      latencyMs,
    };
  }

  /**
   * Amplitud de lo que suena tras `start` y no es continuación de lo anterior.
   * Una barra que resuena es una exponencial compleja: en cada paso de igual
   * duración se multiplica por el mismo factor, que se mide antes del golpe.
   */
  private withoutResonance(start: number): Float32Array {
    const after = this.pitchFft.transform(this.history, start);
    const before = this.pitchFft.transform(this.history, start - 3 * RING_STEP);
    const earlier = this.pitchFft.transform(this.history, start - 4 * RING_STEP);

    return after.re.map((_, i) => {
      const br = before.re[i], bi = before.im[i], er = earlier.re[i], ei = earlier.im[i];
      const power = er * er + ei * ei + 1e-18;
      let fr = (br * er + bi * ei) / power;
      let fi = (bi * er - br * ei) / power;
      // Una resonancia no crece
      const gain = Math.hypot(fr, fi);
      if (gain > 1) { fr /= gain; fi /= gain; }

      let pr = br, pi = bi;
      for (let n = 0; n < 3; n++) [pr, pi] = [pr * fr - pi * fi, pr * fi + pi * fr];
      return Math.hypot(after.re[i] - pr, after.im[i] - pi);
    });
  }

  /** Bin del máximo local más alto entre dos frecuencias */
  private strongestPeak(mags: Float32Array, fromHz: number, toHz: number): number | null {
    let best: number | null = null;
    const end = Math.min(this.toBin(toHz) + 1, mags.length - 2);
    for (let i = Math.max(1, this.toBin(fromHz)); i <= end; i++) {
      if (mags[i] > mags[i - 1] && mags[i] >= mags[i + 1] && (best === null || mags[i] > mags[best])) best = i;
    }
    return best;
  }

  private peakFrequency(mags: Float32Array, bin: number): number {
    return this.toHz(interpolatePeak(mags, bin));
  }

  private toHz(bin: number): number {
    return (bin * this.options.sampleRate) / PITCH_SIZE;
  }

  private toBin(hz: number): number {
    return Math.floor((hz * PITCH_SIZE) / this.options.sampleRate);
  }
}

/** Mediana; reordena `values` */
function median(values: Float32Array): number {
  return values.sort()[values.length >> 1];
}
