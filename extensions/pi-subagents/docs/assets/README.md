# README banner

[pi-subagents](../../README.md)

The pi-subagents README shows `banner-dark.png` or `banner-light.png`, which are screenshots of [banner.html](banner.html) in its dark and light themes. The banner uses the fonts, colours, and logo of the [README hero image](../../../../../docs/assets/README.md), and loads the fonts from `docs/assets/fonts/`.

## Re-render the screenshots

Run this from the repository root with Google Chrome installed:

```sh
for theme in dark light; do
  google-chrome --headless=new --hide-scrollbars --force-device-scale-factor=2 \
    --window-size=1280,400 --default-background-color=00000000 \
    --screenshot="packages/extensions/pi-subagents/docs/assets/banner-$theme.png" \
    "file://$PWD/packages/extensions/pi-subagents/docs/assets/banner.html?theme=$theme"
done
```

## Content

- The supervisor session on the right runs a shortened form of the example prompt in the [pi-subagents README](../../README.md).
- Each of the two task viewers on the left shows the end of one child's transcript, below a pi.dev header strip.
- The top row of each viewer reproduces the overflow border of Pi, which shows the number of rows above the visible rows.
- Each subagent card in the supervisor shows the last reply row of its child, and a wire joins that row to the child's reply row.

## Layout

- The supervisor panel reproduces the session panel of the README hero.
- The script makes the supervisor as tall as both viewers.
- The script sets the top padding of the supervisor so that its first card row is level with the reply row of the first child, which keeps the first wire straight.
- Each wire joins a reply row at the right edge of its viewer to the matching card row at the left edge of the supervisor. When the two rows are not level, the wire has a vertical segment in the middle of the gap.
- Reply rows run the full panel width, so that each wire meets them at the panel border.
- In the dark theme, reply rows use the 16% accent tint of the changed text in the README hero diff.
- In the light theme, reply rows use a 24% accent tint, because the light accent is low in chroma and needs a stronger tint to read as blue.
