import { test, expect, BrowserContext, Page } from '@playwright/test';
import { PARTICIPANTS } from '../src/lib/participants';

/**
 * Multiline messages end to end (emulators only): on a computer Enter sends and
 * Shift+Enter is a new line; on a touch phone Enter is a new line and only the send
 * button sends. The bubbles and the Public Feed keep the line breaks.
 */

const FIRESTORE_EMULATOR = 'http://127.0.0.1:8080';
const PROJECT_ID = 'xmasteak-app';

type Participant = { name: string; email: string };
const santaName = (PARTICIPANTS as Participant[])[1].name;

async function devLogin(page: Page, name: string): Promise<void> {
    await page.goto('/dev/login');
    await expect(page.getByRole('heading', { name: /dev login/i })).toBeVisible({ timeout: 10000 });
    await page.getByRole('button', { name, exact: true }).click();
    await page.waitForURL('/', { timeout: 30000 });
    await page.waitForLoadState('domcontentloaded');
}

async function waitForAssignedUser(page: Page) {
    await expect.poll(async () => {
        const data = await page.evaluate(() => (window as any).__e2eUserData__);
        return Boolean(data?.id && data?.recipientId && data?.gifterId);
    }, { timeout: 20000 }).toBeTruthy();
    return page.evaluate(() => (window as any).__e2eUserData__);
}

async function userName(page: Page, id: string): Promise<string> {
    const response = await page.request.get(
        `${FIRESTORE_EMULATOR}/v1/projects/${PROJECT_ID}/databases/(default)/documents/users/${id}`,
        { headers: { Authorization: 'Bearer owner' } }
    );
    expect(response.ok()).toBeTruthy();
    return (await response.json()).fields.name.stringValue;
}

function sendResponse(page: Page) {
    return page.waitForResponse(
        (response) => response.url().includes('/api/messages/send') && response.request().method() === 'POST'
    );
}

test('Enter sends on a computer and is a new line on a phone; bubbles and the feed keep the lines', async ({ browser }) => {
    const desktop: BrowserContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const santaPage = await desktop.newPage();
    await santaPage.goto('/');
    expect((await santaPage.request.post('/api/dev/seed')).ok()).toBeTruthy();
    expect((await santaPage.request.post('/api/dev/assign')).ok()).toBeTruthy();
    await devLogin(santaPage, santaName);
    const santa = await waitForAssignedUser(santaPage);
    const recipientName = await userName(santaPage, santa.recipientId);

    const phone: BrowserContext = await browser.newContext({
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 2,
        hasTouch: true,
        isMobile: true,
    });
    const recipientPage = await phone.newPage();
    await devLogin(recipientPage, recipientName);
    await waitForAssignedUser(recipientPage);
    const stamp = Date.now();

    // Santa on a computer: Shift+Enter breaks the line, Enter sends.
    await santaPage.locator('.desktop-only').getByRole('button', { name: /recipient/i }).click();
    const santaComposer = santaPage.getByPlaceholder('Type a message...');
    await santaComposer.click();
    await santaComposer.pressSequentially('Ho ho ho!');
    await santaComposer.press('Shift+Enter');
    await santaComposer.pressSequentially(`Any hints? ${stamp}`);
    const santaSent = sendResponse(santaPage);
    await santaComposer.press('Enter');
    const question = (await (await santaSent).json()).message;
    expect(question.content).toBe(`Ho ho ho!\nAny hints? ${stamp}`);
    await expect(santaComposer).toHaveValue('');

    // The recipient's phone shows it on two lines.
    await recipientPage.locator('.mobile-only').getByRole('button', { name: /santa/i }).click();
    const questionText = recipientPage.locator(`[data-message-id="${question.id}"] p`);
    await expect(questionText).toHaveText(`Ho ho ho!\nAny hints? ${stamp}`, { useInnerText: true });

    // On the phone Enter is a new line and the composer grows; only Send sends.
    const composer = recipientPage.getByPlaceholder('Type a message...');
    await composer.tap();
    const oneLine = (await composer.boundingBox())!.height;
    let sent = false;
    recipientPage.on('request', (request) => {
        if (request.url().includes('/api/messages/send')) sent = true;
    });
    await composer.pressSequentially('A cosy scarf');
    await composer.press('Enter');
    await composer.pressSequentially(`and a good book ${stamp}`);
    await expect(composer).toHaveValue(`A cosy scarf\nand a good book ${stamp}`);
    expect(sent).toBe(false);
    expect((await composer.boundingBox())!.height).toBeGreaterThan(oneLine);

    const answerSent = sendResponse(recipientPage);
    await recipientPage.getByRole('button', { name: 'Send', exact: true }).tap();
    const answer = (await (await answerSent).json()).message;
    expect(answer.content).toBe(`A cosy scarf\nand a good book ${stamp}`);
    await expect(composer).toHaveValue('');
    expect((await composer.boundingBox())!.height).toBe(oneLine);
    await expect(recipientPage.locator(`[data-message-id="${answer.id}"] p`))
        .toHaveText(`A cosy scarf\nand a good book ${stamp}`, { useInnerText: true });

    // The Public Feed keeps the lines too.
    await santaPage.locator('.desktop-only').getByRole('button', { name: /public feed/i }).click();
    // Earlier pairings can leave another thread with the same name: open this one.
    await santaPage.getByText(`and a good book ${stamp}`).first().click();
    await expect(santaPage.getByText(`🎁 ${recipientName}'s Gift Exchange`)).toBeVisible();
    await expect(santaPage.locator(`[data-message-id="${question.id}"]`))
        .toContainText(`Ho ho ho!\nAny hints? ${stamp}`, { useInnerText: true });

    await desktop.close();
    await phone.close();
});
