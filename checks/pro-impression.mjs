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

const base = process.argv[2] || process.env.BASE_URL || 'http://127.0.0.1:3000';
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
    await page.goto(new URL('/pricing/', base).href);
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

  // Isolated browser fixtures exercise the purchase control without ever
  // sending a checkout request to a Worker or payment provider.
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const events = [], submissions = [];
  const plan = { id: 'pro', period: 'onetime', amount_usd: 4.99, limits: { batchExport: true, savedPresets: 30 } };
  await page.route('**/api/_site/events*', route => {
    events.push(route.request().postDataJSON());
    return route.fulfill({ status: 204 });
  });
  await page.route('**/api/pay/status*', route => route.fulfill({ json: { ready: true, keysBound: true, mode: 'test' } }));
  await page.route('**/api/pay/plan*', route => route.fulfill({ json: { plans: [plan, { id: 'pro-yearly', period: 'yearly' }] } }));
  await page.route('**/api/auth/config*', route => route.fulfill({ json: { sign_in_ready: true } }));
  await page.route('**/api/auth/me*', route => route.fulfill({ json: { signedIn: true, user: { email: 'fixture@example.invalid' }, plan: 'free', subscription: false } }));
  await page.route('**/api/pay/checkout**', route => {
    const request = route.request();
    submissions.push({ method: request.method(), url: request.url(), body: request.postData() });
    return route.fulfill({ status: 204 });
  });
  await page.context().addCookies([{ name: 'shipsite_session_hint', value: '1', url: new URL('/', base).href }]);
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const price = document.querySelector('.sr-pro-plan .ss-plan-price');
      if (price) price.style.visibility = 'hidden';
    });
  });
  await page.goto(new URL('/pricing/?resume=pro&period=onetime', base).href);
  const buy = page.locator('.sr-pro-plan button[data-shipsite-checkout]');
  await buy.waitFor();
  await page.waitForTimeout(1700);
  assert.equal(events.filter(e => e.name === 'paywall_shown').length, 0, 'hidden price is not an impression');
  assert.equal(submissions.length, 0, 'a sign-in return must not submit');
  assert.equal(await page.locator('[data-shipsite-checkout]').count(), 1);
  assert.match(await buy.innerText(), /\$4\.99.*one payment/i);
  assert.doesNotMatch(await page.locator('main').innerText(), /monthly|annual|yearly|\/month/i);
  const prices = await page.locator('script[type="application/ld+json"]').evaluateAll(scripts => {
    const offers = [];
    function walk(value) {
      if (!value || typeof value !== 'object') return;
      if (value['@type'] === 'Offer') offers.push([value.price, value.priceCurrency]);
      Object.values(value).forEach(walk);
    }
    scripts.forEach(script => walk(JSON.parse(script.textContent)));
    return offers;
  });
  assert.deepEqual(prices, [['4.99', 'USD']]);
  await page.locator('.sr-pro-plan .ss-plan-price').evaluate(el => el.style.removeProperty('visibility'));
  await page.waitForTimeout(1700);
  assert.equal(events.filter(e => e.name === 'paywall_shown').length, 1);
  await page.locator('.sr-pro-plan').evaluate(el => { el.classList.add('fixture-render'); el.classList.remove('fixture-render'); });
  await page.waitForTimeout(1500);
  assert.equal(events.filter(e => e.name === 'paywall_shown').length, 1);
  assert.equal(events.filter(e => e.name === 'cta_click').length, 0);
  await buy.click();
  await page.waitForTimeout(1700);
  assert.equal(submissions.length, 1);
  assert.equal(submissions[0].method, 'POST');
  assert.equal(submissions[0].url, new URL('/api/pay/checkout?plan=pro&period=onetime', base).href);
  assert.ok(!submissions[0].body);
  assert.equal(events.filter(e => e.name === 'cta_click' && e.props.offer_id === 'pro').length, 1);
  assert.ok(!events.some(e => /^(checkout_started|purchase|paid_use)$/.test(e.name)));
  plan.period = 'monthly';
  await page.goto(new URL('/pricing/', base).href);
  await page.waitForTimeout(1700);
  assert.equal(await page.locator('[data-shipsite-checkout]').count(), 0, 'a mismatched catalog must fail closed');
  assert.equal(submissions.length, 1);
  await page.close();
} finally { await browser.close(); }
