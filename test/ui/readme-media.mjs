import {
    AbortMultipartUploadCommand,
    CompleteMultipartUploadCommand,
    CreateMultipartUploadCommand,
    GetObjectCommand,
    HeadObjectCommand,
    ListObjectsV2Command,
    PutObjectCommand,
    S3Client,
    UploadPartCommand,
} from '@aws-sdk/client-s3'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'

const consoleUrl = process.env.HAYLOFT_CONSOLE ?? 'http://localhost:9001'
const endpoint = process.env.HAYLOFT_ENDPOINT ?? 'http://localhost:9000'
const outDir = process.env.SCREENSHOT_DIR ?? '/out'
const only = process.env.SCREENSHOT_ONLY ?? ''

const viewport = {
    width: 1440,
    height: 900,
}

const client = (accessKeyId, secretAccessKey) => new S3Client({
    endpoint,
    region: 'us-east-1',
    forcePathStyle: true,
    credentials: {
        accessKeyId,
        secretAccessKey,
    },
})

const shop = client('shop-app', 'shop-app-secret')
const worker = client('shop-worker', 'stale-secret-from-an-old-env-file')

const api = async (method, path, body) => {
    const response = await fetch(`${consoleUrl}${path}`, {
        method,
        headers: body === undefined
            ? {}
            : {
                'content-type': 'application/json',
            },
        body: body === undefined ? undefined : JSON.stringify(body),
    })

    if (! response.ok && response.status !== 404) {
        throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`)
    }
}

const products = [
    ['ceramic-mug-sage', 'Ceramic mug, sage', '#e7efe6', '#7f9c7a', 'mug'],
    ['linen-tote-sand', 'Linen tote, sand', '#f3ece1', '#c8b08a', 'tote'],
    ['desk-lamp-brass', 'Desk lamp, brass', '#ece9f4', '#b8913f', 'lamp'],
    ['terracotta-planter', 'Terracotta planter', '#f5e8df', '#c46a45', 'planter'],
    ['glass-carafe', 'Glass carafe, 1 l', '#e3eef3', '#7fb2c6', 'carafe'],
    ['scented-candle-cedar', 'Scented candle, cedar', '#efe9e2', '#8c6a4f', 'candle'],
    ['notebook-a5-navy', 'Notebook A5, navy', '#e4e8f1', '#2f4472', 'notebook'],
    ['enamel-bowl-set', 'Enamel bowl set', '#f4efe3', '#2f6f8f', 'bowls'],
    ['wool-throw-rust', 'Wool throw, rust', '#f4e6df', '#a9543a', 'throw'],
    ['cutting-board-oak', 'Cutting board, oak', '#f2ece2', '#b98a55', 'board'],
]

const shapes = {
    mug: (color) => `
        <rect x="380" y="430" width="380" height="440" rx="48" fill="${color}"/>
        <path d="M760 520 h70 a90 90 0 0 1 0 180 h-70" fill="none" stroke="${color}" stroke-width="56"/>
        <ellipse cx="570" cy="430" rx="190" ry="34" fill="#ffffff" opacity=".35"/>`,
    tote: (color) => `
        <path d="M470 470 v-90 a130 130 0 0 1 260 0 v90" fill="none" stroke="${color}" stroke-width="28"/>
        <path d="M360 470 h480 l-40 420 h-400 z" fill="${color}"/>
        <rect x="520" y="600" width="160" height="90" rx="10" fill="#ffffff" opacity=".4"/>`,
    lamp: (color) => `
        <path d="M430 330 h340 l70 220 h-480 z" fill="${color}"/>
        <rect x="585" y="550" width="30" height="300" fill="#3b3b3b"/>
        <ellipse cx="600" cy="870" rx="170" ry="34" fill="#3b3b3b"/>`,
    planter: (color) => `
        <path d="M600 560 c-40 -120 -160 -170 -230 -150 c40 90 130 150 230 150z" fill="#5f8f5a"/>
        <path d="M600 560 c40 -150 150 -220 250 -200 c-40 110 -140 190 -250 200z" fill="#4f7f4a"/>
        <path d="M600 560 c-10 -150 30 -260 90 -300 c20 120 -20 240 -90 300z" fill="#6fa86a"/>
        <path d="M400 560 h400 l-50 330 h-300 z" fill="${color}"/>
        <rect x="380" y="540" width="440" height="60" rx="14" fill="${color}"/>`,
    carafe: (color) => `
        <path d="M540 300 h120 v170 c140 60 170 170 170 270 c0 110 -60 150 -230 150 c-170 0 -230 -40 -230 -150
            c0 -100 30 -210 170 -270z" fill="${color}" opacity=".8"/>
        <path d="M400 680 c40 20 360 20 400 0 v60 c0 110 -60 150 -200 150 c-140 0 -200 -40 -200 -150z"
            fill="${color}"/>`,
    candle: (color) => `
        <rect x="410" y="420" width="380" height="470" rx="40" fill="${color}" opacity=".85"/>
        <rect x="440" y="560" width="320" height="140" rx="8" fill="#ffffff" opacity=".7"/>
        <rect x="594" y="370" width="12" height="60" fill="#333"/>
        <path d="M600 300 c30 40 30 70 0 80 c-30 -10 -30 -40 0 -80z" fill="#f2a93b"/>`,
    notebook: (color) => `
        <rect x="390" y="290" width="420" height="600" rx="24" fill="${color}"/>
        <rect x="740" y="290" width="22" height="600" fill="#c9a14a"/>
        <rect x="450" y="380" width="200" height="16" rx="8" fill="#ffffff" opacity=".6"/>`,
    bowls: (color) => `
        <path d="M330 600 h540 c0 170 -120 270 -270 270 c-150 0 -270 -100 -270 -270z" fill="${color}"/>
        <path d="M410 470 h380 c0 120 -85 190 -190 190 c-105 0 -190 -70 -190 -190z" fill="#ffffff"/>
        <path d="M410 470 h380" stroke="${color}" stroke-width="16"/>
        <path d="M330 600 h540" stroke="#ffffff" stroke-width="18"/>`,
    throw: (color) => `
        <rect x="340" y="660" width="520" height="140" rx="40" fill="${color}"/>
        <rect x="360" y="530" width="480" height="140" rx="40" fill="${color}" opacity=".85"/>
        <rect x="380" y="400" width="440" height="140" rx="40" fill="${color}" opacity=".7"/>
        <path d="M380 800 v40 M430 800 v40 M480 800 v40 M530 800 v40" stroke="${color}" stroke-width="10"/>`,
    board: (color) => `
        <rect x="330" y="420" width="540" height="380" rx="60" fill="${color}"/>
        <circle cx="400" cy="610" r="26" fill="#f2ece2"/>
        <path d="M480 470 h330 M480 750 h330" stroke="#ffffff" stroke-width="8" opacity=".3"/>`,
}

const productPhoto = (background, color, shape, angle) => `
    <svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200" viewBox="0 0 1200 1200">
        <defs>
            <radialGradient id="bg" cx="50%" cy="35%" r="80%">
                <stop offset="0" stop-color="#ffffff"/>
                <stop offset="1" stop-color="${background}"/>
            </radialGradient>
        </defs>
        <rect width="1200" height="1200" fill="url(#bg)"/>
        <ellipse cx="600" cy="900" rx="330" ry="40" fill="#000000" opacity=".08"/>
        <g transform="rotate(${angle} 600 600)">${shapes[shape](color)}</g>
    </svg>`

const render = async (browser, html, width, height, type = 'jpeg') => {
    const page = await browser.newPage({
        viewport: {
            width,
            height,
        },
    })
    await page.setContent(`<body style="margin:0">${html}</body>`)
    const buffer = await page.screenshot({
        type,
        quality: type === 'jpeg' ? 82 : undefined,
    })
    await page.close()

    return buffer
}

const invoicePdf = async (browser, number, lines) => {
    const page = await browser.newPage()
    const rows = lines.map(([name, quantity, price]) => `<tr><td>${name}</td><td>${quantity}</td>
        <td>${price.toFixed(2)}</td><td>${(quantity * price).toFixed(2)}</td></tr>`).join('')
    const total = lines.reduce((sum, [, quantity, price]) => sum + quantity * price, 0)
    await page.setContent(`
        <style>body{font:14px system-ui;margin:48px}td,th{padding:6px 12px;text-align:left}</style>
        <h1>Invoice ${number}</h1>
        <p>Example Store, shop.example.test<br>Customer #10482</p>
        <table><tr><th>Item</th><th>Qty</th><th>Price</th><th>Total</th></tr>${rows}</table>
        <p><strong>Total ${total.toFixed(2)} EUR</strong></p>`)
    const buffer = await page.pdf()
    await page.close()

    return buffer
}

const csv = (rows) => rows.map((row) => row.join(',')).join('\n') + '\n'

const populate = async (browser) => {
    for (const bucket of ['media', 'avatars', 'uploads', 'empty-bucket']) {
        await api('DELETE', `/api/buckets/${bucket}`)
    }

    await api('POST', '/api/buckets', {
        name: 'shop-media',
        public: true,
    })

    for (const name of ['invoices', 'exports', 'customer-uploads']) {
        await api('POST', '/api/buckets', {
            name,
        })
    }

    await api('POST', '/api/keys', {
        accessKey: 'shop-app',
        secretKey: 'shop-app-secret',
    })
    await api('POST', '/api/keys', {
        accessKey: 'shop-worker',
        secretKey: 'shop-worker-secret',
    })

    const put = (Bucket, Key, Body, ContentType, extra = {}) => shop.send(new PutObjectCommand({
        Bucket,
        Key,
        Body,
        ContentType,
        ...extra,
    }))

    for (const [index, [slug, title, background, color, shape]] of products.entries()) {
        const photo = await render(browser, productPhoto(background, color, shape, 0), 1200, 1200)
        await put('shop-media', `products/${slug}.jpg`, photo, 'image/jpeg', {
            CacheControl: 'public, max-age=31536000, immutable',
            Metadata: {
                sku: `ES-${String(1040 + index * 7).padStart(5, '0')}`,
                'alt-text': title,
            },
        })
    }

    for (const [slug, , background, color, shape] of products.slice(0, 4)) {
        const thumb = await render(browser, productPhoto(background, color, shape, -8), 1200, 1200)
        await put('shop-media', `products/thumbnails/${slug}-400.jpg`, thumb, 'image/jpeg')
    }

    await put('shop-media', 'banners/winter-sale.jpg', await render(browser, `
        <div style="width:1600px;height:600px;display:grid;place-items:center;
            background:linear-gradient(120deg,#1f3b57,#4f7da3);font:700 96px system-ui;color:#fff">
            Winter sale</div>`, 1600, 600), 'image/jpeg')

    const invoices = [
        ['INV-2026-1039', [['Ceramic mug, sage', 2, 18], ['Linen tote, sand', 1, 32]]],
        ['INV-2026-1040', [['Desk lamp, brass', 1, 89]]],
        ['INV-2026-1041', [['Glass carafe, 1 l', 1, 26], ['Enamel bowl set', 1, 42]]],
        ['INV-2026-1042', [['Wool throw, rust', 1, 74], ['Scented candle, cedar', 3, 19]]],
    ]

    for (const [number, lines] of invoices) {
        await put('invoices', `2026/12/${number}.pdf`, await invoicePdf(browser, number, lines), 'application/pdf', {
            ContentDisposition: `attachment; filename="${number}.pdf"`,
            Metadata: {
                order: number.replace('INV', 'ORD'),
            },
        })
    }

    await put('exports', '2026-12-08/orders.csv', csv([
        ['order', 'created', 'items', 'total', 'currency', 'status'],
        ['ORD-2026-1039', '2026-12-08T09:12:44Z', '3', '68.00', 'EUR', 'paid'],
        ['ORD-2026-1040', '2026-12-08T10:03:10Z', '1', '89.00', 'EUR', 'shipped'],
        ['ORD-2026-1041', '2026-12-08T13:47:52Z', '2', '68.00', 'EUR', 'paid'],
        ['ORD-2026-1042', '2026-12-08T16:21:05Z', '4', '131.00', 'EUR', 'paid'],
    ]), 'text/csv')
    await put('exports', '2026-12-08/product-feed.json', JSON.stringify({
        store: 'https://shop.example.test',
        generated: '2026-12-08T23:00:00Z',
        products: products.slice(0, 3).map(([slug, title], index) => ({
            sku: `ES-${String(1040 + index * 7).padStart(5, '0')}`,
            title,
            image: `https://cdn.example.test/products/${slug}.jpg`,
            available: true,
        })),
    }, null, 2), 'application/json', {
        CacheControl: 'no-cache',
        Metadata: {
            'generated-by': 'catalog-export',
            rows: '3',
        },
    })

    const part = Buffer.alloc(5 * 1024 * 1024, 'a')
    const upload = await shop.send(new CreateMultipartUploadCommand({
        Bucket: 'exports',
        Key: '2026-12-08/catalog-backup.tar.gz',
        ContentType: 'application/gzip',
    }))
    const parts = []

    for (const PartNumber of [1, 2]) {
        const { ETag } = await shop.send(new UploadPartCommand({
            Bucket: 'exports',
            Key: '2026-12-08/catalog-backup.tar.gz',
            UploadId: upload.UploadId,
            PartNumber,
            Body: part,
        }))
        parts.push({
            ETag,
            PartNumber,
        })
    }

    await shop.send(new CompleteMultipartUploadCommand({
        Bucket: 'exports',
        Key: '2026-12-08/catalog-backup.tar.gz',
        UploadId: upload.UploadId,
        MultipartUpload: {
            Parts: parts,
        },
    }))

    const aborted = await shop.send(new CreateMultipartUploadCommand({
        Bucket: 'exports',
        Key: '2026-12-08/tmp-import.csv',
    }))
    await shop.send(new AbortMultipartUploadCommand({
        Bucket: 'exports',
        Key: '2026-12-08/tmp-import.csv',
        UploadId: aborted.UploadId,
    }))

    await put('customer-uploads', 'returns/RMA-2210/photo-1.jpg',
        await render(browser, productPhoto('#f3ece1', '#c8b08a', 'tote', 12), 800, 800), 'image/jpeg')

    await shop.send(new ListObjectsV2Command({
        Bucket: 'invoices',
        Prefix: '2026/12/',
    }))
    await shop.send(new HeadObjectCommand({
        Bucket: 'shop-media',
        Key: 'products/ceramic-mug-sage.jpg',
    }))
    await shop.send(new GetObjectCommand({
        Bucket: 'invoices',
        Key: '2026/12/INV-2026-1042.pdf',
    }))
    await shop.send(new GetObjectCommand({
        Bucket: 'shop-media',
        Key: 'products/thumbnails/glass-carafe-400.jpg',
    })).catch(() => undefined)
    await worker.send(new PutObjectCommand({
        Bucket: 'exports',
        Key: '2026-12-09/orders.csv',
        Body: 'order,total\n',
        ContentType: 'text/csv',
    })).catch(() => undefined)
    await shop.send(new ListObjectsV2Command({
        Bucket: 'shop-media',
        Prefix: 'products/',
        Delimiter: '/',
    }))
}

