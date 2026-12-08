import { PutObjectCommand, ListBucketsCommand, S3Client, GetObjectCommand } from '@aws-sdk/client-s3'
import { mkdirSync, writeFileSync } from 'node:fs'
import { chromium } from 'playwright'

const consoleUrl = process.env.HAYLOFT_CONSOLE ?? 'http://localhost:9001'
const endpoint = process.env.HAYLOFT_ENDPOINT ?? 'http://localhost:9000'
const outDir = process.env.SCREENSHOT_DIR ?? '/out'
const only = process.env.SCREENSHOT_ONLY ?? ''

const viewports = {
    mobile: {
        viewport: {
            width: 390,
            height: 844,
        },
        isMobile: true,
        hasTouch: true,
        deviceScaleFactor: 2,
    },
    tablet: {
        viewport: {
            width: 820,
            height: 1180,
        },
        hasTouch: true,
        deviceScaleFactor: 1,
    },
    desktop: {
        viewport: {
            width: 1440,
            height: 900,
        },
        deviceScaleFactor: 1,
    },
}

const s3 = (secret = 'hayloft-secret') => new S3Client({
    endpoint,
    region: 'us-east-1',
    forcePathStyle: true,
    credentials: {
        accessKeyId: 'hayloft',
        secretAccessKey: secret,
    },
})

const put = (Bucket, Key, Body, ContentType, extra = {}) => s3().send(new PutObjectCommand({
    Bucket,
    Key,
    Body,
    ContentType,
    ...extra,
}))

const renderImage = async (browser, title, from, to, width = 960, height = 640) => {
    const page = await browser.newPage({
        viewport: {
            width,
            height,
        },
    })
    await page.setContent(`<body style="margin:0;display:grid;place-items:center;height:100vh;
        background:linear-gradient(135deg,${from},${to});font:600 56px system-ui;color:#fff">${title}</body>`)
    const buffer = await page.screenshot({
        type: title.endsWith('jpg') ? 'jpeg' : 'png',
    })
    await page.close()

    return buffer
}

const populate = async (browser) => {
    const images = [
        ['hayloft-cover.png', '#f59e0b', '#b45309'],
        ['team-photo.jpg', '#0ea5e9', '#1e3a8a'],
        ['product-01.png', '#10b981', '#065f46'],
        ['product-02.png', '#ec4899', '#831843'],
        ['banner-wide.png', '#8b5cf6', '#312e81'],
        ['placeholder-with-a-really-long-file-name-for-testing.png', '#64748b', '#0f172a'],
    ]

    for (const [name, from, to] of images) {
        await put('media', `images/${name}`, await renderImage(browser, name, from, to),
            name.endsWith('jpg') ? 'image/jpeg' : 'image/png', {
                Metadata: {
                    uploader: 'seed-script',
                },
            })
    }

    const pdfPage = await browser.newPage()
    await pdfPage.setContent('<h1>Quarterly report</h1><p>Generated for the screenshot run.</p>')
    await put('media', 'docs/report.pdf', await pdfPage.pdf(), 'application/pdf')
    await pdfPage.close()
    await put('media', 'docs/config.json', JSON.stringify({
        storage: {
            driver: 's3',
            bucket: 'media',
            endpoint: 'http://localhost:9000',
        },
        features: ['thumbnails', 'presigned-urls'],
        retries: 3,
    }, null, 4), 'application/json')
    await put('media', 'docs/README.md', '# Media bucket\n\nFiles uploaded by the application.\n', 'text/markdown')
    await put('media', 'exports/orders-2026-11.csv', 'id,total,currency\n1,120.50,EUR\n2,80.00,EUR\n', 'text/csv')
    await put('media', 'exports/archive.zip', Buffer.alloc(48 * 1024, 7), 'application/zip')
    await put('media', 'notes.txt', 'Plain text note in the bucket root.\n', 'text/plain')
    await put('media', 'videos/intro.mp4', Buffer.alloc(2048, 1), 'video/mp4')

    for (let index = 1; index <= 4; index++) {
        const avatar = await renderImage(browser, `U${index}`, '#f97316', '#7c2d12', 256, 256)
        await put('avatars', `users/${index}.png`, avatar, 'image/png')
    }

    await put('uploads', 'tmp/session.log', 'started\nfinished\n', 'text/plain')
    await s3().send(new GetObjectCommand({
        Bucket: 'media',
        Key: 'docs/config.json',
    }))
    await s3().send(new GetObjectCommand({
        Bucket: 'media',
        Key: 'missing/file.txt',
    })).catch(() => undefined)
    await s3('wrong-secret').send(new ListBucketsCommand({})).catch(() => undefined)
}

