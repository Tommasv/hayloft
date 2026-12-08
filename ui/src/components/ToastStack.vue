<script setup lang="ts">
import { CircleAlert, CircleCheck, Info } from 'lucide-vue-next'
import { toasts } from '../toasts'
</script>

<template>
    <div class="toasts" aria-live="polite">
        <TransitionGroup name="toast">
            <div v-for="toast in toasts" :key="toast.id" class="toast card" :class="toast.kind">
                <CircleCheck v-if="toast.kind === 'success'" class="icon" />
                <CircleAlert v-else-if="toast.kind === 'error'" class="icon" />
                <Info v-else class="icon" />
                <span>{{ toast.message }}</span>
            </div>
        </TransitionGroup>
    </div>
</template>

<style scoped>
.toasts {
    position: fixed;
    left: 50%;
    bottom: 20px;
    z-index: 80;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    width: min(440px, calc(100vw - 24px));
    transform: translateX(-50%);
    pointer-events: none;
}

.toast {
    display: flex;
    align-items: flex-start;
    gap: 10px;
    width: 100%;
    padding: 10px 14px;
    box-shadow: var(--shadow-lg);
    font-size: 13px;
    color: var(--text);
    pointer-events: auto;
}

.toast .icon {
    margin-top: 1px;
}

.toast.success .icon {
    color: var(--success);
}

.toast.error .icon {
    color: var(--error);
}

.toast.info .icon {
    color: var(--info);
}

.toast-enter-active,
.toast-leave-active {
    transition: opacity 0.18s, transform 0.18s;
}

.toast-enter-from,
.toast-leave-to {
    opacity: 0;
    transform: translateY(8px);
}
</style>
