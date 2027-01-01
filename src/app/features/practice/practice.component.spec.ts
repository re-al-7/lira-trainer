import { signal } from '@angular/core';
import { TestBed, fakeAsync, flush, tick } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Subject } from 'rxjs';
import { AudioService } from '../../core/services/audio.service';
import { PitchDetectionService } from '../../core/services/pitch-detection.service';
import { ScoreService } from '../../core/services/score.service';
import { DetectedNote, noteFromMidi } from '../../core/models/note.model';
import { PracticeComponent } from './practice.component';

const REST = -1;

describe('PracticeComponent', () => {
  let strikes: Subject<DetectedNote>;

  function setup(mode: 'classic' | 'hero', midis: number[]): PracticeComponent {
    strikes = new Subject();
    const listening = signal(false);
    TestBed.configureTestingModule({
      imports: [PracticeComponent],
      providers: [
        provideRouter([]),
        {
          provide: AudioService, useValue: {
            isListening: listening, volume: signal(0), hasPermission: signal(true), error: signal(null),
            startListening: async () => listening.set(true), stopListening: () => listening.set(false),
          },
        },
        {
          provide: PitchDetectionService, useValue: {
            strikes$: strikes, detectedNote: signal(null), isDetecting: signal(false),
            startDetection: async () => {}, stopDetection: () => {},
          },
        },
      ],
    });
    TestBed.inject(ScoreService).currentScore.set({
      title: 'Prueba', bpm: 60, timeSignatureNumerator: 4, timeSignatureDenominator: 4, key: 'Do mayor',
      notes: midis.map((m, i) => ({
        note: noteFromMidi(Math.max(m, 0)), duration: 1, position: i, isRest: m === REST,
      })),
    });
    const fixture = TestBed.createComponent(PracticeComponent);
    fixture.componentInstance.setGameMode(mode);
    fixture.componentInstance.startPractice();
    tick();
    fixture.detectChanges();
    return fixture.componentInstance;
  }

  function strike(midi: number, timestamp = Date.now()): void {
    const note = noteFromMidi(midi);
    strikes.next({ note, detectedFrequency: note.frequency, cents: 0, clarity: 1, timestamp });
  }

  describe('modo clásico', () => {
    it('lleva al rango de la lira una partitura en octava 4 y avanza al tocarla', fakeAsync(() => {
      const c = setup('classic', [64, 62]);
      expect(c.currentNote()?.note.midi).toBe(76);
      strike(76);
      expect(c.currentIndex()).toBe(1);
      strike(74);
      expect(c.practiceState()).toBe('finished');
      expect(c.accuracy()).toBe(100);
      flush();
    }));

    it('exige un golpe por cada nota repetida', fakeAsync(() => {
      const c = setup('classic', [76, 76, 76]);
      strike(76);
      tick(3000);
      expect(c.correctCount()).toBe(1);
      expect(c.incorrectCount()).toBe(0);
      expect(c.currentIndex()).toBe(1);
      flush();
    }));

    it('distingue un sostenido de su nota natural', fakeAsync(() => {
      const c = setup('classic', [78, 76]);
      strike(77);
      expect(c.incorrectCount()).toBe(1);
      strike(78);
      expect(c.correctCount()).toBe(1);
      flush();
    }));

    it('acepta otra octava y lo avisa', fakeAsync(() => {
      const c = setup('classic', [76, 74]);
      strike(88);
      expect(c.correctCount()).toBe(1);
      expect(c.feedbackSub()).toBe('Octava 6 (esperada 5)');
      flush();
    }));

    it('salta los silencios, incluso al inicio y al final', fakeAsync(() => {
      const c = setup('classic', [REST, 76, REST, 74, REST]);
      expect(c.currentIndex()).toBe(1);
      strike(76);
      expect(c.currentIndex()).toBe(3);
      strike(74);
      expect(c.practiceState()).toBe('finished');
      flush();
    }));

    it('ignora los golpes en pausa', fakeAsync(() => {
      const c = setup('classic', [76, 74]);
      c.pausePractice();
      strike(76);
      expect(c.correctCount()).toBe(0);
      c.pausePractice();
      strike(76);
      expect(c.correctCount()).toBe(1);
      c.stopPractice();
      flush();
    }));
  });

  describe('modo hero', () => {
    it('asigna cada golpe a una sola nota, según el momento real del golpe', fakeAsync(() => {
      const c = setup('hero', [76, 76]); // deben sonar a los 2.5 s y 3.5 s
      tick(2600);
      strike(76, Date.now() - 100);
      expect(c.correctCount()).toBe(1);
      expect(c.heroFlash()).toBe('perfect');
      tick(1600);
      expect(c.correctCount()).toBe(1);
      expect(c.incorrectCount()).toBe(1);
      c.stopPractice();
      flush();
    }));
  });
});
