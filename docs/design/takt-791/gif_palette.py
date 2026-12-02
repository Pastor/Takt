"""Единая палитра с резервом прозрачного индекса для разностных кадров GIF."""
import io
import re
from PIL import Image, ImageDraw


def export_palette(style, sample, source):
    if style == 'gost':
        palette = Image.new('P', (1, 1))
        # Пропускаем один промежуточный серый: индекс 255 свободен, чёрный и
        # белый точны; разностный кадр может сделать неизменный фон прозрачным.
        palette.putpalette([v for n in range(256) if n != 128 for v in (n, n, n)])
        return palette
    sample = Image.open(io.BytesIO(sample)).convert('RGB')
    training = Image.new('RGB', (1260, 991), 'white')
    training.paste(sample, (0, 0))
    draw = ImageDraw.Draw(training)
    colors = sorted(set(re.findall(r'#[0-9a-fA-F]{6}', source)))
    for n, color in enumerate(colors):
        draw.rectangle((n*28, 891, n*28+27, 990), fill=color)
    return training.quantize(colors=255)


def indexed(image, palette):
    frame = image.convert('RGB').quantize(palette=palette, dither=Image.Dither.NONE)
    assert frame.getextrema()[1] < 255, 'Индекс 255 зарезервирован для прозрачности'
    return frame
