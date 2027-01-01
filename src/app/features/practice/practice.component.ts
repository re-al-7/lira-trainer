import {
  Component, OnInit, OnDestroy, ChangeDetectionStrategy,
  computed, signal
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { AudioService } from '../../core/services/audio.service';
import { PitchDetectionService } from '../../core/services/pitch-detection.service';
import { ScoreService } from '../../core/services/score.service';
import { FeedbackIndicatorComponent, FeedbackState } from '../../shared/components/feedback-indicator/feedback-indicator.component';
import { NoteDisplayComponent } from '../../shared/components/note-display/note-display.component';
import { VolumeMeterComponent } from '../../shared/components/volume-meter/volume-meter.component';
import { LiraDisplayComponent } from '../../shared/components/lira-display/lira-display.component';
import { CardModule } from 'primeng/card';
import { ButtonModule } from 'primeng/button';
import { ProgressBarModule } from 'primeng/progressbar';
import { TagModule } from 'primeng/tag';
import { BadgeModule } from 'primeng/badge';
import { DividerModule } from 'primeng/divider';
import { ScoreNote } from '../../core/models/score.model';
import { DetectedNote, isSamePitchClass, noteFromMidi, octaveShiftForLyre } from '../../core/models/note.model';
import { Subscription } from 'rxjs';

type PracticeState = 'idle' | 'playing' | 'paused' | 'finished';
type GameMode = 'classic' | 'hero';
type HeroNoteState = 'waiting' | 'falling' | 'hit' | 'missed' | 'done';

interface HeroNote {
  id: number;
  scoreNote: ScoreNote;
  noteName: string;
  laneIndex: number;
  hitTime: number;    // ms from game start when note should reach hit zone
  state: HeroNoteState;
  animDuration: number; // ms
  animDelay: number;    // ms (negative = start mid-animation to compensate late activation)
}

const DIATONIC_ORDER = ['Do', 'Re', 'Mi', 'Fa', 'Sol', 'La', 'Si'];

const LANE_COLORS: Record<string, string> = {
  'Do':   '#f87171',
  'Do#':  '#fca5a5',
  'Re':   '#fb923c',
  'Re#':  '#fdba74',
  'Mi':   '#facc15',
  'Fa':   '#4ade80',
  'Fa#':  '#86efac',
  'Sol':  '#00c4b4',
  'Sol#': '#5eead4',
  'La':   '#60a5fa',
  'La#':  '#93c5fd',
  'Si':   '#c084fc',
};

/** ms a note takes to fall from top to hit zone */
const FALL_DURATION = 2500;
/** ms tolerance for registering a hit (±) */
const HIT_WINDOW = 500;
/** ms offset before first note reaches hit zone (= FALL_DURATION so first note falls full length) */
const INTRO_OFFSET = FALL_DURATION;
/** ms que permanece en pantalla el resultado de cada golpe en modo clásico */
const FEEDBACK_DURATION = 600;

@Component({
  selector: 'app-practice',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CommonModule, RouterModule,
    FeedbackIndicatorComponent, NoteDisplayComponent, VolumeMeterComponent, LiraDisplayComponent,
    CardModule, ButtonModule, ProgressBarModule, TagModule, BadgeModule, DividerModule,
  ],
  templateUrl: './practice.component.html',
  styleUrls: ['./practice.component.scss'],
})
export class PracticeComponent implements OnInit, OnDestroy {

  // ── Shared state ───────────────────────────────────────────────
  readonly practiceState  = signal<PracticeState>('idle');
  readonly gameMode       = signal<GameMode>('hero');
  readonly currentIndex   = signal(0);
  readonly correctCount   = signal(0);
  readonly incorrectCount = signal(0);
  readonly feedback       = signal<FeedbackState>('idle');
  readonly feedbackSub    = signal<string | null>(null);

  // ── Hero mode state ────────────────────────────────────────────
  readonly heroNotes    = signal<HeroNote[]>([]);
  readonly heroScore    = signal(0);
  readonly heroCombo    = signal(0);
  readonly heroMaxCombo = signal(0);
  readonly heroFlash    = signal<'perfect' | 'good' | 'miss' | null>(null);

  private _allHeroNotes: HeroNote[] = [];
  private _gameStartTime = 0;
  private _heroInterval: ReturnType<typeof setInterval> | null = null;

  // ── Classic mode state ─────────────────────────────────────────
  private _feedbackTimeout: ReturnType<typeof setTimeout> | null = null;

  /** Golpes detectados mientras se practica; cada uno se evalúa una sola vez */
  private _strikes: Subscription | null = null;

  constructor(
    public audio: AudioService,
    public pitch: PitchDetectionService,
    public score: ScoreService,
  ) {}

  // ── Computed ───────────────────────────────────────────────────

  /** Notas de la partitura, llevadas a la octava en que la lira puede tocarlas */
  readonly notes = computed((): ScoreNote[] => {
    const notes = this.score.currentScore()?.notes ?? [];
    const shift = octaveShiftForLyre(notes.filter(n => !n.isRest).map(n => n.note.midi));
    if (shift === 0) return notes;
    return notes.map(n => n.isRest ? n : { ...n, note: noteFromMidi(n.note.midi + shift) });
  });

