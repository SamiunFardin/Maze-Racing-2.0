/**
 * audio.js
 * --------
 * Web Audio synthesizer providing multi-layered synthwave background music (BGM),
 * dynamic car movement/engine/reversing/turning/drift audio, countdown & launch
 * fanfare, wall impact recoil, and celebratory victory music.
 */

class SoundSystem {
  constructor() {
    this.ctx = null;
    this.bgmEnabled = true;
    this.sfxEnabled = true;
    this.bgmVol = 0.8;
    this.sfxVol = 1.0;

    // BGM sequencer state
    this.bgmTimer = null;
    this.bgmStep = 0;

    // Continuous car engine synth state
    this.engineRunning = false;
    this.engineOscPrimary = null;
    this.engineOscSub = null;
    this.engineFilter = null;
    this.engineGain = null;

    // Throttled movement SFX timers
    this._lastTurnCueAt = 0;
    this._lastReverseCueAt = 0;
  }

  init() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  _playTone(frequency, duration, type = 'sine', peakGain = 0.35, endFrequency = null, delaySec = 0) {
    if (peakGain <= 0.001) return;
    this.init();
    if (!this.ctx) return;

    try {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }

      const startAt = this.ctx.currentTime + Math.max(0, delaySec);
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(20, frequency), startAt);
      if (endFrequency !== null) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFrequency), startAt + duration);
      }

      gain.gain.setValueAtTime(0.001, startAt);
      gain.gain.linearRampToValueAtTime(peakGain, startAt + Math.min(0.02, duration * 0.2));
      gain.gain.exponentialRampToValueAtTime(0.001, startAt + duration);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(startAt);
      osc.stop(startAt + duration + 0.02);
    } catch (e) {}
  }

  setBgmEnabled(enabled) {
    this.bgmEnabled = Boolean(enabled);
    if (!this.bgmEnabled) {
      this.stopBGM();
    } else {
      this.startBGM();
    }
  }

  setBgmVolume(vol) {
    this.bgmVol = Math.max(0, Math.min(1, Number(vol)));
  }

  setSfxEnabled(enabled) {
    this.sfxEnabled = Boolean(enabled);
    if (!this.sfxEnabled) {
      this.stopEngineSound();
    }
  }

  setSfxVolume(vol) {
    this.sfxVol = Math.max(0, Math.min(1, Number(vol)));
    if (this.engineGain && this.ctx && this.engineRunning) {
      const targetGain = this.sfxEnabled ? Math.max(0.001, this.sfxVol * 0.06) : 0.0001;
      this.engineGain.gain.setTargetAtTime(targetGain, this.ctx.currentTime, 0.05);
    }
  }

  startBGM() {
    if (!this.bgmEnabled || this.bgmTimer) return;
    this.init();

    // Richer synthwave progression: driving bassline + harmonic pad + high arpeggio
    const bassNotes = [110.0, 110.0, 130.81, 146.83, 164.81, 146.83, 130.81, 98.0];
    const arpNotes  = [440.0, 523.25, 659.25, 523.25, 587.33, 659.25, 783.99, 659.25];
    const padChords = [220.0, 261.63, 329.63, 293.66];

    this.bgmTimer = setInterval(() => {
      if (!this.bgmEnabled || this.bgmVol <= 0.01) return;
      if (!this.ctx || this.ctx.state !== 'running') return;

      const idx = this.bgmStep % 8;
      const bassFreq = bassNotes[idx];
      const arpFreq = arpNotes[idx];

      // 1. Driving saw/triangle bass pulse
      this._playTone(bassFreq, 0.22, 'sawtooth', this.bgmVol * 0.085);
      this._playTone(bassFreq * 0.5, 0.24, 'triangle', this.bgmVol * 0.11);

      // 2. Crisp synth arpeggio every step
      this._playTone(arpFreq, 0.11, 'triangle', this.bgmVol * 0.042, arpFreq * 1.02);

      // 3. Soft atmospheric chord every 2 steps
      if (idx % 2 === 0) {
        const chordRoot = padChords[(this.bgmStep >> 1) % padChords.length];
        this._playTone(chordRoot, 0.46, 'sine', this.bgmVol * 0.045);
        this._playTone(chordRoot * 1.5, 0.46, 'sine', this.bgmVol * 0.025);
      }

      this.bgmStep++;
    }, 240);
  }

  stopBGM() {
    if (this.bgmTimer) {
      clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
  }

  ensureEngineSound() {
    if (!this.sfxEnabled || this.sfxVol <= 0.01) return;
    this.init();
    if (!this.ctx || this.engineRunning) return;

    try {
      const now = this.ctx.currentTime;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(240, now);
      filter.Q.setValueAtTime(2.5, now);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.001, now);

      const oscPrimary = this.ctx.createOscillator();
      oscPrimary.type = 'sawtooth';
      oscPrimary.frequency.setValueAtTime(58, now);

      const oscSub = this.ctx.createOscillator();
      oscSub.type = 'triangle';
      oscSub.frequency.setValueAtTime(29, now);

      oscPrimary.connect(filter);
      oscSub.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);

      oscPrimary.start(now);
      oscSub.start(now);

      this.engineFilter = filter;
      this.engineGain = gain;
      this.engineOscPrimary = oscPrimary;
      this.engineOscSub = oscSub;
      this.engineRunning = true;
    } catch (e) {
      this.engineRunning = false;
    }
  }

  updateCarMovementSound({ speed = 0, maxSpeed = 5, gas = false, brake = false, steerLeft = false, steerRight = false, isColliding = false }) {
    if (!this.sfxEnabled || this.sfxVol <= 0.01) {
      this.stopEngineSound();
      return;
    }
    this.ensureEngineSound();
    if (!this.engineRunning || !this.ctx || !this.engineOscPrimary || !this.engineOscSub || !this.engineFilter || !this.engineGain) {
      return;
    }

    try {
      const now = this.ctx.currentTime;
      const absSpeed = Math.abs(speed);
      const speedRatio = Math.min(1.35, absSpeed / Math.max(0.5, maxSpeed));
      const isReversing = speed < -0.15 || (brake && absSpeed < 0.25);
      const isTurning = (steerLeft || steerRight) && absSpeed > 0.6;

      // Engine RPM pitch rises with speed and throttle
      const baseFreq = isReversing ? 48 : 54;
      const throttleBoost = gas ? 22 : (brake ? -8 : 0);
      const targetFreq = Math.max(36, Math.min(240, baseFreq + speedRatio * 96 + throttleBoost));

      this.engineOscPrimary.frequency.setTargetAtTime(targetFreq, now, 0.045);
      this.engineOscSub.frequency.setTargetAtTime(targetFreq * 0.5, now, 0.045);
      this.engineFilter.frequency.setTargetAtTime(200 + speedRatio * 780 + (gas ? 240 : 0), now, 0.05);

      const activeLevel = (gas || absSpeed > 0.15 || isReversing) ? 0.065 : 0.025;
      const targetGain = isColliding
        ? this.sfxVol * 0.02
        : this.sfxVol * Math.min(0.11, activeLevel + speedRatio * 0.035);
      this.engineGain.gain.setTargetAtTime(Math.max(0.001, targetGain), now, 0.05);

      // Subtle reverse warning pulse when backing up
      if (speed < -0.45 && now - this._lastReverseCueAt > 0.45) {
        this._lastReverseCueAt = now;
        this._playTone(720, 0.055, 'square', this.sfxVol * 0.045);
      }

      // Subtle tire/cornering hum when turning at speed
      if (isTurning && now - this._lastTurnCueAt > 0.14) {
        this._lastTurnCueAt = now;
        const turnFreq = 185 + speedRatio * 140;
        this._playTone(turnFreq, 0.09, 'triangle', this.sfxVol * 0.055, turnFreq * 1.08);
      }
    } catch (e) {}
  }

  stopEngineSound() {
    this.engineRunning = false;
    try {
      if (this.engineOscPrimary) {
        this.engineOscPrimary.stop();
        this.engineOscPrimary.disconnect();
      }
      if (this.engineOscSub) {
        this.engineOscSub.stop();
        this.engineOscSub.disconnect();
      }
      if (this.engineFilter) this.engineFilter.disconnect();
      if (this.engineGain) this.engineGain.disconnect();
    } catch (e) {}
    this.engineOscPrimary = null;
    this.engineOscSub = null;
    this.engineFilter = null;
    this.engineGain = null;
  }

  playBeep(frequency, duration, type = 'sine') {
    if (!this.sfxEnabled || this.sfxVol <= 0.01) return;
    this._playTone(frequency, duration, type, this.sfxVol * 0.35);
  }

  playCountdownTick(stepNumber = 3) {
    if (!this.sfxEnabled || this.sfxVol <= 0.01) return;
    const pitchMap = { 3: 440, 2: 523.25, 1: 659.25 };
    const freq = pitchMap[stepNumber] || 440;
    this._playTone(freq, 0.18, 'triangle', this.sfxVol * 0.32, freq * 1.04);
  }

  playLaunchGoSound() {
    if (!this.sfxEnabled || this.sfxVol <= 0.01) return;
    this._playTone(523.25, 0.16, 'sawtooth', this.sfxVol * 0.25, 783.99, 0);
    this._playTone(1046.5, 0.32, 'triangle', this.sfxVol * 0.34, 1046.5, 0.06);
  }

  playUpgradeSound() {
    if (!this.sfxEnabled || this.sfxVol <= 0.01) return;
    this._playTone(587.33, 0.1, 'triangle', this.sfxVol * 0.25, null, 0);
    this._playTone(880.0, 0.16, 'triangle', this.sfxVol * 0.28, null, 0.08);
  }

  playRecoilImpact() {
    if (!this.sfxEnabled || this.sfxVol <= 0.01) return;
    this._playTone(145, 0.17, 'sawtooth', this.sfxVol * 0.45, 32);
    this._playTone(92, 0.12, 'square', this.sfxVol * 0.22, 38);
  }

  playVictoryFanfare() {
    if (!this.sfxEnabled || this.sfxVol <= 0.01) return;
    this.stopEngineSound();
    this.init();
    // Multi-note victory celebration melody + chord resolution
    const melody = [
      { f: 392.00, d: 0.14, t: 0.00, type: 'triangle' },
      { f: 523.25, d: 0.14, t: 0.13, type: 'triangle' },
      { f: 659.25, d: 0.14, t: 0.26, type: 'triangle' },
      { f: 783.99, d: 0.24, t: 0.39, type: 'sawtooth' },
      { f: 659.25, d: 0.14, t: 0.62, type: 'triangle' },
      { f: 1046.50, d: 0.45, t: 0.76, type: 'triangle' },
      { f: 783.99, d: 0.42, t: 0.78, type: 'sine' },
      { f: 523.25, d: 0.42, t: 0.78, type: 'sine' }
    ];
    melody.forEach(note => {
      this._playTone(note.f, note.d, note.type, this.sfxVol * 0.26, null, note.t);
    });
  }
}

const audioEngine = new SoundSystem();

// Unlock Web Audio on first user interaction anywhere in the app
['pointerdown', 'touchstart', 'keydown', 'click'].forEach(evt => {
  window.addEventListener(evt, () => {
    audioEngine.init();
    if (audioEngine.bgmEnabled && !audioEngine.bgmTimer) {
      audioEngine.startBGM();
    }
  }, { passive: true });
});