const issuesOn = (page) => page.evaluate(() => {
    const width = document.documentElement.clientWidth
    const found = []

    if (document.documentElement.scrollWidth > width + 1) {
        found.push(`page scrolls horizontally (${document.documentElement.scrollWidth} > ${width})`)
    }

    const clipped = (element) => {
        for (let parent = element.parentElement; parent !== null; parent = parent.parentElement) {
            const style = getComputedStyle(parent)

            if (style.overflowX !== 'visible' || style.overflow !== 'visible') {
                return true
            }
        }

        return false
    }

    const describe = (element) => {
        const name = element.tagName.toLowerCase()
        const classes = [...element.classList].slice(0, 3).join('.')
        const text = (element.textContent ?? '').trim().slice(0, 40)

        return `${name}${classes === '' ? '' : `.${classes}`} "${text}"`
    }

    for (const element of document.body.querySelectorAll('*')) {
        const rect = element.getBoundingClientRect()
        const style = getComputedStyle(element)

        if (rect.width === 0 || rect.height === 0 || style.visibility === 'hidden') {
            continue
        }

        if ((rect.right > width + 1 || rect.left < -1) && ! clipped(element)) {
            const span = `${Math.round(rect.left)}..${Math.round(rect.right)}`
            found.push(`outside the viewport: ${describe(element)} (${span})`)
        }

        const leaf = element.children.length === 0 && (element.textContent ?? '').trim() !== ''

        if (leaf && element.scrollWidth > element.clientWidth + 1 && style.overflowX !== 'visible'
            && style.textOverflow !== 'ellipsis' && ! ['auto', 'scroll'].includes(style.overflowX)) {
            found.push(`text cut without ellipsis: ${describe(element)}`)
        }

        if (leaf && element.scrollHeight > element.clientHeight + 2 && style.overflowY === 'hidden'
            && style.webkitLineClamp === 'none' && ! ['INPUT', 'TEXTAREA'].includes(element.tagName)) {
            found.push(`text cut vertically: ${describe(element)}`)
        }
    }

    return [...new Set(found)]
})

const settle = async (page) => {
    await page.waitForLoadState('networkidle').catch(() => undefined)
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(350)
}

const open = async (page, path) => {
    await page.goto(`${consoleUrl}${path}`)
    await settle(page)
}

const dropFiles = (page) => page.evaluate(() => {
    const transfer = new DataTransfer()
    transfer.items.add(new File(['x'], 'photo.png', {
        type: 'image/png',
    }))
    document.querySelector('main.panel')?.dispatchEvent(new DragEvent('dragenter', {
        bubbles: true,
        cancelable: true,
        dataTransfer: transfer,
    }))
})

