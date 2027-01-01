/** Audio sintético de barras metálicas para las pruebas */
export interface BarOptions {
  amplitude?: number;
  detuneCents?: number;
  /** Amplitud del parcial inarmónico (2.756×) respecto al fundamental */
  partial?: number;
  /** Constante de caída del fundamental, en segundos */
  decay?: number;
}

/** Generador pseudoaleatorio determinista (mulberry32) */
export function createRandom(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function addStrike(
  out: Float32Array, sampleRate: number, atSeconds: number, frequency: number,
  random: () => number, options: BarOptions = {},
): void {
  const { amplitude = 0.2, detuneCents = 0, partial = 0.5, decay = 0.8 } = options;
  const f0 = frequency * Math.pow(2, detuneCents / 1200);
  const start = Math.round(atSeconds * sampleRate);
  const modes = [[1, 1, decay], [2.756, partial, decay / 5], [5.404, partial / 2, decay / 15]];
  for (const [ratio, gain, tau] of modes) {
    if (f0 * ratio > sampleRate / 2) continue;
    const phase = random() * 2 * Math.PI;
    for (let n = start; n < out.length; n++) {
      const t = (n - start) / sampleRate;
      out[n] += amplitude * gain * Math.exp(-t / tau) * Math.sin(2 * Math.PI * f0 * ratio * t + phase);
    }
  }
}

export function addNoise(out: Float32Array, level: number, random: () => number): void {
  for (let i = 0; i < out.length; i++) {
    out[i] += level * Math.sqrt(-2 * Math.log(random() + 1e-12)) * Math.cos(2 * Math.PI * random());
  }
}
