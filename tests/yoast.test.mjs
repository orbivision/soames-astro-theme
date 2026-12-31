// node --test tests/yoast.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";

const bundle = await build({ entryPoints: ["src/lib/yoast.ts"], bundle: true, write: false, format: "esm" });
const { resolveSeo } = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
const base = { fullTitle: "Home | Site", title: "Home", description: "Fallback", image: "/default" };
const seo = { metaRobotsNoindex: "index", metaRobotsNofollow: "follow", robots: {} };
const image = url => url === "known" ? "/localized" : null;

test("disabled preserves the original title and image behavior", () => {
  const head = resolveSeo(undefined, base, image);
  assert.equal(head.fullTitle, base.fullTitle);
  assert.equal(head.image, base.image);
  assert.equal(head.twitterImage, null);
  assert.equal(head.robots, undefined);
});
test("resolved titles, blank fields, platform overrides and localized media", () => {
  const head = resolveSeo({ ...seo, title: "A &amp; B - Site", metaDesc: " ",
    opengraphTitle: "Share", twitterDescription: "<p>Short</p>",
    opengraphImage: { sourceUrl: "known" }, twitterImage: { sourceUrl: "external" } }, base, image);
  assert.equal(head.fullTitle, "A & B - Site");
  assert.equal(head.ogTitle, "Share");
  assert.equal(head.twitterTitle, head.fullTitle);
  assert.equal(head.description, base.description);
  assert.equal(head.twitterDescription, "Short");
  assert.equal(head.twitterImage, "/localized");
  assert.equal(head.image, "/localized");
  const long = "x".repeat(190);
  assert.equal(resolveSeo({ ...seo, metaDesc: long }, base, image).description, long);
});
test("restrictive robots win and malformed records stop builds", () => {
  assert.equal(resolveSeo(seo, { ...base, robots: "noindex" }, image).robots, "noindex");
  const head = resolveSeo({ ...seo, metaRobotsNoindex: "noindex", robots: { nosnippet: true } },
    { ...base, robots: "index, nofollow" }, image);
  assert.equal(head.robots, "nofollow, noindex, nosnippet");
  assert.throws(() => resolveSeo({}, base, image), /robots/);
});

async function loader(enabled) {
  const result = await build({
    entryPoints: ["src/lib/wp.ts"], bundle: true, write: false, format: "esm", platform: "node",
    define: { "import.meta.env": JSON.stringify({ SOAMES_YOAST: enabled }) },
  });
  return import("data:text/javascript;base64," + Buffer.from(result.outputFiles[0].contents).toString("base64"));
}

test("disabled makes no SEO request, enabled batches by type and rejects incomplete responses", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async (_, options) => {
    const { query } = JSON.parse(options.body);
    assert.doesNotMatch(query, /focuskw|canonical/);
    if (query.includes("documents(")) return Response.json({ errors: [{ message: "Unknown seo" }] });
    return Response.json({ data: { items: { nodes: [{ databaseId: 1, seo }] } } });
  });
  assert.equal(await (await loader(false)).getYoast(["pages", 1]), undefined);
  assert.equal(fetch.mock.callCount(), 0);
  const { getYoast } = await loader(true);
  assert.deepEqual(await getYoast(["pages", 1]), seo);
  await assert.rejects(getYoast(["pages", 2]), /Missing SEO record/);
  assert.equal(fetch.mock.callCount(), 1);
  await assert.rejects(getYoast(["documents", 1]), /Unknown seo/);
  assert.equal(fetch.mock.callCount(), 2);
});
