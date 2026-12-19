export const BACKGROUND_MODES = ["default", "solid", "gradient", "image"] as const;
export type ChatBackground = {
  mode: typeof BACKGROUND_MODES[number];
  start: string;
  end: string;
  angle: number;
  strength: number;
  image: string;
};

export const DEFAULT_BACKGROUND: ChatBackground = {
  mode: "default", start: "#91b8ec", end: "#d4a6ed", angle: 135, strength: 30, image: "",
};

export function isChatBackground(value: unknown): value is ChatBackground {
  if (!value || typeof value !== "object") return false;
  const { mode, start, end, angle, strength, image } = value as ChatBackground;
  return BACKGROUND_MODES.includes(mode)
    && [start, end].every(color => typeof color === "string" && /^#[\da-f]{6}$/i.test(color))
    && Number.isInteger(angle) && angle >= 0 && angle <= 360
    && Number.isInteger(strength) && strength >= 0 && strength <= 100
    && typeof image === "string" && image.length <= 2_000_000
    && (!image || /^data:image\/(webp|jpeg);base64,[\da-z+/]+=*$/i.test(image))
    && (mode !== "image" || !!image);
}

export function chatBackgroundStyle(bg: ChatBackground) {
  if (bg.mode === "default") return undefined;
  const veil = `color-mix(in srgb, var(--bg) ${100 - bg.strength}%, transparent)`;
  const paint = bg.mode === "image" ? `url("${bg.image}")`
    : bg.mode === "gradient" ? `linear-gradient(${bg.angle}deg, ${bg.start}, ${bg.end})`
    : `linear-gradient(${bg.start}, ${bg.start})`;
  return `linear-gradient(${veil}, ${veil}), ${paint} center / cover no-repeat var(--bg)`;
}
