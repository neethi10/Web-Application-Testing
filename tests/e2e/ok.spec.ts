import { expect, test, type Browser, type BrowserContext, type Locator, type Page, type TestInfo } from '@playwright/test';

const APP_PLAY_URL = 'https://knowsy.game/play';

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractRoomCode(url: string) {
  const match = url.match(/\/game\/([^/?#]+)/i);
  if (!match) {
    throw new Error(`Room code was not found in URL: ${url}`);
  }

  return decodeURIComponent(match[1]);
}

async function waitForPageReady(page: Page) {
  await page.waitForLoadState('networkidle', { timeout: 60000 }).catch(() => {
    // Third-party requests can keep network busy; DOM readiness is enough for this test.
  });
}

async function clickReliably(locator: Locator) {
  await expect(locator).toBeVisible({ timeout: 60000 });
  await expect(locator).toBeEnabled({ timeout: 60000 });

  try {
    await locator.click({ timeout: 15000 });
  } catch {
    await locator.evaluate((element) => {
      (element as HTMLElement).click();
    });
  }
}

async function fillInputReliably(locator: Locator, value: string) {
  await locator.click();
  await locator.clear().catch(() => undefined);
  await locator.fill('');
  await locator.type(value, { delay: 40 }).catch(async () => {
    await locator.fill(value);
  });
  await locator.blur().catch(() => undefined);
}

async function openPlayPage(page: Page) {
  await page.goto(APP_PLAY_URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await waitForPageReady(page);
}

function trackAnonymousAuthRateLimit(page: Page) {
  let rateLimited = false;

  page.on('console', (message) => {
    const text = message.text();
    if (/request rate limit reached|error creating anonymous session/i.test(text)) {
      rateLimited = true;
    }
  });

  return () => rateLimited;
}

async function isAnonymousAuthUnavailable(page: Page, hasRateLimitError: () => boolean) {
  if (hasRateLimitError()) {
    return true;
  }

  return page.getByText(/^Sign In$/i).first().isVisible().catch(() => false);
}

async function createGuestRoom(page: Page, displayName: string) {
  await openPlayPage(page);

  const nameInput = page.getByTestId('create-room-name-input');
  await fillInputReliably(nameInput, displayName);
  await clickReliably(page.getByTestId('create-room-submit'));

  await expect(page).toHaveURL(/\/game\/[^\/?#]+$/i, { timeout: 90000 });
  await waitForPageReady(page);

  const roomCode = extractRoomCode(page.url());
  await expect(page.getByRole('main')).toContainText(/waiting for players/i, { timeout: 30000 });
  await expect(page.getByRole('main')).toContainText(displayName, { timeout: 30000 });

  return roomCode;
}

async function joinGuestRoom(page: Page, displayName: string, roomCode: string) {
  await openPlayPage(page);

  const nameInputs = page.getByPlaceholder('Enter your name');
  const nameInput = (await nameInputs.count()) > 1 ? nameInputs.nth(1) : nameInputs.first();
  const roomCodeInput = page.getByPlaceholder('e.g., Success5Win3');

  await fillInputReliably(nameInput, displayName);
  await fillInputReliably(roomCodeInput, roomCode);
  await clickReliably(page.getByTestId('join-room-submit'));

  await expect(page).toHaveURL(new RegExp(`/game/${escapeRegExp(roomCode)}$`, 'i'), { timeout: 90000 });
  await waitForPageReady(page);
}

async function waitForPlayerCount(page: Page, expectedCount: number, timeoutMs = 60000) {
  await expect
    .poll(
      async () => {
        const mainText = (await page.getByRole('main').innerText().catch(() => '')) ?? '';
        const match = mainText.match(/Players\s*\((\d+)\/6\)/i);
        return match ? Number(match[1]) : null;
      },
      { timeout: timeoutMs }
    )
    .toBe(expectedCount);
}

async function collectPreloadHints(page: Page) {
  return page.evaluate(() => {
    return Array.from(document.querySelectorAll('link[rel="preload"], link[rel="modulepreload"]')).map((link) => ({
      rel: link.getAttribute('rel'),
      as: link.getAttribute('as'),
      href: link.getAttribute('href'),
    }));
  });
}

async function createVideoContext(browser: Browser, testInfo: TestInfo, label: string) {
  return browser.newContext({
    recordVideo: {
      dir: testInfo.outputPath(`videos-${label}`),
      size: { width: 1280, height: 720 },
    },
  });
}

async function closeContextAndAttachVideos(
  context: BrowserContext | undefined,
  label: string,
  testInfo: TestInfo
) {
  if (!context) {
    return;
  }

  const pages = context.pages();
  await context.close().catch(() => {});

  for (const [index, page] of pages.entries()) {
    const video = page.video();
    if (!video) {
      continue;
    }

    const videoPath = await video.path().catch(() => null);
    if (!videoPath) {
      continue;
    }

    await testInfo.attach(`${label}-page-${index + 1}.webm`, {
      path: videoPath,
      contentType: 'video/webm',
    });
  }
}

async function installSlowConnectionProfile(page: Page) {
  let delayedRequestCount = 0;

  const delayAndContinue = async (routeDelayMs: number, route: Parameters<Page['route']>[1] extends (route: infer T) => any ? T : never) => {
    delayedRequestCount += 1;

    const response = await route.fetch();
    const body = await response.body();
    const status = response.status();
    const headers = response.headers();

    await new Promise((resolve) => setTimeout(resolve, routeDelayMs));

    try {
      await route.fulfill({
        status,
        headers,
        body,
      });
    } catch {
      await route.continue();
    }
  };

  await page.route('**/rest/v1/players*', async (route) => {
    await delayAndContinue(2800, route);
  });
  await page.route('**/rest/v1/game_rooms*', async (route) => {
    await delayAndContinue(1500, route);
  });
  await page.route('**/*.woff*', async (route) => {
    await delayAndContinue(400, route);
  });
  await page.route('**/*.svg', async (route) => {
    await delayAndContinue(250, route);
  });

  return () => delayedRequestCount;
}

test('US-060 lobby performance baseline on slow connection', async ({ browser }, testInfo) => {
  test.setTimeout(240000);

  const hostContext = await createVideoContext(browser, testInfo, 'host');
  const hostPage = await hostContext.newPage();
  const hostRateLimit = trackAnonymousAuthRateLimit(hostPage);

  let joinerContext: BrowserContext | undefined;

  try {
    await openPlayPage(hostPage);
    test.skip(
      await isAnonymousAuthUnavailable(hostPage, hostRateLimit),
      'knowsy.game guest auth is rate-limited right now, so this live performance test cannot create a lobby.'
    );

    const hostName = `Perf Host ${Date.now()}`;
    const roomCode = await createGuestRoom(hostPage, hostName);
    const gameUrl = hostPage.url();

    const preloadHints = await collectPreloadHints(hostPage);
    test.info().annotations.push({
      type: 'preload-hints',
      description: `${preloadHints.length} preload/modulepreload links found`,
    });

    const getDelayedRequestCount = await installSlowConnectionProfile(hostPage);

    const interactiveStart = Date.now();
    await hostPage.reload({ waitUntil: 'domcontentloaded', timeout: 60000 });
    await hostPage.waitForTimeout(1000);

    const skeletonLocator = hostPage.locator('[data-testid*="skeleton"], [class*="animate-pulse"]');
    const skeletonVisible = await skeletonLocator.first().isVisible().catch(() => false);
    const loadingTextVisible = await hostPage.getByText(/loading game/i).first().isVisible().catch(() => false);

    await expect(hostPage.getByRole('button', { name: /^Leave Game$/i }).first()).toBeVisible({ timeout: 60000 });
    await expect(hostPage.getByRole('main')).toContainText(hostName, { timeout: 60000 });
    await waitForPlayerCount(hostPage, 1, 60000);

    const interactiveDurationMs = Date.now() - interactiveStart;
    const delayedRequestCount = getDelayedRequestCount();
    test.info().annotations.push({
      type: 'tti-ms',
      description: String(interactiveDurationMs),
    });
    test.info().annotations.push({
      type: 'loading-state',
      description: skeletonVisible ? 'skeleton' : loadingTextVisible ? 'loading-text-only' : 'none',
    });

    if (interactiveDurationMs > 5000) {
      throw new Error(`Lobby interactive time exceeded 5 seconds: ${interactiveDurationMs}ms`);
    }
    expect(preloadHints.length).toBeGreaterThan(0);
    expect(delayedRequestCount).toBeGreaterThan(0);
    expect(skeletonVisible).toBe(true);

    let mainFrameNavigations = 0;
    hostPage.on('framenavigated', (frame) => {
      if (frame === hostPage.mainFrame()) {
        mainFrameNavigations += 1;
      }
    });
    const navigationsBeforeJoin = mainFrameNavigations;

    joinerContext = await createVideoContext(browser, testInfo, 'joiner');
    const joinerPage = await joinerContext.newPage();
    const joinerRateLimit = trackAnonymousAuthRateLimit(joinerPage);
    await openPlayPage(joinerPage);
    test.skip(
      await isAnonymousAuthUnavailable(joinerPage, joinerRateLimit),
      'knowsy.game guest auth is rate-limited right now, so this live performance test cannot add a second player.'
    );

    await joinGuestRoom(joinerPage, `Perf Joiner ${Date.now()}`, roomCode);
    await waitForPlayerCount(hostPage, 2, 60000);
    expect(mainFrameNavigations).toBe(navigationsBeforeJoin);

    await expect(hostPage).toHaveURL(new RegExp(`/game/${escapeRegExp(roomCode)}$`, 'i'));
    await expect(joinerPage).toHaveURL(new RegExp(`/game/${escapeRegExp(roomCode)}$`, 'i'));

    test.info().annotations.push({
      type: 'lobby-url',
      description: gameUrl,
    });
  } finally {
    await closeContextAndAttachVideos(joinerContext, 'joiner', testInfo);
    await closeContextAndAttachVideos(hostContext, 'host', testInfo);
  }
});
