"""TelePort Setup Studio — In-process Ed25519 signature verifier (OpenSSL libcrypto + pure-Python fallback)."""

import base64
import ctypes
import ctypes.util
import hashlib
import threading
from typing import Optional

_LIBCRYPTO_LOCK = threading.Lock()
_LIBCRYPTO_HANDLE: Optional[ctypes.CDLL] = None
_LIBCRYPTO_CHECKED = False


def _get_libcrypto() -> Optional[ctypes.CDLL]:
    """Lazily loads OpenSSL libcrypto for native in-process Ed25519 verification."""
    global _LIBCRYPTO_HANDLE, _LIBCRYPTO_CHECKED
    if _LIBCRYPTO_CHECKED:
        return _LIBCRYPTO_HANDLE
    with _LIBCRYPTO_LOCK:
        if _LIBCRYPTO_CHECKED:
            return _LIBCRYPTO_HANDLE
        candidates = []
        found = ctypes.util.find_library("crypto")
        if found:
            candidates.append(found)
        candidates.extend(["libcrypto.so.3", "libcrypto.so.1.1", "libcrypto.dylib"])
        for name in candidates:
            try:
                lib = ctypes.CDLL(name)
                lib.EVP_PKEY_new_raw_public_key.argtypes = [
                    ctypes.c_int,
                    ctypes.c_void_p,
                    ctypes.c_char_p,
                    ctypes.c_size_t,
                ]
                lib.EVP_PKEY_new_raw_public_key.restype = ctypes.c_void_p
                lib.EVP_PKEY_free.argtypes = [ctypes.c_void_p]
                lib.EVP_PKEY_free.restype = None
                lib.EVP_MD_CTX_new.argtypes = []
                lib.EVP_MD_CTX_new.restype = ctypes.c_void_p
                lib.EVP_MD_CTX_free.argtypes = [ctypes.c_void_p]
                lib.EVP_MD_CTX_free.restype = None
                lib.EVP_DigestVerifyInit.argtypes = [
                    ctypes.c_void_p,
                    ctypes.c_void_p,
                    ctypes.c_void_p,
                    ctypes.c_void_p,
                    ctypes.c_void_p,
                ]
                lib.EVP_DigestVerifyInit.restype = ctypes.c_int
                lib.EVP_DigestVerify.argtypes = [
                    ctypes.c_void_p,
                    ctypes.c_char_p,
                    ctypes.c_size_t,
                    ctypes.c_char_p,
                    ctypes.c_size_t,
                ]
                lib.EVP_DigestVerify.restype = ctypes.c_int
                _LIBCRYPTO_HANDLE = lib
                break
            except Exception:
                continue
        _LIBCRYPTO_CHECKED = True
        return _LIBCRYPTO_HANDLE


