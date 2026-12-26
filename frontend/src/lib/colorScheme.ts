export type ColorScheme = 'light' | 'dark';

export const currentColorScheme = (): ColorScheme =>
  document.documentElement.classList.contains('dark') ? 'dark' : 'light';

/** Applies and saves the choice; `public/color-scheme.js` restores it. */
export function applyColorScheme(scheme: ColorScheme) {
  document.documentElement.classList.toggle('dark', scheme === 'dark');
  const meta = document.querySelector<HTMLMetaElement>(
    'meta[name="color-scheme"]',
  );
  if (meta) meta.content = scheme;
  try {
    localStorage.setItem('campushr-color-scheme', scheme);
  } catch {
    // A browser that blocks storage keeps the choice for this visit only.
  }
}
