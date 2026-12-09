import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import axios from "axios";
import nodemailer from "nodemailer";

const require = createRequire(import.meta.url);
const expressRequire = createRequire(require.resolve("express"));
const tailwindRequire = createRequire(require.resolve("tailwindcss"));
const micromatchRequire = createRequire(tailwindRequire.resolve("micromatch"));
const chokidarRequire = createRequire(tailwindRequire.resolve("chokidar"));

for (const [consumer, consumerRequire] of [
  ["micromatch", micromatchRequire],
  ["chokidar", chokidarRequire],
]) {
  const braces = consumerRequire("braces");

  test(`${consumer} uses the inspected depth-guard fork`, () => {
    assert.equal(
      consumerRequire("braces/package.json").name,
      "@dieub/braces-depth-guard",
    );
    assert.deepEqual(braces.expand("client/**/*.{js,jsx,ts,tsx}"), [
      "client/**/*.js", "client/**/*.jsx", "client/**/*.ts", "client/**/*.tsx",
    ]);
    assert.deepEqual(braces.expand("{a,{b,c}}"), ["a", "b", "c"]);
    assert.deepEqual(braces.expand("file{1..3}.ts"), [
      "file1.ts", "file2.ts", "file3.ts",
    ]);
    assert.equal(braces.compile("*.{js,ts}"), "*.(js|ts)");
  });

  test(`${consumer} rejects deeply nested patterns before walking the AST`, () => {
    for (const [open, close] of [["{", "}"], ["(", ")"]]) {
      const pattern = open.repeat(2000) + "a,b" + close.repeat(2000);
      for (const operation of ["parse", "compile", "expand", "stringify"]) {
        assert.throws(() => braces[operation](pattern), /exceeds max depth/);
        // A caller cannot raise the built-in safety ceiling.
        assert.throws(
          () => braces[operation](pattern, { maxDepth: Infinity }),
          /exceeds max depth/,
        );
      }
    }
  });

  test(`${consumer} also guards caller-supplied ASTs`, () => {
    for (const operation of ["compile", "expand", "stringify"]) {
      let node = { type: "text", value: "a" };
      for (let i = 0; i < 2000; i++) {
        node = { type: "brace", nodes: [node] };
      }
      assert.throws(
        () => braces[operation]({ type: "root", nodes: [node] }),
        /exceeds max depth/,
      );
    }
  });
}

test("micromatch still matches Tailwind's content globs", () => {
  const micromatch = tailwindRequire("micromatch");
  assert.deepEqual(
    micromatch(["client/src/app.tsx", "client/src/lib/util.ts", "client/src/style.css"],
      "client/src/**/*.{js,jsx,ts,tsx}"),
    ["client/src/app.tsx", "client/src/lib/util.ts"],
  );
});

test("proxy trust cannot accept arbitrary IPv4 peers via malformed mapped subnets", () => {
  const proxyaddr = expressRequire("proxy-addr");
  assert.equal(proxyaddr.compile("::ffff:10.0.0.0/8")("203.0.113.1"), false);
  const trust = proxyaddr.compile("10.0.0.0/8");
  assert.equal(trust("10.1.2.3"), true);
  assert.equal(trust("203.0.113.1"), false);
});

test("qs rejects oversized bracket-key comma arrays and safely reserializes input", () => {
  const qs = expressRequire("qs");
  assert.throws(
    () => qs.parse("a[]=1,2,3,4", {
      comma: true, arrayLimit: 3, throwOnLimitExceeded: true,
    }),
    RangeError,
  );
  assert.doesNotThrow(() => qs.stringify(
    qs.parse("x[constructor][isBuffer]=y", { plainObjects: true }),
  ));
});

test("Nodemailer composes mail with normalized IDN recipients without external delivery", async () => {
  const transport = nodemailer.createTransport({
    streamTransport: true, buffer: true, newline: "windows",
  });
  try {
    const result = await transport.sendMail({
      from: '"Hear Me Out" <sender@example.com>',
      to: "recipient@ex\u00ADample.com",
      subject: "Dependency regression check",
      html: "<p>A family memory.</p>",
    });
    assert.deepEqual(result.envelope.to, ["recipient@example.com"]);
    const message = result.message.toString();
    assert.match(message, /Subject: Dependency regression check/);
    assert.match(message, /A family memory/);
  } finally {
    transport.close();
  }
});

test("Axios still supports local HTTP GET and JSON POST requests", async () => {
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({
      method: req.method,
      body: Buffer.concat(chunks).toString(),
    }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const url = `http://127.0.0.1:${server.address().port}`;
    const config = { proxy: false, timeout: 2000 };
    assert.equal((await axios.get(url, config)).data.method, "GET");
    const response = await axios.post(url, { memory: "hello" }, config);
    assert.equal(response.data.method, "POST");
    assert.deepEqual(JSON.parse(response.data.body), { memory: "hello" });
  } finally {
    await new Promise((resolve, reject) =>
      server.close(error => error ? reject(error) : resolve()));
  }
});
