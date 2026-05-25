import { test, expect } from '@playwright/test';

test('debug game entry screen', async ({ page }) => {
  test.setTimeout(60000);

  console.log('Navigating to homepage...');
  await page.goto('https://knowsy.game/');

  // Wait for page to load
  await page.waitForLoadState('networkidle');

  console.log('Clicking Play Now...');
  await page.getByRole('link', { name: 'Play Now' }).click();

  // Wait for navigation
  await page.waitForLoadState('networkidle');

  console.log('Page title after Play Now:', await page.title());
  console.log('Current URL:', page.url());

  // Get all input fields
  const inputs = await page.locator('input').all();
  console.log('Number of input fields:', inputs.length);

  for (let i = 0; i < inputs.length; i++) {
    const input = inputs[i];
    const placeholder = await input.getAttribute('placeholder') || '';
    const name = await input.getAttribute('name') || '';
    const type = await input.getAttribute('type') || '';
    console.log(`Input ${i}: type="${type}", placeholder="${placeholder}", name="${name}"`);
  }

  // Get all buttons
  const buttons = await page.locator('button').allTextContents();
  console.log('All buttons on game entry screen:', buttons);

  // Get all links
  const links = await page.locator('a').allTextContents();
  console.log('All links on game entry screen:', links);

  // Take a screenshot
  await page.screenshot({ path: 'game-entry-debug.png', fullPage: true });
});