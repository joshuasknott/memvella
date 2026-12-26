import { afterEach, expect, it, vi } from "vitest";
import { playStory } from "./story-playback";

afterEach(() => {
  vi.unstubAllGlobals();
});

function tablet(localService = true) {
  const synth = {
    getVoices: () => [{ localService, lang: "en-GB" }],
    speak: vi.fn(),
    cancel: vi.fn(),
  };
  class Utterance {
    constructor(public text: string) {}
  }
  vi.stubGlobal("window", {
    speechSynthesis: synth,
    SpeechSynthesisUtterance: Utterance,
  });
  vi.stubGlobal("SpeechSynthesisUtterance", Utterance);
  return synth;
}

it("reads the whole story locally and stops when the tablet loses access", async () => {
  const synth = tablet();
  const controller = new AbortController();
  const story = "Our family visited the orchard. ".repeat(10);
  await playStory(async () => story, controller.signal, vi.fn());
  expect(synth.speak).toHaveBeenCalledWith(
    expect.objectContaining({
      text: story,
      voice: expect.objectContaining({ localService: true }),
    }),
  );
  controller.abort();
  expect(synth.cancel).toHaveBeenCalledOnce();
});

it("never starts a denied or late story after revocation", async () => {
  const synth = tablet();
  const controller = new AbortController();
  await playStory(async () => null, controller.signal, vi.fn());
  const pending = playStory(
    async () => "Late story",
    controller.signal,
    vi.fn(),
  );
  controller.abort();
  await pending;
  expect(synth.speak).not.toHaveBeenCalled();
});

it("does not fetch a story for a remote voice", async () => {
  const synth = tablet(false);
  const load = vi.fn();
  await playStory(load, new AbortController().signal, vi.fn());
  expect(load).not.toHaveBeenCalled();
  expect(synth.speak).not.toHaveBeenCalled();
});
