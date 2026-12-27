import * as THREE from 'three';
import { GUI } from './gui/guiClass.js';

import { Scene } from './scene.js';
import { Controls } from './controls.js';

import {
    ElementsGUI,
    PropertiesGUI,
    TransformsGUI,
    BlockSearchGUI, ItemSearchGUI,
    CommandGUI,
    HelpGUI,
    VersionGUI,
    FileToolsGUI,
    ElementToolsGUI,
    TransformToolsGUI,
    HistoryToolsGUI,
    FlipToolsGUI,
    LoadingGUI,
    MiscGUI,
    VersionToolsGUI,
    ExportToolsGUI,
    PhotoGUI,
} from './gui/gui.js';

import { History } from './history.js';

import {
    AddCommand,
    DeleteCommand,
    GroupCommand,
    UngroupCommand,
    DuplicateCommand,
    ImportCommand,
} from './commands/commands.js';

import { parseStructure } from './structures.js';

import { BlockDisplay, ItemDisplay, TextDisplay, Collection } from './elements/elements.js';
import { assetsPath } from './elements/BlockDisplay.js';
import { compressJSON, decompressJSON } from './utils.js';

let renderer, scene, currentCamera, viewHelper, viewHelperRenderer;

class Editor {
    scene; renderer; control; orbit;
    cameraPersp; cameraOrtho; currentCamera;
    viewHelper;
    objects; currentObject;
    clipboard = [];
    gui = {};
    exportFormat = localStorage.getItem('exportFormat') || '1.20-';

    constructor(domElement) {

        this.domElement = domElement;
        new Scene(this);

        this.objects = new THREE.Group();
        this.objects = new Collection(this);
        this.objects.name = 'Project';

        this.scene.add(this.objects);
        this.currentObject = this.objects;

        this.controls = new Controls(this);
        this.initGUI();
        renderer = this.renderer;
        scene = this.scene;
        currentCamera = this.currentCamera;
        viewHelper = this.viewHelper;
        viewHelperRenderer = this.viewHelperRenderer;

        this.history = new History(this);

        this.render();
    }

    initGUI() {
        const top_tool_strip = document.getElementById('top_tool_strip');
        const left_tool_strip = document.getElementById('left_tool_strip');
        const top_container = document.getElementById('top_container');
        const right_tool_strip = document.getElementById('right_tool_strip');
        const side_container = document.getElementById('side_container');

        
        

        let project = new GUI(this,{ autoPlace: false, title: 'Elements', container: side_container });
        //side_container.appendChild(project.domElement);
        let elementTools = new ElementToolsGUI(this,{autoplace: false, title: '', parent: project});
        let elements = new ElementsGUI(this,{autoplace: false, title: 'Elements', parent: project});
        
        
        
        
        let properties = new PropertiesGUI(this,{ autoPlace: false, title: 'Properties', container: side_container });
        let transforms = new TransformsGUI(this,{ autoPlace: false, title: 'Transforms', container: side_container });
        

        let versionTools = new VersionToolsGUI(this,{autoplace: false, title: '', container: top_tool_strip});
        let fileTools = new FileToolsGUI(this,{autoplace: false, title: '', container: top_tool_strip});
        let historyTools = new HistoryToolsGUI(this,{autoplace: false, title: '', container: top_tool_strip});
        let exportTools = new ExportToolsGUI(this,{autoplace: false, title: '', container: top_tool_strip});

        let blockSearch = new BlockSearchGUI(this,{autoplace: false, title: 'Block search', container: this.domElement});
        let itemSearch = new ItemSearchGUI(this,{autoplace: false, title: 'Item search', container: this.domElement});
        let help = new HelpGUI(this,{ autoPlace: false, title: 'Help', container: this.domElement });

        let command = new CommandGUI(this,{autoplace: false, title: 'Export', container: this.domElement});
        let photo = new PhotoGUI(this,{autoplace: false, title: 'Take photo', container: this.domElement});
        let version = new VersionGUI(this,{autoplace: false, title: 'Welcome to BDStudio!', container: this.domElement});

        let transform = new TransformToolsGUI(this,{autoplace: false, title: '', container: left_tool_strip}, true);
        let misc = new MiscGUI(this, {autoplace: false, title: '', container: top_tool_strip}, false);
        let loading = new LoadingGUI(this).show('BDStudio');

        this.gui = {
            elementTools: elementTools, 
            blockSearch: blockSearch,
            itemSearch: itemSearch,
            elements: elements,
            properties: properties,
            transforms: transforms,
            help: help,
            versionTools: versionTools, 
            fileTools: fileTools, 
            historyTools: historyTools, 
            exportTools: exportTools, 
            misc: misc, 
            command: command, 
            photo: photo,
            version: version,
            transform: transform, 
            loading: loading, 
        }
    }

