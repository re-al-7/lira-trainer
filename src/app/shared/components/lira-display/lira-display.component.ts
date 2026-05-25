import { Component, Input, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Note, LYRE_DIATONIC_NOTES } from '../../../core/models/note.model';

interface BarDef {
  note: Note;
  x: number;
  y: number;
  h: number;
  cx: number;
}

const BAR_W = 28;
const BAR_GAP = 5;
const PAD = 16;
const MAX_H = 108;
const MIN_H = 55;
const BASE_Y = 128;
const TOTAL = LYRE_DIATONIC_NOTES.length - 1; // 15

@Component({
  selector: 'app-lira-display',
  standalone: true,
  imports: [CommonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './lira-display.component.scss',
  template: `
    <div class="lira-wrap">
      <svg viewBox="0 0 560 168" class="lira-svg" xmlns="http://www.w3.org/2000/svg" aria-label="Teclado de la lira">
        <defs>
          <filter id="ld-glow-a" x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation="3.5" result="b"/>
            <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
          </filter>
          <filter id="ld-glow-t" x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation="3.5" result="b"/>
            <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
          </filter>
        </defs>

        <!-- Base line -->
        <line x1="8" [attr.y1]="BASE_Y" x2="552" [attr.y2]="BASE_Y"
              stroke="var(--app-border)" stroke-width="1"/>

        <!-- Octave separators -->
        <line [attr.x1]="sep1X" y1="12" [attr.x2]="sep1X" [attr.y2]="BASE_Y"
              stroke="var(--app-border)" stroke-width="1" stroke-dasharray="4 3"/>
        <line [attr.x1]="sep2X" y1="12" [attr.x2]="sep2X" [attr.y2]="BASE_Y"
              stroke="var(--app-border)" stroke-width="1" stroke-dasharray="4 3"/>

        <!-- Bars + labels -->
        <g *ngFor="let b of bars">
          <rect
            [attr.x]="b.x"
            [attr.y]="b.y"
            [attr.width]="BAR_W"
            [attr.height]="b.h"
            rx="3"
            [ngClass]="{
              'ld-bar': true,
              'ld-bar--active': isActive(b.note),
              'ld-bar--target': isTarget(b.note),
              'ld-bar--both':   isActive(b.note) && isTarget(b.note)
            }"
          />
          <text
            [attr.x]="b.cx"
            [attr.y]="BASE_Y + 14"
            text-anchor="middle"
            [ngClass]="{
              'ld-label': true,
              'ld-label--active': isActive(b.note),
              'ld-label--target': isTarget(b.note)
            }"
          >{{ b.note.name }}</text>
          <text [attr.x]="b.cx" [attr.y]="BASE_Y + 26" text-anchor="middle" class="ld-oct">
            {{ b.note.octave }}
          </text>
        </g>

        <!-- Octave group labels -->
        <text [attr.x]="oct5mid" [attr.y]="BASE_Y + 40" text-anchor="middle" class="ld-oct-group">Oct. 5</text>
        <text [attr.x]="oct6mid" [attr.y]="BASE_Y + 40" text-anchor="middle" class="ld-oct-group">Oct. 6</text>
        <text [attr.x]="oct7mid" [attr.y]="BASE_Y + 40" text-anchor="middle" class="ld-oct-group">7</text>
      </svg>

      <!-- Legend (visible only when notes are highlighted) -->
      <div class="ld-legend" *ngIf="targetNote || activeNote">
        <span class="ld-legend__item ld-legend__item--active" *ngIf="activeNote && !targetNote">
          <span class="ld-legend__dot ld-legend__dot--active"></span>Nota detectada
        </span>
        <span class="ld-legend__item ld-legend__item--target" *ngIf="targetNote && !activeNote">
          <span class="ld-legend__dot ld-legend__dot--target"></span>Nota objetivo
        </span>
        <ng-container *ngIf="targetNote && activeNote">
          <span class="ld-legend__item">
            <span class="ld-legend__dot ld-legend__dot--target"></span>Objetivo
          </span>
          <span class="ld-legend__item">
            <span class="ld-legend__dot ld-legend__dot--active"></span>Detectada
          </span>
          <span class="ld-legend__item" *ngIf="isActive(targetNote)">
            <span class="ld-legend__dot ld-legend__dot--both"></span>¡Correcta!
          </span>
        </ng-container>
      </div>
    </div>
  `,
})
export class LiraDisplayComponent {
  @Input() activeNote: Note | null = null;
  @Input() targetNote: Note | null = null;

  readonly BASE_Y = BASE_Y;
  readonly BAR_W = BAR_W;

  readonly bars: BarDef[] = LYRE_DIATONIC_NOTES.map((note, i) => {
    const x = PAD + i * (BAR_W + BAR_GAP);
    const h = Math.round(MAX_H - (MAX_H - MIN_H) * i / TOTAL);
    return { note, x, y: BASE_Y - h, h, cx: x + BAR_W / 2 };
  });

  // Octave separator X positions
  readonly sep1X = PAD + 7 * (BAR_W + BAR_GAP) - BAR_GAP / 2; // between oct5 and oct6
  readonly sep2X = PAD + 14 * (BAR_W + BAR_GAP) - BAR_GAP / 2; // between oct6 and oct7

  // Octave group label centers
  readonly oct5mid = (this.bars[0].cx + this.bars[6].cx) / 2;
  readonly oct6mid = (this.bars[7].cx + this.bars[13].cx) / 2;
  readonly oct7mid = (this.bars[14].cx + this.bars[15].cx) / 2;

  isActive(note: Note): boolean {
    return !!(this.activeNote && this.activeNote.midi === note.midi);
  }

  isTarget(note: Note): boolean {
    return !!(this.targetNote && this.targetNote.midi === note.midi);
  }
}
