# Otomatik susturma güncellemesi

## Yönetici komutları

- `/otomatik-susturma muaf-ekle kullanici:@üye` — seçilen üyeyi otomatik moderasyondan muaf tutar.
- `/otomatik-susturma muaf-kaldir kullanici:@üye` — muafiyeti kaldırır.
- `/otomatik-susturma muaf-liste` — muaf üyeleri gösterir.
- `/otomatik-susturma durum durum:Açık|Kapalı` — sunucunun otomatik susturma sistemini açar veya kapatır.

Komut yalnızca Sunucuyu Yönet veya Yönetici yetkisi olanlara açıktır. Sunucu yöneticileri otomatik moderasyondan otomatik olarak muaftır. Muaf listesi ve sistemin açık/kapalı durumu mevcut `bot_guild_settings` kaydında saklanır.

## Moderasyon davranışı

- İhlal mesajı silinir ve mevcut kategori/süre politikasına göre timeout uygulanır.
- Moderasyon kaydı ihlali tespit edilen mesajın bulunduğu kanala gönderilir ve kanal ayrıca belirtilir.
- Denetim kaydı ile Discord timeout audit-log sebebinde tespit edilen kelime sansürlenir.
- İtiraz yöneticinin/FrArda sahibinin özel inceleme mesajında tespit edilen ifade ve üyenin itiraz metni sansürlenmeden gösterilir.
- Yönetici ve muaf listesine alınmış üyeler otomatik link/kelime moderasyonundan etkilenmez.

## Kural bazlı muafiyet (güncelleme)

`/otomatik-susturma muaf-ekle kullanici:@üye` komutunda `kural` alanını boş bırakırsan üye tüm otomatik moderasyon kurallarından muaf olur. `kural` alanından bir seçenek seçersen yalnızca o kuraldan muaf olur; diğer kurallar çalışmaya devam eder.

Desteklenen kural seçenekleri: `kufur` (küfür/hakaret), `argo`, `kavga` (tehdit/kavga), `cinsel` ve `link`.

`/otomatik-susturma muaf-kaldir kullanici:@üye` komutunda `kural` alanını boş bırakmak genel muafiyeti ve kullanıcıya ait kural muafiyetlerini kaldırır. Belirli bir kural seçilirse yalnızca o kuralın muafiyeti kaldırılır.

`/otomatik-susturma muaf-liste` genel ve kural bazlı muafiyetleri ayrı ayrı gösterir. Ayarlar veritabanında sunucu bazında saklanır. Yönetici ve Sunucuyu Yönet yetkisi olan üyeler her durumda otomatik susturmadan muaftır.
