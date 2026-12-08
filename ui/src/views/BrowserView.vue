<script setup lang="ts">
import {
    ArrowLeft, ChevronRight, Database, Eraser, FolderPlus, FolderUp, Globe, Lock, MoreHorizontal, RefreshCw,
    Search, Trash2, Upload, X,
} from 'lucide-vue-next'
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
    api, bucketPath, downloadUrl, send, type Bucket, type Listing, type ObjectSummary,
} from '../api'
import BucketSidebar from '../components/BucketSidebar.vue'
import ConfirmDialog from '../components/ConfirmDialog.vue'
import FileIcon from '../components/FileIcon.vue'
import ObjectDetail from '../components/ObjectDetail.vue'
import PromptDialog from '../components/PromptDialog.vue'
import UploadPanel from '../components/UploadPanel.vue'
import { mutatingOperations, subscribe } from '../events'
import { baseName, fileKind, formatSize, relativeTime, typeLabel } from '../format'
import { notify, notifyError } from '../toasts'
import { enqueueUploads, filesFromDrop, onUploadFinished } from '../uploads'

const route = useRoute()
const router = useRouter()

const buckets = ref<Bucket[]>([])
const bucketsLoaded = ref(false)
const listing = ref<Listing | null>(null)
const loadingMore = ref(false)
const listError = ref<string | null>(null)
const searchTerm = ref('')
const searchResults = ref<ObjectSummary[] | null>(null)
const searchTruncated = ref(false)
const selectedKeys = ref<Set<string>>(new Set())
const selectedFolders = ref<Set<string>>(new Set())
const dragging = ref(false)
const menuOpen = ref(false)
const dialog = ref<'folder' | 'empty' | 'delete-bucket' | 'delete-selection' | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
const folderInput = ref<HTMLInputElement | null>(null)
const now = ref(Date.now())

const bucketName = computed(() => typeof route.params.bucket === 'string' ? route.params.bucket : null)
const pathSegments = computed(() => {
    const value = route.params.path

    return (Array.isArray(value) ? value : value ? [value] : []).filter((segment) => segment !== '')
})
const prefix = computed(() => pathSegments.value.length === 0 ? '' : `${pathSegments.value.join('/')}/`)
const openKey = computed(() => typeof route.query.object === 'string' ? route.query.object : null)
const bucket = computed(() => buckets.value.find((item) => item.name === bucketName.value) ?? null)
const selectionCount = computed(() => selectedKeys.value.size + selectedFolders.value.size)
const visibleObjects = computed(() => (searchResults.value ?? listing.value?.objects ?? [])
    .filter((object) => object.key !== prefix.value))
const visibleFolders = computed(() => searchResults.value === null ? listing.value?.folders ?? [] : [])
const allSelected = computed(() => {
    const total = visibleObjects.value.length + visibleFolders.value.length

    return total > 0 && selectionCount.value === total
})

const loadBuckets = async () => {
    buckets.value = await api<Bucket[]>('/api/buckets')
    bucketsLoaded.value = true

    if (bucketName.value === null && buckets.value.length > 0 && window.matchMedia('(min-width: 861px)').matches) {
        await router.replace({
            name: 'browse',
            params: {
                bucket: buckets.value[0].name,
                path: [],
            },
        })
    }
}

const loadListing = async (append = false) => {
    if (bucketName.value === null) {
        listing.value = null

        return
    }

    const params = new URLSearchParams({
        prefix: prefix.value,
    })

    if (append && listing.value?.nextCursor) {
        params.set('cursor', listing.value.nextCursor)
    }

    try {
        const page = await api<Listing>(`${bucketPath(bucketName.value)}/objects?${params}`)
        listError.value = null

        if (append && listing.value !== null) {
            listing.value = {
                ...page,
                folders: [...listing.value.folders, ...page.folders],
                objects: [...listing.value.objects, ...page.objects],
            }
        } else {
            listing.value = page
        }
    } catch (error) {
        listing.value = null
        listError.value = error instanceof Error ? error.message : String(error)
    }
}

