import assert from "node:assert/strict";
import test from "node:test";
import {creativeExample} from "../src/creative.mjs";

test("the archive and original Barsik campaign open the same advert", () => {
  const archive = creativeExample({id: "archive-86727-2026-09-01"});
  assert.equal(archive.kind, "video");
  assert.match(archive.url, /^https:\/\/rutube\.ru\/video\/[a-f0-9]{32}\/$/);
  assert.deepEqual(archive, creativeExample({id: "tbank-barsik-2026"}));
  assert.notEqual(archive.url, creativeExample({id: "archive-79300-2025-10-20"}).url);
});

test("article fallback is labelled and handles archive and grouped campaigns", () => {
  const url = "https://www.sostav.ru/publication/campaign-123.html";
  const result = creativeExample({sources: [{url: url + "?tag=tracking#fragment"}]});
  assert.equal(result.kind, "article");
  assert.equal(result.url, url);
  assert.match(result.label, /публикацию/);
  assert.deepEqual(creativeExample({launch: {url}}), result);
  assert.equal(creativeExample({launch:{url:"https://www.sostav.ru/blogs/262075/117573"}}).kind, "article");
  assert.equal(creativeExample({events:[{url:"https://adindex.ru/case/2026/11/26/351592.phtml"}]}).kind, "article");
});

test("legacy bank examples link to the relevant medium", () => {
  assert.equal(creativeExample({id:"sber-185-2026"}).kind, "video");
  assert.equal(creativeExample({id:"alfabank-entrepreneurs-2026"}).kind, "video");
  assert.equal(creativeExample({id:"sber-youth-card-2026"}).kind, "image");
});

test("reject non-publication destinations", () => {
  for (const url of ["http://adindex.ru/case/2026/02/1/1.phtml", "https://adindex.ru.evil.example/news",
    "https://evil.example@adindex.ru/case/2026/02/1/1.phtml", "javascript:alert(1)", "https://adindex.ru/redirect/"]) {
    assert.equal(creativeExample({sources:[{url}]}), null);
  }
  assert.equal(creativeExample(null), null);
});
