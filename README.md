# Akıllı Çöp Kutusu

Kameraya gösterilen çöpün cam mı plastik mi olduğunu yapay zekâ ile bulan ve doğru kutunun kapağını açan sistem.
Deneyap Kart 1A v3, iki servo, iki mesafe sensörü, bir Python sunucusu ve üç boyutlu bir web arayüzünden oluşur.

![Web arayüzü](docs/web-interface.png)

*Arayüzün demo görünümü. Karar ve doluluk değerleri örnektir.*

## Neler yapar?

- Camı ve plastiği tanır, o kutunun kapağını 90° açar ve 4 saniye sonra kapatır.
- Nesne cam ya da plastik değilse veya karar yeterince kesin değilse kapağı açmaz.
- Kutuların doluluğunu ölçer. Çöp sensöre 5 cm yaklaşınca "doldu" uyarısı verir.
- Kamera görüntüsünü, kararı ve doluluğu web arayüzünde canlı gösterir.
- Kart olmadan, örnek fotoğraflarla demo olarak çalışabilir.

## Nasıl çalışır?

![Sistem akışı](docs/system-flow.png)

Mesafe sensörleri yalnız doluluğu ölçer, kapakların açılmasını etkilemez.

## Donanım

- Deneyap Kart 1A v3 ve kamerası
- 2 adet SG90 sınıfı servo
- 2 adet HC-SR04 mesafe sensörü
- 6 adet 1 kΩ direnç (Echo uçlarındaki gerilim bölücüler için)
- Arduino ve adaptörü (yalnız 5V güç kaynağı, kod yüklenmez)
- Breadboard ve bağlantı kabloları

![Devre şeması](docs/circuit-diagram.png)

| Parça | Nereye |
|---|---|
| Cam servosu sinyali | Deneyap SDA (D10) |
| Plastik servosu sinyali | Deneyap SCL (D11) |
| Cam sensörü | Trig D12, Echo D13 (gerilim bölücü ile) |
| Plastik sensörü | Trig D14, Echo D15 (gerilim bölücü ile) |
| Servo ve sensörlerin 5V'u | Arduino 5V |
| Bütün GND'ler | Arduino GND ve Deneyap GND ile ortak |

> **Dikkat:** Deneyap'ın 5V ucunu boş bırakın, kart gücünü USB'den alır. İki kartın 5V'unu birbirine bağlamayın.
> Echo uçlarını gerilim bölücü olmadan Deneyap'a takmayın.

Servolar bilgisayarın USB'sinden beslenmez, çünkü USB'nin akımı kart ve iki servo için güvenli değildir.

## Kurulum

