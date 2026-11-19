"""Copy the Quaternius fighter parts (CC0) into assets/ and shrink their textures.

Usage: python tools/import-characters.py <Universal Base Characters folder> <Modular Character Outfits folder>
Only base-colour maps are kept (normal / roughness / ORM maps cost a lot of memory for little gain at fight distance).
"""
import shutil
import sys
from pathlib import Path

from PIL import Image

base, outfits = (Path(a) for a in sys.argv[1:3])
base = base / 'Universal Base Characters[Standard]' if (base / 'Universal Base Characters[Standard]').exists() else base
outfits = outfits / 'Modular Character Outfits - Fantasy[Standard]' if (outfits / 'Modular Character Outfits - Fantasy[Standard]').exists() else outfits
repo = Path(__file__).resolve().parent.parent
models = repo / 'assets/models/characters'
textures = repo / 'assets/textures/characters/base'

copies = {
    models / 'base': [base / f'Base Characters/Unity/Superhero_{g}_FullBody.fbx' for g in ('Male', 'Female')],
    models / 'hair': [base / f'Hairstyles/Rigged to Head Bone/FBX (Unity)/Hair_{h}.fbx'
                      for h in ('Buzzed', 'BuzzedFemale', 'SimpleParted', 'Long', 'Buns', 'Beard')],
    models / 'outfits': [outfits / f'Exports/FBX (Unity)/Modular Parts/{g}_{o}_{p}.fbx'
                         for g in ('Male', 'Female') for o in ('Peasant', 'Ranger') for p in ('Body', 'Legs')]
                        + [outfits / f'Exports/FBX (Unity)/Modular Parts/{f}.fbx' for f in (
                            'Male_Peasant_Feet', 'Male_Ranger_Feet_Boots', 'Female_Peasant_Feet', 'Female_Ranger_Feet')],
}
for folder, files in copies.items():
    folder.mkdir(parents=True, exist_ok=True)
    for f in files:
        shutil.copyfile(f, folder / f.name)

# name in the game: (source file, longest side in pixels)
maps = {
    'Male_Light': (base / 'Base Characters/Textures/T_Superhero_Male_Ligh.png', 1024),
    'Male_Dark': (base / 'Base Characters/Textures/T_Superhero_Male_Dark.png', 1024),
    'Female_Light': (base / 'Base Characters/Textures/T_Superhero_Female_Light_BaseColor.png', 1024),
    'Female_Dark': (base / 'Base Characters/Textures/T_Superhero_Female_Dark_BaseColor.png', 1024),
    'Eyes': (base / 'Base Characters/Textures/T_Eye_Brown.png', 256),
    'Hair_1': (base / 'Hairstyles/Textures/T_Hair_1_BaseColor.png', 512),
    'Peasant': (outfits / 'Textures/Peasant/T_Peasant_BaseColor.png', 1024),
    'Peasant_2': (outfits / 'Textures/Peasant/T_Peasant_2_BaseColor.png', 1024),
    'Ranger': (outfits / 'Textures/Ranger/T_Ranger_BaseColor.png', 1024),
    'Ranger_3': (outfits / 'Textures/Ranger/T_Ranger_3_BaseColor.png', 1024),
}
textures.mkdir(parents=True, exist_ok=True)
for name, (src, size) in maps.items():
    img = Image.open(src)
    img.thumbnail((size, size), Image.LANCZOS)
    if img.mode == 'RGBA' and img.getextrema()[3][0] < 255:  # real transparency (hair cards): keep PNG
        img.save(textures / f'{name}.png', optimize=True)
    else:
        img.convert('RGB').save(textures / f'{name}.jpg', quality=85, optimize=True)
print('done')
