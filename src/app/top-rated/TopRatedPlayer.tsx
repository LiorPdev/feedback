"use client";

import { Loader2, Pause, Play } from "lucide-react";
import btnStyles from "@/components/PlayButton.module.css";
import styles from "./top-rated.module.css";

interface TopRatedPlayerProps {
  isPlaying: boolean;
  isLoading: boolean;
  disabled?: boolean;
  onToggle: () => void;
}

export default function TopRatedPlayer({
  isPlaying,
  isLoading,
  disabled = false,
  onToggle,
}: TopRatedPlayerProps) {
  const iconSize = Math.round(36 * 0.45);

  return (
    <div className={styles.playerContainer}>
      <button
        className={`${btnStyles.btn} ${isPlaying ? btnStyles.playing : ""} ${styles.playButton} ${isPlaying ? styles.isPlaying : ""}`}
        style={{ width: 36, height: 36 }}
        onClick={onToggle}
        disabled={disabled}
        title={isPlaying ? "עצור" : "נגן"}
        aria-label={isPlaying ? "עצור" : "נגן"}
        type="button"
      >
        {isLoading ? (
          <Loader2 size={iconSize} className={btnStyles.spin} />
        ) : isPlaying ? (
          <Pause size={iconSize} fill="currentColor" />
        ) : (
          <Play size={iconSize} fill="currentColor" style={{ marginLeft: "1px" }} />
        )}
      </button>
    </div>
  );
}
