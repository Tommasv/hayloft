<script setup lang="ts">
import { Activity, Pause, Play, Trash2 } from 'lucide-vue-next'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api, send, type Bucket, type RequestSummary } from '../api'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import RequestDetail from '../components/RequestDetail.vue'
import { subscribe } from '../events'
import { formatSize, formatTime } from '../format'

const route = useRoute()
const router = useRouter()

const entries = ref<RequestSummary[]>([])
const buckets = ref<string[]>([])
const operations = ref<string[]>([])
const bucketFilter = ref('')
const operationFilter = ref('')
const statusFilter = ref('')
const paused = ref(false)
const pending = ref<RequestSummary[]>([])
const hasOlder = ref(false)
const loaded = ref(false)
const confirmClear = ref(false)
const pageSize = 200

const selectedId = computed(() => {
    const value = Number(route.query.id)

    return Number.isInteger(value) && value > 0 ? value : null
})

const filters = () => {
    const params = new URLSearchParams()

    if (bucketFilter.value !== '') {
        params.set('bucket', bucketFilter.value)
    }

    if (operationFilter.value !== '') {
        params.set('operation', operationFilter.value)
    }

    if (statusFilter.value !== '') {
        params.set('status', statusFilter.value)
    }

    return params
}

const matches = (entry: RequestSummary) => {
    if (bucketFilter.value !== '' && entry.bucket !== bucketFilter.value) {
        return false
    }

    if (operationFilter.value !== '' && entry.operation !== operationFilter.value) {
        return false
    }

    if (statusFilter.value === 'error') {
        return entry.status >= 400
    }

    if (/^\dxx$/.test(statusFilter.value)) {
        return Math.floor(entry.status / 100) === Number(statusFilter.value[0])
    }

    return true
}

const load = async () => {
    const params = filters()
    params.set('limit', String(pageSize))
    entries.value = await api<RequestSummary[]>(`/api/requests?${params}`)
    hasOlder.value = entries.value.length === pageSize
    pending.value = []
    loaded.value = true
}

const loadOlder = async () => {
    const last = entries.value[entries.value.length - 1]

    if (last === undefined) {
        return
    }

    const params = filters()
    params.set('limit', String(pageSize))
    params.set('before', String(last.id))
    const older = await api<RequestSummary[]>(`/api/requests?${params}`)
    entries.value.push(...older)
    hasOlder.value = older.length === pageSize
}

const loadFilters = async () => {
    const [bucketList, operationList] = await Promise.all([
        api<Bucket[]>('/api/buckets'),
        api<string[]>('/api/requests/operations'),
    ])
    buckets.value = bucketList.map((bucket) => bucket.name)
    operations.value = operationList
}

watch([bucketFilter, operationFilter, statusFilter], load)

const resume = () => {
    paused.value = false
    entries.value = [...pending.value, ...entries.value]
    pending.value = []
}

const stop = subscribe({
    request: (entry) => {
        if (! matches(entry)) {
            return
        }

        if (paused.value) {
            pending.value.unshift(entry)

            return
        }

        entries.value.unshift(entry)

        if (! operations.value.includes(entry.operation)) {
            operations.value = [...operations.value, entry.operation].sort()
        }
    },
    cleared: () => {
        entries.value = []
        pending.value = []
    },
    storage: () => void loadFilters(),
})

onMounted(() => {
    void load()
    void loadFilters()
})
onUnmounted(stop)

const select = (id: number | null) => router.push({
    query: id === null ? {} : {
        id,
    },
})

const clear = async () => {
    await send('/api/requests', 'DELETE')
    await select(null)
}

const statusClass = (status: number) => `s${Math.floor(status / 100)}`

const target = (entry: RequestSummary) => {
    if (entry.bucket === null) {
        return '—'
    }

    return entry.key === null ? entry.bucket : `${entry.bucket}/${entry.key}`
}

