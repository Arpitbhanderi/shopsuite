type AndroidFeedback = { scanFeedback?: () => void };

export function createScanFeedback() {
  let context: AudioContext | undefined;
  let played = false;
  const android = () => (window as unknown as { ShopSuiteAndroid?: AndroidFeedback }).ShopSuiteAndroid;
  const prepareAudio = () => {
    try {
      context ??= new AudioContext();
      if (context.state === 'suspended') void context.resume().catch(() => {});
    } catch {
      /* Scanning remains available when sound is unsupported. */
    }
  };
  // Prepare audio when the user opens the scanner, before async camera decoding.
  if (!android()?.scanFeedback) prepareAudio();
  return {
    play() {
      if (played) return;
      played = true;
      try {
        const native = android();
        if (native?.scanFeedback) {
          native.scanFeedback();
          return;
        }
      } catch {
        /* Older wrappers can use browser feedback instead. */
      }
      try {
        navigator.vibrate?.(100);
      } catch {
        /* Not supported on every device. */
      }
      prepareAudio();
      try {
        if (!context) return;
        const oscillator = context.createOscillator(),
          gain = context.createGain();
        oscillator.type = 'sine';
        oscillator.frequency.value = 1200;
        const now = context.currentTime;
        gain.gain.setValueAtTime(0, now);
        gain.gain.linearRampToValueAtTime(0.2, now + 0.01);
        gain.gain.linearRampToValueAtTime(0, now + 0.12);
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start(now);
        oscillator.stop(now + 0.13);
        oscillator.onended = () => {
          oscillator.disconnect();
          gain.disconnect();
        };
      } catch {
        /* Feedback must never prevent the scanned code being used. */
      }
    },
    dispose() {
      const audio = context;
      if (audio) {
        // The scanner closes on success; let the short confirmation finish first.
        if (played)
          window.setTimeout(() => {
            void audio.close().catch(() => {});
          }, 250);
        else void audio.close().catch(() => {});
      }
    },
  };
}