const runSearch = async () => {
    const term = searchTerm.value.trim()

    if (term === '' || bucketName.value === null) {
        searchResults.value = null

        return
    }

    const result = await api<{
        objects: ObjectSummary[]
        truncated: boolean
    }>(`${bucketPath(bucketName.value)}/search?${new URLSearchParams({
        q: term,
        prefix: prefix.value,
    })}`)
    searchResults.value = result.objects
    searchTruncated.value = result.truncated
}

let searchTimer: ReturnType<typeof setTimeout> | undefined

watch(searchTerm, () => {
    clearTimeout(searchTimer)
    searchTimer = setTimeout(() => void runSearch().catch(notifyError), 220)
})

const clearSelection = () => {
    selectedKeys.value = new Set()
    selectedFolders.value = new Set()
}

watch([bucketName, prefix], () => {
    clearSelection()
    searchTerm.value = ''
    searchResults.value = null
    menuOpen.value = false
    void loadListing()
}, {
    immediate: true,
})

let refreshTimer: ReturnType<typeof setTimeout> | undefined

const scheduleRefresh = () => {
    clearTimeout(refreshTimer)
    refreshTimer = setTimeout(() => {
        void loadBuckets()
        void loadListing()

        if (searchResults.value !== null) {
            void runSearch()
        }
    }, 250)
}

const stopEvents = subscribe({
    request: (entry) => {
        if (mutatingOperations.has(entry.operation) && entry.status < 300) {
            scheduleRefresh()
        }
    },
    storage: scheduleRefresh,
})
const stopUploads = onUploadFinished(scheduleRefresh)
const clock = setInterval(() => {
    now.value = Date.now()
}, 30000)

onMounted(() => void loadBuckets())
onUnmounted(() => {
    stopEvents()
    stopUploads()
    clearInterval(clock)
})

const go = (segments: string[]) => router.push({
    name: 'browse',
    params: {
        bucket: bucketName.value as string,
        path: segments,
    },
})

const openFolder = (folder: string) => go(folder.slice(0, -1).split('/'))

const openObject = (key: string) => router.push({
    query: {
        object: key,
    },
})

const closeObject = () => router.push({
    query: {},
})

const toggleKey = (key: string) => {
    const next = new Set(selectedKeys.value)

    if (next.has(key)) {
        next.delete(key)
    } else {
        next.add(key)
    }

    selectedKeys.value = next
}

const toggleFolder = (folder: string) => {
    const next = new Set(selectedFolders.value)

    if (next.has(folder)) {
        next.delete(folder)
    } else {
        next.add(folder)
    }

    selectedFolders.value = next
}

const toggleAll = () => {
    if (allSelected.value) {
        clearSelection()

        return
    }

    selectedKeys.value = new Set(visibleObjects.value.map((object) => object.key))
    selectedFolders.value = new Set(visibleFolders.value)
}

const startUpload = (files: Array<{
    path: string
    file: File
}>) => {
    if (bucketName.value === null || files.length === 0) {
        return
    }

    enqueueUploads(bucketName.value, files.map((entry) => ({
        key: prefix.value + entry.path,
        file: entry.file,
    })))
}

const onFilesPicked = (event: Event) => {
    const input = event.target as HTMLInputElement
    startUpload([...(input.files ?? [])].map((file) => ({
        path: (file as File & {
            webkitRelativePath?: string
        }).webkitRelativePath || file.name,
        file,
    })))
    input.value = ''
}

let dragDepth = 0

const onDragEnter = (event: DragEvent) => {
    if (bucketName.value === null || ! event.dataTransfer?.types.includes('Files')) {
        return
    }

    dragDepth++
    dragging.value = true
}

const onDragLeave = () => {
    dragDepth = Math.max(0, dragDepth - 1)

    if (dragDepth === 0) {
        dragging.value = false
    }
}

const onDrop = async (event: DragEvent) => {
    dragDepth = 0
    dragging.value = false

    if (event.dataTransfer === null) {
        return
    }

    startUpload(await filesFromDrop(event.dataTransfer))
}

