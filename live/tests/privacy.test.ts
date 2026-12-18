import { test } from "node:test";
import assert from "node:assert/strict";
import Fastify from "fastify";
import { registerPrivacy } from "../server/privacy.ts";
test("Public privacy page is usable without JavaScript and only renders a configured email", async () => {
  const original = process.env.FANFOLD_CONTACT_EMAIL;
  try {
    for (const email of ["person@example.org", "<invalid>", ""]) {
      process.env.FANFOLD_CONTACT_EMAIL = email;
      const server = Fastify();
      try {
        await registerPrivacy(server);
        const res = await server.inject("/privacy");
        assert.equal(res.statusCode, 200);
        assert.match(res.body, /<h1>Fanfold privacy notice<\/h1>/);
        assert.match(res.body, /id="operator"/);
        assert.doesNotMatch(res.body, /<script|<invalid>/);
        assert.equal(
          res.body.includes("mailto:person@example.org"),
          email === "person@example.org",
        );
      } finally {
        await server.close();
      }
    }
  } finally {
    if (original === undefined) delete process.env.FANFOLD_CONTACT_EMAIL;
    else process.env.FANFOLD_CONTACT_EMAIL = original;
  }
});
