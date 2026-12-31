# Game assets: pixel sprites and 3D model packs

**Verification:** everything here was read from the code (`src/engine/producttypes/sprites.ts`, `src/engine/producttypes/models.ts`) on 2026-12-21 (VERIFIED, code). Neither type was made in a running copy for this chapter, and neither has been seen on the Mac yet: the **Catalog & checks** screen shows whether it has. Every setting, with its default and range, is also in the generated [product catalog](../../PRODUCT_CATALOG.md#game-assets).

Both types are in the **Game Assets** category, which packs only with itself. Neither has a built-in price, so a listing starts at **$4.99**, the app's last-resort price, until you set one in Settings → Selling → Marketplaces.

## 2D pixel sprites (`pixel-sprites`)

### 1. What it makes
A pack of retro game sprites for people making games: creatures, spaceships, potions, robots or gems, or a mix. **8-bit** sprites are 16 × 16 pixels from one shared retro palette; **16-bit** sprites are 32 × 32, rounder and shaded. The app draws them itself from a seed (no AI, no cost).

### 2. Settings

| Setting | Controls | Range | Default |
| --- | --- | --- | --- |
| Style | 8-bit or 16-bit | 8-bit, 16-bit | 8-bit |
| Sprite kind | What the sprites are | creature, ship, potion, robot, gem, mixed | creature |
| Sprites | How many different sprites | 4 to 16 | 16 |
| Pixel scale | How much each PNG is scaled up, crisply | 1, 2, 4, 8 | 4 |
| Sheet columns | Sprites across the sprite sheet | 2 to 16 | 8 |
| Colour limit | The most colours one sprite may use before QA warns | 3 to 15, or empty | empty (8 for 8-bit, 15 for 16-bit) |
| Cover | Adds a cover page to the PDF | on or off | on |

### 3. AI or algorithm
Algorithm only. Each sprite has its own seed, so **Redraw this one** in the sprite studio picks a new one. You can also edit pixels by hand, draw a sprite from scratch, and add animation poses; each change makes a new version that is checked and approved like any other.

### 4. Files
Every sprite as its own transparent PNG, one sprite sheet, any animation strips, a Unity `.meta` file beside each PNG, a `.unitypackage` that drops them into a Unity project, and a PDF contact sheet with the license page.

### 5. Inspect before approving
QA checks the PNGs, the sprite sheet, the animation strips and the colour count per sprite (`sprite_png`, `sprite_sheet`, `sprite_animation`, `sprite_colours`). Look at the contact sheet: are the sprites distinct, and do the names fit?

## 3D models pack (`model-pack`)

### 1. What it makes
Your own 3D models (`.glb`, `.gltf`, `.obj`, `.fbx`) sold as they are. The app does not draw or convert models. It is made only from **Imports → 3D models**, never from the New product form.

### 2. Settings

| Setting | Controls | Range | Default |
| --- | --- | --- | --- |
| Models | Which models from the 3D models shelf, in order | up to 20 | none (picked on Imports) |
| Cover | Adds a cover page to the PDF | on or off | on |

### 3. AI or algorithm
Neither. The names start as "Model 1", "Model 2" and so on; change them in the product's words. The figures on the contact sheet (triangles, vertices, materials, textures, animations, size) are read from the files themselves.

### 4. Files
Your model files, named after each model, a `.unitypackage`, and a PDF contact sheet with up to six models per page, any pictures you supplied from your own 3D tool, and the license page.

### 5. Inspect before approving
Check each model's name and note, and that the figures on the sheet look right for the file. A model the app could not inspect says "not inspected".

---
**Previous:** [Log sheets and forms](07-sheets-and-forms.md) · **Next:** [Part D: lessons](../D-lessons/00-the-twelve-practice-briefs.md)
