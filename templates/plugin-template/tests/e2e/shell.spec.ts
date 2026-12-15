import { expect, test } from './vertesia';

// The app shell's own test: a page taller than the window can be scrolled to its end. The shell
// (src/ui/shell/layouts/PluginLayout.tsx) owns the scrolling, so every page gets it without asking.
test('a page taller than the window scrolls within the app', async ({ page }) => {
    const baseURL = process.env.PLAYWRIGHT_BASE_URL;
    if (!baseURL) throw new Error('PLAYWRIGHT_BASE_URL is required');

    await page.setViewportSize({ width: 1280, height: 600 });
    await page.goto(baseURL);

    // Stand in for a long page: a plain block holding three windows of content, then a last line. It goes first in
    // the page, and the wheel turns over it, so no content of the app's own is under the pointer: a map, a chart or
    // a composer that keeps the wheel to itself cannot stop the page from scrolling, and this test is the shell's.
    const pageArea = page.locator('main').first();
    await expect(pageArea, 'the app shows its pages in a main landmark').toBeVisible();
    await pageArea.evaluate((main) => {
        const content = document.createElement('div');
        content.dataset.testid = 'long-page';
        content.style.height = `${window.innerHeight * 3}px`;
        const end = document.createElement('p');
        end.textContent = 'End of the long page';
        const longPage = document.createElement('div');
        longPage.append(content, end);
        main.prepend(longPage);
    });
    const end = page.getByText('End of the long page');
    await expect(end).not.toBeInViewport();

    // Scroll as a person does, with the wheel over the page; scrollIntoView would also move a box that hides overflow.
    // Each turn moves less than a window, so the last line cannot be passed between two looks, and the pointer stays
    // over the long block until the last line is in view.
    const box = await page.getByTestId('long-page').boundingBox();
    if (!box) throw new Error('The page area is not displayed');
    const viewport = page.viewportSize();
    if (!viewport) throw new Error('The window has no size');
    await page.mouse.move(box.x + box.width / 2, Math.max(box.y, 0) + 20);
    await expect(async () => {
        await page.mouse.wheel(0, viewport.height / 2);
        await expect(end).toBeInViewport({ timeout: 500 });
    }).toPass({ timeout: 10_000 });
});
