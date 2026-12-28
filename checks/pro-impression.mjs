// Run against a built dev site; intercept measurement before navigation, never buy.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

function geometry() {
  const card = document.querySelector('.sr-pro-plan');
  const name = card.querySelector('.ss-plan-name').getBoundingClientRect();
  const price = card.querySelector('.ss-plan-price').getBoundingClientRect();
  const visible = r => r.width > 0 && r.height > 0 && r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight;
  return { y: scrollY, card: card.getBoundingClientRect().top, name: name.top, price: price.top,
    titleVisible: visible(name), both: visible(name) && visible(price) };
}

const browser = await chromium.launch();
try {
  for (const [width, height] of [[390,844], [390,450], [1440,900]]) {
    const page = await browser.newPage({viewport:{width,height}});
    const events = [];
    await page.route('**/api/_site/events*', async route => {
      const event = route.request().postDataJSON();
      events.push(event);
      if (event.name === 'paywall_shown') event.at = await page.evaluate(geometry);
      await route.fulfill({status:204});
    });
    await page.goto(new URL('/pricing/', process.argv[2]).href);
    await page.evaluate(() => document.fonts.ready);
    const check = async (y, expected) => {
      if (y !== null) await page.evaluate(top => scrollTo({top,behavior:'instant'}), y);
      await page.waitForTimeout(1700);
      const frame = await page.evaluate(geometry);
      const views = events.filter(e => e.name === 'paywall_shown');
      console.log(`${width}x${height}`, JSON.stringify(frame), events.map(e => e.name));
      assert.equal(views.length, expected);
      if (expected) {
        assert.equal(views[0].props.offer_id, 'pro');
        assert.equal(views[0].at.both, true, 'title and price must be visible at dispatch');
        assert.equal(await page.locator('[data-shipsite-paywall]').count(), 1);
      }
      assert.ok(!events.some(e => /cta_click|checkout|purchase|paid_use/.test(e.name)));
      return frame;
    };
    const first = await check(null, width === 390 ? 0 : 1);
    assert.ok(events.some(e => e.name === 'page_view'));
    if (width === 390) {
      if (height === 844) {
        assert.ok(first.card < height && first.name >= height, 'only the card edge should show');
        const titleOnly = await check(Math.floor(first.price - height), 0);
        assert.ok(titleOnly.titleVisible && titleOnly.price >= height);
      } else assert.ok(first.card >= height);
      assert.ok((await check(750, 1)).both);
      assert.ok(!(await check(0, 1)).both);
      assert.ok((await check(750, 1)).both);
    } else {
      assert.ok(first.both);
      assert.ok((await check(1200, 1)).price < 0);
      assert.ok((await check(0, 1)).both);
    }
    await page.close();
  }
} finally { await browser.close(); }
