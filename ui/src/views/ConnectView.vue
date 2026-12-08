<script setup lang="ts">
import { Eye, EyeOff, KeyRound, Plus, RotateCcw, Trash2 } from 'lucide-vue-next'
import { computed, inject, ref, type Ref } from 'vue'
import { send, type AccessKey, type Info } from '../api'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import CopyButton from '../components/CopyButton.vue'
import ModalDialog from '../components/ModalDialog.vue'
import { formatSize } from '../format'
import { notify, notifyError } from '../toasts'

const info = inject<Ref<Info | null>>('info') as Ref<Info | null>
const refreshInfo = inject<() => Promise<void>>('refreshInfo') as () => Promise<void>

const revealed = ref<Set<string>>(new Set())
const selectedKey = ref<string | null>(null)
const tab = ref<'env' | 'cli' | 'js' | 'php' | 'flysystem' | 'compose'>('env')
const confirmReset = ref(false)
const removing = ref<AccessKey | null>(null)
const adding = ref(false)
const newAccessKey = ref('')
const newSecretKey = ref('')
const addError = ref<string | null>(null)

const key = computed(() => info.value?.keys.find((item) => item.accessKey === selectedKey.value)
    ?? info.value?.keys[0] ?? null)
const endpoint = computed(() => info.value?.endpoint ?? 'http://localhost:9000')
const region = computed(() => info.value?.region ?? 'us-east-1')
const accessKey = computed(() => key.value?.accessKey ?? 'hayloft')
const secretKey = computed(() => key.value?.secretKey ?? 'hayloft-secret')
const containerEndpoint = 'http://hayloft:9000'

const snippets = computed(() => ({
    env: `AWS_ENDPOINT_URL=${endpoint.value}
AWS_ACCESS_KEY_ID=${accessKey.value}
AWS_SECRET_ACCESS_KEY=${secretKey.value}
AWS_REGION=${region.value}
# Path-style addressing: bucket in the path, not in the hostname
AWS_USE_PATH_STYLE_ENDPOINT=true`,
    cli: `aws configure set aws_access_key_id ${accessKey.value} --profile hayloft
aws configure set aws_secret_access_key ${secretKey.value} --profile hayloft
aws configure set region ${region.value} --profile hayloft
aws configure set endpoint_url ${endpoint.value} --profile hayloft

aws --profile hayloft s3 ls
aws --profile hayloft s3 cp ./photo.jpg s3://uploads/photos/photo.jpg`,
    js: `import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3'

const s3 = new S3Client({
    endpoint: '${endpoint.value}',
    region: '${region.value}',
    forcePathStyle: true,
    credentials: {
        accessKeyId: '${accessKey.value}',
        secretAccessKey: '${secretKey.value}',
    },
})

await s3.send(new PutObjectCommand({
    Bucket: 'uploads',
    Key: 'hello.txt',
    Body: 'Hello from Hayloft',
}))`,
    php: `use Aws\\S3\\S3Client;

$s3 = new S3Client([
    'version' => 'latest',
    'region' => '${region.value}',
    'endpoint' => '${endpoint.value}',
    'use_path_style_endpoint' => true,
    'credentials' => [
        'key' => '${accessKey.value}',
        'secret' => '${secretKey.value}',
    ],
]);

$s3->putObject([
    'Bucket' => 'uploads',
    'Key' => 'hello.txt',
    'Body' => 'Hello from Hayloft',
]);`,
    flysystem: `use League\\Flysystem\\AwsS3V3\\AwsS3V3Adapter;
use League\\Flysystem\\Filesystem;

$adapter = new AwsS3V3Adapter($s3, 'uploads'); // $s3 from the PHP tab
$filesystem = new Filesystem($adapter, ['public_url' => '${endpoint.value}/uploads/']);

$filesystem->write('docs/hello.txt', 'Hello from Hayloft');

// Laravel: config/filesystems.php, disk "s3"
// 'endpoint' => env('AWS_ENDPOINT'), 'use_path_style_endpoint' => true,
// AWS_ENDPOINT=${endpoint.value}`,
    compose: `services:
    hayloft:
        image: ghcr.io/tommasv/hayloft:latest
        ports:
            - '127.0.0.1:9000:9000'   # S3 API
            - '127.0.0.1:9001:9001'   # console
        volumes:
            - hayloft-data:/app/data
            - ./hayloft.seed.yaml:/seed.yaml:ro

    app:
        environment:
            AWS_ENDPOINT_URL: ${containerEndpoint}
            AWS_ACCESS_KEY_ID: ${accessKey.value}
            AWS_SECRET_ACCESS_KEY: ${secretKey.value}

volumes:
    hayloft-data:`,
}))

