# Web styling conventions

Tailwind v4 (theme + utilities only, **no Preflight**) sits next to the existing CSS. Layer order, lowest to highest:
`theme < base < components < utilities`, then every unlayered rule (all `<style scoped>` blocks) beats all of them.

## Which tool for what

| Need | Use |
| --- | --- |
| One-off spacing, flex, colour on a new screen | utility classes (`.flex.gap-2.text-muted`, `class="md:flex w-1/2"` in pug) |
| Colours | tokens only: `bg-surface text-fg text-muted border-line text-accent text-danger bg-ok-bg` ... (they read the CSS variables, so dark mode just works) |
| Reused widget (button, ...) | a BEM class in `@layer components` in `src/style.css` (`.btn`, `.btn--primary`, `.btn--danger`, `.btn--link`) |
| Component-specific look | `<style scoped lang="scss">`, nested; select by element where you can, and name a class only when it carries a state or is reused |
| A panel or menu that opens from a button | `FloatingPanel.vue` (a floating panel on a wide screen, a centred dialog on a narrow one) or `floatNextTo` from `lib/floating.ts` for a menu; never position it by hand |

## Stacking

Use the `--z-*` variables in `style.css` (`--z-sticky`, `--z-menu`, `--z-panel`, ...) instead of raw numbers. A native `<dialog>` opened with `showModal()` is in the top layer, above all of them.

## Naming scoped classes

`block` = the component's kebab-case name, then `block__element`, `block--modifier` (e.g. `quick-tags__grid`, `users-panel__reset-row`).
Never name a class after a Tailwind utility (`grid`, `grow`, `block`, `inline`, `hidden`, `container`, ...): Tailwind generates the utility for the
token and it leaks into your component. After a build run `node apps/web/scripts/check-class-collisions.mjs`.

## User feedback: no native dialogs

Never call `window.confirm` / `alert` / `prompt`.

- Ask before something destructive: `await askConfirm({ title, message: ["..."], confirmLabel, danger: true })` from `@/lib/confirm` (resolves `true` / `false`; Escape and the backdrop cancel; focus starts on the cancel button). `ConfirmDialog.vue` is mounted once in `App.vue`.
- Tell the user something worked: `toast("已儲存")` from `@/lib/toast` (auto-dismisses, click to close; `toast(text, "error")` for the red variant). `ToastHost.vue` is mounted once in `App.vue`. Errors that need a decision stay inline banners.

## Pitfalls

- A utility loses to a scoped rule on the same property. When you convert an element to utilities, delete its scoped rule.
- pug's `.a.b` shorthand cannot express `md:flex` or `w-1/2`; use `div(class="md:flex w-1/2")`.
- Preflight is off on purpose (buttons, headings, lists, inputs rely on browser defaults). Revisit later.

## Form controls share one height

`--control-h` (2.4rem, in `style.css`) is the height of every single-line `input` (not check boxes, radios, range, colour, file) and `select`, set once with `:where()` so a component can still size its own. The segmented buttons in the tagging form and the species picker use the same variable, so a text box, a select and a segmented control side by side line up. Do not give a control its own `height` or vertical padding to match another: change the variable.

The action buttons share it too (as a `min-height`): `button.primary`, `button.danger`, `.btn` (not `.btn--link`), a plain classless button inside a `form`, `footer`, dialog, `.actions`, `.dialog-actions` or `.ask`, and a plain button next to a `.primary` or `.danger` one. A button with a class of its own (a pill, a tab, a filter, an icon, a menu item) and `.link` keep the size their component gives them; to make one of those match the controls, use `min-height: var(--control-h)` in its component.
