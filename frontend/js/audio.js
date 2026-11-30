/**
 * audio.js
 * --------
 * Punchy, louder car engine & driving SFX with soft, non-intrusive background
 * music (BGM), distinct throttle/reverse/steering cues, crisp countdown & launch
 * tones, solid wall impact thuds, and a clean victory fanfare.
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
    this.engineOscGrowl = null;
    this.engineGrowlGain = null;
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

  _playTone(frequency, duration, type = 'sine', peakGain = 0.25, endFrequency = null, delaySec = 0, attackSec = 0.01) {
    if (peakGain <= 0.0005) return;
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
      osc.frequency.setValueAtTime(Math.max(22, frequency), startAt);
      if (endFrequency !== null) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(22, endFrequency), startAt + duration);
      }

      const atk = Math.min(attackSec, duration * 0.35);
      gain.gain.setValueAtTime(0.0005, startAt);
      gain.gain.linearRampToValueAtTime(peakGain, startAt + atk);
      gain.gain.exponentialRampToValueAtTime(0.0005, startAt + duration);

      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(startAt);
      osc.stop(startAt + duration + 0.025);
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
      const targetGain = this.sfxEnabled ? Math.max(0.0005, this.sfxVol * 0.14) : 0.0005;
      this.engineGain.gain.setTargetAtTime(targetGain, this.ctx.currentTime, 0.04);
    }
  }

  startBGM() {
    if (!this.bgmEnabled || this.bgmTimer) return;
    this.init();

    // Soft ambient background melody so car & driving SFX always dominate
    const bassNotes = [110.0, 110.0, 130.81, 146.83, 164.81, 146.83, 130.81, 98.0];
    const arpNotes  = [440.0, 523.25, 659.25, 523.25, 587.33, 659.25, 783.99, 659.25];
    const padChords = [220.0, 261.63, 329.63, 293.66];

    this.bgmTimer = setInterval(() => {
      if (!this.bgmEnabled || this.bgmVol <= 0.005) return;
      if (!this.ctx || this.ctx.state !== 'running') return;

      const idx = this.bgmStep % 8;
      const bassFreq = bassNotes[idx];
      const arpFreq = arpNotes[idx];
      const g = this.bgmVol;

      // Soft background bass & pad
      this._playTone(bassFreq, 0.20, 'sine', g * 0.013, null, 0, 0.025);
      this._playTone(bassFreq * 0.5, 0.22, 'sine', g * 0.011, null, 0, 0.025);
      this._playTone(arpFreq, 0.08, 'sine', g * 0.007, arpFreq * 1.005, 0, 0.012);

      if (idx % 2 === 0) {
        const chordRoot = padChords[(this.bgmStep >> 1) % padChords.length];
        this._playTone(chordRoot, 0.42, 'sine', g * 0.008, null, 0, 0.04);
      }

      this.bgmStep++;
    }, 250);
  }

  stopBGM() {
    if (this.bgmTimer) {
      clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
  }

  ensureEngineSound() {
    if (!this.sfxEnabled || this.sfxVol <= 0.005) return;
    this.init();
    if (!this.ctx || this.engineRunning) return;

    try {
      const now = this.ctx.currentTime;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(320, now);
      filter.Q.setValueAtTime(2.6, now);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0005, now);

      const oscPrimary = this.ctx.createOscillator();
      oscPrimary.type = 'sawtooth';
      oscPrimary.frequency.setValueAtTime(62, now);

      const oscSub = this.ctx.createOscillator();
      oscSub.type = 'triangle';
      oscSub.frequency.setValueAtTime(31, now);

      const oscGrowl = this.ctx.createOscillator();
      oscGrowl.type = 'square';
      oscGrowl.frequency.setValueAtTime(124, now);

      const growlGain = this.ctx.createGain();
      growlGain.gain.setValueAtTime(0.28, now);

      oscPrimary.connect(filter);
      oscSub.connect(filter);
      oscGrowl.connect(growlGain);
      growlGain.connect(filter);

      filter.connect(gain);
      gain.connect(this.ctx.destination);

      oscPrimary.start(now);
      oscSub.start(now);
      oscGrowl.start(now);

      this.engineFilter = filter;
      this.engineGain = gain;
      this.engineOscPrimary = oscPrimary;
      this.engineOscSub = oscSub;
      this.engineOscGrowl = oscGrowl;
      this.engineGrowlGain = growlGain;
      this.engineRunning = true;
    } catch (e) {
      this.engineRunning = false;
    }
  }

  updateCarMovementSound({ speed = 0, maxSpeed = 5, gas = false, brake = false, steerLeft = false, steerRight = false, isColliding = false }) {
    if (!this.sfxEnabled || this.sfxVol <= 0.005) {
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
      const isReversing = speed < -0.2;
      const isTurning = (steerLeft || steerRight) && absSpeed > 0.65;

      // Louder, responsive engine RPM pitch & filter sweep
      const idleFreq = isReversing ? 52 : 60;
      const throttleRev = gas ? 34 : (brake ? -8 : 0);
      const targetFreq = Math.max(38, Math.min(240, idleFreq + speedRatio * 105 + throttleRev));

      this.engineOscPrimary.frequency.setTargetAtTime(targetFreq, now, 0.04);
      this.engineOscSub.frequency.setTargetAtTime(targetFreq * 0.5, now, 0.04);
      if (this.engineOscGrowl) {
        this.engineOscGrowl.frequency.setTargetAtTime(targetFreq * 2.0, now, 0.04);
      }
      if (this.engineGrowlGain) {
        this.engineGrowlGain.gain.setTargetAtTime(gas ? 0.42 : 0.22, now, 0.04);
      }

      const targetCutoff = 240 + speedRatio * 780 + (gas ? 280 : 0) + (isTurning ? 140 : 0);
      this.engineFilter.frequency.setTargetAtTime(targetCutoff, now, 0.045);

      // Car engine is clearly louder than BGM while remaining smooth and non-clipping
      const activeBoost = (gas || absSpeed > 0.15 || isReversing) ? 0.13 : 0.065;
      const targetGain = isColliding
        ? this.sfxVol * 0.05
        : this.sfxVol * Math.min(0.22, activeBoost + speedRatio * 0.075);
      this.engineGain.gain.setTargetAtTime(Math.max(0.0005, targetGain), now, 0.04);

      // Distinct reverse gear chime when backing up
      if (isReversing && now - this._lastReverseCueAt > 0.42) {
        this._lastReverseCueAt = now;
        this._playTone(680, 0.065, 'triangle', this.sfxVol * 0.12, 620, 0, 0.008);
      }

      // Crisp cornering/tire grip feedback when turning with speed
      if (isTurning && now - this._lastTurnCueAt > 0.14) {
        this._lastTurnCueAt = now;
        const cornerFreq = 210 + speedRatio * 150;
        this._playTone(cornerFreq, 0.095, 'triangle', this.sfxVol * 0.13, cornerFreq * 1.12, 0, 0.01);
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
      if (this.engineOscGrowl) {
        this.engineOscGrowl.stop();
        this.engineOscGrowl.disconnect();
      }
      if (this.engineGrowlGain) this.engineGrowlGain.disconnect();
      if (this.engineFilter) this.engineFilter.disconnect();
      if (this.engineGain) this.engineGain.disconnect();
    } catch (e) {}
    this.engineOscPrimary = null;
    this.engineOscSub = null;
    this.engineOscGrowl = null;
    this.engineGrowlGain = null;
    this.engineFilter = null;
    this.engineGain = null;
  }

  playBeep(frequency, duration, type = 'sine') {
    if (!this.sfxEnabled || this.sfxVol <= 0.005) return;
    this._playTone(frequency, duration, type, this.sfxVol * 0.28);
  }

  playCountdownTick(stepNumber = 3) {
    if (!this.sfxEnabled || this.sfxVol <= 0.005) return;
    const pitchMap = { 3: 440, 2: 523.25, 1: 659.25 };
    const freq = pitchMap[stepNumber] || 440;
    this._playTone(freq, 0.17, 'triangle', this.sfxVol * 0.30, freq * 1.03, 0, 0.01);
  }

  playLaunchGoSound() {
    if (!this.sfxEnabled || this.sfxVol <= 0.005) return;
    this._playTone(523.25, 0.18, 'triangle', this.sfxVol * 0.30, 783.99, 0, 0.01);
    this._playTone(783.99, 0.26, 'triangle', this.sfxVol * 0.32, 1046.5, 0.06, 0.01);
    this._playTone(1046.5, 0.34, 'sine', this.sfxVol * 0.24, 1046.5, 0.12, 0.012);
  }

  playUpgradeSound() {
    if (!this.sfxEnabled || this.sfxVol <= 0.005) return;
    this._playTone(587.33, 0.12, 'triangle', this.sfxVol * 0.28, null, 0, 0.01);
    this._playTone(880.0, 0.20, 'triangle', this.sfxVol * 0.30, null, 0.07, 0.01);
  }

  playRecoilImpact() {
    if (!this.sfxEnabled || this.sfxVol <= 0.005) return;
    // Punchy, low-end wall impact thud
    this._playTone(150, 0.16, 'triangle', this.sfxVol * 0.42, 42, 0, 0.006);
    this._playTone(85, 0.15, 'sine', this.sfxVol * 0.36, 30, 0.008, 0.006);
  }

  playVictoryFanfare() {
    if (!this.sfxEnabled || this.sfxVol <= 0.005) return;
    this.stopEngineSound();
    this.init();
    const notes = [
      { f: 392.00, d: 0.14, t: 0.00, type: 'triangle', v: 0.28 },
      { f: 523.25, d: 0.14, t: 0.13, type: 'triangle', v: 0.29 },
      { f: 659.25, d: 0.14, t: 0.26, type: 'triangle', v: 0.30 },
      { f: 783.99, d: 0.22, t: 0.39, type: 'triangle', v: 0.32 },
      { f: 659.25, d: 0.13, t: 0.60, type: 'sine',     v: 0.24 },
      { f: 1046.50, d: 0.50, t: 0.73, type: 'triangle', v: 0.32 },
      { f: 783.99, d: 0.46, t: 0.75, type: 'sine',     v: 0.22 },
      { f: 523.25, d: 0.46, t: 0.75, type: 'sine',     v: 0.20 }
    ];
    notes.forEach(n => {
      this._playTone(n.f, n.d, n.type, this.sfxVol * n.v, null, n.t, 0.012);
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
