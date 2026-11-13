/* ------------------------------------------------------------------ *
 *  Voice — the pet's ears and mouth.
 *
 *  Ears. The microphone is read as raw sound, so the pet can tell when
 *  you start and stop talking, keep the half second before you started
 *  (no clipped first word), and send a clean WAV file that every
 *  transcription server accepts.
 *    "ptt"  push to talk: records until you stop it.
 *    "vad"  hands free: waits for speech, records it, stops on silence.
 *  With barge-in on, talking over the pet stops it mid-sentence.
 *
 *  Mouth. Sentences are queued as they arrive and spoken one after
 *  another; the next one is being prepared while the current one plays.
 *  Cloud and local engines come back from the main process as audio;
 *  Windows voices are spoken here. level() tells the animation how loud
 *  the pet is right now, so its body moves with its voice.
 * ------------------------------------------------------------------ */

const Voice = (function () {
  let cfg = {};
  const tr = (s, v) => (window.I18N ? window.I18N.t(s, v) : s);

  const cb = {
    speaking: () => {},     // (bool) the pet started or stopped talking
    listening: () => {},    // ("ptt" | "vad" | null)
    heard: () => {},        // (bool) someone is talking right now
    level: () => {},        // (0..1) microphone loudness, for the mic ring
    transcript: () => {},   // (text, { ptt }) what was said, and whether it came from push-to-talk
    bargeIn: () => {},      // you talked over it, and it stopped
    error: () => {},        // (message)
  };

  const engine = () => (cfg && cfg.ttsEngine) || "system";

  function configure(next) { cfg = next || {}; }

  /* =============================== ears =============================== */

  const RATE = 16000;            // what is sent for transcription
  const FRAME = 2048;            // samples per analysis frame (~43 ms at 48 kHz)
  const PREROLL_MS = 500;
  const MIN_SPEECH_MS = 280;
  const MAX_MS = 25000;

  let stream = null, actx = null, source = null, proc = null, sink = null;
  let mode = null;               // null | "ptt" | "vad"
  let modeBeforePtt = null;
  let capturing = false;
  let frames = [], preroll = [], prerollMs = 0;
  let speechMs = 0, silenceMs = 0, utterMs = 0, onset = 0;
  let noise = 0.008;
  let muteUntil = 0;
  let pttDone = null;
  let lastLevelAt = 0;

  /** Speech threshold: the room-noise setting, raised in a loud room. */
  function threshold() {
    const table = [0.012, 0.018, 0.026, 0.036, 0.05, 0.07];
    const n = Math.max(1, Math.min(6, Number(cfg.micSensitivity) || 3));
    return Math.max(table[n - 1], noise * 3.2);
  }
  const silenceLimit = () => (cfg.convo ? 650 : 900);

  let opening = null;
  function openMic() {
    if (proc) return Promise.resolve(true);
    if (!opening) opening = startMic().finally(() => { opening = null; });   // two quick calls share one microphone
    return opening;
  }

  async function startMic() {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
    actx = new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === "suspended") { try { await actx.resume(); } catch (e) {} }
    source = actx.createMediaStreamSource(stream);
    proc = actx.createScriptProcessor(FRAME, 1, 1);
    sink = actx.createGain();
    sink.gain.value = 0;                       // the processor must reach the speakers to run; keep it silent
    proc.onaudioprocess = (e) => onFrame(e.inputBuffer.getChannelData(0), actx.sampleRate);
    source.connect(proc);
    proc.connect(sink);
    sink.connect(actx.destination);
    return true;
  }

  function closeMic() {
    try { proc && (proc.onaudioprocess = null); } catch (e) {}
    try { source && source.disconnect(); } catch (e) {}
    try { proc && proc.disconnect(); } catch (e) {}
    try { sink && sink.disconnect(); } catch (e) {}
    if (actx) actx.close().catch(() => {});
    if (stream) stream.getTracks().forEach((t) => t.stop());   // the Windows mic light goes off
    stream = actx = source = proc = sink = null;
    capturing = false; frames = []; preroll = []; prerollMs = 0; onset = 0;
  }

  /** Mono float samples at any rate -> 16 kHz. */
  function downsample(input, rate) {
    if (rate === RATE) return new Float32Array(input);
    const ratio = rate / RATE;
    const out = new Float32Array(Math.floor(input.length / ratio));
    for (let i = 0; i < out.length; i++) {
      const a = Math.floor(i * ratio), b = Math.min(input.length, Math.floor((i + 1) * ratio));
      let sum = 0;
      for (let j = a; j < b; j++) sum += input[j];
      out[i] = sum / Math.max(1, b - a);
    }
    return out;
  }

  function onFrame(data, rate) {
    let sum = 0;
    for (let i = 0; i < data.length; i++) sum += data[i] * data[i];
    const rms = Math.sqrt(sum / data.length);
    const ms = (data.length / rate) * 1000;
    const now = performance.now();
    if (now - lastLevelAt > 80) { lastLevelAt = now; cb.level(rms); }
    if (!mode) return;

    const frame = downsample(data, rate);

    if (mode === "ptt") {
      if (capturing) { frames.push(frame); utterMs += ms; if (rms > threshold()) speechMs += ms; }
      return;
    }

    // ---- hands free ----
    const thr = threshold();

    if (speaking && !capturing) {
      keepPreroll(frame, ms);
      if (!cfg.bargeIn || now - speakStartedAt < 450) { onset = 0; return; }
      onset = rms > thr * 2.2 ? onset + 1 : 0;   // talking over it has to be clearly louder than its echo
      if (onset >= 4) {
        onset = 0;
        stop();
        muteUntil = 0;
        cb.bargeIn();
        begin();
      }
      return;
    }
    if (!capturing && now < muteUntil) { onset = 0; preroll = []; prerollMs = 0; return; }

    if (!capturing) {
      keepPreroll(frame, ms);
      if (rms > thr) onset++;
      else { onset = 0; noise = noise * 0.96 + rms * 0.04; }
      if (onset >= 3) { onset = 0; begin(); }
      return;
    }

    // it started talking just as a sound began: without barge-in that sound was most likely its own echo
    if (speaking && !cfg.bargeIn && speechMs < 400) {
      capturing = false; frames = []; cb.heard(false);
      return;
    }

    frames.push(frame);
    utterMs += ms;
    if (rms > thr * 0.7) { silenceMs = 0; speechMs += ms; } else silenceMs += ms;
    if (silenceMs >= silenceLimit() || utterMs >= MAX_MS) end();
  }

  function keepPreroll(frame, ms) {
    preroll.push(frame);
    prerollMs += ms;
    while (prerollMs > PREROLL_MS && preroll.length > 1) {
      prerollMs -= (preroll[0].length / RATE) * 1000;
      preroll.shift();
    }
  }

  function begin() {
    capturing = true;
    frames = preroll.slice();
    utterMs = prerollMs; speechMs = 0; silenceMs = 0;
    preroll = []; prerollMs = 0;
    cb.heard(true);
  }

  /** Finish the current utterance and send it off. */
  function end() {
    if (!capturing) return Promise.resolve();
    capturing = false;
    cb.heard(false);
    const clip = frames;
    frames = [];
    if (speechMs < MIN_SPEECH_MS) return Promise.resolve();
    return transcribe(clip);
  }

  async function listen(which) {
    try {
      await openMic();
    } catch (e) {
      cb.listening(null);
      cb.error(tr("I can't reach the microphone. Check the Windows sound and privacy settings."));
      return false;
    }
    if (which === "ptt") {
      if (mode === "ptt") return true;
      modeBeforePtt = mode;
      stop();                       // pressing the key always shuts it up first
      mode = "ptt";
      begin();
      speechMs = 0;
      setTimeout(() => { if (mode === "ptt" && capturing && utterMs >= MAX_MS - 100) pttStop(); }, MAX_MS);
    } else {
      if (mode === "vad") return true;
      if (mode !== "ptt") mode = "vad";
      else modeBeforePtt = "vad";
    }
    cb.listening(mode);
    return true;
  }

  /** End a push-to-talk turn and wait for the transcript. */
  async function pttStop() {
    if (mode !== "ptt") return;
    speechMs = Math.max(speechMs, utterMs > 600 ? MIN_SPEECH_MS : 0);   // a quiet voice still counts
    const p = end();
    mode = modeBeforePtt === "vad" ? "vad" : null;
    modeBeforePtt = null;
    if (!mode) closeMic();
    cb.listening(mode);
    await p;
  }

  /** Stop listening altogether and release the microphone. */
  function stopListening() {
    const was = mode;
    mode = null;
    modeBeforePtt = null;
    if (capturing) { capturing = false; frames = []; cb.heard(false); }
    closeMic();
    cb.listening(null);
    return was;
  }

  /* ---------------------------- transcription ---------------------------- */

  function toWav(chunks) {
    let n = 0;
    for (const c of chunks) n += c.length;
    const buf = new ArrayBuffer(44 + n * 2);
    const v = new DataView(buf);
    const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    str(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); str(8, "WAVE");
    str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, RATE, true); v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    str(36, "data"); v.setUint32(40, n * 2, true);
    let o = 44;
    for (const c of chunks) {
      for (let i = 0; i < c.length; i++, o += 2) {
        const s = Math.max(-1, Math.min(1, c[i]));
        v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      }
    }
    return new Uint8Array(buf);
  }

  async function transcribe(clip) {
    const fromPtt = mode === "ptt" || modeBeforePtt !== null;
    try {
      const r = await window.pet.stt(toWav(clip));
      const text = r && r.text ? cleanTranscript(r.text) : "";
      if (text) return cb.transcript(text, { ptt: fromPtt });
      if (r && r.error && (fromPtt || cfg.convo)) cb.error(sttProblem(r));
    } catch (e) {
      if (fromPtt) cb.error(tr("That recording could not be sent."));
    }
  }

  /* Whisper invents these when it hears only breath or fan noise. */
  const PHANTOM = /^(thank you\.?|thanks for watching!?|terima kasih\.?|terima kasih telah menonton\.?|subtitles by.*|you\.?|\.+|…)$/i;
  function cleanTranscript(t) {
    const s = String(t).replace(/\s+/g, " ").trim();
    return PHANTOM.test(s) ? "" : s;
  }

  function sttProblem(r) {
    switch (r.error) {
      case "no-key": return tr("Add your OpenAI key in Settings → Its voice, so I can hear you.");
      case "stt-unset": return tr("Set the address of your Whisper server in Settings → Its ears.");
      case "stt-down": return tr("The transcription service is not answering.");
      case "stt-slow": return tr("That took too long to transcribe.");
      case "stt-http": return tr("The transcription service refused that — {detail}.", { detail: r.detail || tr("check the model name") });
      default: return tr("Something went wrong with the microphone.");
    }
  }

  /* =============================== mouth =============================== */

  let speaking = false;
  let speakStartedAt = 0;
  let seq = 0;                   // bumps on stop(), so late audio is thrown away
  let queue = [];                // { text, mood, job, audio }
  let current = null;            // the AudioBufferSourceNode playing now
  let ended = true;              // no more sentences are coming for this turn
  let waiters = [];
  let octx = null, analyser = null, levelBuf = null;
  let pulseAt = 0;
  let sysPending = 0;
  let warned = {};

  function out() {
    if (!octx) {
      octx = new (window.AudioContext || window.webkitAudioContext)();
      analyser = octx.createAnalyser();
      analyser.fftSize = 1024;
      levelBuf = new Float32Array(analyser.fftSize);
      analyser.connect(octx.destination);
    }
    if (octx.state === "suspended") octx.resume().catch(() => {});
    return octx;
  }

  function setSpeaking(v) {
    if (v === speaking) return;
    speaking = v;
    if (v) speakStartedAt = performance.now();
    else muteUntil = performance.now() + 350;   // the room still rings for a moment
    cb.speaking(v);
  }

  /** How loud the pet is right now, 0..1. */
  function level() {
    if (!speaking) return 0;
    if (current && analyser) {
      analyser.getFloatTimeDomainData(levelBuf);
      let sum = 0;
      for (let i = 0; i < levelBuf.length; i++) sum += levelBuf[i] * levelBuf[i];
      return Math.min(1, Math.sqrt(sum / levelBuf.length) * 5);
    }
    // Windows voices give no audio to measure; each spoken word gives a pulse instead
    const since = performance.now() - pulseAt;
    return since < 600 ? Math.max(0, 0.75 * Math.exp(-since / 140)) : 0.08;
  }

  /** Add a sentence to what it is saying. */
  function say(text, opts = {}) {
    const line = String(text || "").replace(/[*_`#>]/g, "").trim();
    if (!line || engine() === "off") return;
    ended = false;
    queue.push({ text: line, mood: opts.mood || null, job: null, audio: null, seq });
    pump();
  }

  /** No more sentences for this turn. Resolves when it has finished talking. */
  function finish() {
    ended = true;
    pump();
    if (!speaking && !queue.length && !sysPending) return Promise.resolve();
    return new Promise((res) => waiters.push(res));
  }

  /** Say one thing, replacing anything it was saying. */
  async function speak(text, opts = {}) {
    stop();
    say(text, opts);
    return finish();
  }

  function settle() {
    if (queue.length || current || sysPending) return;
    setSpeaking(false);
    if (ended) { const w = waiters; waiters = []; w.forEach((f) => f()); }
  }

  function fetchAudio(item) {
    if (item.job) return item.job;
    item.job = window.pet.tts(item.text, { mood: item.mood })
      .then(async (r) => {
        if (!r || r.error) { item.failed = r || { error: "tts-down" }; return null; }
        const bytes = r.audio instanceof Uint8Array ? r.audio : new Uint8Array(r.audio);
        const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        item.audio = await out().decodeAudioData(ab);
        return item.audio;
      })
      .catch((e) => { item.failed = { error: "tts-decode", detail: e && e.message }; return null; });
    return item.job;
  }

  let pumping = false;
  let degraded = -1;             // the engine failed this turn: the rest goes to a Windows voice
  async function pump() {
    if (pumping) return;
    pumping = true;
    try {
      while (queue.length) {
        const my = seq;
        if (engine() === "system" || degraded === seq) {
          const item = queue.shift();
          speakSystem(item.text);
          continue;
        }
        // keep the next sentence cooking while this one plays
        queue.slice(0, 2).forEach(fetchAudio);
        if (current) return;            // onended calls pump() again
        const item = queue[0];
        await fetchAudio(item);
        if (my !== seq) return;         // stop() happened while we waited
        queue.shift();
        if (!item.audio) {
          degraded = seq;
          fallbackToSystem(item);
          continue;
        }
        play(item.audio);
        return;
      }
    } finally {
      pumping = false;
      // a stop() while we were waiting can leave fresh sentences behind: pick them up
      if (queue.length && !current) setTimeout(pump, 0);
      else settle();
    }
  }

  function play(buffer) {
    const ctx = out();
    const node = ctx.createBufferSource();
    node.buffer = buffer;
    node.connect(analyser);
    current = node;
    setSpeaking(true);
    const my = seq;
    node.onended = () => {
      if (current === node) current = null;
      if (my === seq) pump();
    };
    node.start();
  }

  /** A cloud or local engine failed: say it with a Windows voice instead, and explain once. */
  function fallbackToSystem(item) {
    const e = (item.failed && item.failed.error) || "tts-down";
    if (!warned[e]) {
      warned[e] = true;
      const why = {
        "no-openai-key": tr("there is no OpenAI key saved"),
        "no-eleven-key": tr("there is no ElevenLabs key saved"),
        "server-unset": tr("the speech server address is empty"),
        "piper-unset": tr("Piper is not set up"),
        "tts-http": tr("the voice service refused it") + (item.failed.detail ? ` (${item.failed.detail})` : ""),
      }[e] || tr("the voice service is not answering");
      cb.error(tr("My voice didn't work — {why}. Using a Windows voice for now.", { why }));
    }
    speakSystem(item.text);
  }

  function speakSystem(line) {
    if (!window.speechSynthesis) return;
    const u = new SpeechSynthesisUtterance(line);
    const want = cfg && cfg.voiceName;
    const all = window.speechSynthesis.getVoices();
    let v = all.find((x) => x.name === want);
    if (!v && cfg && cfg.uiLang === "id") v = all.find((x) => /^id([-_]|$)/i.test(x.lang));
    if (v) { u.voice = v; u.lang = v.lang; }
    u.rate = Math.max(0.5, Math.min(2, Number(cfg && cfg.ttsRate) || 1));
    u.pitch = Math.max(0.5, Math.min(2, Number(cfg && cfg.voicePitch) || 1));
    const my = seq;
    sysPending++;
    u.onstart = () => { if (my === seq) { setSpeaking(true); pulseAt = performance.now(); } };
    u.onboundary = () => { pulseAt = performance.now(); };
    u.onend = u.onerror = () => { if (my !== seq) return; sysPending = Math.max(0, sysPending - 1); settle(); };
    setSpeaking(true);
    window.speechSynthesis.speak(u);
  }

  /** Shut up immediately and forget whatever was queued. */
  function stop() {
    seq++;
    queue = [];
    sysPending = 0;
    if (window.speechSynthesis) window.speechSynthesis.cancel();
    if (current) { try { current.onended = null; current.stop(); } catch (e) {} current = null; }
    ended = true;
    setSpeaking(false);
    const w = waiters; waiters = []; w.forEach((f) => f());
  }

  function systemVoices() {
    return window.speechSynthesis ? window.speechSynthesis.getVoices() : [];
  }

  return {
    cb,
    configure,
    listen,
    stopListening,
    pttStop,
    say,
    finish,
    speak,
    stop,
    level,
    systemVoices,
    resetWarnings: () => { warned = {}; },
    get speaking() { return speaking; },
    get mode() { return mode; },
    get capturing() { return capturing; },
  };
})();

window.voice = Voice;