    render() {
        renderer.render(scene, currentCamera);
        viewHelper.render(viewHelperRenderer);
    }

    get(uuid) {
        return this.objects.getObjectByProperty('uuid', uuid);
    }

    find(key, val = true) {
        return this.objects.getObjectsByProperty(key, val);
    }

    update() {

        this.gui.elements.update();
        this.gui.properties.update();
        this.gui.transforms.update();
        this.gui.command.update();
        this.render();
    }

    async undo() {
        this.gui.loading.show();
        this.control.detach();
        await this.history.undo();
        this.selectNone();
        this.update();
        this.gui.loading.hide();
    }

    async redo() {
        this.gui.loading.show();
        this.control.detach();
        await this.history.redo();
        this.selectNone();
        this.update();
        this.gui.loading.hide();
    }

    new() {
        this.scene.remove(this.objects);
        this.objects = new THREE.Group();
        this.objects = new Collection(this);
        this.objects.name = 'Project';
        this.scene.add(this.objects);
    }

    async add(identifier, type, parent) {
        this.gui.loading.show(`Loading model for ${identifier}`);
        try {
            var command = new AddCommand(this, identifier, type, parent);
            var display = await command.execute();
        } catch (error) {
            alert(`Couldn't load ${identifier}!`);
            this.gui.loading.hide();
            return;
        }

        this.history.push(command);
        this.gui.loading.hide();
        return display;
    }

    group() {
        let objectList = this.find('selected');
        if (objectList.length === 0) return;
        if (objectList.length === 1) { this.ungroup(); return; }
        let command = new GroupCommand(this, objectList);
        this.history.push(command);
        let group = command.execute();
        group.selected = true;
        return group;
    }

    ungroup() {
        let object = this.find('selected')[0];
        if (!object.isCollection) return;
        let command = new UngroupCommand(this, object);
        this.history.push(command);
        return command.execute();
    }

    selectAll(objects) {
        this.selectNone();

        if (!objects) objects = this.objects.children;

        for (let object of objects) {
            if (objects.length > 1) {
                this.controls.shiftDown = true;
                object.selected = true;
                this.controls.shiftDown = false;
            } else {
                object.selected = true;
            }
        }


    }

    selectNone() {
        //this.controls.shiftDown = true;
        for (let object of this.find('selected')) {
            object.selected = false;
        }
        //this.controls.shiftDown = false;
    }

    delete() {
        let objects = this.find('selected');
        if (!objects.length) return;
        this.control.detach();
        let command = new DeleteCommand(this, objects);
        this.history.push(command);
        command.execute();
    }

    async duplicate() {
        this.gui.loading.show('Duplicating');
        let objects = this.find('selected');
        if (!objects.length) {
            this.gui.loading.hide();    
            return
        }
        this.control.detach();
        let command = new DuplicateCommand(this, objects);
        this.history.push(command);
        objects = await command.execute();
        this.selectNone();
        this.selectAll(objects);
        this.gui.loading.hide();
    }

