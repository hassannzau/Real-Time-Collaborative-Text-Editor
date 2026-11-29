import { expect, test, type Browser, type Page } from '@playwright/test'

/**
 * Two users (two separate browser contexts = two separate "computers") edit the same document.
 * The editors must always end up showing identical text.
 */

/** The text shown in the CodeMirror editor of a page. */
async function editorText(page: Page): Promise<string> {
  return page.locator('.cm-line').evaluateAll((lines) => lines.map((l) => l.textContent ?? '').join('\n'))
}

/** Opens a new document as user A and the same link as user B; waits until both are connected. */
async function openSharedDocument(browser: Browser): Promise<{ a: Page; b: Page }> {
  const a = await (await browser.newContext()).newPage()
  const b = await (await browser.newContext()).newPage()

  await a.goto('/')
  await a.getByRole('button', { name: 'New document' }).click()
  await expect(a).toHaveURL(/\/doc\/[0-9a-f-]{36}$/)
  const shareLink = await a.getByLabel('Share link').inputValue()
  expect(shareLink).toBe(a.url())

  await b.goto(shareLink)
  await expect(a.getByRole('status')).toHaveText('Connected')
  await expect(b.getByRole('status')).toHaveText('Connected')
  return { a, b }
}

/** Puts the cursor at `index` in the document (counted from the very start). */
async function placeCursor(page: Page, index: number): Promise<void> {
  await page.locator('.cm-content').click()
  await page.keyboard.press('Control+Home')
  for (let i = 0; i < index; i++) {
    await page.keyboard.press('ArrowRight')
  }
}

/** Waits until both editors show the same text, then returns it. */
async function expectSameText(a: Page, b: Page): Promise<string> {
  await expect.poll(async () => (await editorText(a)) === (await editorText(b)), { timeout: 15_000 }).toBe(true)
  return editorText(a)
}

test('typing in one browser appears in the other', async ({ browser }) => {
  const { a, b } = await openSharedDocument(browser)

  await a.locator('.cm-content').click()
  await a.keyboard.type('Hello from A')
  await expect.poll(() => editorText(b)).toBe('Hello from A')

  await placeCursor(b, 'Hello from A'.length)
  await b.keyboard.press('Enter')
  await b.keyboard.type('and B')
  await expect.poll(() => editorText(a)).toBe('Hello from A\nand B')
})

test('typing different text at the same position at the same time gives identical text', async ({ browser }) => {
  const { a, b } = await openSharedDocument(browser)

  await a.locator('.cm-content').click()
  await a.keyboard.type('Hello world')
  await expect.poll(() => editorText(b)).toBe('Hello world')

  // Both users put their cursor right after "Hello" ...
  await placeCursor(a, 5)
  await placeCursor(b, 5)
  // ... and type at the same time (a small delay per key, so the typing really overlaps).
  await Promise.all([
    a.keyboard.type(' AAAAAAAAAA', { delay: 15 }),
    b.keyboard.type(' BBBBBBBBBB', { delay: 15 }),
  ])

  const text = await expectSameText(a, b)
  // Both words are there, each one in one piece (the CRDT never mixes them), around the old text.
  expect([
    'Hello AAAAAAAAAA BBBBBBBBBB world',
    'Hello BBBBBBBBBB AAAAAAAAAA world',
  ]).toContain(text)

  // The server has the same text: a fresh page load shows it too.
  const c = await (await browser.newContext()).newPage()
  await c.goto(a.url())
  await expect.poll(() => editorText(c)).toBe(text)
})

test('stress: both users type, delete and add lines at the same time', async ({ browser }) => {
  const { a, b } = await openSharedDocument(browser)

  await a.locator('.cm-content').click()
  await a.keyboard.type('line one\nline two\nline three')
  await expect.poll(() => editorText(b)).toBe('line one\nline two\nline three')

  await placeCursor(a, 0)
  await placeCursor(b, 'line one\nline two'.length)

  async function userA() {
    for (let round = 0; round < 5; round++) {
      await a.keyboard.type(`A${round} `, { delay: 5 })
      await a.keyboard.press('Backspace')
      await a.keyboard.press('End')
      await a.keyboard.type(' !', { delay: 5 })
      await a.keyboard.press('ArrowDown')
    }
  }
  async function userB() {
    for (let round = 0; round < 5; round++) {
      await b.keyboard.type(`b${round}`, { delay: 5 })
      await b.keyboard.press('Enter')
      await b.keyboard.press('ArrowUp')
      await b.keyboard.press('Backspace')
    }
  }
  await Promise.all([userA(), userB()])

  const text = await expectSameText(a, b)
  expect(text.length).toBeGreaterThan(0)

  // And the server agrees with both of them.
  const c = await (await browser.newContext()).newPage()
  await c.goto(a.url())
  await expect.poll(() => editorText(c)).toBe(text)
})
