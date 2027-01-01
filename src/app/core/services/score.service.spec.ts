import { Midi } from '@tonejs/midi';
import { ScoreService } from './score.service';

describe('ScoreService', () => {
  it('conserva los sostenidos de un MIDI', async () => {
    const midi = new Midi();
    midi.addTrack().addNote({ midi: 78, time: 0, duration: 0.5 });
    const service = new ScoreService();
    await service.loadFromMidiFile(new File([midi.toArray()], 'x.mid'));
    expect(service.currentScore()?.notes[0].note).toEqual(jasmine.objectContaining({ name: 'Fa#', octave: 5, midi: 78 }));
  });

  it('interpreta las alteraciones de MusicXML, también al cruzar de octava', async () => {
    const note = (step: string, alter: number, octave: number) =>
      `<note><pitch><step>${step}</step><alter>${alter}</alter><octave>${octave}</octave></pitch><duration>4</duration></note>`;
    const xml = `<score-partwise><part><measure>${note('B', -1, 5)}${note('C', -1, 6)}</measure></part></score-partwise>`;
    const service = new ScoreService();
    await service.loadFromFile(new File([xml], 'x.xml'));
    expect(service.currentScore()?.notes.map(n => `${n.note.name}${n.note.octave}`)).toEqual(['La#5', 'Si5']);
  });
});
