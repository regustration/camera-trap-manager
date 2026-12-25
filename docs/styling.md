# 管理平台介面規範

<a id="p7"></a>

## P7 視覺標準

2026-12-21 起，`apps/web` 的新畫面與改版區域統一採用 **Naive UI**。視覺以 `e2f223e` 的調整版為準（當時的試作頁已移除，需要時從 git 歷史取回）。導入進度見 [roadmap §10](roadmap.md#ui-rollout)。下列規則為正式導入的目標，後半部保留舊畫面的維護方式。

### 主題與版面

- [正式入口](../apps/web/src/main.ts) 掛載一次 [UiProvider](../apps/web/src/components/shared/UiProvider.vue)。內部的 `NConfigProvider` 使用 `abstract`、`preflight-style-disabled`、`zhTW` 和 `dateZhTW`。正式入口由 [theme.ts](../apps/web/src/lib/theme.ts) 的 `isDark` 提供即時結果。
- 主題值統一在 [uiTheme.ts](../apps/web/src/lib/uiTheme.ts) 定義。淺色以暖灰底、米白卡片與森林綠為主，深色用深綠灰底與亮綠。一般按鈕主色為淺色模式 `#21694e`、深色模式 `#79d2ad`。自訂控制項和彈層從根元素繼承 `--ui-primary`、`--ui-accent`、`--ui-muted`、`--ui-canvas`、`--ui-paper`、`--ui-wash`、`--ui-border` 和 `--ui-font`。
- 採精簡尺寸：內文 14px（根字級 87.5%），標準單行欄位與主要按鈕高 32px（`--ui-control-h`），小型控制項高 28px、字級 13px，一般圓角 8px（`--ui-radius`）、卡片 16px（`--ui-card-radius`）。標籤置上，字重 600。表單在可用寬度不足時改成單欄，操作列換行。密集的播放器控制列可保留專用尺寸。
- 對話框與卡片標題列採緊湊尺寸（內距 10/16px、標題 15px），在 `uiTheme.ts` 的 `Card` 設定。
- 由主題管理共通外觀。重複的特殊互動放在共用元件內，單一畫面只處理排版。避免在各頁重複覆寫 `.n-*`。

### 四個共用設計

| 用途 | 基準與做法 | 參考 |
|---|---|---|
| 狀態 | 無底框，7px 圓點與文字間隔 6px。「待登記」用琥珀色，「已暫存」用綠色。始終保留狀態名稱 | [StatusDot.vue](../apps/web/src/components/shared/StatusDot.vue) |
| 日期 | 同一外框內以斜線分隔年、月、日，聚焦時只強調該段。原生數字輸入搭配 `NPopover` 及 `NDatePicker`。左右移動、上下調整，可貼上完整日期。純日期傳遞 `YYYY-MM-DD`，無效值不可儲存 | [DateField.vue](../apps/web/src/components/shared/DateField.vue) |
| 圖文按鈕 | `NButton` 內以 `inline-flex`、`align-items: center` 將圖示與文字置中，間隔 6px。純圖示按鈕需有可讀名稱 | 「調整佈設」的 `icon-label` |
| 分段單選 | `NRadioGroup` 與 `NRadioButton` 等寬排列，32px 外框內留 3px，選中項高 24px、圓角 6px，實心綠底配對比文字。保留單選語意與焦點提示 | [SegmentedChoice.vue](../apps/web/src/components/shared/SegmentedChoice.vue) |

「開始標記」按鈕一律用琥珀色（`--tag`、`--tag-text`；`.btn--tag`，`NButton` 用 `tagButtonColors`）。星等一律用 [StarIcon.vue](../apps/web/src/components/shared/StarIcon.vue) 的圓角星與 `--star`，不使用文字 `★`。

### 對話框與選單

沿用 `askConfirm` 與 `toast` 的呼叫方式，逐步替換內部呈現。確認、取消及焦點行為見下方既有規則。參照 [BatchPicker.vue](../apps/web/src/components/tagging/BatchPicker.vue) 的搜尋、分組和鍵盤選取。對話框內的日曆與選單要掛載在可互動的範圍，全螢幕時放在全螢幕元素內。輸入或選單開啟時暫停標記快捷鍵。Esc 一次關閉一層，焦點回到觸發控制項。

<a id="ui-checks"></a>

## 逐頁驗收清單

- [ ] 對照相同資料與改版前畫面，測試桌面、窄螢幕、自動及手動深淺色。檢查繁中、長檔名、縮放、圖文對齊及選中狀態。
- [ ] 用滑鼠和鍵盤走完主要流程，確認 Tab 順序、可見焦點、Enter、Esc、取消及返回。含日期時測月底、閏日、跨年與無效輸入。
- [ ] 驗證載入、空白、錯誤重試、成功、停用、唯讀及權限限制。保留原資料、網址、篩選與操作結果。
- [ ] 執行 `pnpm --filter @ctm/web test` 與 `pnpm check:css`，檢查未改版的相鄰畫面。涉及主題或共用元件時加驗登入頁、報告預覽及首次載入量。公開報告 viewer 不引入 Naive UI。

## 尚未改版的區域

下列原有規則適用於舊控制項。新舊頁面共用色彩變數與 Tailwind 排版。舊的 `--control-h`、按鈕類別和浮層只在原區域維護，移除前先確認沒有其他使用者。新元件依上方 P7 規範處理。

Tailwind v4 (theme + utilities only, **no Preflight**) sits next to the existing CSS. Layer order, lowest to highest:
`theme < base < components < utilities`, then every unlayered rule (all `<style scoped>` blocks) beats all of them.

### Which tool for what

| Need | Use |
| --- | --- |
| One-off spacing, flex, colour on a new screen | utility classes (`.flex.gap-2.text-muted`, `class="md:flex w-1/2"` in pug) |
| Colours | tokens only: `bg-surface text-fg text-muted border-line text-accent text-danger bg-ok-bg` ... (they read the CSS variables, so dark mode just works) |
| Reused widget (button, ...) | a BEM class in `@layer components` in `src/style.css` (`.btn`, `.btn--primary`, `.btn--danger`, `.btn--link`) |
| Component-specific look | `<style scoped lang="scss">`, nested; select by element where you can, and name a class only when it carries a state or is reused |
| A panel or menu that opens from a button | `FloatingPanel.vue` (a floating panel on a wide screen, a centred dialog on a narrow one) or `floatNextTo` from `lib/floating.ts` for a menu; never position it by hand |

### Stacking

Use the `--z-*` variables in `style.css` (`--z-sticky`, `--z-menu`, `--z-panel`, ...) instead of raw numbers. A native `<dialog>` opened with `showModal()` is in the top layer, above all of them.

### Naming scoped classes

`block` = the component's kebab-case name, then `block__element`, `block--modifier` (e.g. `quick-tags__grid`, `users-panel__reset-row`).
Never name a class after a Tailwind utility (`grid`, `grow`, `block`, `inline`, `hidden`, `container`, ...): Tailwind generates the utility for the
token and it leaks into your component. After a build run `node apps/web/scripts/check-class-collisions.mjs`.

### User feedback: no native dialogs

Never call `window.confirm` / `alert` / `prompt`.

- Ask before something destructive: `await askConfirm({ title, message: ["..."], confirmLabel, danger: true })` from `@/lib/confirm` (resolves `true` / `false`; Escape and the backdrop cancel; focus starts on the cancel button). `ConfirmDialog.vue` is mounted once in `App.vue`.
- Tell the user something worked: `toast("已儲存")` from `@/lib/toast` (auto-dismisses, click to close; `toast(text, "error")` for the red variant). `ToastHost.vue` is mounted once in `App.vue`. Errors that need a decision stay inline banners.

### Pitfalls

- A utility loses to a scoped rule on the same property. When you convert an element to utilities, delete its scoped rule.
- pug's `.a.b` shorthand cannot express `md:flex` or `w-1/2`; use `div(class="md:flex w-1/2")`.
- Preflight is off on purpose (buttons, headings, lists, inputs rely on browser defaults). Revisit later.

### Form controls share one height

`--control-h` (32px, in `style.css`) is the height of every single-line `input` (not check boxes, radios, range, colour, file) and `select`, set once with `:where()` so a component can still size its own. The segmented buttons in the tagging form and the species picker use the same variable, so a text box, a select and a segmented control side by side line up. Do not give a control its own `height` or vertical padding to match another: change the variable.

The action buttons share it too (as a `min-height`): `button.primary`, `button.danger`, `.btn` (not `.btn--link`), a plain classless button inside a `form`, `footer`, dialog, `.actions`, `.dialog-actions` or `.ask`, and a plain button next to a `.primary` or `.danger` one. A button with a class of its own (a pill, a tab, a filter, an icon, a menu item) and `.link` keep the size their component gives them; to make one of those match the controls, use `min-height: var(--control-h)` in its component.
