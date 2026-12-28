"""Copun sinifini Gemini'ye sorar. Anahtar backend/.env dosyasindan okunur; yoksa tanima yapilmaz.

Fotograf Google'a gider. Ucretsiz katmanda Google bu icerigi urunlerini gelistirmek icin kullanabilir.
"""
import base64
import json
import time
from pathlib import Path

import requests

AYAR = Path(__file__).parent / ".env"
ADRES = "https://generativelanguage.googleapis.com/v1beta/interactions"
MODEL = "gemini-3.5-flash-lite"  # .env icindeki GEMINI_MODEL bunu degistirir
DIGER = "İkisi de değil"
ISTEK = """Kameraya gösterilen nesne cam mı, plastik mi? Nesnenin çöp ya da atık olması gerekmez; \
her türlü bardak, şişe, tabak, kap, ambalaj, kutu olabilir ve elde tutuluyor olabilir.
Öne çıkan, kameraya en yakın ya da elde tutulan nesneye bak. İnsanı, eli, giysiyi, masayı, zemini ve arka planı yok say. \
Görüntü biraz bulanık olabilir.
Saydam nesnelerde cam ile plastiği et kalınlığına, kenarların parlamasına, kapağa ve biçime bakarak ayır.
Nesne cam ya da plastikten başka bir malzemedense veya gösterilen bir nesne yoksa "İkisi de değil" seç.
guven: kararından ne kadar emin olduğun (0-100). Ayırt edemiyorsan 50'nin altında ver.
aciklama: nesnenin 2-4 kelimelik Türkçe adı."""
SINIFLAR = ["Cam", "Plastik", DIGER]


class GeminiHatasi(Exception):
    """Mesaji arayuzde gosterilir. tur: "limit", "anahtar" ya da "diger" """

    def __init__(self, mesaj, tur="diger"):
        super().__init__(mesaj)
        self.tur = tur


LIMIT = "Gemini API limiti doldu (hata 429)."
ANAHTAR_YOK = "Gemini anahtarı yok. backend/.env dosyasına GEMINI_API_KEY yazın."


_bekle = 0.0  # kota dolunca bu ana kadar yeniden sorulmaz


def ayarlar():
    """Her seferinde okunur: anahtar eklenince sunucuyu yeniden baslatmak gerekmez."""
    if not AYAR.exists():
        return {}
    satirlar = (s.split("=", 1) for s in AYAR.read_text("utf-8-sig").splitlines() if "=" in s and s[0] != "#")
    return {k.strip(): v.strip().strip("\"'") for k, v in satirlar}


def hazir():
    return bool(ayarlar().get("GEMINI_API_KEY"))


def sor(jpeg):
    """(tahmin, guven 0-1, aciklama) dondurur."""
    global _bekle
    if time.monotonic() < _bekle:
        raise GeminiHatasi(LIMIT, "limit")
    ayar = ayarlar()
    if not ayar.get("GEMINI_API_KEY"):
        raise GeminiHatasi(ANAHTAR_YOK, "anahtar")
    govde = {
        "model": ayar.get("GEMINI_MODEL") or MODEL,
        "store": False,
        "input": [{"type": "text", "text": ISTEK},
                  {"type": "image", "data": base64.b64encode(jpeg).decode(), "mime_type": "image/jpeg"}],
        "response_format": {"type": "text", "mime_type": "application/json", "schema": {
            "type": "object",
            "properties": {"aciklama": {"type": "string"},
                           "sinif": {"type": "string", "enum": SINIFLAR},
                           "guven": {"type": "integer"}},
            "required": ["aciklama", "sinif", "guven"]}},
    }
    try:
        for deneme in range(2):
            y = requests.post(ADRES, json=govde, timeout=(4, 10), headers={
                "x-goog-api-key": ayar["GEMINI_API_KEY"], "Api-Revision": "2026-05-20"})
            if y.status_code != 503 or deneme:
                break
            time.sleep(1.5)  # Google tarafinda anlik yogunluk; bir kez daha dene
    except requests.RequestException:
        raise GeminiHatasi("Gemini'ye ulaşılamadı. İnterneti kontrol edin.") from None
    if y.status_code == 429:
        _bekle = time.monotonic() + 60
        raise GeminiHatasi(LIMIT, "limit")
    if y.status_code in (401, 403) or (y.status_code == 400 and "API key" in y.text):
        raise GeminiHatasi("Gemini anahtarı geçersiz. backend/.env dosyasını kontrol edin.", "anahtar")
    if y.status_code == 503:
        raise GeminiHatasi("Gemini şu an yoğun.")
    if not y.ok:
        raise GeminiHatasi(f"Gemini hata verdi (kod {y.status_code}).")
    try:
        metin = "".join(p["text"] for adim in y.json()["steps"] if adim["type"] == "model_output"
                        for p in adim["content"] if p["type"] == "text")
        c = json.loads(metin)
        if c["sinif"] not in SINIFLAR:
            raise ValueError
        return c["sinif"], min(100, max(0, int(c["guven"]))) / 100, str(c["aciklama"])[:60]
    except (KeyError, TypeError, ValueError):
        raise GeminiHatasi("Gemini'nin yanıtı anlaşılamadı.") from None