const createFolder = async (name: string) => {
    const clean = name.replace(/^\/+|\/+$/g, '')
    await send(`${bucketPath(bucketName.value as string)}/folders`, 'POST', {
        prefix: `${prefix.value}${clean}/`,
    })
    await go([...pathSegments.value, ...clean.split('/')])
}

const setPublic = async (value: boolean) => {
    menuOpen.value = false

    try {
        await send(bucketPath(bucketName.value as string), 'PATCH', {
            public: value,
        })
        await loadBuckets()
        notify(value ? 'Anyone can read objects in this bucket now.' : 'The bucket is private again.')
    } catch (error) {
        notifyError(error)
    }
}

const emptyBucket = async () => {
    const result = await send<{
        objects: number
    }>(`${bucketPath(bucketName.value as string)}/empty`, 'POST')
    notify(`Deleted ${result.objects.toLocaleString()} objects.`)
    await closeObject()
    scheduleRefresh()
}

const deleteBucket = async () => {
    const name = bucketName.value as string
    await send(bucketPath(name), 'DELETE')
    notify(`Deleted the bucket ${name}.`)
    await loadBuckets()
    await router.push({
        name: 'buckets',
    })
}

const deleteSelection = async () => {
    const result = await send<{
        deleted: number
    }>(`${bucketPath(bucketName.value as string)}/delete`, 'POST', {
        keys: [...selectedKeys.value],
        prefixes: [...selectedFolders.value],
    })
    notify(`Deleted ${result.deleted.toLocaleString()} object${result.deleted === 1 ? '' : 's'}.`)

    if (openKey.value !== null && (selectedKeys.value.has(openKey.value)
        || [...selectedFolders.value].some((folder) => openKey.value?.startsWith(folder)))) {
        await closeObject()
    }

    clearSelection()
    scheduleRefresh()
}

const relativeName = (key: string) => searchResults.value === null ? baseName(key) : key.slice(prefix.value.length)

const thumbnail = (object: ObjectSummary) => fileKind(object.key, object.contentType) === 'image' && object.size > 0
    && object.size < 15 * 1024 * 1024
    ? `${downloadUrl(bucketName.value as string, object.key, true)}&v=${encodeURIComponent(object.etag)}`
    : null

const closeMenu = (event: MouseEvent) => {
    if (! (event.target as HTMLElement).closest('.menu-wrap')) {
        menuOpen.value = false
    }
}

onMounted(() => document.addEventListener('click', closeMenu))
onUnmounted(() => document.removeEventListener('click', closeMenu))
</script>

