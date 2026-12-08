# FrFamily Shop – Gizlilik ve yasal bilgilendirme

## Mağazaya eklenen bölümler

- **Gizlilik ve KVKK bilgilendirmesi:** Discord hesap bilgileri, mağaza/sipariş kayıtları ve destek konuşmalarının işlenme amaçlarını açıklar.
- **Kullanım koşulları:** Hesap güvenliği, siparişlerin işlenmesi, Coin kullanımı ve kötüye kullanım kurallarını özetler.
- **Discord bağlantısı ve oturum bilgisi:** Tarayıcıdaki yerel/oturum depolama kullanımını açıklar.
- **Veri talebi bağlantısı:** Kullanıcıyı Destek Merkezi'ne yönlendirir.

## Yayın öncesi mutlaka tamamlanacak alanlar

Gizlilik ekranındaki şu yer tutucular gerçek bilgilerle doldurulmalıdır:

- `[İşletme/kişi adı]`
- `[Geçerli e-posta veya resmî iletişim adresi]`
- `[Varsa açık adres]`

Ayrıca veri saklama süreleri, başvuruların hangi kanaldan alınacağı ve varsa gerçek ödeme/iade koşulları işletme tarafından netleştirilmelidir. Bu dosyadaki metinler hukuki danışmanlık veya KVKK uyumluluğu garantisi değildir.

## Kodda görülen veri akışına göre açıklama

- Discord kimliği, kullanıcı adı/görünen ad, avatar ve sunucu üyelik/yetki bilgileri kimlik doğrulama ve mağaza erişimi için kullanılabilir.
- Siparişler, Coin bakiyesi/hareketleri ve destek talebi/mesajları mağaza hizmetlerini sunmak için işlenir.
- Otomatik destek yanıtı hazırlanırken destek konusu, konuşmanın son mesajları ve talep sahibinin sınırlı sipariş bilgileri Groq API'ye gönderilebilir.
- Oturum bilgisinin devamı için tarayıcı localStorage/sessionStorage alanları kullanılmaktadır.

## Kampanya zamanlaması

Sunucu kaynak kodunda kampanya süresi 10 gün, kampanya bittikten sonraki bekleme süresi 30 gün olarak ayarlanmıştır. Bu değerler bu güncellemede değiştirilmemiştir; mevcut istekle uyumludur.

## Marka adı

Mağaza arayüzündeki mağaza markası **FrFamily Shop** olarak düzenlenmiştir. FR Family sunucu/topluluk adı ayrı tutulmuştur.