# Pure-Python RFC 8032 Ed25519 verification fallback (used only if neither cryptography nor libcrypto is available)
_ED_P = (1 << 255) - 19
_ED_L = (1 << 252) + 27742317777372353535851937790883648493
_ED_D = (-121665 * pow(121666, _ED_P - 2, _ED_P)) % _ED_P
_ED_I = pow(2, (_ED_P - 1) // 4, _ED_P)
_ED_BY = (4 * pow(5, _ED_P - 2, _ED_P)) % _ED_P


def _ed_recover_x(y: int, sign: int) -> Optional[int]:
    if y >= _ED_P:
        return None
    x2 = ((y * y - 1) * pow(_ED_D * y * y + 1, _ED_P - 2, _ED_P)) % _ED_P
    if x2 == 0:
        return None if sign else 0
    x = pow(x2, (_ED_P + 3) // 8, _ED_P)
    if (x * x - x2) % _ED_P != 0:
        x = (x * _ED_I) % _ED_P
    if (x * x - x2) % _ED_P != 0:
        return None
    if (x & 1) != sign:
        x = _ED_P - x
    return x


def _ed_point_decompress(raw: bytes) -> Optional[Tuple[int, int, int, int]]:
    if len(raw) != 32:
        return None
    y = int.from_bytes(raw, "little")
    sign = y >> 255
    y &= (1 << 255) - 1
    x = _ed_recover_x(y, sign)
    if x is None:
        return None
    return (x, y, 1, (x * y) % _ED_P)


def _ed_point_add(
    p1: Tuple[int, int, int, int], p2: Tuple[int, int, int, int]
) -> Tuple[int, int, int, int]:
    x1, y1, z1, t1 = p1
    x2, y2, z2, t2 = p2
    a = ((y1 - x1) * (y2 - x2)) % _ED_P
    b = ((y1 + x1) * (y2 + x2)) % _ED_P
    c = (t1 * 2 * _ED_D * t2) % _ED_P
    d = (z1 * 2 * z2) % _ED_P
    e = (b - a) % _ED_P
    f = (d - c) % _ED_P
    g = (d + c) % _ED_P
    h = (b + a) % _ED_P
    return ((e * f) % _ED_P, (g * h) % _ED_P, (f * g) % _ED_P, (e * h) % _ED_P)


def _ed_point_mul(s: int, pt: Tuple[int, int, int, int]) -> Tuple[int, int, int, int]:
    res = (0, 1, 1, 0)
    addend = pt
    while s > 0:
        if s & 1:
            res = _ed_point_add(res, addend)
        addend = _ed_point_add(addend, addend)
        s >>= 1
    return res


def _ed_point_equal(p1: Tuple[int, int, int, int], p2: Tuple[int, int, int, int]) -> bool:
    return (p1[0] * p2[2] - p2[0] * p1[2]) % _ED_P == 0 and (p1[1] * p2[2] - p2[1] * p1[2]) % _ED_P == 0


_ED_BX = _ed_recover_x(_ED_BY, 0)
_ED_BASE: Tuple[int, int, int, int] = (_ED_BX or 0, _ED_BY, 1, ((_ED_BX or 0) * _ED_BY) % _ED_P)


def _verify_ed25519_pure_python(pub_bytes: bytes, message: bytes, sig_bytes: bytes) -> bool:
    if len(pub_bytes) != 32 or len(sig_bytes) != 64:
        return False
    a_pt = _ed_point_decompress(pub_bytes)
    r_pt = _ed_point_decompress(sig_bytes[:32])
    if a_pt is None or r_pt is None:
        return False
    s = int.from_bytes(sig_bytes[32:], "little")
    if s >= _ED_L:
        return False
    h = hashlib.sha512(sig_bytes[:32] + pub_bytes + message).digest()
    k = int.from_bytes(h, "little") % _ED_L
    lhs = _ed_point_mul(s, _ED_BASE)
    rhs = _ed_point_add(r_pt, _ed_point_mul(k, a_pt))
    return _ed_point_equal(lhs, rhs)


def verify_ed25519_in_process(pub_b64u: str, message: bytes, sig_b64u: str) -> bool:
    """Verifies a raw 32-byte Ed25519 signature strictly in-process (no node subprocess)."""
    try:
        pub_bytes = base64.urlsafe_b64decode(pub_b64u + "=" * (-len(pub_b64u) % 4))
        sig_bytes = base64.urlsafe_b64decode(sig_b64u + "=" * (-len(sig_b64u) % 4))
    except Exception:
        return False
    if len(pub_bytes) != 32 or len(sig_bytes) != 64:
        return False

    try:
        from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey  # type: ignore

        Ed25519PublicKey.from_public_bytes(pub_bytes).verify(sig_bytes, message)
        return True
    except ImportError:
        pass
    except Exception:
        return False

    lib = _get_libcrypto()
    if lib is not None:
        pkey = None
        ctx = None
        try:
            # OpenSSL EVP_PKEY_ED25519 == 1087
            pkey = lib.EVP_PKEY_new_raw_public_key(1087, None, pub_bytes, 32)
            if not pkey:
                return False
            ctx = lib.EVP_MD_CTX_new()
            if not ctx:
                return False
            if lib.EVP_DigestVerifyInit(ctx, None, None, None, pkey) != 1:
                return False
            return lib.EVP_DigestVerify(ctx, sig_bytes, 64, message, len(message)) == 1
        except Exception:
            return False
        finally:
            if ctx:
                lib.EVP_MD_CTX_free(ctx)
            if pkey:
                lib.EVP_PKEY_free(pkey)

    return _verify_ed25519_pure_python(pub_bytes, message, sig_bytes)
