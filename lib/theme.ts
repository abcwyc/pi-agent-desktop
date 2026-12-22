export const THEME_OPTIONS = [
  { id: "auto", label: "settings.themeSystem" },
  { id: "light", label: "settings.themeLight" },
  { id: "dark", label: "settings.themeDark" },
] as const;

export type ThemePreference = (typeof THEME_OPTIONS)[number]["id"];
export type ResolvedTheme = Exclude<ThemePreference, "auto">;

export const DEFAULT_PALETTE = { color: "#808080", transparency: 0, gradient: 0 };
export type ThemePalette = typeof DEFAULT_PALETTE;

export function normalizePalette(value: unknown): ThemePalette {
  const p = value as Partial<ThemePalette> | null;
  const percent = (n: unknown) => typeof n === "number" && Number.isFinite(n)
    ? Math.min(100, Math.max(0, Math.round(n))) : 0;
  return {
    color: typeof p?.color === "string" && /^#[0-9a-f]{6}$/i.test(p.color) ? p.color : DEFAULT_PALETTE.color,
    transparency: percent(p?.transparency),
    gradient: percent(p?.gradient),
  };
}

export function applyPalette(root: HTMLElement, palette: ThemePalette) {
  const { color, transparency, gradient } = palette;
  root.toggleAttribute("data-tinted", color !== DEFAULT_PALETTE.color || !!transparency || !!gradient);
  root.style.setProperty("--palette-color", color);
  root.style.setProperty("--palette-opacity", `${100 - transparency}%`);
  root.style.setProperty("--palette-gradient", `${gradient}%`);
}

export function isThemePreference(value: unknown): value is ThemePreference {
  return THEME_OPTIONS.some((option) => option.id === value);
}

export function isDarkTheme(theme: ResolvedTheme): boolean {
  return theme === "dark";
}

// Apply the saved palette before first paint, including when storage is blocked.
export const THEME_INIT_SCRIPT = `(function(){
  var t="auto", r=document.documentElement;
  try {
    var s=localStorage.getItem("pi-theme");
    if(${JSON.stringify(THEME_OPTIONS.map((option) => option.id))}.includes(s)) t=s;
  } catch(e){}
  if(t==="auto") t=window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";
  r.dataset.theme=t;
  r.classList.toggle("dark",t==="dark");
  try {
    var p=JSON.parse(localStorage.getItem("pi-palette-"+t));
    if(!p || typeof p.color!=="string" || !/^#[0-9a-f]{6}$/i.test(p.color)) return;
    function percent(n){return Number.isFinite(n)?Math.min(100,Math.max(0,Math.round(n))):0}
    var a=percent(p.transparency), g=percent(p.gradient);
    r.toggleAttribute("data-tinted",p.color!=="${DEFAULT_PALETTE.color}" || !!a || !!g);
    r.style.setProperty("--palette-color",p.color);
    r.style.setProperty("--palette-opacity",(100-a)+"%");
    r.style.setProperty("--palette-gradient",g+"%");
  } catch(e){}
})();`;
