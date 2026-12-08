<script setup lang="ts">
import { X } from 'lucide-vue-next'
import { onBeforeUnmount, onMounted } from 'vue'

defineProps<{
    title: string
    wide?: boolean
}>()

const emit = defineEmits<{
    close: []
}>()

const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
        emit('close')
    }
}

onMounted(() => window.addEventListener('keydown', onKey))
onBeforeUnmount(() => window.removeEventListener('keydown', onKey))
</script>

<template>
    <Teleport to="body">
        <div class="backdrop" @mousedown.self="emit('close')">
            <div class="dialog card" :class="{ wide }" role="dialog" aria-modal="true" :aria-label="title">
                <header>
                    <h2>{{ title }}</h2>
                    <button class="btn ghost icon-only" type="button" aria-label="Close" @click="emit('close')">
                        <X class="icon" />
                    </button>
                </header>
                <div class="body">
                    <slot />
                </div>
                <footer v-if="$slots.footer">
                    <slot name="footer" />
                </footer>
            </div>
        </div>
    </Teleport>
</template>

<style scoped>
.backdrop {
    position: fixed;
    inset: 0;
    z-index: 60;
    display: grid;
    place-items: center;
    padding: 24px;
    background: rgb(0 0 0 / 0.38);
    backdrop-filter: blur(2px);
}

.dialog {
    display: flex;
    flex-direction: column;
    width: min(460px, 100%);
    max-height: calc(100dvh - 48px);
    box-shadow: var(--shadow-lg);
}

.dialog.wide {
    width: min(640px, 100%);
}

header,
footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 12px 14px 12px 18px;
}

header {
    border-bottom: 1px solid var(--border);
}

footer {
    justify-content: flex-end;
    padding: 12px 18px;
    border-top: 1px solid var(--border);
}

h2 {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
}

.body {
    flex: 1;
    min-height: 0;
    padding: 18px;
    overflow-y: auto;
    font-size: 13.5px;
    color: var(--text-2);
}

@media (max-width: 640px) {
    .backdrop {
        place-items: end stretch;
        padding: 0;
    }

    .dialog,
    .dialog.wide {
        width: 100%;
        max-height: 92dvh;
        border-radius: 16px 16px 0 0;
    }

    footer {
        padding-bottom: max(12px, env(safe-area-inset-bottom));
    }

    footer :deep(.btn) {
        flex: 1;
        height: 38px;
    }
}
</style>
