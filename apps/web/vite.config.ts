import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const API_DEV_TARGET = 'http://localhost:3001';

export default defineConfig({
    plugins: [react()],
    server: {
        port: 5173,
        proxy: {
            '/api': API_DEV_TARGET,
        },
    },
});
