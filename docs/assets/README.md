# README hero image

[Workspace overview](../../README.md)

The workspace README shows `hero-dark.png` or `hero-light.png`, which are screenshots of [hero.html](hero.html) in its dark and light themes. The [pi-subagents banner](../../packages/extensions/pi-subagents/docs/assets/README.md) uses the same fonts, colours, and logo.

## Re-render the screenshots

Run this from the repository root with Google Chrome installed:

```sh
for theme in dark light; do
  google-chrome --headless=new --hide-scrollbars --force-device-scale-factor=2 \
    --window-size=1280,440 --default-background-color=00000000 \
    --screenshot="docs/assets/hero-$theme.png" "file://$PWD/docs/assets/hero.html?theme=$theme"
done
```

## Design

- The colours follow the dark and light tokens of pi.dev. In `hero.html`, `:root` holds the dark tokens and `:root[data-theme="light"]` holds the light tokens.
- Departure Mono is drawn on an 11 px grid, so its font sizes are multiples of 11 px, which keeps its pixels sharp.
- The diff in the sample session reproduces the diff panel of pi-tool-display: tinted strips, tinted changed rows, and one column of padding.
- The Pi logo is `https://pi.dev/logo-auto.svg`, cropped to its artwork.
- The [hero font files and their licence](fonts/README.md) are in `fonts/`.

## Website copies

The [website](../../apps/website/README.md) copies the sample session in [session-panel.tsx](../../apps/website/src/components/session-panel.tsx), and its [styles.css](../../apps/website/src/styles.css) loads the fonts from `fonts/` and uses the same colour tokens. When you change the sample session, the fonts, or the colours, change the website too.
