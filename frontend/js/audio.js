/**
 * audio.js
 * --------
 * Warm, low-to-mid-range sound effects matching the reference video feel:
 * soft background music, clear and punchy low-mid car engine/movement sound,
 * warm percussive countdown cues, low-end wall collision thuds, and a gentle
 * mid-low victory chime without harsh high-pitched frequencies.
 */

class SoundSystem {
  constructor() {
    this.ctx = null;
    this.bgmEnabled = true;
    this.sfxEnabled = true;
    this.bgmVol = 0.8;
    this.sfxVol = 1.0;

    // Soft background sequencer state
    this.bgmTimer = null;
    this.bgmStep = 0;

    // Warm, low-mid car engine & movement synth state
    this.engineRunning = false;
    this.engineOscBody = null;
    this.engineOscSub = null;
    this.engineOscPulse = null;
    this.enginePulseGain = null;
    this.engineFilter = null;
    this.engineGain = null;

    // Throttled low-mid movement cue timers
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

  _playWarmTone(frequency, duration, type = 'sine', peakGain = 0.2, endFrequency = null, delaySec = 0, attackSec = 0.015, lowpassHz = 1200) {
    if (peakGain <= 0.0005) return;
    this.init();
    if (!this.ctx) return;

    try {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }

      const startAt = this.ctx.currentTime + Math.max(0, delaySec);
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();

      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(28, frequency), startAt);
      if (endFrequency !== null) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(28, endFrequency), startAt + duration);
      }

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(Math.max(80, lowpassHz), startAt);
      filter.Q.setValueAtTime(1.1, startAt);

      const atk = Math.min(attackSec, duration * 0.4);
      gain.gain.setValueAtTime(0.0005, startAt);
      gain.gain.linearRampToValueAtTime(peakGain, startAt + atk);
      gain.gain.exponentialRampToValueAtTime(0.0005, startAt + duration);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.ctx.destination);

      osc.start(startAt);
      osc.stop(startAt + duration + 0.03);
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
      const targetGain = this.sfxEnabled ? Math.max(0.0005, this.sfxVol * 0.16) : 0.0005;
      this.engineGain.gain.setTargetAtTime(targetGain, this.ctx.currentTime, 0.05);
    }
  }

  startBGM() {
    if (!this.bgmEnabled || this.bgmTimer) return;
    this.init();

    // Very soft, mellow low-mid background notes so car sound stays front and center
    const softNotes = [98.0, 110.0, 130.81, 146.83, 130.81, 110.0, 98.0, 87.31];
    const softWarmth = [196.0, 220.0, 261.63, 293.66, 261.63, 220.0, 196.0, 174.61];

    this.bgmTimer = setInterval(() => {
      if (!this.bgmEnabled || this.bgmVol <= 0.005) return;
      if (!this.ctx || this.ctx.state !== 'running') return;

      const idx = this.bgmStep % 8;
      const g = this.bgmVol;

      this._playWarmTone(softNotes[idx], 0.24, 'sine', g * 0.011, null, 0, 0.04, 340);
      if (idx % 2 === 0) {
        this._playWarmTone(softWarmth[idx], 0.36, 'sine', g * 0.007, null, 0, 0.05, 420);
      }

      this.bgmStep++;
    }, 260);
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
      filter.frequency.setValueAtTime(250, now);
      filter.Q.setValueAtTime(1.8, now);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0005, now);

      // Warm low-mid engine body matching the steady rhythmic drive in the reference video
      const oscBody = this.ctx.createOscillator();
      oscBody.type = 'triangle';
      oscBody.frequency.setValueAtTime(92, now);

      const oscSub = this.ctx.createOscillator();
      oscSub.type = 'sine';
      oscSub.frequency.setValueAtTime(46, now);

      const oscPulse = this.ctx.createOscillator();
      oscPulse.type = 'sine';
      oscPulse.frequency.setValueAtTime(138, now);

      const pulseGain = this.ctx.createGain();
      pulseGain.gain.setValueAtTime(0.22, now);

      oscBody.connect(filter);
      oscSub.connect(filter);
      oscPulse.connect(pulseGain);
      pulseGain.connect(filter);

      filter.connect(gain);
      gain.connect(this.ctx.destination);

      oscBody.start(now);
      oscSub.start(now);
      oscPulse.start(now);

      this.engineFilter = filter;
      this.engineGain = gain;
      this.engineOscBody = oscBody;
      this.engineOscSub = oscSub;
      this.engineOscPulse = oscPulse;
      this.enginePulseGain = pulseGain;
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
    if (!this.engineRunning || !this.ctx || !this.engineOscBody || !this.engineOscSub || !this.engineFilter || !this.engineGain) {
      return;
    }

    try {
      const now = this.ctx.currentTime;
      const absSpeed = Math.abs(speed);
      const speedRatio = Math.min(1.25, absSpeed / Math.max(0.5, maxSpeed));
      const isReversing = speed < -0.2;
      const isTurning = (steerLeft || steerRight) && absSpeed > 0.6;

      // Keep car engine in a smooth, warm low-mid band (78 Hz - 175 Hz)
      const baseHz = isReversing ? 78 : 88;
      const gasRev = gas ? 22 : (brake ? -6 : 0);
      const targetFreq = Math.max(65, Math.min(175, baseHz + speedRatio * 58 + gasRev));

      this.engineOscBody.frequency.setTargetAtTime(targetFreq, now, 0.05);
      this.engineOscSub.frequency.setTargetAtTime(targetFreq * 0.5, now, 0.05);
      if (this.engineOscPulse) {
        this.engineOscPulse.frequency.setTargetAtTime(targetFreq * 1.35, now, 0.05);
      }
      if (this.enginePulseGain) {
        this.enginePulseGain.gain.setTargetAtTime(gas ? 0.30 : 0.16, now, 0.05);
      }

      // Low-pass cutoff stays warm and smooth (never piercing)
      const targetCutoff = 195 + speedRatio * 290 + (gas ? 110 : 0);
      this.engineFilter.frequency.setTargetAtTime(targetCutoff, now, 0.05);

      // Clear, full car sound while remaining well-balanced and non-harsh
      const activeBoost = (gas || absSpeed > 0.15 || isReversing) ? 0.14 : 0.075;
      const targetGain = isColliding
        ? this.sfxVol * 0.06
        : this.sfxVol * Math.min(0.24, activeBoost + speedRatio * 0.075);
      this.engineGain.gain.setTargetAtTime(Math.max(0.0005, targetGain), now, 0.05);

      // Soft low-mid reverse pulse when backing up
      if (isReversing && now - this._lastReverseCueAt > 0.45) {
        this._lastReverseCueAt = now;
        this._playWarmTone(220, 0.08, 'sine', this.sfxVol * 0.10, 195, 0, 0.015, 450);
      }

      // Soft warm cornering thrum when steering
      if (isTurning && now - this._lastTurnCueAt > 0.18) {
        this._lastTurnCueAt = now;
        this._playWarmTone(145 + speedRatio * 45, 0.09, 'triangle', this.sfxVol * 0.09, 135, 0, 0.015, 380);
      }
    } catch (e) {}
  }

  stopEngineSound() {
    this.engineRunning = false;
    try {
      if (this.engineOscBody) {
        this.engineOscBody.stop();
        this.engineOscBody.disconnect();
      }
      if (this.engineOscSub) {
        this.engineOscSub.stop();
        this.engineOscSub.disconnect();
      }
      if (this.engineOscPulse) {
        this.engineOscPulse.stop();
        this.engineOscPulse.disconnect();
      }
      if (this.enginePulseGain) this.enginePulseGain.disconnect();
      if (this.engineFilter) this.engineFilter.disconnect();
      if (this.engineGain) this.engineGain.disconnect();
    } catch (e) {}
    this.engineOscBody = null;
    this.engineOscSub = null;
    this.engineOscPulse = null;
    this.enginePulseGain = null;
    this.engineFilter = null;
    this.engineGain = null;
  }

  playBeep(frequency, duration, type = 'sine') {
    if (!this.sfxEnabled || this.sfxVol <= 0.005) return;
    const warmFreq = Math.min(480, Math.max(120, Number(frequency) || 260));
    this._playWarmTone(warmFreq, Math.min(0.22, duration), 'sine', this.sfxVol * 0.18, null, 0, 0.015, 750);
  }

  playCountdownTick(stepNumber = 3) {
    if (!this.sfxEnabled || this.sfxVol <= 0.005) return;
    // Warm low-mid marimba-style pulse matching the video countdown
    const notes = { 3: 220.0, 2: 246.94, 1: 293.66 };
    const freq = notes[stepNumber] || 220.0;
    this._playWarmTone(freq, 0.14, 'triangle', this.sfxVol * 0.22, freq * 0.96, 0, 0.01, 650);
    this._playWarmTone(freq * 0.5, 0.14, 'sine', this.sfxVol * 0.14, null, 0, 0.01, 400);
  }

  playLaunchGoSound() {
    if (!this.sfxEnabled || this.sfxVol <= 0.005) return;
    // Warm upward low-mid roll into driving state
    this._playWarmTone(196.0, 0.16, 'triangle', this.sfxVol * 0.22, 261.63, 0, 0.012, 700);
    this._playWarmTone(293.66, 0.22, 'triangle', this.sfxVol * 0.20, 392.0, 0.07, 0.015, 800);
  }

  playUpgradeSound() {
    if (!this.sfxEnabled || this.sfxVol <= 0.005) return;
    this._playWarmTone(261.63, 0.13, 'triangle', this.sfxVol * 0.20, null, 0, 0.015, 750);
    this._playWarmTone(349.23, 0.18, 'triangle', this.sfxVol * 0.20, null, 0.08, 0.015, 800);
  }

  playRecoilImpact() {
    if (!this.sfxEnabled || this.sfxVol <= 0.005) return;
    // Soft, deep low-end thud when hitting a wall
    this._playWarmTone(110, 0.15, 'sine', this.sfxVol * 0.28, 38, 0, 0.008, 260);
    this._playWarmTone(68, 0.16, 'triangle', this.sfxVol * 0.20, 32, 0.01, 0.008, 200);
  }

  playVictoryFanfare() {
    if (!this.sfxEnabled || this.sfxVol <= 0.005) return;
    this.stopEngineSound();
    this.init();
    // Calm, warm mid-low marimba/chime progression matching the video completion cue
    const notes = [
      { f: 261.63, d: 0.14, t: 0.00, v: 0.20 },
      { f: 329.63, d: 0.14, t: 0.12, v: 0.20 },
      { f: 392.00, d: 0.16, t: 0.24, v: 0.21 },
      { f: 523.25, d: 0.34, t: 0.36, v: 0.20 }
    ];
    notes.forEach(n => {
      this._playWarmTone(n.f, n.d, 'triangle', this.sfxVol * n.v, null, n.t, 0.015, 950);
      this._playWarmTone(n.f * 0.5, n.d, 'sine', this.sfxVol * (n.v * 0.5), null, n.t, 0.015, 550);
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
