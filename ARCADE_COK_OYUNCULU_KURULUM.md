# FR Family Arcade – çok oyunculu MVP

## Bu sürümde
- Arcade panelinde herkese açık ve özel oda oluşturma.
- Özel oda oluşturma ücreti: **100 Coin**. Tahsilat, Coin bakiyesiyle aynı kayıt kilidinde yapılır; yetersiz bakiye veya kayıt hatasında ücret alınmaz.
- 8 karakterli oda koduyla özel odaya davet/katılım.
- Oda sahibi başlatabilir; gerçek oyuncular hazır olmadan maç başlayamaz.
- Özel odalarda bot oyuncu eklenmez ve en az iki gerçek oyuncu gerekir.
- Herkese açık odada tek oyuncu kalırsa oda sahibi FR Bot ile başlayabilir.
- Çok oyunculu XOX, sunucu tarafında hamle/sıra kontrolü ve maç sonucu kaydı.
- Oda sohbeti, oyuncu listesi, galibiyet liderlik tablosu.
- Coin ile kozmetik satın alma ve envanterden kuşanma.
- Odalar, skorlar, envanter ve Coin işlemleri mevcut `bot_shop_state` / yerel yedek kalıcılık sisteminde tutulur.

## Gerçek zamanlı güncelleme
Bu MVP, ek WebSocket servisi/dependency gerektirmemek için istemcide yaklaşık **1,2 saniyelik REST yoklaması** kullanır. Bu nedenle senkronizasyon anlık push değildir; küçük gecikme olabilir. Birden fazla API sunucusu instance'ı aynı anda çalıştırılacaksa oda/Coin işlemlerini veritabanı seviyesinde transaction/lock ile güvenceye almak gerekir; mevcut kilit tek Node süreci içindir.

## Oyun kapsamı
Çok oyunculu olarak bu sürümde XOX bulunur. Diğer oyunlar (çiz ve tahmin, quiz, dört taş vb.) henüz ekli değildir. Tek oyunculu XOX da mevcut şekilde korunmuştur.

## Çalıştırma
Normal mağaza kurulumu değişmedi. API ve web uygulamasını proje kökünden mevcut pnpm komutlarıyla derleyip çalıştırın. Discord oturumu, veritabanı ve mağaza için mevcut ortam değişkenleri gereklidir. Arcade API uçları `/api/shop/arcade/...` altındadır.

## Test notu
Kaynak kodda TypeScript sözdizimi kontrolü yapıldı. Bu çalışma ortamında `node_modules`/pnpm bulunmadığından tam bağımlılık kurulumu, üretim build'i ve Discord/veritabanı ile uçtan uca test çalıştırılamadı. Canlıya almadan önce tek instance ile iki Discord hesabından özel oda, herkese açık oda, Coin tahsilatı, hazır/başlat, hamle, sohbet ve kozmetik akışlarını test edin.
