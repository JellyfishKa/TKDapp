const ink = '#15293B';

function luminance(hex: string): number {
  const channels = [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16) / 255);
  const linear = channels.map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
}

export function foregroundOn(background: string): string {
  if (!/^#[0-9a-fA-F]{6}$/.test(background)) return ink;
  const level = luminance(background);
  const whiteContrast = 1.05 / (level + 0.05);
  const inkContrast = (level + 0.05) / (luminance(ink) + 0.05);
  if (whiteContrast < 4.5 && inkContrast < 4.5) return '#000000';
  return whiteContrast >= inkContrast ? '#FFFFFF' : ink;
}

export function readableAccent(accent: string): string {
  return /^#[0-9a-fA-F]{6}$/.test(accent) && 1.05 / (luminance(accent) + 0.05) >= 4.5 ? accent : ink;
}
