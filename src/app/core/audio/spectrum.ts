export interface ComplexSpectrum {
  re: Float32Array;
  im: Float32Array;
}

/**
 * Espectro de amplitud con ventana de Hann (FFT radix-2).
 * Una senoide de amplitud A produce un pico de valor ≈ A.
 */
export class SpectrumAnalyzer {
  private readonly window: Float32Array;
  private readonly cos: Float32Array;
  private readonly sin: Float32Array;

  /** @param size Número de muestras por ventana (potencia de 2) */
  constructor(readonly size: number) {
    this.window = new Float32Array(size);
    this.cos = new Float32Array(size / 2);
    this.sin = new Float32Array(size / 2);
    for (let i = 0; i < size; i++) {
      this.window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size);
    }
    for (let i = 0; i < size / 2; i++) {
      this.cos[i] = Math.cos((2 * Math.PI * i) / size);
      this.sin[i] = Math.sin((2 * Math.PI * i) / size);
    }
  }

  /** Analiza `size` muestras de `samples` a partir de `offset` */
  magnitudes(samples: Float32Array, offset: number): Float32Array {
    const { re, im } = this.transform(samples, offset);
    return re.map((r, i) => Math.hypot(r, im[i]));
  }

  /** Igual que `magnitudes`, conservando la fase */
  transform(samples: Float32Array, offset: number): ComplexSpectrum {
    const { size } = this;
    const re = new Float32Array(size);
    const im = new Float32Array(size);

    // Copia enventanada en orden de bits invertidos
    for (let i = 0, j = 0; i < size; i++) {
      re[j] = (samples[offset + i] * this.window[i] * 4) / size;
      let bit = size >> 1;
      while (bit > 0 && j & bit) { j ^= bit; bit >>= 1; }
      j |= bit;
    }

    for (let len = 2; len <= size; len <<= 1) {
      const half = len >> 1;
      const step = size / len;
      for (let start = 0; start < size; start += len) {
        for (let k = 0; k < half; k++) {
          const c = this.cos[k * step];
          const s = this.sin[k * step];
          const a = start + k;
          const b = a + half;
          const tr = re[b] * c + im[b] * s;
          const ti = im[b] * c - re[b] * s;
          re[b] = re[a] - tr;
          im[b] = im[a] - ti;
          re[a] += tr;
          im[a] += ti;
        }
      }
    }

    return { re: re.subarray(0, size / 2), im: im.subarray(0, size / 2) };
  }
}

/** Posición fraccionaria (en bins) del pico en `bin`, por interpolación parabólica logarítmica */
export function interpolatePeak(mags: Float32Array, bin: number): number {
  const l = Math.log(mags[bin - 1] + 1e-12);
  const c = Math.log(mags[bin] + 1e-12);
  const r = Math.log(mags[bin + 1] + 1e-12);
  const curvature = l - 2 * c + r;
  return curvature < 0 ? bin + (0.5 * (l - r)) / curvature : bin;
}
