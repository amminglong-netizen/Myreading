# Cài đặt, chạy local và phát hành

## 1. Cài đặt

```bash
# Node 20+ (khuyến nghị 22 LTS)
git clone <repo> novel-reader && cd novel-reader
npm install
```

`src/engines/generated/pdfEngineHtml.ts` và `src/reader/generated/readerRuntime.ts` đã được tạo sẵn.
Chỉ cần chạy lại khi sửa runtime hoặc nâng cấp pdf.js:

```bash
npm run build:runtimes
```

## 2. Chạy local

### Cách nhanh nhất: Expo Go
```bash
npx expo start
```
- iPhone: cài **Expo Go** (App Store), mở Camera quét QR.
- Android: cài **Expo Go** (Play Store), quét QR trong app.
- Máy tính và điện thoại cùng Wi-Fi (hoặc `npx expo start --tunnel`).

### Simulator / Emulator (cần máy Mac cho iOS)
```bash
npx expo run:ios       # cần Xcode
npx expo run:android   # cần Android Studio + SDK
```
Lệnh này sinh thư mục `ios/` `android/` (Continuous Native Generation) — không sửa tay, cấu hình trong `app.json`.

## 3. Build iOS

Không cần Mac — dùng EAS Build (đám mây):

```bash
npm i -g eas-cli        # hoặc dùng npx eas-cli@latest
eas login
eas build:configure     # lần đầu: gắn project vào tài khoản Expo
npm run build:ios       # = eas build -p ios --profile production
```
- Cần tài khoản **Apple Developer** (99 USD/năm); EAS tự tạo certificate & provisioning profile.
- Bundle ID mặc định `com.novelreader.app` (đổi trong `app.json` → `ios.bundleIdentifier`).
- Gửi lên TestFlight / App Store: `eas submit -p ios`.
- Cài trên máy test không qua App Store: `eas build -p ios --profile preview` (distribution internal, đăng ký UDID bằng `eas device:create`).

## 4. Build Android

```bash
npm run build:apk       # APK cài trực tiếp (profile preview)
npm run build:android   # AAB cho Google Play (profile production)
eas submit -p android   # gửi lên Play Console
```
- Package mặc định `com.novelreader.app` (`app.json` → `android.package`).
- Build local không cần EAS: `npx expo prebuild -p android && cd android && ./gradlew assembleRelease`
  (cần tự cấu hình keystore ký bản release).

## 5. Bản web (GitHub Pages)

```bash
npm run build:web        # = expo export -p web với base URL /Myreading/web
git add web index.html 404.html .nojekyll && git commit -m "Update web build" && git push
```
- GitHub Pages phải đang phục vụ nhánh `main`, thư mục gốc (Settings → Pages → Deploy from a branch → `main` / `root`).
- `index.html` ở gốc chuyển hướng sang `./web/`; `404.html` giúp mở lại trực tiếp các đường dẫn như `/web/reader/<id>`.
- Đổi tên repo thì build với `PAGES_REPO=<tên-repo> npm run build:web`.
- Trên web, các thành phần native được thay bằng bản tương đương (đuôi `.web.ts`): SQLite → IndexedDB, file system → IndexedDB,
  WebView → `<iframe srcdoc>`, Alert → `confirm()`, clipboard → `ClipboardItem` (giữ được thao tác chạm trên Safari).

## 6. Phát hành — checklist

1. Tăng `version` trong `app.json` (EAS tự tăng build number: `autoIncrement`).
2. `npm run typecheck && npx expo lint && npm test && npm run test:browser`.
3. Thử trên máy thật: nhập PDF lớn, PDF scan (OCR cần Internet lần đầu), chuyển chế độ đọc, tắt app khi đang đọc rồi mở lại.
4. `eas build --platform all --profile production` → `eas submit`.
5. Store listing: ứng dụng không thu thập dữ liệu, mọi dữ liệu lưu trên máy (OCR tải mô hình ngôn ngữ từ jsDelivr ở lần đầu).

## 7. Cập nhật OTA (tuỳ chọn)
Thay đổi chỉ ở JS có thể phát hành không cần duyệt store qua `eas update` (cần thêm `expo-updates`).
