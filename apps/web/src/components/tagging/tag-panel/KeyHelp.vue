<template lang="pug">
  details.keys-help
    summary 快捷鍵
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
          kbd.wide Shift+1~5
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
  border-top: 1px solid var(--line);
  padding-top: 8px;
}
.keys-help summary {
  cursor: pointer;
  font-size: 0.85rem;
  color: var(--muted);
  margin-bottom: 8px;
}
/* shortcut list (the collapsed help at the bottom) */
.keylist {
  list-style: none;
  margin: 0 0 8px;
  padding: 0;
  font-size: 0.85rem;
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
  font-size: 0.8rem;
}
</style>