    generate(format = this.exportFormat) {
        let objects = this.find('isDisplay');
        let passengers = [''];
        let counter = 0;
        let commands = [];
        for (let object of objects) {
            const passenger = `${object.toNBT(format)},`;
            // If command is too large, break it up into a new command
            if ((passengers[counter] + passenger).length > 32000) {
                counter++;
                passengers[counter] = '';
            }
            passengers[counter] += `${object.toNBT(format)},`;
        }

        for (let passenger of passengers) {
            passenger = passenger.slice(0, -1);
            const command = `/summon block_display ~-0.5 ~-0.5 ~-0.5 {Passengers:[${passenger}]}`;
            commands.push(command);
        }


        return commands;
    }

    exportMcfunction(format = this.exportFormat) {
        let objects = this.find('isDisplay');
        let passengers = [''];
        let counter = 0;

        for (let object of objects) {
            const passenger = `${object.toNBT(format)},`;
            // If command is too large, break it up into a new command
            if ((passengers[counter] + passenger).length > 32000) {
                counter++;
                passengers[counter] = '';
            }
            passengers[counter] += `${object.toNBT(format)},`;
        }

        let mcfunction = `# ${this.objects.name} created via BDStudio\n# https://eszesbalint.github.io/bdstudio\n\n`;
        for (let [i, passenger] of passengers.entries()) {
            passenger = passenger.slice(0, -1);
            const command = `execute at @s run summon block_display ~ ~ ~ {Passengers:[${passenger}]}`;
            mcfunction += `# Command ${i+1}\n${command}\n\n`
        }

        // Create a programmatic download link
        const elem = window.document.createElement("a");
        elem.href = window.URL.createObjectURL(new Blob([mcfunction]));
        elem.download = `summon_${this.objects.name}.mcfunction`;
        document.body.appendChild(elem);
        elem.click();
        document.body.removeChild(elem);

    }

    applyIsometricCamera() {
        const box = new THREE.Box3().setFromObject(this.objects);
        if (box.isEmpty() || !isFinite(box.min.x + box.max.x + box.min.y + box.max.y + box.min.z + box.max.z)) {
            box.setFromCenterAndSize(new THREE.Vector3(0.5, 0.5, 0.5), new THREE.Vector3(1, 1, 1));
        }
        const center = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());
        const radius = Math.max(size.length() / 2, 0.5);
        const direction = new THREE.Vector3(-1, 1, -1).normalize();
        const camera = this.currentCamera;
        const aspect = (this.domElement.clientWidth || 1) / (this.domElement.clientHeight || 1);
        const margin = 1.05;

        const corners = [];
        for (const x of [box.min.x, box.max.x]) {
            for (const y of [box.min.y, box.max.y]) {
                for (const z of [box.min.z, box.max.z]) {
                    corners.push(new THREE.Vector3(x, y, z).sub(center));
                }
            }
        }

        camera.position.copy(center).addScaledVector(direction, Math.max(radius * 4, 10));
        camera.up.set(0, 1, 0);
        camera.lookAt(center);
        camera.updateMatrixWorld(true);
        const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
        const up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
        let halfWidth = 0.5;
        let halfHeight = 0.5;
        for (const corner of corners) {
            halfWidth = Math.max(halfWidth, Math.abs(corner.dot(right)));
            halfHeight = Math.max(halfHeight, Math.abs(corner.dot(up)));
        }
        halfWidth *= margin;
        halfHeight *= margin;

        let distance;
        if (camera.isOrthographicCamera) {
            // Keep the existing frustum and frame the project with the zoom
            const halfFrustumWidth = (camera.right - camera.left) / 2;
            const halfFrustumHeight = (camera.top - camera.bottom) / 2;
            camera.zoom = Math.min(halfFrustumWidth / halfWidth, halfFrustumHeight / halfHeight);
            camera.updateProjectionMatrix();
            distance = radius * 4 + 10;
        } else {
            const halfFovV = THREE.MathUtils.degToRad(camera.fov) / 2;
            const halfFovH = Math.atan(Math.tan(halfFovV) * aspect);
            const tanV = Math.tan(halfFovV);
            const tanH = Math.tan(halfFovH);
            distance = 1;
            for (const corner of corners) {
                const nearAxis = corner.dot(direction);
                distance = Math.max(
                    distance,
                    nearAxis + Math.abs(corner.dot(right)) / tanH,
                    nearAxis + Math.abs(corner.dot(up)) / tanV
                );
            }
            distance = Math.max(distance * margin, camera.near * 2);
        }