Windows, [Conda](https://docs.conda.io/) ve [Node.js](https://nodejs.org/) 20.9 veya üstü gerekir.

1. Proje klasöründe Python ortamını kurun:

   ```powershell
   conda create -n yolo python=3.10
   conda activate yolo
   pip install -r requirements.txt
   ```

2. [Google AI Studio](https://aistudio.google.com/apikey)'dan ücretsiz bir Gemini anahtarı alın. `backend/.env` dosyasını oluşturup içine yazın:

   ```
   GEMINI_API_KEY=anahtarınız
   ```

   `.env` dosyası GitHub'a gönderilmez. Kimseyle paylaşmayın.

3. `firmware/trash_bin/trash_bin.ino` dosyasını Deneyap Kart IDE ile, **Deneyap Kart 1A v3** seçerek karta yükleyin.

## Çalıştırma

1. Arduino'yu prize, Deneyap Kart'ı bilgisayarın USB'sine takın. IDE'nin seri monitörü kapalı olsun.
2. Kameranın önünü boş bırakın ve proje klasöründe şunu çalıştırın:

   ```powershell
   powershell -ExecutionPolicy Bypass -File .\start.ps1
   ```

3. Arayüz http://127.0.0.1:3000 adresinde açılır. İlk açılışta arayüz paketleri kurulduğu için biraz bekleyin.
4. Camı ya da plastiği kameraya tutun. Fotoğraf kendiliğinden çekilir.

Durdurmak için `Ctrl+C` tuşlarına basın. Kart olmadan denemek için komutun sonuna `-Demo` ekleyin. Demo da Gemini kotasından harcar.

## Sorun giderme

| Sorun | Çözüm |
|---|---|
| "yolo ortami bulunamadi" | Ortam etkinken PowerShell'de `$env:YOLO_PYTHON="$env:CONDA_PREFIX\python.exe"`, CMD'de `set YOLO_PYTHON=%CONDA_PREFIX%\python.exe` yazıp yeniden başlatın |
| Arayüzde "Limit hatası" | Gemini kotası dolmuştur. Sistem bir dakika sonra yeniden dener, o sırada kapak açılmaz |
| Gemini anahtarı hatası | `backend/.env` dosyasını kontrol edin. Yeniden başlatmak gerekmez |
| Karar doğru ama servo dönmüyor | Arduino'nun 5V'unu, ortak GND'yi ve sinyal kablolarını kontrol edin |
| Doluluk yanlış görünüyor | Kutular boşken arayüzdeki "Kutular boş" düğmesine basın |
| Arayüz kodundaki değişiklik görünmüyor | `frontend` klasöründe `npm run build` çalıştırın |

## Neden Gemini?

Kendi modelimizi eğitmek için kendi kameramızla çok sayıda farklı cam ve plastik fotoğrafı toplamak gerekiyordu.
Hazır modellerin en iyisi 300 fotoğrafın %68'ini doğru bildi ve kendi kameramızda camı tanıyamadı.
Gemini ise aynı kamerayla çekilen üç nesnenin üçünü de doğru bildi. Örnek sayısı az olduğu için bu, genel bir doğruluk oranı değildir.

Model karşılaştırmaları, veri setleri ve güç bağlantısının gerekçesi [proje raporunda](docs/project-report.pdf).

**Gizlilik:** Her nesnenin fotoğrafı Google'a gönderilir ve ücretsiz sürümde ürünlerini geliştirmek için kullanılabilir. Kamerada insan ya da özel bir şey görünmesin.

## Kullanılan teknolojiler

- **Arayüz:** Next.js 16, React 19, TypeScript, three.js, React Three Fiber
- **Sunucu:** Python 3.10, FastAPI, Uvicorn, OpenCV, NumPy, pySerial
- **Yapay zekâ:** Gemini API (`gemini-3.5-flash-lite`)
- **Kart:** Arduino C++ (ESP32-S3)

Parçaların birbirine nasıl bağlandığı [teknoloji şemasında](docs/web-technologies.png).

## Klasörler

| Klasör | İçinde ne var |
|---|---|
| `frontend/` | Next.js arayüzü |
| `backend/` | Sunucu: `server.py`, `board.py` (USB), `recognition.py` (fotoğraf seçimi), `gemini.py` (tanıma) |
| `firmware/trash_bin/` | Deneyap Kart kodu |
| `samples/` | Demo modunun fotoğrafları ([RealWaste](https://archive.ics.uci.edu/dataset/908/realwaste) veri setinden) |
| `docs/` | Proje raporu, devre şeması ve diğer görseller |

## Ayarlar

| Ayar | Nerede |
|---|---|
| Boş kutu mesafesi | Kutular boşken arayüzde "Kutular boş" düğmesi (kart hatırlar) |
| Doldu uyarısının mesafesi (`DOLU_CM`, 5 cm) | `trash_bin.ino` |
| Kapak açısı (`ACIK_ACI`, 90°) ve açık kalma süresi (`ACIK_SURE`, 4 sn) | `trash_bin.ino` |
| En düşük güven (`ESIK`, 0.70) | `backend/recognition.py` |
| Çekim, değerlendirme ve sonuç süreleri (`CEKIM` 2, `SURE` 1,5, `SONUC` 4 saniye) | `backend/recognition.py` |
| Gemini modeli (`GEMINI_MODEL`) | `backend/.env` |
