import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { Audio } from "expo-av";
import { DEFAULT_API_URL, resolveAudioUrl } from "./feedData";
import { getCachedAudioUri } from "./offlineStore";

interface AudioPlayerContextValue {
  activePaperId: string | null;
  activeTitle: string | null;
  isPlaying: boolean;
  isLoading: boolean;
  positionMs: number;
  durationMs: number;
  togglePlay: (
    paperId: string,
    audioUrl?: string | null,
    fallbackDurationSec?: number,
    title?: string
  ) => Promise<void>;
  stop: () => Promise<void>;
}

const AudioPlayerContext = createContext<AudioPlayerContextValue>({
  activePaperId: null,
  activeTitle: null,
  isPlaying: false,
  isLoading: false,
  positionMs: 0,
  durationMs: 0,
  togglePlay: async () => {},
  stop: async () => {},
});

export function AudioPlayerProvider({ children }: { children: React.ReactNode }) {
  const [activePaperId, setActivePaperId] = useState<string | null>(null);
  const [activeTitle, setActiveTitle] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [positionMs, setPositionMs] = useState(0);
  const [durationMs, setDurationMs] = useState(0);
  const soundRef = useRef<Audio.Sound | null>(null);
  const activeIdRef = useRef<string | null>(null);

  const unloadCurrent = useCallback(async () => {
    if (soundRef.current) {
      try {
        await soundRef.current.unloadAsync();
      } catch {
        // ignore unload errors
      }
      soundRef.current = null;
    }
    setIsPlaying(false);
    setPositionMs(0);
  }, []);

  useEffect(() => {
    return () => {
      void unloadCurrent();
    };
  }, [unloadCurrent]);

  const stop = useCallback(async () => {
    await unloadCurrent();
    activeIdRef.current = null;
    setActivePaperId(null);
    setActiveTitle(null);
    setDurationMs(0);
  }, [unloadCurrent]);

  const togglePlay = useCallback(
    async (
      paperId: string,
      audioUrl?: string | null,
      fallbackDurationSec: number = 60,
      title?: string
    ) => {
      if (isLoading) return;

      if (activeIdRef.current === paperId && soundRef.current) {
        try {
          if (isPlaying) {
            await soundRef.current.pauseAsync();
            setIsPlaying(false);
          } else {
            await soundRef.current.playAsync();
            setIsPlaying(true);
          }
        } catch {
          setIsPlaying(false);
        }
        return;
      }

      setIsLoading(true);
      await unloadCurrent();
      activeIdRef.current = paperId;
      setActivePaperId(paperId);
      setActiveTitle(title ?? null);
      setDurationMs(fallbackDurationSec * 1000);

      try {
        await Audio.setAudioModeAsync({
          playsInSilentModeIOS: true,
          staysActiveInBackground: true,
        });
        const cachedUri = await getCachedAudioUri(paperId);
        const uri =
          cachedUri ?? resolveAudioUrl(paperId, audioUrl, DEFAULT_API_URL);

        const { sound } = await Audio.Sound.createAsync(
          { uri },
          { shouldPlay: true },
          (status) => {
            if (!status.isLoaded || activeIdRef.current !== paperId) return;
            setPositionMs(status.positionMillis ?? 0);
            if (status.durationMillis) {
              setDurationMs(status.durationMillis);
            }
            if (status.didJustFinish) {
              setIsPlaying(false);
              setPositionMs(0);
            }
          }
        );

        if (activeIdRef.current !== paperId) {
          await sound.unloadAsync();
          return;
        }

        soundRef.current = sound;
        setIsPlaying(true);
      } catch {
        activeIdRef.current = null;
        setActivePaperId(null);
        setActiveTitle(null);
        setIsPlaying(false);
      } finally {
        setIsLoading(false);
      }
    },
    [isLoading, isPlaying, unloadCurrent]
  );

  return (
    <AudioPlayerContext.Provider
      value={{
        activePaperId,
        activeTitle,
        isPlaying,
        isLoading,
        positionMs,
        durationMs,
        togglePlay,
        stop,
      }}
    >
      {children}
    </AudioPlayerContext.Provider>
  );
}

export function useAudioPlayer(): AudioPlayerContextValue {
  return useContext(AudioPlayerContext);
}
