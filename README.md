# 雙北機車停車地圖 🛵

臺北市＋新北市的路邊機車停車格與停車場地圖，做成 PWA，可以加到手機主畫面。

**網址：** https://simon880502.github.io/moto-parking-map_NTPC_TPC/

## 功能
- 地圖顯示路邊機車格（同一路段附近的格子合併成一點，數字是格數）與有機車位的停車場（P）
- 右下角 ◎：GPS 定位，列出離你最近的 30 個機車格／停車場，點一下跳到地圖、可開 Google 導航
- 新北市機車停車彎：由地址推算座標後畫在地圖上（青色），虛線框的是只定位到路段的約略位置；「新北停車彎」分頁可依行政區、路名查
- 「圖層」分頁：切換一般機車格、汽機車共用格、身障機車格、時段性禁停機車格、停車場
- 可離線開啟（看過的地圖區域會被快取）

## 資料來源（政府開放資料，非即時空位）
| 資料 | 提供機關 | 說明 |
|---|---|---|
| 臺北市路邊停車格位 | 臺北市停車管理工程處 | 每一格的位置（SHP） |
| 臺北市停車場資訊 | 臺北市停車管理工程處 | 只取有機車位的 |
| 新北市路邊停車空位查詢 | 新北市交通局 | 只含收費路段，機車格很少 |
| 新北市路外公共停車場資訊 | 新北市交通局 | 只取有機車位的 |
| 新北市機車停車彎資訊 | 新北市交通局 | 只有地址；座標用 OpenStreetMap Nominatim 由地址推算（`data/geocache.json`），標「約略」的只到路段 |

新北市目前沒有公開完整的路邊機車格座標，所以新北的路邊格會比實際少。

## 自動更新
`.github/workflows/pages.yml` 每月 4 日自動重新下載資料、更新 `data/`，GitHub Pages 會自動重新發佈；也可以在 Actions 頁面手動執行「Update data & deploy」。

失敗通知：在 repo 的 Settings → Secrets and variables → Actions → Variables 新增 `NTFY_TOPIC`（你的 ntfy 主題名稱），資料更新失敗時會推播到 ntfy。

## 本機開發
```bash
pip install -r scripts/requirements.txt
python scripts/build_data.py --cache .cache   # 產生 data/*.json
python -m http.server 8000
```

地圖 © OpenStreetMap 貢獻者；Leaflet、Leaflet.markercluster（BSD/MIT，見 vendor/）。
