<script setup lang="ts">
// The list of keyboard shortcuts, in a dialog. While it is open the panel ignores its shortcuts (see TagPanel onKey).
import { NModal } from "naive-ui";
import { ref } from "vue";

const open = ref(false);
</script>

<template lang="pug">
  .keys-help
    button.link(type="button" aria-haspopup="dialog" @click="open = true")
      svg(viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true")
        circle(cx="12" cy="12" r="10")
        path(d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3")
        path(d="M12 17h.01")
      | 快捷鍵
  NModal(v-model:show="open" preset="card" title="快捷鍵" :style="{ width: 'min(440px, 92vw)' }" :content-style="{ maxHeight: '70vh', overflowY: 'auto' }")
    ul.keylist
      li.group 標記
      li
        span.caps
          kbd B
          kbd H
          kbd V
          kbd X
        span 空拍／人／車／不明
      li
        span.caps
          kbd.wide Shift+1~3
        span 影片星等
      li
        span.caps
          kbd Z
        span 復原剛剛的快速標記
      li
        span.caps
          kbd K
        span 標為需備份
      li.group 事件
      li
        span.caps
          kbd ←
          kbd →
          kbd P
          kbd N
        span 上一個／下一個未標記
      li
        span.caps
          kbd.wide Esc
        span 離開截圖模式／關閉面板
      li.group 影片
      li
        span.caps
          kbd.wide Space
        span 播放／暫停
      li
        span.caps
          kbd ,
          kbd
            | .
        span 上一格／下一格（可在截圖模式微調）
      li
        span.caps
          kbd
            | [
          kbd ]
        span 播放速度
      li
        span.caps
          kbd
            | <
          kbd >
          kbd C
        span 上一支／下一支影片
      li
        span.caps
          kbd M
        span 靜音
      li
        span.caps
          kbd O
        span 瀏覽版／原始檔
      li
        span.caps
          kbd F
        span 全螢幕
      li
        span.caps
          kbd S
        span 進入／離開截圖模式（影片暫停）
      li
        span.caps
          kbd.wide Enter
        span 截圖模式中：儲存目前畫面（PNG）
    p.muted.small 在輸入框打字時快捷鍵不會作用。
</template>

<style scoped>
.keys-help {
  display: flex;
  justify-content: flex-end;
  border-top: 1px solid var(--line);
  padding-top: 8px;
}
.keys-help button {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 0.93rem;
}
/* shortcut list (inside the dialog) */
.keylist {
  list-style: none;
  margin: 0 0 8px;
  padding: 0;
  font-size: 0.93rem;
  color: var(--muted);
}
.keylist li {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 2px 0;
}
.keylist .group {
  margin-top: 8px;
  font-weight: 600;
  color: var(--text);
}
.keylist .caps {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  width: 9.5em;
}
.small {
  font-size: 0.9rem;
}
</style>