const tabs = [
    ['env', '.env'],
    ['cli', 'AWS CLI'],
    ['js', 'JavaScript'],
    ['php', 'PHP SDK'],
    ['flysystem', 'Flysystem'],
    ['compose', 'Docker Compose'],
] as const

const sourceLabel = (source: AccessKey['source']) => ({
    seed: 'seed file',
    env: 'environment',
    console: 'console',
    default: 'default',
})[source]

const toggleReveal = (value: string) => {
    const next = new Set(revealed.value)

    if (next.has(value)) {
        next.delete(value)
    } else {
        next.add(value)
    }

    revealed.value = next
}

const addKey = async (generate: boolean) => {
    addError.value = null

    try {
        const created = await send<AccessKey>('/api/keys', 'POST', generate
            ? {}
            : {
                accessKey: newAccessKey.value,
                secretKey: newSecretKey.value,
            })
        await refreshInfo()
        selectedKey.value = created.accessKey
        revealed.value = new Set([...revealed.value, created.accessKey])
        adding.value = false
        newAccessKey.value = ''
        newSecretKey.value = ''
        notify(`Added the access key ${created.accessKey}.`)
    } catch (error) {
        if (generate) {
            notifyError(error)
        } else {
            addError.value = error instanceof Error ? error.message : String(error)
        }
    }
}

const removeKey = async () => {
    const target = removing.value

    if (target === null) {
        return
    }

    await send(`/api/keys/${encodeURIComponent(target.accessKey)}`, 'DELETE')
    await refreshInfo()
    notify(`Removed the access key ${target.accessKey}.`)
}

const reset = async () => {
    await send('/api/reset', 'POST')
    await refreshInfo()
    notify('Everything was deleted and the seed file applied again.')
}
</script>

