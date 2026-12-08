import { defineConfig } from 'vitest/config'

export default defineConfig({
    test: {
        include: ['test/e2e/**/*.test.ts'],
        environment: 'node',
        maxWorkers: 1,
        testTimeout: 30000,
    },
})
