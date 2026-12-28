"""Kart, Gemini ve arayuz arasindaki sunucu.

python backend/server.py          -> Deneyap Kart ile
python backend/server.py --demo   -> kart olmadan, ornek fotograflarla
"""
import argparse
import asyncio
import json
import queue
import threading
import time
from pathlib import Path

import serial
import uvicorn
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

import gemini
from board import DOLU_YUZDE, Kart, KartHatasi, SahteSeri
from recognition import Akis, Zemin, karanlik

AYNI_SN = 12  # sonuctan sonra goruntu bu kadar sn degismezse o goruntu bos zemin sayilir
KOK = Path(__file__).parent.parent
ARAYUZ = ["http://localhost:3000", "http://127.0.0.1:3000"]


class Sistem(threading.Thread):
    """Karti tek is parcaciginda surer; seri porta baska kimse dokunmaz."""

    def __init__(self, demo=False):
        super().__init__(daemon=True)
        self.demo = demo
        self.komutlar = queue.Queue()
        self.dur = threading.Event()
        self.jpeg = None
        self.kare_no = 0
        self.durum = {
            "demo": demo, "bagli": False, "hata": None,
            "asama": "bekliyor",  # bekliyor, ogreniyor, karanlik ya da Akis.asama
            "sinif": None,  # guven yeterliyse karar, degilse None
            "tahmin": None, "guven": 0,
            "ilerleme": 0,  # degerlendirmenin yuzde kaci bitti
            "gemini_hata": None, "gemini_hata_tur": None,  # son hata; tur: limit, anahtar, diger
            "aciklama": "",  # Gemini'nin nesneye verdigi ad
            "yer": None,  # copun goruntudeki yeri: x, y, en, boy (oran)
            "doluluk": {"Cam": None, "Plastik": None},
            "dolu_yuzde": DOLU_YUZDE, "kapak": None, "sayac": {"Cam": 0, "Plastik": 0},
            "olay": None,  # son atma ya da doldu uyarisi: {id, tur: "atildi" | "dolu", sinif}
            "olaylar": [],  # olay listesi: {id, zaman, tur: "iyi" | "kotu" | sinif, metin}
        }

    def yaz(self, **yeni):
        self.durum = {**self.durum, **yeni}  # okuyanlar yarim durum gormesin

    def not_al(self, tur, metin):
        liste = self.durum["olaylar"]
        yeni = {"id": liste[-1]["id"] + 1 if liste else 1, "zaman": time.time(), "tur": tur, "metin": metin}
        self.yaz(olaylar=[*liste, yeni][-40:])

    def olay(self, tur, sinif):
        self.not_al(sinif if tur == "atildi" else "kotu",
                    f"{sinif} atıldı" if tur == "atildi" else f"{sinif} kutusu doldu")
        self.yaz(olay={"id": time.time_ns() // 1_000_000, "tur": tur, "sinif": sinif})

    def run(self):
        while not self.dur.is_set():
            kart = None
            try:
                kart = Kart(SahteSeri(KOK / "samples") if self.demo else None)
                self.calis(kart)
            except KartHatasi as e:
                hata = str(e)
            except (serial.SerialException, OSError):
                hata = "Kartla bağlantı koptu. USB kablosunu kontrol edin."
            finally:
                if kart:
                    kart.kapat()
            if self.dur.is_set():
                return
            if hata != self.durum["hata"]:
                self.not_al("kotu", hata)
            self.yaz(bagli=False, hata=hata, asama="bekliyor", sinif=None, tahmin=None, guven=0, yer=None,
                     aciklama="", ilerleme=0, kapak=None,
                     doluluk={"Cam": None, "Plastik": None})
            self.dur.wait(2)

    def calis(self, kart):
        zemin = Zemin()
        akis = Akis()
        islendi = False   # her fotograf icin kapak bir kez acilir
        dolular = set()   # dolu oldugu bildirilen kutular
        istenen = None    # acilmasi istenen kapak, karttan onay bekliyor
        while not self.komutlar.empty():
            self.komutlar.get()  # kart yokken basilanlar sonradan calismasin
        while not self.dur.is_set():
            onceki = kart.kapak
            kare, jpeg = kart.kare()
            if not self.durum["bagli"]:
                self.not_al("iyi", "Demo başladı" if self.demo else "Kart bağlandı")
            for s, yuzde in kart.doluluk.items():
                if yuzde is None:
                    continue
                if yuzde >= DOLU_YUZDE and s not in dolular:
                    dolular.add(s)
                    self.olay("dolu", s)
                elif yuzde < DOLU_YUZDE - 10 and s in dolular:
                    dolular.remove(s)
                    self.not_al("iyi", f"{s} kutusu boşaltıldı")

            if istenen:
                if kart.kapak == istenen and onceki != istenen:
                    self.durum["sayac"][istenen] += 1
                    self.olay("atildi", istenen)
                istenen = None

            while not self.komutlar.empty():
                komut = self.komutlar.get()
                if komut == "zemin":
                    zemin = Zemin(atla=0)
                    akis = Akis()
                elif komut == "bos":
                    kart.bos_kabul_et()
                    self.not_al("iyi", "Kutuların boş hali öğretildi")
                elif not kart.kapak:
                    kart.kapak_ac(komut)  # elle deneme: cop sayilmaz

            simdi = time.monotonic()
            if karanlik(kare) and not akis.fotograf_var:
                asama, akis = "karanlik", Akis()  # karanlik goruntu zemin olarak da ogrenilmesin
            else:
                bos = zemin.bos_mu(kare)
                if bos is None:
                    asama = "ogreniyor"
                else:
                    akis.isle(kare, jpeg, bos, zemin.yer, simdi,
                              mesgul=bool(kart.kapak or istenen))
                    asama = akis.asama
                    if asama == "ayni" and simdi - akis.ayni_bas > AYNI_SN:
                        zemin, akis = Zemin(atla=0), Akis()
            if asama != "taniyor":
                islendi = False
            k = akis.karar
            sinif = k and k.sinif
            hata, tur = self.durum["gemini_hata"], self.durum["gemini_hata_tur"]
            if not gemini.hazir():
                hata, tur = gemini.ANAHTAR_YOK, "anahtar"
            elif k:
                hata, tur = k.hata, k.hata_tur
            elif hata == gemini.ANAHTAR_YOK:
                hata = tur = None  # anahtar eklendi
            if hata and hata != self.durum["gemini_hata"]:
                self.not_al("kotu", hata)
            if sinif in ("Cam", "Plastik") and not islendi and not kart.kapak:
                kart.kapak_ac(sinif)
                istenen, islendi = sinif, True
            self.jpeg = akis.foto if akis.fotograf_var else jpeg
            self.kare_no += 1
            self.yaz(bagli=True, hata=None, asama=asama, sinif=sinif, tahmin=k and k.tahmin,
                     guven=round(k.guven * 100) if k else 0, aciklama=k.aciklama if k else "",
                     gemini_hata=hata, gemini_hata_tur=tur,
                     yer=akis.yer if akis.fotograf_var else None, ilerleme=round(akis.ilerleme(simdi) * 100),
                     doluluk=kart.doluluk, kapak=kart.kapak)


def uygulama(sistem):
    app = FastAPI()

    @app.middleware("http")
    async def yalniz_arayuz(istek: Request, sonraki):
        # Acik olan baska bir web sitesi kapaklari oynatamasin
        if istek.method == "POST" and istek.headers.get("origin") not in (None, *ARAYUZ):
            return Response(status_code=403)
        return await sonraki(istek)

    app.add_middleware(CORSMiddleware, allow_origins=ARAYUZ, allow_methods=["GET", "POST"])

    @app.get("/durum")
    async def durum():
        """Durum degistikce tarayiciya yollar (server-sent events)."""
        async def akis():
            son, bekleme = None, 0
            while True:
                metin = json.dumps(sistem.durum, ensure_ascii=False)
                if metin != son or bekleme >= 20:
                    yield f"data: {metin}\n\n"
                    son, bekleme = metin, 0
                bekleme += 1
                await asyncio.sleep(0.1)
        return StreamingResponse(akis(), media_type="text/event-stream", headers={"Cache-Control": "no-store"})

    @app.get("/kamera")
    async def kamera():
        async def akis():
            son = -1
            while True:
                if sistem.jpeg and sistem.kare_no != son:
                    son = sistem.kare_no
                    yield b"--kare\r\nContent-Type: image/jpeg\r\n\r\n" + sistem.jpeg + b"\r\n"
                await asyncio.sleep(0.05)
        return StreamingResponse(akis(), media_type="multipart/x-mixed-replace; boundary=kare")


    @app.post("/kapak/{sinif}")
    async def kapak(sinif: str):
        if sinif not in ("Cam", "Plastik"):
            raise HTTPException(404)
        sistem.komutlar.put(sinif)

    @app.post("/zemin")
    async def zemin():
        sistem.komutlar.put("zemin")

    @app.post("/bos")
    async def bos():
        sistem.komutlar.put("bos")

    return app


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--demo", action="store_true", help="kart olmadan dene")
    p.add_argument("--port", type=int, default=8000)
    a = p.parse_args()
    sistem = Sistem(a.demo)
    sistem.start()
    try:
        # Yalnizca bu bilgisayardan erisilir. Acik akislar kapanisi bekletmesin.
        uvicorn.run(uygulama(sistem), host="127.0.0.1", port=a.port,
                    log_level="warning", timeout_graceful_shutdown=1)
    finally:
        sistem.dur.set()
        sistem.join(5)
