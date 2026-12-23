# CLAUDE.md

Guidance for AI assistants working in **ordering-components** — the shared logic layer for Ordering/Finitless customer apps.

**Repository:** [Finitless-com/ordering-components](https://github.com/Finitless-com/ordering-components) (formerly `OrderingPlus/components` / `OrderingX/components`)

**Consumed as a git submodule** at `src/@/components` in consumer apps:

| Consumer | Platform | Submodule path |
|----------|----------|----------------|
| [website-marketplace-v26](https://github.com/Finitless-com/website-marketplace-v26) | Web SPA (customers) | `src/@/components` |
| [ordering-app-marketplace-v26](https://github.com/Finitless-com/ordering-app-marketplace-v26) | React Native (customers) | `src/@/components` |
| [ordering-app-driver-26](https://github.com/Finitless-com/ordering-app-driver-26) | React Native (drivers) | `src/@/components` |
| [ordering-app-business-v26](https://github.com/Finitless-com/ordering-app-business-v26) | React Native (business / stores) | `src/@/components` |

Changes here affect **every app** that embeds this submodule — keep them generic and backward-compatible.

## What this repo is

A **headless React layer**: controllers, React contexts, hooks, and the Ordering SDK. It contains **no app-specific UI skin**. Each consumer app (marketplace web/mobile, driver mobile, business mobile) provides styled `UIComponent` implementations in its own `src/ui` folder.

**Stack:** React (peer >=16; consumers use 18), functional components, React Hooks, ES modules. ESLint standard + react. **No styled-components** in this repo.

**Package manager for lint/tests:** `yarn lint` / `yarn test` (this repo's own scripts). Consumer apps use their own package managers (web: pnpm, mobile: yarn).

**Test suite (ORD-1084):** Vitest + jsdom. Run `yarn test`, `yarn test:coverage:summary`, `yarn lint:check`. CI Quality Gate on `main`/`production` with 70% average coverage on scoped include in `vitest.config.js`.

**CI docs:** `docs/ci-coverage-plan.md` (progress), `docs/TEST_BATCH_REGISTRY.md` (batch-by-batch test plan), `docs/BRANCH_PROTECTION.md`, `docs/CONSUMER_SUBMODULE.md`.

## Platform entry points

| Platform | Barrel import | OrderingProvider | Storage strategy |
|----------|---------------|------------------|------------------|
| **Web** (website-marketplace-v26) | Deep-import `~components/components/Feature` — **never** `src/index.js` | `src/contexts/OrderingContext` | `WebStrategy` (localStorage) |
| **React Native** (ordering-app-marketplace-v26, ordering-app-driver-26, ordering-app-business-v26) | `@components` alias → `native/index.js` — **never** `src/index.js` | `native/src/contexts/OrderingContext` | `NativeStrategy` (AsyncStorage) |

Both platforms share the same controllers in `src/components/*` and contexts in `src/contexts/*`. Platform-specific code lives only in `native/` (RN) and `webStrategy/` (web).

## Directory layout

```
src/
├── components/              # Controllers (~100+) — one folder per feature
│   ├── Cart/
│   ├── Checkout/
│   ├── LoginForm/
│   └── OrdersDashboardComponents/   # Dashboard/admin UI — NOT used by marketplace SPA
├── contexts/                # Global state (18 providers)
├── hooks/                   # Shared hooks (useGoogleMaps, useCartStudent…)
├── sdk/
│   ├── src/                 # TypeScript SDK source — edit here
│   └── lib/                 # Compiled JS output — do not hand-edit
├── utils/                   # Pure helpers
├── constants/               # Shared constants (timezones, etc.)
├── webStrategy/             # localStorage adapter for web apps
├── native/                  # React Native barrel + NativeStrategy + RN OrderingProvider
└── index.js                 # Web barrel re-export — consumers must NOT import this
```

## Controller pattern (mandatory)

Every feature component is a **controller** that:

1. Accepts `UIComponent` (required for rendering) plus domain props.
2. Uses contexts/hooks for state and API calls.
3. Returns **only** `<UIComponent {...computedProps} />` (or `null` while loading) — no layout markup of its own.

```js
import React, { useState, useEffect } from 'react'
import PropTypes from 'prop-types'
import { useOrder } from '../../contexts/OrderContext'
import { useConfig } from '../../contexts/ConfigContext'

export const ExampleFeature = (props) => {
  const { UIComponent, someProp } = props
  const [orderState, { updateProduct }] = useOrder()
  const [stateConfig] = useConfig()
  const [localState, setLocalState] = useState(null)

  // …effects, handlers, derived values…

  return (
    <>
      {UIComponent && (
        <UIComponent
          {...props}
          orderState={orderState}
          configs={stateConfig.configs}
          localState={localState}
          handleAction={handleAction}
        />
      )}
    </>
  )
}

ExampleFeature.propTypes = {
  UIComponent: PropTypes.elementType,
  someProp: PropTypes.string
}
```

### Rules for controllers

- **Spread `{...props}` into UIComponent** so the skin receives both passed-through and computed props.
- **PropTypes on the controller**, documenting `UIComponent` and public props.
- **No JSX beyond the UIComponent render** — no `<div>`, no styled-components, no CSS imports.
- **No consumer-specific branching** (e.g. "if marketplace v26") — use props or config from `useConfig()`.
- Handlers passed to UI should be named `handle*` or `on*` consistently with existing controllers.

### How consumers wire controllers

**Web** — in website-marketplace-v26 (`src/ui/src/components/ExampleFeature/index.js`):

```js
import { ExampleFeature as ExampleFeatureController } from '~components/components/ExampleFeature'

const ExampleFeatureUI = (props) => { /* styled JSX */ }

export const ExampleFeature = (props) => (
  <ExampleFeatureController {...props} UIComponent={ExampleFeatureUI} />
)
```

**React Native** — in ordering-app-marketplace-v26, ordering-app-driver-26, or ordering-app-business-v26 (`src/ui/src/components/ExampleFeature/index.tsx`):

```tsx
import { ExampleFeature as ExampleFeatureController } from '@components'

const ExampleFeatureUI = (props) => { /* styled-components/native JSX */ }

export const ExampleFeature = (props) => (
  <ExampleFeatureController {...props} UIComponent={ExampleFeatureUI} />
)
```

**Never** add presentation to the controller — the consumer's `UIComponent` owns all visual design.

## Contexts

All contexts live under `src/contexts/`. They are composed by `OrderingProvider` (`src/contexts/OrderingContext/index.js`).

| Context | Hook | Purpose |
|---------|------|---------|
| ApiContext | `useApi()` | Ordering SDK instance + setLanguage/setOrdering |
| SessionContext | `useSession()` | Auth, user, login/logout; emits `user_logged_in` (the user) and `user_logged_out` |
| OrderContext | `useOrder()` | Carts, order type, addresses, checkout state |
| ConfigContext | `useConfig()` | Project configs from API |
| LanguageContext | `useLanguage()` | `[state, t]` — translations dictionary + `t()` helper |
| EventContext | `useEvent()` | Analytics/event bus; the customer journey events are listed in `utils/journeyBusEvents` |
| UtilsContext | `useUtils()` | Formatting helpers (price, date, distance…) |
| ValidationsFieldsContext | `useValidationFields()` | Dynamic form validation rules |
| SiteContext | `useSite()` | Site metadata |
| CustomerContext | `useCustomer()` | Customer profile operations |
| BusinessContext | `useBusiness()` | Active business state |
| ToastContext | `useToast()` | Toast notifications |
| WebsocketContext | `useWebsocket()` | socket.io real-time |
| OrderingThemeContext | `useOrderingTheme()` | API-driven theme overrides |
| OptimizationLoadContext | — | First-load / optimize-load cache |
| ProductContext | — | Product detail scope |
| BillingContext | — | Billing (dashboard) |

**Provider tree order matters** — follow the nesting in `OrderingProvider` when adding new providers.

## Customer journey events

The customer journey is the set of standard events a client's own analytics project receives (store list and store viewed, product viewed, added and removed, checkout started, order placed, signed up, logged in).

- **Bus events from `SessionContext`:** `login` emits `user_logged_in` (payload: the user) and `logout` emits `user_logged_out`, only for a login or logout the customer's action makes. A session restored from storage and a cross-tab sync emit nothing. Both functions take `{ silent: true }` as a second argument for a session rewrite that is not a login or logout (the same customer's token or strategy changing); pass it whenever the customer is already logged in and stays so.
- **Sign up:** `singup_user` is emitted by the password sign up.
- **Catalog:** `src/utils/journeyEvents.js` (`toJourneyEvent`) is the one place that maps bus events to the standard events and their properties; `utils/journeyBusEvents` lists the bus events it reads. Add or change an event there, never in a consumer. A value that could not be obtained is not sent. Nothing personal beyond the customer's id may be added to an event: no name, email, phone or address.
- **`CustomerJourney`** (`src/components/CustomerJourney`) is a headless component that renders nothing. It listens to those bus events and sends them through a client the host passes: `track(name, properties, time)`, `identify(id)`, `reset()`, `register(properties)`. It must be mounted inside the event, session, order, config and customer providers. The host unmounts it, rather than passing a null client, to stop it; a client that is swapped for another is used from then on without registering again. `baseProperties` and `platform` are registered at start and after a reset only. Guests, staff users and an active customer-on-behalf session are never identified and send nothing. A customer is identified by id, and a `user_logged_in` for the id already identified sends no Logged In.
- **`createJourneyBuffer(emitter, { limit })`** (`utils/journeyBuffer`) keeps the last `limit` (50) journey events that happen before the client is ready. The host creates it before mounting `CustomerJourney` and passes it as `buffer`; the component drains it once at start and sends each entry with its original time, but with the order type, currency and pause state of the moment of the drain.

### webStrategy

`src/webStrategy/index.js` — `WebStrategy` class abstracting `localStorage`. Passed into providers that persist session/language/cart client-side. Other platforms (React Native) use different strategies in their consumer apps.

## Ordering SDK

- Import: `import { Ordering } from '../../sdk/lib/index'` (inside contexts) or via `useApi()`.
- Source of truth: `src/sdk/src/**/*.ts`. Compiled output in `src/sdk/lib/` and `src/sdk/lib-esm/`.
- **Edit TypeScript in `sdk/src/`**, then rebuild if the repo has a build step; do not patch `lib/` by hand unless you know the compile pipeline.
- Typical usage: `ordering.businesses().get()`, `ordering.orders(orderId).get()`, `ordering.translations().asDictionary().get()`.

ApiContext instantiates `new Ordering(settings)` from consumer `config.json` + worker overrides.

## i18n

- In controllers: `const [, t] = useLanguage()` then `t('LANG_KEY', 'English fallback')`.
- **Always provide a fallback string** — missing DB keys show the fallback.
- Placeholder tokens (`_attribute_`, `_from_`, `_to_`, `:amount:`) are replaced at runtime — preserve them verbatim.
- New keys added here may need export in consumer `i18n/generate.cjs` scans.

## Hooks (`src/hooks/`)

Shared logic extracted from controllers when reused across multiple components:

- `useGoogleMaps`, `useCartStudent`, `useSelectedStudent`, `useSchools`, `useSchoolStudents`
- `useDeliveryQuote(cart)`: the state of the cart's delivery quote for a screen (`calculating`, `ok`, `standard`, `blocked`). It reads a `pending` cart again (`refreshCart` of `OrderContext`), because the order options write leaves the quote pending. The rules of the quote live in `utils/deliveryQuote`. The refusals of a place reach the UI only with `returnQuoteRefusal` (`Checkout`) and `keepQuoteBlockedCarts` (`MultiCheckout`, `MultiCartCreate`); off, they are the alert they always were.

Add a hook when **two or more controllers** need the same logic. Keep one-off logic inside the controller.

## OrdersDashboardComponents

`src/components/OrdersDashboardComponents/` — controllers for the **admin/dashboard** app, not the customer marketplace SPA. They may contain more opinionated UI coupling. **Do not import these from marketplace apps** unless explicitly wiring a dashboard.

When fixing marketplace bugs, check you're editing the **customer** controller (e.g. `components/Cart/`), not a dashboard variant.

## Barrel export (`src/index.js`)

`src/index.js` re-exports every controller and context. **Consumer apps must never import from this barrel** — it pulls the entire SDK into the entry chunk (~3 MB regression). Consumers deep-import:

- `~components/components/Cart`
- `~components/contexts/OrderContext`

When adding a new export, add it to `index.js` for backward compatibility, but document deep-import paths for consumers.

## Adding a new controller — checklist

1. Create `src/components/NewFeature/index.js` following the controller pattern.
2. Add PropTypes including `UIComponent: PropTypes.elementType`.
3. Use existing contexts — don't create parallel state if `OrderContext`/`ConfigContext` already cover it.
4. Export from `src/index.js`.
5. In the consumer app, create `src/ui/src/components/NewFeature/index.js` + `styles.js` with the wired export.
6. Run `yarn lint` here; run `pnpm lint` + `pnpm build` in the consumer.

## Common LLM mistakes — avoid these

1. **Adding styled-components or CSS** — belongs in the consumer's `src/ui`.
2. **Importing from `src/index.js` barrel inside this repo's controllers** — use relative imports.
3. **Editing `sdk/lib/` instead of `sdk/src/`** — lib is generated.
4. **Marketplace-specific copy or layout in controllers** — pass data; let UIComponent render.
5. **Breaking UIComponent prop contracts** — adding/removing/renaming props breaks all consumer skins; deprecate gradually.
6. **Creating duplicate contexts** — extend existing ones.
7. **Using npm/pnpm in this repo** — lint script is `yarn lint`.
8. **Editing consumer repo files when tasked with submodule work** — and vice versa.
9. **Dashboard vs customer confusion** — verify the correct component folder.
10. **Forgetting `{...props}` spread** on UIComponent — skins lose passthrough props.

## Relationship to consumer apps

| Layer | Web (website-marketplace-v26) | Mobile marketplace | Mobile driver | Mobile business |
|-------|-------------------------------|--------------------|---------------|-----------------|
| Logic (this repo) | `src/@/components/src/` | `src/@/components/src/` | `src/@/components/src/` | `src/@/components/src/` |
| Presentation | `src/ui/` | `src/ui/` | `src/ui/` | `src/ui/` |
| Routes / screens | `src/pages/`, `src/App.js` | `src/pages/`, `src/navigators/` | `src/pages/`, `src/navigators/` | `src/pages/`, `src/navigators/` |
| Worker/SEO | `worker/` | N/A | N/A | N/A |

**Driver app note:** ordering-app-driver-26 reuses the same controller pattern but wires driver-specific skins (`OrdersListManager`, `AcceptOrRejectOrder`, `DriverMap`, `NewOrderNotification`, etc.) and passes driver order action keys (`acceptByDriver`, `rejectByDriver`, …) from pages. Do not add driver-only presentation here.

**Business app note:** ordering-app-business-v26 reuses the same controller pattern but wires business/store skins (`OrdersListManager`, `OrdersOption`, `OrderDetails/Business`, `StoresList`, `PrinterSettings`, `TicketPreview`, etc.) and passes business order action keys (`acceptByBusiness`, `rejectByBusiness`) plus `isBusinessApp: true` and `allowedLevels: [0, 2]` from pages. Do not add business-only presentation here.

When working **inside a consumer repo's submodule checkout**, treat edits as ordering-components PRs. Each consumer's `CLAUDE.md` forbids casual submodule edits — coordinate cross-repo changes explicitly.

## Conventions

- Functional components + hooks. ES modules.
- ESLint: `yarn lint` (`standard` + `plugin:react/recommended`).
- Relative imports within this repo (`../../contexts/OrderContext`).
- PropTypes on exported controllers.
- Branch naming in consumer apps: `feature/<LINEAR-ID>-<desc>`. Submodule follows its own repo workflow.
