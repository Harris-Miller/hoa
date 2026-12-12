# Theme geometry audit

The `restyle-demo` branch is the shadcn reference. Tailwind sizes below assume a 16 px root font. MUI now uses a 4 px spacing unit, matching Tailwind's default spacing unit. The change affects every MUI `spacing` and `sx` spacing value, including layouts outside the controls below.

| Control              | Demo                                                      | MUI theme                                                 |
| -------------------- | --------------------------------------------------------- | --------------------------------------------------------- |
| Default button       | 28 px high, 8 px horizontal padding, 12 px text           | 28 px minimum height, 8 px horizontal padding, 12 px text |
| Small / large button | 24 / 32 px high                                           | 24 / 32 px minimum height                                 |
| Input                | 28 px high, 8 px horizontal padding                       | 28 px minimum height, 8 px input padding                  |
| Select trigger       | 28 px default, 24 px small                                | Input root uses 28 px default, 24 px small minimum height |
| Menu item            | 28 px minimum height, 8 px horizontal padding, 12 px text | 28 px minimum height, 8 px horizontal padding, 12 px text |
| Switch               | 28 × 16.6 px default, 24 × 14 px small                    | 28 × 16.6 px default, 24 × 14 px small                    |
| Font                 | Inter Variable                                            | Inter Variable; VS Code Host theme can override the font  |
| Common icons         | 14 px in buttons and menus, 16 px in content              | 14 px small, 16 px default; explicit sizes are retained   |

MUI's button, input, menu, chip, switch, radius, typography and spacing defaults were adjusted toward the demo. Switch inputs extend beyond the visible track to retain a larger pointer target. The VS Code webview CSP allows bundled font data and local font sources.

Settings navigation and session titles use 12 px text, the settings title uses 20 px, and user messages use 14 px. Composer text uses 14 px below 768 px and 12 px at wider viewports, matching the demo's textarea.

Assistant Markdown uses the demo's prose sizing: 18 px below 48 rem and 16 px at wider viewports. Headings and code scale from that prose size, while inline user-message Markdown retains the 14 px message size.

The desktop and VS Code production bundles build, but the source comparison does not measure rendered geometry. Visual comparison, focus rings, pointer targets, high-contrast themes, and CSP behavior in both live hosts remain unverified.