        camera.position.copy(center).addScaledVector(direction, distance);
        camera.lookAt(center);
        this.orbit.target.copy(center);
        this.orbit.update();
        this.render();
    }

    async capturePhoto(options = {}) {
        const {
            format = 'png',
            transparent = false,
            gradient = false,
            shape = 'linear',
            direction = 90,
            color1 = '#222222',
            color2 = '#3d7df0',
        } = options;

        const width = this.renderer.domElement.clientWidth || this.domElement.clientWidth;
        const height = this.renderer.domElement.clientHeight || this.domElement.clientHeight;

        const photoRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });

        // Take the photo with a separate scene: project only, without grid and helpers
        const photoScene = new THREE.Scene();
        const lights = [];
        for (const child of [...this.scene.children]) {
            if (child.isLight) {
                lights.push(child);
                this.scene.remove(child);
                photoScene.add(child);
            }
        }
        this.scene.remove(this.objects);
        photoScene.add(this.objects);
        const hiddenBoxes = [];
        this.objects.traverse(object => {
            if (object.isBoundingBox && object.visible) {
                object.visible = false;
                hiddenBoxes.push(object);
            }
        });

        let out;
        try {
            photoRenderer.setPixelRatio(this.renderer.getPixelRatio());
            photoRenderer.setSize(width, height, false);
            photoRenderer.render(photoScene, this.currentCamera);

            out = document.createElement('canvas');
            out.width = photoRenderer.domElement.width;
            out.height = photoRenderer.domElement.height;
            const context = out.getContext('2d');

            if (!transparent) {
                if (!gradient) {
                    context.fillStyle = color1;
                } else if (shape === 'radial') {
                    const radius = Math.hypot(out.width, out.height) / 2;
                    const grad = context.createRadialGradient(out.width / 2, out.height / 2, 0, out.width / 2, out.height / 2, radius);
                    grad.addColorStop(0, color1);
                    grad.addColorStop(1, color2);
                    context.fillStyle = grad;
                } else {
                    const angle = THREE.MathUtils.degToRad(direction);
                    const dx = Math.cos(angle);
                    const dy = Math.sin(angle);
                    const cx = out.width / 2;
                    const cy = out.height / 2;
                    const half = Math.abs(dx) * out.width / 2 + Math.abs(dy) * out.height / 2;
                    const grad = context.createLinearGradient(cx - dx * half, cy - dy * half, cx + dx * half, cy + dy * half);
                    grad.addColorStop(0, color1);
                    grad.addColorStop(1, color2);
                    context.fillStyle = grad;
                }
                context.fillRect(0, 0, out.width, out.height);
            }
            context.drawImage(photoRenderer.domElement, 0, 0);
        } finally {
            photoRenderer.dispose();
            photoRenderer.forceContextLoss();
            this.scene.remove(this.objects);
            photoScene.remove(this.objects);
            this.scene.add(this.objects);
            for (const light of lights) {
                photoScene.remove(light);
                this.scene.add(light);
            }
            for (const box of hiddenBoxes) {
                box.visible = true;
            }
        }

        const mimes = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp' };
        const extension = format === 'jpeg' ? 'jpg' : format;
        const blob = await new Promise(resolve => out.toBlob(resolve, mimes[format], 0.95));
        if (!blob) throw new Error('Photo export failed');

        const elem = document.createElement('a');
        const url = URL.createObjectURL(blob);
        elem.href = url;
        elem.download = `${this.objects.name}.${extension}`;
        document.body.appendChild(elem);
        elem.click();
        document.body.removeChild(elem);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    async saveBlockDisplaysToFile() {
        let compressed = await compressJSON(this.objectsToJSON([this.objects]))
        // Create a programmatic download link
        const elem = window.document.createElement("a");
        elem.href = window.URL.createObjectURL(new Blob([compressed]));
        elem.download = `${this.objects.name}.bdstudio`;
        document.body.appendChild(elem);
        elem.click();
        document.body.removeChild(elem);


    }

    importStructureFromFile() {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.schem,.litematic,.nbt';
        input.onchange = async (e) => {
            const file = e.target.files[0];
            if (!file) return;
            this.gui.loading.show(`Reading ${file.name}`);
            try {
                const bytes = new Uint8Array(await file.arrayBuffer());
                const structure = await parseStructure(bytes, file.name);
                if (structure.blocks.length === 0) {
                    this.gui.loading.hide();
                    alert(`${file.name} contains no blocks!`);
                    return;
                }
                if (structure.blocks.length > 1000) {
                    const ok = confirm(`${file.name} has ${structure.blocks.length} blocks. Importing this many blocks may lag. Continue?`);
                    if (!ok) {
                        this.gui.loading.hide();
                        return;
                    }
                }
                const name = 'schem_' + file.name.replace(/\.[^.]+$/, '');
                const command = new ImportCommand(this, name, structure.blocks);
                await command.execute();
                this.history.push(command);
                this.selectNone();
                command.group.selected = true;
                this.update();
                this.gui.loading.hide();
                if (command.skipped > 0) {
                    alert(`${command.skipped} block(s) could not be loaded and were skipped.`);
                }
            } catch (error) {
                console.log(error);
                this.gui.loading.hide();
                alert(`Couldn't import ${file.name}!`);
            }
        };
        input.click();
    }

    loadBlockDisplaysFromFile() {
        let scope = this;
        var input = document.createElement('input');
        input.type = 'file';

        input.onchange = e => {

            // getting a hold of the file reference
            var file = e.target.files[0];

            // setting up the reader
            var reader = new FileReader();
            reader.readAsText(file, 'UTF-8');


            // here we tell the reader what to do when it's done reading...
            reader.onload = async readerEvent => {
                var content = readerEvent.target.result; // this is the content!
                try {
                    let json = await decompressJSON(content);
                    scope.gui.loading.show(`Loading ${JSON.parse(json)[0].name}`);
                    let objects = await scope.objectsFromJSON(json);

                    scope.scene.remove(scope.objects);
                    scope.objects = objects[0];
                    scope.scene.add(scope.objects);

                    scope.update()
                    scope.gui.loading.hide();
                } catch (error) {
                    console.log(error);
                    alert('File is not a valid a .bdstudio file!');
                    scope.gui.loading.hide();
                    return;
                }
            }

        }

        input.click();
    }

    objectsToJSON(objects, keepUUID = false) {
        let list = [];
        for (let child of objects) {
            if (child.isBlockDisplay || child.isItemDisplay || child.isTextDisplay || child.isCollection) {
                list.push(child.toDict(keepUUID));
            }
        }
        return JSON.stringify(list);
    }

    async objectsFromJSON(string, keepUUID = false) {
        let scope = this;
        const data = JSON.parse(string);
        let list = [];

        for (let dict of data) {
            let object;
            if (dict.children || dict.isCollection) {
                object = await Collection.fromDict(scope, dict, keepUUID);
            } else if (dict.isBlockDisplay) {
                object = await BlockDisplay.fromDict(scope, dict, keepUUID);
            } else if (dict.isItemDisplay) {
                object = await ItemDisplay.fromDict(scope, dict, keepUUID);
            } else if (dict.isTextDisplay) {
                object = await TextDisplay.fromDict(scope, dict, keepUUID);
            } else {
                object = await BlockDisplay.fromDict(scope, dict, keepUUID);
            }
            list.push(object);
        }


        return list;
    }


}

export { Editor };