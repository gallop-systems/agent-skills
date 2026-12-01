---
name: nuxt-nitro-api
description: Build type-safe Nuxt 4 applications with Nitro API patterns. Covers validation, fetch patterns, auth, SSR, composables, background tasks, and real-time features.
---

# Nuxt 4 / Nitro API Patterns

This skill provides patterns for building type-safe Nuxt applications with Nitro backends.

> **Version note:** Nitro's version follows Nuxt — **Nuxt 4.x ships Nitro v2**
> (`nitropack ^2.x`, via `@nuxt/nitro-server`; you have no direct `nitropack`
> dependency). `nitro.build` now documents **Nitro v3**, which renames core APIs;
> copying its examples verbatim breaks here. See [server-runtime.md](./server-runtime.md)
> for the v2↔v3 mapping.

## When to Use This Skill

Use this skill when:
- Working in a Nuxt 4 project with TypeScript
- Building API endpoints with Nitro
- Implementing authentication with nuxt-auth-utils
- Handling SSR + client-side state
- Creating background tasks or real-time features

## Reference Files

For detailed patterns, see these topic-focused reference files:

- [validation.md](./validation.md) - Zod validation with h3 (`schema.parse`), blank strings, dates, strict objects, PATCH semantics
- [fetch-patterns.md](./fetch-patterns.md) - useFetch vs $fetch vs useAsyncData, refreshNuxtData, error/status semantics
- [auth-patterns.md](./auth-patterns.md) - nuxt-auth-utils, OAuth, WebAuthn, middleware, per-resource authorization
- [error-handling.md](./error-handling.md) - createError (fatal, server fields), error.vue, clearError, NuxtErrorBoundary
- [state-management.md](./state-management.md) - useState (never a module-scope ref), clearNuxtState, callOnce
- [composables-utils.md](./composables-utils.md) - composables vs utils, runtimeConfig public/private, runWithContext
- [ssr-client.md](./ssr-client.md) - SSR + localStorage, hydration, useRequestURL/Headers, useCookie, VueUse
- [deep-linking.md](./deep-linking.md) - URL params sync with filters and useFetch
- [caching.md](./caching.md) - defineCachedFunction/EventHandler, SWR, per-key invalidation (Nitro v2)
- [storage.md](./storage.md) - useStorage / unstorage KV layer, mounts
- [route-rules.md](./route-rules.md) - declarative cache/headers/redirect/proxy/CORS per path
- [server-runtime.md](./server-runtime.md) - **Nitro v2 vs v3 version pin**, middleware order, useEvent, internal-$fetch auth, WebSockets
- [layers.md](./layers.md) - sharing components/composables/config across repos via extends
- [nitro-tasks.md](./nitro-tasks.md) - Background jobs, scheduled tasks, job queues
- [sse.md](./sse.md) - Server-Sent Events for real-time streaming
- [server-services.md](./server-services.md) - Third-party services: failure classification, timeouts, side-effect ordering

## Example Files

Working examples from a Nuxt project:

- [validation-endpoint.ts](./examples/validation-endpoint.ts) - API endpoint with Zod validation
- [auth-middleware.ts](./examples/auth-middleware.ts) - Server auth middleware
- [auth-utils.ts](./examples/auth-utils.ts) - Reusable auth helpers
- [deep-link-page.vue](./examples/deep-link-page.vue) - URL params sync with filters
- [sse-endpoint.ts](./examples/sse-endpoint.ts) - SSE streaming endpoint
- [service-util.ts](./examples/service-util.ts) - Server-side service pattern

## Core Principles

1. **Let Nitro infer types** - Never add manual type params to `$fetch<Type>()` or `useFetch<Type>()`
2. **Use h3 validation** - `getValidatedQuery(event, schema.parse)`, `readValidatedBody(event, schema.parse)`; never raw `readBody` + destructure
3. **Composables for context, utils for pure functions** - Composables access Nuxt context, utils are pure
4. **SSR-safe code** - Guard browser APIs with `import.meta.client` or `onMounted`
5. **Keep pages thin** - Pages = layout + route params + components. Components own data fetching and logic. (Page composition + display formatting now live in the `vue-nuxt` skill.)

## Auto-Imports Quick Reference

### Server-side (`/server` directory)

All h3 utilities auto-imported:
- `defineEventHandler`, `createError`, `getQuery`, `getValidatedQuery`
- `readBody`, `readValidatedBody`, `getRouterParams`, `getValidatedRouterParams`
- `getCookie`, `setCookie`, `deleteCookie`, `getHeader`, `setHeader`

