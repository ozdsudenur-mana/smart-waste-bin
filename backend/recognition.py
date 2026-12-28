"""Fotografi secer ve Gemini ile degerlendirir."""
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass

import cv2
import numpy as np

import gemini

ESIK = 0.70      # guven bunun altindaysa karar verilmez
CEKIM = 2.0      # nesne gorundukten kac saniye sonra fotograf secilsin (sabit durmasi gerekmez)
SEYREK = 6.0     # ust uste 2 kez cam/plastik cikmazsa sonraki cekim icin beklenen sure (kota bosa gitmesin)
SURE = 1.5       # fotograf en az kac saniye degerlendirilsin (Gemini gec yanit verirse uzar)
SONUC = 4.0      # sonuc kac saniye ekranda kalsin, sonra canli goruntuye donulur
YENI_COP = 0.30  # sonuctan sonra goruntunun bu kadari degisirse hemen yeni nesne sayilir
AYNI_BEKLE = 6.0 # daha az degistiyse (ayni nesne elde sallaniyor) yeniden cekmeden once beklenir
KARANLIK = 25    # ortalama parlaklik bunun altindaysa kamera kapali sayilir
DETAY = 3.0      # goruntu bundan duzse ortada taninacak bir sey yoktur
BOS_FARK = 0.06  # goruntunun bu kadari degismediyse kameranin onu bos sayilir


@dataclass
class Karar:
    sinif: str | None  # guven yeterli degilse None
    tahmin: str | None = None
    guven: float = 0
    aciklama: str = ""
    hata: str | None = None  # Gemini yanit veremediyse nedeni
    hata_tur: str | None = None  # "limit", "anahtar", "diger"


def tani(jpeg):
    try:
        tahmin, guven, aciklama = gemini.sor(jpeg)
    except gemini.GeminiHatasi as e:
        return Karar(None, hata=str(e), hata_tur=e.tur)
    return Karar(tahmin if guven >= ESIK else None, tahmin, guven, aciklama)


def _kucult(kare):
    return cv2.resize(kare, (80, 60), interpolation=cv2.INTER_AREA).astype(np.float32)


def degisim(a, b):
    """Iki kucuk karenin ne kadari farkli (0-1). Genel parlaklik ve renk kaymasi sayilmaz."""
    fark = a - b
    fark -= np.median(fark, axis=(0, 1))
    return float((np.abs(fark).max(axis=2) > 25).mean())


def karanlik(kare):
    return float(kare.mean()) < KARANLIK


def detay(kare):
    """Goruntudeki sekil miktari: duz zemin ve kapali mercek sifira yakindir."""
    k = _kucult(kare)
    return float((k - cv2.GaussianBlur(k, (0, 0), 8)).std())


def netlik(kare):
    return float(cv2.Laplacian(cv2.cvtColor(cv2.resize(kare, (320, 240)), cv2.COLOR_BGR2GRAY), cv2.CV_64F).var())


class Akis:
    """Canli izler; nesne gorununce CEKIM saniye toplar, en net kareyi degerlendirir, sonra canliya doner.

    asama: bos, cekiyor, bakiyor (fotograf degerlendiriliyor), taniyor (sonuc), ayni (sonuctan sonra
    goruntu pek degismedi: ayni nesne hemen ikinci kez degerlendirilmez)
    """

    isci = ThreadPoolExecutor(1)  # tanima surerken kartla konusma durmasin

    def __init__(self):
        self.asama, self.is_ = "bos", None
        self.kareler, self.cekim_bas = [], None  # kareler: (netlik, jpeg, kucuk, yer)
        self.foto = self.yer = self.karar = self.foto_kucuk = None
        self.bas = self.ayni_bas = 0.0
        self.bos_kare = self.bosuna = 0  # bosuna: ust uste cam/plastik cikmayan fotograf

    @property
    def fotograf_var(self):
        return self.asama in ("bakiyor", "taniyor")

    @property
    def cekim_suresi(self):
        return SEYREK if self.bosuna >= 2 else CEKIM

    def ilerleme(self, simdi):
        if self.asama == "cekiyor":
            return min(1.0, (simdi - self.cekim_bas) / self.cekim_suresi)
        return min(0.9, (simdi - self.bas) / SURE) if self.asama == "bakiyor" else 0.0

    def isle(self, kare, jpeg, bos, yer, simdi, mesgul=False):
        """mesgul: kapak acikken sonuc ekranda kalir."""
        if self.asama == "bakiyor":
            if simdi - self.bas >= SURE and self.is_.done():
                self.karar = self.is_.result()
                self.bosuna = 0 if self.karar.sinif in ("Cam", "Plastik") else self.bosuna + 1
                self.asama, self.bas = "taniyor", simdi
            return
        if self.asama == "taniyor":
            if simdi - self.bas < SONUC or mesgul:
                return
            self.karar = self.foto = None
            self.asama, self.ayni_bas = "ayni", simdi

        self.bos_kare = self.bos_kare + 1 if bos or detay(kare) < DETAY else 0
        if self.bos_kare:
            if self.bos_kare >= 2 or self.asama != "cekiyor":  # tek karelik titreme cekimi bozmasin
                self.asama, self.kareler, self.foto_kucuk = "bos", [], None
            return
        k = _kucult(kare)
        if self.foto_kucuk is not None:
            fark = degisim(k, self.foto_kucuk)
            if fark < YENI_COP and (fark <= BOS_FARK or simdi - self.ayni_bas < AYNI_BEKLE):
                return
            self.foto_kucuk = None
        if self.asama != "cekiyor":
            self.asama, self.cekim_bas, self.kareler = "cekiyor", simdi, []
        self.kareler = [*self.kareler, (netlik(kare), jpeg, k, yer)][-5:]  # son ~1,5 saniye
        if simdi - self.cekim_bas >= self.cekim_suresi:
            _, self.foto, self.foto_kucuk, self.yer = max(self.kareler, key=lambda x: x[0])
            self.asama, self.bas = "bakiyor", simdi
            self.is_ = self.isci.submit(tani, self.foto)


