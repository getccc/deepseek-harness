/** WeWork artwork and welcome-page presentation for the Runner, employee Web and public Chatbox. */
import { halfHourAt } from './client/day-parts.ts'
import { en, zh } from './client/locales.ts'
import type { LoginLocale } from './pages.ts'

export { PAGE_STYLE as signInStyle, pageCopy } from './pages.ts'
export { XIAOWEI_FIGURE_SOURCE, XIAOWEI_FIGURE_WIDTH, XIAOWEI_FIGURE_HEIGHT } from './xiaowei-avatar.ts'

/** Read the signed-in member's welcome lines for the browser's local time.
 * @param locale - display language.
 * @param name - member display name.
 * @param now - local wall-clock time.
 * @returns the headline, tagline and milliseconds until the next greeting.
 */
export function memberWelcome(locale: LoginLocale, name: string, now: Date): { headline: string; tagline: string; endsIn: number } {
  const { part, halfHour, endsIn } = halfHourAt(now)
  const words = locale === 'zh-CN' ? zh : en
  return { headline: words[`hero.${part}.greeting`].replace('{name}', () => name), tagline: words[`hero.tagline.${halfHour}`], endsIn }
}
