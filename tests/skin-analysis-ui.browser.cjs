'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const { chromium } = require('playwright');
const base = 'https://skintic.test';
const analyzed = { metrics: { skinType: { value: 'Dry' }, redness: { intensity: 10 } }, warnings: [] };

test('photo, quiz, dropped responses and mobile scroll navigation use mocked services', async () => {
    const browser = await chromium.launch({
        executablePath: '/usr/bin/chromium',
        args: ['--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']
    });
    try {
        const context = await browser.newContext({ viewport: { width: 390, height: 720 },
            reducedMotion: 'reduce', serviceWorkers: 'block' });
        const page = await context.newPage();
        page.setDefaultTimeout(4000);
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        let requests = 0;
        let reply = async route => route.fulfill({ json: analyzed });
        await context.route('**/*', async route => {
            const url = new URL(route.request().url());
            if (url.origin !== base) return route.abort();
            if (url.pathname === '/') {
                return route.fulfill({ body: fs.readFileSync('index.html'), contentType: 'text/html' });
            }
            if (['/assets/skin-engine.js', '/assets/skin-analysis-ui.js'].includes(url.pathname)) {
                return route.fulfill({ body: fs.readFileSync('.' + url.pathname), contentType: 'application/javascript' });
            }
            if (url.pathname === '/api/skin-analysis') {
                requests++;
                return reply(route);
            }
            return route.abort();
        });
        await page.goto(base + '/');
        const arrow = page.getByRole('button', { name: 'Scroll to more content' });
        await arrow.waitFor();
        const scrollTop = () => page.locator('.phone-container').evaluate(node => node.scrollTop);
        await arrow.focus();
        await page.keyboard.press('Enter');
        assert.ok(await scrollTop() > 0);
        await page.locator('.phone-container').evaluate(node => { node.scrollTop = node.scrollHeight; });
        await arrow.waitFor({ state: 'hidden' });
        await page.locator('.phone-container').evaluate(node => { node.scrollTop = 0; });
        await arrow.waitFor();
        const [dockTop, contentBottom] = await page.evaluate(() => [
            document.querySelector('.scroll-dock').getBoundingClientRect().top,
            document.querySelector('.phone-container').getBoundingClientRect().bottom
        ]);
        assert.ok(dockTop >= contentBottom);

        await page.evaluate(() => triggerDirectCamera());
        await page.waitForFunction(() => document.getElementById('live-video').videoWidth > 0);
        await arrow.waitFor({ state: 'hidden' });
        await page.getByRole('button', { name: 'Capture Photo' }).click();
        await page.getByRole('heading', { name: 'Photo Preview' }).waitFor();
        assert.equal(requests, 0);
        await page.getByRole('button', { name: 'Retake Photo' }).click();
        await page.waitForFunction(() => document.getElementById('live-video').videoWidth > 0);
        await page.getByRole('button', { name: 'Capture Photo' }).click();
        await page.getByRole('heading', { name: 'Photo Preview' }).waitFor();
        assert.equal(requests, 0);

        let pending;
        let unblock;
        reply = route => new Promise(resolve => { pending = route; unblock = resolve; });
        await page.evaluate(() => {
            document.getElementById('submit-photo').click();
            document.getElementById('submit-photo').click();
        });
        await page.getByText('Checking visible skin characteristics...').waitFor();
        assert.equal(await page.locator('.scan-line').isHidden(), true);
        await page.emulateMedia({ reducedMotion: 'no-preference' });
        assert.equal(await page.locator('.scan-line').evaluate(node => getComputedStyle(node).animationName), 'photo-scan');
        assert.equal(requests, 1);
        await pending.fulfill({ json: analyzed });
        unblock();
        await page.getByRole('heading', { name: 'Your photo analysis is ready' }).waitFor();
        await page.getByText('Checking visible skin characteristics...').waitFor({ state: 'hidden' });
        const photoOutcome = page.locator('#modal-photo-outcome');
        await photoOutcome.getByRole('button', { name: 'Continue to Quiz', exact: true }).waitFor();
        await photoOutcome.getByRole('button', { name: 'Final Submit', exact: true }).click();
        await photoOutcome.waitFor({ state: 'hidden' });
        await page.getByRole('heading', { name: 'Photo analysis', exact: true }).waitFor();
        await page.getByText(/Product recommendations are on hold/).waitFor();
        assert.equal(requests, 1);
        assert.equal(await page.locator('#legacy-report').isHidden(), true);
        await arrow.waitFor({ state: 'hidden' });

        const image = await page.evaluate(() => {
            const canvas = document.createElement('canvas');
            canvas.width = canvas.height = 320;
            return canvas.toDataURL('image/png').split(',')[1];
        });
        async function gallerySubmit(responseHandler) {
            reply = responseHandler;
            await page.locator('#camera-input').setInputFiles({
                name: 'mock.png', mimeType: 'image/png', buffer: Buffer.from(image, 'base64')
            });
            await page.getByRole('button', { name: 'Submit for AI Analysis' }).click();
        }

        async function finishQuiz(combined) {
            const outcome = page.locator('#modal-photo-outcome');
            const continueButton = outcome.getByRole('button', { name: 'Continue to Quiz' });
            const skipButton = outcome.getByRole('button', { name: 'Skip to Quiz' });
            await (combined ? skipButton : continueButton).waitFor({ state: 'hidden' });
            await outcome.getByText(combined ? '12 questions for a more personalized analysis.'
                : '12 questions · No photo required', { exact: true }).waitFor();
            assert.equal(await outcome.getByRole('button', { name: 'Final Submit', exact: true }).isVisible(), combined);
            await (combined ? continueButton : skipButton).click();
            const requestsBeforeQuiz = requests;
            await page.getByRole('button', { name: 'Start Quiz' }).click();
            await arrow.waitFor({ state: 'hidden' });
            await page.getByLabel('Very', { exact: true }).check();
            await page.getByRole('button', { name: 'Continue', exact: true }).click();
            await page.getByRole('button', { name: 'Back', exact: true }).click();
            assert.equal(await page.getByLabel('Very', { exact: true }).isChecked(), true);
            for (let i = 1; i <= 12; i++) {
                assert.equal(await page.locator('#quiz-position').textContent(), i + '/12');
                if (i === 11) {
                    await page.getByLabel('Pregnant or breastfeeding').check();
                    await page.getByLabel('Using prescription skin treatments').check();
                    assert.equal(await page.getByLabel('Pregnant or breastfeeding').isChecked(), true);
                }
                if (i === 12) {
                    await page.getByLabel('Dryness & Tightness').check();
                    await page.getByLabel('Let AI Decide').check();
                    assert.equal(await page.getByLabel('Dryness & Tightness').isChecked(), false);
                    await page.getByLabel('Dryness & Tightness').check();
                    await page.getByRole('button', { name: 'Final Submit', exact: true }).click();
                } else {
                    await page.getByRole('button', { name: 'Continue', exact: true }).click();
                }
            }
            await page.getByRole('heading', { name: combined ? 'Photo analysis and Skin Quiz' : 'Skin Quiz', exact: true })
                .filter({ visible: true }).waitFor();
            await page.locator('#quiz-step').waitFor({ state: 'hidden' });
            assert.equal(requests, requestsBeforeQuiz);
        }

        await page.evaluate(() => goHome());
        await page.locator('#profile-name').fill('Test Profile');
        await page.locator('#profile-pregnancy').check();
        const savedHistory = '[{"name":"Mock saved plan"}]';
        await page.evaluate(history => localStorage.setItem('skintic_history', history), savedHistory);
        await gallerySubmit(async route => route.fulfill({ json: analyzed }));
        await finishQuiz(true);
        assert.equal(requests, 2);

        const report = page.locator('#view-report');
        const previousResults = page.locator('#v2-results');
        assert.equal(await previousResults.isVisible(), true);
        await page.evaluate(() => {
            document.getElementById('chk-hero').checked = true;
            recalcRoutineCart();
        });

        let failSubmission;
        let interceptedFailure;
        const startedFailure = new Promise(resolve => { interceptedFailure = resolve; });
        await gallerySubmit(route => new Promise(resolve => {
            failSubmission = async () => {
                await route.fulfill({ status: 422, json: { code: 'photo_quality', error: 'Use bright, even lighting.' } });
                resolve();
            };
            interceptedFailure();
        }));
        await startedFailure;
        await page.getByText('Checking visible skin characteristics...').waitFor();
        assert.equal(await report.isHidden(), true);
        assert.equal(await previousResults.isHidden(), true);
        assert.equal(await previousResults.textContent(), '');
        assert.equal(await page.locator('#btn-proceed-checkout').isDisabled(), true);
        assert.deepEqual(await page.evaluate(() => selectedCartItems), []);
        await failSubmission();
        await page.getByText('Use bright, even lighting.').waitFor();
        await page.locator('#modal-photo-outcome').getByRole('button', { name: 'Retake Photo' }).waitFor();
        assert.equal(await report.isHidden(), true);
        assert.equal(await page.locator('#view-home').isVisible(), true);
        assert.equal(await page.locator('#profile-name').inputValue(), 'Test Profile');
        assert.equal(await page.locator('#profile-pregnancy').isChecked(), true);
        assert.equal(await page.evaluate(() => localStorage.getItem('skintic_history')), savedHistory);
        await finishQuiz(false);
        assert.equal(await previousResults.getByText('Skin type: Dry', { exact: true }).count(), 0);
        assert.equal(requests, 3);

        await page.evaluate(() => localStorage.removeItem('skintic_usage'));
        await page.evaluate(() => goHome());
        await page.locator('#profile-pregnancy').check();
        let late;
        let released;
        let intercepted;
        const started = new Promise(resolve => { intercepted = resolve; });
        await gallerySubmit(route => new Promise(resolve => { late = route; released = resolve; intercepted(); }));
        await started;
        await page.getByText('Checking visible skin characteristics...').waitFor();
        await page.waitForFunction(() => document.getElementById('modal-photo-scan').style.display === 'flex');
        await page.keyboard.press('Escape');
        await page.getByText('Checking visible skin characteristics...').waitFor({ state: 'hidden' });
        await page.evaluate(() => openQuizModal());
        await page.getByRole('button', { name: 'Start Quiz' }).click();
        await late.fulfill({ json: analyzed }).catch(() => {});
        released();
        assert.equal(await page.locator('#quiz-position').textContent(), '1/12');
        assert.equal(await page.getByRole('heading', { name: 'Your photo analysis is ready' }).isVisible(), false);
        assert.equal(await previousResults.isHidden(), true);
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('#profile-pregnancy').isChecked(), true);

        await page.evaluate(() => {
            const original = AbortSignal.timeout;
            AbortSignal.timeout = duration => original.call(AbortSignal, duration === 30000 ? 300 : duration);
        });
        let timeoutRelease;
        await gallerySubmit(() => new Promise(resolve => { timeoutRelease = resolve; }));
        await page.getByText(/Photo analysis timed out/).waitFor();
        await page.getByRole('button', { name: 'Skip to Quiz' }).waitFor();
        await page.locator('#modal-photo-outcome').getByRole('button', { name: 'Retake Photo' }).waitFor({ state: 'hidden' });
        await page.getByText('Checking visible skin characteristics...').waitFor({ state: 'hidden' });
        timeoutRelease?.();
        await page.keyboard.press('Escape');

        await page.evaluate(() => {
            window.goHome();
            localStorage.setItem('skintic_usage', JSON.stringify({ date: new Date().toDateString(), count: 3 }));
            navigator.mediaDevices.getUserMedia = async () => { throw new Error('Mock denial'); };
        });
        await page.evaluate(() => triggerDirectCamera());
        await page.getByText(/Check camera permissions/).waitFor();
        await page.getByRole('button', { name: 'Skip to Quiz' }).waitFor();
        await page.locator('#modal-photo-outcome').getByRole('button', { name: 'Retake Photo' }).waitFor({ state: 'hidden' });
        await page.keyboard.press('Escape');
        await gallerySubmit(() => assert.fail('Quota-exhausted analysis reached API'));
        await page.getByText(/used your free photo scans/).waitFor();
        await page.getByRole('button', { name: 'Skip to Quiz' }).waitFor();
        await page.locator('#modal-photo-outcome').getByRole('button', { name: 'Retake Photo' }).waitFor({ state: 'hidden' });
        await arrow.waitFor({ state: 'hidden' });
        await page.keyboard.press('Escape');
        await page.setViewportSize({ width: 1280, height: 900 });
        await page.evaluate(() => {
            document.getElementById('view-home').replaceChildren(document.createTextNode('Short page'));
        });
        await arrow.waitFor({ state: 'hidden' });
        assert.equal(await page.locator('.phone-container').evaluate(node => node.scrollHeight <= node.clientHeight), true);
        assert.deepEqual(errors, []);
    } finally {
        await browser.close();
    }
});
