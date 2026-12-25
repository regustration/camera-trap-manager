import type { GlobalThemeOverrides } from "naive-ui";

/** The amber of every 開始標記 button, for NButton (same values as --tag / --tag-text in style.css). */
export const tagButtonColors = (dark: boolean) =>
  dark ? { color: "#e0a94f", textColor: "#1c1302" } : { color: "#a9680f", textColor: "#ffffff" };

// The approved P7 palette. Naive UI derives colours in JS, so pass actual
// colours to its theme and expose the same values to custom controls in CSS.
export function createUiTheme(dark: boolean) {
  const primary = dark ? "#79d2ad" : "#21694e";
  const hover = dark ? "#9be6c7" : "#308060";
  const card = dark ? "#1a2520" : "#fffefb";
  const accent = dark ? primary : "#2a6e52";
  const muted = dark ? "#acbfb6" : "#5d6962";
  const overrides = {
    common: {
      fontFamily: 'system-ui, "Microsoft JhengHei", sans-serif',
      primaryColor: primary,
      primaryColorHover: hover,
      primaryColorPressed: dark ? "#54bb90" : "#18513c",
      primaryColorSuppl: hover,
      successColor: primary,
      warningColor: dark ? "#edbc6a" : "#985a08",
      // compact scale: controls 32px (28px small), body text 14px (13px in small controls)
      heightTiny: "22px",
      heightSmall: "28px",
      heightMedium: "32px",
      heightLarge: "38px",
      fontSizeSmall: "13px",
      fontSizeMedium: "14px",
      fontSizeLarge: "15px",
      borderRadius: "8px",
      borderRadiusSmall: "6px",
      cardColor: card,
      modalColor: card,
      borderColor: dark ? "#3d4e46" : "#d9ded6",
    },
    Button: { fontWeight: "600" },
    Progress: { fillColor: primary },
    Radio: {
      buttonColor: "transparent",
      buttonColorActive: accent,
      buttonTextColorActive: "var(--accent-text)",
      buttonTextColor: muted,
      buttonBorderColor: "transparent",
      buttonBorderColorActive: "transparent",
      buttonBorderRadius: "6px",
      buttonHeightMedium: "24px",
      buttonBoxShadowHover: "none",
    },
    // compact dialog and card headers (the default is 19/24px padding and an 18px title)
    Card: { borderRadius: "16px", paddingMedium: "10px 16px 12px", titleFontSizeMedium: "15px" },
    Form: { labelFontWeight: "600" },
  } satisfies GlobalThemeOverrides;

  const css = {
    "--ui-primary": primary,
    "--ui-accent": accent,
    "--ui-muted": muted,
    "--ui-canvas": dark ? "#111915" : "#f5f6f1",
    "--ui-paper": dark ? card : "#fffefa",
    "--ui-wash": dark ? "#233b31" : "#eaf3eb",
    "--ui-border": dark ? "#34463c" : "#dce2da",
    "--ui-control-h": overrides.common.heightMedium,
    "--ui-radius": overrides.common.borderRadius,
    "--ui-card-radius": overrides.Card.borderRadius,
    "--ui-font": overrides.common.fontFamily,
  };
  return { overrides, css };
}
