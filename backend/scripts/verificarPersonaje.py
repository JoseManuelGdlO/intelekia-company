#!/usr/bin/env python3
"""Sale 0 si base.glb cumple el spec del rig único. Si no, sale 1 y dice por qué."""
import json
import struct
import sys
from pathlib import Path

MAGIC = 0x46546C67
CHUNK_JSON = 0x4E4F534A

def read_glb(path):
    data = Path(path).read_bytes()
    magic, version, length = struct.unpack_from("<III", data, 0)
    if magic != MAGIC or version != 2:
        raise SystemExit(f"{path}: no es un GLB v2")
    off = 12
    while off < length:
        clen, ctype = struct.unpack_from("<II", data, off)
        chunk = data[off + 8 : off + 8 + clen]
        off += 8 + clen
        if ctype == CHUNK_JSON:
            return json.loads(chunk)
    raise SystemExit(f"{path}: sin JSON")

def main():
    path = Path(sys.argv[1] if len(sys.argv) > 1 else "frontend/assets/personajes/base.glb")
    errors = []
    if not path.is_file():
        errors.append(f"no existe {path}")
    else:
        gltf = read_glb(path)
        skins = gltf.get("skins") or []
        if len(skins) != 1:
            errors.append(f"skins={len(skins)}, se espera 1")
        names = [a.get("name") for a in gltf.get("animations") or []]
        for required in ("Sit", "Walk", "Idle"):
            if required not in names:
                errors.append(f"falta el clip {required}; hay {names}")
        nodes = gltf.get("nodes") or []
        arm = next((n for n in nodes if n.get("name") == "Armature"), None)
        mesh = next((n for n in nodes if "mesh" in n), None)
        if not arm or arm.get("scale") != [0.01, 0.01, 0.01]:
            errors.append(f"Armature.scale={None if not arm else arm.get('scale')}")
        scale = None if not mesh else mesh.get("scale")
        if scale != [100, 100, 100]:
            errors.append(f"malla.scale={scale}, se espera [100, 100, 100]")
    assets = path.parent
    for i in range(12):
        png = assets / f"look-{i:02d}.png"
        thumb = assets / f"look-{i:02d}-thumb.png"
        if not png.is_file():
            errors.append(f"falta {png.name}")
        if not thumb.is_file():
            errors.append(f"falta {thumb.name}")
    if errors:
        print("\n".join(errors))
        return 1
    print("base.glb y los 12 looks cumplen")
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