<template>
    <div class="page connect scroll">
        <main class="content">
            <div class="head">
                <h1>Connect</h1>
                <p class="muted">Point any S3 client at Hayloft with these settings.</p>
            </div>

            <section class="card endpoint">
                <div class="field">
                    <span class="label">Endpoint</span>
                    <div class="value"><code>{{ endpoint }}</code><CopyButton :value="endpoint" /></div>
                    <span class="note">From other containers on the same Docker network use
                        <code>{{ containerEndpoint }}</code>.</span>
                </div>
                <div class="field">
                    <span class="label">Region</span>
                    <div class="value"><code>{{ region }}</code><CopyButton :value="region" /></div>
                    <span class="note">Any region in the signature is accepted.</span>
                </div>
                <div class="field">
                    <span class="label">Addressing</span>
                    <div class="value plain">
                        Path style and virtual host
                        (<code>bucket.{{ info?.domains[0] ?? 'localhost' }}</code>)
                    </div>
                    <span class="note">Path style needs no DNS; turn it on in the client.</span>
                </div>
                <div v-if="info" class="field">
                    <span class="label">Stored</span>
                    <div class="value plain">
                        {{ info.totals.objects.toLocaleString() }} objects in
                        {{ info.totals.buckets }} buckets · {{ formatSize(info.totals.size) }}
                    </div>
                    <span class="note">Largest object: {{ formatSize(info.maxObjectSize) }}.</span>
                </div>
            </section>

            <section class="card">
                <div class="section-head">
                    <h2 class="section-title"><KeyRound class="icon" />Access keys</h2>
                    <div class="actions">
                        <button class="btn" @click="adding = true; addError = null">
                            <Plus class="icon" />Add key
                        </button>
                    </div>
                </div>
                <div class="keys">
                    <div
                        v-for="item in info?.keys ?? []" :key="item.accessKey" class="key-row"
                        :class="{ active: item.accessKey === key?.accessKey }"
                    >
                        <label class="radio" :title="'Use in the snippets below'">
                            <input
                                type="radio" name="snippet-key" :checked="item.accessKey === key?.accessKey"
                                @change="selectedKey = item.accessKey"
                            >
                        </label>
                        <div class="key-text">
                            <div class="key-line">
                                <span class="key-label">Access key</span>
                                <code>{{ item.accessKey }}</code>
                                <CopyButton :value="item.accessKey" />
                            </div>
                            <div class="key-line">
                                <span class="key-label">Secret key</span>
                                <code>{{ revealed.has(item.accessKey) ? item.secretKey : '•'.repeat(16) }}</code>
                                <button
                                    class="btn ghost icon-only reveal"
                                    :aria-label="revealed.has(item.accessKey) ? 'Hide secret key' : 'Show secret key'"
                                    @click="toggleReveal(item.accessKey)"
                                >
                                    <EyeOff v-if="revealed.has(item.accessKey)" class="icon-sm" />
                                    <Eye v-else class="icon-sm" />
                                </button>
                                <CopyButton :value="item.secretKey" />
                            </div>
                        </div>
                        <span class="badge">{{ sourceLabel(item.source) }}</span>
                        <button
                            class="btn ghost icon-only" :disabled="(info?.keys.length ?? 0) <= 1"
                            :title="(info?.keys.length ?? 0) <= 1 ? 'The last key cannot be removed' : 'Remove'"
                            aria-label="Remove the key" @click="removing = item"
                        >
                            <Trash2 class="icon-sm" />
                        </button>
                    </div>
                </div>
                <p class="note">Keys from the seed file and the environment come back on every start.</p>
            </section>

            <section class="card snippets">
                <div class="tab-row scroll-x">
                    <div class="segmented">
                        <button v-for="[id, label] in tabs" :key="id" :class="{ active: tab === id }" @click="tab = id">
                            {{ label }}
                        </button>
                    </div>
                </div>
                <div class="snippet">
                    <pre class="code-block">{{ snippets[tab] }}</pre>
                    <CopyButton class="copy-corner" :value="snippets[tab]" />
                </div>
            </section>

            <section class="card danger-zone">
                <div>
                    <h2 class="section-title">Reset everything</h2>
                    <p class="note">
                        Deletes all buckets, objects, keys and logged requests, then applies the seed file
                        again.
                    </p>
                </div>
                <button class="btn danger" @click="confirmReset = true">
                    <RotateCcw class="icon" />Reset all
                </button>
            </section>
        </main>

        <ModalDialog v-if="adding" title="Add an access key" @close="adding = false">
            <p class="dialog-text">Generate a random key pair, or enter the one your application already uses.</p>
            <form id="key-form" class="key-form" @submit.prevent="addKey(false)">
                <label>
                    <span>Access key</span>
                    <input v-model="newAccessKey" autocomplete="off" spellcheck="false" placeholder="my-app">
                </label>
                <label>
                    <span>Secret key</span>
                    <input
                        v-model="newSecretKey"
                        autocomplete="off"
                        spellcheck="false"
                        placeholder="at least 8 characters"
                    >
                </label>
                <p v-if="addError" class="error">{{ addError }}</p>
            </form>
            <template #footer>
                <button class="btn" type="button" @click="addKey(true)">Generate random</button>
                <button
                    class="btn primary" type="submit" form="key-form"
                    :disabled="newAccessKey === '' || newSecretKey === ''"
                >
                    Add key
                </button>
            </template>
        </ModalDialog>
        <ConfirmDialog
            v-if="removing" title="Remove this access key?" confirm-label="Remove" danger :action="removeKey"
            @close="removing = null"
        >
            <p class="dialog-text">
                Applications using <code>{{ removing.accessKey }}</code> will get
                InvalidAccessKeyId. A key from the seed file or the environment comes back on the next start.
            </p>
        </ConfirmDialog>
        <ConfirmDialog
            v-if="confirmReset" title="Reset everything?" confirm-label="Reset all" danger :action="reset"
            @close="confirmReset = false"
        >
            <p class="dialog-text">
                All buckets, objects, access keys and logged requests will be deleted, then the seed
                file is applied again. This cannot be undone.
            </p>
        </ConfirmDialog>
    </div>
