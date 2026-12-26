// The look stands in src/tokens.css; every other style sheet only names it. What the old sheets still do wrong is counted in scripts/design/exceptions.json.
const layout = ["width", "height", "min-width", "min-height", "max-width", "max-height", "top", "right", "bottom", "left", "margin", "padding", "font-size", "line-height", "flex-basis", "grid-template-columns", "grid-template-rows"];
const paint = ["background", "background-color", "background-position", "box-shadow", "color", "border-color", "filter", "backdrop-filter", "border-radius"];
export default {
  plugins: ["stylelint-declaration-strict-value", "stylelint-high-performance-animation"],
  rules: {
    "color-no-hex": true,
    "color-named": "never",
    "function-disallowed-list": ["rgb", "rgba", "hsl", "hsla", "oklch", "oklab", "lch", "lab"],
    "scale-unlimited/declaration-strict-value": [["/color$/", "fill", "stroke", "background", "border-radius", "z-index", "font-size", "font-family", "font-weight"], { ignoreValues: { "": ["inherit", "initial", "unset", "transparent", "currentColor", "none", "auto", "0", "100%", "normal", "Canvas", "CanvasText", "ButtonText", "Highlight", "HighlightText", "GrayText", "Mark"] }, disableFix: true }],
    "plugin/no-low-performance-animation-properties": [true, { ignore: "paint-properties", severity: "error" }],
    "declaration-property-value-disallowed-list": {
      "/^transition(-property)?$/": ["/\\ball\\b/", new RegExp(`(^|[\\s,])(${[...layout, ...paint].join("|")})([\\s,]|$)`)],
      "will-change": ["/backdrop-filter/"],
      "scrollbar-width": [/^(?!none)/],
    },
    "at-rule-disallowed-list": ["property"],
  },
  overrides: [
    { files: ["src/tokens.css"], rules: { "color-no-hex": null, "function-disallowed-list": null, "scale-unlimited/declaration-strict-value": null } },
    // One guard for engines that cannot be styled otherwise (blueprint 4.3).
    { files: ["src/base/scrollbars.css"], rules: { "declaration-property-value-disallowed-list": null } },
  ],
  ignoreFiles: ["src/vendor/**", "dist/**", "node_modules/**"],
};
