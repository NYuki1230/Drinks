import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm";

// Drinks。ひな形(app-template)をもとに、Cards の作りにそろえたもの。決めごとは CLAUDE.md にある。
const cfg = window.APP_CONFIG || {};
const APP_NAME = "Drinks";
const T_MASTER = "drinks_master";
const T_RECORDS = "drinks_records";
const T_COMMENT = "drinks_comment";

// 基準値(固定)。目安量とリスク基準は1日平均で判定する
const TARGET = 20, RISK = 40, HEAVY = 60;
const START = "2026-12-01"; // 集計と記録の対象は、この日以降
const SHOW = 3; // Log の既定の表示日数

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" }); // 日本時間の YYYY-MM-DD
const key = (t) => String(t || "").trim().toLowerCase();
const f1 = (x) => (Math.round(x * 10) / 10).toFixed(1); // 表示は小数第1位まで
const r2 = (x) => Math.round(x * 100) / 100; // 保存は小数第2位まで(第3位で四捨五入)
const num = (x) => String(+(+x).toFixed(2)); // 30、51.4 のように余計な 0 を付けない
// 純アルコール量(g)= 容量(ml)× 度数(%)÷ 100 × 0.8 × 杯数
const grams = (vol, abv, count) => r2(vol * abv / 100 * 0.8 * count);

