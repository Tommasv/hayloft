<script setup lang="ts">
import {
    ArrowLeft, Download, ExternalLink, Globe, KeyRound, Lock, Trash2, X,
} from 'lucide-vue-next'
import { computed, inject, onUnmounted, ref, watch, type Ref } from 'vue'
import { ApiError, api, bucketPath, downloadUrl, send, type Info, type ObjectDetail } from '../api'
import { subscribe } from '../events'
import { baseName, formatDate, formatSize, relativeTime, typeLabel } from '../format'
import { notify, notifyError } from '../toasts'
import ConfirmDialog from './ConfirmDialog.vue'
import CopyButton from './CopyButton.vue'
import ObjectPreview from './ObjectPreview.vue'

const props = defineProps<{
    bucket: string
    objectKey: string
}>()

const emit = defineEmits<{
    close: []
    deleted: []
}>()

const info = inject<Ref<Info | null>>('info')
const detail = ref<ObjectDetail | null>(null)
const missing = ref(false)
const confirmDelete = ref(false)
const presignExpiry = ref(3600)
const presignMethod = ref<'GET' | 'PUT'>('GET')
const presigned = ref<{
    url: string
    expiresAt: number
} | null>(null)

const load = async () => {
    try {
        detail.value = await api<ObjectDetail>(`${bucketPath(props.bucket)}/object?key=`
            + encodeURIComponent(props.objectKey))
        missing.value = false
    } catch (error) {
        if (error instanceof ApiError && error.status === 404) {
            missing.value = true
            detail.value = null

            return
        }

        notifyError(error)
    }
}

watch(() => [props.bucket, props.objectKey], () => {
    presigned.value = null
    void load()
}, {
    immediate: true,
})

const stop = subscribe({
    request: (entry) => {
        if (entry.bucket === props.bucket && entry.key === props.objectKey) {
            void load()
        }
    },
    storage: () => void load(),
})

onUnmounted(stop)

const cliCommand = computed(() => {
    const endpoint = info?.value?.endpoint ?? 'http://localhost:9000'

    return `aws --endpoint-url ${endpoint} s3 cp "s3://${props.bucket}/${props.objectKey}" .`
})

const toggleAcl = async () => {
    if (detail.value === null) {
        return
    }

    try {
        const next = detail.value.acl === 'public-read' ? 'private' : 'public-read'
        await send(`${bucketPath(props.bucket)}/object?key=${encodeURIComponent(props.objectKey)}`, 'PATCH', {
            acl: next,
        })
        await load()
        notify(next === 'public-read' ? 'Anyone can read this object now.' : 'The object is private again.')
    } catch (error) {
        notifyError(error)
    }
}

const presign = async () => {
    try {
        presigned.value = await send('/api/presign', 'POST', {
            bucket: props.bucket,
            key: props.objectKey,
            method: presignMethod.value,
            expiresIn: presignExpiry.value,
        })
    } catch (error) {
        notifyError(error)
    }
}

const remove = async () => {
    await send(`${bucketPath(props.bucket)}/delete`, 'POST', {
        keys: [props.objectKey],
    })
    notify(`Deleted ${baseName(props.objectKey)}.`)
    emit('deleted')
}

const statusClass = (status: number) => `s${Math.floor(status / 100)}`
</script>

