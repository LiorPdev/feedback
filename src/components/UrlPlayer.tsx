/**
 * This module manages YouTube APIs inside an Iframe.
 * 
 * LINT OVERRIDES: `eslint-disable` comments were added intentionally. Do not change them 
 *    if it requires changing the code flow (e.g., switching from `mounted` to `useSyncExternalStore`), 
 *    as this might break the player loading timing.
 * 
 */

"use client";

import { useEffect, useRef, forwardRef, useImperativeHandle, useState, useCallback, useId } from "react";
import { logAction } from "@/app/actions/logs";
import { recordListenEvent } from "@/app/actions/songs";
import { isYouTubeUrl, isAudioUrl, getYouTubeVideoId } from "@/lib/song-validation";
import { MIN_LISTEN_EVENT_SECONDS } from "@/lib/constants";
import styles from "./UrlPlayer.module.css";

// Declare global types for APIs
declare global {
  interface Window {
    onYouTubeIframeAPIReady: () => void;
    YT: any; // eslint-disable-line @typescript-eslint/no-explicit-any
  }
}
interface UrlPlayerProps {
  url: string;
  songId?: string;
  onPlay?: () => void;
  onPause?: () => void;
  onReady?: () => void;
  onError?: (error: unknown) => void;
  onEnded?: () => void;
  isHidden?: boolean;
  feedbackId?: string | null;
  playSource?: string;
}

// Track YT.Player instances per iframe DOM node so React StrictMode re-mounts
// never call `new YT.Player(iframe)` twice on the same iframe element.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ytPlayerRegistry = new WeakMap<HTMLIFrameElement, { player: any; isReady: boolean }>();

export const getEmbedUrl = (url: string, origin?: string) => {
  if (!url) return null;

  // YouTube
  const videoId = getYouTubeVideoId(url);
  if (videoId) {
    let embedUrl = `https://www.youtube.com/embed/${videoId}?enablejsapi=1&playsinline=1`;
    if (origin) {
      embedUrl += `&origin=${encodeURIComponent(origin)}`;
    }
    return embedUrl;
  }

  // Audio files
  if (isAudioUrl(url)) {
    return url;
  }

  return null;
};


export interface UrlPlayerHandle {
  getPlaybackTime: () => Promise<number>;
  getDuration: () => Promise<number>;
  play: () => void;
  pause: () => void;
  loadAndPlay: (newUrl: string, newSongId?: string) => void;
}