  readonly currentNote = computed((): ScoreNote | null =>
    this.notes()[this.currentIndex()] ?? null
  );

  readonly progress = computed(() => {
    const total = this.notes().length;
    if (total === 0) return 0;
    return Math.round((this.currentIndex() / total) * 100);
  });

  readonly accuracy = computed(() => {
    const total = this.correctCount() + this.incorrectCount();
    if (total === 0) return 0;
    return Math.round((this.correctCount() / total) * 100);
  });

  readonly hasScore = computed(() => !!this.score.currentScore());

  /** Unique note names in current score, sorted diatonically */
  readonly heroLanes = computed(() => {
    const seen = new Set<string>();
    const lanes: string[] = [];
    for (const n of this.notes()) {
      if (!n.isRest && !seen.has(n.note.name)) {
        seen.add(n.note.name);
        lanes.push(n.note.name);
      }
    }
    lanes.sort((a, b) => {
      const ai = DIATONIC_ORDER.findIndex(d => a === d || a.startsWith(d));
      const bi = DIATONIC_ORDER.findIndex(d => b === d || b.startsWith(d));
      return ai - bi;
    });
    return lanes;
  });

  getLaneColor(name: string): string {
    return LANE_COLORS[name] ?? '#ffffff';
  }

  trackHeroNote(_: number, note: HeroNote): number {
    return note.id;
  }

  flashLabel(): string {
    const f = this.heroFlash();
    if (f === 'perfect') return '¡PERFECTO!';
    if (f === 'good')    return '¡BIEN!';
    if (f === 'miss')    return '¡FALLA!';
    return '';
  }

  // ── Lifecycle ──────────────────────────────────────────────────

  ngOnInit(): void {}

  ngOnDestroy(): void {
    this._stopAll();
  }

  // ── Actions ────────────────────────────────────────────────────

  setGameMode(mode: GameMode): void {
    if (this.practiceState() === 'idle') this.gameMode.set(mode);
  }

  async startPractice(): Promise<void> {
    this.currentIndex.set(0);
    this.correctCount.set(0);
    this.incorrectCount.set(0);
    this.feedback.set('idle');

    await this.audio.startListening();
    if (!this.audio.isListening()) return;
    await this.pitch.startDetection();

    this.practiceState.set('playing');

    if (this.gameMode() === 'hero') {
      this._initHeroGame();
    } else {
      this._skipRests();
    }
    if (this.practiceState() === 'playing') this._listenStrikes();
  }

  pausePractice(): void {
    if (this.practiceState() === 'playing') {
      this.practiceState.set('paused');
      this._stopListeningStrikes();
      this._stopHeroInterval();
    } else if (this.practiceState() === 'paused') {
      this.practiceState.set('playing');
      if (this.gameMode() === 'hero') {
        this._heroInterval = setInterval(() => this._heroTick(), 50);
      }
      this._listenStrikes();
    }
  }

  stopPractice(): void {
    this._stopAll();
    this.practiceState.set('idle');
    this.feedback.set('idle');
    this.heroNotes.set([]);
    this._allHeroNotes = [];
    this.heroScore.set(0);
    this.heroCombo.set(0);
  }

  restartPractice(): void {
    this.stopPractice();
    setTimeout(() => this.startPractice(), 300);
  }

  // ── Golpes ─────────────────────────────────────────────────────

  private _listenStrikes(): void {
    this._stopListeningStrikes();
    this._strikes = this.pitch.strikes$.subscribe(strike => {
      if (this.gameMode() === 'hero') {
        this._tryHit(strike);
      } else {
        this._checkNote(strike);
      }
    });
  }

  private _stopListeningStrikes(): void {
    this._strikes?.unsubscribe();
    this._strikes = null;
  }

  // ── Hero game ──────────────────────────────────────────────────

  private _initHeroGame(): void {
    const score = this.score.currentScore();
    if (!score) return;

    this.heroScore.set(0);
    this.heroCombo.set(0);
    this.heroMaxCombo.set(0);
    this._gameStartTime = Date.now();

    const bpm = score.bpm || 80;
    const msPerBeat = (60 / bpm) * 1000;
    const lanes = this.heroLanes();

    // Build all hero notes with absolute hit times (offset by INTRO_OFFSET)
    this._allHeroNotes = this.notes()
      .filter(n => !n.isRest)
      .map((note, i) => ({
        id: i,
        scoreNote: note,
        noteName: note.note.name,
        laneIndex: lanes.indexOf(note.note.name),
        hitTime: INTRO_OFFSET + note.position * msPerBeat,
        state: 'waiting' as HeroNoteState,
        animDuration: FALL_DURATION,
        animDelay: 0,
      }));

    this.heroNotes.set([]);
    this._heroInterval = setInterval(() => this._heroTick(), 50);
  }

