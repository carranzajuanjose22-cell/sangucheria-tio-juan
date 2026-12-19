import {defineConfig} from 'vite';
import main from './vite.config.js';
export default defineConfig({...main,build:{outDir:'dist-menu',rollupOptions:{input:'menu.html'}}});
