"""TelePort Setup Studio — Pure-Python QR Code Matrix Encoder (GF(256) / Reed-Solomon)."""

from typing import Dict, List, Tuple

_QR_EC_L_PARAMS: Dict[int, Tuple[int, int, int, int, int, int]] = {
    # version: (total_data_cw, ec_cw_per_block, g1_blocks, g1_data_cw, g2_blocks, g2_data_cw)
    1: (19, 7, 1, 19, 0, 0),
    2: (34, 10, 1, 34, 0, 0),
    3: (55, 15, 1, 55, 0, 0),
    4: (80, 20, 1, 80, 0, 0),
    5: (108, 26, 1, 108, 0, 0),
    6: (136, 18, 2, 68, 0, 0),
    7: (156, 20, 2, 78, 0, 0),
    8: (194, 24, 2, 97, 0, 0),
    9: (232, 30, 2, 116, 0, 0),
    10: (274, 18, 2, 68, 2, 69),
    11: (324, 20, 4, 81, 0, 0),
    12: (370, 24, 2, 92, 2, 93),
    13: (428, 26, 4, 107, 0, 0),
    14: (461, 30, 3, 115, 1, 116),
}

_QR_ALIGN_CENTERS: Dict[int, List[int]] = {
    1: [],
    2: [6, 18],
    3: [6, 22],
    4: [6, 26],
    5: [6, 30],
    6: [6, 34],
    7: [6, 22, 38],
    8: [6, 24, 42],
    9: [6, 26, 46],
    10: [6, 28, 50],
    11: [6, 30, 54],
    12: [6, 32, 58],
    13: [6, 34, 62],
    14: [6, 26, 46, 66],
}


def _qr_gf_mul(x: int, y: int) -> int:
    z = 0
    for i in range(7, -1, -1):
        z = (z << 1) ^ ((z >> 7) * 0x11D)
        if (y >> i) & 1:
            z ^= x
    return z


def _qr_rs_gen_poly(degree: int) -> List[int]:
    poly = [1]
    root = 1
    for _ in range(degree):
        nxt = [0] * (len(poly) + 1)
        for j, coef in enumerate(poly):
            nxt[j] ^= coef
            nxt[j + 1] ^= _qr_gf_mul(coef, root)
        poly = nxt
        root = _qr_gf_mul(root, 2)
    return poly[1:]  # Drop leading x^degree term (=1)


def _qr_rs_remainder(data: List[int], gen: List[int]) -> List[int]:
    rem = [0] * len(gen)
    for b in data:
        factor = b ^ rem[0]
        rem = rem[1:] + [0]
        for i, g in enumerate(gen):
            rem[i] ^= _qr_gf_mul(g, factor)
    return rem


