import '@fontsource-variable/inter'
import { createApp } from 'vue'
import { createRouter, createWebHistory } from 'vue-router'
import App from './App.vue'
import './style.css'
import './theme'
import BrowserView from './views/BrowserView.vue'
import ConnectView from './views/ConnectView.vue'
import RequestsView from './views/RequestsView.vue'

const router = createRouter({
    history: createWebHistory(),
    routes: [
        {
            path: '/',
            name: 'buckets',
            component: BrowserView,
        },
        {
            path: '/b/:bucket/:path(.*)*',
            name: 'browse',
            component: BrowserView,
        },
        {
            path: '/requests',
            name: 'requests',
            component: RequestsView,
        },
        {
            path: '/connect',
            name: 'connect',
            component: ConnectView,
        },
    ],
})

if (new URL(document.baseURI).username === '') {
    createApp(App).use(router).mount('#app')
} else {
    window.location.replace(window.location.href)
}
