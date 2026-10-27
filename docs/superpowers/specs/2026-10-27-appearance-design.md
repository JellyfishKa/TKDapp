# Appearance: text size, colour and theme per device (0.8.9)

## Why
A coach often has no logo or website of their own, but wants the app to look like theirs. The federation administrator
already sets the federation name, logo and two colours for everyone (FederationTheme). Coaches need a personal choice
on top of that, without typing colour codes.

## Decided by the owner (2026-10-27)
- Each person chooses only for themselves; nobody else sees it.
- The choice lives on the device (phone or browser) only; it is not synced through the server, and every device is set up separately.
- In scope now: text size, colour, theme. Not now: hiding or reordering sections, federation reference data.

## What the person sees
«Аккаунт» → «Оформление»:
- **Тема**: «Как в системе» (default), «Светлая», «Тёмная».
- **Цвет**: «Как у федерации» (default: the federation's primary/secondary colours, as today) or one of 6–8 ready sets
  (e.g. синий, бирюзовый, зелёный, фиолетовый, красный, оранжевый, графитовый). No colour codes.
- **Размер текста**: «Обычный» (default), «Крупный».
- The change applies at once, with no restart, on Android and on the web (tkdrm.ru/app).
- The federation logo stays where it is; without a logo the «ТКД» badge uses the chosen colour.
- «Сбросить приложение» / «Сменить федерацию» also reset appearance to the defaults.

## Rules
- Every ready set has a light and a dark variant. Text and icons on the accent and the accent on the page background
  must reach WCAG AA contrast (4.5:1 for text, 3:1 for large text and controls); a test checks every set in both themes.
- Status colours (оплачено / частично / долг / не оплачено), danger and success keep their meaning and have their own
  dark variants with the same contrast rule.
- Body text never uses the accent colour (as today: readableAccent / foregroundOn).
- «Крупный» scales the type scale (about ×1.15–1.2) and keeps layouts usable at phone width (no clipped buttons).
- One source of truth for the palette: a theme context; screens read colours and type sizes from it instead of
  importing static tokens.

## Left to the builder
- How screens get theme-aware styles (e.g. a `makeStyles(theme => StyleSheet.create(...))` hook, applied by a codemod).
- Exact palettes and the scale factor, within the rules above.
- Where the setting is stored on each platform (the existing local storage layer).
