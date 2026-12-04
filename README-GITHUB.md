# 上 GitHub Pages（免費、零徽章、可自訂網址）

呢個資料夾就係整個網站。上傳就上線。

---

## 方法 A：網頁拖拉（最快，唔需要裝任何東西）

1. 開 <https://github.com/new>
2. Repository name：例如 `xiaojii`
3. 設 **Public**（Private 要用 Pro 才能開 Pages）
4. 按 **Create repository**
5. 在新 repo 頁面找 **uploading an existing file**（或 `Add file → Upload files`）
6. 把**呢個資料夾裡面所有檔案**拖進去（包括 `.nojekyll`）
7. 按 **Commit changes**
8. 去 **Settings → Pages**
9. Source 揀 **Deploy from a branch**
10. Branch 揀 **main**、資料夾揀 **/ (root)** → **Save**
11. 等 1 分鐘，網址會係：

```
https://你的用戶名.github.io/xiaojii/
```

---

## 方法 B：命令列（如果將來改了東西想更新）

```bash
cd xiaojii/pages
git init
git add .
git commit -m "update"
git branch -M main
git remote add origin https://github.com/你的用戶名/xiaojii.git
git push -u origin main --force
```

之後每次更新，只需 `git add . && git commit -m "update" && git push`。

---

## 常見問題

**見到 404**
- Pages 要等 1-3 分鐘才生效
- 確認 branch 是 `main`、資料夾是 `/ (root)`
- 確認 `index.html` 在根目錄（不是放在子資料夾）

**開出來是空白**
- 開 F12 → Console，看有沒有 404
- 多數是 `app.js` 沒上傳成功

**圖示或全屏沒生效**
- 必須由**桌面圖示**打開才算 standalone
- `.nojekyll` 必須存在，否則 GitHub 可能不發佈某些檔案

---

## 換網址之後要重做的事

GitHub Pages 是新網域，本機資料不共用，所以要：

1. 開舊網址 → 設定 → **下載備份**
2. 新網址 → 設定 → **從檔案還原**
3. 重新填 Supabase 四格 → 登入並同步
4. 重新填 DeepSeek API Key

---

## 更新流程（日後改了 app）

```bash
# 1. 測試
node xiaojii/tests/run-all.js

# 2. 複製最新檔案
copy xiaojii\index.html xiaojii\pages\
copy xiaojii\app.js    xiaojii\pages\

# 3. 推上去
cd xiaojii/pages
git add . && git commit -m "update" && git push
```

一分鐘後自動生效，唔需要重新拖。
