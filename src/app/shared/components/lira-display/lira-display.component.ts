import { Component, Input, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Note, LYRE_DIATONIC_NOTES, LYRE_NOTES } from '../../../core/models/note.model';

interface BarDef {
  note: Note;
  x: number;
  y: number;  // = TOP_Y (barra cuelga hacia abajo)
  h: number;
  cx: number;
}

interface AccDef {
  note: Note;
  x: number;
  y: number;  // = TOP_Y
  h: number;
  cx: number;
}

const NAT_W   = 26;   // ancho barra natural
const NAT_GAP = 4;    // hueco entre naturales
const NAT_X0  = 34;   // x de la primera natural
const ACC_W   = 18;   // ancho barra cromática
const TOP_Y   = 42;   // y donde empiezan todas las barras
const MAX_H   = 90;   // altura barra natural más grave (Do5)
const MIN_H   = 50;   // altura barra natural más aguda (Re7)
const TOTAL   = LYRE_DIATONIC_NOTES.length - 1; // 15 → 16 barras

// Índice de la natural IZQUIERDA de cada accidental (entre nat[i] y nat[i+1])
// Do#5 Re#5  Fa#5 Sol#5 La#5   Do#6 Re#6  Fa#6 Sol#6 La#6  Do#7
const ACC_BETWEEN = [0, 1, 3, 4, 5, 7, 8, 10, 11, 12, 14];

