import { defineConfig } from 'vitest/config'

export default defineConfig({
    test: {
        include: ['test/unit/**/*.test.ts', 'test/http/**/*.test.ts'],
        environment: 'node',
        maxWorkers: 2,
        testTimeout: 20000,
    },
})