class Zemin:
    """Bos goruntuyu ogrenir, sonra kameranin onunde bir sey var mi soyler."""

    def __init__(self, atla=5, ogren=3):  # ilk karelerde pozlama oturmamis olur
        self.atla, self.ogren = atla, ogren
        self.kareler = []
        self.yer = None

    def bos_mu(self, kare):
        """None: ogreniyor, True: bos, False: cop var (yeri self.yer olur)"""
        k = _kucult(kare)
        self.yer = None
        if self.atla > 0:
            self.atla -= 1
            return None
        if len(self.kareler) < self.ogren:
            self.kareler.append(k)
            return None
        fark = k - np.mean(self.kareler, axis=0)
        fark -= np.median(fark, axis=(0, 1))  # genel parlaklik ve renk degisimini yok say
        maske = np.abs(fark).max(axis=2) > 25  # renkli bakilir: parlak yesil, gri tonda zemine karisiyor
        if maske.mean() < BOS_FARK:
            return True
        self.yer = self._sar(maske)
        if self.yer and self.yer[2] * self.yer[3] >= 0.6:
            self.yer = self._daralt(kare, self.yer)
        return False

    @staticmethod
    def _sar(maske):
        """Maskedeki buyuk parcalari saran dikdortgen: x, y, en, boy (oran olarak)."""
        m = cv2.morphologyEx(maske.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
        _, _, parca, _ = cv2.connectedComponentsWithStats(m)
        parca = parca[1:]  # ilki arka plan
        if not len(parca):
            return None
        parca = parca[parca[:, 4] >= parca[:, 4].max() * 0.15]  # kucuk lekeleri at
        x, y = parca[:, 0].min(), parca[:, 1].min()
        x2, y2 = (parca[:, 0] + parca[:, 2]).max(), (parca[:, 1] + parca[:, 3]).max()
        h, w = maske.shape
        return [round(float(v), 3) for v in (x / w, y / h, (x2 - x) / w, (y2 - y) / h)]

    @classmethod
    def _daralt(cls, kare, yer):
        """Zemin de degismisse (orn. demo fotograflari) dikdortgeni cope oturtur (GrabCut)."""
        x, y, x2, y2 = yer[0], yer[1], yer[0] + yer[2], yer[1] + yer[3]
        k = cv2.resize(kare, (160, 120), interpolation=cv2.INTER_AREA)
        k = k[int(y * 120):int(np.ceil(y2 * 120)), int(x * 160):int(np.ceil(x2 * 160))]
        h, w = k.shape[:2]
        if min(h, w) < 20:
            return yer
        maske = np.zeros((h, w), np.uint8)
        kenar_x, kenar_y = max(2, w // 20), max(2, h // 20)
        cv2.setRNGSeed(1)
        cv2.grabCut(k, maske, (kenar_x, kenar_y, w - 2 * kenar_x, h - 2 * kenar_y),
                    np.zeros((1, 65)), np.zeros((1, 65)), 3, cv2.GC_INIT_WITH_RECT)
        cop = (maske & 1).astype(np.uint8)  # 1 ve 3: cop, 0 ve 2: zemin
        cop = cv2.morphologyEx(cop, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8))
        ic = cls._sar(cop) if cop.mean() > 0.03 else None
        if ic is None:
            return yer
        en, boy = x2 - x, y2 - y
        return [round(v, 3) for v in (x + ic[0] * en, y + ic[1] * boy, ic[2] * en, ic[3] * boy)]
