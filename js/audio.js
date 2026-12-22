/* ==========================================================
   Web Audio API Procedural Casino Sound Effects
   Zero external audio files required.
   ========================================================== */

window.PokerAudio = (() => {
  let ctx = null;
  let enabled = true;

  function ensureCtx() {
    if (!enabled) return null;
    if (!ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      ctx = new AudioCtx();
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function noiseBurst(duration = 0.08, freq = 1400, q = 1.8, volume = 0.08) {
    const c = ensureCtx();
    if (!c) return;
    const bufferSize = Math.floor(c.sampleRate * duration);
    const buffer = c.createBuffer(1, bufferSize, c.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.35));
    }

    const source = c.createBufferSource();
    source.buffer = buffer;

    const filter = c.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = freq;
    filter.Q.value = q;

    const gain = c.createGain();
    gain.gain.setValueAtTime(volume, c.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, c.currentTime + duration);

    source.connect(filter);
    filter.connect(gain);
    gain.connect(c.destination);
    source.start();
  }

  function tone(freq, duration = 0.12, type = 'triangle', volume = 0.08, delay = 0) {
    const c = ensureCtx();
    if (!c) return;
    const now = c.currentTime + delay;
    const osc = c.createOscillator();
    const gain = c.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(volume, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(c.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  return {
    setEnabled(val) {
      enabled = Boolean(val);
    },
    isEnabled() {
      return enabled;
    },
    unlock() {
      ensureCtx();
    },
    deal() {
      noiseBurst(0.065, 2200, 1.4, 0.07);
    },
    flip() {
      noiseBurst(0.09, 1600, 2.0, 0.085);
      tone(520, 0.05, 'sine', 0.03);
    },
    check() {
      tone(190, 0.07, 'triangle', 0.12, 0);
      tone(160, 0.06, 'triangle', 0.09, 0.09);
    },
    chip() {
      tone(1850, 0.045, 'sine', 0.045, 0);
      tone(2420, 0.05, 'sine', 0.035, 0.018);
      noiseBurst(0.035, 3200, 3.0, 0.04);
    },
    raise() {
      tone(1750, 0.045, 'sine', 0.05, 0);
      tone(2200, 0.05, 'sine', 0.045, 0.035);
      tone(2750, 0.06, 'sine', 0.04, 0.07);
    },
    fold() {
      noiseBurst(0.11, 900, 1.2, 0.06);
    },
    allin() {
      tone(110, 0.28, 'sawtooth', 0.07, 0);
      tone(220, 0.26, 'triangle', 0.08, 0.02);
      tone(330, 0.24, 'triangle', 0.07, 0.05);
      this.raise();
    },
    win() {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((n, i) => tone(n, 0.36, 'triangle', 0.075, i * 0.075));
    },
    lose() {
      tone(311, 0.22, 'sine', 0.055, 0);
      tone(261, 0.3, 'sine', 0.05, 0.14);
    }
  };
})();