</template>

<style scoped>
.connect {
    overflow-y: auto;
}

.content {
    display: flex;
    flex-direction: column;
    gap: 16px;
    width: min(920px, 100%);
    margin: 0 auto;
    padding: 20px 20px 40px;
}

h1 {
    margin: 0;
    font-size: 18px;
    font-weight: 650;
    letter-spacing: -0.01em;
}

.head p {
    margin: 2px 0 0;
    font-size: 13px;
}

.card {
    padding: 18px;
}

.endpoint {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 18px 24px;
}

.field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
}

.label,
.key-label {
    color: var(--muted);
    font-size: 12px;
    font-weight: 500;
}

.value {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    font-size: 14px;
}

.value code {
    font-size: 13.5px;
    color: var(--text);
    overflow-wrap: anywhere;
}

.value.plain {
    display: block;
}

.note {
    margin: 0;
    color: var(--muted);
    font-size: 12.5px;
}

.section-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 12px;
}

.section-head .section-title {
    margin: 0;
}

.keys {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-bottom: 10px;
}

.key-row {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
}

.key-row.active {
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
}

.radio input {
    accent-color: var(--accent);
    width: 15px;
    height: 15px;
}

.key-text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
}

.key-line {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
}

.key-label {
    width: 76px;
    flex-shrink: 0;
}

.key-line code {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--text);
}

.reveal {
    width: 28px;
    height: 28px;
    color: var(--muted);
}

.snippets {
    display: flex;
    flex-direction: column;
    gap: 12px;
}

.tab-row {
    overflow-x: auto;
    scrollbar-width: none;
}

.snippet {
    position: relative;
}

.snippet pre {
    max-height: 420px;
    padding-right: 44px;
}

.copy-corner {
    position: absolute;
    top: 6px;
    right: 6px;
}

.danger-zone {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
}

.danger-zone .section-title {
    margin-bottom: 4px;
}

.dialog-text {
    margin: 0;
}

.key-form {
    display: flex;
    flex-direction: column;
    gap: 12px;
    margin-top: 14px;
}

.key-form label {
    display: flex;
    flex-direction: column;
    gap: 5px;
    color: var(--muted);
    font-size: 12.5px;
    font-weight: 500;
}

.key-form input {
    height: 36px;
    padding: 0 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    outline: none;
    background: var(--surface);
    color: var(--text);
    font-family: var(--mono);
    font-size: 13px;
}

.key-form input:focus {
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
}

.error {
    margin: 0;
    color: var(--error-text);
    font-size: 12.5px;
}

@media (max-width: 760px) {
    .endpoint {
        grid-template-columns: minmax(0, 1fr);
    }
}

@media (max-width: 640px) {
    .content {
        padding: 14px 12px 28px;
    }

    .card {
        padding: 14px;
    }

    .key-row {
        display: grid;
        grid-template-columns: auto minmax(0, 1fr) auto;
        row-gap: 4px;
    }

    .key-row .radio {
        align-self: start;
        padding-top: 4px;
    }

    .key-text {
        grid-column: 2 / 4;
    }

    .key-row .badge {
        grid-column: 2;
        justify-self: start;
    }

    .key-row > .btn {
        grid-column: 3;
    }

    .danger-zone {
        flex-direction: column;
        align-items: stretch;
    }
}
</style>
