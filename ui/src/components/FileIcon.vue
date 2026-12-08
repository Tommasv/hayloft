<script setup lang="ts">
import {
    File, FileArchive, FileAudio, FileCode, FileImage, FileText, FileType, FileVideo, Folder,
} from 'lucide-vue-next'
import { computed } from 'vue'
import { fileKind } from '../format'

const props = defineProps<{
    name: string
    contentType?: string
    folder?: boolean
}>()

const kind = computed(() => props.folder ? 'folder' : fileKind(props.name, props.contentType ?? ''))
const icon = computed(() => ({
    folder: Folder,
    image: FileImage,
    video: FileVideo,
    audio: FileAudio,
    pdf: FileText,
    text: FileText,
    code: FileCode,
    archive: FileArchive,
    font: FileType,
    other: File,
})[kind.value])
</script>

<template>
    <span class="file-icon" :class="kind">
        <component :is="icon" class="icon" />
    </span>
</template>

<style scoped>
.file-icon {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    flex-shrink: 0;
    border-radius: 8px;
    background: var(--subtle);
    color: var(--muted);
}

.folder {
    background: var(--warning-soft);
    color: var(--warning-text);
}

.image {
    background: var(--success-soft);
    color: var(--success-text);
}

.video,
.audio {
    background: var(--accent-soft);
    color: var(--accent-text);
}

.pdf {
    background: var(--error-soft);
    color: var(--error-text);
}

.code,
.text {
    background: var(--info-soft);
    color: var(--info-text);
}
</style>
