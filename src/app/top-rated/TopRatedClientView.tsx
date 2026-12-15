"use client";

import { useState, useRef, useEffect } from "react";
import { TopRatedSong } from "@/app/actions/songs";
import PageHeader from "@/components/PageHeader";
import UrlPlayer, { UrlPlayerHandle } from "@/components/UrlPlayer";
import { isYouTubeUrl, isAudioUrl } from "@/lib/song-validation";
import styles from "./top-rated.module.css";
import ArtistSocials from "@/components/ArtistSocials";
import TopRatedPlayer from "./TopRatedPlayer";
import TopRatedFeedbackButton from "./TopRatedFeedbackButton";

interface TopRatedClientViewProps {
  topRatedSongs: TopRatedSong[];
  currentUserId: string | null;
}

export default function TopRatedClientView({
  topRatedSongs,
  currentUserId,
}: TopRatedClientViewProps) {
  const firstYouTubeSong = topRatedSongs.find((s) => isYouTubeUrl(s.url));
  const firstAudioSong = topRatedSongs.find((s) => isAudioUrl(s.url));

  const ytPlayerRef = useRef<UrlPlayerHandle>(null);
  const audioPlayerRef = useRef<UrlPlayerHandle>(null);
  const activeTypeRef = useRef<"youtube" | "audio" | null>(null);

  const [activeSongId, setActiveSongId] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isYtReady, setIsYtReady] = useState(!firstYouTubeSong);

  // Safety fallback so YouTube buttons never stay disabled if onReady is delayed
  useEffect(() => {
    if (!firstYouTubeSong || isYtReady) return;
    const timer = setTimeout(() => setIsYtReady(true), 3500);
    return () => clearTimeout(timer);
  }, [firstYouTubeSong, isYtReady]);

  const handleToggle = (song: TopRatedSong) => {
    const isYt = isYouTubeUrl(song.url);
    const isAud = isAudioUrl(song.url);
    const trackingSongId = song.userId === currentUserId ? undefined : song.id;

    if (activeSongId === song.id && isPlaying) {
      if (isYt) {
        ytPlayerRef.current?.pause();
      } else if (isAud) {
        audioPlayerRef.current?.pause();
      }
      setIsPlaying(false);
      return;
    }

    if (isYt) {
      if (activeTypeRef.current === "audio") {
        audioPlayerRef.current?.pause();
      }
      activeTypeRef.current = "youtube";
      setActiveSongId(song.id);
      setIsPlaying(true);
      ytPlayerRef.current?.loadAndPlay(song.url, trackingSongId);
    } else if (isAud) {
      if (activeTypeRef.current === "youtube") {
        ytPlayerRef.current?.pause();
      }
      activeTypeRef.current = "audio";
      setActiveSongId(song.id);
      setIsPlaying(true);
      audioPlayerRef.current?.loadAndPlay(song.url, trackingSongId);
    }
  };

  return (
    <>
      <PageHeader 
        title="10 השירים המובילים" 
        showBack 
      />

      <div className={styles.listCard}>
        {topRatedSongs.length === 0 ? (
          <div className={styles.empty}>אין מספיק דירוגים להצגת הרשימה.</div>
        ) : (
          <div className={styles.songsList}>
            {topRatedSongs.map((song, index) => {
              const isYt = isYouTubeUrl(song.url);
              const isRowActive = activeSongId === song.id;
              const isRowPlaying = isRowActive && isPlaying;
              const isRowLoading = isYt && !isYtReady;

              return (
                <div key={song.id} className={styles.songRow}>
                  <div className={styles.rank}>#{index + 1}</div>
                  <TopRatedPlayer
                    isPlaying={isRowPlaying}
                    isLoading={isRowLoading}
                    disabled={isRowLoading}
                    onToggle={() => handleToggle(song)}
                  />
                  <h2 className={styles.songTitle}>{song.title}</h2>
                  <div className={styles.actionsSection}>
                    <ArtistSocials socialLinks={song.socialLinks} />
                    <TopRatedFeedbackButton
                      songSlug={song.slug}
                      songUserId={song.userId}
                      currentUserId={currentUserId}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Single shared YouTube player for the entire Top 10 list (avoids loading 10 iframes on iOS) */}
      {firstYouTubeSong && (
        <UrlPlayer
          ref={ytPlayerRef}
          url={firstYouTubeSong.url}
          songId={firstYouTubeSong.userId === currentUserId ? undefined : firstYouTubeSong.id}
          isHidden
          playSource="top10"
          onReady={() => setIsYtReady(true)}
          onError={() => {
            setIsYtReady(true);
            if (activeTypeRef.current === "youtube") setIsPlaying(false);
          }}
          onPlay={() => {
            if (activeTypeRef.current === "youtube") setIsPlaying(true);
          }}
          onPause={() => {
            if (activeTypeRef.current === "youtube") setIsPlaying(false);
          }}
          onEnded={() => {
            if (activeTypeRef.current === "youtube") setIsPlaying(false);
          }}
        />
      )}

      {/* Single shared Audio player for MP3 songs in Top 10 */}
      {firstAudioSong && (
        <UrlPlayer
          ref={audioPlayerRef}
          url={firstAudioSong.url}
          songId={firstAudioSong.userId === currentUserId ? undefined : firstAudioSong.id}
          isHidden
          playSource="top10"
          onError={() => {
            if (activeTypeRef.current === "audio") setIsPlaying(false);
          }}
          onPlay={() => {
            if (activeTypeRef.current === "audio") setIsPlaying(true);
          }}
          onPause={() => {
            if (activeTypeRef.current === "audio") setIsPlaying(false);
          }}
          onEnded={() => {
            if (activeTypeRef.current === "audio") setIsPlaying(false);
          }}
        />
      )}
    </>
  );
}
