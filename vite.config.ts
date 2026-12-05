import { fileURLToPath, URL } from 'node:url'

import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
//import vueDevTools from 'vite-plugin-vue-devtools'

// https://vite.dev/config/
export default defineConfig({
	publicDir: false,
	plugins: [
		vue(),
		//vueDevTools(),
	],
	server: {
		port: 3000,
		// public/img, public/video and public/3d link to Fallout Suite's output folders; a watch holds them open on Windows,
		// and the parser then can't swap a folder in place (Access denied).
		watch: {
			ignored: ['**/public/img/**', '**/public/video/**', '**/public/3d/**'],
		},
		proxy: {
			'/api': {
				target: 'http://localhost:8000',
				changeOrigin: true,
				rewrite: (path) => path.replace(/^\/api/, '')
			}
		},
	},
	resolve: {
		alias: {
			'@': fileURLToPath(new URL('./src', import.meta.url)),
			'~bootstrap': fileURLToPath(new URL('./node_modules/bootstrap', import.meta.url)),
		},
	},
	css: {
		preprocessorOptions: {
			scss: {
				quietDeps: true,
			},
		},
	},
	build: {
		sourcemap: false,
		ssrManifest: true
	}
})