<template>
    <div class="page browser" :class="{ 'has-bucket': bucketName !== null, 'has-detail': openKey !== null }">
        <BucketSidebar :buckets="buckets" :selected="bucketName" :loaded="bucketsLoaded" @changed="loadBuckets" />

        <main
            v-if="bucketName !== null"
            class="panel"
            @dragenter.prevent="onDragEnter"
            @dragover.prevent
            @dragleave="onDragLeave"
            @drop.prevent="onDrop"
        >
            <div class="panel-head">
                <div class="crumbs">
                    <RouterLink
                        class="btn ghost icon-only mobile-back"
                        :to="{ name: 'buckets' }"
                        aria-label="All buckets"
                    >
                        <ArrowLeft class="icon" />
                    </RouterLink>
                    <nav aria-label="Folder path" class="breadcrumbs">
                        <button class="crumb root" @click="go([])">
                            <Database class="icon-sm" />{{ bucketName }}
                        </button>
                        <template v-for="(segment, index) in pathSegments" :key="index">
                            <ChevronRight class="icon-sm sep" />
                            <button
                                class="crumb" :class="{ current: index === pathSegments.length - 1 }"
                                @click="go(pathSegments.slice(0, index + 1))"
                            >
                                {{ segment }}
                            </button>
                        </template>
                    </nav>
                    <span v-if="bucket?.public" class="badge success"><Globe class="icon-sm" />Public</span>
                </div>
                <div v-if="bucket" class="stats muted">
                    {{ bucket.objects.toLocaleString() }} {{ bucket.objects === 1 ? 'object' : 'objects' }}
                    · {{ formatSize(bucket.size) }}
                    <template v-if="bucket.uploads > 0"> · {{ bucket.uploads }} unfinished uploads</template>
                </div>
            </div>

            <div v-if="selectionCount > 0" class="toolbar selection">
                <button class="btn ghost icon-only" aria-label="Clear the selection" @click="clearSelection">
                    <X class="icon" />
                </button>
                <strong>{{ selectionCount }} selected</strong>
                <span class="spacer" />
                <button class="btn danger" @click="dialog = 'delete-selection'">
                    <Trash2 class="icon" />Delete
                </button>
            </div>
            <div v-else-if="! listError" class="toolbar">
                <label class="input-search search">
                    <Search class="icon-sm" />
                    <input
                        v-model="searchTerm" type="search" :placeholder="prefix ? `Search in ${prefix}` : 'Search keys'"
                        aria-label="Search keys"
                    >
                </label>
                <span class="spacer" />
                <button class="btn primary" @click="fileInput?.click()">
                    <Upload class="icon" /><span class="label">Upload</span>
                </button>
                <button class="btn" title="Upload a folder" @click="folderInput?.click()">
                    <FolderUp class="icon" /><span class="label">Folder</span>
                </button>
                <button class="btn icon-only" title="New folder" aria-label="New folder" @click="dialog = 'folder'">
                    <FolderPlus class="icon" />
                </button>
                <div class="menu-wrap">
                    <button
                        class="btn icon-only" aria-label="Bucket actions" :aria-expanded="menuOpen"
                        @click="menuOpen = ! menuOpen"
                    >
                        <MoreHorizontal class="icon" />
                    </button>
                    <div v-if="menuOpen" class="menu card" role="menu">
                        <button role="menuitem" @click="scheduleRefresh(); menuOpen = false">
                            <RefreshCw class="icon-sm" />Refresh
                        </button>
                        <button v-if="bucket?.public" role="menuitem" @click="setPublic(false)">
                            <Lock class="icon-sm" />Make private
                        </button>
                        <button v-else role="menuitem" @click="setPublic(true)">
                            <Globe class="icon-sm" />Make public
                        </button>
                        <hr>
                        <button role="menuitem" class="danger" @click="dialog = 'empty'; menuOpen = false">
                            <Eraser class="icon-sm" />Empty bucket
                        </button>
                        <button role="menuitem" class="danger" @click="dialog = 'delete-bucket'; menuOpen = false">
                            <Trash2 class="icon-sm" />Delete bucket
                        </button>
                    </div>
                </div>
                <input ref="fileInput" type="file" multiple hidden @change="onFilesPicked">
                <input ref="folderInput" type="file" webkitdirectory hidden @change="onFilesPicked">
            </div>

            <div class="list scroll">
                <div v-if="listError" class="empty-state">
                    <span class="empty-icon"><Database class="icon" /></span>
                    <h3>{{ listError }}</h3>
                    <p><RouterLink :to="{ name: 'buckets' }">Back to the buckets</RouterLink></p>
                </div>
                <table v-else-if="visibleObjects.length > 0 || visibleFolders.length > 0" class="objects">
                    <thead>
                        <tr>
                            <th class="check">
                                <input
                                    type="checkbox"
                                    :checked="allSelected"
                                    aria-label="Select all"
                                    @change="toggleAll"
                                >
                            </th>
                            <th>Name</th>
                            <th class="size">Size</th>
                            <th class="type">Type</th>
                            <th class="modified">Modified</th>
                        </tr>
                    </thead>
                    <tbody>
                        <tr
                            v-for="folder in visibleFolders" :key="folder" class="row folder"
                            :class="{ selected: selectedFolders.has(folder) }" @click="openFolder(folder)"
                        >
                            <td class="check" @click.stop>
                                <input
                                    type="checkbox"
                                    :checked="selectedFolders.has(folder)"
                                    :aria-label="`Select ${folder}`"
                                    @change="toggleFolder(folder)"
                                >
                            </td>
                            <td class="name-col">
                                <div class="name-cell">
                                    <FileIcon :name="folder" folder />
                                    <span class="name">{{ baseName(folder) }}</span>
                                </div>
                            </td>
                            <td class="size muted">—</td>
                            <td class="type muted">Folder</td>
                            <td class="modified muted" />
                        </tr>
                        <tr
                            v-for="object in visibleObjects" :key="object.key" class="row"
                            :class="{ selected: selectedKeys.has(object.key), open: object.key === openKey }"
                            @click="openObject(object.key)"
                        >
                            <td class="check" @click.stop>
                                <input
                                    type="checkbox" :checked="selectedKeys.has(object.key)"
                                    :aria-label="`Select ${object.key}`" @change="toggleKey(object.key)"
                                >
                            </td>
                            <td class="name-col">
                                <div class="name-cell">
                                    <img
                                        v-if="thumbnail(object)"
                                        class="thumb"
                                        :src="thumbnail(object) ?? ''"
                                        alt=""
                                        loading="lazy"
                                    >
                                    <FileIcon v-else :name="object.key" :content-type="object.contentType" />
                                    <span class="name-stack">
                                        <span class="name">{{ relativeName(object.key) }}</span>
                                        <span class="mobile-meta muted">
                                            {{ formatSize(object.size) }} · {{ relativeTime(object.lastModified, now) }}
                                        </span>
                                    </span>
                                    <Globe
                                        v-if="object.acl === 'public-read'" class="icon-sm public" aria-label="Public"
                                    />
                                </div>
                            </td>
                            <td class="size">{{ formatSize(object.size) }}</td>
                            <td class="type muted">{{ typeLabel(object.key, object.contentType) }}</td>
                            <td class="modified muted" :title="new Date(object.lastModified).toLocaleString()">
                                {{ relativeTime(object.lastModified, now) }}
                            </td>
                        </tr>
                    </tbody>
                </table>
                <div v-else-if="searchResults !== null" class="empty-state">
                    <span class="empty-icon"><Search class="icon" /></span>
                    <h3>Nothing matches “{{ searchTerm }}”</h3>
                    <p>The search looks for this text anywhere in the keys{{ prefix ? ` under ${prefix}` : '' }}.</p>
                </div>
                <div v-else-if="listing" class="empty-state drop-hint">
                    <span class="empty-icon"><Upload class="icon" /></span>
                    <h3>{{ prefix ? 'This folder is empty' : 'This bucket is empty' }}</h3>
                    <p>Drop files or folders here, use Upload, or write to it from your application.</p>
                </div>
                <div v-if="listing?.nextCursor && searchResults === null" class="more">
                    <button
                        class="btn" :disabled="loadingMore"
                        @click="loadingMore = true; loadListing(true).finally(() => loadingMore = false)"
                    >
                        Load more
                    </button>
                </div>
                <p v-if="searchTruncated && searchResults !== null" class="more muted">
                    Showing the first 500 matches.
                </p>
            </div>

            <div v-if="dragging" class="drop-overlay">
                <div class="drop-box">
                    <Upload class="icon" />
                    <strong>Drop to upload</strong>
                    <span class="mono">{{ bucketName }}/{{ prefix }}</span>
                </div>
            </div>
        </main>

        <main v-else class="panel placeholder">
            <div class="empty-state">
                <span class="empty-icon"><Database class="icon" /></span>
                <h3>{{ bucketsLoaded && buckets.length === 0 ? 'Create your first bucket' : 'Pick a bucket' }}</h3>
                <p>Browse, upload and inspect the files your application stores.</p>
            </div>
        </main>

        <ObjectDetail
            v-if="bucketName !== null && openKey !== null"
            class="detail-panel"
            :bucket="bucketName"
            :object-key="openKey"
            @close="closeObject"
            @deleted="closeObject(); scheduleRefresh()"
        />

        <UploadPanel />

        <PromptDialog
            v-if="dialog === 'folder'"
            title="New folder"
            label="Folder name"
            :prefix="`${bucketName}/${prefix}`"
            placeholder="images"
            hint="Creates an empty folder marker object, like the AWS console does."
            confirm-label="Create folder"
            :action="createFolder"
            @close="dialog = null"
        />
        <ConfirmDialog
            v-if="dialog === 'empty'"
            title="Empty this bucket?"
            confirm-label="Delete all objects"
            danger
            :action="emptyBucket"
            @close="dialog = null"
        >
            <p class="confirm">
                All {{ bucket?.objects.toLocaleString() }} objects and unfinished uploads in
                <strong>{{ bucketName }}</strong> will be deleted. The bucket itself stays. This cannot be undone.
            </p>
        </ConfirmDialog>
        <ConfirmDialog
            v-if="dialog === 'delete-bucket'"
            title="Delete this bucket?"
            confirm-label="Delete bucket"
            danger
            :action="deleteBucket"
            @close="dialog = null"
        >
            <p class="confirm">
                <strong>{{ bucketName }}</strong> and all its {{ bucket?.objects.toLocaleString() }} objects will be
                deleted. Applications that use it will get NoSuchBucket. This cannot be undone.
            </p>
        </ConfirmDialog>
        <ConfirmDialog
            v-if="dialog === 'delete-selection'"
            :title="`Delete ${selectionCount} item${selectionCount === 1 ? '' : 's'}?`"
            confirm-label="Delete"
            danger
            :action="deleteSelection"
            @close="dialog = null"
        >
            <p class="confirm">
                <template v-if="selectedFolders.size > 0">
                    {{ selectedFolders.size }} folder{{ selectedFolders.size === 1 ? '' : 's' }} with everything inside
                    <template v-if="selectedKeys.size > 0"> and </template>
                </template>
                <template v-if="selectedKeys.size > 0">
                    {{ selectedKeys.size }} object{{ selectedKeys.size === 1 ? '' : 's' }}
                </template>
                will be deleted. This cannot be undone.
            </p>
        </ConfirmDialog>
    </div>