const UrlPlayer = forwardRef<UrlPlayerHandle, UrlPlayerProps>(({ url, songId, onPlay, onPause, onReady, onError, onEnded, isHidden = false, feedbackId = null, playSource = "other" }, ref) => {
  const isUnmountingRef = useRef(false);
  const [mounted, setMounted] = useState(false);
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const isYouTube = isYouTubeUrl(url);
  const isAudio = isAudioUrl(url);
  const embedUrl = getEmbedUrl(url, origin);
  const ytIframeSrc = mounted ? embedUrl : null;
  const reactId = useId().replace(/[^a-zA-Z0-9]/g, "");
  const videoId = getYouTubeVideoId(url);
  const uniqueId = `${songId || videoId || url.replace(/[^a-zA-Z0-9]/g, "").slice(-20)}-${reactId}`;

  useEffect(() => {
    setMounted(true);
  }, []);

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const playerRef = useRef<any>(null);
  const onPlayRef = useRef(onPlay);
  const onPauseRef = useRef(onPause);
  const onReadyRef = useRef(onReady);
  const onErrorRef = useRef(onError);
  const onEndedRef = useRef(onEnded);
  const songIdRef = useRef(songId);
  const feedbackIdRef = useRef(feedbackId);

  // Tracking refs
  const startTimeRef = useRef<number>(0);
  const currentTimeRef = useRef<number>(0);
  const isPlayingRef = useRef<boolean>(false);
  const ytPendingPlayRef = useRef<boolean>(false);
  const isYtReadyRef = useRef<boolean>(false);
  const loadedVideoIdRef = useRef<string | null>(getYouTubeVideoId(url));
  const pendingVideoIdRef = useRef<string | null>(null);
  const loadedAudioUrlRef = useRef<string>(url);

  const latestUrlRef = useRef(url);
  const playSourceRef = useRef(playSource);

  useEffect(() => {
    latestUrlRef.current = url;
  }, [url]);

  useEffect(() => {
    playSourceRef.current = playSource;
  }, [playSource]);

  useEffect(() => {
    onPlayRef.current = onPlay;
    onPauseRef.current = onPause;
    onReadyRef.current = onReady;
    onErrorRef.current = onError;
    onEndedRef.current = onEnded;
    feedbackIdRef.current = feedbackId;
  }, [onPlay, onPause, onReady, onError, onEnded, feedbackId]);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const guard = (fn: ((...args: any[]) => void) | undefined) => (...args: any[]) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (!isUnmountingRef.current && fn) (fn as any)(...args);
  };

  const flushListenEvent = useCallback(async () => {
    if (!songIdRef.current || !isPlayingRef.current) return;

    const endTime = currentTimeRef.current;
    const delta = Math.floor(endTime - startTimeRef.current);

    if (delta >= MIN_LISTEN_EVENT_SECONDS) {
      const id = songIdRef.current;
      const fbId = feedbackIdRef.current;
      recordListenEvent({
        songId: id,
        playedSeconds: delta,
        feedbackId: fbId || undefined
      }).catch(() => null);
    }

    // Reset tracking for next session
    startTimeRef.current = endTime;
  }, []);

  const handlePlayStart = useCallback(async () => {
    if (isPlayingRef.current) return;

    // Get current playback time to set as start point
    let time = 0;
    if (isYouTube && playerRef.current?.getCurrentTime) {
      // Provide fallback of 0 if throwing
      try { time = playerRef.current.getCurrentTime(); } catch { time = 0; }
    } else if (isAudio && audioRef.current) {
      time = audioRef.current.currentTime;
    }

    startTimeRef.current = time;
    currentTimeRef.current = time;
    isPlayingRef.current = true;
  }, [isYouTube, isAudio]);

  const handlePlayStop = useCallback(() => {
    if (!isPlayingRef.current) return;
    flushListenEvent();
    isPlayingRef.current = false;
  }, [flushListenEvent]);

  // Handle URL/Song changes dynamically to prevent tracking overlap
  useEffect(() => {
    if (songIdRef.current && songIdRef.current !== songId) {
      // Song is switching on the fly. Flush old tracking before assignment.
      handlePlayStop();
    }
    songIdRef.current = songId;
  }, [songId, handlePlayStop]);

  const playAudioElement = useCallback((audio: HTMLAudioElement) => {
    const playPromise = audio.play();
    if (playPromise !== undefined) {
      playPromise.catch((e) => {
        const errStr = (e as Error)?.message || String(e);
        const errName = (e as Error)?.name;
        const isAbortError =
          errName === "AbortError" ||
          errStr.includes("interrupted by") ||
          errStr.includes("interrupted");

        if (isAbortError) {
          return;
        }

        logAction({
          message: "Audio play promise rejected",
          data: {
            error: errStr,
            url: latestUrlRef.current,
            playSource: playSourceRef.current
          },
          source: "UrlPlayer.tsx:play"
        });
        if (onErrorRef.current) guard(onErrorRef.current)(e);
      });
    }
  }, []);

  useImperativeHandle(ref, () => ({
    getPlaybackTime: async () => {
      if (isYouTube && playerRef.current) {
        if (typeof playerRef.current.getCurrentTime === 'function') {
          return Math.floor(playerRef.current.getCurrentTime());
        }
      } else if (isAudio && audioRef.current) {
        return Math.floor(audioRef.current.currentTime);
      }
      return 0;
    },
    getDuration: async () => {
      if (isYouTube && playerRef.current) {
        if (typeof playerRef.current.getDuration === 'function') {
          return Math.floor(playerRef.current.getDuration());
        }
      } else if (isAudio && audioRef.current) {
        return Math.floor(audioRef.current.duration || 0);
      }
      return 0;
    },
    play: () => {
      try {
        if (isYouTube) {
          if (isYtReadyRef.current && playerRef.current?.playVideo) {
            // YT.Player is ready — play immediately
            playerRef.current.playVideo();
          } else {
            // YT.Player not initialised yet (API still loading).
            ytPendingPlayRef.current = true;
          }
        } else if (isAudio && audioRef.current) {
          playAudioElement(audioRef.current);
        }
      } catch (e) {
        logAction({
          message: "Play error",
          data: {
            error: e instanceof Error ? e.message : String(e),
            playSource: playSourceRef.current
          },
          source: "UrlPlayer.tsx:play"
        });
      }
    },
    loadAndPlay: (newUrl: string, newSongId?: string) => {
      try {
        if (songIdRef.current !== newSongId || latestUrlRef.current !== newUrl) {
          handlePlayStop();
        }
        songIdRef.current = newSongId;
        latestUrlRef.current = newUrl;

        if (isYouTube) {
          const targetVid = getYouTubeVideoId(newUrl);
          if (isYtReadyRef.current && playerRef.current) {
            if (targetVid && loadedVideoIdRef.current === targetVid && typeof playerRef.current.playVideo === 'function') {
              playerRef.current.playVideo();
            } else if (targetVid && typeof playerRef.current.loadVideoById === 'function') {
              loadedVideoIdRef.current = targetVid;
              playerRef.current.loadVideoById(targetVid);
            }
          } else {
            ytPendingPlayRef.current = true;
            pendingVideoIdRef.current = targetVid;
          }
        } else if (isAudio && audioRef.current) {
          if (loadedAudioUrlRef.current !== newUrl) {
            audioRef.current.src = newUrl;
            loadedAudioUrlRef.current = newUrl;
          }
          playAudioElement(audioRef.current);
        }
      } catch (e) {
        logAction({
          message: "Load and play error",
          data: {
            error: e instanceof Error ? e.message : String(e),
            url: newUrl,
            playSource: playSourceRef.current
          },
          source: "UrlPlayer.tsx:loadAndPlay"
        });
      }
    },
    pause: () => {
      try {
        ytPendingPlayRef.current = false;
        pendingVideoIdRef.current = null;
        if (isYouTube && playerRef.current?.pauseVideo) {
          playerRef.current.pauseVideo();
        } else if (isAudio && audioRef.current) {
          audioRef.current.pause();
        }
      } catch (e) {
        logAction({
          message: "Pause error",
          data: {
            error: e instanceof Error ? e.message : String(e),
            playSource: playSourceRef.current
          },
          source: "UrlPlayer.tsx:pause"
        });
      }
    }
  }));

  // Management of tracking interval
  useEffect(() => {
    const interval = setInterval(async () => {
      if (!isPlayingRef.current) return;

      let time = 0;
      if (isYouTube && playerRef.current?.getCurrentTime) {
        time = playerRef.current.getCurrentTime();
      } else if (isAudio && audioRef.current) {
        time = audioRef.current.currentTime;
      }
      currentTimeRef.current = time;
    }, 500);

    return () => clearInterval(interval);
  }, [isYouTube, isAudio]);

  // URL changes are handled robustly by reloading the iframe and initializing a new YT.Player instance.
  // This completely avoids flakiness in the YouTube API when cueing/loading videos on an active player.

  useEffect(() => {
    if (!mounted || !embedUrl) return;

    let cancelled = false;
    isUnmountingRef.current = false;
    isYtReadyRef.current = false;
    ytPendingPlayRef.current = false;
    pendingVideoIdRef.current = null;
    loadedVideoIdRef.current = getYouTubeVideoId(url);
    loadedAudioUrlRef.current = url;

    if (isAudio && audioRef.current) {
      // Audio tags are immediately ready to receive play() commands
      guard(onReadyRef.current)();
    }

    let ytInitTimerId: ReturnType<typeof setTimeout> | null = null;

    if (isYouTube && iframeRef.current) {

      const initYT = () => {
        if (cancelled || isUnmountingRef.current) return;

        if (!window.YT || !window.YT.Player) {
          // If YT is loading but not ready, check again shortly
          ytInitTimerId = setTimeout(initYT, 100);
          return;
        }

        try {
          // iframeRef.current can be null if the component unmounted before
          // the YT SDK finished loading (e.g. user navigated away). Check
          // isConnected so we exit silently instead of logging a false-positive.
          const iframe = iframeRef.current;
          if (!iframe || !iframe.isConnected) {
            // Element is gone — expected unmount race, not a real error.
            return;
          }

          const existingEntry = ytPlayerRegistry.get(iframe);
          if (existingEntry) {
            playerRef.current = existingEntry.player;
            if (existingEntry.isReady) {
              isYtReadyRef.current = true;
              guard(onReadyRef.current)();
            }
            return;
          }

          if (iframe.src !== embedUrl) {
            iframe.src = embedUrl;
          }

          const registryEntry: { player: unknown; isReady: boolean } = { player: null, isReady: false };

          playerRef.current = new window.YT.Player(iframe, {
            playerVars: {
              origin: origin,
              playsinline: 1,
            },
            events: {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              onStateChange: (event: any) => {
                if (event.data === window.YT.PlayerState.PLAYING) {
                  handlePlayStart();
                  guard(onPlayRef.current)();
                } else if (
                  event.data === window.YT.PlayerState.PAUSED ||
                  event.data === window.YT.PlayerState.ENDED
                ) {
                  handlePlayStop();
                  guard(onPauseRef.current)();
                  if (event.data === window.YT.PlayerState.ENDED) {
                    guard(onEndedRef.current)();
                  }
                }
              },
              onReady: () => {
                registryEntry.isReady = true;
                isYtReadyRef.current = true;
                guard(onReadyRef.current)();

                // If play() was called before the YT player was ready, execute it now
                if (ytPendingPlayRef.current) {
                  ytPendingPlayRef.current = false;
                  const pendingVid = pendingVideoIdRef.current;
                  pendingVideoIdRef.current = null;
                  try {
                    if (pendingVid && pendingVid !== loadedVideoIdRef.current) {
                      loadedVideoIdRef.current = pendingVid;
                      playerRef.current?.loadVideoById(pendingVid);
                    } else {
                      playerRef.current?.playVideo();
                    }
                  } catch { /* ignore */ }
                  return;
                }

                // If URL was switched while the SDK was initializing, cue the new one now
                const currentVidId = getYouTubeVideoId(latestUrlRef.current);
                const initialVidId = getYouTubeVideoId(ytIframeSrc || "");
                if (currentVidId && initialVidId && currentVidId !== initialVidId) {
                  loadedVideoIdRef.current = currentVidId;
                  try { playerRef.current?.cueVideoById(currentVidId); } catch { /* ignore */ }
                }
              },
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              onError: (event: any) => {
                // Even if the initial video is unavailable/blocked (e.g. error 150),
                // the YT player instance itself can still load other videos via loadVideoById.
                if (typeof playerRef.current?.loadVideoById === "function") {
                  registryEntry.isReady = true;
                  isYtReadyRef.current = true;
                }
                logAction({
                  message: "YouTube Player Error Event",
                  data: {
                    errorCode: event.data,
                    url: latestUrlRef.current,
                    playSource: playSourceRef.current
                  },
                  source: "UrlPlayer.tsx:onError"
                });
                if (onErrorRef.current) {
                  guard(onErrorRef.current)(event.data);
                }
              }
            },
          });
          registryEntry.player = playerRef.current;
          ytPlayerRegistry.set(iframe, registryEntry);
        } catch (e) {
          guard(onErrorRef.current)(e);
          logAction({
            message: "YouTube Player Init Error",
            data: {
              url: url,
              origin: origin,
              iframeExists: !!iframeRef.current,
              playSource: playSourceRef.current,
              error: e instanceof Error ? {
                message: e.message,
                stack: e.stack,
                name: e.name
              } : String(e)
            },
            source: "UrlPlayer.tsx:initYT"
          });
        }
      };

      if (!window.YT) {
        // Load the script if not already present
        if (!document.querySelector('script[src*="youtube.com/iframe_api"]')) {
          const tag = document.createElement("script");
          tag.src = "https://www.youtube.com/iframe_api";
          const firstScriptTag = document.getElementsByTagName("script")[0];
          firstScriptTag.parentNode?.insertBefore(tag, firstScriptTag);
        }

        // Use the global callback if it's the first time
        const previousCallback = window.onYouTubeIframeAPIReady;
        window.onYouTubeIframeAPIReady = () => {
          if (previousCallback) previousCallback();
          if (!cancelled && !isUnmountingRef.current) initYT();
        };
      } else {
        initYT();
      }
    }

    return () => {
      // Cleanup: do NOT call player.destroy() here.
      // React removes the iframe from the DOM before this cleanup runs.
      // Calling destroy() on a player whose iframe is already gone corrupts
      // window.YT's internal player registry, causing onReady to never fire
      // the next time a player is created on the same page.
      cancelled = true;
      if (ytInitTimerId !== null) clearTimeout(ytInitTimerId);
      isUnmountingRef.current = true;
      isYtReadyRef.current = false;
      ytPendingPlayRef.current = false;
      pendingVideoIdRef.current = null;
      handlePlayStop(); // Record final session before unmount
      const player = playerRef.current;
      if (player) {
        try {
          if (isYouTube && typeof player.pauseVideo === 'function') {
            player.pauseVideo();
          }
        } catch { /* ignore */ }
      }
      playerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted, embedUrl, isYouTube, isAudio, handlePlayStart, handlePlayStop]);

  if (!mounted) {
    return (
      <div className={`${styles.playerWrapper} ${isHidden ? styles.hidden : ""}`} style={{ minHeight: "152px" }}>
        <div style={{ padding: "1rem", textAlign: "center", color: "var(--text-muted)" }}>
          טוען נגן...
        </div>
      </div>
    );
  }

  if (!embedUrl) {
    if (isHidden) return null;
    return (
      <div className={styles.fallbackPlayer}>
        <p>לא ניתן להציג נגן עבור הקישור הזה.</p>
        <a href={url} target="_blank" rel="noopener noreferrer" className={styles.fallbackLink}>
          פתח בטאב חדש
        </a>
      </div>
    );
  }


  return (
    <div className={`${styles.playerWrapper} ${isHidden ? styles.hidden : ""}`}>
      {isAudio ? (
        <audio
          key={url}
          ref={audioRef}
          src={url}
          preload="none"
          onPlay={() => {
            handlePlayStart();
            guard(onPlayRef.current)();
          }}
          onPause={() => {
            handlePlayStop();
            guard(onPauseRef.current)();
          }}
          onEnded={() => {
            handlePlayStop();
            guard(onPauseRef.current)();
            guard(onEndedRef.current)();
          }}
          onCanPlay={() => {
            guard(onReadyRef.current)();
          }}
          onError={(e) => {
            const mediaError = audioRef.current?.error;
            const errorMsg = mediaError
              ? `Audio error code ${mediaError.code}: ${mediaError.message || 'Media load failed'}`
              : "Audio load error";
            logAction({
              message: "Audio Element Error Event",
              data: {
                error: errorMsg,
                url: latestUrlRef.current,
                playSource: playSourceRef.current
              },
              source: "UrlPlayer.tsx:audio.onError"
            });
            if (onErrorRef.current) guard(onErrorRef.current)(e);
          }}
          className={styles.audio}
          controls={!isHidden}
        />
      ) : (
        <iframe
          key={embedUrl || url}
          ref={iframeRef}
          width="100%"
          height="152"
          scrolling="no"
          frameBorder="no"
          allow="autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          referrerPolicy="strict-origin-when-cross-origin"
          allowFullScreen
          title="Media Player"
          id={`player-iframe-${uniqueId}`}
          className={styles.iframe}
        ></iframe>
      )}
    </div>
  );
});

UrlPlayer.displayName = "UrlPlayer";

export default UrlPlayer;
