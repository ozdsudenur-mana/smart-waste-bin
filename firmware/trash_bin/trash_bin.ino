// Deneyap Kart 1A v3 - akilli cop kutusu: kamera + 2 kapak servosu + 2 doluluk sensoru
// Bilgisayarda backend/server.py calisir, haberlesme USB uzerindendir.
//
// Bilgisayardan gelen harfler:
//   F -> bir kare gonder: "JPG" + 4 bayt boyut + cam dolulugu + plastik dolulugu
//        + acik kapak (birer bayt) + JPEG
//        (doluluk yuzde olarak, 255 = sensor okunamadi; acik kapak 0 = yok, 1 = cam, 2 = plastik;
//        boyut 0 ise JPEG yerine 4 bayt hata kodu)
//   C -> cam kapagini ACIK_ACI kadar ac      (LED yesil)
//   P -> plastik kapagini ACIK_ACI kadar ac  (LED mavi)
//   B -> kutular su an bos: olculen mesafeleri bos kabul et (kart kapaninca da unutulmaz)
//   ? -> bir sey yapma
// Kapak kendiliginden kapanir. Sensorler kapagi etkilemez, yalnizca dolulugu bildirir.
// Kareler ayni hattan gittigi icin bu kodda Serial.print kullanmayin.

#include <Preferences.h>
#include "esp_camera.h"

// ---- Pinler (GPIO numarasi; yanindaki D adi v3 kartin uzerindeki yazidir) ----
const int SERVO_CAM = 47;       // D10 (kartta SDA yazar)
const int SERVO_PLASTIK = 21;   // D11 (kartta SCL yazar)
const int TRIG_CAM = 11;        // D12
const int ECHO_CAM = 10;        // D13 (gerilim bolucu ile!)
const int TRIG_PLASTIK = 9;     // D14
const int ECHO_PLASTIK = 8;     // D15 (gerilim bolucu ile!)

// ---- Kutunuza gore ayarlayin ----
const int KAPALI_ACI = 0;
const int ACIK_ACI = 90;
const unsigned long ACIK_SURE = 4000;  // kapak kac ms acik kalsin
const float BOS_CM = 30;               // kutu bosken olculen mesafe (B komutu gelene kadar)
const float DOLU_CM = 5;               // cop sensore bu kadar yaklasinca kutu %100 dolu

const uint8_t OKUNAMADI = 255;

struct Kutu {
  int servo, trig, echo, kanal;
  float son[3];  // son 3 olcum (cm), -1 = yanki yok
  int sira;
  uint8_t doluluk;
  float cm, bos;  // son mesafe ve kutu bosken olculen mesafe
  const char* ad;  // kalici kayittaki adi
};
Kutu cam = {SERVO_CAM, TRIG_CAM, ECHO_CAM, 0, {-1, -1, -1}, 0, OKUNAMADI, -1, BOS_CM, "cam"};
Kutu plastik = {SERVO_PLASTIK, TRIG_PLASTIK, ECHO_PLASTIK, 1, {-1, -1, -1}, 0, OKUNAMADI, -1, BOS_CM, "plastik"};

esp_err_t kameraHatasi;
Preferences kayit;
Kutu* acik = NULL;  // ayni anda tek kapak acilir (servo akimi az kalsin)
unsigned long acilmaZamani = 0, kapanmaZamani = 0;

void led(int r, int g, int b) {
  rgbLedWrite(RGBLED, r, g, b);
}

void aciYaz(Kutu& k, int aci) {
  // 50 Hz, 14 bit: 20000 us = 16384. Servo 0-180 derece = 500-2400 us
  int us = map(aci, 0, 180, 500, 2400);
  ledcWrite(k.servo, us * 16384L / 20000);
}

void olc(Kutu& k) {
  digitalWrite(k.trig, LOW);
  delayMicroseconds(2);
  digitalWrite(k.trig, HIGH);
  delayMicroseconds(10);
  digitalWrite(k.trig, LOW);
  unsigned long us = pulseIn(k.echo, HIGH, 25000);
  k.son[k.sira] = us ? us / 58.0 : -1;
  k.sira = (k.sira + 1) % 3;

  // Ortanca: tek bir hatali olcum sonucu bozmasin
  float a = k.son[0], b = k.son[1], c = k.son[2];
  float cm = max(min(a, b), min(max(a, b), c));
  k.cm = cm;
  if (cm < 0) k.doluluk = OKUNAMADI;
  else k.doluluk = constrain((k.bos - cm) * 100 / (k.bos - DOLU_CM), 0, 100);
}