const sizeOf = (entry: RequestSummary) => {
    if (entry.bytesIn > 0) {
        return `↑ ${formatSize(entry.bytesIn)}`
    }

    return entry.bytesOut > 0 ? `↓ ${formatSize(entry.bytesOut)}` : ''
}

const clientOf = (entry: RequestSummary) => {
    if (entry.auth === 'presigned') {
        return 'presigned'
    }

    if (entry.auth === 'anonymous') {
        return 'anonymous'
    }

    return entry.accessKey ?? 'invalid'
}
</script>

<template>
    <div class="page requests" :class="{ 'has-detail': selectedId !== null }">
        <main class="panel">
            <div class="head">
                <div>
                    <h1>Requests</h1>
                    <p class="muted">
                        Everything your applications sent to the S3 API, live. The newest 5000 are kept.
                    </p>
                </div>
            </div>
            <div class="toolbar">
                <div class="select">
                    <select v-model="bucketFilter" aria-label="Bucket">
                        <option value="">All buckets</option>
                        <option v-for="name in buckets" :key="name" :value="name">{{ name }}</option>
                    </select>
                </div>
                <div class="select">
                    <select v-model="operationFilter" aria-label="Operation">
                        <option value="">All operations</option>
                        <option v-for="name in operations" :key="name" :value="name">{{ name }}</option>
                    </select>
                </div>
                <div class="select">
                    <select v-model="statusFilter" aria-label="Status">
                        <option value="">Any status</option>
                        <option value="error">Errors (4xx, 5xx)</option>
                        <option value="2xx">2xx</option>
                        <option value="3xx">3xx</option>
                        <option value="4xx">4xx</option>
                        <option value="5xx">5xx</option>
                    </select>
                </div>
                <span class="spacer" />
                <button v-if="paused" class="btn" @click="resume">
                    <Play class="icon" />Resume
                    <span v-if="pending.length" class="badge accent">{{ pending.length }}</span>
                </button>
                <button v-else class="btn" @click="paused = true">
                    <Pause class="icon" />Pause
                </button>
                <button class="btn danger" :disabled="entries.length === 0" @click="confirmClear = true">
                    <Trash2 class="icon" /><span class="label">Clear</span>
                </button>
            </div>
            <div class="list scroll">
                <table v-if="entries.length > 0" class="log">
                    <thead>
                        <tr>
                            <th class="time">Time</th>
                            <th class="op">Operation</th>
                            <th>Bucket and key</th>
                            <th class="status">Status</th>
                            <th class="bytes">Size</th>
                            <th class="duration">Time</th>
                            <th class="client">Key</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr
                            v-for="entry in entries" :key="entry.id" :class="{ open: entry.id === selectedId }"
                            @click="select(entry.id)"
                        >
                            <td class="time mono">{{ formatTime(entry.time) }}</td>
                            <td class="op">
                                <span class="op-name">{{ entry.operation }}</span>
                                <span class="mobile-target muted">
                                    {{ formatTime(entry.time) }} · {{ target(entry) }}
                                    <span v-if="entry.errorCode" class="error-code">{{ entry.errorCode }}</span>
                                </span>
                            </td>
                            <td class="target">
                                <span class="mono">{{ target(entry) }}</span>
                                <span v-if="entry.errorCode" class="error-code">{{ entry.errorCode }}</span>
                            </td>
                            <td class="status">
                                <span class="status-pill" :class="statusClass(entry.status)">
                                    {{ entry.status }}</span>
                            </td>
                            <td class="bytes muted">{{ sizeOf(entry) }}</td>
                            <td class="duration muted">{{ entry.durationMs }} ms</td>
                            <td class="client">
                                <span class="badge" :class="{ warning: entry.auth === 'invalid' }">
                                    {{ clientOf(entry) }}</span>
                            </td>
                        </tr>
                    </tbody>
                </table>
                <div v-else-if="loaded" class="empty-state">
                    <span class="empty-icon"><Activity class="icon" /></span>
                    <h3>No requests yet</h3>
                    <p>
                        Point your application at the S3 endpoint from the Connect page. Every request shows up here
                        as it happens.
                    </p>
                </div>
                <div v-if="hasOlder" class="more">
                    <button class="btn" @click="loadOlder">Load older</button>
                </div>
            </div>
        </main>
        <RequestDetail v-if="selectedId !== null" :id="selectedId" class="detail-panel" @close="select(null)" />
        <ConfirmDialog
            v-if="confirmClear"
            title="Clear the request log?"
            confirm-label="Clear"
            danger
            :action="clear"
            @close="confirmClear = false"
        >
            <p class="confirm">All logged requests will be removed. Objects and buckets stay as they are.</p>
        </ConfirmDialog>
    </div>
