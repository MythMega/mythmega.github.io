// vite.config.js
import { cpSync, mkdirSync } from 'node:fs';

function copyMinecraftAssets() {
    return {
        name: 'copy-minecraft-assets',
        configureServer(server) {
            server.middlewares.use((req, res, next) => {
                if (req.url === '/bdstudio') {
                    res.statusCode = 302;
                    res.setHeader('Location', '/bdstudio/');
                    res.end();
                    return;
                }
                next();
            });
        },
        closeBundle() {
            for (const folder of ['blockstates', 'models', 'textures']) {
                mkdirSync(`dist/assets/minecraft/${folder}`, { recursive: true });
                cpSync(`assets/minecraft/${folder}`, `dist/assets/minecraft/${folder}`, { recursive: true });
            }
            cpSync('assets/minecraft/blockstates.json', 'dist/assets/minecraft/blockstates.json');
            cpSync('assets/minecraft/items.json', 'dist/assets/minecraft/items.json');
        }
    };
}

export default {
    // config options
    base: '/bdstudio/',
    build: {
        minify: 'esbuild'
    },
    plugins: [copyMinecraftAssets()]
  }