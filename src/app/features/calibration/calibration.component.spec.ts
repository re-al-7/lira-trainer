import { signal } from '@angular/core';
import { ComponentFixture, TestBed, fakeAsync, flush, tick } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { Subject } from 'rxjs';
import { Strike } from '../../core/audio/strike-detector';
import { defaultLyreKeys } from '../../core/models/lyre-key.model';
import { AudioService } from '../../core/services/audio.service';
import { CalibrationService } from '../../core/services/calibration.service';
import { PitchDetectionService } from '../../core/services/pitch-detection.service';
import { CalibrationComponent } from './calibration.component';

describe('CalibrationComponent', () => {
  const keys = defaultLyreKeys().slice(0, 3); // Do5, Do#5, Re5
  const listening = signal(false);
  let strikes: Subject<Strike>;
  let fixture: ComponentFixture<CalibrationComponent>;
  let c: CalibrationComponent;

  const strike = (frequency: number) => {
    strikes.next({ frequency, clarity: 1, latencyMs: 90 });
    fixture.detectChanges();
  };
  const text = () => (fixture.nativeElement as HTMLElement).textContent!.replace(/\s+/g, ' ');

  beforeEach(fakeAsync(() => {
    localStorage.removeItem('lira-calibration');
    strikes = new Subject();
    listening.set(false);
    TestBed.configureTestingModule({
      imports: [CalibrationComponent],
      providers: [
        provideRouter([]),
        {
          provide: AudioService, useValue: {
            isListening: listening, volume: signal(0), error: signal(null),
            startListening: async () => listening.set(true), stopListening: () => listening.set(false),
          },
        },
        {
          provide: PitchDetectionService, useValue: {
            getKeys: async () => keys, rawStrikes$: strikes,
            startDetection: async () => {}, stopDetection: () => {},
          },
        },
      ],
    });
    fixture = TestBed.createComponent(CalibrationComponent);
    c = fixture.componentInstance;
    fixture.detectChanges();
    tick();
    c.start();
    tick();
    fixture.detectChanges();
    flush();
  }));

  afterEach(() => localStorage.removeItem('lira-calibration'));

  it('mide cada tecla, guarda el resultado y apaga el micrófono', () => {
    const played = keys.map(k => k.frequency * 1.01);
    played.forEach(strike);
    expect(c.step()).toBe('done');
    expect(listening()).toBeFalse();
    expect(TestBed.inject(CalibrationService).calibration()?.frequencies)
      .toEqual({ 72: played[0], 73: played[1], 74: played[2] });
    expect(text()).toContain('3 de 3 teclas medidas');
  });

  it('avisa y no avanza si suena otra tecla', () => {
    strike(keys[2].frequency);
    expect(c.index()).toBe(0);
    expect(text()).toContain('Eso sonó como Re5. Toca Do5.');
  });

  it('permite saltar y repetir teclas', () => {
    strike(keys[0].frequency);
    c.back();
    expect(c.measured()).toEqual({});
    strike(keys[0].frequency * 1.005);
    c.skip();
    strike(keys[2].frequency);
    expect(TestBed.inject(CalibrationService).calibration()?.frequencies)
      .toEqual({ 72: keys[0].frequency * 1.005, 74: keys[2].frequency });
  });

  it('cancelar o saltar todo conserva la calibración anterior', () => {
    const service = TestBed.inject(CalibrationService);
    service.save({ 72: 525 });
    strike(keys[0].frequency);
    c.cancel();
    expect(service.calibration()?.frequencies).toEqual({ 72: 525 });
  });
});
