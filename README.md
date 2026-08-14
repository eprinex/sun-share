# KodKöprü

PC ↔ telefon klasör/dosya paylaşım uygulamaları.

## Hazır paketler

Build sonrası burada:

| Platform | Dosya |
|----------|--------|
| PC kurulum | `release/pc/KodKopru-Setup-1.0.0.exe` |
| PC portable | `release/pc/KodKopru-Portable-1.0.0.exe` |
| Android APK | `release/android/KodKopru-1.0.0-debug.apk` |

## Yeniden build

```bash
npm install

# Windows PC (kurulum + portable)
npm run build:pc

# Android APK (JDK 21 + Android SDK gerekir)
npm run build:android
```

## Kullanım

1. **PC:** `KodKopru-Setup` veya Portable’ı çalıştır  
2. **Telefon:** APK’yı kur (`adb install` veya dosyadan aç)  
3. Telefonda **Bağlantı** → PC IP: `http://192.168.x.x:8787` → Kaydet  
4. PC **Gezgin** → seç → **Paylaş**  
5. Telefon **Paylaşılan Klasörler** → **Çek**

Aynı Wi‑Fi şart. İnternet gerekmez.
