import { toSvg } from 'html-to-image';

type Options = NonNullable<Parameters<typeof toSvg>[1]>;

/**
 * A node as a PNG data URL. Unlike the library's own, the canvas is kept in ordinary memory (`willReadFrequently`):
 * it is read straight back anyway, and Safari without a working graphics chip gives an empty picture for the other kind.
 */
export async function toPng(node: HTMLElement, options: Options): Promise<string> {
  const image = new Image();
  image.src = await toSvg(node, options);
  await image.decode();
  // Drawn a frame later, as the library does: Safari may have the picture's own images ready only then.
  await new Promise((ok) => { requestAnimationFrame(ok); });
  const ratio = options.pixelRatio ?? 1;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.naturalWidth * ratio);
  canvas.height = Math.round(image.naturalHeight * ratio);
  canvas.getContext('2d', { willReadFrequently: true })!.drawImage(image, 0, 0, canvas.width, canvas.height);
  const url = canvas.toDataURL();
  if (!url.startsWith('data:image/png')) throw new Error('The browser could not make the picture');
  return url;
}
