const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createServer } = require('node:http');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const fixtureDir = process.env.RAMADAN_FIXTURES;
const daysInMonth = { 2: 28, 3: 31 };
const times = { Fajr: '06:00 (+03)', Sunrise: '07:00 (+03)', Dhuhr: '13:00 (+03)',
    Asr: '16:00 (+03)', Maghrib: '19:00 (+03)', Isha: '20:00 (+03)' };
function monthly(city, month) {
    if (fixtureDir) return JSON.parse(readFileSync(path.join(fixtureDir, `${city}-${month}.json`), 'utf8'));
    return { code: 200, data: Array.from({ length: daysInMonth[month] }, (_, i) => ({
        timings: times,
        date: { gregorian: { date: `${String(i + 1).padStart(2, '0')}-0${month}-2027` } }
    })) };
}

(async () => {
    const assets = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'],
        '/provinces.js': ['provinces.js', 'text/javascript'], '/style.css': ['style.css', 'text/css'] };
    const server = createServer((req, res) => {
        const asset = assets[req.url.split('?')[0]];
        if (!asset) { res.writeHead(404).end(); return; }
        res.writeHead(200, { 'Content-Type': asset[1] });
        res.end(readFileSync(path.join(__dirname, '..', asset[0])));
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const base = `http://127.0.0.1:${server.address().port}`;
    let browser;
    try {
        browser = await chromium.launch({ executablePath: process.env.CHROMIUM_BIN || undefined, args: ['--no-sandbox'] });
        const scenarios = [
            ['İstanbul', 41.0082, 28.9784, 'Europe/Istanbul', 'none'],
            ['İstanbul', 41.0082, 28.9784, 'UTC', 'none'],
            ['Ankara', 39.9334, 32.8597, 'Europe/Istanbul', 'none'],
            ['İzmir', 38.4237, 27.1428, 'Europe/Istanbul', 'none'],
            ['İstanbul', 41.0082, 28.9784, 'Europe/Istanbul', 'http'],
            ['İstanbul', 41.0082, 28.9784, 'Europe/Istanbul', 'missing-day']
        ];
        for (const [city, latitude, longitude, timezoneId, failure] of scenarios) {
            const context = await browser.newContext({ locale: 'tr-TR', timezoneId,
                geolocation: { latitude, longitude }, permissions: ['geolocation'],
                viewport: { width: timezoneId === 'UTC' ? 390 : 1280, height: 900 } });
            const page = await context.newPage();
            const months = [];
            const errors = [];
            page.on('pageerror', err => errors.push(err.message));
            await page.clock.setFixedTime(new Date('2027-02-07T22:00:00Z'));
            await page.route('**/*', async route => {
                const url = new URL(route.request().url());
                if (url.origin === base) return route.continue();
                if (url.origin !== 'https://api.aladhan.com') return route.abort();
                if (url.pathname.endsWith('/timingsByCity')) {
                    const timings = Object.fromEntries(Object.entries(times).map(([k,v]) => [k, v.split(' ')[0]]));
                    return route.fulfill({ json: { code: 200, data: { timings, date: {} } } });
                }
                const month = Number(url.searchParams.get('month'));
                const requestCity = url.searchParams.get('city');
                months.push([month, url.searchParams.get('year'), requestCity]);
                if (failure === 'http' && month === 3) return route.fulfill({ status: 503, body: '' });
                const data = monthly(requestCity, month);
                if (failure === 'missing-day' && month === 2) data.data.splice(7, 1);
                return route.fulfill({ json: data });
            });
            await page.goto(base);
            const cards = page.locator('.ramadan-day-card');
            assert.equal(await page.locator('#imsakiye-year').textContent(), '2027');
            if (failure !== 'none') {
                await page.locator('#ramadan-grid [role="status"]').waitFor();
                assert.equal(await cards.count(), 0);
            } else {
                await cards.nth(28).waitFor();
                const dates = Array.from({length: 21}, (_, i) => `${String(i + 8).padStart(2, '0')}/02/2027`)
                    .concat(Array.from({length: 8}, (_, i) => `0${i + 1}/03/2027`));
                assert.deepEqual(await cards.locator('.ramadan-date').allTextContents(), dates);
                assert.equal(await cards.last().locator('.ramadan-day-num').textContent(), '29. Gün');
                assert.equal(await page.locator('#imsakiye-city').textContent(), `(${city})`);
                assert.equal(await page.locator('.ramadan-day-card.today .ramadan-date').textContent(), dates[0]);
                assert.equal(await cards.first().locator('.imsak .time-value').textContent(),
                    monthly(city, 2).data[7].timings.Fajr.split(' ')[0]);
            }
            assert.deepEqual(months.sort((a,b) => a[0] - b[0]), [[2,'2027',city],[3,'2027',city]]);
            assert.deepEqual(errors, []);
            console.log(`PASS ${city} | ${timezoneId} | ${failure}`);
            await context.close();
        }
    } finally {
        if (browser) await browser.close();
        server.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
