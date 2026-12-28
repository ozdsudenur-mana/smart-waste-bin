"use client";

import dynamic from "next/dynamic";
import { Component } from "react";
import { type Durum, type Sinif, SUNUCU, komut, useSistem } from "./useSystem";

const Park = dynamic(() => import("./Scene"), { ssr: false });
const SINIFLAR: Sinif[] = ["Cam", "Plastik"];
const DIGER = "İkisi de değil"; // Gemini cam ya da plastik görmediğinde
const kutuVar = (ad: string | null): ad is Sinif => ad === "Cam" || ad === "Plastik";

/** 3B çizim açılamazsa (ör. WebGL kapalıysa) panelin geri kalanı çalışmaya devam eder. */
class Koruma extends Component<{ children: React.ReactNode }, { bozuk: boolean }> {
  state = { bozuk: false };
  static getDerivedStateFromError() {
    return { bozuk: true };
  }
  render() {
    return this.state.bozuk
      ? <p className="no-3b">Bu tarayıcı 3B sahneyi açamadı. Kamera ve kutular çalışmaya devam ediyor.</p>
      : this.props.children;
  }
}

type Metin = { baslik: string; not: string; kotu?: boolean };

function anlat(d: Durum | null, koptu: boolean): Metin {
  if (!d) {
    return koptu
      ? { baslik: "Sunucu kapalı", not: "Proje klasöründeki start.ps1 dosyasını çalıştırın.", kotu: true }
      : { baslik: "Merhaba", not: "Sunucuya bağlanıyor." };
  }
  if (!d.bagli) return d.hata ? { baslik: "Kart yok", not: d.hata, kotu: true } : { baslik: "Merhaba", not: "Karta bağlanıyor." };
  const dolular = SINIFLAR.filter((s) => (d.doluluk[s] ?? 0) >= d.dolu_yuzde);
  if (d.gemini_hata_tur === "limit") return { baslik: "Limit hatası", not: "Gemini API limiti doldu (429). Limit açılana kadar çöp tanınmaz.", kotu: true };
  if (d.gemini_hata_tur === "anahtar") return { baslik: "Anahtar hatası", not: d.gemini_hata ?? "", kotu: true };
  if (d.asama === "ogreniyor") return { baslik: "Bir saniye", not: "Kameranın önünü boş tut, zemini öğreniyor." };
  if (d.asama === "bakiyor") return { baslik: "İnceliyor", not: "Fotoğraf çekildi, değerlendiriyor." };
  if (d.asama === "karanlik") return { baslik: "Kamera karanlık", not: "Merceğin önünü aç ya da ortamı aydınlat.", kotu: true };
  if (d.asama === "cekiyor") return { baslik: "Çekiyor", not: "Kameraya tut, en net kareyi seçecek." };
  if (d.asama === "taniyor") {
    if (d.gemini_hata) return { baslik: "Tanınamadı", not: `${d.gemini_hata} Yeniden denenecek.`, kotu: true };
    if (!d.sinif) return { baslik: "Emin değil", not: `${d.tahmin} olabilir. Çöpü çevirip yeniden tut.` };
    if (d.sinif === DIGER) return { baslik: "Başka bir şey", not: `${d.aciklama ? `Gördüğü: ${d.aciklama}. ` : ""}Cam ya da plastik göster.` };
    return { baslik: `Bu ${d.sinif.toLocaleLowerCase("tr")}`, not: `${d.aciklama || `%${d.guven} emin`}, ${d.sinif.toLocaleLowerCase("tr")} kutusuna gidiyor.` };
  }
  if (dolular.length === 2) return { baslik: "Kutular dolu", not: "İki kutuyu da boşalt.", kotu: true };
  if (dolular.length) return { baslik: `${dolular[0]} dolu`, not: "Kutuyu boşalt.", kotu: true };
  return { baslik: "Çöpü göster", not: d.asama === "ayni" ? "Bu çöp bitti, sıradakini göster." : "Kameraya tek tek tut." };
}

function Rozet({ tur, children }: { tur: "iyi" | "kotu" | "bekle"; children: React.ReactNode }) {
  return <li className={`rozet ${tur}`}><b aria-hidden="true">{{ iyi: "✓", kotu: "×", bekle: "–" }[tur]}</b>{children}</li>;
}

/** Harfleri tek tek düşen büyük başlık. */
function Baslik({ metin: { baslik, not, kotu } }: { metin: Metin }) {
  return (
    <div className={`baslik ${kotu ? "kotu" : ""}`} aria-live={kotu ? "assertive" : "polite"}>
      <h2 key={baslik} aria-label={baslik}>
        {baslik.split(" ").map((kelime, k) => (
          <span key={kelime} aria-hidden="true">
            {[...kelime].map((harf, i) => <i key={i} style={{ animationDelay: `${(k * 4 + i) * 28}ms` }}>{harf}</i>)}
          </span>
        ))}
      </h2>
      <p>{not}</p>
    </div>
  );
}

