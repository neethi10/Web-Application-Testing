import { test, expect } from '@playwright/test';

test.describe('VIP ranking drag-and-drop (mobile)', () => {
  test.use({
    viewport: { width: 390, height: 844 }, // iPhone size
  });

  test('works reliably end-to-end', async ({ page }) => {
    await page.goto('/');

    // -------------------------------
    // ✅ Step 1: Start Playing
    // -------------------------------
    const startBtn = page.getByRole('button', { name: 'Start Playing' }).first();
    await expect(startBtn).toBeVisible();
    await startBtn.click();

    // -------------------------------
    // ✅ Step 2: Create Room
    // -------------------------------
    await expect(page.getByRole('heading', { name: 'Ready to Play?' })).toBeVisible();

    const createRoom = page
      .getByRole('heading', { name: 'Create Room' })
      .locator('..')
      .locator('..');

    const nameInput = createRoom.getByRole('textbox').first();
    await expect(nameInput).toBeVisible();
    await nameInput.fill('test-user');

    const createBtn = createRoom.getByRole('button', {
      name: 'Create Game Room',
    });

    await expect(createBtn).toBeEnabled();
    await createBtn.click();

    // -------------------------------
    // ✅ Step 3: Lobby
    // -------------------------------
    await expect(page.getByText('Waiting for Players')).toBeVisible();

    const addAiBtn = page.getByRole('button', { name: /ai/i });
    await expect(addAiBtn).toBeVisible();
    await addAiBtn.click();

    const startGameBtn = page.getByRole('button', { name: /start game/i });
    await expect(startGameBtn).toBeVisible();
    await startGameBtn.click();

    // -------------------------------
    // ✅ Step 4: Topic Selection (CRITICAL FIX)
    // -------------------------------
    await expect(page.getByText('Select a Topic')).toBeVisible();

    // Select a topic
    const topicBtn = page.getByRole('button').filter({
      hasText: /pet|movie|food|memory/i,
    }).first();

    await topicBtn.click();

    // Wait for item selection UI
    await expect(page.getByText(/select 5 items/i)).toBeVisible();

    // Select 5 items
    const itemOptions = page.locator('button').filter({
      hasText: /bunnies|cats|dogs|birds|hamsters|guinea|ferrets|turtles/i,
    });

    await expect(itemOptions).toHaveCountGreaterThan(4);

    for (let i = 0; i < 5; i++) {
      await itemOptions.nth(i).click();
    }

    // Submit after selecting
    const submitBtn = page.getByRole('button', {
      name: /submit|continue|next/i,
    });

    await expect(submitBtn).toBeEnabled();
    await submitBtn.click();

    // -------------------------------
    // ✅ Step 5: Wait for Ranking Screen
    // -------------------------------
    const items = page.locator('[data-testid="ranking-item"]');

    await expect(items).toHaveCount(5, {
      timeout: 15000,
    });

    // -------------------------------
    // ✅ Step 6: Drag & Drop (Mobile)
    // -------------------------------
    const firstItem = items.nth(0);
    const lastItem = items.nth(4);

    const firstBox = await firstItem.boundingBox();
    const lastBox = await lastItem.boundingBox();

    if (!firstBox || !lastBox) {
      throw new Error('Items not visible');
    }

    // Long press (important for mobile drag)
    await page.touchscreen.down({
      x: firstBox.x + 10,
      y: firstBox.y + 10,
    });

    await page.waitForTimeout(200); // required for touch drag

    await page.touchscreen.move({
      x: lastBox.x + 10,
      y: lastBox.y + 10,
    });

    await page.touchscreen.up();

    // -------------------------------
    // ✅ Step 7: Verify reorder
    // -------------------------------
    const firstText = await firstItem.innerText();
    await expect(items.nth(4)).toContainText(firstText);

    // -------------------------------
    // ✅ Step 8: No overlap check
    // -------------------------------
    const boxes = await items.evaluateAll((els) =>
      els.map((el) => el.getBoundingClientRect())
    );

    for (let i = 0; i < boxes.length - 1; i++) {
      expect(boxes[i].bottom).toBeLessThanOrEqual(boxes[i + 1].top);
    }

    // -------------------------------
    // ✅ Step 9: Drag handle size (UX requirement)
    // -------------------------------
    const handle = firstItem.locator('[data-testid="drag-handle"]');

    if (await handle.count()) {
      const box = await handle.boundingBox();
      expect(box?.width).toBeGreaterThanOrEqual(44);
      expect(box?.height).toBeGreaterThanOrEqual(44);
    }
  });
});