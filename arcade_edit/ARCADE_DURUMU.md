# FR Family Arcade – güncel geliştirme durumu

## Eklenenler
- Mağaza paneline Arcade menüsü ve koyu FR Family tasarımı.
- Tek oyunculu XOX ve oturum içi istatistikler.
- Herkese açık / özel oda oluşturma ve oda koduyla katılma.
- Özel oda 100 Coin; sunucu tarafında Coin tahsilatı ve kayıt başarısızlığında geri alma.
- Oda sahibi başlatma yetkisi ve hazır sistemi.
- Özel odada en az iki gerçek oyuncu zorunluluğu; özel odada bot yok.
- Herkese açık odada isteğe bağlı FR Bot rakibi.
- Çok oyunculu XOX, hamle/sıra kontrolü, sohbet, skor tablosu.
- Coin kozmetik mağazası, envanter ve kuşanma uçları.
- Oda/puan/envanter verileri mağazanın mevcut kalıcılık dosyası veya DB state alanında tutulur.

## Sınırlamalar
- İstemci sunucuyla WebSocket yerine 1,2 saniyelik REST yoklamasıyla senkronize olur.
- Çok oyunculu oyun olarak şimdilik yalnızca XOX vardır.
- Oda ve Coin kilidi tek Node.js süreci içinde çalışır. Birden fazla API instance'ı kullanılacaksa DB transaction/row lock gerekir.
- Tam build ve uçtan uca test yapılamadı; çalışma ortamında pnpm ve node_modules bulunmuyor.