</template>

<style scoped>
.browser {
    position: relative;
}

.panel {
    position: relative;
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    background: var(--bg);
}

.panel-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 4px 16px;
    padding: 14px 20px 0;
}

.crumbs {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
}

.breadcrumbs {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 2px;
    min-width: 0;
}

.crumb {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    max-width: 260px;
    padding: 3px 6px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--muted);
    font-size: 15px;
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.crumb:hover {
    background: var(--hover);
    color: var(--text);
}

.crumb.root:only-child,
.crumb.current {
    color: var(--text);
    font-weight: 600;
}

.sep {
    color: var(--faint);
}

.mobile-back {
    display: none;
}

.stats {
    font-size: 12.5px;
}

.toolbar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 12px 20px;
}

.toolbar.selection {
    margin: 12px 20px 0;
    padding: 6px 8px;
    border-radius: var(--radius);
    background: var(--accent-soft);
    color: var(--accent-text);
    font-size: 13px;
}

.toolbar.selection + .list {
    margin-top: 12px;
}

.search {
    flex: 0 1 340px;
    min-width: 0;
}

.spacer {
    flex: 1;
}

.menu-wrap {
    position: relative;
}

.menu {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    z-index: 30;
    display: flex;
    flex-direction: column;
    min-width: 200px;
    padding: 5px;
    box-shadow: var(--shadow-lg);
}

