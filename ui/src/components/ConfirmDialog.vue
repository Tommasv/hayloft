<script setup lang="ts">
import { ref } from 'vue'
import ModalDialog from './ModalDialog.vue'

const props = defineProps<{
    title: string
    confirmLabel: string
    danger?: boolean
    action: () => Promise<void>
}>()

const emit = defineEmits<{
    close: []
}>()

const busy = ref(false)
const error = ref<string | null>(null)

const confirm = async () => {
    busy.value = true
    error.value = null

    try {
        await props.action()
        emit('close')
    } catch (failure) {
        error.value = failure instanceof Error ? failure.message : String(failure)
    } finally {
        busy.value = false
    }
}
</script>

<template>
    <ModalDialog :title="title" @close="emit('close')">
        <slot />
        <p v-if="error" class="error">{{ error }}</p>
        <template #footer>
            <button class="btn" type="button" @click="emit('close')">Cancel</button>
            <button
                class="btn"
                :class="danger ? 'danger-solid' : 'primary'"
                type="button"
                :disabled="busy"
                data-autofocus
                @click="confirm"
            >
                {{ busy ? 'Working…' : confirmLabel }}
            </button>
        </template>
    </ModalDialog>
</template>

<style scoped>
.error {
    margin: 12px 0 0;
    color: var(--error-text);
}
</style>
