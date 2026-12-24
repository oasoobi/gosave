import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { DEFAULT_SETTINGS, loadSettings, persistSettings } from "@/lib/app-settings";
import {
  normalizeMaxConcurrentDownloads,
  type AppSettings,
  type SaveDestination,
} from "@/lib/app-settings-rules";

export type SettingsContextType = {
  settings: AppSettings;
  /** 起動時の読み込みが完了したか（完了前は Picker を出さずちらつきを防ぐ） */
  isLoaded: boolean;
  saveDestination: SaveDestination;
  maxConcurrentDownloads: number;
  setSaveDestination: (destination: SaveDestination) => void;
  setMaxConcurrentDownloads: (n: number) => void;
};

const SettingsContext = createContext<SettingsContextType | undefined>(undefined);

export const SettingsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [settings, setSettings] = useState<AppSettings>({ ...DEFAULT_SETTINGS });
  const [isLoaded, setIsLoaded] = useState(false);

  const settingsRef = useRef<AppSettings>(settings);
  const loadedRef = useRef(false);
  // 読み込み完了前に変更された項目。読み込み後に対象へ上書きする。
  const pendingRef = useRef<Partial<AppSettings>>({});
  const mutatedRef = useRef(false);

  useEffect(() => {
    let active = true;

    (async () => {
      const loaded = await loadSettings();
      if (!active) return;

      const pending = pendingRef.current;
      pendingRef.current = {};

      const next: AppSettings = { ...loaded, ...pending };
      const hasPending = Object.keys(pending).length > 0;

      settingsRef.current = next;
      loadedRef.current = true;
      setSettings(next);
      setIsLoaded(true);

      // 読み込み前にユーザーが変更していた場合は、その値を含めた最新値を保存し直す。
      if (hasPending && mutatedRef.current) {
        void persistSettings(next);
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  const applySettings = useCallback(
    (patch: Partial<AppSettings>) => {
      mutatedRef.current = true;

      if (!loadedRef.current) {
        pendingRef.current = { ...pendingRef.current, ...patch };
      }

      const prev = settingsRef.current;
      const next: AppSettings = { ...prev, ...patch };

      if (
        next.saveDestination === prev.saveDestination &&
        next.maxConcurrentDownloads === prev.maxConcurrentDownloads
      ) {
        return;
      }

      settingsRef.current = next;
      setSettings(next);
      void persistSettings(next);
    },
    [],
  );

  const setSaveDestination = useCallback(
    (destination: SaveDestination) => {
      applySettings({ saveDestination: destination });
    },
    [applySettings],
  );

  const setMaxConcurrentDownloads = useCallback(
    (n: number) => {
      applySettings({ maxConcurrentDownloads: normalizeMaxConcurrentDownloads(n) });
    },
    [applySettings],
  );

  const value = useMemo<SettingsContextType>(
    () => ({
      settings,
      isLoaded,
      saveDestination: settings.saveDestination,
      maxConcurrentDownloads: settings.maxConcurrentDownloads,
      setSaveDestination,
      setMaxConcurrentDownloads,
    }),
    [settings, isLoaded, setSaveDestination, setMaxConcurrentDownloads],
  );

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
};

export const useSettings = () => {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error("useSettings must be used within SettingsProvider");
  return ctx;
};
