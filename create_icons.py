from PIL import Image, ImageDraw
import os

os.makedirs('icons', exist_ok=True)

def make_icon(size):
    img = Image.new('RGBA', (size, size), (0,0,0,0))
    d = ImageDraw.Draw(img)
    r = max(2, size//8)
    d.rounded_rectangle([0,0,size-1,size-1], radius=r, fill=(28,28,30,255))
    pad = size*0.22
    left, right = pad, size-pad
    top, bot = pad*0.85, size-pad*0.7
    mid = (left+right)/2
    notch = size*0.18
    d.polygon([(left,top),(right,top),(right,bot),(mid,bot-notch),(left,bot)], fill=(37,99,235,255))
    img.save(f'icons/icon{size}.png')
    print(f'icon{size}.png done')

for s in [16,48,128]:
    make_icon(s)