void bosKabulEt(Kutu& k) {
  if (k.cm < 6) return;  // cok yakin ya da okunamadi: bos kutu olamaz
  k.bos = min(k.cm, BOS_CM);
  kayit.putFloat(k.ad, k.bos);
}

void kapakAc(Kutu& k, int r, int g, int b) {
  if (acik) return;
  led(r, g, b);
  aciYaz(k, ACIK_ACI);
  acik = &k;
  acilmaZamani = millis();
}

esp_err_t kamerayiBaslat() {
  camera_config_t k = {};
  // Servolar bastaki kanal ve zamanlayiciyi kullanir; kamera cakismasin diye sondakini
  k.ledc_channel = LEDC_CHANNEL_7;
  k.ledc_timer = LEDC_TIMER_3;
  k.pin_d0 = CAMD2;
  k.pin_d1 = CAMD3;
  k.pin_d2 = CAMD4;
  k.pin_d3 = CAMD5;
  k.pin_d4 = CAMD6;
  k.pin_d5 = CAMD7;
  k.pin_d6 = CAMD8;
  k.pin_d7 = CAMD9;
  k.pin_xclk = CAMXC;
  k.pin_pclk = CAMPC;
  k.pin_vsync = CAMV;
  k.pin_href = CAMH;
  k.pin_sccb_sda = CAMSD;
  k.pin_sccb_scl = CAMSC;
  k.pin_pwdn = -1;
  k.pin_reset = -1;
  k.xclk_freq_hz = 15000000;
  k.pixel_format = PIXFORMAT_RGB565;  // GC2145 JPEG uretemez, JPEG'e kartta ceviriyoruz
  k.frame_size = FRAMESIZE_VGA;       // 640x480
  k.fb_count = 2;
  k.fb_location = CAMERA_FB_IN_PSRAM;
  k.grab_mode = CAMERA_GRAB_LATEST;
  return esp_camera_init(&k);
}

void kareGonder() {
  uint8_t* jpg = NULL;
  size_t boyut = 0;
  camera_fb_t* kare = kameraHatasi == ESP_OK ? esp_camera_fb_get() : NULL;
  if (kare) {
    if (!frame2jpg(kare, 80, &jpg, &boyut)) boyut = 0;
    esp_camera_fb_return(kare);
  }
  uint32_t n = boyut;
  uint8_t durum[3] = {cam.doluluk, plastik.doluluk, uint8_t(!acik ? 0 : acik == &cam ? 1 : 2)};
  Serial.write((const uint8_t*)"JPG", 3);
  Serial.write((const uint8_t*)&n, 4);
  Serial.write(durum, 3);
  if (n) Serial.write(jpg, n);
  else Serial.write((const uint8_t*)&kameraHatasi, 4);
  free(jpg);
}

void setup() {
  Serial.setTxTimeoutMs(1000);  // bilgisayar mesgulken kare yarim kalmasin
  Serial.begin(115200);

  ledcSetClockSource(LEDC_USE_APB_CLK);  // kamera ile ayni saat kaynagi
  kayit.begin("kutu");
  for (Kutu* k : {&cam, &plastik}) {
    k->bos = kayit.getFloat(k->ad, BOS_CM);
    pinMode(k->trig, OUTPUT);
    pinMode(k->echo, INPUT_PULLDOWN);  // sensor takili degilse "okunamadi" olsun
    ledcAttachChannel(k->servo, 50, 14, k->kanal);
    aciYaz(*k, KAPALI_ACI);
    delay(500);  // iki servo ayni anda kalkmasin
  }
  kameraHatasi = kamerayiBaslat();
  led(0, 0, 0);
}

void loop() {
  if (Serial.available()) {
    switch (Serial.read()) {
      case 'F': kareGonder(); break;
      case 'C': kapakAc(cam, 0, 60, 0); break;
      case 'P': kapakAc(plastik, 0, 0, 60); break;
      case 'B': bosKabulEt(cam); bosKabulEt(plastik); break;
      case '?': if (!acik) led(0, 0, 0); break;
    }
  }

  if (acik && millis() - acilmaZamani > ACIK_SURE) {
    aciYaz(*acik, KAPALI_ACI);
    acik = NULL;
    kapanmaZamani = millis();
    led(0, 0, 0);
  }

  // Doluluk: yalniz kapaklar kapaliyken, sirayla (sensorler birbirini duymasin)
  static unsigned long sonOlcum = 0;
  static bool sira = false;
  if (!acik && millis() - kapanmaZamani > 1000 && millis() - sonOlcum > 200) {
    sonOlcum = millis();
    olc(sira ? cam : plastik);
    sira = !sira;
  }
}