</template>

<style scoped>
.panel {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
}

.head {
    padding: 18px 20px 0;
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

.toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 14px 20px 12px;
}

.spacer {
    flex: 1;
}

.list {
    flex: 1;
    min-height: 0;
    margin: 0 20px 20px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface);
    box-shadow: var(--shadow-sm);
}

table.log {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
    font-size: 13px;
}

th {
    position: sticky;
    top: 0;
    z-index: 2;
    height: 36px;
    padding: 0 10px;
    background: var(--surface-2);
    border-bottom: 1px solid var(--border);
    color: var(--muted);
    font-size: 12px;
    font-weight: 500;
    text-align: left;
}

td {
    height: 40px;
    padding: 0 10px;
    border-bottom: 1px solid var(--border);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}

tbody tr {
    cursor: pointer;
}

tbody tr:hover {
    background: var(--hover);
}

tbody tr.open {
    background: var(--accent-soft);
}

.time {
    width: 92px;
    font-size: 12px;
}

.op {
    width: 190px;
}

.op-name {
    font-weight: 500;
}

.mobile-target {
    display: none;
}

.target .mono {
    font-size: 12px;
}

.error-code {
    margin-left: 8px;
    color: var(--error-text);
    font-size: 12px;
    font-weight: 500;
}

.status {
    width: 70px;
}

.bytes {
    width: 96px;
    font-size: 12px;
}

.duration {
    width: 76px;
    font-size: 12px;
    text-align: right;
}

th.duration {
    text-align: right;
}

.client {
    width: 130px;
}

.more {
    display: flex;
    justify-content: center;
    padding: 14px;
}

.detail-panel {
    width: 460px;
    flex-shrink: 0;
    border-left: 1px solid var(--border);
}

.confirm {
    margin: 0;
}

@media (max-width: 1400px) {
    .client {
        display: none;
    }
}

@media (max-width: 1180px) {
    .detail-panel {
        position: fixed;
        top: 56px;
        right: 0;
        bottom: 0;
        z-index: 35;
        width: min(500px, 100vw);
        box-shadow: var(--shadow-lg);
    }
}

@media (max-width: 860px) {
    .head {
        padding: 14px 12px 0;
    }

    .toolbar {
        padding: 12px;
    }

    .list {
        margin: 0 12px 12px;
    }

    .bytes,
    .duration {
        display: none;
    }
}

@media (max-width: 640px) {
    .detail-panel {
        bottom: calc(59px + env(safe-area-inset-bottom));
        width: 100vw;
    }

    .toolbar .select {
        flex: 1 1 140px;
    }

    .toolbar .select select {
        width: 100%;
    }

    .toolbar .label {
        display: none;
    }

    thead {
        display: none;
    }

    .target,
    .time {
        display: none;
    }

    .op {
        width: auto;
    }

    .op .error-code {
        margin-left: 4px;
    }

    .op-name,
    .mobile-target {
        display: block;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
    }

    .mobile-target {
        font-size: 12px;
        font-family: var(--mono);
    }

    td {
        height: 54px;
    }

    .time {
        width: 76px;
    }
}
</style>