/** Canlı görüntü; çöpün çevresinde Gemini'nin tahmini yazar. */
function Kamera({ durum }: { durum: Durum | null }) {
  const bagli = durum?.bagli ?? false;
  const renk = !durum?.tahmin ? "" : !durum.sinif ? "belirsiz" : kutuVar(durum.sinif) ? durum.sinif.toLowerCase() : "diger";
  const yer = durum?.yer;
  const foto = durum?.asama === "bakiyor" || durum?.asama === "taniyor";
  return (
    <section className={`kamera ${durum?.asama === "taniyor" ? renk : durum?.asama === "bakiyor" ? "tarama" : ""}`} aria-label="Kamera">
      <div className="ekran">
        {/* eslint-disable-next-line @next/next/no-img-element -- canlı yayın, next/image işleyemez */}
        {bagli ? <img src={`${SUNUCU}/kamera`} alt="Kameranın canlı görüntüsü" /> : <p className="ortu">Henüz görüntü yok</p>}
        {yer && durum.tahmin && (
          <div className={`tahmin ${renk}`} style={{ left: `${yer[0] * 100}%`, top: `${yer[1] * 100}%`, width: `${yer[2] * 100}%`, height: `${yer[3] * 100}%` }}>
            <span className={`${yer[1] < 0.14 ? "icte" : ""} ${yer[0] > 0.55 ? "sagda" : ""}`}>
              {durum.tahmin}{durum.sinif ? "" : "?"} %{durum.guven}
            </span>
          </div>
        )}
        {yer && durum.asama === "bakiyor" && (
          <div className="tahmin belirsiz" style={{ left: `${yer[0] * 100}%`, top: `${yer[1] * 100}%`, width: `${yer[2] * 100}%`, height: `${yer[3] * 100}%` }} />
        )}
        {foto && <div className="flas" aria-hidden="true" />}
        <div className="hud"><span className={bagli && !foto ? "canli" : ""}>{!bagli ? "Bekliyor" : foto ? "Fotoğraf" : durum?.demo ? "Canlı (örnek)" : "Canlı"}</span></div>
      </div>
      {(durum?.asama === "bakiyor" || durum?.asama === "cekiyor") && <div className="ilerleme" aria-hidden="true"><i style={{ width: `${durum.ilerleme}%` }} /></div>}
      <p className="karar">
        {!bagli ? "Kamera bekleniyor" : durum?.asama === "bakiyor" ? "Değerlendiriyor" : durum?.asama === "karanlik" ? "Görüntü karanlık" : durum?.asama === "cekiyor" ? "Fotoğraf çekiyor" : durum?.asama === "ayni" ? "Sıradaki çöpü bekliyor" : durum?.asama === "ogreniyor" ? "Zemini öğreniyor" : durum?.asama === "taniyor" && durum.gemini_hata ? (durum.gemini_hata_tur === "limit" ? "API limiti doldu" : "Değerlendirilemedi") : !durum?.tahmin ? "Çöpü bekliyor" : durum.sinif ? `${durum.sinif}, %${durum.guven} emin` : `Emin değil, ${durum.tahmin} olabilir`}
      </p>
    </section>
  );
}

const DILIM = 20; // her dilim %5

/** Yükselen dilimler: renkliler dolu, içi boşlar boş payı gösterir; çizgi doldu uyarısının sınırı. */
function DolulukGostergesi({ yuzde, sinir }: { yuzde: number; sinir: number }) {
  return (
    <div className="gosterge" role="img" aria-label={`%${yuzde} dolu, %${100 - yuzde} boş`}>
      {Array.from({ length: DILIM }, (_, i) => {
        const pay = Math.min(1, Math.max(0, (yuzde / 100) * DILIM - i));
        return (
          <i key={i} className={i >= (sinir / 100) * DILIM ? "yasak" : ""} style={{ height: `${38 + (62 * i) / (DILIM - 1)}%` }}>
            <b style={{ transform: `scaleY(${pay})`, transitionDelay: `${i * 18}ms` }} />
          </i>
        );
      })}
      <span className="sinir" style={{ left: `${sinir}%` }} />
    </div>
  );
}

function KutuBilgisi({ sinif, durum }: { sinif: Sinif; durum: Durum | null }) {
  const yuzde = durum?.doluluk[sinif] ?? null;
  const sinir = durum?.dolu_yuzde ?? 100;
  const dolu = yuzde !== null && yuzde >= sinir;
  return (
    <section className={`kare ${sinif.toLowerCase()} ${dolu ? "dolu" : ""}`} aria-labelledby={`b-${sinif}`}>
      <div className="ust">
        <h2 id={`b-${sinif}`}>{sinif} kutusu</h2>
        <button onClick={() => komut(`kapak/${sinif}`)} disabled={!durum?.bagli || !!durum.kapak}>Kapağı aç</button>
      </div>
      <DolulukGostergesi yuzde={yuzde ?? 0} sinir={sinir} />
      <div className="oran">
        {yuzde !== null && <p className="doluluk">Dolu <b>%{yuzde}</b></p>}
        <p className="not">
          {!durum?.bagli ? "Kart bağlı değil" : yuzde === null ? "Mesafe sensörü okunamıyor" : dolu ? "Boşaltın" : `${durum.sayac[sinif]} parça atıldı`}
        </p>
        {yuzde !== null && <p className="bosluk">Boş <b>%{100 - yuzde}</b></p>}
      </div>
    </section>
  );
}

