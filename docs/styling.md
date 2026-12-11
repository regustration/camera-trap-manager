# Web styling conventions

Tailwind v4 (theme + utilities only, **no Preflight**) sits next to the existing CSS. Layer order, lowest to highest:
`theme < base < components < utilities`, then every unlayered rule (all `<style scoped>` blocks) beats all of them.

## Which tool for what

| Need | Use |
| --- | --- |
| One-off spacing, flex, colour on a new screen | utility classes (`.flex.gap-2.text-muted`, `class="md:flex w-1/2"` in pug) |
| Colours | tokens only: `bg-surface text-fg text-muted border-line text-accent text-danger bg-ok-bg` ... (they read the CSS variables, so dark mode just works) |
| Reused widget (button, ...) | a BEM class in `@layer components` in `src/style.css` (`.btn`, `.btn--primary`, `.btn--danger`, `.btn--link`) |
| Component-specific look | `<style scoped>` with BEM-flavoured names |

## Naming scoped classes

`block` = the component's kebab-case name, then `block__element`, `block--modifier` (e.g. `quick-tags__grid`, `users-panel__reset-row`).
Never name a class after a Tailwind utility (`grid`, `grow`, `block`, `inline`, `hidden`, `container`, ...): Tailwind generates the utility for the
token and it leaks into your component. After a build run `node apps/web/scripts/check-class-collisions.mjs`.

## Pitfalls

- A utility loses to a scoped rule on the same property. When you convert an element to utilities, delete its scoped rule.
- pug's `.a.b` shorthand cannot express `md:flex` or `w-1/2`; use `div(class="md:flex w-1/2")`.
- Preflight is off on purpose (buttons, headings, lists, inputs rely on browser defaults). Revisit later.
