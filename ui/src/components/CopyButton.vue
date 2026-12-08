<script setup lang="ts">
import { Check, Copy } from 'lucide-vue-next'
import { ref } from 'vue'
import { copyText } from '../api'

const props = defineProps<{
    value: string
    label?: string
}>()

const copied = ref(false)

const copy = async () => {
    await copyText(props.value)
    copied.value = true
    setTimeout(() => {
        copied.value = false
    }, 1400)
}
</script>

<template>
    <button
        class="btn ghost copy"
        :class="{ 'icon-only': ! label }"
        :title="copied ? 'Copied' : 'Copy'"
        :aria-label="label ?? 'Copy'"
        type="button"
        @click.stop="copy"
    >
        <Check v-if="copied" class="icon-sm ok" />
        <Copy v-else class="icon-sm" />
        <span v-if="label">{{ copied ? 'Copied' : label }}</span>
    </button>
</template>

<style scoped>
.copy {
    height: 28px;
    color: var(--muted);
}

.copy.icon-only {
    width: 28px;
}

.ok {
    color: var(--success);
}
</style>