<template>
    <aside class="detail">
        <header>
            <button class="btn ghost icon-only back" aria-label="Back to the list" @click="emit('close')">
                <ArrowLeft class="icon" />
            </button>
            <div class="title">
                <h2 :title="objectKey">{{ baseName(objectKey) || objectKey }}</h2>
                <span class="path mono">{{ bucket }}/{{ objectKey }}</span>
            </div>
            <button class="btn ghost icon-only close" aria-label="Close" @click="emit('close')">
                <X class="icon" />
            </button>
        </header>

        <div v-if="missing" class="empty-state">
            <h3>This object no longer exists</h3>
            <p>It was deleted or renamed since you opened it.</p>
        </div>

        <div v-else-if="detail" class="content scroll">
            <ObjectPreview
                :bucket="bucket"
                :object-key="objectKey"
                :content-type="detail.contentType"
                :size="detail.size"
                :etag="detail.etag"
            />

            <div class="actions">
                <a class="btn primary" :href="downloadUrl(bucket, objectKey)">
                    <Download class="icon" />Download
                </a>
                <a
                    class="btn open" :href="downloadUrl(bucket, objectKey, true)" target="_blank" rel="noopener"
                    aria-label="Open in a new tab"
                >
                    <ExternalLink class="icon" /><span class="label">Open</span>
                </a>
                <button class="btn" @click="toggleAcl">
                    <Globe v-if="detail.acl === 'public-read'" class="icon" />
                    <Lock v-else class="icon" />
                    {{ detail.acl === 'public-read' ? 'Make private' : 'Make public' }}
                </button>
                <button class="btn danger icon-only" aria-label="Delete" title="Delete" @click="confirmDelete = true">
                    <Trash2 class="icon" />
                </button>
            </div>

            <section>
                <h3 class="section-title">Object</h3>
                <dl class="kv">
                    <dt>Size</dt>
                    <dd>
                        {{ formatSize(detail.size) }}
                        <span class="muted">({{ detail.size.toLocaleString() }} B)</span>
                    </dd>
                    <dt>Type</dt>
                    <dd>{{ typeLabel(objectKey, detail.contentType) }}</dd>
                    <dt>Modified</dt>
                    <dd>{{ formatDate(detail.lastModified) }}</dd>
                    <dt>ETag</dt>
                    <dd class="mono">{{ detail.etag }}</dd>
                    <dt>Access</dt>
                    <dd>
                        <span v-if="detail.urls.anonymous" class="badge success">
                            <Globe class="icon-sm" />Public read
                        </span>
                        <span v-else class="badge"><Lock class="icon-sm" />Needs a key</span>
                    </dd>
                    <template v-if="detail.parts">
                        <dt>Parts</dt>
                        <dd>{{ detail.parts }} (multipart upload)</dd>
                    </template>
                    <template v-if="detail.checksum">
                        <dt>Checksum</dt>
                        <dd class="mono">{{ detail.checksum.algorithm.toUpperCase() }} {{ detail.checksum.value }}</dd>
                    </template>
                    <template v-if="detail.storageClass !== 'STANDARD'">
                        <dt>Storage class</dt>
                        <dd>{{ detail.storageClass }}</dd>
                    </template>
                </dl>
            </section>

            <section>
                <h3 class="section-title">Addresses</h3>
                <div class="url-list">
                    <div class="url">
                        <span class="url-label">URL</span>
                        <code>{{ detail.urls.path }}</code>
                        <CopyButton :value="detail.urls.path" />
                    </div>
                    <div v-if="detail.urls.virtualHost" class="url">
                        <span class="url-label">Virtual host</span>
                        <code>{{ detail.urls.virtualHost }}</code>
                        <CopyButton :value="detail.urls.virtualHost" />
                    </div>
                    <div class="url">
                        <span class="url-label">S3 URI</span>
                        <code>{{ detail.urls.s3 }}</code>
                        <CopyButton :value="detail.urls.s3" />
                    </div>
                </div>
                <p v-if="! detail.urls.anonymous" class="hint">
                    The URL needs a signature. Make the object or bucket public, or use a presigned URL.
                </p>
            </section>

            <section>
                <h3 class="section-title"><KeyRound class="icon" />Presigned URL</h3>
                <div class="presign">
                    <div class="segmented">
                        <button :class="{ active: presignMethod === 'GET' }" @click="presignMethod = 'GET'">GET</button>
                        <button :class="{ active: presignMethod === 'PUT' }" @click="presignMethod = 'PUT'">PUT</button>
                    </div>
                    <div class="select">
                        <select v-model.number="presignExpiry" aria-label="Valid for">
                            <option :value="300">5 minutes</option>
                            <option :value="3600">1 hour</option>
                            <option :value="86400">1 day</option>
                            <option :value="604800">7 days</option>
                        </select>
                    </div>
                    <button class="btn" @click="presign">Create</button>
                </div>
                <div v-if="presigned" class="url signed">
                    <code>{{ presigned.url }}</code>
                    <CopyButton :value="presigned.url" />
                </div>
                <p v-if="presigned" class="hint">Valid until {{ formatDate(presigned.expiresAt) }}.</p>
            </section>

            <section v-if="Object.keys(detail.metadata).length > 0 || Object.keys(detail.headers).length > 0">
                <h3 class="section-title">Metadata and headers</h3>
                <dl class="kv">
                    <template v-for="(value, name) in detail.headers" :key="`h-${name}`">
                        <dt class="mono">{{ name }}</dt>
                        <dd class="mono">{{ value }}</dd>
                    </template>
                    <template v-for="(value, name) in detail.metadata" :key="`m-${name}`">
                        <dt class="mono">x-amz-meta-{{ name }}</dt>
                        <dd class="mono">{{ value }}</dd>
                    </template>
                </dl>
            </section>

            <section>
                <h3 class="section-title">AWS CLI</h3>
                <div class="url">
                    <code>{{ cliCommand }}</code>
                    <CopyButton :value="cliCommand" />
                </div>
            </section>

            <section>
                <h3 class="section-title">Recent requests</h3>
                <p v-if="detail.requests.length === 0" class="hint">
                    Your application has not touched this object yet.
                </p>
                <ul v-else class="requests">
                    <li v-for="entry in detail.requests" :key="entry.id">
                        <RouterLink :to="{ name: 'requests', query: { id: entry.id } }">
                            <span class="status-pill" :class="statusClass(entry.status)">{{ entry.status }}</span>
                            <span class="op">{{ entry.operation }}</span>
                            <span class="muted when">{{ relativeTime(entry.time) }}</span>
                        </RouterLink>
                    </li>
                </ul>
            </section>
        </div>

        <ConfirmDialog
            v-if="confirmDelete"
            title="Delete this object?"
            confirm-label="Delete"
            danger
            :action="remove"
            @close="confirmDelete = false"
        >
            <p class="confirm-text">
                <code>{{ bucket }}/{{ objectKey }}</code> will be deleted. This cannot be undone.
            </p>
        </ConfirmDialog>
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
    overflow-wrap: anywhere;
}

