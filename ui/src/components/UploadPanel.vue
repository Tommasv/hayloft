<script setup lang="ts">
import { ChevronDown, ChevronUp, CircleAlert, CircleCheck, LoaderCircle, RotateCw, Upload, X } from 'lucide-vue-next'
import { computed, ref } from 'vue'
import { formatSize } from '../format'
import { activeUploads, cancelUpload, clearFinishedUploads, retryUpload, uploadItems } from '../uploads'

const collapsed = ref(false)
const totals = computed(() => {
    const items = uploadItems.value.filter((item) => item.state !== 'cancelled')

    return {
        size: items.reduce((sum, item) => sum + item.size, 0),
        loaded: items.reduce((sum, item) => sum + item.loaded, 0),
        failed: items.filter((item) => item.state === 'failed').length,
        done: items.filter((item) => item.state === 'done').length,
    }
})
const title = computed(() => {
    if (activeUploads.value > 0) {
        return `Uploading ${activeUploads.value} file${activeUploads.value === 1 ? '' : 's'}`
    }

    if (totals.value.failed > 0) {
        return `${totals.value.failed} upload${totals.value.failed === 1 ? '' : 's'} failed`
    }

    return `${totals.value.done} upload${totals.value.done === 1 ? '' : 's'} finished`
})
const percent = computed(() => totals.value.size === 0 ? 100 : Math.round(totals.value.loaded / totals.value.size
    * 100))
</script>

<template>
    <aside v-if="uploadItems.length > 0" class="uploads card" :class="{ collapsed }">
        <header>
            <Upload class="icon" />
            <strong>{{ title }}</strong>
            <span v-if="activeUploads > 0" class="muted">{{ percent }}%</span>
            <button
                class="btn ghost icon-only" :aria-label="collapsed ? 'Expand' : 'Collapse'"
                @click="collapsed = ! collapsed"
            >
                <ChevronUp v-if="collapsed" class="icon" />
                <ChevronDown v-else class="icon" />
            </button>
            <button
                v-if="activeUploads === 0" class="btn ghost icon-only" aria-label="Close"
                @click="clearFinishedUploads"
            >
                <X class="icon" />
            </button>
        </header>
        <div class="bar"><span :style="{ width: `${percent}%` }" /></div>
        <ul v-if="! collapsed" class="scroll">
            <li v-for="item in uploadItems" :key="item.id" :class="item.state">
                <LoaderCircle v-if="item.state === 'uploading' || item.state === 'queued'" class="icon-sm spin" />
                <CircleCheck v-else-if="item.state === 'done'" class="icon-sm ok" />
                <CircleAlert v-else class="icon-sm bad" />
                <span class="name" :title="item.key">{{ item.key }}</span>
                <span class="size muted">
                    {{ item.state === 'failed' ? item.error : item.state === 'cancelled' ? 'cancelled'
                        : formatSize(item.size) }}
                </span>
                <button
                    v-if="item.state === 'failed'" class="btn ghost icon-only small" aria-label="Retry"
                    @click="retryUpload(item)"
                >
                    <RotateCw class="icon-sm" />
                </button>
                <button
                    v-else-if="item.state === 'uploading' || item.state === 'queued'" class="btn ghost icon-only small"
                    aria-label="Cancel" @click="cancelUpload(item)"
                >
                    <X class="icon-sm" />
                </button>
            </li>
        </ul>
    </aside>
</template>

<style scoped>
.uploads {
    position: fixed;
    right: 16px;
    bottom: 16px;
    z-index: 45;
    width: min(380px, calc(100vw - 24px));
    box-shadow: var(--shadow-lg);
    overflow: hidden;
}

header {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 8px 8px 14px;
    font-size: 13px;
}

header strong {
    flex: 1;
    font-weight: 600;
}

.bar {
    height: 3px;
    background: var(--subtle);
}

.bar span {
    display: block;
    height: 100%;
    background: var(--accent);
    transition: width 0.2s;
}

ul {
    max-height: 260px;
    margin: 0;
    padding: 6px 0;
    list-style: none;
}

li {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 32px;
    padding: 0 8px 0 14px;
    font-size: 12.5px;
}

.name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.size {
    max-width: 45%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

li.failed .size {
    color: var(--error-text);
}

.small {
    width: 26px;
    height: 26px;
}

.ok {
    color: var(--success);
}

.bad {
    color: var(--error);
}

.spin {
    color: var(--accent);
    animation: spin 1s linear infinite;
}

@keyframes spin {
    to {
        transform: rotate(360deg);
    }
}

@media (max-width: 640px) {
    .uploads {
        right: 12px;
        bottom: calc(70px + env(safe-area-inset-bottom));
    }
}
</style>
