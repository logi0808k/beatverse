import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { DEFAULT_SETTINGS, loadLocalSettings, saveLocalSettings } from '../lib/localStore';
import { sharedAudioEngine } from '../lib/audioSynth';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { patchServerProfileMe } from '../services/apiClient';
import type { GameSettings } from '../types/game';

interface SettingsContextValue {
  settings: GameSettings;
  updateSettings: (partial: Partial<GameSettings>) => void;
  resetSettings: () => void;
  syncFromRemote: (remote: Partial<GameSettings>) => void;
  persistToRemote: (userId: string, next?: GameSettings) => Promise<void>;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<GameSettings>(() => loadLocalSettings());

  // Apply theme, UI scale, and audio volumes immediately
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', settings.theme);
    document.documentElement.style.fontSize = `${Math.round(16 * settings.uiScale)}px`;
    sharedAudioEngine.setVolumes(settings.musicVolume, settings.sfxVolume);
    sharedAudioEngine.setUiSfxEnabled(settings.uiSfxEnabled !== false);
    saveLocalSettings(settings);
  }, [settings]);

  const persistToRemote = useCallback(
    async (userId: string, next?: GameSettings) => {
      if (!isSupabaseConfigured || !supabase) return;
      const payload = next ?? settings;
      const token = await supabase.auth
        .getSession()
        .then((r) => r.data.session?.access_token ?? null)
        .catch(() => null);
      if (token) {
        try {
          await patchServerProfileMe(token, {
            settings: payload as unknown as Record<string, unknown>,
          });
          return;
        } catch {
          // Fallback to direct Supabase client
        }
      }
      const { error } = await supabase
        .from('profiles')
        .update({ settings: payload, updated_at: new Date().toISOString() })
        .eq('id', userId);
      if (error) throw new Error(error.message);
    },
    [settings]
  );

  const updateSettings = useCallback((partial: Partial<GameSettings>) => {
    setSettings((prev) => {
      const merged: GameSettings = {
        ...prev,
        ...partial,
        keyBindings: partial.keyBindings
          ? { ...prev.keyBindings, ...partial.keyBindings }
          : prev.keyBindings,
        judgementWindows: partial.judgementWindows
          ? { ...prev.judgementWindows, ...partial.judgementWindows }
          : prev.judgementWindows,
        equippedSkins: partial.equippedSkins
          ? { ...prev.equippedSkins, ...partial.equippedSkins }
          : prev.equippedSkins,
      };
      return merged;
    });
  }, []);

  const resetSettings = useCallback(() => {
    setSettings({
      ...DEFAULT_SETTINGS,
      keyBindings: {
        4: [...DEFAULT_SETTINGS.keyBindings[4]],
        6: [...DEFAULT_SETTINGS.keyBindings[6]],
        7: [...DEFAULT_SETTINGS.keyBindings[7]],
        8: [...DEFAULT_SETTINGS.keyBindings[8]],
      },
      judgementWindows: { ...DEFAULT_SETTINGS.judgementWindows },
      equippedSkins: { ...DEFAULT_SETTINGS.equippedSkins },
    });
  }, []);

  const syncFromRemote = useCallback((remote: Partial<GameSettings>) => {
    if (!remote || typeof remote !== 'object') return;
    setSettings((prev) => ({
      ...prev,
      ...remote,
      keyBindings: { ...prev.keyBindings, ...(remote.keyBindings ?? {}) },
      judgementWindows: { ...prev.judgementWindows, ...(remote.judgementWindows ?? {}) },
      equippedSkins: { ...prev.equippedSkins, ...(remote.equippedSkins ?? {}) },
    }));
  }, []);

  return (
    <SettingsContext.Provider
      value={{ settings, updateSettings, resetSettings, syncFromRemote, persistToRemote }}
    >
      {children}
    </SettingsContext.Provider>
  );
}

export function useSettings() {
  const ctx = useContext(SettingsContext);
  if (!ctx) throw new Error('useSettings must be used within SettingsProvider');
  return ctx;
}
