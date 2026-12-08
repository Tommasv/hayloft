<script setup lang="ts">
import { ArrowLeft, CircleAlert, FolderOpen, X } from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import { ApiError, api, type RequestDetail } from '../api'
import { formatDate, formatSize } from '../format'
import CopyButton from './CopyButton.vue'

const props = defineProps<{
    id: number
}>()

const emit = defineEmits<{
    close: []
}>()

const entry = ref<RequestDetail | null>(null)
const missing = ref(false)

watch(() => props.id, async () => {
    try {
        entry.value = await api<RequestDetail>(`/api/requests/${props.id}`)
        missing.value = false
    } catch (error) {
        if (error instanceof ApiError && error.status === 404) {
            missing.value = true
            entry.value = null
        }
    }
}, {
    immediate: true,
})

const canonicalRequest = computed(() => {
    const value = entry.value?.details?.canonicalRequest

    return typeof value === 'string' ? value : null
})

const otherDetails = computed(() => {
    const details = {
        ...(entry.value?.details ?? {}),
    }
    delete details.canonicalRequest

    return Object.keys(details).length === 0 ? null : details
})

const authLabel = computed(() => ({
    signed: 'Signed (SigV4)',
    presigned: 'Presigned URL',
    anonymous: 'Anonymous',
    invalid: 'Invalid signature',
})[entry.value?.auth ?? 'signed'])

const folderOf = (key: string) => key.includes('/') ? key.slice(0, key.lastIndexOf('/')).split('/') : []
</script>

<template>
    <aside class="detail">
        <header>
            <button class="btn ghost icon-only back" aria-label="Back to the list" @click="emit('close')">
                <ArrowLeft class="icon" />
            </button>
            <div class="title">
                <h2>{{ entry?.operation ?? 'Request' }}</h2>
                <span v-if="entry" class="muted when">{{ formatDate(entry.time) }}</span>
            </div>
            <button class="btn ghost icon-only close" aria-label="Close" @click="emit('close')">
                <X class="icon" />
            </button>
        </header>
        <div v-if="missing" class="empty-state">
            <h3>This request is no longer in the log</h3>
            <p>The log keeps the newest 5000 requests.</p>
        </div>
        <div v-else-if="entry" class="content scroll">
            <div v-if="entry.errorCode" class="error-box">
                <CircleAlert class="icon" />
                <div>
                    <strong>{{ entry.errorCode }}</strong>
                    <p>{{ entry.errorMessage }}</p>
                </div>
            </div>

            <dl class="kv">
                <dt>Request</dt>
                <dd class="mono">{{ entry.method }} {{ entry.url }}</dd>
                <dt>Status</dt>
                <dd>{{ entry.status }}</dd>
                <template v-if="entry.bucket">
                    <dt>Bucket</dt>
                    <dd>{{ entry.bucket }}</dd>
                </template>
                <template v-if="entry.key">
                    <dt>Key</dt>
                    <dd class="mono">{{ entry.key }}</dd>
                </template>
                <dt>Signed by</dt>
                <dd>
                    {{ authLabel }}<template v-if="entry.accessKey"> · <code>{{ entry.accessKey }}</code></template>
                </dd>
                <dt>Received</dt>
                <dd>{{ formatSize(entry.bytesIn) }}</dd>
                <dt>Sent</dt>
                <dd>{{ formatSize(entry.bytesOut) }}</dd>
                <dt>Duration</dt>
                <dd>{{ entry.durationMs }} ms</dd>
                <template v-if="entry.userAgent">
                    <dt>Client</dt>
                    <dd class="mono small">{{ entry.userAgent }}</dd>
                </template>
                <template v-if="entry.remoteAddress">
                    <dt>From</dt>
                    <dd class="mono">{{ entry.remoteAddress }}</dd>
                </template>
            </dl>

            <RouterLink
                v-if="entry.bucket && entry.key && entry.status < 400 && entry.operation !== 'DeleteObject'"
                class="btn open"
                :to="{ name: 'browse', params: { bucket: entry.bucket, path: folderOf(entry.key) },
                       query: { object: entry.key } }"
            >
                <FolderOpen class="icon" />Show the object
            </RouterLink>

            <section v-if="canonicalRequest">
                <h3 class="section-title">Canonical request Hayloft expected</h3>
                <p class="hint">
                    Compare it with the canonical request your client signed (most SDKs log it in debug mode). A
                    different host, path encoding or header value is the usual cause. Check also that the secret key
                    matches the one on the Connect page.
                </p>
                <div class="block-wrap">
                    <pre class="code-block wrap">{{ canonicalRequest }}</pre>
                    <CopyButton class="copy-corner" :value="canonicalRequest" />
                </div>
            </section>

            <section v-if="otherDetails">
                <h3 class="section-title">Details</h3>
                <dl class="kv">
                    <template v-for="(value, name) in otherDetails" :key="name">
                        <dt>{{ name }}</dt>
                        <dd class="mono">{{ typeof value === 'string' ? value : JSON.stringify(value) }}</dd>
                    </template>
                </dl>
            </section>

            <section>
                <h3 class="section-title">Request headers</h3>
                <dl class="kv headers">
                    <template v-for="(value, name) in entry.requestHeaders" :key="name">
                        <dt class="mono">{{ name }}</dt>
                        <dd class="mono">{{ value }}</dd>
                    </template>
                </dl>
            </section>

            <section>
                <h3 class="section-title">Response headers</h3>
                <dl class="kv headers">
                    <template v-for="(value, name) in entry.responseHeaders" :key="name">
                        <dt class="mono">{{ name }}</dt>
                        <dd class="mono">{{ value }}</dd>
                    </template>
                </dl>
            </section>
        </div>
    </aside>
</template>

<style scoped>
.detail {
    display: flex;
    flex-direction: column;
    min-height: 0;
    background: var(--surface);
}

header {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 14px 12px 12px 18px;
    border-bottom: 1px solid var(--border);
}

.title {
    flex: 1;
    min-width: 0;
}

h2 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
}

.when {
    font-size: 12px;
}

.back {
    display: none;
}

.content {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 20px;
    padding: 16px 18px 28px;
}

.error-box {
    display: flex;
    gap: 10px;
    padding: 12px 14px;
    border-radius: var(--radius-sm);
    background: var(--error-soft);
    color: var(--error-text);
    font-size: 13px;
}

.error-box .icon {
    margin-top: 2px;
}

.error-box p {
    margin: 2px 0 0;
    color: var(--text-2);
}

.headers {
    font-size: 12px;
}

.small {
    font-size: 11.5px;
}

.open {
    align-self: flex-start;
    text-decoration: none;
}

.hint {
    margin: 0 0 10px;
    color: var(--muted);
    font-size: 12.5px;
}

.block-wrap {
    position: relative;
}

.block-wrap pre {
    padding-right: 40px;
    font-size: 11.5px;
}

.copy-corner {
    position: absolute;
    top: 6px;
    right: 6px;
}

@media (max-width: 1180px) {
    .back {
        display: inline-flex;
    }

    .close {
        display: none;
    }

    header {
        padding-left: 8px;
    }
}
</style>
