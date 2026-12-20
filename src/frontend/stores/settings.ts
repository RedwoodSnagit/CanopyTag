import { create } from 'zustand';

type Theme = 'dark' | 'light';
type FontSize = 'small' | 'medium' | 'large';

interface Preferences {
  theme: Theme;
  fontSize: FontSize;
  showRatings: boolean;
}

interface SettingsState extends Preferences {
  setTheme: (theme: Theme) => void;
  setFontSize: (size: FontSize) => void;
  setShowRatings: (show: boolean) => void;
}

const STORAGE_KEY = 'canopytag-settings';

function loadSettings(): Preferences {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored) {
      const parsed = JSON.parse(stored);
      return {
        theme: parsed.theme === 'light' ? 'light' : 'dark',
        fontSize: (['small', 'medium', 'large'] as const).includes(parsed.fontSize) ? parsed.fontSize : 'medium',
        showRatings: parsed.showRatings === true,
      };
    }
  } catch { /* ignore */ }
  return { theme: 'dark', fontSize: 'medium', showRatings: false };
}

function applySettings(theme: Theme, fontSize: FontSize) {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('data-theme', theme);
  document.documentElement.setAttribute('data-font', fontSize);
}

const initial = loadSettings();
applySettings(initial.theme, initial.fontSize);

export const useSettings = create<SettingsState>((set) => ({
  ...initial,
  setTheme: theme => set({ theme }),
  setFontSize: fontSize => set({ fontSize }),
  setShowRatings: showRatings => set({ showRatings }),
}));

useSettings.subscribe(({ theme, fontSize, showRatings }) => {
  applySettings(theme, fontSize);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ theme, fontSize, showRatings }));
  } catch { /* Keep the selection for this session if storage is unavailable. */ }
});
