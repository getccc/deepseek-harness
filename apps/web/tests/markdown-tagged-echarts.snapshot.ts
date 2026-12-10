/** Reopen an assistant reply containing a tagged chart and expose its option to the ECharts fence renderer. */
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { launchWebScaffold, seedSession } from './scaffold.ts'
import { newEnglishPage } from './support.ts'

const recording = new URL('../../../snapshots/web/markdown-tagged-echarts/session.v4.jsonl', import.meta.url)

it('replays a tagged ECharts reply through the same code block as an echarts fence', async () => {
  const scaffold = await launchWebScaffold({})
  try {
    await seedSession(scaffold, await readFile(recording, 'utf8'), 'markdown-tagged-echarts')
    const browser = await chromium.launch()
    try {
      const page = await newEnglishPage(browser)
      await page.goto(scaffold.authenticatedUrl)
      await page.getByRole('treeitem').first().click()
      await page.getByRole('treeitem').nth(1).click()
      const block = page.locator('.md-code-block').filter({ has: page.locator('[class*="infostring"]', { hasText: 'echarts' }) })
      const option = await block.locator('pre').innerText()
      expect(JSON.parse(option)).toMatchObject({
        xAxis: { data: ['A', 'B'] }, series: [{ type: 'bar', data: [4, 7] }],
      })
    } finally {
      await browser.close()
    }
  } finally {
    await scaffold.close()
  }
}, 120_000)