// 日付の計算(YYYY-MM-DD の文字列のまま扱う)
const addDays = (d, n) => { const t = new Date(d + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const dow = (d) => new Date(d + "T00:00:00Z").getUTCDay(); // 0 = 日曜
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WD_JA = "日月火水木金土";
const MO = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const label = (d) => `${MO[+d.slice(5, 7) - 1]} ${+d.slice(8)} (${WD[dow(d)]})`;

let sb = null;
let drinks = [];   // マスタ
let records = [];  // 記録
let comment = null; // { text, generated_at }
let byDay = new Map(); // 日付 → 記録の配列
let loggedIn = false;
let period = "week";
let expanded = false;
let openDay = null;
let confirmDelete = null;
let editId = null;      // 編集中の記録
let editDrinkId = null; // 編集中のお酒
let confirmDrinkDelete = false;

/* ---------- お知らせ ---------- */
const msg = (kind, title, body = "") =>
  `<div class="msg ${kind}"><i></i><div><b>${esc(title)}</b>${body ? `<span>${esc(body)}</span>` : ""}</div></div>`;
let bannerTimer;
const banner = (html) => {
  clearTimeout(bannerTimer);
  $("banner").innerHTML = html;
  // 成功のお知らせだけ、数秒で消す。エラーとオフラインは出したままにする
  if (html.includes('class="msg ok"')) bannerTimer = setTimeout(() => { $("banner").innerHTML = ""; }, 4000);
};
const offlineMsg = () => msg("warn", "You're offline.", `Check your connection. ${APP_NAME} reloads when it's back.`);

function view(name) {
  $("auth").hidden = name !== "auth";
  $("app").hidden = name !== "app";
  $("bAdd").hidden = name !== "app";
  $("barNote").textContent = "";
}

/* ---------- 起動 ---------- */
init();

function init() {
  registerSW();
  wireEvents();
  if (!cfg.url || !cfg.key) {
    view("auth");
    $("loginForm").querySelectorAll("input,button").forEach((e) => (e.disabled = true));
    banner(msg("warn", "Not connected.", "Add the Supabase Project URL and publishable key to config.js."));
    return;
  }
  sb = createClient(cfg.url, cfg.key, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
  sb.auth.onAuthStateChange((_event, session) => {
    // コールバックの中で Supabase を直接 await しない(待ちが固まることがあるため)
    setTimeout(() => (session ? enter() : leave()), 0);
  });
  sb.auth.getSession().then(({ data }) => { if (!data.session) leave(); });
}

function enter() {
  if (loggedIn) return;
  loggedIn = true;
  view("app");
  load();
}
function leave() {
  loggedIn = false;
  drinks = []; records = []; comment = null;
  $("iPass").value = "";
  view("auth");
}

/* ---------- 読み込み ---------- */
const normDrink = (r) => ({ id: String(r.id), name: String(r.name || ""), volume_ml: +r.volume_ml || 0, abv: +r.abv || 0 });
const normRecord = (r) => ({
  id: String(r.id), kind: r.kind === "no_drinks" ? "no_drinks" : "drink", date: String(r.date || "").slice(0, 10),
  drink_id: r.drink_id || null, name: String(r.name || ""), volume_ml: +r.volume_ml || 0, abv: +r.abv || 0,
  count: +r.count || 0, grams: +r.grams || 0, memo: String(r.memo || ""), created_at: r.created_at || "", updated_at: r.updated_at || "",
});

async function load() {
  if (!navigator.onLine) { banner(offlineMsg()); render(); return; }
  const [m, r, c] = await Promise.all([
    sb.from(T_MASTER).select("*").limit(1000),
    sb.from(T_RECORDS).select("*").order("date", { ascending: false }).order("created_at", { ascending: true }).limit(10000),
    sb.from(T_COMMENT).select("*").limit(1),
  ]);
  if (m.error || r.error || c.error) {
    banner(msg("err", "Couldn't load your records.", "Reload the page. If it keeps happening, sign in again."));
    return;
  }
  banner("");
  drinks = m.data.map(normDrink).sort(byDrinkName);
  records = r.data.map(normRecord);
  comment = c.data[0] || null;
  render();
}

// お酒の並び: 英語 A→Z が先、日本語はあいうえお順。同じ名前は容量の小さい順
const isLatin = (s) => /^[\x20-\x7e]/.test(s);
function byDrinkName(a, b) {
  return (isLatin(a.name) ? 0 : 1) - (isLatin(b.name) ? 0 : 1)
    || a.name.localeCompare(b.name, "ja", { sensitivity: "base" })
    || a.volume_ml - b.volume_ml;
}

/* ---------- 計算 ---------- */
function indexDays() {
  byDay = new Map();
  for (const r of records) {
    if (r.date < START) continue;
    if (!byDay.has(r.date)) byDay.set(r.date, []);
    byDay.get(r.date).push(r);
  }
}
const drinksOf = (d) => (byDay.get(d) || []).filter((r) => r.kind === "drink");
const isDrinkDay = (d) => drinksOf(d).length > 0;
const isFreeDay = (d) => !isDrinkDay(d) && (byDay.get(d) || []).some((r) => r.kind === "no_drinks");
const dayTotal = (d) => r2(drinksOf(d).reduce((s, r) => s + r.grams, 0));
const firstDay = () => { const ds = [...byDay.keys()].sort(); return ds[0] || null; };

// 期間 [a, b] の集計。最初の記録の日より前と、今日より後は数えない(Explicit: 未記録の日は平均から外す)
function stat(a, b) {
  const s = { total: 0, drink: 0, free: 0, un: 0, overT: 0, overR: 0, heavy: 0, avg: null };
  const f = firstDay();
  if (!f) return s;
  const from = a < f ? f : a, to = b > today() ? today() : b;
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (isDrinkDay(d)) {
      const g = dayTotal(d);
      s.total += g; s.drink++;
      if (g > TARGET) s.overT++;
      if (g >= RISK) s.overR++;
      if (g >= HEAVY) s.heavy++;
    } else if (isFreeDay(d)) s.free++;
    else if (d !== today()) s.un++; // 今日は、日が終わるまで未記録に数えない
  }
  const n = s.drink + s.free;
  s.avg = n ? s.total / n : null;
  return s;
}
const judge = (avg) => avg == null ? null : avg <= TARGET ? ["ok", "Within Target"] : avg < RISK ? ["warn", "Over Target"] : ["err", "Over Risk"];

function periodRange(p) {
  const t = today();
  if (p === "week") return [addDays(t, -dow(t)), t]; // 週の始まりは日曜日
  if (p === "month") return [t.slice(0, 8) + "01", t];
  return [addDays(t, -29), t];
}

/* ---------- 描画 ---------- */
function render() {
  indexDays();
  const t = today();
  $("barNote").textContent = `${WD[dow(t)]}, ${MO[+t.slice(5, 7) - 1]} ${+t.slice(8)}`;
  renderOverview();
  renderComments();
  renderList();
  renderInsights();
}

const PERIODS = [["week", "This Week"], ["month", "This Month"], ["30", "Last 30 Days"]];
function renderOverview() {
  $("period").innerHTML = PERIODS.map(([v, l]) => `<button class="chip" type="button" data-p="${v}" aria-pressed="${period === v}">${l}</button>`).join("");
  const t = today();
  const s = stat(...periodRange(period));
  const j = judge(s.avg);
  const cell = (l, v, unit = "", sub = "") =>
    `<div><p class="lbl">${l}</p><div class="num">${v}${unit ? `<span class="unit">${unit}</span>` : ""}</div>${sub ? `<p class="sub">${sub}</p>` : ""}</div>`;
  const todayRec = byDay.has(t);
  const todayV = isDrinkDay(t) ? f1(dayTotal(t)) : isFreeDay(t) ? "0" : "-";
  $("figs").innerHTML =
    cell("Today", todayV, todayRec ? "g" : "", todayRec ? (isFreeDay(t) ? "No Drinks" : "") : "Not recorded yet") +
    cell("Total", f1(s.total), "g") +
    cell("Daily Average", s.avg == null ? "-" : f1(s.avg), s.avg == null ? "" : "g", j ? `<span class="judge ${j[0]}"><i></i>${j[1]}</span>` : "") +
    cell("Drink-Free Days", s.free) +
    cell("Unrecorded Days", s.un) +
    cell("Days Over Target", s.overT) +
    cell("Days Over Risk", s.overR) +
    cell("Heavy Drinking Days", s.heavy);
}

function recordLine(r) {
  const del = confirmDelete === r.id ? "Tap again to delete" : "Delete";
  if (r.kind === "no_drinks") {
    return `<div class="rec"><b>No Drinks</b><div class="acts"><button class="btn danger" type="button" data-del="${esc(r.id)}">${del}</button></div></div>`;
  }
  return `<div class="rec"><div class="recl"><b>${esc(r.name)}</b><span class="v">${f1(r.grams)}g</span></div>
  <span class="m">${num(r.volume_ml)}ml · ${num(r.abv)}% × ${num(r.count)}</span>${r.memo ? `<p class="memo">${esc(r.memo)}</p>` : ""}
  <div class="acts"><button class="btn" type="button" data-edit="${esc(r.id)}">Edit</button><button class="btn danger" type="button" data-del="${esc(r.id)}">${del}</button></div></div>`;
}

function renderList() {
  const days = [...byDay.keys()].sort().reverse();
  const show = expanded ? days : days.slice(0, SHOW);
  $("list").innerHTML = show.length
    ? show.map((d) => {
        const ds = drinksOf(d);
        const meta = ds.length ? ds.map((r) => `${r.name} ${num(r.volume_ml)}ml × ${num(r.count)}`).join(" · ") : "No Drinks";
        const right = ds.length ? `${f1(dayTotal(d))}g` : "0g";
        const isOpen = openDay === d;
        return `<button class="row" type="button" data-day="${d}" aria-expanded="${isOpen}"><span><span class="t">${label(d)}</span><span class="m">${esc(meta)}</span></span><span class="r g">${right}</span></button>${isOpen ? `<div class="detail">${(byDay.get(d) || []).map(recordLine).join("")}<div class="dmsg" aria-live="polite"></div></div>` : ""}`;
      }).join("")
    : `<p class="empty">Nothing yet. Tap + Add Drink.</p>`;
  $("more").hidden = days.length <= SHOW;
  $("more").textContent = expanded ? "Show Less" : `Show All (${days.length})`;
}

/* ---------- Insights ---------- */
// 縦棒のグラフ。items: [ラベル, 値(なければ null), 値がないときの印, 日付などの補足]
function chart(el, items, lines, showValues) {
  const max = Math.max(HEAVY, ...items.map((x) => x[1] || 0)) * 1.12;
  const H = 180;
  let h = '<div class="cols">' + items.map(([l, v, mark, note], i) => {
    if (v == null) return `<div><span class="na">${mark || ""}</span></div>`;
    const cls = v >= RISK ? "over risk" : v > TARGET ? "over" : "";
    // 数字が点線に重なるときは、数字を点線の少し上にずらす
    const bh = (v / max) * H;
    const hit = lines.map((x) => (x / max) * H).find((y) => y >= bh + 2 && y <= bh + 20);
    const mb = hit == null ? 4 : Math.round(hit - bh + 5);
    return `<div class="${cls}" data-i="${i}" title="${esc(note || l)}: ${f1(v)}g">${showValues ? `<span class="v" style="margin-bottom:${mb}px">${f1(v)}</span>` : ""}<span class="c" style="height:${v > 0 ? Math.max((v / max) * 100, 1) : 0}%"></span></div>`;
  }).join("") + "</div>";
  h += lines.map((x) => `<div class="ln" style="top:${(1 - x / max) * H}px"><span>${x}g</span></div>`).join("");
  h += '<div class="xl">' + items.map(([l]) => `<span>${l}</span>`).join("") + "</div>";
  // 凡例(リスク基準を左端に)。色だけに頼らず、文字で示す
  h += '<div class="lgd"><span><i class="g-risk"></i>40g or more</span><span><i class="g-over"></i>20-40g</span><span><i class="g-low"></i>20g or less</span></div>';
  el.innerHTML = h;
}

let dailyItems = [];
function renderInsights() {
  const t = today();
  const f = firstDay();
  $("insights").hidden = !f;
  $("analysis").hidden = !f;
  if (!f) return;

  // Daily: 2026-12-30 までは 12/1〜12/30、それ以降は直近30日
  const dStart = t <= "2026-12-30" ? START : addDays(t, -29);
  dailyItems = [];
  for (let i = 0; i < 30; i++) {
    const d = addDays(dStart, i);
    const lab = i % 5 === 0 ? `${+d.slice(5, 7)}/${+d.slice(8)}` : "";
    if (d > t || d < f) dailyItems.push([lab, null, "", d]);
    else if (isDrinkDay(d)) dailyItems.push([lab, dayTotal(d), "", d]);
    else if (isFreeDay(d)) dailyItems.push([lab, null, "0", d]); // 飲まなかった日は「0」
    else dailyItems.push([lab, null, "-", d]); // 未記録の日は「-」
  }
  chart($("daily"), dailyItems.map(([l, v, m, d]) => [l, v, m, label(d)]), [TARGET, RISK, HEAVY], false);

  // Monthly: 2027年11月までは 2026年12月〜2027年11月、それ以降は直近12か月
  let y = 2026, m = 12;
  if (t >= "2027-12-01") { y = +t.slice(0, 4); m = +t.slice(5, 7) - 11; if (m < 1) { m += 12; y--; } }
  const months = [];
  for (let i = 0; i < 12; i++) {
    const a = `${y}-${String(m).padStart(2, "0")}-01`;
    const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1;
    const b = addDays(`${ny}-${String(nm).padStart(2, "0")}-01`, -1);
    const s = a > t ? { avg: null } : stat(a, b);
    months.push([MO[m - 1], s.avg, "", `${MO[m - 1]} ${y}`]);
    y = ny; m = nm;
  }
  chart($("monthly"), months, [TARGET, RISK, HEAVY], true);

  // By Weekday: 直近8週間の、曜日ごとの平均(日曜〜土曜)
  chart($("weekday"), weekdayAvg(addDays(t, -55), t).map((v, i) => [WD[i], v, "-", WD[i]]), [TARGET, RISK, HEAVY], true);

  renderComment();
}

function weekdayAvg(a, b) {
  const sum = Array(7).fill(0), n = Array(7).fill(0);
  for (let d = a; d <= b; d = addDays(d, 1)) {
    if (isDrinkDay(d) || isFreeDay(d)) { sum[dow(d)] += isDrinkDay(d) ? dayTotal(d) : 0; n[dow(d)]++; }
  }
  return sum.map((s, i) => (n[i] ? s / n[i] : null));
}

// Comments(期間タブごとに、当てはまった文だけ。CLAUDE.md の「Comments」に従う)
const judgeText = (avg) => (avg <= TARGET ? `目安量の${TARGET}g以下です` : avg < RISK ? `目安量の${TARGET}gを超えています` : `リスク基準の${RISK}gを超えています`);
function commentLines(p) {
  const t = today();
  const [a, b] = periodRange(p);
  const s = stat(a, b);
  const out = [];
  const name = p === "week" ? "今週" : p === "month" ? "今月" : "直近30日";
  if (s.avg != null) out.push(`${name}の1日平均は${f1(s.avg)}gで、${judgeText(s.avg)}。`);
  if (p === "week") {
    const lw = stat(addDays(a, -7), addDays(a, -1));
    if (s.avg != null && lw.drink + lw.free > 0) {
      const diff = r2(s.total - lw.total);
      out.push(diff === 0 ? `今週の合計は${f1(s.total)}gで、先週と同じです。` : `今週の合計は${f1(s.total)}gで、先週より${f1(Math.abs(diff))}g${diff < 0 ? "減りました" : "増えました"}。`);
    }
  }
  if (p === "month" && s.avg != null) out.push(`今月、目安量の${TARGET}gを超えた日は${s.overT}日です。`);
  if (p === "30") {
    const wa = weekdayAvg(addDays(t, -27), t);
    const mx = Math.max(...wa.map((v) => (v == null ? -1 : v)));
    if (mx > 0) out.push(`直近4週間では、${WD_JA[wa.indexOf(mx)]}曜日の量が最も多くなっています。`);
  }
  if (s.heavy >= 1) out.push(p === "30" ? `直近30日で${HEAVY}g以上飲んだ日が${s.heavy}回あります。` : `${HEAVY}g以上飲んだ日が${name}${s.heavy}回あります。`);
  if (p === "week") {
    let d = byDay.has(t) ? t : addDays(t, -1), streak = 0;
    while (isDrinkDay(d)) { streak++; d = addDays(d, -1); }
    if (streak >= 5) out.push(`${streak}日続けて飲んでいます。`);
  }
  if (p === "month" && s.free >= 1) out.push(`今月は飲まなかった日が${s.free}日あります。`);
  if (p === "30") {
    const l7 = stat(addDays(t, -6), t);
    if (l7.un >= 1) out.push(`直近7日で記録がない日が${l7.un}日あります。`);
  } else if (s.un >= 1) out.push(`${name}は記録がない日が${s.un}日あります。`);
  return out;
}

function renderComments() {
  // 期間は Overview のタブと連動する
  $("cNote").textContent = PERIODS.find(([v]) => v === period)[1];
  const ls = commentLines(period);
  $("rules").innerHTML = ls.length ? ls.map((x) => `<li>${esc(x)}</li>`).join("") : '<li class="cap">No comments for this period.</li>';
}

/* ---------- Claude Comment(貼り付け方式) ---------- */
function renderComment() {
  if (comment && comment.text) {
    const at = comment.generated_at ? new Date(comment.generated_at).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo", dateStyle: "medium", timeStyle: "short" }) : "";
    $("ccBody").innerHTML = `<p class="cctext">${esc(comment.text)}</p>${at ? `<p class="cap">Saved ${esc(at)}</p>` : ""}`;
  } else {
    $("ccBody").innerHTML = '<p class="cap">No comment saved yet. Copy the prompt, ask Claude in chat, then paste the reply here.</p>';
  }
}

function buildPrompt() {
  // 今日がまだ未記録のときは、昨日までを渡す(日が終わるまで、未記録に数えない)
  const t = byDay.has(today()) ? today() : addDays(today(), -1);
  const f = firstDay();
  const from = [addDays(t, -89), START, f || t].sort().pop();
  const lines = [];
  for (let d = from; d <= t; d = addDays(d, 1)) {
    lines.push(`${d},${WD_JA[dow(d)]},${isDrinkDay(d) ? f1(dayTotal(d)) : isFreeDay(d) ? "0" : "未記録"}`);
  }
  return [
    "以下は私の飲酒記録(1日ごとの純アルコール量、g)です。",
    "傾向と、無理のない改善のヒントを、日本語のです・ます調で書いてください。",
    "医学的な診断や断定はしないでください。データで確かめられないことは書かないでください。",
    "",
    `基準: 目安量 ${TARGET}g/日、リスク基準 ${RISK}g/日(どちらも1日平均で判定)、一時多量飲酒 ${HEAVY}g/日以上。`,
    "「0」は飲まなかった日、「未記録」は記録がない日です。未記録の日は1日平均の計算に含めません。週の始まりは日曜日です。",
    "",
    `期間: ${from} 〜 ${t}`,
    "日付,曜日,合計(g)",
    ...lines,
  ].join("\n");
}

async function copyPrompt() {
  try {
    await navigator.clipboard.writeText(buildPrompt());
    $("ccMsg").innerHTML = msg("ok", "Copied.", "Paste it into a chat with Claude.");
  } catch {
    $("ccMsg").innerHTML = msg("err", "Couldn't copy.", "Your browser blocked the clipboard. Try again.");
  }
}

function togglePaste(open) {
  $("ccPaste").hidden = !open;
  $("bPaste").setAttribute("aria-expanded", String(open));
  $("ccMsg").innerHTML = "";
  if (open) { $("iComment").value = ""; $("iComment").focus(); }
}

async function saveComment() {
  const text = $("iComment").value.trim();
  if (!text) { $("ccMsg").innerHTML = msg("err", "Paste the comment first."); return; }
  if (!navigator.onLine) { $("ccMsg").innerHTML = offlineMsg(); return; }
  const now = new Date().toISOString();
  $("bSaveComment").disabled = true;
  const { error } = await sb.from(T_COMMENT).upsert({ text, generated_at: now, updated_at: now }, { onConflict: "user_id" });
  $("bSaveComment").disabled = false;
  if (error) { $("ccMsg").innerHTML = msg("err", "Couldn't save.", "Try again."); return; }
  comment = { text, generated_at: now };
  togglePaste(false);
  renderComment();
  $("ccMsg").innerHTML = msg("ok", "Saved.");
}

/* ---------- 記録のフォーム ---------- */
const clean = (s) => String(s ?? "").trim().replace(/（/g, "(").replace(/）/g, ")");
const drinkLabel = (d) => `${d.name} · ${num(d.volume_ml)}ml · ${num(d.abv)}%`;

function openForm(id) {
  const it = id ? records.find((r) => r.id === id) : null;
  editId = it ? it.id : null;
  $("formMsg").innerHTML = "";
  const empty = !drinks.length && !it;
  $("noMaster").hidden = !empty;
  $("recFields").hidden = empty;
  $("fTitle").textContent = it ? "Edit Drink" : "Add Drink";
  $("bSave").textContent = it ? "Save" : "Add Drink";
  $("bNoDrinks").hidden = !!it;
  // 編集中の記録のお酒がマスタにないときは、記録の写しを選択肢に足す
  const opts = drinks.map((d) => `<option value="${esc(d.id)}">${esc(drinkLabel(d))}</option>`);
  if (it && !drinks.some((d) => d.id === it.drink_id)) opts.unshift(`<option value="__keep">${esc(drinkLabel(it))} (not in Manage Drinks)</option>`);
  $("iDrink").innerHTML = (it ? "" : '<option value="">-</option>') + opts.join("");
  $("iDate").value = it ? it.date : today();
  $("iCount").value = it ? num(it.count) : "1";
  $("iDrink").value = it ? (drinks.some((d) => d.id === it.drink_id) ? it.drink_id : "__keep") : "";
  $("iMemo").value = it ? it.memo : "";
  updateFormState();
  $("dlg").showModal();
}

// 選んだお酒と杯数から、純アルコール量をその場に出す。No Drinks はお酒の記録がある日には押せない
function formDrink() {
  const v = $("iDrink").value;
  if (v === "__keep") { const it = records.find((r) => r.id === editId); return it ? { id: it.drink_id, name: it.name, volume_ml: it.volume_ml, abv: it.abv, keep: true } : null; }
  return drinks.find((d) => d.id === v) || null;
}
function updateFormState() {
  const d = formDrink();
  const c = +$("iCount").value;
  $("gNow").textContent = d && c > 0 ? `${f1(grams(d.volume_ml, d.abv, c))}g` : "-";
  const date = $("iDate").value;
  $("bNoDrinks").disabled = !date || isDrinkDay(date);
}

async function saveRecord(e) {
  e.preventDefault();
  if (!sb) return;
  const date = $("iDate").value;
  const count = +$("iCount").value;
  const d = formDrink();
  if (!date || date < START) { $("formMsg").innerHTML = msg("err", "Choose a date from Dec 1, 2026.", "Earlier dates can't be recorded."); return; }
  if (!d) { $("formMsg").innerHTML = msg("err", "Choose a Drink.", "It is required."); return; }
  if (!(count > 0) || Math.round(count * 2) !== count * 2) { $("formMsg").innerHTML = msg("err", "Enter a Count.", "Use steps of 0.5, like 1 or 1.5."); return; }
  if (!navigator.onLine) { $("formMsg").innerHTML = offlineMsg(); return; }
  const old = editId ? records.find((r) => r.id === editId) : null;
  // 編集でお酒を変えていないときは、記録の写し(容量・度数)をそのまま使う
  const same = old && (d.keep || old.drink_id === d.id);
  const src = same ? old : d;
  const now = new Date().toISOString();
  const v = {
    kind: "drink", date, drink_id: same ? old.drink_id : d.id, name: src.name, volume_ml: src.volume_ml, abv: src.abv,
    count, grams: grams(src.volume_ml, src.abv, count), memo: clean($("iMemo").value), updated_at: now,
  };
  $("bSave").disabled = true;
  const { error } = await (editId ? sb.from(T_RECORDS).update(v).eq("id", editId) : sb.from(T_RECORDS).insert(v));
  if (error) { $("bSave").disabled = false; $("formMsg").innerHTML = msg("err", "Couldn't save.", "Try again. If it keeps happening, reload the page."); return; }
  // No Drinks の日にお酒を記録したら、その日の No Drinks を消す
  const nd = (byDay.get(date) || []).filter((r) => r.kind === "no_drinks").map((r) => r.id);
  let removed = false;
  if (nd.length) removed = !(await sb.from(T_RECORDS).delete().in("id", nd)).error;
  $("bSave").disabled = false;
  $("dlg").close();
  openDay = date;
  await load(); // 先に読み直してから、お知らせを出す(読み直しがお知らせを消すため)
  const body = `${v.name} × ${num(count)} (${f1(v.grams)}g) on ${label(date)}`;
  if (nd.length && !removed) banner(msg("warn", editId ? "Updated." : "Added.", `${body}. Couldn't remove No Drinks on this day. Delete it in the Log.`));
  else banner(msg("ok", editId ? "Updated." : "Added.", removed ? `${body}. No Drinks on this day was removed.` : body));
}

async function saveNoDrinks() {
  if (!sb) return;
  const date = $("iDate").value;
  if (!date || date < START) { $("formMsg").innerHTML = msg("err", "Choose a date from Dec 1, 2026."); return; }
  if (isDrinkDay(date)) { $("formMsg").innerHTML = msg("err", "This day has drinks."); return; }
  if (isFreeDay(date)) { $("formMsg").innerHTML = msg("warn", "Already recorded.", `${label(date)} is No Drinks.`); return; }
  if (!navigator.onLine) { $("formMsg").innerHTML = offlineMsg(); return; }
  $("bNoDrinks").disabled = true;
  const { error } = await sb.from(T_RECORDS).insert({ kind: "no_drinks", date, updated_at: new Date().toISOString() });
  $("bNoDrinks").disabled = false;
  if (error) { $("formMsg").innerHTML = msg("err", "Couldn't save.", "Try again."); return; }
  $("dlg").close();
  await load();
  banner(msg("ok", "Recorded No Drinks.", label(date)));
}

async function removeRecord(id, box) {
  if (!sb) return;
  if (confirmDelete !== id) { confirmDelete = id; renderList(); return; }
  if (!navigator.onLine) { box.innerHTML = offlineMsg(); return; }
  const it = records.find((r) => r.id === id);
  const { error } = await sb.from(T_RECORDS).delete().eq("id", id);
  if (error) { box.innerHTML = msg("err", "Couldn't delete.", "Try again."); return; }
  confirmDelete = null;
  await load();
  banner(msg("ok", "Deleted.", it ? (it.kind === "no_drinks" ? `No Drinks on ${label(it.date)}` : `${it.name} on ${label(it.date)}`) : ""));
}

/* ---------- Manage Drinks ---------- */
function openDrinks() {
  editDrinkId = null;
  confirmDrinkDelete = false;
  fillDrinkForm(null);
  $("drinkMsg").innerHTML = "";
  renderDrinkList();
  if (!$("dlgDrinks").open) $("dlgDrinks").showModal();
}
function fillDrinkForm(d) {
  editDrinkId = d ? d.id : null;
  confirmDrinkDelete = false;
  $("dName").value = d ? d.name : "";
  $("dVol").value = d ? num(d.volume_ml) : "";
  $("dAbv").value = d ? num(d.abv) : "";
  $("dSave").textContent = d ? "Save" : "Add";
  $("dNew").hidden = !d;
  $("dDel").hidden = !d;
  $("dDel").textContent = "Delete";
  updateDrinkNow();
}
function updateDrinkNow() {
  const v = +$("dVol").value, a = +$("dAbv").value;
  $("dNow").textContent = v > 0 && $("dAbv").value !== "" && a >= 0 ? `${f1(grams(v, a, 1))}g` : "-";
}
function renderDrinkList() {
  $("drinkList").innerHTML = drinks.length
    ? drinks.map((d) => `<button class="row drow" type="button" data-drink="${esc(d.id)}" aria-pressed="${editDrinkId === d.id}"><span><span class="t">${esc(d.name)}</span><span class="m">${num(d.volume_ml)}ml · ${num(d.abv)}%</span></span><span class="r g">${f1(grams(d.volume_ml, d.abv, 1))}g</span></button>`).join("")
    : '<p class="empty">No drinks yet. Add one above.</p>';
}

async function saveDrink(e) {
  e.preventDefault();
  if (!sb) return;
  const name = clean($("dName").value);
  const volume_ml = +$("dVol").value;
  const abv = +$("dAbv").value;
  if (!name) { $("drinkMsg").innerHTML = msg("err", "Enter a Name.", "It is required."); return; }
  if (!(volume_ml > 0)) { $("drinkMsg").innerHTML = msg("err", "Enter a Volume.", "Use ml, like 350."); return; }
  if ($("dAbv").value === "" || !(abv >= 0 && abv <= 100)) { $("drinkMsg").innerHTML = msg("err", "Enter an ABV.", "Use %, like 5."); return; }
  // 名前と容量の両方が同じお酒は登録できない(名前が同じでも容量が違えば登録できる)
  if (drinks.some((d) => d.id !== editDrinkId && key(d.name) === key(name) && d.volume_ml === volume_ml)) {
    $("drinkMsg").innerHTML = msg("err", "Already registered.", `${name} ${num(volume_ml)}ml is in the list.`);
    return;
  }
  if (!navigator.onLine) { $("drinkMsg").innerHTML = offlineMsg(); return; }
  const v = { name, volume_ml, abv, updated_at: new Date().toISOString() };
  $("dSave").disabled = true;
  const wasEdit = !!editDrinkId;
  const { error } = await (wasEdit ? sb.from(T_MASTER).update(v).eq("id", editDrinkId) : sb.from(T_MASTER).insert(v));
  $("dSave").disabled = false;
  if (error) { $("drinkMsg").innerHTML = msg("err", "Couldn't save.", "Try again."); return; }
  await load();
  fillDrinkForm(null);
  renderDrinkList();
  $("drinkMsg").innerHTML = msg("ok", wasEdit ? "Updated." : "Added.", `${name} ${num(volume_ml)}ml. Past records keep their own copy.`);
}

async function deleteDrink() {
  if (!sb || !editDrinkId) return;
  if (!confirmDrinkDelete) { confirmDrinkDelete = true; $("dDel").textContent = "Tap again to delete"; return; }
  if (!navigator.onLine) { $("drinkMsg").innerHTML = offlineMsg(); return; }
  const d = drinks.find((x) => x.id === editDrinkId);
  const { error } = await sb.from(T_MASTER).delete().eq("id", editDrinkId);
  if (error) { $("drinkMsg").innerHTML = msg("err", "Couldn't delete.", "Try again."); return; }
  await load();
  fillDrinkForm(null);
  renderDrinkList();
  $("drinkMsg").innerHTML = msg("ok", "Deleted.", d ? `${d.name} ${num(d.volume_ml)}ml. Past records are kept.` : "");
}

/* ---------- JSON の書き出し ---------- */
function exportJson() {
  const d = today();
  const body = {
    exported_at: d, source: APP_NAME,
    drinks: drinks.map(({ id, name, volume_ml, abv }) => ({ id, name, volume_ml, abv })),
    records: records.map((r) => (r.kind === "no_drinks"
      ? { id: r.id, kind: r.kind, date: r.date, created_at: r.created_at, updated_at: r.updated_at }
      : { id: r.id, kind: r.kind, date: r.date, drink_id: r.drink_id, name: r.name, volume_ml: r.volume_ml, abv: r.abv, count: r.count, grams: r.grams, memo: r.memo, created_at: r.created_at, updated_at: r.updated_at })),
    comment: comment ? { text: comment.text, generated_at: comment.generated_at } : null,
  };
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(body, null, 1)], { type: "application/json" }));
  a.download = `Drinks Export_${d.slice(2).replace(/-/g, "")}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ---------- イベント ---------- */
function wireEvents() {
  $("loginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!sb) return;
    const email = $("iEmail").value.trim();
    const password = $("iPass").value;
    if (!email || !password) { banner(msg("err", "Enter your email and password.")); return; }
    if (!navigator.onLine) { banner(offlineMsg()); return; }
    $("bLogin").disabled = true;
    const { error } = await sb.auth.signInWithPassword({ email, password });
    $("bLogin").disabled = false;
    if (error) { banner(msg("err", "Couldn't sign in.", "Email or password is wrong. Try again.")); return; }
    $("iPass").value = "";
    banner("");
  });

  $("period").addEventListener("click", (e) => {
    const b = e.target.closest("[data-p]");
    if (!b) return;
    period = b.dataset.p;
    renderOverview();
    renderComments();
  });

  $("bAdd").addEventListener("click", () => openForm(null));
  $("recForm").addEventListener("submit", saveRecord);
  $("bNoDrinks").addEventListener("click", saveNoDrinks);
  ["iDate", "iDrink", "iCount"].forEach((id) => { $(id).addEventListener("input", updateFormState); $(id).addEventListener("change", updateFormState); });
  $("bGoDrinks").addEventListener("click", () => { $("dlg").close(); openDrinks(); });
  document.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => b.closest("dialog").close()));

  $("more").addEventListener("click", () => { expanded = !expanded; renderList(); if (!expanded) $("list").scrollIntoView({ block: "start" }); });
  $("list").addEventListener("click", (e) => {
    const box = (el) => el.closest(".detail").querySelector(".dmsg");
    const ed = e.target.closest("[data-edit]");
    if (ed) { openForm(ed.dataset.edit); return; }
    const del = e.target.closest("[data-del]");
    if (del) { removeRecord(del.dataset.del, box(del)); return; }
    const row = e.target.closest(".row[data-day]");
    if (!row) return;
    openDay = openDay === row.dataset.day ? null : row.dataset.day;
    confirmDelete = null;
    renderList();
  });

  // Daily のグラフは数字が重なるので、棒を押したときに値を出す
  $("daily").addEventListener("click", (e) => {
    const c = e.target.closest("[data-i]");
    if (!c) return;
    $("dailyNote").textContent = c.title;
  });

  $("bCopy").addEventListener("click", copyPrompt);
  $("bPaste").addEventListener("click", () => togglePaste($("ccPaste").hidden));
  $("bSaveComment").addEventListener("click", saveComment);
  $("bCancelComment").addEventListener("click", () => togglePaste(false));

  $("bDrinks").addEventListener("click", openDrinks);
  $("drinkForm").addEventListener("submit", saveDrink);
  $("dNew").addEventListener("click", () => { fillDrinkForm(null); renderDrinkList(); $("drinkMsg").innerHTML = ""; });
  $("dDel").addEventListener("click", deleteDrink);
  ["dVol", "dAbv"].forEach((id) => $(id).addEventListener("input", updateDrinkNow));
  $("drinkList").addEventListener("click", (e) => {
    const b = e.target.closest("[data-drink]");
    if (!b) return;
    fillDrinkForm(drinks.find((d) => d.id === b.dataset.drink));
    renderDrinkList();
    $("drinkMsg").innerHTML = "";
    $("dName").focus();
  });

  $("bExport").addEventListener("click", exportJson);
  $("bOut").addEventListener("click", async () => { if (sb) await sb.auth.signOut(); });

  addEventListener("offline", () => { if (loggedIn) banner(offlineMsg()); });
  addEventListener("online", () => { if (loggedIn) load(); else banner(""); });
}

function registerSW() {
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
}
