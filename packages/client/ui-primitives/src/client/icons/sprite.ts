/** SVG artwork for product icons rendered in one browser document. */
import { ICON_SYMBOLS, type IconSymbolId } from './artwork.ts'

const SVG_NS = 'http://www.w3.org/2000/svg'

/** Theme SVG replacements keyed by product symbol id. */
export type IconReplacements = Readonly<Partial<Record<IconSymbolId, string>>>
/** Root attributes that size or label one rendering, not the reusable artwork. */
const DROPPED_ATTRIBUTES = new Set(['width', 'height', 'xmlns', 'class', 'aria-hidden'])

function toSymbol(id: string, markup: string): SVGSymbolElement {
  const root = new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement
  const symbol = document.createElementNS(SVG_NS, 'symbol')
  for (const { name, value } of root.attributes) if (!DROPPED_ATTRIBUTES.has(name)) symbol.setAttribute(name, value)
  symbol.id = id
  symbol.append(...[...root.childNodes].map(node => document.importNode(node, true)))
  return symbol
}

/**
 * Create a detached product icon sprite for a client shell or standalone page.
 * @param icons - optional validated theme replacements for the bundled symbols.
 * @returns the SVG to mount in the document and an updater for theme changes.
 */
export function createIconSprite(icons?: IconReplacements): { element: SVGSVGElement; update: (icons?: IconReplacements) => void } {
  const sprite = document.createElementNS(SVG_NS, 'svg')
  sprite.setAttribute('aria-hidden', 'true')
  sprite.setAttribute('data-dsh-icon-sprite', '')
  sprite.style.cssText = 'position: absolute; width: 0; height: 0; overflow: hidden'
  const rendered = new Map<string, SVGSymbolElement>()
  const markups = new Map<string, string>()
  const apply = (replacements: IconReplacements = {}): void => {
    for (const [id, fallback] of Object.entries(ICON_SYMBOLS) as [IconSymbolId, string][]) {
      const markup = replacements[id] ?? fallback
      if (markups.get(id) === markup) continue
      const symbol = toSymbol(id, markup)
      const previous = rendered.get(id)
      if (previous === undefined) sprite.append(symbol)
      else previous.replaceWith(symbol)
      rendered.set(id, symbol)
      markups.set(id, markup)
    }
  }
  apply(icons)
  return { element: sprite, update: apply }
}
