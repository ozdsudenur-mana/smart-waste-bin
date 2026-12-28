"use client";

import { useEffect, useState } from "react";

export const SUNUCU = "http://127.0.0.1:8000";

export type Sinif = "Cam" | "Plastik";
export type Olay = { id: number; tur: "atildi" | "dolu"; sinif: Sinif };
export type Kayit = { id: number; zaman: number; tur: "iyi" | "kotu" | Sinif; metin: string };
export type Durum = {
  demo: boolean;
  bagli: boolean;
  hata: string | null;
  asama: "bekliyor" | "ogreniyor" | "karanlik" | "bos" | "cekiyor" | "bakiyor" | "taniyor" | "ayni";
  sinif: string | null;
  tahmin: string | null;
  guven: number;
  /** Gemini'nin son hatası; yeni bir fotoğraf değerlendirilince silinir */
  gemini_hata: string | null;
  gemini_hata_tur: "limit" | "anahtar" | "diger" | null;
  aciklama: string;
  /** Çekimin ya da değerlendirmenin yüzde kaçı bitti */
  ilerleme: number;
  /** Çöpün görüntüdeki yeri: x, y, en, boy (0-1) */
  yer: [number, number, number, number] | null;
  doluluk: Record<Sinif, number | null>;
  dolu_yuzde: number;
  kapak: Sinif | null;
  sayac: Record<Sinif, number>;
  olay: Olay | null;
  olaylar: Kayit[];
};

export function komut(yol: string) {
  // Sunucu kapandıysa bunu zaten bağlantı uyarısı gösterir
  fetch(`${SUNUCU}/${yol}`, { method: "POST" }).catch(() => {});
}

/** Sunucunun durumunu canlı izler. Sunucuya ulaşılamıyorsa durum null olur. */
export function useSistem() {
  const [durum, setDurum] = useState<Durum | null>(null);
  const [koptu, setKoptu] = useState(false);

  useEffect(() => {
    const kaynak = new EventSource(`${SUNUCU}/durum`);
    kaynak.onmessage = (e) => {
      const yeni: Durum = JSON.parse(e.data);
      // Sayfa açılınca eski atma yeniden oynatılmasın
      if (yeni.olay && Date.now() - yeni.olay.id > 8000) yeni.olay = null;
      setDurum(yeni);
      setKoptu(false);
    };
    kaynak.onerror = () => {
      setDurum(null);
      setKoptu(true); // tarayıcı kendisi yeniden bağlanır
    };
    return () => kaynak.close();
  }, []);

  return { durum, koptu };
}
