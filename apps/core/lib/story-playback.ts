// Only use installed voices. Remote synthesis would send private stories off-device.
export async function playStory(
  load: () => Promise<string | null>,
  signal: AbortSignal,
  finished: (error?: string) => void,
) {
  const synth = window.speechSynthesis;
  const voices = synth?.getVoices().filter((voice) => voice.localService);
  const voice =
    voices?.find((voice) => voice.default) ??
    voices?.find((voice) => voice.lang.startsWith("en")) ??
    voices?.[0];
  if (!voice || !window.SpeechSynthesisUtterance) {
    finished("This tablet needs an installed voice to read aloud.");
    return;
  }

  try {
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
      if (!signal.aborted) finished(error);
    };
    speech.onend = () => complete();
    speech.onerror = () =>
      complete("This tablet couldn’t read the story. Try again.");
    signal.addEventListener("abort", cancel, { once: true });
    synth.speak(speech);
  } catch {
    if (!signal.aborted)
      finished("Couldn’t play this story. Please try again.");
  }
}
