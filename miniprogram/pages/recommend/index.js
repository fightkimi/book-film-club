const C = require("../../lib/page"),
  D = require("../../lib/data");
const movies = require("../../lib/movie-catalog");
const selection = require("../../lib/activity-works");
const { coverThumbnail } = require("../../lib/poster-url");
const PAGE_SIZE = 20;

C.define({
  data: {
    kindIndex: 0,
    minutesIndex: 0,
    kinds: ["书与电影", "书籍", "电影"],
    durations: ["不限片长", "90 分钟", "120 分钟", "180 分钟"],
    exclude: true,
    mood: "",
    rows: null,
    aiResult: false,
    selectedIds: [],
    nominatingId: "",
    libraryRows: [],
    libraryCount: 0,
    libraryQuery: "",
    libraryError: "",
  },
  ready({ state }) {
    const theme = state.themes.find((t) => t.id === this.query.theme_id);
    if (!theme) throw new Error("主题不存在");
    this.localWorks = state.works;
    this.nominatedIds = new Set(
      (state.cycles.find((c) => c.id === this.query.cycle_id)?.nominations || []),
    );
    this.setData({
      theme,
      cycle: state.cycles.find((c) => c.id === this.query.cycle_id) || null,
    });
    this.refreshLibrary();
    return this.loadMovies();
  },
  preferences() {
    return {
      theme_id: this.query.theme_id,
      kind: ["mixed", "book", "movie"][this.data.kindIndex],
      minutes: [0, 90, 120, 180][this.data.minutesIndex],
      exclude_seen: this.data.exclude,
      mood: this.data.mood,
    };
  },
  change(e) {
    const key = e.currentTarget.dataset.field;
    const value = e.detail.value;
    this.setData({ [key]: value, rows: null, aiResult: false });
    if (key === "kindIndex") this.refreshLibrary();
  },
  libraryChoices() {
    const kind = ["mixed", "book", "movie"][this.data.kindIndex];
    const query = String(this.data.libraryQuery || "").trim().toLowerCase();
    const rows = movies.merge(this.localWorks || [], this.movieRows || []);
    const unique = new Map();
    for (const work of rows) {
      if (!selection.accepts(work, kind)) continue;
      const searchable = [
        work.title,
        work.creator,
        work.extra?.original_title,
        ...(work.extra?.aliases || []),
      ].join(" ").toLowerCase();
      if (query && !searchable.includes(query)) continue;
      unique.set(work.id, work);
    }
    return selection.choices([...unique.values()], kind, "");
  },
  refreshLibrary() {
    const rows = this.libraryChoices();
    const selected = new Set(this.data.selectedIds || []);
    const nominated = this.nominatedIds || new Set(this.data.cycle?.nominations || []);
    this.libraryAllRows = rows.map((work) => ({
      ...D.workView(work),
      image: work.image || "",
      coverUrl: coverThumbnail(D.workView(work).coverUrl),
      selected: selected.has(work.id),
      nominated: nominated.has(work.id),
    }));
    this.setData({
      libraryCount: this.libraryAllRows.length,
      libraryRows: this.libraryAllRows.slice(0, PAGE_SIZE),
    });
  },
  searchLibrary(e) {
    this.setData({ libraryQuery: e.detail.value });
    this.refreshLibrary();
  },
  async loadMovies() {
    try {
      const result = await movies.load();
      if (this._gone) return;
      this.movieRows = result.movies;
      this.setData({ libraryError: "" });
      this.refreshLibrary();
    } catch (error) {
      if (error.status === 401) throw error;
      this.setData({ libraryError: "扩展电影资料暂未载入" });
      this.refreshLibrary();
    }
  },
  retryMovies() {
    return C.run(this, () => this.loadMovies());
  },
  moreWorks() {
    const start = this.data.libraryRows.length;
    this.setData({
      libraryRows: this.libraryAllRows.slice(0, start + PAGE_SIZE),
    });
  },
  async resolveLibraryWork(id) {
    let work = movies.merge(this.localWorks || [], this.movieRows || []).find((row) => row.id === id);
    if (!work) throw new Error("这部作品已不在书影资料库中，请刷新后重试");
    if (work.externalMovie) {
      work = await selection.resolve(C.api, work);
      this.localWorks = C.api.get().state.works;
      this.refreshLibrary();
    }
    return work;
  },
  async openLibrary(e) {
    const id = e.currentTarget.dataset.id;
    const work = movies.merge(this.localWorks || [], this.movieRows || []).find((row) => row.id === id);
    if (!work) return;
    if (work.externalMovie) C.go("work", { movie_id: work.id });
    else if (work.external) C.go("work", { book_id: work.id, book_source: "catalog" });
    else C.go("work", { id: work.id });
  },
  search() {
    // Kept as an explicit action for compatibility with older in-flight views.
    this.refreshLibrary();
  },
  generate() {
    C.run(this, async () => {
      const r = await C.api.request(
        "/api/ai",
        Object.assign({ task: "recommend" }, this.preferences()),
      );
      this.setData({
        rows: r.draft.recommendations.map((x) =>
          Object.assign(
            D.workView(r.works.find((w) => w.id === x.work_id)),
            x,
            {
              selected: this.data.selectedIds.includes(x.work_id),
              nominated: this.data.cycle?.nominations?.includes(x.work_id),
            },
          ),
        ),
        aiResult: true,
      });
    });
  },
  async nominateWork(work) {
    const requestedId = work.id;
    if (this.data.nominatingId || work.nominated) return;
    if (!this.query.cycle_id) {
      this.setData({ error: "缺少本期活动信息，请从活动页面重新进入。" });
      return;
    }
    this.setData({ nominatingId: requestedId, error: "" });
    try {
      const resolved = work.externalMovie ? await this.resolveLibraryWork(requestedId) : work;
      const r = await C.api.action("nominate", {
        cycle_id: this.query.cycle_id,
        work_id: resolved.id,
      });
      const cycle = r.state.cycles.find((c) => c.id === this.query.cycle_id);
      this.localWorks = r.state.works;
      this.nominatedIds = new Set(cycle?.nominations || []);
      this.setData({
        notice: "已提名到本期",
        cycle,
        rows: (this.data.rows || []).map((row) =>
          row.id === requestedId || row.id === resolved.id ? { ...row, nominated: true } : row,
        ),
      });
      this.refreshLibrary();
    } finally {
      if (!this._gone) this.setData({ nominatingId: "" });
    }
  },
  nominate(e) {
    const id = e.currentTarget.dataset.id;
    const work = (this.data.rows || []).find((row) => row.id === id);
    if (!work) {
      this.setData({ error: "这部推荐作品已失效，请重新获取推荐。" });
      return;
    }
    return C.run(this, () => this.nominateWork(work));
  },
  nominateLibrary(e) {
    const id = e.currentTarget.dataset.id;
    const work =
      (this.libraryAllRows || []).find((row) => row.id === id) ||
      movies.merge(this.localWorks || [], this.movieRows || []).find((row) => row.id === id);
    if (!work) {
      this.setData({ error: "没有找到这部作品，请刷新书影列表后重试。" });
      return;
    }
    return C.run(this, () => this.nominateWork(work));
  },
  select(e) {
    const id = e.currentTarget.dataset.id;
    this.toggleSelected(id);
  },
  selectLibrary(e) {
    this.toggleSelected(e.currentTarget.dataset.id);
  },
  toggleSelected(id) {
    const selectedIds = this.data.selectedIds.includes(id)
      ? this.data.selectedIds.filter((key) => key !== id)
      : this.data.selectedIds.concat(id);
    if (selectedIds.length > 24) {
      this.setData({ error: "一场活动最多先选 24 部作品" });
      return;
    }
    this.setData({
      selectedIds,
      rows: this.data.rows?.map((work) => ({ ...work, selected: selectedIds.includes(work.id) })) || null,
    });
    this.refreshLibrary();
  },
  createActivity() {
    C.run(this, async () => {
      const resolved = [];
      for (const id of this.data.selectedIds) {
        const work = movies.merge(this.localWorks || [], this.movieRows || []).find((row) => row.id === id);
        if (!work) throw new Error("有作品已不在书影资料库中，请重新选择");
        resolved.push(work.externalMovie ? (await selection.resolve(C.api, work)).id : id);
      }
      C.go("cycle-edit", {
        theme_id: this.query.theme_id,
        works: resolved.join(","),
      });
    });
  },
  add() {
    C.go("metadata");
  },
});
