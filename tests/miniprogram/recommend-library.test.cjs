const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const D = require("../../miniprogram/lib/data");
const selection = require("../../miniprogram/lib/activity-works");
const movieCatalog = require("../../miniprogram/lib/movie-catalog");
const { coverThumbnail } = require("../../miniprogram/lib/poster-url");

function setup() {
  let options;
  const publicMovies = [{ id: "tmdb:1", kind: "movie", title: "公开电影", creator: "导演甲", image: "https://example.test/poster.jpg", externalMovie: true, provider: "tmdb", source_id: "1", extra: { aliases: ["别名"] } }];
  const C = { define(value) { options = value; }, run: async (page, fn) => fn(), go() {}, api: { get: () => null } };
  vm.runInNewContext(fs.readFileSync(require.resolve("../../miniprogram/pages/recommend/index.js"), "utf8"), {
    require(name) {
      if (name.endsWith("/page")) return C;
      if (name.endsWith("/data")) return D;
      if (name.endsWith("/movie-catalog")) return { ...movieCatalog, load: async () => ({ movies: publicMovies }) };
      if (name.endsWith("/activity-works")) return selection;
      if (name.endsWith("/poster-url")) return { coverThumbnail };
      throw new Error(name);
    },
  });
  const page = { ...options, query: { theme_id: "t" }, data: structuredClone(options.data), setData(patch) { for (const [key, value] of Object.entries(patch)) { const path = key.split("."); let target = this.data; while (path.length > 1) target = target[path.shift()]; target[path[0]] = value; } } };
  return { page, publicMovies };
}

test("activity chooser shows the full available catalog and searches it independently from AI mood", async () => {
  const { page } = setup();
  const state = {
    themes: [{ id: "t", title: "主题" }], cycles: [],
    works: [
      { id: "b1", kind: "book", title: "书名一", creator: "作者甲", image: "https://example.test/book.jpg", metadata_status: "confirmed" },
      { id: "b2", kind: "book", title: "另一本书", creator: "作者乙", image: "https://example.test/book2.jpg", metadata_status: "confirmed" },
      { id: "m1", kind: "movie", title: "已入库电影", creator: "导演乙", image: "https://example.test/movie.jpg", metadata_status: "confirmed" },
    ],
  };
  page.ready({ state });
  await page.loadMovies();
  assert.equal(page.data.libraryCount, 4);
  page.searchLibrary({ detail: { value: "作者乙" } });
  assert.deepEqual([...page.data.libraryRows.map((row) => row.id)], ["b2"]);
  page.change({ currentTarget: { dataset: { field: "mood" } }, detail: { value: "悬疑" } });
  assert.equal(page.data.mood, "悬疑");
  assert.deepEqual([...page.data.libraryRows.map((row) => row.id)], ["b2"]);
  page.change({ currentTarget: { dataset: { field: "kindIndex" } }, detail: { value: 2 } });
  assert.deepEqual([...page.data.libraryRows.map((row) => row.id)], []);
  assert.equal(page.data.libraryCount, 0);
});

test("library nomination resolves the tapped row by its dataset id and surfaces stale IDs", async () => {
  const { page } = setup();
  const state = {
    themes: [{ id: "t", title: "主题" }],
    cycles: [{ id: "c", nominations: [] }],
    works: [{ id: "b1", kind: "book", title: "书名一", creator: "作者甲", image: "https://example.test/book.jpg", metadata_status: "confirmed" }],
  };
  page.query.cycle_id = "c";
  await page.ready({ state });
  let nominated;
  page.nominateWork = async (work) => { nominated = work; };
  await page.nominateLibrary({ currentTarget: { dataset: { id: "b1" } } });
  assert.equal(nominated.id, "b1");
  await page.nominateLibrary({ currentTarget: { dataset: { id: "missing" } } });
  assert.match(page.data.error, /没有找到这部作品/);
});



