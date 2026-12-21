import { createApp, h } from "vue";
import { createRouter, createWebHistory } from "vue-router";
import App from "./App.vue";
import UiProvider from "./components/shared/UiProvider.vue";
import { isDark } from "./lib/theme";
import "./style.css";

// One catch-all route: App.vue owns what is on screen and keeps it in step with the address (see lib/routes.ts).
const router = createRouter({
  history: createWebHistory(),
  routes: [{ path: "/:pathMatch(.*)*", component: { render: () => null } }],
});

createApp({
  render: () => h(UiProvider, { dark: isDark.value }, () => h(App)),
}).use(router).mount("#app");
