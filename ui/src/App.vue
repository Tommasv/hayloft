<script setup lang="ts">
import { Activity, Check, Copy, FolderTree, Monitor, Moon, Plug, Sun } from 'lucide-vue-next'
import { computed, onMounted, onUnmounted, provide, ref } from 'vue'
import { api, copyText, type Info } from './api'
import ToastStack from './components/ToastStack.vue'
import { live, subscribe } from './events'
import { cycleTheme, themeMode } from './theme'

const info = ref<Info | null>(null)
const copied = ref(false)

const refreshInfo = async () => {
    info.value = await api<Info>('/api/info')
}

provide('info', info)
provide('refreshInfo', refreshInfo)

const endpoint = computed(() => info.value?.endpoint ?? '')
const themeLabel = computed(() => ({
    system: 'Theme: system',
    light: 'Theme: light',
    dark: 'Theme: dark',
})[themeMode.value])

const copyEndpoint = async () => {
    await copyText(endpoint.value)
    copied.value = true
    setTimeout(() => {
        copied.value = false
    }, 1500)
}

let unsubscribe = () => {}

onMounted(async () => {
    await refreshInfo()
    unsubscribe = subscribe({
        storage: refreshInfo,
    })
})

onUnmounted(() => unsubscribe())
</script>

<template>
    <header class="topbar">
        <RouterLink to="/" class="brand">
            <img class="logo" src="/favicon.svg" alt="">
            <span class="brand-name">Hayloft</span>
            <span class="brand-tag">local S3</span>
        </RouterLink>
        <nav class="tabs" aria-label="Sections">
            <RouterLink to="/" :class="{ active: $route.name === 'buckets' || $route.name === 'browse' }">
                <FolderTree class="icon" /><span>Browser</span>
            </RouterLink>
            <RouterLink to="/requests" :class="{ active: $route.name === 'requests' }">
                <Activity class="icon" /><span>Requests</span>
            </RouterLink>
            <RouterLink to="/connect" :class="{ active: $route.name === 'connect' }">
                <Plug class="icon" /><span>Connect</span>
            </RouterLink>
        </nav>
        <div class="topbar-right">
            <button v-if="endpoint" class="chip" title="Copy the S3 endpoint" @click="copyEndpoint">
                <span class="chip-label">S3</span>
                <span class="mono">{{ endpoint.replace(/^https?:\/\//, '') }}</span>
                <Check v-if="copied" class="icon-sm ok" />
                <Copy v-else class="icon-sm faint" />
            </button>
            <span class="live" :class="{ on: live }" :title="live ? 'Receiving live updates' : 'Reconnecting…'">
                <span class="dot" /><span class="live-label">{{ live ? 'Live' : 'Offline' }}</span>
            </span>
            <button class="btn ghost icon-only" :title="themeLabel" :aria-label="themeLabel" @click="cycleTheme">
                <Monitor v-if="themeMode === 'system'" class="icon" />
                <Sun v-else-if="themeMode === 'light'" class="icon" />
                <Moon v-else class="icon" />
            </button>
        </div>
    </header>
    <RouterView />
    <ToastStack />
</template>

<style scoped>
.topbar {
    display: flex;
    align-items: center;
    gap: 20px;
    height: 56px;
    padding: 0 14px 0 18px;
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    flex-shrink: 0;
}

.brand {
    display: flex;
    align-items: center;
    gap: 10px;
    color: var(--text);
    text-decoration: none;
}

.brand:hover {
    text-decoration: none;
}

.logo {
    width: 30px;
    height: 30px;
    border-radius: 8px;
    box-shadow: 0 2px 6px rgb(200 101 15 / 0.3);
}

.brand-name {
    font-weight: 700;
    font-size: 15px;
    letter-spacing: -0.01em;
}

.brand-tag {
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--subtle);
    color: var(--muted);
    font-size: 11.5px;
    font-weight: 500;
    white-space: nowrap;
}

.tabs {
    display: flex;
    gap: 2px;
    flex: 1;
    min-width: 0;
}

.tabs a {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    height: 32px;
    padding: 0 12px;
    border-radius: var(--radius-sm);
    color: var(--muted);
    font-size: 13px;
    font-weight: 500;
    text-decoration: none;
    white-space: nowrap;
}

.tabs a:hover {
    background: var(--hover);
    color: var(--text);
}

.tabs a.active {
    background: var(--accent-soft);
    color: var(--accent-text);
}

.topbar-right {
    display: flex;
    align-items: center;
    gap: 8px;
}

.chip {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    height: 30px;
    max-width: 280px;
    padding: 0 10px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--surface-2);
    color: var(--text-2);
    font-size: 12.5px;
}

.chip .mono {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.chip:hover {
    border-color: var(--border-strong);
}

.chip-label {
    font-size: 11px;
    font-weight: 600;
    color: var(--muted);
    letter-spacing: 0.04em;
}

.ok {
    color: var(--success);
}

.live {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 30px;
    padding: 0 10px;
    border-radius: 999px;
    font-size: 12.5px;
    font-weight: 500;
    color: var(--muted);
}

.live .dot {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--faint);
}

.live.on {
    color: var(--success-text);
    background: var(--success-soft);
}

.live.on .dot {
    background: var(--success);
    box-shadow: 0 0 0 0 rgb(48 164 108 / 0.6);
    animation: pulse 2s infinite;
}

@keyframes pulse {
    70% {
        box-shadow: 0 0 0 6px rgb(48 164 108 / 0);
    }

    100% {
        box-shadow: 0 0 0 0 rgb(48 164 108 / 0);
    }
}

@media (max-width: 1000px) {
    .brand-tag,
    .chip {
        display: none;
    }
}

@media (max-width: 640px) {
    .topbar {
        gap: 8px;
        padding: 0 8px 0 12px;
    }

    .tabs {
        position: fixed;
        left: 0;
        right: 0;
        bottom: 0;
        z-index: 40;
        justify-content: space-around;
        padding: 6px 8px max(6px, env(safe-area-inset-bottom));
        background: var(--surface);
        border-top: 1px solid var(--border);
        box-shadow: 0 -4px 16px rgb(0 0 0 / 0.04);
    }

    .tabs a {
        flex: 1;
        flex-direction: column;
        justify-content: center;
        gap: 2px;
        height: 46px;
        font-size: 11px;
    }

    .topbar-right {
        margin-left: auto;
        gap: 2px;
    }

    .live-label {
        display: none;
    }

    .live {
        padding: 0 9px;
    }
}
</style>
