/**
 * audio.js
 * --------
 * Balanced Web Audio synthesizer with subdued background music (BGM) so SFX
 * and car movement remain clear and punchy, smooth low-pass car engine &
 * steering/reverse cues, clean countdown & launch tones, tactile wall impact,
 * and a pleasant victory melody.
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

  _playTone(frequency, duration, type = 'sine', peakGain = 0.25, endFrequency = null, delaySec = 0, attackSec = 0.015) {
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
      osc.frequency.setValueAtTime(Math.max(24, frequency), startAt);
      if (endFrequency !== null) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(24, endFrequency), startAt + duration);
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
      const targetGain = this.sfxEnabled ? Math.max(0.0005, this.sfxVol * 0.065) : 0.0005;
      this.engineGain.gain.setTargetAtTime(targetGain, this.ctx.currentTime, 0.05);
    }
  }

  startBGM() {
    if (!this.bgmEnabled || this.bgmTimer) return;
    this.init();

    // Gentle, low-profile synthwave backing so SFX & car sounds always stand out clearly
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

      // Soft warm bass pulse (kept much quieter than SFX)
      this._playTone(bassFreq, 0.21, 'triangle', g * 0.022, null, 0, 0.02);
      this._playTone(bassFreq * 0.5, 0.23, 'sine', g * 0.018, null, 0, 0.02);

      // Light pluck arpeggio
      this._playTone(arpFreq, 0.09, 'sine', g * 0.011, arpFreq * 1.01, 0, 0.01);

      // Subtle warm pad every 2 steps
      if (idx % 2 === 0) {
        const chordRoot = padChords[(this.bgmStep >> 1) % padChords.length];
        this._playTone(chordRoot, 0.44, 'sine', g * 0.013, null, 0, 0.04);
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
      filter.frequency.setValueAtTime(220, now);
      filter.Q.setValueAtTime(1.8, now);

      const gain = this.ctx.createGain();
      gain.gain.setValueAtTime(0.0005, now);

      const oscPrimary = this.ctx.createOscillator();
      oscPrimary.type = 'triangle';
      oscPrimary.frequency.setValueAtTime(54, now);

      const oscSub = this.ctx.createOscillator();
      oscSub.type = 'sine';
      oscSub.frequency.setValueAtTime(27, now);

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
      const speedRatio = Math.min(1.25, absSpeed / Math.max(0.5, maxSpeed));
      const isReversing = speed < -0.2;
      const isTurning = (steerLeft || steerRight) && absSpeed > 0.7;

      // Smooth engine note scaling with speed and throttle
      const idleFreq = isReversing ? 46 : 52;
      const throttleRev = gas ? 20 : (brake ? -6 : 0);
      const targetFreq = Math.max(34, Math.min(195, idleFreq + speedRatio * 78 + throttleRev));

      this.engineOscPrimary.frequency.setTargetAtTime(targetFreq, now, 0.05);
      this.engineOscSub.frequency.setTargetAtTime(targetFreq * 0.5, now, 0.05);
      this.engineFilter.frequency.setTargetAtTime(175 + speedRatio * 560 + (gas ? 180 : 0), now, 0.06);

      const baseLevel = (gas || absSpeed > 0.15 || isReversing) ? 0.075 : 0.032;
      const targetGain = isColliding
        ? this.sfxVol * 0.025
        : this.sfxVol * Math.min(0.125, baseLevel + speedRatio * 0.04);
      this.engineGain.gain.setTargetAtTime(Math.max(0.0005, targetGain), now, 0.05);

      // Gentle reverse chime when backing up
      if (isReversing && now - this._lastReverseCueAt > 0.5) {
        this._lastReverseCueAt = now;
        this._playTone(580, 0.05, 'sine', this.sfxVol * 0.055, 540, 0, 0.008);
      }

      // Soft cornering grip sound when turning while moving
      if (isTurning && now - this._lastTurnCueAt > 0.18) {
        this._lastTurnCueAt = now;
        const cornerFreq = 155 + speedRatio * 95;
        this._playTone(cornerFreq, 0.085, 'sine', this.sfxVol * 0.065, cornerFreq * 1.05, 0, 0.015);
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
    if (!this.sfxEnabled || this.sfxVol <= 0.005) return;
    this._playTone(frequency, duration, type, this.sfxVol * 0.22);
  }

  playCountdownTick(stepNumber = 3) {
    if (!this.sfxEnabled || this.sfxVol <= 0.005) return;
    const pitchMap = { 3: 440, 2: 523.25, 1: 659.25 };
    const freq = pitchMap[stepNumber] || 440;
    this._playTone(freq, 0.16, 'triangle', this.sfxVol * 0.24, freq * 1.02, 0, 0.012);
  }

  playLaunchGoSound() {
    if (!this.sfxEnabled || this.sfxVol <= 0.005) return;
    this._playTone(523.25, 0.18, 'triangle', this.sfxVol * 0.24, 783.99, 0, 0.01);
    this._playTone(783.99, 0.26, 'triangle', this.sfxVol * 0.26, 1046.5, 0.07, 0.012);
    this._playTone(1046.5, 0.32, 'sine', this.sfxVol * 0.20, 1046.5, 0.14, 0.015);
  }

  playUpgradeSound() {
    if (!this.sfxEnabled || this.sfxVol <= 0.005) return;
    this._playTone(587.33, 0.11, 'sine', this.sfxVol * 0.22, null, 0, 0.01);
    this._playTone(880.0, 0.18, 'triangle', this.sfxVol * 0.24, null, 0.08, 0.012);
  }

  playRecoilImpact() {
    if (!this.sfxEnabled || this.sfxVol <= 0.005) return;
    // Clean low-end bump without harsh buzz
    this._playTone(125, 0.14, 'triangle', this.sfxVol * 0.32, 38, 0, 0.008);
    this._playTone(75, 0.12, 'sine', this.sfxVol * 0.26, 32, 0.01, 0.008);
  }

  playVictoryFanfare() {
    if (!this.sfxEnabled || this.sfxVol <= 0.005) return;
    this.stopEngineSound();
    this.init();
    // Clean, uplifting major fanfare with soft sine/triangle blend
    const notes = [
      { f: 392.00, d: 0.14, t: 0.00, type: 'triangle', v: 0.22 },
      { f: 523.25, d: 0.14, t: 0.13, type: 'triangle', v: 0.23 },
      { f: 659.25, d: 0.14, t: 0.26, type: 'triangle', v: 0.24 },
      { f: 783.99, d: 0.22, t: 0.39, type: 'triangle', v: 0.26 },
      { f: 659.25, d: 0.13, t: 0.60, type: 'sine',     v: 0.20 },
      { f: 1046.50, d: 0.48, t: 0.73, type: 'triangle', v: 0.25 },
      { f: 783.99, d: 0.45, t: 0.75, type: 'sine',     v: 0.18 },
      { f: 523.25, d: 0.45, t: 0.75, type: 'sine',     v: 0.16 }
    ];
    notes.forEach(n => {
      this._playTone(n.f, n.d, n.type, this.sfxVol * n.v, null, n.t, 0.015);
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