@Component({
  selector: 'app-lira-display',
  standalone: true,
  imports: [CommonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  styleUrl: './lira-display.component.scss',
  template: `
    <div class="lira-wrap">
      <svg viewBox="0 0 560 192" class="lira-svg" xmlns="http://www.w3.org/2000/svg"
           aria-label="Lira de percusión (glockenspiel)">
        <defs>
          <!-- Gradiente metálico para barras naturales -->
          <linearGradient id="ld-metal-nat" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%"   stop-color="rgba(108,118,132,0.55)"/>
            <stop offset="22%"  stop-color="rgba(195,202,214,0.88)"/>
            <stop offset="55%"  stop-color="rgba(208,214,224,0.92)"/>
            <stop offset="78%"  stop-color="rgba(184,192,206,0.82)"/>
            <stop offset="100%" stop-color="rgba(98,108,122,0.52)"/>
          </linearGradient>
          <!-- Gradiente metálico para barras cromáticas (más oscuras) -->
          <linearGradient id="ld-metal-acc" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%"   stop-color="rgba(62,70,82,0.70)"/>
            <stop offset="35%"  stop-color="rgba(110,118,132,0.88)"/>
            <stop offset="65%"  stop-color="rgba(105,114,128,0.85)"/>
            <stop offset="100%" stop-color="rgba(55,62,75,0.65)"/>
          </linearGradient>
          <!-- Glow para nota detectada -->
          <filter id="ld-glow-a" x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation="4" result="b"/>
            <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
          </filter>
          <!-- Glow para nota objetivo -->
          <filter id="ld-glow-t" x="-40%" y="-40%" width="180%" height="180%">
            <feGaussianBlur stdDeviation="4" result="b"/>
            <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
          </filter>
        </defs>

        <!-- ═══════════════════════════════════════════
             MARCO (doble trazo → efecto tubo metálico)
        ═══════════════════════════════════════════ -->
        <!-- Brazos + arco (U abierta por abajo) -->
        <path d="M 10,172 L 10,30 Q 280,4 550,30 L 550,172"
              fill="none" stroke="var(--app-border)" stroke-width="16" stroke-linejoin="round"/>
        <path d="M 10,172 L 10,30 Q 280,4 550,30 L 550,172"
              fill="none" stroke="var(--app-surface-2)" stroke-width="9" stroke-linejoin="round"/>
        <!-- Brillo en el vértice del arco -->
        <path d="M 90,18 Q 280,7 470,18"
              fill="none" stroke="rgba(255,255,255,0.09)" stroke-width="5" stroke-linecap="round"/>
        <!-- Pernos en la unión arco-brazo -->
        <circle cx="10"  cy="30" r="6" fill="var(--app-surface-2)" stroke="var(--app-border)" stroke-width="1.5"/>
        <circle cx="550" cy="30" r="6" fill="var(--app-surface-2)" stroke="var(--app-border)" stroke-width="1.5"/>
        <circle cx="10"  cy="30" r="2" fill="var(--app-border)"/>
        <circle cx="550" cy="30" r="2" fill="var(--app-border)"/>
        <!-- Base inferior -->
        <rect x="10" y="163" width="540" height="9" rx="4.5"
              fill="var(--app-surface-2)" stroke="var(--app-border)" stroke-width="1.5"/>
        <!-- Mango central -->
        <rect x="252" y="172" width="56" height="14" rx="7"
              fill="var(--app-surface-2)" stroke="var(--app-border)" stroke-width="1.5"/>
        <rect x="258" y="175" width="44" height="5" rx="2.5"
              fill="rgba(255,255,255,0.06)"/>
        <!-- Riel de suspensión superior -->
        <line x1="26" y1="41" x2="534" y2="41"
              stroke="var(--app-border)" stroke-width="2.5" opacity="0.55"/>

        <!-- ═══════════════════════════════════════════
             BARRAS NATURALES (fila de atrás, interactivas)
        ═══════════════════════════════════════════ -->
        <g *ngFor="let b of bars">
          <!-- Sombra -->
          <rect [attr.x]="b.x + 2" [attr.y]="b.y + 1"
                [attr.width]="NAT_W" [attr.height]="b.h"
                rx="2" fill="rgba(0,0,0,0.20)"/>
          <!-- Barra principal -->
          <rect [attr.x]="b.x" [attr.y]="b.y"
                [attr.width]="NAT_W" [attr.height]="b.h"
                rx="2"
                [ngClass]="{
                  'ld-bar':        true,
                  'ld-bar--active': isActive(b.note),
                  'ld-bar--target': isTarget(b.note),
                  'ld-bar--both':   isActive(b.note) && isTarget(b.note)
                }"/>
          <!-- Brillo lateral (se oculta al activarse via [attr.fill-opacity]) -->
          <rect [attr.x]="b.x + 1" [attr.y]="b.y + 2"
                width="5" [attr.height]="b.h - 4"
                rx="1" fill="rgba(255,255,255,0.15)"
                [attr.fill-opacity]="(isActive(b.note) || isTarget(b.note)) ? 0 : 1"/>
          <!-- Agujeros de montaje en puntos nodales (22.4 % y 77.6 %) -->
          <circle [attr.cx]="b.cx" [attr.cy]="b.y + b.h * 0.224" r="3.2"
                  [ngClass]="{ 'ld-hole': true, 'ld-hole--lit': isActive(b.note) || isTarget(b.note) }"/>
          <circle [attr.cx]="b.cx" [attr.cy]="b.y + b.h * 0.776" r="3.2"
                  [ngClass]="{ 'ld-hole': true, 'ld-hole--lit': isActive(b.note) || isTarget(b.note) }"/>
          <!-- Etiqueta grabada al pie -->
          <text [attr.x]="b.cx" y="147" text-anchor="middle"
                [ngClass]="{ 'ld-label': true, 'ld-label--active': isActive(b.note), 'ld-label--target': isTarget(b.note) }"
          >{{ b.note.name }}</text>
          <text [attr.x]="b.cx" y="158" text-anchor="middle" class="ld-oct"
          >{{ b.note.octave }}</text>
        </g>

        <!-- Separadores de octava -->
        <line [attr.x1]="sep1X" y1="45" [attr.x2]="sep1X" y2="134"
              stroke="var(--app-accent)" stroke-width="1" stroke-dasharray="4 3" opacity="0.4"/>
        <line [attr.x1]="sep2X" y1="45" [attr.x2]="sep2X" y2="134"
              stroke="var(--app-accent)" stroke-width="1" stroke-dasharray="4 3" opacity="0.4"/>

        <!-- ═══════════════════════════════════════════
             BARRAS CROMÁTICAS (fila de adelante)
             Se dibujan encima de las naturales, como teclas negras
        ═══════════════════════════════════════════ -->
        <g *ngFor="let a of accidentals">
          <!-- Sombra -->
          <rect [attr.x]="a.x + 1" [attr.y]="a.y + 1"
                [attr.width]="ACC_W" [attr.height]="a.h"
                rx="2" fill="rgba(0,0,0,0.28)"/>
          <!-- Barra cromática -->
          <rect [attr.x]="a.x" [attr.y]="a.y"
                [attr.width]="ACC_W" [attr.height]="a.h"
                rx="2"
                [ngClass]="{
                  'ld-bar-acc':    true,
                  'ld-bar--active': isActive(a.note),
                  'ld-bar--target': isTarget(a.note),
                  'ld-bar--both':   isActive(a.note) && isTarget(a.note)
                }"/>
          <!-- Brillo lateral -->
          <rect [attr.x]="a.x + 1" [attr.y]="a.y + 2"
                width="4" [attr.height]="a.h - 4"
                rx="1" fill="rgba(255,255,255,0.09)"/>
          <!-- Agujeros de montaje -->
          <circle [attr.cx]="a.cx" [attr.cy]="a.y + a.h * 0.25" r="2.5" class="ld-hole"/>
          <circle [attr.cx]="a.cx" [attr.cy]="a.y + a.h * 0.75" r="2.5" class="ld-hole"/>
        </g>
      </svg>

      <!-- Leyenda -->
      <div class="ld-legend" *ngIf="targetNote || activeNote">
        <span class="ld-legend__item" *ngIf="activeNote && !targetNote">
          <span class="ld-legend__dot ld-legend__dot--active"></span>Nota detectada
        </span>
        <span class="ld-legend__item" *ngIf="targetNote && !activeNote">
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

  readonly TOP_Y = TOP_Y;
  readonly NAT_W = NAT_W;
  readonly ACC_W = ACC_W;

  readonly bars: BarDef[] = LYRE_DIATONIC_NOTES.map((note, i) => {
    const x = NAT_X0 + i * (NAT_W + NAT_GAP);
    const h = Math.round(MAX_H - (MAX_H - MIN_H) * i / TOTAL);
    return { note, x, y: TOP_Y, h, cx: x + NAT_W / 2 };
  });

  // 11 barras cromáticas, centradas entre sus naturales adyacentes
  readonly accidentals: AccDef[] = LYRE_NOTES.filter(n => n.accidental).map((note, i) => {
    const natIdx = ACC_BETWEEN[i];
    const cx  = Math.round(NAT_X0 + (natIdx + 0.5) * (NAT_W + NAT_GAP) + NAT_W / 2);
    const natH = MAX_H - (MAX_H - MIN_H) * (natIdx + 0.5) / TOTAL;
    const h   = Math.max(28, Math.round(natH * 0.60));
    return { note, x: cx - Math.floor(ACC_W / 2), y: TOP_Y, h, cx };
  });

  // Separadores entre Oct5-Oct6 (entre índice 6 y 7) y Oct6-Oct7 (entre 13 y 14)
  readonly sep1X = NAT_X0 + 7  * (NAT_W + NAT_GAP) - NAT_GAP / 2;
  readonly sep2X = NAT_X0 + 14 * (NAT_W + NAT_GAP) - NAT_GAP / 2;

  isActive(note: Note): boolean {
    return !!(this.activeNote && this.activeNote.midi === note.midi);
  }

  isTarget(note: Note): boolean {
    return !!(this.targetNote && this.targetNote.midi === note.midi);
  }
}