const settle = async (page) => {
    await page.waitForLoadState('networkidle').catch(() => undefined)
    await page.evaluate(() => document.fonts.ready)
    await page.waitForTimeout(400)
}

const open = async (page, path) => {
    await page.goto(`${consoleUrl}${path}`)
    await settle(page)
}

const scenes = [
    ['browser', (page) => open(page, '/b/shop-media/products?object=products%2Fceramic-mug-sage.jpg')],
    ['requests', (page) => open(page, '/requests')],
    ['signature-error', async (page) => {
        await open(page, '/requests')
        await page.locator('tbody tr', {
            hasText: 'SignatureDoesNotMatch',
        }).first().click()
        await settle(page)
    }],
    ['object-detail', async (page) => {
        await open(page, '/b/exports/2026-12-08?object=2026-12-08%2Fproduct-feed.json')
        await page.getByRole('link', {
            name: 'Download',
        }).evaluate((link) => {
            link.scrollIntoView({
                block: 'start',
            })
            link.closest('.scroll, aside')?.scrollBy(0, -20)
        })
        await page.waitForTimeout(200)
    }],
]

const terminal = (page) => page.evaluate(() => {
    const box = document.createElement('div')
    box.id = 'demo-terminal'
    box.innerHTML = `
        <div style="display:flex;gap:6px;padding:10px 12px;border-bottom:1px solid #2a2f3a">
            <span style="width:10px;height:10px;border-radius:50%;background:#ff5f57"></span>
            <span style="width:10px;height:10px;border-radius:50%;background:#febc2e"></span>
            <span style="width:10px;height:10px;border-radius:50%;background:#28c840"></span>
            <span style="margin-left:8px;color:#8b93a3">your app</span>
        </div>
        <pre style="margin:0;padding:12px 16px;min-height:96px;white-space:pre-wrap"></pre>`
    Object.assign(box.style, {
        position: 'fixed',
        left: '24px',
        bottom: '24px',
        width: '560px',
        background: '#11151c',
        color: '#e6e9ef',
        font: '13px/1.6 ui-monospace, SFMono-Regular, Menlo, monospace',
        borderRadius: '10px',
        boxShadow: '0 18px 50px rgba(0,0,0,.35)',
        border: '1px solid #2a2f3a',
        zIndex: '1000',
        overflow: 'hidden',
    })
    document.body.append(box)
})

