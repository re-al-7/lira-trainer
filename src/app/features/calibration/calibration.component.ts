import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, computed, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { ButtonModule } from 'primeng/button';
import { CardModule } from 'primeng/card';
import { Subscription } from 'rxjs';
import { AudioService } from '../../core/services/audio.service';
import { CalibrationService } from '../../core/services/calibration.service';
import { PitchDetectionService } from '../../core/services/pitch-detection.service';
import { KeyFrequencies, LyreKeyConfig, centsBetween, matchesKey, nearestKey, withoutKey } from '../../core/models/lyre-key.model';
import { LiraDisplayComponent } from '../../shared/components/lira-display/lira-display.component';
import { VolumeMeterComponent } from '../../shared/components/volume-meter/volume-meter.component';

type Step = 'intro' | 'measuring' | 'done';

/** Semitonos extra que se escuchan, por si la lira está muy desafinada */
const LISTEN_MARGIN = 2;

/** Asistente que mide la frecuencia real de cada tecla, de grave a aguda */
@Component({
  selector: 'app-calibration',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, RouterModule, ButtonModule, CardModule, LiraDisplayComponent, VolumeMeterComponent],
  templateUrl: './calibration.component.html',
  styleUrl: './calibration.component.scss',
})
export class CalibrationComponent implements OnInit, OnDestroy {
  readonly step = signal<Step>('intro');
  readonly keys = signal<LyreKeyConfig[]>([]);
  readonly index = signal(0);
  readonly measured = signal<KeyFrequencies>({});
  /** Tecla que sonó en lugar de la pedida */
  readonly wrongKey = signal<LyreKeyConfig | null>(null);
  readonly savedToBrowser = signal(true);

  readonly current = computed((): LyreKeyConfig | null =>
    this.step() === 'measuring' ? this.keys()[this.index()] ?? null : null
  );
  readonly measuredCount = computed(() => Object.keys(this.measured()).length);
  readonly progress = computed(() => this.keys().length ? 100 * this.index() / this.keys().length : 0);

  /** Resultado por tecla: el recién medido o, al entrar, el guardado */
  readonly results = computed(() => {
    const frequencies = this.calibration.calibration()?.frequencies ?? {};
    return this.keys().map(key => ({
      label: this.label(key),
      frequency: frequencies[key.midi] ?? null,
      cents: frequencies[key.midi] ? Math.round(centsBetween(frequencies[key.midi], key.frequency)) : null,
    }));
  });

  private strikes: Subscription | null = null;
  /** Se salió de la página mientras el navegador pedía permiso para el micrófono */
  private destroyed = false;

  constructor(
    public audio: AudioService,
    public calibration: CalibrationService,
    private pitch: PitchDetectionService,
  ) {}

  async ngOnInit(): Promise<void> {
    this.keys.set(await this.pitch.getKeys());
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.stopListening();
  }

  label(key: LyreKeyConfig): string {
    return `${key.name}${key.octave}`;
  }

  async start(): Promise<void> {
    await this.audio.startListening();
    if (this.destroyed) this.audio.stopListening();
    if (!this.audio.isListening()) return;
    await this.pitch.startDetection(LISTEN_MARGIN);

    this.index.set(0);
    this.measured.set({});
    this.wrongKey.set(null);
    this.step.set('measuring');
    this.strikes = this.pitch.rawStrikes$.subscribe(s => this.onStrike(s.frequency));
  }

  skip(): void {
    this.advance();
  }

  /** Vuelve a la tecla anterior para medirla de nuevo */
  back(): void {
    this.index.update(i => Math.max(0, i - 1));
    const midi = this.keys()[this.index()].midi;
    this.measured.update(m => withoutKey(m, midi));
    this.wrongKey.set(null);
  }

  cancel(): void {
    this.stopListening();
    this.step.set('intro');
  }

  private onStrike(frequency: number): void {
    const key = this.current();
    if (!key) return;

    if (!matchesKey(this.keys(), this.measured(), key, frequency)) {
      this.wrongKey.set(nearestKey(this.keys(), this.measured(), frequency));
      return;
    }
    this.measured.update(m => ({ ...m, [key.midi]: frequency }));
    this.advance();
  }

  private advance(): void {
    this.wrongKey.set(null);
    this.index.update(i => i + 1);
    if (this.index() < this.keys().length) return;

    this.stopListening();
    // Si se saltaron todas, se conserva la calibración anterior
    if (this.measuredCount() === 0) {
      this.step.set('intro');
      return;
    }
    this.savedToBrowser.set(this.calibration.save(this.measured()));
    this.step.set('done');
  }

  private stopListening(): void {
    this.strikes?.unsubscribe();
    this.strikes = null;
    this.pitch.stopDetection();
    this.audio.stopListening();
  }
}
