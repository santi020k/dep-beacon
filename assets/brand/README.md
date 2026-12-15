# Dep Beacon presentation assets

Echo pairs a mint status dot (`#7dfdec`) with two white arcs that form the D in
Dep Beacon. The arcs share a center and carry the signal out from the dependency.
Keep the indigo tile (`#393cdf`) for the app icon and favicon. The toolbar uses
the same paths in one color, with the dot and both arcs separated at 16 pixels.

Edit the mark in `packages/vscode-dep-beacon/resources/icon.svg` and the custom
lettering in `assets/brand/lettering.svg`. Run `pnpm run assets` to regenerate the logo,
favicon, toolbar and Marketplace icons, signal illustration, and README banners.
Then run `pnpm --filter @santi020k/dep-beacon-docs run generate:og` for social cards.

The editor showcase layers real screenshots over a decorative AI-generated plate.
AI does not generate or retouch dependency names, versions, diagnostics, or editor UI.
The screenshots contain only the repository's public sample workspace. Versions and
risk signals are a capture-time snapshot, not a current security report.

- `apps/docs/public/usage-preview.png`: VS Code sample-workspace capture.
- `apps/docs/public/zed-preview.jpg`: native Zed capture on 2026-10-07, using the
  user's installed editor and theme with real Dep Beacon inline hints and diagnostics.
- `beacon-backdrop.png`: original output from the built-in image generation tool.
- `apps/docs/public/images/beacon-backdrop.webp`: generated web delivery asset.

Keep each original capture's aspect ratio. To refresh, open
`examples/sample-workspace` in a separate editor window, wait for dependency analysis,
close unrelated panels and notifications, and capture only the demo window. Inspect
for private tabs or data before replacing the asset. Do not stage sample-manifest
changes made while demonstrating update actions.

## Backdrop prompt

Use case: stylized-concept. Asset type: decorative background plate behind authentic
editor screenshots on the Dep Beacon documentation website. Create a wide 16:9 abstract
editorial product backdrop: midnight navy graphite with a sculptural frosted-glass arc
catching pale sky blue and soft teal light, subtle satin material grain and quiet
dimensional shadows. The glass form hugs the outer left and upper edges, inspired by
a beacon's signal sweeping through space. Keep the center and lower right spacious,
calm and nearly uniform dark navy so a real rectangular code-editor screenshot can be
layered over it later. Restrained, refined developer-tool branding, tactile and minimal,
not neon sci-fi. Palette #0b1115 #102630 #7dd3fc #5eead4. No text, no letters, no logos,
no interface, no fake screenshots, no device, no stars, no people, no watermark.

## Website illustrations and marks

The light and dark homepage scenes are original pixel art made with ImageGen.
The night scene places a beacon on a coastal cliff in the right third of the frame.
The daylight edit keeps that composition while changing the sky and water.
Both are delivered from `apps/docs/public/images/` as WebP files. Keep the scene
decorative so all product information and actions remain accessible in HTML.

The GitHub and Zed marks in `apps/docs/src/icons` come from
[Simple Icons](https://github.com/simple-icons/simple-icons/tree/develop/icons).
The VS Code mark comes from [Devicon](https://github.com/devicons/devicon/tree/master/icons/vscode)
under the [MIT license](../../apps/docs/src/icons/devicon-LICENSE.txt).
