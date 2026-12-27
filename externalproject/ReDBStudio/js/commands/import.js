import { Command } from './command.js';

import { BlockDisplay, Collection } from '../elements/elements.js';
import { parseStateString } from '../elements/BlockDisplay.js';

const MODEL_LOAD_CONCURRENCY = 12;
const UI_REFRESH_MS = 100;

function nextFrame() {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

class ImportCommand extends Command {
    constructor(editor, name, blocks) {
        super(editor);
        this.name = name;
        this.blocks = blocks;
        this.group = undefined;
        this.groupUUID = undefined;
        this.loaded = 0;
        this.skipped = 0;
    }

    async execute() {
        if (!this.group) {
            const group = new Collection(this.editor);
            group.name = this.name;

            // Group blocks by block state, so each model is loaded only once.
            const entries = [];
            const byState = new Map();
            for (const block of this.blocks) {
                try {
                    let entry = byState.get(block.state);
                    if (!entry) {
                        entry = { blockState: parseStateString(block.state), blocks: [], ok: false };
                        byState.set(block.state, entry);
                        entries.push(entry);
                    }
                    entry.blocks.push(block);
                } catch (error) {
                    this.skipped++;
                }
            }

            // Load one model per unique state, with limited concurrency.
            let lastPaint = performance.now();
            let modelsDone = 0;
            let nextEntry = 0;
            const worker = async () => {
                while (nextEntry < entries.length) {
                    const entry = entries[nextEntry++];
                    const display = new BlockDisplay(this.editor);
                    display._blockState = entry.blockState;
                    try {
                        await display.updateModel(true);
                        entry.blockState = display.blockState;
                        entry.ok = true;
                    } catch (error) {
                        // Block unknown in the local assets (e.g. modded block or removed block)
                        this.skipped += entry.blocks.length;
                    }
                    modelsDone++;
                    if (performance.now() - lastPaint > UI_REFRESH_MS) {
                        lastPaint = performance.now();
                        this.editor.gui.loading.show(`Loading models (${modelsDone}/${entries.length})`);
                        await nextFrame();
                    }
                }
            };
            const workers = [];
            for (let i = 0; i < Math.min(MODEL_LOAD_CONCURRENCY, entries.length); i++) {
                workers.push(worker());
            }
            await Promise.all(workers);

            // Create the displays. Models are cached now, so no network or editor rebuild per block.
            const total = this.blocks.length;
            let placed = 0;
            for (const entry of entries) {
                if (!entry.ok) continue;
                for (const block of entry.blocks) {
                    const display = new BlockDisplay(this.editor);
                    display._blockState = entry.blockState;
                    await display.updateModel(true);
                    display.position.set(block.x, block.y, block.z);
                    group.add(display);
                    this.loaded++;
                    placed++;
                    if (performance.now() - lastPaint > UI_REFRESH_MS) {
                        lastPaint = performance.now();
                        this.editor.gui.loading.show(`Importing ${this.name} (${placed}/${total})`);
                        await nextFrame();
                    }
                }
            }

            group.updateMatrix();
            this.group = group;
            this.groupUUID = group.uuid;
        }

        this.editor.objects.add(this.group);
        return this.group;
    }

    revert() {
        if (this.group && this.group.parent) {
            this.group.parent.remove(this.group);
        }
    }
}

export { ImportCommand };
