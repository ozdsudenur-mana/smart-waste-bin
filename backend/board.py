"""Deneyap Kart ile USB uzerinden konusur (firmware/trash_bin/trash_bin.ino)."""
import random
import time
from pathlib import Path

import cv2
import numpy as np
import serial
from serial.tools import list_ports

HARF = {"Cam": b"C", "Plastik": b"P"}
KAPAK = {0: None, 1: "Cam", 2: "Plastik"}
DOLU_YUZDE = 100  # cop sensore 5 cm yaklasinca (trash_bin.ino icindeki DOLU_CM)


class KartHatasi(Exception):
    """Mesaji arayuzde kullaniciya gosterilir."""


class Kart:
    def __init__(self, seri=None):
        self.seri = seri or self._ac()
        self.doluluk = {"Cam": None, "Plastik": None}  # yuzde; None = sensor okunamadi
        self.kapak = None  # su an acik olan kapak

    @staticmethod
    def _ac():
        portlar = [p.device for p in list_ports.comports() if p.vid == 0x303A]
        if not portlar:
            raise KartHatasi("Deneyap Kart bulunamadı. USB kablosunu bilgisayara takın.")
        try:
            return serial.Serial(portlar[0], 115200, timeout=3, write_timeout=3)
        except serial.SerialException:
            raise KartHatasi(f"{portlar[0]} kullanımda. Deneyap Kart IDE'nin seri monitörünü kapatın.")

    def kare(self):
        """Bir JPEG kare ister; doluluk ve kapak bilgisini de gunceller."""
        hata = "Karttan yanıt gelmiyor. Kartta trash_bin kodu yüklü olmalı."
        for _ in range(3):  # bozuk veya eksik kare gelirse yeniden iste
            self.seri.reset_input_buffer()
            self.seri.write(b"F")
            if not self.seri.read_until(b"JPG").endswith(b"JPG"):
                continue
            bas = self.seri.read(7)
            if len(bas) < 7:
                continue
            boyut = int.from_bytes(bas[:4], "little")
            cam, plastik, kapak = bas[4:]
            if boyut > 1_000_000 or kapak not in KAPAK:
                hata = "Karttaki kod eski. trash_bin kodunu yeniden yükleyin."
                continue
            self.doluluk = {"Cam": None if cam == 255 else cam,
                            "Plastik": None if plastik == 255 else plastik}
            self.kapak = KAPAK[kapak]
            if boyut == 0:
                kod = int.from_bytes(self.seri.read(4), "little")
                hata = f"Kart kameradan görüntü alamadı (hata 0x{kod:x}). Kamera kablosunu kontrol edin."
                continue
            veri = self.seri.read(boyut)
            if len(veri) == boyut:
                kare = cv2.imdecode(np.frombuffer(veri, np.uint8), cv2.IMREAD_COLOR)
                if kare is not None:
                    return kare, veri
        raise KartHatasi(hata)

    def kapak_ac(self, sinif):
        self.seri.write(HARF[sinif])

    def bos_kabul_et(self):
        """Kart, sensorlerin su an olctugu mesafeleri bos kutu sayar ve hatirlar."""
        self.seri.write(b"B")

    def kapat(self):
        try:
            self.seri.write(b"?")  # LED'i kapat
        except serial.SerialException:
            pass  # kart cikarilmis
        self.seri.close()


class SahteSeri:
    """Kart takili degilken deneme icin: trash_bin.ino gibi yanit verir.

    Bos zemin ile ornek cop fotograflarini sirayla gosterir, her copte kutu biraz dolar.
    """

    BOS_SN, COP_SN, ACIK_SN = 4, 9, 4

    def __init__(self, klasor, doluluk=(40, 55), artis=15):
        klasor = Path(klasor)
        self.fotolar = sorted([*klasor.glob("glass_*.jpg"), *klasor.glob("plastic_*.jpg")])
        random.Random(3).shuffle(self.fotolar)
        self.dolu = list(doluluk)
        self.artis = artis
        self.acik, self.acilma, self.tampon, self.bas = 0, 0.0, b"", time.monotonic()

    def _jpeg(self):
        tur, an = divmod(time.monotonic() - self.bas, self.BOS_SN + self.COP_SN)
        kare = np.full((480, 640, 3), 190, np.uint8)
        if an > self.BOS_SN:
            foto = cv2.imread(str(self.fotolar[int(tur) % len(self.fotolar)]))
            kare[:, 80:560] = cv2.resize(foto, (480, 480), interpolation=cv2.INTER_AREA)
        return cv2.imencode(".jpg", kare, [cv2.IMWRITE_JPEG_QUALITY, 80])[1].tobytes()

    def write(self, harf):
        if self.acik and time.monotonic() - self.acilma > self.ACIK_SN:
            self.dolu[self.acik - 1] = min(100, self.dolu[self.acik - 1] + self.artis)
            self.acik = 0
        if harf == b"F":
            time.sleep(0.25)  # gercek kart da saniyede yaklasik 3 kare verir
            j = self._jpeg()
            self.tampon = b"JPG" + len(j).to_bytes(4, "little") + bytes([*self.dolu, self.acik]) + j
        elif harf == b"B":
            self.dolu = [0, 0]
        elif harf in b"CP":
            i = b"CP".index(harf)
            if not self.acik:
                self.acik, self.acilma = i + 1, time.monotonic()

    def read(self, n):
        veri, self.tampon = self.tampon[:n], self.tampon[n:]
        return veri

    def read_until(self, son):
        i = self.tampon.find(son)
        return self.read(i + len(son) if i >= 0 else len(self.tampon))

    def reset_input_buffer(self):
        self.tampon = b""

    def close(self):
        pass