.menu button {
    display: flex;
    align-items: center;
    gap: 9px;
    height: 32px;
    padding: 0 10px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--text-2);
    font-size: 13px;
    text-align: left;
}

.menu button:hover {
    background: var(--hover);
}

.menu button.danger {
    color: var(--error-text);
}

.menu button.danger:hover {
    background: var(--error-soft);
}

.menu hr {
    width: 100%;
    margin: 4px 0;
    border: 0;
    border-top: 1px solid var(--border);
}

.list {
    flex: 1;
    min-height: 0;
    margin: 0 20px 20px;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface);
    box-shadow: var(--shadow-sm);
}

table.objects {
    width: 100%;
    border-collapse: collapse;
    table-layout: fixed;
    font-size: 13.5px;
}

th {
    position: sticky;
    top: 0;
    z-index: 2;
    height: 38px;
    padding: 0 12px;
    background: var(--surface-2);
    border-bottom: 1px solid var(--border);
    color: var(--muted);
    font-size: 12px;
    font-weight: 500;
    text-align: left;
}

td {
    height: 46px;
    padding: 0 12px;
    border-bottom: 1px solid var(--border);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}

tbody tr:last-child td {
    border-bottom: 0;
}

.row {
    cursor: pointer;
}

.row:hover {
    background: var(--hover);
}

