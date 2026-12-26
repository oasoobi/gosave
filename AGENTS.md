This is an Expo/React Native mobile application for **iOS only**. Prioritize mobile-first patterns, performance, and iOS-native quality. Android and Web compatibility code is not needed — do not add `Platform.OS === 'android'` branches, `.web.tsx` variants, Web fallbacks, Android `elevation`, etc. (some template `.web.tsx` files and `android`/`web` scripts remain in the repo; leave them alone unless asked to clean up).

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

This project uses Bun (`bun.lock` present), so use `bunx` instead of `npx`.

```bash
bunx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
bunx expo start              # start the dev server
bunx expo lint               # lint
bunx tsc --noEmit            # typecheck
bunx expo-doctor             # diagnose dependency and config issues
bunx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done. Use `bunx expo run:ios` for a local native build (the app is iOS only).

## Styling — NativeWind v5 + Tailwind CSS v4

The app uses NativeWind v5 (`5.0.0-rc.2`, built on `react-native-css` v4) with Tailwind CSS v4.

- Style components with `className` on React Native primitives (`View`, `Text`, `Pressable`, `ScrollView` — which also takes `contentContainerClassName`). **Do not create new `StyleSheet.create` stylesheets**; migrate existing ones to `className` when you touch a file.
- Use the theme tokens from `src/global.css` (`@theme inline`) instead of hardcoded app colors: `bg-background`, `bg-background-element`, `bg-background-selected`, `text-text`, `text-text-secondary` (and `border-background-selected`, …). They read CSS variables that follow the system light/dark appearance, so one class covers both modes. `ThemedView` accepts `type` + `className`; `ThemedText` accepts `themeColor` + `className`.
- Spacing and sizes are rem-based with `1rem = 14px` in `react-native-css` (not 16px): `p-4` = 14px, `gap-2` = 7px. For exact dimensions use arbitrary px values such as `px-[16px]`, `rounded-[22px]`, `h-[48px]`.
- Use `style` only where it is actually needed:
  - dynamic runtime values — Reanimated `useAnimatedStyle`, `Animated` transforms/opacity, `useSafeAreaInsets()` padding, `onLayout`-measured widths
  - components/props that do not take `className` — `expo-image` `Image`, `expo-symbols` `SymbolView`, `expo-video` `VideoView`, `react-native-webview` `WebView`, SwiftUI `Host` / `@expo/ui` props, and `expo-glass-effect` `GlassView` used directly (import the styled `GlassView` from `@/components/glass-view`, or `styled(GlassView, { className: 'style' })` from `react-native-css`, to use `className`)
  - `StyleSheet.hairlineWidth` — `border-b-[length:hairlineWidth()]` (the `length:` type hint is required for border widths)
  - iOS system colors — arbitrary values like `text-[platformColor(systemRed)]`, `bg-[platformColor(secondarySystemBackground)]`
- Pressed states: `active:opacity-55` on `Pressable` (react-native-css wires the active state); use a `style={({ pressed }) => ...}` callback only when the pressed style depends on other props.
- Tailwind scans source text, so dynamic class names must appear as complete literal strings (e.g. `` className={`... ${disabled ? 'opacity-40' : ''}`} ``); never build a class name by concatenating fragments.
- NativeWind v5 RC wiring (already set up — don't break it): `metro.config.js` wraps the Expo config with `withNativewind`, `src/app/_layout.tsx` imports `@/global.css`, `nativewind-env.d.ts` references `nativewind/types`, and `src/global.css` defines the theme variables.

## UI — Liquid Glass

Prefer Liquid Glass for buttons, bars, pills, menus, and floating UI where a glass surface fits.

- React Native side: `expo-glass-effect` `GlassView` (use the styled `GlassView` from `@/components/glass-view` so it accepts `className`) with `glassEffectStyle` and `isInteractive`. Gate on `isLiquidGlassAvailable()` / `isGlassEffectAPIAvailable()` and keep a plain-`View` fallback with a translucent background (`bg-[#78788052]`, `bg-[rgba(120,120,128,0.32)]`, …).
- Native SwiftUI side (`@expo/ui/swift-ui`): `buttonStyle("glass")` for standalone round glass buttons, `buttonStyle("plain")` for buttons embedded inside a glass container, and `presentationDetents(...)` for sheets.
- Do not double the glass: a button inside a `GlassView` capsule must not draw its own glass — use `buttonStyle("plain")`, `variant="embedded"`, or a plain `Pressable`. Reference implementations: `src/components/selection/selection-bottom-bar.tsx`, `src/components/home/header-action-capsule.tsx`, `src/components/collection-menu-button.tsx`, `src/components/ui/downloadToast.tsx`.
- Gotcha: `GlassView` permanently loses `UIGlassEffect` if any ancestor view has `alpha <= 0.02`. Never fade a `GlassView` (or its ancestor) to transparent to hide it — keep the glass surface opaque and animate the inner content or the container width instead (see `src/components/home/header-action-capsule.tsx`).

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples. The unsigned iOS IPA is also built by `.github/workflows/ios-unsigned-ipa.yml`.
Docs: https://docs.expo.dev/eas/index.md

## Rules

- If `ios/` does not exist, it is generated (Continuous Native Generation). Never create or edit `ios/` by hand — configure native behavior in `app.json`, `app.config.ts`, and config plugins. Android and Web are not targets for this app.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `bunx expo run:ios` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md
- Tests are standalone Bun scripts, not Jest:
  - Run each script under `src/lib/tests/*.ts` and `src/engine/tests/*.ts` with `bun <file>` (e.g. `bun src/lib/tests/multi-select.ts`). `src/engine/tests/engine.ts` requires a URL argument (`bun src/engine/tests/engine.ts <url>`).
  - `bunx tsc --noEmit` for typechecking, then compare against the baseline on `origin/master` (5 existing errors: `app.config.ts` node types, the `@/global.css` side-effect imports in `src/app/_layout.tsx` and `src/constants/theme.ts`, `animated-icon.module.css` in `src/components/animated-icon.web.tsx`, and TS2590 in `src/components/selection/selection-bottom-bar.tsx`). `src/lib/tests/multi-select.ts:127` also has 1 known failure (`getSelectAllLabel: all selected` expects `解除`, implementation returns `すべてを選択解除`). Don't treat these pre-existing issues as regressions; don't fix them unless asked.
