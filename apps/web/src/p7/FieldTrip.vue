<script setup lang="ts">
import { computed, nextTick, ref, watch } from "vue";
import { NButton, NCheckbox, NCheckboxGroup, NCollapse, NCollapseItem, NForm, NFormItem,
  NInput, NInputNumber, NModal, NProgress, NSelect, NSwitch, NTag, useMessage } from "naive-ui";
import { newInspection, results, sites, validateVisit } from "./model";
import Glyph from "@/components/shared/Glyph.vue";
import DateField from "@/components/shared/DateField.vue";
import IconLabel from "@/components/shared/IconLabel.vue";
import SegmentedChoice from "@/components/shared/SegmentedChoice.vue";
import StatusDot from "@/components/shared/StatusDot.vue";
import { afterMonths } from "@/lib/dates";
import Ridge from "./Ridge.vue";

const message = useMessage();
const records = ref(sites.map(site => ({ site, form: newInspection(), saved: false })));
const selected = ref(sites.slice(0, 4).map(s => s.id));
const draft = ref<string[]>([]);
const choosing = ref(false);
const list = computed(() => records.value.filter(r => selected.value.includes(r.site.id)));
const active = ref(selected.value[0]!);
const record = computed(() => list.value.find(r => r.site.id === active.value)!);
const form = computed(() => record.value.form);
const reached = computed(() => form.value.result !== "未到達");
const ongoing = computed(() => reached.value && form.value.status === "持續監測");
const saved = computed(() => list.value.filter(r => r.saved).length);
const tried = ref(false);
const error = computed(() => tried.value ? validateVisit(form.value) : "");
const intervalOptions = [1,2,3].map(value => ({ value, label: value + " 個月" }));
const resultOptions = results.map(value => ({ value, label: value }));
const options = (labels: string[]) => labels.map(label => ({ value: label, label }));
function suggest() {
  const v = form.value;
  v.next = v.day && ongoing.value ? afterMonths(v.day, v.months) : null;
}
function selectSite(id: string) {
  tried.value = false;
  active.value = id;
  nextTick(() => document.querySelector('.station[aria-pressed="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" }));
}
function applySites() {
  selected.value = [...draft.value];
  if (!selected.value.includes(active.value)) selectSite(selected.value[0]!);
  choosing.value = false;
}
function save() {
  tried.value = true;
  if (error.value) return;
  const r = record.value;
  r.saved = true;
  message.success(r.site.id + " 巡檢已暫存" + (ongoing.value ? " · 下次回收 " + form.value.next : ""));
  const next = list.value.find(item => !item.saved);
  if (next) selectSite(next.site.id);
  tried.value = false;
}
function attach(e: Event) {
  const input = e.target as HTMLInputElement;
  form.value.photos.push(...Array.from(input.files || []));
  input.value = "";
}
// Edits belong to the site even when changing tabs. A prior save needs reconfirmation.
for (const r of records.value) watch(r.form, () => { r.saved = false; }, { flush: "sync" });
</script>

<template>
  <main class="field-wrap">
    <section class="summit">
      <Ridge />
      <div>
        <span class="kicker">南溪野生動物調查</span>
        <h1>回收與巡檢</h1>
        <div class="inline-info"><Glyph name="calendar" :size="16"/>預定回收 2026/05/01 <i/> {{ list.length }} 個佈設</div>
      </div>
    </section>
    <div class="trip-layout">
      <aside class="sheet">
        <div class="aside-heading spread">
          <h2>本次出勤</h2>
          <NButton text type="primary" @click="draft = [...selected]; choosing = true">
            <IconLabel><Glyph name="edit" :size="15"/>調整佈設</IconLabel>
          </NButton>
        </div>
        <div class="progress-caption spread"><span>巡檢紀錄</span><b>{{ saved }} / {{ list.length }}</b></div>
        <NProgress type="line" :height="6" :percentage="100 * saved / list.length" :show-indicator="false" />
        <nav aria-label="巡檢佈設">
          <button v-for="r in list" :key="r.site.id" class="station" :aria-pressed="active === r.site.id" @click="selectSite(r.site.id)">
            <span class="camera-symbol"><Glyph :name="r.saved ? 'check' : 'camera'" :size="20"/></span>
            <span><strong>{{ r.site.id }}　{{ r.site.name }}</strong><small>{{ r.saved ? r.form.result + (r.form.next ? ' · 下次 ' + r.form.next.slice(5).replace('-', '/') : '') : '上次回收 ' + r.site.last.replaceAll('-', '/') }}</small></span>
            <Glyph name="next" :size="16"/>
          </button>
        </nav>
      </aside>
      <article class="sheet log">
        <div class="log-heading spread">
          <h2><Glyph name="pin" :size="21"/>{{ active }}　{{ record.site.name }}</h2>
          <StatusDot :tone="record.saved ? 'ok' : 'pending'">{{ record.saved ? '已暫存' : '待登記' }}</StatusDot>
        </div>
        <NForm :key="active" label-placement="top" :show-feedback="false" @submit.prevent="save">
          <div class="fields">
            <NFormItem label="出勤日期" required :validation-status="tried && !form.day ? 'error' : undefined">
              <DateField label="出勤日期" v-model="form.day" :invalid="tried && !form.day" @update:model-value="suggest"/>
            </NFormItem>
            <NFormItem label="回收結果">
              <SegmentedChoice v-model="form.result" label="回收結果" name="visit-result" :options="resultOptions" @update:model-value="suggest"/>
            </NFormItem>
          </div>
          <template v-if="reached">
            <div v-if="ongoing" class="fields">
              <NFormItem label="回收週期">
                <NSelect v-model:value="form.months" :options="intervalOptions" @update:value="suggest"/>
              </NFormItem>
              <NFormItem :validation-status="error && form.day ? 'error' : undefined">
                <template #label>下次回收日 <span class="hint">{{ form.day && form.next === afterMonths(form.day, form.months) ? '依週期建議' : '手動調整' }}</span></template>
                <DateField label="下次回收日" v-model="form.next" :invalid="!!error && !!form.day"/>
              </NFormItem>
            </div>
            <div v-else class="notice">此佈設將停止回收提醒。</div>
            <section class="maintenance">
              <h3>設備維護</h3>
              <div class="fields">
                <div class="toggle-box"><Glyph name="sd"/>更換 SD 卡<NSwitch v-model:value="form.sd" aria-label="更換 SD 卡"/></div>
                <div class="toggle-box"><Glyph name="battery"/>更換電池<NSwitch v-model:value="form.battery" aria-label="更換電池"/></div>
              </div>
              <NCollapse>
                <NCollapseItem title="設備異常、電量與現場照片">
                  <div class="fields extra-fields">
                    <NFormItem label="設備異常">
                      <NSelect v-model:value="form.issues" multiple clearable placeholder="選擇異常狀況" :options="options(['記憶卡已滿','記憶卡損壞','相機故障','相機遺失','相機移位'])"/>
                    </NFormItem>
                    <NFormItem label="佈設狀態"><NSelect v-model:value="form.status" :options="options(['持續監測','暫停調查','結束佈設'])" @update:value="suggest"/></NFormItem>
                    <NFormItem label="剩餘電量（%）"><NInputNumber v-model:value="form.power" :min="0" :max="100"/></NFormItem>
                    <NFormItem label="相機時間偏差（秒）"><NInputNumber v-model:value="form.offset"/></NFormItem>
                  </div>
                  <NButton dashed @click="($refs.photoInput as HTMLInputElement).click()">選擇現場照片</NButton> <small>僅顯示檔名，不會上傳</small>
                  <input ref="photoInput" hidden multiple type="file" accept="image/*" @change="attach"/>
                  <NTag v-for="(file, index) in form.photos" :key="index" closable @close="form.photos.splice(index, 1)">{{ file.name }}</NTag>
                </NCollapseItem>
              </NCollapse>
            </section>
          </template>
          <div v-else class="notice">未到達的佈設保留原訂回收期限，待下次補收。</div>
          <NFormItem label="巡檢備註">
            <NInput v-model:value="form.notes" type="textarea" :rows="2" placeholder="記錄現場環境、設備狀況或其他觀察…" />
          </NFormItem>
          <div v-if="error" role="alert" class="form-error">{{ error }}</div>
          <footer class="spread">
            <small>範例資料，重新整理後重設</small>
            <NButton type="primary" attr-type="submit" size="large">{{ list.some(r => !r.saved && r !== record) ? '儲存並前往下一站' : '儲存巡檢紀錄' }} <Glyph name="next" :size="16"/></NButton>
          </footer>
        </NForm>
      </article>
    </div>
    <NModal v-model:show="choosing" preset="card" title="調整出勤佈設" style="width: min(440px, 94vw)">
      <NCheckboxGroup v-model:value="draft">
        <div v-for="site in sites" :key="site.id" class="site-choice">
          <NCheckbox :value="site.id">{{ site.id }}　{{ site.name }} · {{ site.camera }}</NCheckbox>
        </div>
      </NCheckboxGroup>
      <template #footer>
        <div class="spread">
          <NButton @click="choosing = false">取消</NButton>
          <NButton type="primary" :disabled="!draft.length" @click="applySites">套用 {{ draft.length }} 個佈設</NButton>
        </div>
      </template>
    </NModal>
  </main>
</template>
