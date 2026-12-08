<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
import ModalDialog from './ModalDialog.vue'

const props = defineProps<{
    title: string
    label: string
    confirmLabel: string
    placeholder?: string
    hint?: string
    prefix?: string
    initial?: string
    action: (value: string) => Promise<void>
}>()

const emit = defineEmits<{
    close: []
}>()

const value = ref(props.initial ?? '')
const busy = ref(false)
const error = ref<string | null>(null)
const input = ref<HTMLInputElement | null>(null)

const submit = async () => {
    busy.value = true
    error.value = null

    try {
        await props.action(value.value.trim())
        emit('close')
    } catch (failure) {
        error.value = failure instanceof Error ? failure.message : String(failure)
    } finally {
        busy.value = false
    }
}

onMounted(async () => {
    await nextTick()
    input.value?.focus()
})
</script>

<template>
    <ModalDialog :title="title" @close="emit('close')">
        <form id="prompt-form" @submit.prevent="submit">
            <label class="field">
                <span>{{ label }}</span>
                <span class="input" :class="{ invalid: error }">
                    <span v-if="prefix" class="prefix mono">{{ prefix }}</span>
                    <input
                        ref="input"
                        v-model="value"
                        :placeholder="placeholder"
                        autocomplete="off"
                        autocapitalize="off"
                        spellcheck="false"
                    >
                </span>
            </label>
            <p v-if="error" class="error">{{ error }}</p>
            <p v-else-if="hint" class="hint">{{ hint }}</p>
            <slot />
        </form>
        <template #footer>
            <button class="btn" type="button" @click="emit('close')">Cancel</button>
            <button class="btn primary" type="submit" form="prompt-form" :disabled="busy || value.trim() === ''">
                {{ busy ? 'Working…' : confirmLabel }}
            </button>
        </template>
    </ModalDialog>
</template>

<style scoped>
.field {
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--muted);
}

.input {
    display: flex;
    align-items: center;
    height: 36px;
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    overflow: hidden;
}

.input:focus-within {
    border-color: var(--accent);
    box-shadow: 0 0 0 3px var(--accent-soft);
}

.input.invalid {
    border-color: var(--error);
}

.prefix {
    padding: 0 0 0 10px;
    color: var(--faint);
    white-space: nowrap;
    max-width: 45%;
    overflow: hidden;
    text-overflow: ellipsis;
}

input {
    flex: 1;
    min-width: 0;
    height: 100%;
    padding: 0 10px 0 4px;
    border: none;
    outline: none;
    background: transparent;
    font-size: 14px;
}

.prefix + input {
    padding-left: 0;
}

.input > input:first-child {
    padding-left: 10px;
}

.error,
.hint {
    margin: 8px 0 0;
    font-size: 12.5px;
}

.error {
    color: var(--error-text);
}

.hint {
    color: var(--muted);
}
</style>
