# Slot GIF görüntüleme düzeltmesi

Slot sonucu artık GIF'i yalnızca mesaj eki olarak gösterir. Embed içindeki `attachment://...` görsel referansı kaldırıldı; böylece aynı GIF'in hem embed görseli hem de ek olarak iki kez görünmesi engellenir.

Hem `/slot` komutunun ilk sonucu hem de tekrar oynama akışı aynı `animateSlotResult` fonksiyonunu kullandığından düzeltme ikisine de uygulanır.
