import type { Area } from "@shared/editor";

const MARGIN = 0.15;
const MIN_MARGIN = 24;
const PICTURE_RATIOS = [1, 3 / 2, 2 / 3];

const fit = (start: number, length: number, limit: number) => {
  const size = Math.min(length, limit);
  return [Math.max(0, Math.min(start, limit - size)), size] as const;
};

export function frameAround([x, y, width, height]: Area, document: { width: number; height: number }): Area {
  const margin = Math.max(MIN_MARGIN, MARGIN * Math.max(width, height));
  const wide = width + 2 * margin;
  const tall = height + 2 * margin;
  const ratio = PICTURE_RATIOS.reduce((best, next) =>
    Math.abs(Math.log(wide / tall / next)) < Math.abs(Math.log(wide / tall / best)) ? next : best,
  );
  const frameWidth = Math.max(wide, tall * ratio);
  const frameHeight = Math.max(tall, wide / ratio);
  const [left, usedWidth] = fit(x + width / 2 - frameWidth / 2, frameWidth, document.width);
  const [top, usedHeight] = fit(y + height / 2 - frameHeight / 2, frameHeight, document.height);
  return [Math.round(left), Math.round(top), Math.round(usedWidth), Math.round(usedHeight)];
}
