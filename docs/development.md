[← README](../README.md) · [Architecture](architecture.md) · [MCP](mcp.md) · [Memory](memory.md) · [Engineering](engineering.md) · [Design system](design-system.md) · **Development**

# Development notes

## Verification gates

```bash
npx tsc --noEmit && npx next lint
```

These two are the reliable gates. `next build`'s page-data step can fail with phantom
`/_document` / `/favicon.ico` `PageNotFoundError` while a dev server is running on Windows
(`.next` contention) — environmental, not a code error.

## Verifying without a browser

The stream is newline-delimited JSON, so `curl` is a first-class debugging tool. You can
confirm frame ordering (`working` → tool activity → text), the early generic tool label, or
a `[[hide_products]]` marker in the reassembled text without opening the app. Reassemble
the `text` frames with a `node -e` one-liner that `JSON.parse`s each line.

```bash
npm run dev > devlog.txt 2>&1 &
```

Then grep `devlog.txt` for `[/api/chat] memory injected:` — the `<memory>` block is logged
*before* the model call, so memory injection and gating stay verifiable even when the
Anthropic balance is exhausted (the turn then errors; that's expected, not a code fault).
`register few-shots injected: tanglish|sinhala` logs the same way; English logs nothing.

`/api/describe` can be curled directly with a sample `{name, description}` to eyeball the
polished output.

## Testing signed-in paths

Get a token, then send it as a bearer header alongside an `x-kapruka-session` header:

```bash
curl -X POST "$SUPABASE_URL/auth/v1/token?grant_type=password" -H "apikey:$ANON" -d '{"email":"demo@kapruka.test","password":"kapruka-demo-2026"}'
```

**Reseed afterwards.** Memory extraction and order capture *mutate* the demo account —
`npm run seed:demo` restores it to pristine (Kandy, Munchee, Amma with an eggless/nut
allergy, one past order).

## Probing a pure parser

Drop a throwaway `scripts/_probe-*.ts` importing the module via the `@/` alias and run it
with `npx tsx` (tsx does resolve the tsconfig path alias), then delete it. That's how the
tracking normalizer and the directive parsers were verified against edge payloads.

## Gotchas

- **Migrations are manual.** No CLI link in the repo, and the service-role REST key can't run DDL — paste each file into the Supabase dashboard SQL editor. Features degrade silently until theirs is applied.
- **Cold-load auth is briefly `loading`.** The sign-in button stays `disabled` until `getSession()` resolves, so a scripted click fired too early silently no-ops.
- **Framer animations aren't observable in a headless harness.** `AnimatePresence` transitions and animated values report stuck at their `initial`, and screenshots time out on the infinite loops. DOM reads (computed styles, text, element presence) are reliable; animated frames are not. Don't "fix" motion code based on a frozen-at-initial read — check it in a real browser.
- **Windows port 3000** can be held by a stray `node.exe`. Free it before restarting the dev server or running a build.
- **Sinhala script through Git Bash `curl`** survives only via `--data-binary @file` — an inline `-d` mangles it.
- **`Array.from`, not spread.** The TS target predates `downlevelIteration`, so spreading a `NodeListOf` fails `tsc`.
- **Git Bash `/tmp` ≠ native `python`'s `/tmp`** on Windows. Use `node` for JSON post-processing.

## House rules

- **Talk less.** Chat replies are short, warm, decisive. The UI carries the information — the system prompt enforces a brief intro and forbids re-listing products in prose.
- **Never fabricate a commerce fact.** Render only what the MCP returned. Never render the SEO `summary` field.
- **Budgets are enforced in the prompt.** A stated ceiling is passed as `max_price` *and* re-judged after (a loose match can slip the filter). For a split budget the agent allocates a per-item ceiling before searching, then shows an exact combined total against the cap.
- **New MCP-backed routes mirror `/api/product`** — direct call first, connector fallback second, normalized in a `lib/*.ts` (object on success, `"Error (code)"` string on failure).
- **Theme through tokens, never scattered hex.** No hardcoded API keys.

## Few-shot prompt sources

The full Sinhala and Tanglish example sets, with per-example review notes, live in
`prompts/few-shots-sinhala.md` and `prompts/few-shots-tanglish.md`. Edit those first, then
mirror the curated subset into the module-scope constants in `lib/fewshots.ts` — they must
never be assembled per-request, because byte-stability is what makes them cacheable.

> **Voice unverified.** The Sinhala and Tanglish registers have not yet had a native-speaker
> red-line. Treat them as a working draft.
