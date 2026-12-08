# FR Family Shop — Render kurulumu

Bu proje Discord botunu, FR FAMILY SHOP web mağazasını ve mağaza destek panelini tek Node.js web servisi olarak çalıştırır. `render.yaml` Render Blueprint yapılandırmasını içerir.

## Render'da çalıştırma

1. Bu ZIP'i açıp proje dosyalarını kendi özel GitHub deposuna aktar.
2. Render'da depoyu **Blueprint** olarak bağla; servis ayarları `render.yaml` dosyasından okunur.
3. Render'ın istediği ortam değişkenlerini kendi Discord uygulaman ve Groq hesabın için doldur.
4. Discord Developer Portal'da OAuth yönlendirme adresini şu biçimde izin verilen adreslere ekle: `https://<Render-servis-adı>.onrender.com/api/shop/auth/callback`. Gerçek servis adresini Render panelinden al; farklı özel alan adı kullanıyorsan onu yaz.
5. Dağıtım tamamlanınca `/api/healthz` adresi `{"status":"ok"}` yanıtını vermelidir.

## Derleme ve başlatma

Render Blueprint şu komutları kullanır:

```sh
pnpm install --no-frozen-lockfile
pnpm --filter @workspace/api-server run build
pnpm --filter @workspace/api-server run start
```

Derleme mağaza arayüzünü de üretir. Yerelde kontrol etmek için:

```sh
pnpm install
pnpm --filter @workspace/api-server run typecheck
pnpm --filter ./shop-app run typecheck
pnpm --filter @workspace/api-server run build
pnpm --filter @workspace/api-server run start
```

## Cloudflare D1 kurulumu