  private _heroTick(): void {
    const elapsed = Date.now() - this._gameStartTime;
    let needsUpdate = false;

    for (const note of this._allHeroNotes) {
      // Activate notes that should start falling
      if (note.state === 'waiting' && elapsed >= note.hitTime - FALL_DURATION) {
        const late = elapsed - (note.hitTime - FALL_DURATION);
        note.animDelay = -late; // compensate for interval jitter
        note.state = 'falling';
        needsUpdate = true;
      }
      // Miss notes whose window has closed
      if (note.state === 'falling' && elapsed > note.hitTime + HIT_WINDOW) {
        note.state = 'missed';
        this.incorrectCount.update(c => c + 1);
        this.heroCombo.set(0);
        this._showFlash('miss');
        this._scheduleRemove(note, 600);
        needsUpdate = true;
      }
    }

    if (needsUpdate) this._syncHeroNotes();

    // Check if all notes are resolved
    if (
      this._allHeroNotes.length > 0 &&
      this._allHeroNotes.every(n => n.state !== 'waiting' && n.state !== 'falling')
    ) {
      this._stopHeroInterval();
      setTimeout(() => this._finishGame(), 1500);
    }
  }

  /** Asigna el golpe a la nota igual más cercana en el tiempo, si hay alguna en ventana */
  private _tryHit(strike: DetectedNote): void {
    const elapsed = strike.timestamp - this._gameStartTime;
    const distance = (n: HeroNote) => Math.abs(elapsed - n.hitTime);
    const [note] = this._allHeroNotes
      .filter(n => n.state === 'falling' && distance(n) <= HIT_WINDOW && isSamePitchClass(n.scoreNote.note, strike.note))
      .sort((a, b) => distance(a) - distance(b));
    if (!note) return;

    note.state = 'hit';
    const isPerfect = distance(note) < 200;
    const combo = this.heroCombo() + 1;
    this.heroCombo.set(combo);
    this.heroMaxCombo.update(m => Math.max(m, combo));
    this.heroScore.update(s => s + (isPerfect ? 300 : 100) * Math.min(combo, 4));
    this.correctCount.update(c => c + 1);
    this._showFlash(isPerfect ? 'perfect' : 'good');
    this._scheduleRemove(note, 300);
    this._syncHeroNotes();
  }

  private _syncHeroNotes(): void {
    this.heroNotes.set(
      this._allHeroNotes.filter(n =>
        n.state === 'falling' || n.state === 'hit' || n.state === 'missed'
      )
    );
  }

  private _scheduleRemove(note: HeroNote, delay: number): void {
    setTimeout(() => {
      note.state = 'done';
      this.heroNotes.update(ns => ns.filter(n => n.id !== note.id));
    }, delay);
  }

  private _showFlash(type: 'perfect' | 'good' | 'miss'): void {
    this.heroFlash.set(type);
    setTimeout(() => this.heroFlash.set(null), 500);
  }

  private _finishGame(): void {
    this._stopListeningStrikes();
    this.pitch.stopDetection();
    this.audio.stopListening();
    this.practiceState.set('finished');
  }

  private _stopHeroInterval(): void {
    if (this._heroInterval !== null) {
      clearInterval(this._heroInterval);
      this._heroInterval = null;
    }
  }

  // ── Classic mode ───────────────────────────────────────────────

  private _checkNote(strike: DetectedNote): void {
    const expected = this.currentNote()?.note;
    if (!expected) return;

    if (!isSamePitchClass(strike.note, expected)) {
      this.incorrectCount.update(c => c + 1);
      this._showFeedback('incorrect', `Toca: ${expected.name}${expected.octave}`);
      return;
    }

    // Cualquier octava vale: se avisa, pero la nota cuenta como correcta
    const otherOctave = strike.note.octave !== expected.octave;
    this.correctCount.update(c => c + 1);
    this._showFeedback('correct', otherOctave
      ? `Octava ${strike.note.octave} (esperada ${expected.octave})`
      : null);
    this.currentIndex.update(i => i + 1);
    this._skipRests();
  }

  /** Avanza hasta la próxima nota que se toca; si no quedan, termina */
  private _skipRests(): void {
    while (this.currentNote()?.isRest) this.currentIndex.update(i => i + 1);
    if (!this.currentNote()) this._finishClassic();
  }

  private _showFeedback(state: FeedbackState, detail: string | null): void {
    this._clearFeedbackTimeout();
    this.feedback.set(state);
    this.feedbackSub.set(detail);
    this._feedbackTimeout = setTimeout(() => {
      this.feedback.set('idle');
      this.feedbackSub.set(null);
    }, FEEDBACK_DURATION);
  }

  private _clearFeedbackTimeout(): void {
    if (this._feedbackTimeout !== null) {
      clearTimeout(this._feedbackTimeout);
      this._feedbackTimeout = null;
    }
  }

  private _finishClassic(): void {
    this._stopListeningStrikes();
    this._clearFeedbackTimeout();
    this.pitch.stopDetection();
    this.audio.stopListening();
    this.practiceState.set('finished');
    this.feedback.set('idle');
  }

  private _stopAll(): void {
    this._stopListeningStrikes();
    this._clearFeedbackTimeout();
    this._stopHeroInterval();
    this.pitch.stopDetection();
    this.audio.stopListening();
  }
}
