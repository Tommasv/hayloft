import { ref, watch } from 'vue'

export type ThemeMode = 'system' | 'light' | 'dark'

const STORAGE_KEY = 'hayloft.theme'
const media = window.matchMedia('(prefers-color-scheme: dark)')
const stored = window.localStorage.getItem(STORAGE_KEY)

export const themeMode = ref<ThemeMode>(stored === 'light' || stored === 'dark' ? stored : 'system')

const apply = () => {
    const dark = themeMode.value === 'dark' || (themeMode.value === 'system' && media.matches)

    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
}

watch(themeMode, (mode) => {
    window.localStorage.setItem(STORAGE_KEY, mode)
    apply()
})

media.addEventListener('change', apply)
apply()

export const cycleTheme = () => {
    const order: ThemeMode[] = ['system', 'light', 'dark']

    themeMode.value = order[(order.indexOf(themeMode.value) + 1) % order.length]
}
