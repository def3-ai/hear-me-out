import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { gzipSync } from "node:zlib";
import { test } from "node:test";
import express from "express";
import redirects from "follow-redirects";
import nodemailer from "nodemailer";
import addressparser from "nodemailer/lib/addressparser/index.js";
import { z } from "zod";
import { createInsertSchema } from "drizzle-zod";
import { pgTable, serial, text } from "drizzle-orm/pg-core";
import { zodResolver } from "@hookform/resolvers/zod";
import { fromError } from "zod-validation-error";

const require = createRequire(import.meta.url);
const expressRequire = createRequire(require.resolve("express"));
const storageRequire = createRequire(require.resolve("@replit/object-storage"));
const googleRequire = createRequire(storageRequire.resolve("@google-cloud/storage"));

test("the lockfile contains no affected versions, including nested copies", () => {
  const minimums = {
    "body-parser": "2.4.0",
    vite: "7.3.7",
    "follow-redirects": "1.16.2",
    zod: "4.6.6",
    uuid: "11.1.1",
    glob: "14.0.2",
    qs: "6.17.0",
    nodemailer: "10.1.4",
    lodash: "4.18.1",
    minimatch: "11.0.1",
    "fast-xml-parser": "5.11.3",
  };
  const lock = JSON.parse(readFileSync(new URL("../../package-lock.json", import.meta.url)));
  for (const [path, entry] of Object.entries(lock.packages)) {
    const name = path.split("node_modules/").at(-1);
    if (!(name in minimums)) continue;
    const actual = entry.version.split(".").map(Number);
    const minimum = minimums[name].split(".").map(Number);
    const difference = actual.map((n, i) => n - minimum[i]).find(n => n !== 0) ?? 0;
    assert.ok(difference >= 0 && !entry.version.includes("-"),
      `${path}@${entry.version} must be >= ${minimums[name]}`);
  }
});

test("oversized constrained collections fail before validating their elements", () => {
  let visits = 0;
  const element = z.string().superRefine(() => { visits++; });
  for (const [schema, value] of [
    [z.array(element).max(2), Array(1000).fill("entry")],
    [z.set(element).max(2), new Set(Array.from({ length: 1000 }, (_, i) => `${i}`))],
  ]) {
    const parsed = schema.safeParse(value);
    assert.equal(parsed.success, false);
    assert.equal(parsed.error.issues.length, 1);
    assert.equal(parsed.error.issues[0].code, "too_big");
    assert.equal(visits, 0);
  }
});

test("Zod 4 works with generated insert schemas, form errors and error formatting", async () => {
  const table = pgTable("dependency_test", {
    id: serial("id").primaryKey(),
    title: text("title").notNull(),
  });
  const schema = createInsertSchema(table).omit({ id: true });
  assert.deepEqual(schema.parse({ title: "Family story" }), { title: "Family story" });
  const result = schema.safeParse({ title: 123 });
  assert.equal(result.success, false);
  assert.match(fromError(result.error).message, /title/);
  const resolve = zodResolver(schema);
  const options = { fields: {}, shouldUseNativeValidation: false };
  const invalid = await resolve({ title: 123 }, {}, options);
  assert.equal(invalid.errors.title.type, "invalid_type");
  const valid = await resolve({ title: "Family story" }, {}, options);
  assert.deepEqual(valid.values, { title: "Family story" });
  assert.deepEqual(valid.errors, {});
});

test("Express's qs safely stringifies comma arrays with a non-callable toString", () => {
  const qs = expressRequire("qs");
  assert.equal(qs.stringify({ a: [{ toString: 0 }] }, { arrayFormat: "comma" }),
    "a=%5Bobject%20Object%5D");
});

