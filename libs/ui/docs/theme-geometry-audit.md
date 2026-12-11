# Theme geometry audit

This source comparison uses the `restyle-demo` branch as the shadcn reference. Tailwind sizes below assume a 16 px root font. Both hosts use the shared MUI theme, but VS Code can provide its own font family and size.

| Control              | Demo                                            | Current MUI theme                                          |
| -------------------- | ----------------------------------------------- | ---------------------------------------------------------- |
| Default button       | 28 px high, 8 px horizontal padding, 12 px text | 28 px minimum height, 10 px horizontal padding, 13 px text |
| Small / large button | 24 / 32 px high                                 | 24 / 32 px minimum height                                  |
| Input                | 28 px high, 8 px horizontal padding             | 28 px minimum height, 8 px input padding                   |
| Select trigger       | 28 px default, 24 px small                      | Input root uses 28 px default, 24 px small minimum height  |
| Menu item            | 28 px minimum height, 8 px horizontal padding   | 28 px minimum height, 8 px horizontal padding              |
| Font                 | Inter Variable                                  | System font on desktop; Host font when matching VS Code    |

No global spacing or MUI geometry changes were made from this source comparison. The different button padding and font sizes need rendered comparison before a targeted adjustment. The demo imports Inter; VS Code's webview CSP does not currently allow bundled fonts. Do not change the Host font without checking accessibility and Host compatibility.

The desktop and VS Code production bundles build, but the source comparison does not measure rendered geometry. Visual comparison, focus rings, high-contrast themes, and CSP behavior in both live hosts remain unverified.
