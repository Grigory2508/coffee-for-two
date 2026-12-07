"""Пропорции спрайтов мебели → src/ui/artSizes.ts (чтобы считать ширину и тени без загрузки картинок)."""
import glob, json, os
from PIL import Image
out = {}
for f in sorted(glob.glob('public/art/home-*.webp') + glob.glob('public/art/hall-*.webp') + glob.glob('public/art/decor-*.webp') + glob.glob('public/art/cat-*.webp') + glob.glob('public/art/dog-*.webp') + glob.glob('public/art/gear-*.webp') + glob.glob('public/art/con-*.webp') + glob.glob('public/art/chest-*.webp') + glob.glob('public/art/machine-*.webp') + glob.glob('public/art/fridge-*.webp') + glob.glob('public/art/vitrine-*.webp') + glob.glob('public/art/storage-*.webp') + glob.glob('public/art/ava-*.webp') + glob.glob('public/art/ic-*.webp')) + ['public/art/room-window.webp', 'public/art/room-counter.webp']:
    im = Image.open(f)
    out[os.path.basename(f)[:-5]] = round(im.width / im.height, 3)
src = '// Сгенерировано scripts/art/sizes.py: ширина / высота каждого спрайта квартиры.\nexport const ART_RATIO: Record<string, number> = ' + json.dumps(out, indent=2) + ';\n'
open('src/ui/artSizes.ts', 'w').write(src)
print(len(out))
