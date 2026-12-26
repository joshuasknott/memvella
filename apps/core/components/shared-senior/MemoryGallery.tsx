"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { useConvex } from "convex/react";
import { api } from "@memvella/backend";
import type { FunctionReturnType } from "convex/server";
import { playStory } from "@/lib/story-playback";
import { ArrowLeft, ArrowRight } from "lucide-react";

type Dashboard = Extract<
  FunctionReturnType<typeof api.seniorAccess.getSeniorDashboard>,
  { status: "active" }
>;
type Tablet = { sessionToken: string; deviceFingerprint: string };

function StoryPlayer({
  tablet,
  memoryRecordId,
}: {
  tablet: Tablet;
  memoryRecordId: Dashboard["gallery"][number]["id"];
}) {
  const convex = useConvex();
  const controller = useRef<AbortController | null>(null);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => () => controller.current?.abort(), []);

  function togglePlayback() {
    if (playing) {
      controller.current?.abort();
      setPlaying(false);
      return;
    }
    controller.current = new AbortController();
    setPlaying(true);
    setError(undefined);
    void playStory(
      () =>
        convex.query(api.seniorAccess.getTabletStory, {
          ...tablet,
          memoryRecordId,
        }),
      controller.current.signal,
      (message) => {
        setPlaying(false);
        setError(message);
      },
    );
  }

  return (
    <>
      <button type="button" className="mt-4" onClick={togglePlayback}>
        {playing ? "Stop reading" : "Play story"}
      </button>
      {error && <p role="status">{error}</p>}
    </>
  );
}

export function MemoryGallery({
  gallery,
  tablet,
}: {
  gallery?: Dashboard["gallery"];
  tablet: Tablet | null;
}) {
  const [index, setIndex] = useState(0);
  if (!gallery)
    return (
      <div role="status" className="companion-empty">
        Your memories are loading…
      </div>
    );
  if (!gallery.length)
    return (
      <div className="companion-empty">
        <h2>There&apos;s always time for a chat.</h2>
        <p>Tap the button to talk with Memvella.</p>
      </div>
    );
  const currentIndex = Math.min(index, gallery.length - 1);
  const item = gallery[currentIndex]!;
  return (
    <div className="companion-memory">
      <figure>
        {item.mediaUrl && (
          <div className="companion-memory-image">
            {item.mediaAssetType === "video" ? (
              <video
                key={item.id}
                src={item.mediaUrl}
                controls
                playsInline
                preload="metadata"
                aria-label={item.caption}
              />
            ) : (
              <Image
                src={item.mediaUrl}
                loading="eager"
                alt={item.caption}
                fill
                sizes="(min-width: 900px) 55vw, 90vw"
                unoptimized
                className="object-contain"
              />
            )}
          </div>
        )}
        <figcaption aria-live="polite">
          <h2>{item.caption}</h2>
          <p>{item.excerpt}</p>
          {item.date ? <span>{item.dateLabel}</span> : null}
          {item.hasStory && tablet && (
            <StoryPlayer
              key={item.id}
              tablet={tablet}
              memoryRecordId={item.id}
            />
          )}
        </figcaption>
      </figure>
      {gallery.length > 1 ? (
        <nav aria-label="Browse memories">
          <button
            type="button"
            onClick={() =>
              setIndex((currentIndex + gallery.length - 1) % gallery.length)
            }
          >
            <ArrowLeft size={24} aria-hidden="true" /> Previous
          </button>
          <span>
            {currentIndex + 1} of {gallery.length}
          </span>
          <button
            type="button"
            onClick={() => setIndex((currentIndex + 1) % gallery.length)}
          >
            Next <ArrowRight size={24} aria-hidden="true" />
          </button>
        </nav>
      ) : null}
    </div>
  );
}