const scenarios = [
    ['buckets', (page) => open(page, '/')],
    ['create-bucket', async (page) => {
        await open(page, '/')
        await page.locator('.sidebar .head .btn').click()
    }],
    ['bucket-root', (page) => open(page, '/b/media')],
    ['folder-images', (page) => open(page, '/b/media/images')],
    ['detail-image', (page) => open(page, '/b/media/images?object=images%2Fhayloft-cover.png')],
    ['detail-json', (page) => open(page, '/b/media/docs?object=docs%2Fconfig.json')],
    ['detail-pdf', (page) => open(page, '/b/media/docs?object=docs%2Freport.pdf')],
    ['detail-zip', (page) => open(page, '/b/media/exports?object=exports%2Farchive.zip')],
    ['detail-presigned', async (page) => {
        await open(page, '/b/media/docs?object=docs%2Fconfig.json')
        await page.getByRole('button', {
            name: 'Create',
            exact: true,
        }).click()
        await settle(page)
        await page.locator('.detail-panel').evaluate((element) => {
            const scroller = element.querySelector('.scroll') ?? element
            scroller.scrollTop = scroller.scrollHeight
        })
    }],
    ['detail-missing', (page) => open(page, '/b/media?object=nothing-here.txt')],
    ['search', async (page) => {
        await open(page, '/b/media')
        await page.getByLabel('Search keys').fill('product')
        await settle(page)
    }],
    ['search-empty', async (page) => {
        await open(page, '/b/media')
        await page.getByLabel('Search keys').fill('no-such-file')
        await settle(page)
    }],
    ['selection', async (page) => {
        await open(page, '/b/media/images')
        await page.getByLabel('Select images/product-01.png').check()
        await page.getByLabel('Select images/product-02.png').check()
    }],
    ['delete-confirm', async (page) => {
        await open(page, '/b/media/images')
        await page.getByLabel('Select images/product-01.png').check()
        await page.locator('.selection-bar .btn.danger, .btn.danger').first().click()
        await settle(page)
    }],
    ['bucket-menu', async (page) => {
        await open(page, '/b/media')
        await page.getByLabel('Bucket actions').click()
    }],
    ['empty-confirm', async (page) => {
        await open(page, '/b/media')
        await page.getByLabel('Bucket actions').click()
        await page.getByRole('menuitem', {
            name: /Empty/,
        }).click()
        await settle(page)
    }],
    ['new-folder', async (page) => {
        await open(page, '/b/media')
        await page.getByLabel('New folder').click()
        await settle(page)
    }],
    ['empty-bucket', (page) => open(page, '/b/empty-bucket')],
    ['missing-bucket', (page) => open(page, '/b/does-not-exist')],
    ['public-bucket', (page) => open(page, '/b/avatars/users')],
    ['drag-overlay', async (page) => {
        await open(page, '/b/uploads')
        await dropFiles(page)
        await page.waitForTimeout(200)
    }],
    ['upload-panel', async (page, name) => {
        await open(page, '/b/uploads')
        await page.locator('input[type=file][multiple]').setInputFiles([1, 2, 3].map((index) => ({
            name: `${name}-upload-${index}.txt`,
            mimeType: 'text/plain',
            buffer: Buffer.from(`file ${index}`),
        })))
        await settle(page)
    }],
    ['requests', (page) => open(page, '/requests')],
    ['request-detail', async (page) => {
        await open(page, '/requests')
        await page.locator('tbody tr', {
            hasText: 'PutObject',
        }).first().click()
        await settle(page)
    }],
    ['request-signature-error', async (page) => {
        await open(page, '/requests')
        await page.locator('tbody tr', {
            hasText: 'SignatureDoesNotMatch',
        }).first().click()
        await settle(page)
    }],
    ['requests-empty', async (page) => {
        await open(page, '/requests')
        await page.getByLabel('Bucket').selectOption('empty-bucket')
        await settle(page)
    }],
    ['connect', (page) => open(page, '/connect')],
    ['connect-revealed', async (page) => {
        await open(page, '/connect')
        await page.getByLabel('Show secret key').first().click()
    }],
    ['add-key', async (page) => {
        await open(page, '/connect')
        await page.getByRole('button', {
            name: 'Add key',
        }).click()
        await settle(page)
    }],
    ['reset-confirm', async (page) => {
        await open(page, '/connect')
        await page.locator('.btn.danger').last().click()
        await settle(page)
    }],
]

const browser = await chromium.launch()
mkdirSync(outDir, {
    recursive: true,
})

if (process.env.SKIP_POPULATE !== '1') {
    await populate(browser)
}

const report = []

for (const [device, options] of Object.entries(viewports)) {
    for (const scheme of ['light', 'dark']) {
        const context = await browser.newContext({
            ...options,
            colorScheme: scheme,
        })

        for (const [name, run] of scenarios) {
            if (only !== '' && ! only.split(',').includes(name)) {
                continue
            }

            const page = await context.newPage()
            const errors = []
            page.on('pageerror', (error) => errors.push(`page error: ${error.message}`))
            page.on('console', (message) => {
                if (message.type() === 'error' && ! message.text().includes('404')) {
                    errors.push(`console: ${message.text()}`)
                }
            })

            try {
                await run(page, `${device}-${scheme}`)
                await page.waitForTimeout(150)
                const issues = [...errors, ...await issuesOn(page)]
                const file = `${name}--${device}-${scheme}.png`
                await page.screenshot({
                    path: `${outDir}/${file}`,
                })
                report.push({
                    file,
                    issues,
                })
            } catch (error) {
                report.push({
                    file: `${name}--${device}-${scheme}`,
                    issues: [`scenario failed: ${error.message.split('\n')[0]}`],
                })
            }

            await page.close()
        }

        await context.close()
    }
}

await browser.close()
writeFileSync(`${outDir}/report.json`, JSON.stringify(report, null, 2))

const failing = report.filter((entry) => entry.issues.length > 0)

for (const entry of failing) {
    console.log(`\n${entry.file}`)

    for (const issue of entry.issues) {
        console.log(`  - ${issue}`)
    }
}

console.log(`\n${report.length} screenshots, ${failing.length} with issues`)
