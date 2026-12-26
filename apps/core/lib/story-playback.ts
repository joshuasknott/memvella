// Remote synthesis would send private stories off-device.
function localVoice(synth: SpeechSynthesis) {
  const voices = synth.getVoices().filter((voice) => voice.localService);
  return (
    voices.find((voice) => voice.default) ??
    voices.find((voice) => voice.lang.startsWith("en")) ??
    voices[0]
  );
}

// Some engines return an empty or remote-only list while starting up.
// Resolve once, before requesting any story text, even if the list changes again.
function waitForLocalVoice(synth: SpeechSynthesis, signal: AbortSignal) {
  return new Promise<SpeechSynthesisVoice | undefined>((resolve) => {
    function finish(voice?: SpeechSynthesisVoice) {
      clearTimeout(timer);
      synth.removeEventListener("voiceschanged", onChange);
      signal.removeEventListener("abort", onAbort);
      resolve(voice);
    }
    function onAbort() {
      finish();
    }
    function onChange() {
      const voice = localVoice(synth);
      if (voice) finish(voice);
    }
    const timer = setTimeout(() => finish(localVoice(synth)), 2000);
    synth.addEventListener("voiceschanged", onChange);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export const offlineStoryMessage =
  "Reconnect to the internet to play this story.";

export async function playStory(
  load: () => Promise<string | null>,
  signal: AbortSignal,
  finished: (error?: string) => void,
) {
  if (signal.aborted) return;
  if (navigator.onLine === false) {
    finished(offlineStoryMessage);
    return;
  }

  try {
    const synth = window.speechSynthesis;
    const voice =
      synth && window.SpeechSynthesisUtterance
        ? (localVoice(synth) ?? (await waitForLocalVoice(synth, signal)))
        : undefined;
    if (signal.aborted) return;
    if (!voice) {
      finished("This tablet needs an installed voice to read aloud.");
      return;
    }

    const story = await load();
    if (signal.aborted) return;
    if (!story) {
      finished("This story is no longer available.");
      return;
    }

    const speech = new SpeechSynthesisUtterance(story);
    speech.voice = voice;
    speech.lang = voice.lang;
    const cancel = () => synth.cancel();
    const complete = (error?: string) => {
      signal.removeEventListener("abort", cancel);
      speech.onend = speech.onerror = null;
      if (!signal.aborted) finished(error);
    };
    speech.onend = () => complete();
    speech.onerror = () =>
      complete("This tablet couldn’t read the story. Try again.");
    signal.addEventListener("abort", cancel, { once: true });
    try {
      synth.speak(speech);
    } catch {
      complete("This tablet couldn’t read the story. Try again.");
    }
  } catch {
    if (!signal.aborted)
      finished("Couldn’t play this story. Please try again.");
  }
}
