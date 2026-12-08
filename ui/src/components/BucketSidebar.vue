<script setup lang="ts">
import { Database, Globe, Plus } from 'lucide-vue-next'
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { send, type Bucket } from '../api'
import { formatSize } from '../format'
import { notify } from '../toasts'
import PromptDialog from './PromptDialog.vue'

defineProps<{
    buckets: Bucket[]
    selected: string | null
    loaded: boolean
}>()

const emit = defineEmits<{
    changed: []
}>()

const router = useRouter()
const creating = ref(false)
const makePublic = ref(false)

const create = async (name: string) => {
    await send('/api/buckets', 'POST', {
        name,
        public: makePublic.value,
    })
    emit('changed')
    notify(`Created the bucket ${name}.`)
    await router.push({
        name: 'browse',
        params: {
            bucket: name,
            path: [],
        },
    })
}
</script>

<template>
    <nav class="sidebar" aria-label="Buckets">
        <div class="head">
            <h2>Buckets</h2>
            <button class="btn" @click="creating = true; makePublic = false">
                <Plus class="icon" />New
            </button>
        </div>
        <ul v-if="buckets.length > 0" class="list scroll">
            <li v-for="bucket in buckets" :key="bucket.name">
                <RouterLink
                    :to="{ name: 'browse', params: { bucket: bucket.name, path: [] } }"
                    :class="{ active: bucket.name === selected }"
                >
                    <span class="bucket-icon"><Database class="icon-sm" /></span>
                    <span class="text">
                        <span class="name">{{ bucket.name }}</span>
                        <span class="meta">
                            {{ bucket.objects.toLocaleString() }} {{ bucket.objects === 1 ? 'object' : 'objects' }}
                            · {{ formatSize(bucket.size) }}
                        </span>
                    </span>
                    <Globe v-if="bucket.public" class="icon-sm public" aria-label="Public" />
                </RouterLink>
            </li>
        </ul>
        <div v-else-if="loaded" class="empty-state">
            <span class="empty-icon"><Database class="icon" /></span>
            <h3>No buckets yet</h3>
            <p>Create one here, from your application, or in the seed file.</p>
        </div>

        <PromptDialog
            v-if="creating"
            title="New bucket"
            label="Name"
            placeholder="my-uploads"
            hint="Lowercase letters, digits, dots and hyphens, 3 to 63 characters."
            confirm-label="Create bucket"
            :action="create"
            @close="creating = false"
        >
            <label class="switch public-switch">
                <input v-model="makePublic" type="checkbox">
                <span class="track" />
                Public: anyone can read objects without a key
            </label>
        </PromptDialog>
    </nav>
</template>

<style scoped>
.sidebar {
    display: flex;
    flex-direction: column;
    width: 272px;
    flex-shrink: 0;
    min-height: 0;
    background: var(--surface);
    border-right: 1px solid var(--border);
}

.head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 14px 14px 10px 18px;
}

h2 {
    margin: 0;
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--muted);
}

.head .btn {
    height: 28px;
    padding: 0 10px;
}

.list {
    flex: 1;
    min-height: 0;
    margin: 0;
    padding: 0 8px 12px;
    list-style: none;
}

.list a {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 8px 10px;
    border-radius: var(--radius-sm);
    color: var(--text);
    text-decoration: none;
}

.list a:hover {
    background: var(--hover);
}

.list a.active {
    background: var(--accent-soft);
}

.list a.active .name {
    color: var(--accent-text);
}

.bucket-icon {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    flex-shrink: 0;
    border-radius: 7px;
    background: var(--subtle);
    color: var(--muted);
}

.active .bucket-icon {
    background: var(--surface);
    color: var(--accent-text);
}

.text {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
}

.name {
    font-weight: 500;
    font-size: 13.5px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.meta {
    color: var(--muted);
    font-size: 12px;
}

.public {
    color: var(--success);
}

.public-switch {
    margin-top: 16px;
}

@media (max-width: 860px) {
    .sidebar {
        width: 100%;
        border-right: 0;
    }

    .list a {
        padding: 12px 10px;
    }
}
</style>
