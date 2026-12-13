// Draws the spaces menu's title as SF Symbols, one per desktop, in one image.

import {
  type TitleIcon,
  titleIcon,
  type TitleItem,
} from "../engine/space-menu";

/** The image's height, which fits the menu bar. */
const HEIGHT = 18;
/** Each symbol's size. */
const SYMBOL = 16;
/** The space between a display's symbols. */
const GAP = 2;
/** The space between displays, with a line down the middle. */
const DISPLAY_GAP = 9;
/** How far the line between displays stops short of the top and bottom. */
const LINE_INSET = 3;
/** The opacity of the line between displays. */
const LINE_ALPHA = 0.3;
/** The opacity of a faint symbol, for a desktop that isn't showing. */
const FAINT_ALPHA = 0.4;

/**
 * The title as one image, or null if any item has no symbol, or it couldn't be
 * drawn. It's a template image, so macOS colors it to suit the menu bar.
 */
export function drawTitleIcons(groups: TitleItem[][]): HSImage | null {
  const elements: HSCanvasElement[] = [];
  let x = 0;
  for (const [index, items] of groups.entries()) {
    if (index > 0) {
      elements.push({
        type: "rectangle",
        action: "fill",
        fillColor: { white: 0, alpha: LINE_ALPHA },
        frame: {
          x: x + DISPLAY_GAP / 2 - 0.5,
          y: LINE_INSET,
          w: 1,
          h: HEIGHT - 2 * LINE_INSET,
        },
      });
      x += DISPLAY_GAP;
    }
    for (const [position, item] of items.entries()) {
      const icon = titleIcon(item);
      const layers = icon && iconElements(icon);
      if (!layers) return null;
      if (position > 0) x += GAP;
      const frame = { x, y: (HEIGHT - SYMBOL) / 2, w: SYMBOL, h: SYMBOL };
      elements.push(...layers.map((layer) => ({ ...layer, frame })));
      x += SYMBOL;
    }
  }
  if (x === 0) return null;

  const canvas = hs.canvas.create({ x: 0, y: 0, w: x, h: HEIGHT });
  try {
    canvas.appendElements(elements);
    const image = canvas.imageFromCanvas();
    if (image) image.template = true;
    return image;
  } finally {
    canvas.destroy();
  }
}

/**
 * The elements that draw an icon, without their frame. A filled symbol's number
 * is drawn in opaque white, which a template image shows in the same color as
 * the rest, so a filled icon is a filled square with the outlined symbol, number
 * and all, cut out of it, and its outline drawn back.
 */
function iconElements({
  symbol,
  filled,
  faint,
}: TitleIcon): HSCanvasElement[] | null {
  const outlined = symbolImage(symbol);
  if (!outlined) return null;
  const imageAlpha = faint ? FAINT_ALPHA : 1;
  if (!filled) return [{ type: "image", image: outlined, imageAlpha }];

  const square = symbolImage("square.fill");
  const outline = symbolImage("square");
  if (!square || !outline) return null;
  return [
    { type: "image", image: square, imageAlpha },
    { type: "image", image: outlined, compositeRule: "destinationOut" },
    { type: "image", image: outline, imageAlpha },
  ];
}

function symbolImage(name: string): HSImage | null {
  const image = HSImage.fromSymbol(name);
  // A canvas doesn't draw template images, which symbols are.
  if (image) image.template = false;
  return image;
}
