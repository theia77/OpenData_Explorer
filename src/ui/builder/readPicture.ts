/** Turns a picture file into text the report can hold, made smaller when it is large: every save carries it. */
const TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml'];
export const PICTURE_ACCEPT = '.png,.jpg,.jpeg,.webp,.gif,.svg';
/** Of the picture as text: about 750 KB of file. */
const MAX_TEXT = 1_000_000;
const SIDES = [1600, 1100, 750, 500, 300];

export interface Picture { url: string; width: number; height: number }

const typeOf = (f: File) => {
  const known: Record<string, string> = { png: TYPES[0], jpg: TYPES[1], jpeg: TYPES[1], webp: TYPES[2], gif: TYPES[3], svg: TYPES[4] };
  return TYPES.includes(f.type) ? f.type : known[f.name.split('.').pop()?.toLowerCase() ?? ''];
};

const asText = (blob: Blob) => new Promise<string>((done, no) => {
  const r = new FileReader();
  r.onload = () => done(String(r.result));
  r.onerror = () => no(r.error ?? new Error('The file could not be read'));
  r.readAsDataURL(blob);
});

const load = (url: string, name: string) => new Promise<HTMLImageElement>((done, no) => {
  const img = new Image();
  img.onload = () => done(img);
  img.onerror = () => no(new Error(`${name} could not be opened as a picture.`));
  img.src = url;
});

export async function readPicture(file: File): Promise<Picture> {
  const type = typeOf(file);
  if (!type) throw new Error(`${file.name} is not a picture. Choose a PNG, JPG, WebP, GIF or SVG file.`);
  const url = await asText(new Blob([file], { type }));
  const img = await load(url, file.name);
  // An SVG may have no size of its own.
  const width = img.naturalWidth || 320;
  const height = img.naturalHeight || 200;
  if (url.length <= MAX_TEXT) return { url, width, height };
  if (type === 'image/svg+xml' || type === 'image/gif') throw new Error(`${file.name} is too large for a report. Use a GIF or SVG under 750 KB, or a PNG or JPG of any size.`);
  const canvas = document.createElement('canvas');
  const draw = canvas.getContext('2d');
  if (!draw) throw new Error('This browser could not make the picture smaller.');
  for (const side of SIDES) {
    const scale = Math.min(1, side / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    draw.drawImage(img, 0, 0, canvas.width, canvas.height);
    // PNG keeps see-through parts, which JPEG would fill with black.
    const small = type === 'image/jpeg' ? canvas.toDataURL('image/jpeg', 0.85) : canvas.toDataURL('image/png');
    if (small.length <= MAX_TEXT) return { url: small, width, height };
  }
  throw new Error(`${file.name} could not be made small enough for a report.`);
}

/** The size a picture starts with on the page: its own, within limits, in its own proportions. */
export function startSize({ width, height }: Picture): { width: number; height: number } {
  const k = Math.min(1, 480 / width, 360 / height);
  return { width: Math.max(24, Math.round(width * k)), height: Math.max(24, Math.round(height * k)) };
}
