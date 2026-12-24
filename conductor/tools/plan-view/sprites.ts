// The game's own side-panel sprites, on magenta that loadSprites makes transparent.
import statIcons from '../../../server/content/sprites/staticons.png';
import statIcons2 from '../../../server/content/sprites/staticons2.png';
import sideIcons from '../../../server/content/sprites/sideicons.png';
import wornIcons from '../../../server/content/sprites/wornicons.png';

/** Puts the side-panel sprite sheets in CSS variables with their magenta made transparent. */
export function loadSprites() {
    for (const [prop, src] of [
        ['--staticons', statIcons],
        ['--staticons2', statIcons2],
        ['--sideicons', sideIcons],
        ['--wornicons', wornIcons],
    ] as const) {
        const img = new Image();
        img.addEventListener('load', () => {
            const c = document.createElement('canvas');
            c.width = img.naturalWidth;
            c.height = img.naturalHeight;
            const g = c.getContext('2d');
            if (!g) return;
            g.drawImage(img, 0, 0);
            const d = g.getImageData(0, 0, c.width, c.height);
            const p = d.data;
            for (let i = 0; i < p.length; i += 4) if (p[i] === 255 && p[i + 1] === 0 && p[i + 2] === 255) p[i + 3] = 0;
            g.putImageData(d, 0, 0);
            document.documentElement.style.setProperty(prop, `url(${c.toDataURL()})`);
        });
        img.src = src;
    }
}
