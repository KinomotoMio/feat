// One clock for both views. Each score has four beats per post at 96 BPM.
// The original event time is independent of the replay clock.
class SessionPlayer {
  static bar = 2.5;
  seconds = 0;
  playing = false;
  rate = 1;
  muted = false;
  volume = .85;
  #serial = 0;
  #raf;
  #silentStart;
  #preview = false;
  #audio = window.featScore;
  #video = document.querySelector("#concert");
  #reduced = matchMedia("(prefers-reduced-motion: reduce)");

  constructor({ side, view, count, onChange, onError }) {
    Object.assign(this, { side, view, count, onChange, onError });
    this.#video.muted = true;
    this.#video.addEventListener("playing", () => {
      if (this.playing && !this.#reduced.matches) this.#video.classList.add("loaded");
    });
    this.#video.addEventListener("error", () => this.#video.classList.remove("loaded"));
    this.#reduced.addEventListener("change", () => this.#animate());
    document.addEventListener("visibilitychange", () => { if (document.hidden) this.pause(); });
    window.addEventListener("pagehide", () => this.pause());
  }

  get duration() { return this.count * SessionPlayer.bar; }
  get index() { return Math.min(this.count - 1, Math.floor(this.seconds / SessionPlayer.bar)); }
  get ended() { return this.seconds >= this.duration; }

  waveform(n) { return this.#audio.waveform(this.side, this.view, n); }
  levels() { return this.playing ? this.#audio.levels() : {}; }

  setVolume(value) {
    this.volume = Math.max(0, Math.min(value, 1));
    this.#audio.setVolume(this.volume);
    this.setMuted(!this.volume);
  }

  setMuted(value) {
    this.muted = value;
    if (!value && !this.volume) {
      this.volume = .85;
      this.#audio.setVolume(this.volume);
    }
    this.#audio.setMuted(value);
    this.onChange(true);
  }

  setRate(value) {
    this.rate = value;
    this.#audio.setRate(value);
    this.#video.playbackRate = value;
    if (this.#silentStart !== undefined) this.#silentStart = performance.now() - 1000 * this.seconds / value;
    this.onChange(true);
  }

  setView(view) {
    this.view = view;
    this.#audio.setView(view);
    this.#animate();
  }

  setSide(side, count) {
    this.side = side;
    this.count = count;
    this.seconds = 0;
    if (this.playing) this.play();
    else this.#cue(0);
  }

  #cue(seconds) {
    if (this.#video.readyState >= 1) this.#video.currentTime = seconds % SessionPlayer.bar;
  }

  #animate() {
    const video = this.#video;
    if (!this.playing || this.view !== "orchestra" || this.#reduced.matches) {
      video.pause();
      if (this.#reduced.matches) video.classList.remove("loaded");
      return;
    }
    video.playbackRate = this.rate;
    this.#cue(this.seconds);
    // A browser without H.264 can still show the full static stage.
    video.play().catch(() => video.classList.remove("loaded"));
  }

  #update = () => {
    if (!this.playing) return;
    const at = this.#silentStart == null ? this.#audio.position()
      : (performance.now() - this.#silentStart) * this.rate / 1000;
    if (at != null) {
      this.seconds = Math.min(this.duration, at);
      if (this.ended) { this.pause(); return; }
      if (!this.#video.paused && this.#video.readyState >= 2 && !this.#video.seeking) {
        const drift = Math.abs(this.#video.currentTime - this.seconds % SessionPlayer.bar);
        if (drift > .12 && drift < SessionPlayer.bar - .12) this.#cue(this.seconds);
      }
      this.onChange(false);
    }
    this.#raf = requestAnimationFrame(this.#update);
  };

  toggle() { if (this.playing) this.pause(); else this.play(); }

  async play() {
    this.beforePlay?.();
    const serial = ++this.#serial;
    if (this.ended) this.seconds = 0;
    this.#silentStart = undefined;
    this.playing = true;
    cancelAnimationFrame(this.#raf);
    const options = { side: this.side, view: this.view, seconds: this.seconds, rate: this.rate };
    this.onError(null);
    try {
      // Call before awaiting anything, while the click is still a user gesture.
      const ready = this.#audio.play(options);
      this.#animate();
      this.onChange(true);
      await ready;
    } catch (error) {
      if (serial !== this.#serial) return;
      this.#silentStart = performance.now() - 1000 * this.seconds / this.rate;
      this.onError(error);
    }
    if (serial === this.#serial) this.#update();
  }

  pause() {
    if (!this.playing) return;
    this.#serial++;
    this.playing = false;
    this.seconds = this.#audio.pause() ?? this.seconds;
    this.#silentStart = undefined;
    this.#animate();
    cancelAnimationFrame(this.#raf);
    this.onChange(true);
  }

  seek(seconds, { keepPlaying = this.playing } = {}) {
    if (this.playing && !keepPlaying) this.pause();
    this.seconds = Math.max(0, Math.min(this.duration, seconds));
    this.#cue(this.seconds);
    if (keepPlaying && !this.ended) this.play();
    else {
      if (this.playing) this.pause();
      this.seconds = Math.max(0, Math.min(this.duration, seconds));
      this.onChange(true);
    }
  }

  preview(seconds) {
    if (this.playing) {
      this.#preview = true;
      this.pause();
    }
    this.seek(seconds, { keepPlaying: false });
  }

  commit(seconds) {
    const resume = this.#preview;
    this.#preview = false;
    this.seek(seconds, { keepPlaying: resume });
  }
}