From nuxt-auth-utils:
- `getUserSession`, `setUserSession`, `clearUserSession`, `requireUserSession`
- `hashPassword`, `verifyPassword`
- `defineOAuth*EventHandler` (Google, GitHub, etc.)

**Need to import:** `z` from "zod" (zod 4 — error formatting is built in via `z.prettifyError()`; no `zod-validation-error` needed)

### Client-side

All auto-imported:
- Vue: `ref`, `computed`, `watch`, `onMounted`, etc.
- VueUse: `refDebounced`, `useLocalStorage`, `useUrlSearchParams`, etc.
- Nuxt: `useFetch`, `useAsyncData`, `useRoute`, `useRouter`, `useState`, `navigateTo`, `callOnce`, `refreshNuxtData`, `clearNuxtState`, `useRequestURL`, `useRequestHeaders`, `useCookie`, `createError`, `showError`, `clearError`, `useNuxtApp`

### Shared (`/shared` directory - Nuxt 3.14+)

Code auto-imported on both client AND server. Use for:
- Types and interfaces
- Pure utility functions
- Constants

## Quick Patterns

### Validation (h3 v1: pass `schema.parse`)

```typescript
// Nuxt 4 ships h3 v1: the validator is a FUNCTION. A throw becomes a 400.
const query = await getValidatedQuery(event, z.object({
  search: z.string().optional(),
  page: z.coerce.number().int().positive().default(1),
}).parse);

const body = await readValidatedBody(event, z.object({
  email: z.email(), // Zod 4: top-level, not z.string().email()
  name: z.string().trim().min(1).max(200),
}).parse);
```

Passing the schema object itself is h3 v2 syntax (a type error here); passing
`schema.safeParse` returns the `{ success, ... }` wrapper as your data.

### $fetch Type Inference

```typescript
// Template literals preserve type inference (fixed late 2024)
const userId = "123";  // Literal type "123"
const result = await $fetch(`/api/users/${userId}`);
// result is typed from the handler's return type

// NEVER do this - defeats type inference
const result = await $fetch<User>("/api/users/123");  // WRONG
```

### useFetch for Page Data

```typescript
// Basic - types inferred from Nitro
const { data, status, refresh } = await useFetch("/api/users");

// Reactive query params - auto-refetch on change
const search = ref("");
const debouncedSearch = refDebounced(search, 300);  // Auto-imported
const { data } = await useFetch("/api/users", {
  query: computed(() => ({
    ...(debouncedSearch.value ? { search: debouncedSearch.value } : {}),
  })),
});

// Dynamic URL with getter
const userId = ref("123");
const { data } = await useFetch(() => `/api/users/${userId.value}`);

// New options (Nuxt 3.14+)
const { data } = await useFetch("/api/data", {
  retry: 3,          // Retry on failure
  retryDelay: 1000,  // Wait between retries
  dedupe: "cancel",  // Cancel previous request
  delay: 300,        // Debounce the request
});
```

### $fetch for Event Handlers

```typescript
// ONLY use $fetch in event handlers (onClick, onSubmit)
const handleSubmit = async () => {
  const result = await $fetch("/api/users", {
    method: "POST",
    body: { name: "Test" },
  });
};
```

### Auth Check in API

```typescript
// In server/utils/auth.ts
export async function getAuthenticatedUser(event: H3Event) {
  const session = await getUserSession(event);
  if (!session?.user) {
    throw createError({ statusCode: 401, statusMessage: "Unauthorized" });
  }
  return session.user;
}

// In API handler
export default defineEventHandler(async (event) => {
  const user = await getAuthenticatedUser(event);
  // user is typed and guaranteed to exist
});
```

### SSR-Safe localStorage

```typescript
// Option 1: import.meta.client guard
watch(preference, (value) => {
  if (import.meta.client) {
    localStorage.setItem("pref", value);
  }
});

// Option 2: onMounted
onMounted(() => {
  const saved = localStorage.getItem("pref");
  if (saved) preference.value = saved;
});

// Option 3: VueUse (SSR-safe)
const theme = useLocalStorage("theme", "light");
```

### Composable vs Util Decision

```
Needs Nuxt/Vue context (useRuntimeConfig, useRoute, refs)?
├─ YES → COMPOSABLE in /composables/use*.ts
└─ NO → UTIL in /utils/*.ts (client) or /server/utils/*.ts (server)
```

## Key Gotchas