def encode_qr_matrix(text: str) -> List[List[bool]]:
    """Encodes UTF-8 text into a boolean QR matrix (ECC-L, Byte mode, V1..V14)."""
    payload = text.encode("utf-8")
    n_bytes = len(payload)
    version = 0
    for v in range(1, 15):
        cap_cw = _QR_EC_L_PARAMS[v][0]
        count_bits = 8 if v <= 9 else 16
        needed_bits = 4 + count_bits + n_bytes * 8
        if needed_bits <= cap_cw * 8:
            version = v
            break
    if version == 0:
        raise ValueError(f"QR payload too large ({n_bytes} bytes)")

    total_data_cw, ec_cw, g1_cnt, g1_cw, g2_cnt, g2_cw = _QR_EC_L_PARAMS[version]
    count_bits = 8 if version <= 9 else 16
    bits: List[int] = []

    def _push_bits(val: int, length: int) -> None:
        for shift in range(length - 1, -1, -1):
            bits.append((val >> shift) & 1)

    _push_bits(0b0100, 4)  # Byte mode
    _push_bits(n_bytes, count_bits)
    for b in payload:
        _push_bits(b, 8)
    cap_bits = total_data_cw * 8
    _push_bits(0, min(4, cap_bits - len(bits)))
    while len(bits) % 8 != 0:
        bits.append(0)
    data_cw: List[int] = []
    for i in range(0, len(bits), 8):
        v_byte = 0
        for b in bits[i : i + 8]:
            v_byte = (v_byte << 1) | b
        data_cw.append(v_byte)
    pad_bytes = (0xEC, 0x11)
    pad_i = 0
    while len(data_cw) < total_data_cw:
        data_cw.append(pad_bytes[pad_i & 1])
        pad_i += 1

    gen = _qr_rs_gen_poly(ec_cw)
    blocks_data: List[List[int]] = []
    blocks_ec: List[List[int]] = []
    off = 0
    for cnt, b_len in ((g1_cnt, g1_cw), (g2_cnt, g2_cw)):
        for _ in range(cnt):
            blk = data_cw[off : off + b_len]
            off += b_len
            blocks_data.append(blk)
            blocks_ec.append(_qr_rs_remainder(blk, gen))

    interleaved: List[int] = []
    max_d = max(len(b) for b in blocks_data)
    for i in range(max_d):
        for blk in blocks_data:
            if i < len(blk):
                interleaved.append(blk[i])
    for i in range(ec_cw):
        for ec in blocks_ec:
            interleaved.append(ec[i])

    size = version * 4 + 17
    mat = [[False] * size for _ in range(size)]
    func = [[False] * size for _ in range(size)]

    def _set_func(r: int, c: int, val: bool) -> None:
        mat[r][c] = val
        func[r][c] = True

    def _draw_finder(tr: int, tc: int) -> None:
        for dr in range(-1, 8):
            for dc in range(-1, 8):
                r, c = tr + dr, tc + dc
                if 0 <= r < size and 0 <= c < size:
                    in_outer = 0 <= dr <= 6 and 0 <= dc <= 6
                    on_border = dr in (0, 6) or dc in (0, 6)
                    in_center = 2 <= dr <= 4 and 2 <= dc <= 4
                    _set_func(r, c, in_outer and (on_border or in_center))

    _draw_finder(0, 0)
    _draw_finder(0, size - 7)
    _draw_finder(size - 7, 0)

    for i in range(8, size - 8):
        _set_func(6, i, (i % 2) == 0)
        _set_func(i, 6, (i % 2) == 0)

    centers = _QR_ALIGN_CENTERS[version]
    for r0 in centers:
        for c0 in centers:
            if (
                (r0 == centers[0] and c0 == centers[0])
                or (r0 == centers[0] and c0 == centers[-1])
                or (r0 == centers[-1] and c0 == centers[0])
            ):
                continue
            for dr in range(-2, 3):
                for dc in range(-2, 3):
                    _set_func(r0 + dr, c0 + dc, max(abs(dr), abs(dc)) != 1)

    # Reserve format info & dark module
    for i in range(9):
        if i != 6:
            func[8][i] = True
            func[i][8] = True
    for i in range(8):
        func[8][size - 1 - i] = True
        func[size - 1 - i][8] = True
    _set_func(size - 8, 8, True)

    # Version info for v >= 7 (18-bit Golay)
    if version >= 7:
        v_rem = version
        for _ in range(12):
            v_rem = (v_rem << 1) ^ ((v_rem >> 11) * 0x1F25)
        v_bits = (version << 12) | v_rem
        for i in range(18):
            bit = bool((v_bits >> i) & 1)
            a = size - 11 + (i % 3)
            b = i // 3
            _set_func(a, b, bit)
            _set_func(b, a, bit)

    # Place data bits (zigzag upwards/downwards)
    stream_bits: List[bool] = []
    for cw in interleaved:
        for shift in range(7, -1, -1):
            stream_bits.append(bool((cw >> shift) & 1))
    bit_idx = 0
    col = size - 1
    upward = True
    while col > 0:
        if col == 6:
            col -= 1
        rows_iter = range(size - 1, -1, -1) if upward else range(size)
        for r in rows_iter:
            for dc in (0, -1):
                c = col + dc
                if not func[r][c]:
                    val = stream_bits[bit_idx] if bit_idx < len(stream_bits) else False
                    mat[r][c] = val
                    bit_idx += 1
        col -= 2
        upward = not upward

    def _mask_cond(mid: int, r: int, c: int) -> bool:
        if mid == 0:
            return (r + c) % 2 == 0
        if mid == 1:
            return r % 2 == 0
        if mid == 2:
            return c % 3 == 0
        if mid == 3:
            return (r + c) % 3 == 0
        if mid == 4:
            return ((r // 2) + (c // 3)) % 2 == 0
        if mid == 5:
            return ((r * c) % 2) + ((r * c) % 3) == 0
        if mid == 6:
            return (((r * c) % 2) + ((r * c) % 3)) % 2 == 0
        return (((r + c) % 2) + ((r * c) % 3)) % 2 == 0

    def _apply_format_bits(grid: List[List[bool]], mid: int) -> None:
        # Format info for ECC-L (01) + 3-bit mask_id
        fmt_data = (0b01 << 3) | mid
        f_rem = fmt_data
        for _ in range(10):
            f_rem = (f_rem << 1) ^ ((f_rem >> 9) * 0x537)
        fmt_bits = ((fmt_data << 10) | f_rem) ^ 0x5412
        for i in range(6):
            grid[8][i] = bool((fmt_bits >> (14 - i)) & 1)
        grid[8][7] = bool((fmt_bits >> 8) & 1)
        grid[8][8] = bool((fmt_bits >> 7) & 1)
        grid[7][8] = bool((fmt_bits >> 6) & 1)
        for i in range(6):
            grid[5 - i][8] = bool((fmt_bits >> (5 - i)) & 1)
        for i in range(8):
            grid[8][size - 1 - i] = bool((fmt_bits >> i) & 1)
        for i in range(7):
            grid[size - 1 - i][8] = bool((fmt_bits >> (14 - i)) & 1)

    def _penalty(grid: List[List[bool]]) -> int:
        score = 0
        dark = 0
        for r in range(size):
            run_c = 1
            for c in range(size):
                if grid[r][c]:
                    dark += 1
                if c > 0:
                    if grid[r][c] == grid[r][c - 1]:
                        run_c += 1
                    else:
                        if run_c >= 5:
                            score += 3 + (run_c - 5)
                        run_c = 1
            if run_c >= 5:
                score += 3 + (run_c - 5)
        for c in range(size):
            run_r = 1
            for r in range(1, size):
                if grid[r][c] == grid[r - 1][c]:
                    run_r += 1
                else:
                    if run_r >= 5:
                        score += 3 + (run_r - 5)
                    run_r = 1
            if run_r >= 5:
                score += 3 + (run_r - 5)
        for r in range(size - 1):
            for c in range(size - 1):
                v0 = grid[r][c]
                if v0 == grid[r][c + 1] == grid[r + 1][c] == grid[r + 1][c + 1]:
                    score += 3
        pct = (dark * 100) // (size * size)
        score += (abs(pct - 50) // 5) * 10
        return score

    best_mat: Optional[List[List[bool]]] = None
    best_score = 10**9
    for mid in range(8):
        cand = [
            [
                (not mat[r][c]) if (not func[r][c] and _mask_cond(mid, r, c)) else mat[r][c]
                for c in range(size)
            ]
            for r in range(size)
        ]
        _apply_format_bits(cand, mid)
        sc = _penalty(cand)
        if sc < best_score:
            best_score = sc
            best_mat = cand
    return best_mat if best_mat is not None else mat
