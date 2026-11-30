/**
 * Document icon sprite: one hidden `<svg>` whose `<symbol>` children carry
 * every product icon, so ui-primitives icons render through `<use>` and
 * inherit `currentColor` and CSS variables at each use site.
 */
import type { Context } from '@deepseek-ai/cordis'
import { createIconSprite, type IconReplacements } from '@deepseek-ai/dsh-client-ui-primitives/client'

export type { IconReplacements } from '@deepseek-ai/dsh-client-ui-primitives/client'

/**
 * Mount the sprite and keep each symbol on the active theme's replacement or
 * the ui-primitives default; plugin disposal removes the sprite.
 * @param ctx - owning plugin context; `theme/change` snapshots drive updates.
 * @param icons - replacements of the theme active at install time.
 */
export function installIconSprite(ctx: Context, icons: IconReplacements | undefined): void {
  if (typeof document === 'undefined') return
  const { element, update } = createIconSprite(icons)
  ctx.effect(() => {
    document.body.prepend(element)
    return () => { element.remove() }
  }, 'ui-theme: icon sprite')
  ctx.on('theme/change', (snapshot) => { update(snapshot.active.icons) })
}