.path {
    display: block;
    margin-top: 2px;
    color: var(--muted);
    font-size: 11.5px;
    overflow-wrap: anywhere;
}

.back {
    display: none;
}

.content {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 22px;
    padding: 16px 18px 28px;
}

.content > * {
    flex-shrink: 0;
}

.actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
}

.actions .btn {
    text-decoration: none;
}

section {
    min-width: 0;
}

.section-title {
    margin-bottom: 10px;
}

.url-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
}

.url {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 34px;
    padding: 3px 3px 3px 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface-2);
}

.url code {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--text-2);
    font-size: 12px;
}

.url.signed code {
    white-space: normal;
    overflow-wrap: anywhere;
}

.url-label {
    flex-shrink: 0;
    width: 76px;
    color: var(--muted);
    font-size: 11.5px;
    font-weight: 600;
}

.hint {
    margin: 8px 0 0;
    color: var(--muted);
    font-size: 12.5px;
}

.presign {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-bottom: 8px;
}

.requests {
    margin: 0;
    padding: 0;
    list-style: none;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    overflow: hidden;
}

.requests li + li {
    border-top: 1px solid var(--border);
}

.requests a {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 7px 10px;
    color: var(--text);
    font-size: 13px;
    text-decoration: none;
}

.requests a:hover {
    background: var(--hover);
}

.op {
    flex: 1;
    font-weight: 500;
}

.when {
    font-size: 12px;
}

.confirm-text {
    margin: 0;
    overflow-wrap: anywhere;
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

@media (max-width: 640px) {
    .actions {
        display: grid;
        grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto auto;
    }

    .actions .btn {
        justify-content: center;
    }

    .actions .open {
        grid-column: 3;
        grid-row: 1;
        width: 32px;
        padding: 0;
    }

    .actions .open .label {
        display: none;
    }
}
</style>
