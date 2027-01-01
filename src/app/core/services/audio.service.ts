import { Injectable, NgZone, OnDestroy, signal } from '@angular/core';

/**
 * AudioService
 * Maneja el acceso al micrófono via Web Audio API.
 * Entrega el audio en bloques PCM contiguos para que PitchDetectionService
 * lo procese, y calcula el volumen para el VU meter.
 */
@Injectable({ providedIn: 'root' })
export class AudioService implements OnDestroy {

  // ── Estado público (signals) ────────────────────────────────
  readonly isListening = signal(false);
  readonly volume = signal(0);         // 0-100
  readonly hasPermission = signal<boolean | null>(null); // null = no preguntado aún
  readonly error = signal<string | null>(null);

  // ── Internos ─────────────────────────────────────────────────
  private audioContext: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private analyserNode: AnalyserNode | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private animationFrameId: number | null = null;

  private captureNode: AudioWorkletNode | null = null;

  /** Buffer de muestras PCM para el VU meter */
  private _pcmBuffer = new Float32Array(2048);

  /** Recibe cada bloque de audio, en orden y sin huecos. Se llama fuera de la zona de Angular. */
  onSamples: ((samples: Float32Array) => void) | null = null;

  constructor(private zone: NgZone) {}

  get sampleRate(): number {
    return this.audioContext?.sampleRate ?? 44100;
  }

  // ── API Pública ───────────────────────────────────────────────

  async startListening(): Promise<void> {
    if (this.isListening()) return;

    try {
      this.mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        }
      });

      this.hasPermission.set(true);
      this.error.set(null);

      this.audioContext = new AudioContext();
      await this.audioContext.audioWorklet.addModule('assets/worklets/pcm-capture.worklet.js');
      this.analyserNode = this.audioContext.createAnalyser();
      this.analyserNode.fftSize = 2048;
      this.analyserNode.smoothingTimeConstant = 0.5;

      this.sourceNode = this.audioContext.createMediaStreamSource(this.mediaStream);
      this.sourceNode.connect(this.analyserNode);

      this.captureNode = new AudioWorkletNode(this.audioContext, 'pcm-capture');
      this.sourceNode.connect(this.captureNode);
      // Salida en silencio: conectarla garantiza que el navegador procese el nodo
      this.captureNode.connect(this.audioContext.destination);
      const port = this.captureNode.port;
      this.zone.runOutsideAngular(() => {
        port.onmessage = (e: MessageEvent<Float32Array>) => this.onSamples?.(e.data);
      });

      this.isListening.set(true);
      this._startReadLoop();

    } catch (err: unknown) {
      this._release();
      this.hasPermission.set(false);
      const msg = err instanceof Error ? err.message : 'Error al acceder al micrófono';
      this.error.set(msg);
      console.error('[AudioService] Error:', err);
    }
  }

  stopListening(): void {
    if (!this.isListening()) return;

    if (this.animationFrameId !== null) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }

    this._release();
    this.isListening.set(false);
    this.volume.set(0);
    this._pcmBuffer.fill(0);
  }

  // ── Internos ──────────────────────────────────────────────────

  /** Libera el micrófono y los nodos de audio */
  private _release(): void {
    if (this.captureNode) this.captureNode.port.onmessage = null;
    this.captureNode?.disconnect();
    this.sourceNode?.disconnect();
    this.analyserNode?.disconnect();
    this.mediaStream?.getTracks().forEach(t => t.stop());
    this.audioContext?.close();

    this.sourceNode = null;
    this.analyserNode = null;
    this.mediaStream = null;
    this.audioContext = null;
    this.captureNode = null;
  }

  private _startReadLoop(): void {
    const read = () => {
      if (!this.analyserNode) return;

      // Leer buffer PCM para pitch detection
      this.analyserNode.getFloatTimeDomainData(this._pcmBuffer);

      // Calcular volumen RMS para el VU meter
      let sumSquares = 0;
      for (const sample of this._pcmBuffer) {
        sumSquares += sample * sample;
      }
      const rms = Math.sqrt(sumSquares / this._pcmBuffer.length);
      this.volume.set(Math.min(100, Math.round(rms * 400)));

      this.animationFrameId = requestAnimationFrame(read);
    };

    this.animationFrameId = requestAnimationFrame(read);
  }

  ngOnDestroy(): void {
    this.stopListening();
  }
}
