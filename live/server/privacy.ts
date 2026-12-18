import { readFile } from "node:fs/promises";
import type { FastifyInstance } from "fastify";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "react-markdown";
import { z } from "zod";

export async function registerPrivacy(app: FastifyInstance) {
  const email = z.email().safeParse(process.env.FANFOLD_CONTACT_EMAIL?.trim());
  const text = await readFile(
    new URL("../docs/privacy.md", import.meta.url),
    "utf8",
  );
  const notice = renderToStaticMarkup(
    createElement(Markdown, { skipHtml: true }, text),
  );
  const contact = email.success
    ? renderToStaticMarkup(
        createElement("a", { href: "mailto:" + email.data }, email.data),
      )
    : "The operator hasn’t provided a public contact address yet.";
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
 <meta name="viewport" content="width=device-width, initial-scale=1"><title>Fanfold privacy notice</title>
 <style>body{font:17px/1.58 system-ui;color:#1b1924;background:#fafafa;margin:4vw auto;padding:0 22px 56px;max-width:720px;overflow-wrap:anywhere}a{color:#5434c3}h1,h2{line-height:1.14;letter-spacing:-.03em;margin-top:1.45em}h1{font-size:clamp(32px,5vw,48px)}nav a{display:inline-flex;align-items:center;gap:6px;color:inherit;font-weight:720;text-decoration:none;font-size:21px}footer{margin-top:24px;padding:16px;background:#efedf6}</style>
 </head><body><nav><a href="/"><img alt="" width="32" height="32" src="/fanfold.png">Fanfold</a></nav><main>${notice}</main>
 <footer id="operator">${contact}</footer></body></html>`;
  app.get("/privacy", async (_, reply) =>
    reply.type("text/html; charset=utf-8").send(html),
  );
}
