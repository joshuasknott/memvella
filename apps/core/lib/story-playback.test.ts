import { afterEach, expect, it, vi } from "vitest";
import { playStory } from "./story-playback";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function tablet(localService = true) {
  const synth = Object.assign(new EventTarget(), {
    getVoices: vi.fn(() => [{ localService, lang: "en-GB" }]),
    speak: vi.fn(),
    cancel: vi.fn(),
  });
  class Utterance {
    constructor(public text: string) {}
  }
  vi.stubGlobal("navigator", { onLine: true });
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

it("waits for a cold local voice and fetches once despite repeated voice events", async () => {
  vi.useFakeTimers();
  const synth = tablet();
  synth.getVoices.mockReturnValue([]);
  const load = vi.fn(async () => "Orchard day");
  const finished = vi.fn();
  const pending = playStory(load, new AbortController().signal, finished);
  await vi.advanceTimersByTimeAsync(750);
  expect(finished).not.toHaveBeenCalled();
  expect(load).not.toHaveBeenCalled();

  const remote = { localService: false, lang: "en-US" };
  synth.getVoices.mockReturnValue([remote]);
  synth.dispatchEvent(new Event("voiceschanged"));
  expect(load).not.toHaveBeenCalled();
  const local = { localService: true, lang: "en-GB" };
  synth.getVoices.mockReturnValue([remote, local]);
  synth.dispatchEvent(new Event("voiceschanged"));
  synth.dispatchEvent(new Event("voiceschanged"));
  await pending;
  expect(load).toHaveBeenCalledOnce();
  expect(synth.speak).toHaveBeenCalledOnce();
  expect(synth.speak).toHaveBeenCalledWith(
    expect.objectContaining({ voice: local }),
  );
  expect(vi.getTimerCount()).toBe(0);
});

it("does not fetch or queue speech if access ends while voices load", async () => {
  vi.useFakeTimers();
  const synth = tablet();
  synth.getVoices.mockReturnValueOnce([]);
  const load = vi.fn(async () => "Late story");
  const finished = vi.fn();
  const controller = new AbortController();
  const pending = playStory(load, controller.signal, finished);
  controller.abort();
  synth.dispatchEvent(new Event("voiceschanged"));
  await pending;
  expect(vi.getTimerCount()).toBe(0);
  expect(load).not.toHaveBeenCalled();
  expect(finished).not.toHaveBeenCalled();
  expect(synth.speak).not.toHaveBeenCalled();
});

it("falls back after a bounded wait with only remote voices and ignores late arrivals", async () => {
  vi.useFakeTimers();
  const synth = tablet(false);
  const load = vi.fn();
  const finished = vi.fn();
  const pending = playStory(load, new AbortController().signal, finished);
  await vi.advanceTimersByTimeAsync(2500);
  expect(finished).toHaveBeenCalledWith(
    expect.stringMatching(/installed voice/),
  );
  synth.getVoices.mockReturnValue([{ localService: true, lang: "en-GB" }]);
  synth.dispatchEvent(new Event("voiceschanged"));
  await pending;
  expect(finished).toHaveBeenCalledOnce();
  expect(load).not.toHaveBeenCalled();
  expect(synth.speak).not.toHaveBeenCalled();
});

it("offers a retry offline without reading a cached story", async () => {
  const synth = tablet();
  vi.stubGlobal("navigator", { onLine: false });
  const load = vi.fn(async () => "Cached story");
  const finished = vi.fn();
  await playStory(load, new AbortController().signal, finished);
  expect(finished).toHaveBeenCalledWith(expect.stringMatching(/connect/i));
  expect(load).not.toHaveBeenCalled();
  expect(synth.speak).not.toHaveBeenCalled();
});

it("cancels between a voice notification and the deferred story request", async () => {
  const synth = tablet();
  synth.getVoices.mockReturnValueOnce([]);
  const controller = new AbortController();
  const load = vi.fn(async () => "Late story");
  const pending = playStory(load, controller.signal, vi.fn());
  synth.dispatchEvent(new Event("voiceschanged"));
  controller.abort();
  await pending;
  expect(load).not.toHaveBeenCalled();
  expect(synth.speak).not.toHaveBeenCalled();
});

it("rechecks installed voices at the deadline if the engine never sends an event", async () => {
  vi.useFakeTimers();
  const synth = tablet();
  synth.getVoices.mockReturnValueOnce([]);
  const load = vi.fn(async () => "Orchard day");
  const pending = playStory(load, new AbortController().signal, vi.fn());
  await vi.advanceTimersByTimeAsync(2000);
  await pending;
  expect(load).toHaveBeenCalledOnce();
  expect(synth.speak).toHaveBeenCalledOnce();
});
