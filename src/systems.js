// The systems TAF-Retro knows. To add one: compile a libretro core into cores/, then describe it here.
export const SYSTEMS = {
  gb: { name: 'Game Boy', short: 'GB', core: 'gambatte', files: ['gb'], shape: 10 / 9 },
  gbc: { name: 'Game Boy Color', short: 'GBC', core: 'gambatte', files: ['gbc', 'cgb'], shape: 10 / 9 },
  // An NES pixel is a little wider than tall, and TVs hid the top and bottom rows.
  nes: { name: 'NES', short: 'NES', core: 'fceumm', files: ['nes'], shape: 256 * 8 / 7 / 224, trim: 8 },
};
for (const [id, system] of Object.entries(SYSTEMS)) system.id = id;

/** What the four grays of a plain Game Boy look like. */
export const SHADES = [
  { name: 'Gray', options: { gambatte_gb_colorization: 'disabled' } },
  { name: 'Pocket', options: { gambatte_gb_colorization: 'internal', gambatte_gb_internal_palette: 'GB - Pocket' } },
  { name: 'Pea green', options: { gambatte_gb_colorization: 'internal', gambatte_gb_internal_palette: 'GB - DMG' } },
  { name: 'Backlight', options: { gambatte_gb_colorization: 'internal', gambatte_gb_internal_palette: 'GB - Light' } },
  { name: 'As on a Color', options: { gambatte_gb_colorization: 'GBC' } },
];

/** Which system a file is for, or null. A Game Boy cartridge says itself whether it wants color. */
export function systemOf(file, bytes) {
  const ending = file.toLowerCase().split('.').at(-1), system = Object.values(SYSTEMS).find(s => s.files.includes(ending));
  if (system?.core === 'gambatte' && bytes?.length > 0x143) return bytes[0x143] & 0x80 ? SYSTEMS.gbc : SYSTEMS.gb;
  return system ?? null;
}

/** "Some Game, The (USA) (Rev 1).gb" is "The Some Game". */
export function titleOf(file) {
  let name = file.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').replace(/\s*[([][^)\]]*[)\]]/g, '').trim();
  const the = name.match(/^(.*), (The|A|An)( - .*)?$/); if (the) name = `${the[2]} ${the[1]}${the[3] ?? ''}`;
  return name || file;
}