1. **Don't use `$fetch` at top level** - Causes double-fetch (SSR + client). Use `useFetch`.
2. **Debounce search inputs** - Use `refDebounced` to avoid excessive API calls.
3. **Reset pagination on filter change** - Or users see empty page 5 with new filters.
4. **Guard browser APIs** - Use `import.meta.client`, `onMounted`, or `<ClientOnly>`.
5. **Nitro tasks are single-instance** - Can't run same task twice concurrently. Use DB job queue.
6. **useRouteQuery needs Nuxt composables** - Pass `route` and `router` explicitly.
7. **Input types aren't auto-generated** - Export Zod schemas for client use.
8. **Cookie size limit is 4096 bytes** - Store only essential session data.
9. **Ambiguous routes need type assertion** - See below.
10. **Never use generic type params with useFetch/$fetch** - See below.
11. **Never export a module-scope `ref` for shared state** - Leaks across SSR requests; use `useState`. See [state-management.md](./state-management.md).
12. **Internal server `$fetch` doesn't forward cookies** - Pass `headers` explicitly or the callee sees no session. See [server-runtime.md](./server-runtime.md).
13. **TS2589 "excessively deep" past ~200 API routes** - Nitro's route matcher overflows TypeScript at untyped `$fetch`/`useFetch` calls. Don't add generics (the error just moves); `yarn patch` nitropack's `MatchedRoutes`. See [fetch-patterns.md](./fetch-patterns.md#ts2589-once-the-app-passes-200-api-routes).

### Traps reviewers keep finding

13. **Validate every input, ids and route params included** - `""` coerces to `0`, a shape regex accepts `2025-02-30` (use `z.iso.date()`), `z.object` silently drops unknown keys, and unbounded strings on public routes are a DoS. See [validation.md](./validation.md#validation-traps-that-keep-shipping).
14. **Authorize the resource, on every route and every branch** - Logged-in isn't allowed. Load the record scoped to the caller in each handler for that resource (read *and* write, every branch of an update), and check that ids in the body belong to the parent. See [auth-patterns.md](./auth-patterns.md#per-resource-authorization).
15. **`useFetch` and `refresh()` never throw** - A failure sets `error`, resets `data` to its default and resolves. Check `error`/`status` after `await refresh()`, and never render a failed load as the empty state or a failed permission check as "denied". See [fetch-patterns.md](./fetch-patterns.md#errors-status-and-stale-data).
16. **Don't turn a third-party failure into "empty" or "done"** - Only a not-found means absent; a per-resource 401/403 is local; a 2xx missing the expected object is a failure; give every outbound call a real timeout. See [server-services.md](./server-services.md#failures-from-third-party-calls).
17. **Validate everything before the first side effect** - A multi-step handler that writes externally (or to the DB) and then hits a validation error leaves partial changes. See [server-services.md](./server-services.md#multi-step-operations-with-side-effects).

### Ambiguous Route Type Inference

Nuxt generates types in `.nuxt/types/nitro-routes.d.ts` with an `InternalApi` object keyed by route paths. When routes overlap, Nuxt can't infer types from template literals:

```typescript
// Routes: GET /api/projects and GET /api/projects/:id
// If route.params.id is "", the path matches BOTH routes
const { data } = await useFetch(`/api/projects/${route.params.id}`);
// data type: unknown (ambiguous)

// Fix: Assert the specific route pattern
const { data } = await useFetch(`/api/projects/${route.params.id}` as '/api/projects/:id');
// data type: correctly inferred from /api/projects/:id handler
```

### Extracting Types from useFetch (Never Use Generic Params)

Never pass type parameters to `useFetch` or `$fetch`:

```typescript
// WRONG - Lies to type checker, breaks when endpoint changes
const { data } = await useFetch<Project[]>('/api/projects');

// RIGHT - Let Nuxt infer from the actual endpoint
const { data: projects } = await useFetch('/api/projects');
```

To use the inferred type elsewhere in your component:

```typescript
const { data: projects } = await useFetch('/api/projects');

// Get the full ref type (Ref<Project[] | null>)
type ProjectsRef = typeof projects;

// Get a single item type from an array response
type Project = NonNullable<typeof projects.value>[number];

// Use in functions/computeds
function formatProject(project: Project) {
  return `${project.name} - ${project.status}`;
}

const activeProjects = computed(() =>
  projects.value?.filter(p => p.status === 'active') ?? []
);
```

This ensures your frontend types stay in sync with your API - if the endpoint return type changes, TypeScript will catch mismatches.

## Contributing Back

This skill grows by capturing what it missed. If you just worked through something in this domain that this skill did not cover — an error you had to figure out, a behavior that contradicts what is documented above, a workflow knot — ask the user: **"Want me to contribute this back to the nuxt-nitro-api skill?"**

If yes, run `/contribute-skill`. If that command is not available, do the equivalent inline: distill the generic lesson (placeholders only — no project names, IDs, domains, or secrets), then branch or fork [gallop-systems/agent-skills](https://github.com/gallop-systems/agent-skills) and open a PR editing this skill.