for (const consumer of ["gaxios", "teeny-request"]) {
  test(`${consumer}'s UUID copy preserves CommonJS v4 and checks destination bounds`, () => {
    const consumerRequire = createRequire(googleRequire.resolve(consumer));
    const uuid = consumerRequire("uuid");
    assert.match(uuid.v4(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    for (const version of ["v3", "v5"]) {
      assert.throws(() => uuid[version]("story", uuid[version].DNS, new Uint8Array(15)), RangeError);
      assert.throws(() => uuid[version]("story", uuid[version].DNS, new Uint8Array(16), 1), RangeError);
    }
    // Load the actual CommonJS consumer too, not just its UUID dependency.
    assert.doesNotThrow(() => googleRequire(consumer));
  });
}

test("Google storage's XML parser handles valid XML and rejects unterminated stop nodes", () => {
  const { XMLParser } = googleRequire("fast-xml-parser");
  const parser = new XMLParser({ stopNodes: ["*.script"] });
  assert.deepEqual(parser.parse("<result><name>story</name></result>"),
    { result: { name: "story" } });
  assert.throws(() => parser.parse(`<root><script>${"<script".repeat(1000)}</root>`),
    /Unexpected end of script/);
});

test("Nodemailer keeps comments, group display text and quoted local parts out of recipient routing", async () => {
  // The address parser must not mistake a quoted '>' for the end of an angle address.
  assert.equal(addressparser('<"local>part"@example.com>')[0].address, '"local>part"@example.com');
  const transport = nodemailer.createTransport({ streamTransport: true, buffer: true });
  try {
    for (const [to, expected] of [
      ["victim@example.com (outer (inner) , attacker@example.net)", ["victim@example.com"]],
      ['group: "display; attacker@example.net" <victim@example.com>;', ["victim@example.com"]],
      // The composer subsequently normalizes forbidden characters in the local part.
      ['<"local>part"@example.com>', ['"local part"@example.com']],
    ]) {
      const result = await transport.sendMail({
        from: "sender@example.com", to, subject: "Parser regression", text: "A memory",
      });
      assert.deepEqual(result.envelope.to, expected);
    }
  } finally {
    transport.close();
  }
});

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return `http://127.0.0.1:${server.address().port}`;
}

async function close(server) {
  server.closeAllConnections();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
}

test("Express survives compressed request bodies with trailing garbage", async () => {
  const app = express();
  app.use(express.json());
  app.post("/", (req, res) => res.json(req.body));
  app.use((error, req, res, next) => res.status(error.status || 500).json({ rejected: true }));
  const server = createServer(app);
  const url = await listen(server);
  try {
    const malformed = Buffer.concat([gzipSync('{"story":"hello"}'), Buffer.from("invalid trailing bytes")]);
    const rejected = await fetch(url, {
      method: "POST", headers: { "content-type": "application/json", "content-encoding": "gzip" },
      body: malformed, signal: AbortSignal.timeout(3000),
    });
    assert.equal(rejected.status, 400);
    const accepted = await fetch(url, {
      method: "POST", headers: { "content-type": "application/json" },
      body: '{"story":"hello"}', signal: AbortSignal.timeout(3000),
    });
    assert.equal(accepted.status, 200);
    assert.deepEqual(await accepted.json(), { story: "hello" });
  } finally {
    await close(server);
  }
});

test("cross-host redirects strip array-form and cross-realm custom credential headers literally", async () => {
  const target = createServer((req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(req.headers));
  });
  const targetUrl = await listen(target);
  const source = createServer((req, res) => {
    // A hostname change (not just a port change) invokes cross-host stripping.
    res.writeHead(302, { location: targetUrl });
    res.end();
  });
  const sourceUrl = (await listen(source)).replace("127.0.0.1", "localhost");
  try {
    for (const headers of [
      ["Authorization", "secret", "Cookie", "session=secret", "X-Token.Test", "custom", "X-TokenXTest", "public"],
      { Authorization: "secret", Cookie: "session=secret", "X-Token.Test": "custom", "X-TokenXTest": "public" },
    ]) {
      const received = await new Promise((resolve, reject) => {
        const req = redirects.http.get(sourceUrl, {
          headers,
          sensitiveHeaders: runInNewContext('["X-Token.Test"]'),
        }, res => {
          let body = "";
          res.setEncoding("utf8");
          res.on("data", chunk => { body += chunk; });
          res.on("end", () => {
            try { resolve(JSON.parse(body)); } catch (error) { reject(error); }
          });
          res.on("error", reject);
        });
        req.on("error", reject);
        req.setTimeout(3000, () => req.destroy(new Error("Redirect test timed out")));
      });
      assert.equal(received.authorization, undefined);
      assert.equal(received.cookie, undefined);
      assert.equal(received["x-token.test"], undefined);
      assert.equal(received["x-tokenxtest"], "public");
    }
  } finally {
    await Promise.all([close(source), close(target)]);
  }
});