const typeLine = async (page, text, delay = 0) => {
    for (const character of text) {
        await page.evaluate((value) => {
            document.querySelector('#demo-terminal pre').textContent += value
        }, character)

        if (delay > 0) {
            await page.waitForTimeout(delay)
        }
    }
}

const recordAnimation = async (browser, scheme, invoice) => {
    const context = await browser.newContext({
        viewport: {
            width: 1280,
            height: 720,
        },
        deviceScaleFactor: 1,
        colorScheme: scheme,
    })
    const page = await context.newPage()
    await open(page, '/requests')
    await terminal(page)

    const frames = mkdtempSync(join(tmpdir(), 'frames-'))
    const session = await context.newCDPSession(page)
    const captured = []
    session.on('Page.screencastFrame', async ({ data, metadata, sessionId }) => {
        const file = join(frames, `${String(captured.length).padStart(5, '0')}.png`)
        writeFileSync(file, Buffer.from(data, 'base64'))
        captured.push({
            file,
            time: metadata.timestamp,
        })
        await session.send('Page.screencastFrameAck', {
            sessionId,
        }).catch(() => undefined)
    })
    await session.send('Page.startScreencast', {
        format: 'png',
        everyNthFrame: 1,
    })
    const started = Date.now() / 1000

    await page.waitForTimeout(700)
    await typeLine(page, '$ ', 0)
    await typeLine(page, `node upload-invoice.js ${invoice}.pdf`, 35)
    await page.waitForTimeout(350)
    await typeLine(page, `\nPUT s3://invoices/2026/12/${invoice}.pdf`)
    const pdf = await invoicePdf(browser, invoice, [['Notebook A5, navy', 2, 12], ['Cutting board, oak', 1, 38]])
    const began = Date.now()
    await shop.send(new PutObjectCommand({
        Bucket: 'invoices',
        Key: `2026/12/${invoice}.pdf`,
        Body: pdf,
        ContentType: 'application/pdf',
    }))
    await typeLine(page, `\nuploaded ${(pdf.length / 1024).toFixed(1)} KB in ${Date.now() - began} ms`)
    await page.waitForTimeout(1600)
    await page.locator('tbody tr', {
        hasText: invoice,
    }).first().click()
    await page.waitForTimeout(2600)

    await session.send('Page.stopScreencast')
    const ended = Date.now() / 1000
    await context.close()

    const list = captured.map((frame, index) => {
        const next = captured[index + 1]?.time ?? ended
        const duration = Math.max(0.02, next - Math.max(frame.time, started))

        return `file '${frame.file}'\nduration ${duration.toFixed(3)}`
    })
    list.push(`file '${captured.at(-1).file}'`)
    writeFileSync(join(frames, 'list.txt'), list.join('\n') + '\n')

    const output = join(outDir, `upload-to-requests-${scheme}.gif`)
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(frames, 'list.txt'),
        '-vf', 'fps=12,scale=1024:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];'
            + '[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle', '-loop', '0', output])
    rmSync(frames, {
        recursive: true,
    })

    return output
}

const browser = await chromium.launch()
mkdirSync(outDir, {
    recursive: true,
})

if (process.env.SKIP_POPULATE !== '1') {
    await populate(browser)
}

for (const scheme of ['light', 'dark']) {
    const context = await browser.newContext({
        viewport,
        deviceScaleFactor: 2,
        colorScheme: scheme,
    })

    for (const [name, run] of scenes) {
        if (only !== '' && ! only.split(',').includes(name)) {
            continue
        }

        const page = await context.newPage()
        await run(page)
        await page.screenshot({
            path: join(outDir, `${name}-${scheme}.png`),
        })
        await page.close()
        console.log(`${name}-${scheme}.png`)
    }

    await context.close()
}

if (only === '' || only.split(',').includes('animation')) {
    console.log(await recordAnimation(browser, 'light', 'INV-2026-1043'))
    console.log(await recordAnimation(browser, 'dark', 'INV-2026-1044'))
}

await browser.close()
