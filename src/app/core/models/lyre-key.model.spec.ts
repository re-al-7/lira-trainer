import {
  KeyFrequencies, calibrateKeys, centsBetween, defaultLyreKeys, matchesKey, nearestKey, overallOffset,
} from './lyre-key.model';

const keys = defaultLyreKeys();
const key = (midi: number) => keys.find(k => k.midi === midi)!;
const detuned = (midi: number, cents: number) => key(midi).frequency * Math.pow(2, cents / 1200);
const classify = (list: typeof keys, f: number) => list.find(k => f >= k.rangeMin && f < k.rangeMax)?.midi;

describe('lyre-key.model', () => {
  it('sin mediciones deja las teclas como estaban', () => {
    expect(calibrateKeys(keys, {})).toBe(keys);
  });

  it('reconoce una tecla desafinada más de medio semitono solo tras calibrar', () => {
    const measured: KeyFrequencies = {};
    for (const k of keys) measured[k.midi] = detuned(k.midi, k.midi % 2 ? 58 : 46);
    expect(classify(keys, measured[73])).toBe(74);

    const calibrated = calibrateKeys(keys, measured);
    for (const k of keys) {
      for (const drift of [-15, 0, 15]) {
        expect(classify(calibrated, measured[k.midi] * Math.pow(2, drift / 1200))).toBe(k.midi);
      }
    }
    expect(calibrated.map(k => k.frequency)).toEqual(keys.map(k => k.frequency));
  });

  it('estima las teclas sin medir con la desafinación general', () => {
    const measured = { 72: detuned(72, 55), 74: detuned(74, 56), 79: detuned(79, 57) };
    expect(overallOffset(keys, measured)).toBeCloseTo(56, 5);
    expect(classify(calibrateKeys(keys, measured), detuned(90, 56))).toBe(90);
  });

  it('no asigna a las teclas vecinas el hueco de una tecla desactivada', () => {
    const withoutCSharp = keys.filter(k => k.midi !== 73);
    const calibrated = calibrateKeys(withoutCSharp, { 72: detuned(72, 0) });
    expect(classify(calibrated, detuned(73, 0))).toBeUndefined();
  });

  it('matchesKey acepta la tecla pedida y rechaza la vecina', () => {
    expect(matchesKey(keys, {}, key(76), detuned(76, 40))).toBeTrue();
    expect(matchesKey(keys, {}, key(76), detuned(77, 0))).toBeFalse();
    const measured = { 72: detuned(72, 50), 73: detuned(73, 50) };
    expect(matchesKey(keys, measured, key(74), detuned(74, 90))).toBeTrue();
    expect(nearestKey(keys, measured, detuned(75, 45)).midi).toBe(75);
  });

  it('matchesKey rechaza la repetición de la tecla anterior', () => {
    const measured = { 72: detuned(72, 50) };
    expect(centsBetween(measured[72], key(73).frequency)).toBeCloseTo(-50, 0);
    expect(matchesKey(keys, measured, key(73), measured[72])).toBeFalse();
  });
});
