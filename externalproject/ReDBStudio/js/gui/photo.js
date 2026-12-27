import { ModalGUI } from './dialog.js';

class PhotoGUI extends ModalGUI {
    constructor(editor, args) {
        super(editor, args);
        this.domElement.classList.add('commandGUI');
        this.onOpenClose(changedGUI => changedGUI.update());
        this.settings = {
            format: 'png',
            background: 'transparent',
            shape: 'linear',
            direction: 90,
            color1: '#222222',
            color2: '#3d7df0',
        };
        this.update();
    }

    update() {
        this.empty();
        const scope = this;
        const s = scope.settings;
        if (s.format === 'jpeg' && s.background === 'transparent') s.background = 'solid';

        const props = {
            get format() { return s.format },
            set format(v) { s.format = v },
            get background() { return s.background },
            set background(v) { s.background = v },
            get shape() { return s.shape },
            set shape(v) { s.shape = v },
            get direction() { return s.direction },
            set direction(v) { s.direction = v },
            get color1() { return s.color1 },
            set color1(v) { s.color1 = v },
            get color2() { return s.color2 },
            set color2(v) { s.color2 = v },
        };

        scope.add(props, 'format', { 'PNG': 'png', 'JPEG': 'jpeg', 'WEBP': 'webp' })
            .name('Format')
            .onChange(() => scope.update());

        const bgOptions = s.format === 'jpeg'
            ? { 'Solid color': 'solid', 'Gradient': 'gradient' }
            : { 'No background (transparent)': 'transparent', 'Solid color': 'solid', 'Gradient': 'gradient' };
        scope.add(props, 'background', bgOptions)
            .name('Background')
            .onChange(() => scope.update());

        if (s.background !== 'transparent') {
            scope.addColor(props, 'color1').name(s.background === 'solid' ? 'Color' : 'Color 1');
        }
        if (s.background === 'gradient') {
            scope.addColor(props, 'color2').name('Color 2');
            scope.add(props, 'shape', { 'Linear': 'linear', 'Radial': 'radial' }).name('Shape');
            if (s.shape === 'linear') {
                scope.add(props, 'direction', 0, 360, 1).name('Direction (degrees)');
            }
        }
        scope.add({ take: () => scope.takePhoto() }, 'take').name('Take photo');
    }

    async takePhoto() {
        const s = this.settings;
        this.editor.gui.loading.show('Taking photo');
        try {
            await this.editor.capturePhoto({
                format: s.format,
                transparent: s.background === 'transparent',
                gradient: s.background === 'gradient',
                shape: s.shape,
                direction: s.direction,
                color1: s.color1,
                color2: s.color2,
            });
        } catch (error) {
            console.log(error);
            alert("Couldn't take photo!");
        }
        this.editor.gui.loading.hide();
    }
}

export { PhotoGUI };