function Ayarlar({ durum }: { durum: Durum | null }) {
  return (
    <section className="kare ayar" aria-labelledby="b-ayar">
      <h2 id="b-ayar">Ayarlar</h2>
      <div className="dugmeler">
        <button className="sade" onClick={() => komut("zemin")} disabled={!durum?.bagli}>Boş zemini öğret</button>
        <button className="sade" onClick={() => komut("bos")} disabled={!durum?.bagli || !!durum.kapak}>Kutular boş</button>
      </div>
      <p className="not">Gemini nesnenin cam mı plastik mi olduğuna bakıyor. Başka bir şeyse kapak açılmaz.</p>
    </section>
  );
}

function Olasiliklar({ durum }: { durum: Durum }) {
  return (
    <section className="olasiliklar" aria-labelledby="b-olasilik">
      <h2 id="b-olasilik">Gemini ne görüyor?</h2>
      <dl>
        {[...SINIFLAR, DIGER].map((ad) => {
          const v = durum.tahmin === ad ? durum.guven : 0;
          return (
            <div key={ad}>
              <dt>{ad}</dt>
              <dd><span className="kulvar"><i className={kutuVar(ad) ? ad.toLowerCase() : "diger"} style={{ width: `${v}%` }} /></span>%{v}</dd>
            </div>
          );
        })}
      </dl>
      {durum.aciklama && <p>Gördüğü: <b>{durum.aciklama}</b></p>}
      <p className="not">{durum.gemini_hata ?? (durum.asama === "bakiyor" ? "Değerlendirme bitince sonuç burada görünür." : "Kapak, tahmin en az %70 olunca açılır.")}</p>
    </section>
  );
}

const SIMGE = { iyi: "✓", kotu: "!", Cam: "C", Plastik: "P" };
const saat = new Intl.DateTimeFormat("tr", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

function Olaylar({ durum }: { durum: Durum }) {
  return (
    <section className="olaylar" aria-labelledby="b-olay">
      <h2 id="b-olay">Olaylar</h2>
      <ol tabIndex={0} aria-labelledby="b-olay">
        {durum.olaylar.toReversed().map((o) => (
          <li key={o.id} className={o.tur.toLowerCase()}>
            <b aria-hidden="true">{SIMGE[o.tur]}</b><span>{o.metin}</span><time>{saat.format(o.zaman * 1000)}</time>
          </li>
        ))}
      </ol>
    </section>
  );
}

export default function Sayfa() {
  const { durum, koptu } = useSistem();
  const bagli = durum?.bagli ?? false;
  const cop = !durum || (durum.asama !== "bakiyor" && durum.asama !== "taniyor") ? null
    : durum.asama === "bakiyor" ? "?" : durum.sinif ?? "?";
  const ret = durum?.olay?.tur === "dolu" ? durum.olay.id : null;

  return (
    <div className="sayfa">
      <header>
        <h1>Akıllı Çöp Kutusu</h1>
        <ul className="rozetler" aria-label="Bağlantı durumu">
          {koptu ? <Rozet tur="kotu">Sunucu kapalı</Rozet> : durum ? <Rozet tur="iyi">Sunucu çalışıyor</Rozet> : <Rozet tur="bekle">Sunucu bekleniyor</Rozet>}
          {durum && (durum.demo ? <Rozet tur="bekle">Demo, kart yok</Rozet> : bagli ? <Rozet tur="iyi">Kart bağlı</Rozet> : <Rozet tur="kotu">Kart bağlı değil</Rozet>)}
          {durum && (durum.gemini_hata_tur ? <Rozet tur="kotu">{{ limit: "Gemini limit hatası", anahtar: "Gemini anahtar hatası", diger: "Gemini yanıt vermiyor" }[durum.gemini_hata_tur]}</Rozet> : <Rozet tur="iyi">Gemini</Rozet>)}
        </ul>
      </header>
      <main>
        <Kamera durum={durum} />
        <div className="sahne">
          {ret && <div key={ret} className="alarm" aria-hidden="true" />}
          <div className="tuval">
            <Koruma>
              <Park
                bagli={bagli} cop={cop} kapak={durum?.kapak ?? null} olay={durum?.olay ?? null}
                cam={durum?.doluluk.Cam ?? null} plastik={durum?.doluluk.Plastik ?? null} sinir={durum?.dolu_yuzde ?? 100}
              />
            </Koruma>
          </div>
          <Baslik metin={anlat(durum, koptu)} />
        </div>
        <div className="kareler">
          {SINIFLAR.map((s) => <KutuBilgisi key={s} sinif={s} durum={durum} />)}
          <Ayarlar durum={durum} />
        </div>
        {durum && <><Olasiliklar durum={durum} /><Olaylar durum={durum} /></>}
      </main>
    </div>
  );
}
