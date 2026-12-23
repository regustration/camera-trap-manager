// Esc 一次只關一層。表單對話框裡的下拉選單、日曆彈層都是疊在對話框上面的另一層：選單開著時按 Esc 只關選單，
// 對話框要等下一次 Esc。Naive UI 的 NModal 與 NSelect 各自監聽 Esc，會同時關掉兩層，所以對話框改成自己處理。
// 關鍵是在「捕獲階段」（任何元件處理這個按鍵之前）先記下上層是不是開著，之後才決定要不要關對話框。
import { onBeforeUnmount, onMounted } from "vue";

const LAYERS = ".n-base-select-menu, .n-dropdown-menu, .n-date-panel, .n-popover, .n-popconfirm";

/** 現在有沒有一個可見的下拉、日曆或彈層。關閉轉場結束後留在 DOM 的隱藏節點不算。 */
export function overlayLayerOpen(): boolean {
  return [...document.querySelectorAll<HTMLElement>(LAYERS)].some((el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.opacity !== "0" && s.display !== "none";
  });
}

/**
 * 掛載期間，Esc 在沒有上層開著時呼叫 onClose。回傳值沒有用處；請搭配 NModal 的 `:close-on-esc="false"`。
 * covered：另外的「上面還疊著東西」判斷（例如設定對話框上又開了一個對話框）。
 */
export function useLayeredEsc(onClose: () => void, covered: () => boolean = () => false) {
  let layerWasOpen = false;
  const before = (e: KeyboardEvent) => {
    if (e.key === "Escape") layerWasOpen = overlayLayerOpen() || covered();
  };
  const after = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || e.isComposing || e.defaultPrevented) return;
    if (layerWasOpen) return; // 這一次 Esc 已經用來關上層
    onClose();
  };
  onMounted(() => {
    document.addEventListener("keydown", before, true);
    document.addEventListener("keydown", after);
  });
  onBeforeUnmount(() => {
    document.removeEventListener("keydown", before, true);
    document.removeEventListener("keydown", after);
  });
}
