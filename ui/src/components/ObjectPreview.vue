<script setup lang="ts">
import { FileQuestion } from 'lucide-vue-next'
import { computed, ref, watch } from 'vue'
import { downloadUrl } from '../api'
import { fileKind, formatSize, isPreviewableText } from '../format'

const props = defineProps<{
    bucket: string
    objectKey: string
    contentType: string
    size: number
    etag: string
}>()

const previewLimit = 192 * 1024
const kind = computed(() => fileKind(props.objectKey, props.contentType))
const url = computed(() => `${downloadUrl(props.bucket, props.objectKey, true)}&v=${encodeURIComponent(props.etag)}`)
const text = ref<string | null>(null)
const truncated = ref(false)
const failed = ref(false)

const load = async () => {
    text.value = null
    failed.value = false

    if (! isPreviewableText(kind.value) || props.size === 0) {
        text.value = props.size === 0 ? '' : null

        return
    }

    try {
        const response = await fetch(url.value, {
            headers: {
                Range: `bytes=0-${previewLimit - 1}`,
            },
        })
        let body = await response.text()
        truncated.value = props.size > previewLimit

        if (! truncated.value && (props.contentType.includes('json') || props.objectKey.endsWith('.json'))) {
            try {
                body = JSON.stringify(JSON.parse(body), null, 2)
            } catch {
                // Not valid JSON; show it as it is.
            }
        }

        text.value = body
    } catch {
        failed.value = true
    }
}

watch(() => [props.bucket, props.objectKey, props.etag], load, {
    immediate: true,
})
</script>

<template>
    <div class="preview" :class="kind">
        <img v-if="kind === 'image'" :src="url" :alt="objectKey" @error="failed = true">
        <video v-else-if="kind === 'video'" :src="url" controls preload="metadata" />
        <audio v-else-if="kind === 'audio'" :src="url" controls preload="metadata" />
        <iframe v-else-if="kind === 'pdf'" :src="url" title="PDF preview" />
        <template v-else-if="text !== null">
            <pre class="text">{{ text === '' ? '(empty file)' : text }}</pre>
            <p v-if="truncated" class="note">Showing the first {{ formatSize(previewLimit) }}.</p>
        </template>
        <div v-else class="none">
            <FileQuestion class="icon" />
            <span>{{ failed ? 'The preview could not be loaded.' : 'No preview for this file type.' }}</span>
        </div>
    </div>
</template>

<style scoped>
.preview {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface-2);
    overflow: hidden;
}

.preview.image {
    align-items: center;
    justify-content: center;
    min-height: 140px;
    padding: 12px;
    background-color: var(--surface-2);
    background-image:
        linear-gradient(45deg, var(--subtle) 25%, transparent 25%),
        linear-gradient(-45deg, var(--subtle) 25%, transparent 25%),
        linear-gradient(45deg, transparent 75%, var(--subtle) 75%),
        linear-gradient(-45deg, transparent 75%, var(--subtle) 75%);
    background-size: 16px 16px;
    background-position: 0 0, 0 8px, 8px -8px, -8px 0;
}

img {
    max-width: 100%;
    max-height: 320px;
    object-fit: contain;
    border-radius: 4px;
}

video {
    width: 100%;
    max-height: 320px;
    background: #000;
}

audio {
    width: 100%;
    padding: 16px;
}

iframe {
    width: 100%;
    height: 380px;
    border: 0;
    background: #fff;
}

.text {
    margin: 0;
    max-height: 340px;
    padding: 12px 14px;
    overflow: auto;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font-size: 12px;
    line-height: 1.55;
    color: var(--text-2);
}

.note {
    margin: 0;
    padding: 6px 14px;
    border-top: 1px solid var(--border);
    color: var(--muted);
    font-size: 12px;
}

.none {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 28px 16px;
    color: var(--muted);
    font-size: 13px;
}
</style>