.row.selected,
.row.open {
    background: var(--accent-soft);
}

.check {
    width: 44px;
    padding-right: 0;
}

.check input {
    width: 15px;
    height: 15px;
    accent-color: var(--accent);
    cursor: pointer;
}

th.size,
td.size {
    width: 96px;
    text-align: right;
}

.type {
    width: 22%;
}

.modified {
    width: 128px;
}

.name-cell {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
}

.name-stack {
    display: flex;
    flex-direction: column;
    min-width: 0;
}

.name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 500;
    color: var(--text);
}

.mobile-meta {
    display: none;
    font-size: 12px;
}

.thumb {
    width: 30px;
    height: 30px;
    flex-shrink: 0;
    border-radius: 8px;
    object-fit: cover;
    background: var(--subtle);
    border: 1px solid var(--border);
}

.public {
    flex-shrink: 0;
    color: var(--success);
}

.more {
    display: flex;
    justify-content: center;
    padding: 14px;
    margin: 0;
    font-size: 12.5px;
}

.drop-overlay {
    position: absolute;
    inset: 8px;
    z-index: 20;
    display: grid;
    place-items: center;
    border: 2px dashed var(--accent);
    border-radius: 14px;
    background: color-mix(in srgb, var(--accent-soft) 85%, transparent);
    pointer-events: none;
}

.drop-box {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 6px;
    color: var(--accent-text);
}

.drop-box .icon {
    width: 28px;
    height: 28px;
}

.placeholder {
    align-items: center;
    justify-content: center;
}

.detail-panel {
    width: 440px;
    flex-shrink: 0;
    border-left: 1px solid var(--border);
}

.confirm {
    margin: 0;
    overflow-wrap: anywhere;
}

@media (max-width: 1180px) {
    .detail-panel {
        position: fixed;
        top: 56px;
        right: 0;
        bottom: 0;
        z-index: 35;
        width: min(480px, 100vw);
        box-shadow: var(--shadow-lg);
    }
}

@media (max-width: 1000px) {
    .type {
        display: none;
    }
}

@media (max-width: 860px) {
    .browser.has-bucket :deep(.sidebar) {
        display: none;
    }

    .browser:not(.has-bucket) .panel {
        display: none;
    }

    .mobile-back {
        display: inline-flex;
    }

    .panel-head {
        padding: 10px 12px 0;
    }

    .toolbar {
        padding: 10px 12px;
    }

    .toolbar.selection {
        margin: 10px 12px 0;
    }

    .list {
        margin: 0 12px 12px;
    }
}

@media (max-width: 640px) {
    .detail-panel {
        top: 56px;
        bottom: calc(59px + env(safe-area-inset-bottom));
        width: 100vw;
        border-left: 0;
    }

    .toolbar .label {
        display: none;
    }

    .toolbar .btn.primary,
    .toolbar .btn:has(.label) {
        width: 34px;
        padding: 0;
    }

    .search {
        flex: 1 1 auto;
    }

    .stats {
        width: 100%;
        padding-left: 44px;
    }

    .size,
    .modified {
        display: none;
    }

    .mobile-meta {
        display: block;
    }

    td {
        height: 56px;
    }
}
</style>
