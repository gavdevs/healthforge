"""Render the EAN-13 fixtures the LP3 AVD's fake camera can actually decode.

    python3 ean13_fixture.py 0051500255162 out.png            # 4x4 grid (the one that works)
    python3 ean13_fixture.py 0051500255162 out.png --single    # one centred symbol

Why a grid: the emulator maps the PNG into a 1280x960 sensor frame and crops it
hard around the centre. A symbol drawn across most of the canvas is clipped at
the frame edge and never decodes, however long the scanner is left open. 285 px
of bars (3 px per module, 95 modules) with real quiet zones survives; tiling it
4x4 at 320x240 per tile, alternate tiles rotated 90 degrees, means whichever
crop the preview/analysis stream keeps still contains one intact symbol.

Verify every fixture before use:  zbarimg --raw -q out.png
"""

from PIL import Image, ImageDraw

W, H = 1280, 960

L = ["0001101", "0011001", "0010011", "0111101", "0100011",
     "0110001", "0101111", "0111011", "0110111", "0001011"]
G = ["0100111", "0110011", "0011011", "0100001", "0011101",
     "0111001", "0000101", "0010001", "0001001", "0010111"]
R = ["1110010", "1100110", "1101100", "1000010", "1011100",
     "1001110", "1010000", "1000100", "1001000", "1110100"]
PARITY = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG",
          "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"]


def check_digit(twelve: str) -> str:
    total = sum(int(d) * (3 if i % 2 else 1) for i, d in enumerate(twelve))
    return str((10 - total % 10) % 10)


def modules(ean13: str) -> str:
    assert len(ean13) == 13 and ean13.isdigit(), "need 13 digits"
    assert check_digit(ean13[:12]) == ean13[12], "bad check digit"
    first, left, right = ean13[0], ean13[1:7], ean13[7:]
    parity = PARITY[int(first)]
    left_bits = "".join((L if parity[i] == "L" else G)[int(d)] for i, d in enumerate(left))
    right_bits = "".join(R[int(d)] for d in right)
    return "101" + left_bits + "01010" + right_bits + "101"


def grid(code: str, path: str, scale: int = 3, bar_height: int = 200) -> None:
    bits = modules(code)
    img = Image.new("L", (W, H), 255)
    for i in range(16):
        tile = Image.new("L", (320, 240), 255)
        draw = ImageDraw.Draw(tile)
        x0 = (320 - len(bits) * scale) // 2
        y0 = (240 - bar_height) // 2
        for j, bit in enumerate(bits):
            if bit == "1":
                x = x0 + j * scale
                draw.rectangle([x, y0, x + scale - 1, y0 + bar_height - 1], fill=0)
        if i % 2:
            tile = tile.rotate(90, expand=False, fillcolor=255)
        img.paste(tile, ((i % 4) * 320, (i // 4) * 240))
    img.save(path)
    print(f"{code} -> {path}: 4x4 tiles, {len(bits) * scale}px of bars; zbarimg-verify it")


def single(code: str, path: str, scale: int = 3, bar_height: int = 520) -> None:
    bits = modules(code)
    img = Image.new("L", (W, H), 255)
    draw = ImageDraw.Draw(img)
    x0 = (W - len(bits) * scale) // 2
    y0 = (H - bar_height) // 2
    for i, bit in enumerate(bits):
        if bit == "1":
            x = x0 + i * scale
            draw.rectangle([x, y0, x + scale - 1, y0 + bar_height - 1], fill=0)
    img.save(path)
    print(f"{code} -> {path}: one symbol, {len(bits) * scale}px of bars; zbarimg-verify it")


if __name__ == "__main__":
    import sys

    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    assert len(args) == 2, "usage: ean13_fixture.py <ean13> <out.png> [--single]"
    if "--single" in sys.argv:
        single(args[0], args[1])
    else:
        grid(args[0], args[1])
