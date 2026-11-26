# 物種參考名錄（TaiCOL ＋ GBIF）

`taicol-vertebrates.json` 是 `pnpm cli import-taxa --fetch` 抓到的快照：現存於台灣的哺乳類、鳥類、爬蟲類與兩棲類
（接受名的種與亞種；排除化石與全球已滅絕的 IUCN EX／EW；排除鯨豚等海洋哺乳類；海龜與海蛇保留，因為海龜會上岸產卵、部分海蛇會上岸），
每筆附 GBIF `species/match` 的原始回答。`pnpm cli import-taxa`（不加 `--fetch`）直接從這個檔案匯入資料庫，
不需要網路；要更新就加 `--fetch`。重新匯入時，不再列在快照裡、而且沒有任何專案物種對應的舊筆會被刪除。

`review.csv` 列出沒有取得 GBIF key 的物種，供人工查看（匯入時產生）。

## 出處與授權

- 臺灣物種名錄 TaiCOL（https://taicol.tw），API V2；資料依「政府資料開放授權條款」及網站政策（CC-BY-4.0）使用。
  引用：鍾國芳、邵廣昭 (2026) 臺灣物種名錄 taicol.tw。
- GBIF Backbone Taxonomy（https://api.gbif.org，`species/match`）。

## 沒有 GBIF key 的原因

GBIF key 只在 GBIF 找到「同名、同階層」時才保留：

- 比對到屬或更高階層（`NONE`）：多半是兩邊對分類的看法不同，例如鼬貛 *Melogale subaurantiaca*，或近年改屬的 *Tachyspiza*、*Lophospiza*、*Anarhynchus*。
- 拼字不同（`REVIEW`）：例如 *Urocissa erythrorhyncha*。
- 這些都不會自動採用，以免把動物標成別的分類單元。
