// Run against a built dev site; intercept measurement locally, never buy.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
const browser = await chromium.launch();
try {
  const page = await browser.newPage({viewport:{width:390,height:450}});
  const events = [];
  await page.route('**/api/_site/events*', route => {
    events.push(route.request().postDataJSON());
    return route.fulfill({status:204});
  });
  await page.goto(new URL('/pricing/', process.argv[2]).href);
  const card = page.locator('[data-shipsite-paywall]');
  await card.waitFor({timeout:6000});
  assert.equal(await card.count(),1);
  assert.ok((await card.boundingBox()).y >= 450);
  const views = () => events.filter(e=>e.name==='paywall_shown');
  await page.waitForTimeout(1700);
  assert.equal(views().length,0);
  for (const y of ['center','top','center']) {
    await card.evaluate((el,y)=>y==='top'?window.scrollTo(0,0):el.scrollIntoView({block:y}),y);
    await page.waitForTimeout(1700);
    console.log(y,(await card.boundingBox()).y,events.map(e=>e.name));
    assert.equal(views().length,1);
  }
  assert.equal(views()[0].props.offer_id,'pro');
  assert.ok(!events.some(e=>/cta_click|checkout|purchase|paid_use/.test(e.name)));
} finally { await browser.close(); }