1. [Cloudflare Dashboard](https://dash.cloudflare.com/) adresini aç.
2. Sol menüden **Storage & databases → D1 SQL Database** bölümüne gir ve **Create database** ile bir D1 veritabanı oluştur.
3. Veritabanının **Database ID** değerini kopyala.
4. Hesap kimliğini (Account ID) Cloudflare hesap ana sayfasındaki hesap ayrıntılarından kopyala.
5. [Cloudflare API Tokens](https://dash.cloudflare.com/profile/api-tokens) sayfasında özel token oluştur. İzin olarak ilgili hesap için **D1 Read** ve **D1 Write** yetkilerini ver; mümkünse tokenı yalnızca bu projede kullan.
6. Render → servis → **Environment** bölümüne şu değişkenleri ekle: `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_D1_DATABASE_ID`, `CLOUDFLARE_D1_API_TOKEN`.
7. Kaydedip yeniden dağıtım yap. Bot ilk açılışta `bot_shop_state`, `bot_guild_settings` ve `ai_conversation_history` tablolarını otomatik oluşturur. D1 ilk kez boşsa mevcut `/var/data/fr-family-shop.json` yedeğini; `DATABASE_URL` tanımlı ve eski PostgreSQL tablosu varsa önce oradaki mağaza durumunu D1'e taşımayı dener.

**Önemli:** Token değerini GitHub'a, ZIP'e veya `.env.example` dosyasına koyma. Yalnızca Render'ın gizli Environment değerine gir. Bu entegrasyon Render'dan Cloudflare D1 REST API'sine gider; Worker binding gerektirmez. Cloudflare, REST API'yi ağırlıklı olarak yönetim/az hacimli sorgular için konumlandırır ve genel API hız sınırına tabi tutar. Trafik yükselirse D1'e Worker proxy eklemek daha doğru olur: [Cloudflare D1 proxy rehberi](https://developers.cloudflare.com/d1/tutorials/build-an-api-to-access-d1/).

## Render ortam değişkenleri

Gizli değerleri yalnızca Render'ın Environment bölümüne gir; `.env.example` dosyasında örnek değer bulunmaz.

**Gerekli bot, mağaza ve AI ayarları**

- `DISCORD_BOT_TOKEN` — Discord bot tokenı.
- `DISCORD_CLIENT_ID` ve `DISCORD_CLIENT_SECRET` — Discord OAuth uygulama bilgileri.
- `FR_SHOP_GUILD_ID` — Mağazanın bağlı olduğu Discord sunucu kimliği. Genel FrArda AI sohbeti yalnızca bu sunucuda `Administrator` izni olan üyelerle çalışır; diğer üyelerin sunucu mesajlarına ve DM mesajlarına yanıt verilmez.
- `FRARDA_OWNER_ID` — Sipariş ve destek bildirimlerinin gönderileceği Discord kullanıcı kimliği.
- `GROQ_API_KEY` — Groq API anahtarı; Render'da gizli değer olarak sakla.
- `SHOP_ADMIN_PASSWORD` — Mağaza yönetim paneli parolası.
- `CLOUDFLARE_ACCOUNT_ID` — Cloudflare hesap kimliği.
- `CLOUDFLARE_D1_DATABASE_ID` — D1 veritabanının UUID kimliği.
- `CLOUDFLARE_D1_API_TOKEN` — D1 üzerinde okuma/yazma izni olan API tokenı. Bu değişken özellikle `CLOUDFLARE_API_TOKEN` ve D1'in `database_id` değişkenleriyle çakışmaması için ayrı adlandırılmıştır.
- `DATABASE_URL` — İsteğe bağlı PostgreSQL geri dönüş bağlantısı. D1 üç değişkeni de tanımlıysa D1 önceliklidir; PostgreSQL'e gerek yoktur.

**Mağaza ve isteğe bağlı ayarlar**

- `FR_SHOP_ACTIVITY_URL` — Discord Activity adresi.
- `FR_SHOP_OAUTH_REDIRECT_URI` — Discord Developer Portal'a eklenen tam OAuth dönüş adresi.
- `FR_SHOP_ACTIVITY_MODE` — `activity` veya bağlantı ile açmak için `link`.
- `PUBLIC_BASE_URL` — Özel alan adı kullanıyorsan sitenin tam HTTPS adresi.
- `FR_VIP_ROLE_ID`, `SUGGESTION_CHANNEL_ID` — İlgili özellikler kullanılıyorsa Discord kimlikleri.
- `GROQ_MODEL`, `GROQ_CHAT_MODEL`, `GROQ_VISION_MODEL`, `GROQ_MODERATION_MODEL` — İsteğe bağlı Groq model seçimi. Varsayılan sohbet modeli `llama-3.3-70b-versatile`.
- `SHOP_DATA_DIR` — Render kalıcı disk yolu. Blueprint bunu `/var/data` olarak ayarlar.
- `WELCOME_DM_ENABLED`, `LOG_LEVEL` — İsteğe bağlı davranış ve log ayarları.

Render Blueprint `/var/data` konumuna 1 GB kalıcı disk bağlar. Mağaza siparişleri ve DM yapay zekâ kullanım sayacı yeniden başlatmalardan sonra korunur. DM sınırı kullanıcı başına hareketli 24 saat içinde 60 mesajdır. Bekleyen siparişler, oluşturulma saatinden itibaren hafta sonları atlanarak iki iş günü sonunda iptal edilir ve Coin iade edilir. Resmî tatil takvimi ayrıca uygulanmaz.

Slash komutlarının Discord'da Türkçe görünmesi için komutlar bot açıldığında sunucuya yeniden kaydedilir. İç komut kimlikleri korunur; Türkçe adlandırmalar yalnızca Discord'un Türkçe yerelleştirmesinde gösterilir.

### FrFamily Shop arayüzünü derleme
Mağaza arayüzü kaynakları `shop-app` paketindedir. Render derleme komutunda API sunucusunu derlemeden önce `pnpm --filter fr-family-shop-app build` çalıştırın; aksi hâlde sunucu mevcut `shop-app/dist` kopyasını sunabilir.
