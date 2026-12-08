# FR Family Arcade — Geliştirme Planı

Bu belge, FR Family Shop'a eklenecek Arcade sisteminin ürün ve teknik gereksinimlerini tanımlar. Bu belge tek başına canlı çok oyunculu altyapı kurmaz; uygulama ve sunucu kodu ayrıca geliştirilip test edilmelidir.

## Oda türleri

### Herkese açık odalar
- Oda listesinde görünür ve katılım ücretsizdir.
- Oda doluysa katılım engellenir; oyuncu oyundayken odaya geç katılım oyun türüne göre kapatılabilir.
- Gerçek oyuncu bulunmadığında bot doldurma yalnızca herkese açık odalarda kullanılabilir.
- Botlar kullanıcı arayüzünde açıkça `BOT` etiketiyle gösterilir.
- Botlar ekonomi ödülü kazanmaz ve liderlik tablosunda gerçek oyuncu gibi sıralanmaz.
- Botlar özel oda davetlerine veya özel odalara hiçbir koşulda eklenmez.

### Özel odalar
- Oda oluşturma ücreti: ilk sürüm önerisi 100 Coin (yönetim panelinden değiştirilebilir).
- Ücret, oda başarıyla oluşturulurken sunucu tarafında tek işlemle düşülür. İstek tekrarı çift tahsilata yol açmamalıdır.
- Oda kodu tahmin edilmesi zor, benzersiz bir kod olur; oda sahibi davet bağlantısı/kodu paylaşır.
- Bot kesinlikle yoktur.
- En az 2 gerçek oyuncu gerekir. Tek oyuncu başlatamaz.
- Başlatma yalnızca oda sahibinin yetkisiyle ve gereken oyuncular hazır olduğunda yapılır.
- Oda oluşturulamazsa Coin düşülmez. Sunucu hatası veya ücret tahsilinden sonra oda kurulumu başarısız olursa işlem telafi edilir.
- Oda sahibi ayrılırsa sahiplik başka bir gerçek oyuncuya devredilir veya oda kapatılır.

## Coin ve ekonomi güvenliği
- Coin bakiyesi, oda ücreti, ödül ve satın alımlar yalnızca sunucuda doğrulanır.
- İstemci tarafından gönderilen Coin miktarı veya skor asla doğru kabul edilmez.
- Her tahsilat/ödül benzersiz işlem kimliğiyle kaydedilir; tekrar istekleri ikinci kez işlenmez.
- Oyun ödülleri günlük limitli ve oyun başına yapılandırılabilir olur.
- Botlarla oynanan herkese açık maçlar Coin ödülü vermez; botlarla skor kasılması engellenir.
- Özel oda kozmetik satın alımları oynanış avantajı sağlamaz.

## Arcade mağazası — kozmetik eşyalar
İlk sürümde önerilen eşyalar:
- Oda temaları: Gece, Neon, Uzay, Retro.
- Oyuncu profil çerçeveleri.
- İsim kartları ve rozetler.
- Sohbet ifadeleri / emojileri.
- Oda giriş efektleri.
- Kazanma animasyonları.

Kozmetik eşyalar yalnızca görünümü değiştirir; hız, güç, skor veya kazanma olasılığına etki etmez. Satın alma onayı öncesinde fiyat ve kalıcılık (kalıcı/süreli) açıkça gösterilir.

## Oyunlar
İlk çok oyunculu paket:
1. XOX — 2 oyuncu.
2. Dört Taş — 2 oyuncu.
3. Canlı Bilgi Yarışması — oda kapasitesi yapılandırılabilir.
4. Çiz ve Tahmin Et — oda kapasitesi yapılandırılabilir.

Sonraki paket: Yılan Arenası, Labirent Yarışı, Tetris karşılaşması ve canlı araba yarışı.

## Canlı oda arayüzü
- Oda keşfet, özel oda oluştur, kodla katıl.
- Oyuncu listesi, hazır durumu, oda sohbeti.
- Oda sahibi rozeti ve başlatma kontrolü.
- Bağlantı koptuğunda kısa yeniden bağlanma süresi.
- Oyun sonu sonuç ekranı, kişisel rekorlar ve liderlik tablosu.
- Mobil uyumlu kontroller.

## Teknik gereksinimler
- WebSocket tabanlı gerçek zamanlı oda sunucusu.
- Kalıcı oda/maç/işlem kayıtları için veritabanı.
- Discord OAuth ile kullanıcı kimliğinin sunucuda doğrulanması.
- Oda katılımı, sahiplik, hazır durumu ve başlatma izinleri sunucu tarafında kontrol edilir.
- Oyun durumları sunucu otoritesinde ilerler; istemci yalnızca eylem gönderir.
- Rate limit, oda kodu deneme sınırı, mesaj temizleme ve bağlantı doğrulaması uygulanır.
- `/healthz` yanında WebSocket ve veritabanı bağımlılıklarını kontrol eden ayrı sağlık kontrolleri eklenir.

## Kabul testleri
- Özel oda açmak için yeterli Coin yoksa oda açılmaz ve bakiye değişmez.
- Özel oda oluşturma isteği yinelense bile tek kez ücret alınır.
- Özel odada bot oluşturma/katma API seviyesinde reddedilir.
- Özel odada tek gerçek oyuncu başlatamaz.
- Herkese açık odada bot varsa `BOT` etiketi görünür ve bot Coin kazanamaz.
- Hazır olmayan oyuncu varken başlatma reddedilir.
- Sahte istemci skoru veya Coin miktarı sunucu tarafından reddedilir.
- Oyuncu bağlantısı kesilip geri geldiğinde maç politikası kapsamında yeniden bağlanabilir.

## Varsayılanlar (yönetim panelinden değiştirilebilir)
- Özel oda ücreti: 100 Coin.
- Özel oda minimum oyuncu: 2 gerçek oyuncu.
- Özel oda maksimum oyuncu: 8.
- Herkese açık oda maksimum oyuncu: 8.
- Herkese açık oda ücreti: 0 Coin.
- Botlar: yalnızca herkese açık odalarda.
