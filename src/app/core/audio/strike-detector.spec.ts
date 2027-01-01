import { StrikeDetector } from './strike-detector';
import { BarOptions, addNoise, addStrike, createRandom } from '../../testing/bar-synth';

const KEYS = Array.from({ length: 26 }, (_, i) => 72 + i); // Do5 a Do#7
const toHz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);
const toMidi = (hz: number) => Math.round(69 + 12 * Math.log2(hz / 440));

function detect(audio: Float32Array, sampleRate = 48000, block = 512) {
  const detector = new StrikeDetector({ sampleRate, freqMin: 480, freqMax: 2320 });
  const found: { midi: number; frequency: number; at: number }[] = [];
  for (let i = 0; i < audio.length; i += block) {
    for (const s of detector.push(audio.subarray(i, i + block))) {
      found.push({ midi: toMidi(s.frequency), frequency: s.frequency, at: (i + block) / sampleRate - s.latencyMs / 1000 });
    }
  }
  return found;
}

function play(midis: number[], gap: number, options: BarOptions = {}, noise = 0.001, sampleRate = 48000) {
  const random = createRandom(7);
  const audio = new Float32Array(Math.round(sampleRate * (0.3 + gap * midis.length + 0.5)));
  midis.forEach((m, i) => addStrike(audio, sampleRate, 0.3 + i * gap, toHz(m), random, options));
  addNoise(audio, noise, random);
  return audio;
}

describe('StrikeDetector', () => {
  const cases: [string, BarOptions, number, number][] = [
    ['sonido limpio', {}, 0.001, 48000],
    ['micrófono a 44.1 kHz', {}, 0.001, 44100],
    ['parcial inarmónico más fuerte que el fundamental', { partial: 1.5 }, 0.001, 48000],
    ['ruido de fondo', {}, 0.03, 48000],
    ['golpe suave', { amplitude: 0.02 }, 0.002, 48000],
    ['lira desafinada 30 cents', { detuneCents: 30 }, 0.001, 48000],
  ];
  for (const [name, options, noise, sampleRate] of cases) {
    it(`reconoce las 26 teclas, un golpe cada una: ${name}`, () => {
      for (const midi of KEYS) {
        const found = detect(play([midi], 0.5, options, noise, sampleRate), sampleRate);
        expect(found.map(f => f.midi)).withContext(`MIDI ${midi}`).toEqual([midi]);
      }
    });
  }

  it('mide la frecuencia con error menor a 3 cents', () => {
    for (const midi of KEYS) {
      const [strike] = detect(play([midi], 0.5, { detuneCents: 17 }));
      expect(Math.abs(1200 * Math.log2(strike.frequency / toHz(midi)) - 17)).toBeLessThan(3);
    }
  });

  it('sitúa el golpe en el tiempo con menos de 40 ms de error', () => {
    for (const midi of KEYS) {
      const [strike] = detect(play([midi], 0.5));
      expect(Math.abs(strike.at - 0.3)).toBeLessThan(0.04);
    }
  });

  it('cuenta una sola vez una nota que resuena', () => {
    expect(detect(play([76], 3, { decay: 2.5 })).length).toBe(1);
  });

  it('distingue golpes repetidos sobre la resonancia de la misma barra', () => {
    for (const midi of KEYS) {
      const found = detect(play(Array(6).fill(midi), 0.25, { decay: 2 }));
      expect(found.map(f => f.midi)).withContext(`MIDI ${midi}`).toEqual(Array(6).fill(midi));
    }
  });

  it('sigue una melodía aunque las notas anteriores sigan sonando', () => {
    const mary = [76, 74, 72, 74, 76, 76, 76, 74, 74, 74, 76, 79, 79];
    // Varios tempos: cambian el punto del batido entre notas vecinas en que cae cada golpe
    for (const [gap, decay] of [[0.6, 0.8], [0.5, 0.8], [0.4, 0.8], [0.4, 2]]) {
      expect(detect(play(mary, gap, { decay })).map(f => f.midi)).withContext(`${gap} s`).toEqual(mary);
    }
  });

  it('ignora ruido continuo y palmadas', () => {
    const random = createRandom(3);
    const noise = new Float32Array(48000 * 5);
    addNoise(noise, 0.05, random);
    expect(detect(noise)).toEqual([]);

    const claps = new Float32Array(48000 * 4);
    for (let start = 14400; start < claps.length - 4000; start += 24000) {
      for (let n = 0; n < 4000; n++) claps[start + n] = 0.5 * Math.exp(-n / 600) * (random() * 2 - 1);
    }
    addNoise(claps, 0.002, random);
    expect(detect(claps)).toEqual([]);
  });

  it('da el mismo resultado sin importar el tamaño de los bloques', () => {
    const audio = play([72, 84, 90], 0.5);
    const expected = detect(audio).map(f => f.frequency);
    expect(detect(audio, 48000, 128).map(f => f.frequency)).toEqual(expected);
    expect(detect(audio, 48000, 3000).map(f => f.frequency)).toEqual(expected);
  });
});
