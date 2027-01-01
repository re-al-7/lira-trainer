import { LYRE_NOTES, isSamePitchClass, noteFromMidi, octaveShiftForLyre } from './note.model';

describe('note.model', () => {
  it('noteFromMidi coincide con la tabla de la lira', () => {
    for (const expected of LYRE_NOTES) {
      const { frequency, ...rest } = noteFromMidi(expected.midi);
      const { frequency: tableFrequency, ...tableRest } = expected;
      expect(rest).toEqual(tableRest);
      expect(frequency).toBeCloseTo(tableFrequency, 0);
    }
  });

  it('isSamePitchClass ignora la octava pero no la alteración', () => {
    expect(isSamePitchClass(noteFromMidi(64), noteFromMidi(76))).toBeTrue();
    expect(isSamePitchClass(noteFromMidi(77), noteFromMidi(78))).toBeFalse();
  });

  it('octaveShiftForLyre lleva la melodía al rango de la lira', () => {
    expect(octaveShiftForLyre([60, 64, 67])).toBe(12);
    expect(octaveShiftForLyre([72, 76, 97])).toBe(0);
    expect(octaveShiftForLyre([])).toBe(0);
  });
});
