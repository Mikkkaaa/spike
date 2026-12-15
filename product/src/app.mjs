import { creativeExample } from "./creative.mjs";
import { campaignQuestions, answerCampaignQuestion } from "./campaign-agent.mjs";
import { measuredReport, compareWeeklyRows } from "./measured.mjs";
import { getDemoReport, getCampaignNote } from "./demo-report.mjs";
import { buildSummary, findHistoricalSignals } from "./analysis.mjs";
import { findGaps, isWordstatMonthlyCSV, parseCSV, parseWordstatMonthlyCSV } from "./csv.mjs";
import { readHistory, saveReport, deleteReport } from "./history.mjs";
import { WORDSTAT_ENDPOINT } from "./wordstat-config.mjs";
import { findPlacements } from "./placements.mjs";
import { groupCampaigns, isCompleteWordstatRange } from "./campaigns.mjs";
import { CAMPAIGN_DATA } from "./campaign-data.mjs";
import { parsePlacementCSV, dedupeImportedPlacements, MAX_PLACEMENT_CSV_BYTES } from "./placement-import.mjs";
import { OPEN_PLACEMENTS } from "./open-placements.mjs";
import { searchCampaigns } from "./search.mjs";

const $ = (id) => document.getElementById(id);
let archiveSnapshot;
let measuredSnapshot;
let archiveRequest = 0;
async function searchAndRender(showAll = false) {
  const request = ++archiveRequest;
  const query = $("placements-query").value.trim();
  abandonCampaignSelection();
  $("campaign-results").replaceChildren();
  $("campaign-picker").hidden = true;
  showPlacementEvents(query);
  newsQuery = query;
  if ($("news-panel").open) showNews(query);
  if (!showAll && query.length < 2) {
    $("placements-status").textContent = query ? "Введите ещё один символ." : "Начните вводить название или выберите бренд выше.";
    return;
  }
  $("placements-status").textContent = "Ищем кампании…";
  let archive = [];
  let failed = false;
  try {
    archiveSnapshot ??= fetch(new URL("../examples/campaign-archive.json", import.meta.url)).then(response => {
      if (!response.ok) throw new Error();
      return response.json();
    });
    archive = (await archiveSnapshot).campaigns;
  } catch {
    if (request !== archiveRequest) return;
    archiveSnapshot = undefined;
    failed = true;
  }
  if (request !== archiveRequest) return;
  let measurements;
  try {
    measuredSnapshot ??= fetch(new URL("../examples/wordstat-three.json", import.meta.url)).then(response => {
      if (!response.ok) throw new Error();
      return response.json();
    });
    measurements = await measuredSnapshot;
  } catch {
    if (request === archiveRequest) measuredSnapshot = undefined;
  }
  if (request !== archiveRequest) return;
  const campaigns = searchCampaigns(groupCampaigns(OPEN_PLACEMENTS, CAMPAIGN_DATA), archive, query)
    .map(c => ({...c, measured: measuredReport(measurements, c)}));
  $("placements-status").textContent = [
    campaigns.length ? `Найдено кампаний: ${campaigns.length}.` : "Кампаний по этому запросу не найдено. Попробуйте другое название.",
    failed ? "Архив не загрузился. Повторите поиск." : "",
  ].filter(Boolean).join(" ");
  $("campaign-picker").hidden = !campaigns.length;
  for (const campaign of campaigns) {
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = "campaign-choice";
    button.dataset.campaignId = campaign.id;
    button.setAttribute("aria-pressed", "false");
    button.textContent = campaign.launch.brand + " · " + campaign.launch.title + " · " + formatEvidenceDate(campaign.launch.date);
    button.addEventListener("click", () => {
      openCampaign(campaign);
      $("campaign-report").scrollIntoView({block: "start"});
    });
    item.append(button);
    $("campaign-results").append(item);
  }
}
$("placements-query").addEventListener("input", () => searchAndRender());
$("placements-form").addEventListener("submit", event => {
  event.preventDefault();
  searchAndRender();
});
document.querySelectorAll("[data-search-brand]").forEach(button => button.addEventListener("click", () => {
  $("placements-query").value = button.dataset.searchBrand;
  searchAndRender();
}));
$("archive-all").addEventListener("click", () => {
  $("placements-query").value = "";
  searchAndRender(true);
});
let newsSnapshot;
let newsRequest = 0;
let newsQuery = "";

async function showNews(query) {
  newsQuery = query;
  const request = ++newsRequest;
  const list = $("news-list");
  list.replaceChildren();
  $("news-status").textContent = "Загружаем публикации…";
  try {
    newsSnapshot ??= fetch(new URL("../examples/news.json", import.meta.url)).then(response => {
      if (!response.ok) throw new Error();
      return response.json();
    });
    const snapshot = await newsSnapshot;
    if (request !== newsRequest) return;
    const normalize = value => value.toLocaleLowerCase("ru").replace(/ё/g, "е").replace(/[^\p{L}\p{N}]+/gu, "");
    const needle = normalize(query);
    const rows = snapshot.articles.filter(row => !query || (needle && normalize(row.title).includes(needle)));
    $("news-status").textContent = `Публикаций: ${rows.length}. Дата сбора: ${formatEvidenceDate(snapshot.collected_at.slice(0, 10))}.`;
    for (const row of rows) {
      const item = document.createElement("li");
      item.className = "placement-item";
      const link = document.createElement("a");
      link.href = row.url;
      link.target = "_blank";
      link.rel = "noreferrer";
      link.textContent = row.title;
      const dates = document.createElement("p");
      const start = row.reported_start_on
        ? `Старт по сообщению издания — ${formatEvidenceDate(row.reported_start_on)} («${row.evidence}»).${row.year_from_publication ? " Год взят из даты публикации." : ""}`
        : "Точная дата старта не извлечена.";
      dates.textContent = `${row.source} · Опубликовано ${formatEvidenceDate(row.published_on)}. ${start}`;
      item.append(link, dates);
      list.append(item);
    }
  } catch {
    if (request !== newsRequest) return;
    newsSnapshot = undefined;
    $("news-status").textContent = "Не удалось загрузить публикации. Повторите поиск.";
  }
}
$("news-panel").addEventListener("toggle", () => {
  if ($("news-panel").open) showNews(newsQuery);
});
$("news-all").addEventListener("click", () => showNews(""));
let rows = [];
let metadata = {};
let cadence = "week";
let loadToken = 0;
let currentResult = null;
let currentSourceLabel = "";
let activeReportId = null;
let wordstatPendingToken = null;
let toastTimer;
let telegramBackHandler = null;
let campaignMode = false;
let selectedCampaign = null;
let importedPlacements = [];
let openSampleLoading = false;

const format = (value) =>
  new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 }).format(value);

function prettyDate(date) {
  return new Intl.DateTimeFormat("ru-RU", {
    month: "short",
    year: "2-digit",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
}

function clearResult() {
  for (const id of [
    "deviation",
    "percent",
    "actual",
    "baseline",
    "period-label",
  ]) {
    $(id).textContent = "—";
  }
  $("chart").replaceChildren();
  $("report-summary").textContent = "";
  $("radar-list").replaceChildren();
  $("radar-count").textContent = "—";
  $("quality").textContent = "";
  $("provenance").textContent = "";
  $("period-unit").textContent = "на период";
  $("unit-label").textContent = "единица измерения: запросы";
}

function clearReport() {
  hideCampaignAgent();
  $("analysis-result").hidden = true;
  $("radar-origin").textContent = "";
  for (const id of [
    "deviation",
    "percent",
    "actual",
    "baseline",
    "period-label",
  ])
    $(id).textContent = "—";
  $("chart").replaceChildren();
  $("report-summary").textContent = "";
  $("copy-summary").disabled = true;
  $("save-open").disabled = true;
  currentResult = null;
  $("chart-detail").textContent =
    "Наведите, коснитесь или выберите точку графика";
  $("result-jump").hidden = true;
}

function clearCampaignContext() {
  selectedCampaign = null;
  campaignMode = false;
  $("campaign-report").hidden = true;
  $("campaign-report-title").textContent = "";
  $("campaign-availability").textContent = "";
  $("campaign-range").textContent = "";
  $("campaign-scope").textContent = "";
  $("campaign-source").replaceChildren();
  $("campaign-events").replaceChildren();
  document.querySelectorAll(".campaign-choice").forEach((button) => button.setAttribute("aria-pressed", "false"));
}

function setError(message = "") {
  $("error").hidden = !message;
  $("error").textContent = message;
  if (message) clearReport();
}

function setBusy(busy) {
  $("run-campaign").disabled = busy;
  $("live-campaign").disabled = busy;
  $("csv-file").disabled = busy;
  $("cadence").disabled = busy || campaignMode;
  $("start-date").disabled = busy || campaignMode;
  $("end-date").disabled = busy || campaignMode;
  if ($("wordstat-phrase")) $("wordstat-phrase").disabled = busy;
  if ($("wordstat-load")) $("wordstat-load").disabled = busy;
  if (busy) $("source-label").textContent = "Загружается…";
  else if (!rows.length) $("source-label").textContent = "Источник не выбран";
}

function updateLiveAction() {
  const demand = selectedCampaign?.demand;
  $("live-campaign").hidden = $("wordstat-panel").hidden || !demand || !isCompleteWordstatRange(demand.start, demand.end, demand.cadence);
}

async function initWordstat() {
  if (WORDSTAT_ENDPOINT) {
    if (window.Telegram?.WebApp?.initData) $("wordstat-panel").hidden = false;
    updateLiveAction();
    return;
  }
  if (location.protocol !== "http:" || location.hostname !== "127.0.0.1") return;
  try {
    const response = await fetch("/api/health", { headers: { Accept: "application/json" } });
    const payload = response.ok ? await response.json() : null;
    if (payload?.available === true) $("wordstat-panel").hidden = false;
    updateLiveAction();
  } catch {
    // Static hosting has no local proxy; keep the optional control hidden.
  }
}

async function requestWordstat({ phrase, start, end, cadence: selectedCadence }) {
  const endpoint = WORDSTAT_ENDPOINT || "/api/wordstat";
  const initData = WORDSTAT_ENDPOINT ? window.Telegram?.WebApp?.initData : "";
  if (WORDSTAT_ENDPOINT && !initData) throw new Error("Откройте приложение из Telegram.");
  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", ...(initData ? { "X-Telegram-Init-Data": initData } : {}) },
    body: JSON.stringify({ phrase, cadence: selectedCadence, start, end }),
    ...(WORDSTAT_ENDPOINT ? { credentials: "omit", redirect: "error" } : {}),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || "Не удалось получить данные Вордстата.");
  return payload;
}

$("wordstat-load").addEventListener("click", async () => {
  const phrase = $("wordstat-phrase").value.trim();
  if (!phrase) {
    $("wordstat-status").textContent = "Введите поисковую фразу.";
    $("wordstat-phrase").focus();
    return;
  }
  const start = $("start-date").value;
  const end = $("end-date").value;
  if (!start || !end) {
    $("wordstat-status").textContent = "Укажите первый и последний период кампании.";
    return;
  }
  const selectedCadence = $("cadence").value;
  const token = beginLoad();
  wordstatPendingToken = token;
  // beginLoad resets the CSV campaign selection; restore the captured range
  // while the request is pending so failures are directly retryable.
  $("start-date").value = start;
  $("end-date").value = end;
  $("wordstat-status").textContent = "Запрашиваем данные…";
  try {
    const payload = await requestWordstat({ phrase, start, end, cadence: selectedCadence });
    if (token !== loadToken) return;
    const csv = `date,value\n${payload.rows.map((row) => `${row.date},${row.value}`).join("\n")}`;
    load(csv, { source: "Яндекс Вордстат", title: phrase, unit: "запросов", campaignStart: start, campaignEnd: end, ephemeral: Boolean(WORDSTAT_ENDPOINT) }, `Вордстат · ${phrase}`, selectedCadence);
    $("wordstat-status").textContent = "Данные загружены.";
  } catch (error) {
    if (token === loadToken) {
      setError(error.message);
      $("wordstat-status").textContent = error.message;
    }
  } finally {
    if (wordstatPendingToken === token) wordstatPendingToken = null;
    endLoad(token);
  }
});

function beginLoad({ keepCampaign = false } = {}) {
  const token = ++loadToken;
  if (!keepCampaign) clearCampaignContext();
  rows = [];
  metadata = {};
  clearResult();
  clearReport();
  $("start-date").value = "";
  $("end-date").value = "";
  setError();
  setBusy(true);
  return token;
}

function abandonCampaignSelection() {
  if ($("campaign-report").hidden) return;
  ++loadToken;
  rows = [];
  metadata = {};
  clearResult();
  clearReport();
  clearCampaignContext();
  $("source-label").textContent = "Источник не выбран";
  $("start-date").value = "";
  $("end-date").value = "";
  setError();
  setBusy(false);
}

function endLoad(token) {
  if (token === loadToken) setBusy(false);
}

function hideCampaignAgent() {
  $("campaign-agent").hidden = true;
  $("agent-campaign").textContent = "";
  $("agent-answer").textContent = "";
  $("agent-links").replaceChildren();
  for (const button of $("agent-questions").children) button.setAttribute("aria-pressed", "false");
}

function showCampaignAnswer(id) {
  const answer = answerCampaignQuestion(id, {campaign: selectedCampaign, meta: metadata, result: currentResult, cadence});
  if (!answer) return hideCampaignAgent();
  $("agent-answer").textContent = answer.text;
  $("agent-links").replaceChildren(...answer.links.map(({label, href}) => {
    const link = document.createElement("a");
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = label;
    return link;
  }));
  for (const button of $("agent-questions").children) {
    button.setAttribute("aria-pressed", String(button.dataset.question === id));
  }
  $("agent-campaign").textContent = selectedCampaign.launch.brand + " · " + selectedCampaign.launch.title;
  $("campaign-agent").hidden = false;
}

for (const {id, label} of campaignQuestions) {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.question = id;
  button.textContent = label;
  button.setAttribute("aria-controls", "agent-answer");
  button.addEventListener("click", () => showCampaignAnswer(id));
  $("agent-questions").append(button);
}

function render() {
  if (!rows.length) return false;

  try {
    renderRadar();
    const start = $("start-date").value;
    const end = $("end-date").value;
    if (!start || !end)
      throw new Error("Выберите первый и последний период кампании.");
    const result = compareWeeklyRows(rows, start, end, metadata.excludedWeek);
    currentResult = result;
    setError();

    const shortUnit =
      metadata.unit === "пункты индекса"
        ? "п. индекса"
        : metadata.unit || "запр.";
    $("deviation").textContent =
      `${result.deviation > 0 ? "+" : ""}${format(result.deviation)} ${shortUnit}`;
    $("percent").textContent =
      result.percent === null
        ? "% не рассчитывается: базовый уровень равен нулю"
        : `${result.percent > 0 ? "+" : ""}${format(result.percent)}% к базовому уровню`;
    $("actual").textContent = format(result.actual);
    $("actual-label").textContent = metadata.excludedWeek ? "4 НЕДЕЛИ ПОСЛЕ СТАРТА" : "СРЕДНЕЕ ЗА ПЕРИОД";
    $("chart-phase-end").textContent = metadata.excludedWeek ? "После недели запуска" : "Период сравнения";
    $("baseline").textContent = format(result.baseline);
    const displayEnd = inclusivePeriodEnd(end, cadence);
    $("period-label").textContent = metadata.campaignId
      ? `${formatEvidenceDate(start)} — ${formatEvidenceDate(displayEnd)}`
      : `${prettyDate(start)} — ${prettyDate(end)}`;
    $("unit-label").textContent =
      `единица измерения: ${metadata.unit || "запросы"}`;
    $("period-unit").textContent =
      `среднее за ${cadence === "month" ? "месяц" : "неделю"}`;
    $("quality").textContent =
      `Загружено ${rows.length} периодов. Шаг: ${cadence === "month" ? "месяц" : "неделя"}.`;
    $("provenance").replaceChildren();
    if (metadata.source || metadata.title) {
      const label = document.createElement("span");
      label.textContent = `Источник: ${metadata.source || metadata.title}. ${metadata.description || ""}`;
      $("provenance").append(label);
      if (metadata.sourceUrl?.startsWith("https://")) {
        const link = document.createElement("a");
        link.href = metadata.sourceUrl;
        link.target = "_blank";
        link.rel = "noreferrer";
        link.textContent = " Открыть источник";
        $("provenance").append(link);
      }
    }
    const summaryUnit =
      metadata.unit === "пункты индекса"
        ? "п. индекса"
        : metadata.unit || "запросов";
    $("report-summary").textContent = buildSummary(
      rows,
      result,
      start,
      displayEnd,
      summaryUnit,
    );
    const demo = metadata.demo === true;
    const origin = demo ? "Демонстрационные данные · условные значения" : (metadata.source || "Данные пользователя");
    $("result-kind").textContent = origin;
    $("chart-series").textContent = demo ? "Демо" : "Значение";
    $("radar-origin").textContent = origin;
    $("campaign-commentary").hidden = !metadata.note;
    $("campaign-commentary").textContent = metadata.note || "";
    if (demo) $("report-summary").textContent = metadata.answer;
    $("analysis-result").hidden = false;
    $("copy-summary").disabled = false;
    $("save-open").disabled = metadata.ephemeral === true;
    $("save-note").textContent = metadata.ephemeral === true
      ? (demo ? "Учебный график доступен в карточке этой кампании." : "Данные запроса доступны только в этой сессии и не сохраняются в историю.")
      : "Ничего не сохранится без вашего действия";
    $("result-jump").hidden = false;
    drawChart(result, start, end);
    showCampaignAnswer("trend");
    return true;
  } catch (error) {
    setError(error.message);
    return false;
  }
}

function renderRadar() {
  const signals = findHistoricalSignals(rows);
  $("radar-count").textContent = `${signals.length} сигналов`;
  $("radar-list").replaceChildren(
    ...signals.map((signal) => {
      const item = document.createElement("li");
      item.textContent = signal.unscorable
        ? `${signal.date}: значение ${format(signal.value)} после нулевой базы; процент не рассчитан.`
        : `${signal.date}: ${format(signal.value)} против ${format(signal.baseline)} за предыдущие 4 периода (${signal.percent > 0 ? "+" : ""}${format(signal.percent)}%).`;
      return item;
    }),
  );
  if (!signals.length) {
    const item = document.createElement("li");
    item.textContent =
      rows.length < 5
        ? "Нужно минимум 5 периодов для первого сравнения."
        : "Сигналов выше порога нет.";
    $("radar-list").append(item);
  }
}

function drawChart(result, start, end) {
  const view = rows.filter((row) => row.date <= end);
  const width = 700;
  const height = 205;
  const padding = { left: 38, right: 8, top: 14, bottom: 24 };
  const values = view.map((row) => row.value).concat(result.baseline);
  let max = Math.max(...values) * 1.12 || 1;
  let min = Math.min(...values) * 0.88;
  if (max === min) max = min + 1;

  const x = (index) =>
    padding.left +
    (index * (width - padding.left - padding.right)) /
      Math.max(1, view.length - 1);
  const y = (value) =>
    padding.top +
    ((max - value) * (height - padding.top - padding.bottom)) / (max - min);
  const points = view
    .map((row, index) => `${x(index)},${y(row.value)}`)
    .join(" ");
  const baselineY = y(result.baseline);
  const campaignStartIndex = view.findIndex((row) => row.date >= start);
  const grid = [0, 0.5, 1]
    .map((position) => {
      const lineY =
        padding.top + position * (height - padding.top - padding.bottom);
      return `<line x1="${padding.left}" x2="${width}" y1="${lineY}" y2="${lineY}" stroke="var(--chart-grid)"/><text x="0" y="${lineY + 3}" fill="var(--chart-label)" font-size="9">${format(max - position * (max - min))}</text>`;
    })
    .join("");
  const phase = date => date === metadata.excludedWeek ? "неделя запуска, исключена из сравнения" : date >= start ? "период сравнения" : "до кампании";
  const dots = view
    .map(
      (row, index) => `
    <circle cx="${x(index)}" cy="${y(row.value)}" r="6" fill="${row.date >= start ? "var(--chart-actual)" : "var(--chart-past)"}" stroke="${row.date >= start ? "var(--chart-actual)" : "var(--chart-past)"}" stroke-width="12" stroke-opacity="0.01" tabindex="0" role="button" aria-label="${row.date}, ${format(row.value)}; ${phase(row.date)}" data-date="${row.date}" data-value="${row.value}">
      <title>${row.date}: ${format(row.value)}</title>
    </circle>`,
    )
    .join("");
  const stepWidth =
    (width - padding.left - padding.right) / Math.max(1, view.length - 1);
  const dividerX = x(campaignStartIndex) - stepWidth / 2;
  const divider =
    campaignStartIndex > 0 && campaignStartIndex < view.length
      ? `<line x1="${dividerX}" x2="${dividerX}" y1="${padding.top}" y2="${height - padding.bottom}" stroke="var(--chart-actual)" stroke-dasharray="3 4"/>`
      : "";

  $("chart").innerHTML = `
    <svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="group" aria-label="Точки спроса по датам">
      ${grid}${divider}
      <line x1="${padding.left}" x2="${width}" y1="${baselineY}" y2="${baselineY}" stroke="var(--chart-baseline)" stroke-dasharray="4 5"/>
      <polyline points="${points}" fill="none" stroke="var(--chart-actual)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>
      ${dots}
      <text x="${width - 4}" y="${baselineY - 5}" text-anchor="end" fill="var(--chart-label)" font-size="9">База ${format(result.baseline)}</text>
      <text x="${padding.left}" y="${height - 3}" fill="var(--chart-label)" font-size="9">${prettyDate(view[0].date)}</text>
      <text x="${width - 4}" y="${height - 3}" text-anchor="end" fill="var(--chart-label)" font-size="9">${prettyDate(view.at(-1).date)}</text>
    </svg>`;
  const showDetail = (point) => {
    $("chart-detail").textContent =
      `${point.dataset.date} · ${format(Number(point.dataset.value))} ${metadata.unit || "запросов"} · ${phase(point.dataset.date)}`;
  };
  $("chart")
    .querySelectorAll("circle[data-date]")
    .forEach((point) => {
      point.addEventListener("focus", () => showDetail(point));
      point.addEventListener("mouseenter", () => showDetail(point));
      point.addEventListener("click", () => showDetail(point));
      point.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          showDetail(point);
        }
      });
    });
}

function load(
  text,
  sourceMetadata = {},
  label = "Загруженный файл",
  selectedCadence = $("cadence").value,
) {
  const parsedRows = parseCSV(text, selectedCadence);
  const gaps = findGaps(parsedRows, selectedCadence);
  if (gaps.length) {
    const missing = gaps.slice(0, 4).join(", ");
    const more = gaps.length > 4 ? "…" : "";
    throw new Error(
      `В CSV есть пропущенные периоды: ${missing}${more}. Заполните их или исправьте диапазон.`,
    );
  }

  cadence = selectedCadence;
  $("cadence").value = selectedCadence;
  rows = parsedRows;
  metadata = sourceMetadata;
  $("source-label").textContent = label;
  $("start-date").value = metadata.campaignStart || rows.at(-1).date;
  $("end-date").value = metadata.campaignEnd || rows.at(-1).date;
  return render();
}


$("csv-file").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  event.target.value = "";

  const token = beginLoad();
  try {
    let text = await file.text();
    if (token !== loadToken) return;
    let source = {};
    let selectedCadence = $("cadence").value;
    let label = file.name;
    if (isWordstatMonthlyCSV(text)) {
      text = `date,value\n${parseWordstatMonthlyCSV(text).map((row) => `${row.date},${row.value}`).join("\n")}`;
      source = { source: "Яндекс Вордстат", title: "Импортированная месячная динамика", unit: "запросов", sourceUrl: "https://wordstat.yandex.ru/" };
      selectedCadence = "month";
      label = "Яндекс Вордстат";
    }
    load(text, source, label, selectedCadence);
  } catch (error) {
    if (token === loadToken) setError(error.message);
  } finally {
    endLoad(token);
  }
});

$("start-date").addEventListener("change", render);
$("end-date").addEventListener("change", render);

const placementKinds = {
  airing: "Фактический эфир",
  launch: "Старт кампании",
  post: "Опубликованный пост",
  announcement: "Анонс",
};

function showPlacementEvents(query) {
  const matches = query.length >= 2 ? findPlacements(query, [...OPEN_PLACEMENTS, ...importedPlacements]) : [];
  const standaloneMatches = matches.filter(item => !item.campaignId);
  const results = $("placements-results");
  results.replaceChildren();
  $("placements-earliest").hidden = true;
  $("placement-events-title").hidden = !standaloneMatches.length;
  for (const placement of standaloneMatches) {
    const item = document.createElement("li");
    item.className = "placement-item";
    const title = document.createElement("h3");
    title.textContent = `${placement.brand} · ${placement.title}`;
    const meta = document.createElement("p");
    const date = new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${placement.date}T00:00:00Z`));
    meta.textContent = `${date} · ${placement.imported ? "Эфир из выгрузки" : placementKinds[placement.kind] || placement.kind} · ${placement.platform}`;
    item.append(title, meta);
    if (placement.details || placement.phrase) {
      const details = document.createElement("p");
      details.textContent = [placement.details, placement.phrase && `Фраза: ${placement.phrase}`].filter(Boolean).join(" ");
      item.append(details);
    }
    const source = document.createElement("p");
    source.append(document.createTextNode(`Источник: ${placement.source} · `));
    if (typeof placement.url === "string" && placement.url.startsWith("https://")) {
      const link = document.createElement("a");
      link.href = placement.url;
      link.target = "_blank";
      link.rel = "noreferrer";
      link.textContent = "Проверить публикацию";
      source.append(link);
    } else {
      source.append(document.createTextNode("ссылка не указана"));
    }
    item.append(source);
    results.append(item);
  }
  const loadedAirings = standaloneMatches.filter((item) => item.kind === "airing" && item.creativeId);
  if (loadedAirings.length) {
    const earliest = loadedAirings.reduce((a, b) => a.date < b.date ? a : b);
    $("placements-earliest").textContent = `Самый ранний найденный эфир в загруженной подборке — ${formatEvidenceDate(earliest.date)}`;
    $("placements-earliest").hidden = false;
  }
}

$("placement-csv").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  try {
    if (file.size > MAX_PLACEMENT_CSV_BYTES) throw new Error("Файл больше 2 МБ.");
    const added = appendImportedPlacements(await file.text());
    $("placements-status").textContent = `Импортировано новых записей: ${added.length}. Выполните поиск бренда, чтобы показать их.`;
  } catch (error) {
    $("placement-import-status").textContent = `Импорт отклонён: ${error.message} В подборке осталось ${importedPlacements.length} ранее загруженных записей.`;
  }
});

function appendImportedPlacements(text) {
  const parsed = parsePlacementCSV(text);
  const added = dedupeImportedPlacements([...OPEN_PLACEMENTS, ...importedPlacements], parsed);
  importedPlacements = [...importedPlacements, ...added];
  $("placement-import-status").textContent = `Загружено записей: ${importedPlacements.length}. Данные отражают только загруженные свидетельства.`;
  return added;
}

$("open-sample-btn").addEventListener("click", async () => {
  if (openSampleLoading) return;
  openSampleLoading = true;
  const button = $("open-sample-btn");
  button.disabled = true;
  button.textContent = "Загружаем выборку…";
  $("open-sample-status").textContent = "Загружаем 20 публичных эфиров…";
  try {
    const response = await fetch("./examples/admonitor-open-cards.csv", { headers: { Accept: "text/csv" } });
    if (!response.ok) throw new Error("Не удалось загрузить открытую выборку.");
    const added = appendImportedPlacements(await response.text());
    $("open-sample-status").textContent = added.length
      ? `Загружено новых эфиров: ${added.length}. Введите «ВТБ» или «Совкомбанк» для поиска.`
      : "Эти эфиры уже загружены. Введите «ВТБ» или «Совкомбанк» для поиска.";
    if ($("placements-query").value.trim() && $("campaign-report").hidden)
      $("placements-form").requestSubmit();
  } catch (error) {
    $("open-sample-status").textContent = `Не удалось загрузить выборку: ${error.message} Нажмите кнопку, чтобы повторить.`;
  } finally {
    openSampleLoading = false;
    button.disabled = false;
    button.textContent = "Загрузить открытую выборку";
  }
});

function formatEvidenceDate(value) {
  return new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(value + "T00:00:00Z"));
}

function inclusivePeriodEnd(value, selectedCadence) {
  const date = new Date(value + "T00:00:00Z");
  if (selectedCadence === "week") date.setUTCDate(date.getUTCDate() + 6);
  else date.setUTCMonth(date.getUTCMonth() + 1, 0);
  return date.toISOString().slice(0, 10);
}

function renderCampaignEvidence(campaign) {
  const list = $("campaign-events");
  list.replaceChildren();
  for (const event of [campaign.launch, ...campaign.events]) {
    const item = document.createElement("li");
    const title = document.createElement("strong");
    title.textContent = formatEvidenceDate(event.date) + " · " + (placementKinds[event.kind] || event.kind) + ": " + event.title;
    item.append(title);
    if (event.platform) {
      const platform = document.createElement("p");
      platform.textContent = event.platform;
      item.append(platform);
    }
    if (event.details) {
      const details = document.createElement("p");
      details.textContent = event.details;
      item.append(details);
    }
    if (event.url?.startsWith("https://")) {
      const link = document.createElement("a");
      link.href = event.url;
      link.target = "_blank";
      link.rel = "noreferrer";
      link.textContent = "Источник: " + event.source;
      item.append(link);
    }
    list.append(item);
  }
}

function openCampaign(campaign) {
  const token = beginLoad({keepCampaign: true});
  selectedCampaign = campaign;
  campaignMode = true;
  endLoad(token);
  const {launch, cached, measured} = campaign;
  document.querySelectorAll(".campaign-choice").forEach(button => {
    button.setAttribute("aria-pressed", String(button.dataset.campaignId === campaign.id));
  });
  $("campaign-report").hidden = false;
  $("campaign-report-title").textContent = launch.brand + " · " + launch.title;
  $("campaign-range").textContent = "Старт " + formatEvidenceDate(launch.date);
  $("campaign-availability").textContent = measured || cached?.rows?.length ? "Есть ряд Вордстата" : "Учебный график";
  $("campaign-scope").textContent = measured?.description ?? (cached?.rows?.length
    ? "Анализ использует опубликованный ряд Вордстата. " + (cached.coverageNote || "")
    : "Дата запуска взята из публикации. Для демонстрации анализа подготовлены условные значения.");
  const creative = creativeExample(campaign);
  const link = $("creative-example");
  link.hidden = !creative;
  if (creative) {
    link.href = creative.url;
    link.textContent = creative.label + " ↗";
  } else link.removeAttribute("href");
  $("campaign-source").replaceChildren();
  const sourceUrl = measured?.sourceUrl || cached?.sourceUrl;
  if (sourceUrl?.startsWith("https://")) {
    const source = document.createElement("a");
    source.href = sourceUrl;
    source.target = "_blank";
    source.rel = "noopener noreferrer";
    source.textContent = "Источник поисковой статистики ↗";
    $("campaign-source").append(source);
  }
  $("campaign-evidence").open = false;
  renderCampaignEvidence(campaign);
  updateLiveAction();
}

async function runCampaign(live = false) {
  const campaign = selectedCampaign;
  if (!campaign) return;
  const {id, launch, cached, demand} = campaign;
  const token = beginLoad({keepCampaign: true});
  try {
    let reportRows, meta, cadence;
    if (live) {
      $("campaign-availability").textContent = "Запрашиваем Вордстат…";
      const payload = await requestWordstat(demand);
      if (token !== loadToken) return;
      reportRows = payload.rows;
      cadence = demand.cadence;
      meta = {source: "Яндекс Вордстат", unit: "запросов", title: demand.phrase, campaignStart: demand.start, campaignEnd: demand.end, ephemeral: Boolean(WORDSTAT_ENDPOINT), note: getCampaignNote(campaign)};
    } else if (campaign.measured) {
      const m = campaign.measured;
      reportRows = m.rows;
      cadence = "week";
      meta = {source: m.source, sourceUrl: m.sourceUrl, unit: "запросов", title: m.phrase, campaignStart: m.start,
        campaignEnd: m.end, excludedWeek: m.excludedWeek, description: m.description,
        note: m.insight || getCampaignNote(campaign)};
    } else if (cached?.rows?.length && demand) {
      reportRows = cached.rows;
      cadence = demand.cadence;
      meta = {source: "Яндекс Вордстат", sourceUrl: cached.sourceUrl, unit: "запросов", title: demand.phrase,
        campaignStart: demand.start, campaignEnd: [demand.end, cached.rows.at(-1).date].sort()[0],
        description: [cached.region, cached.devices, cached.coverageNote].filter(Boolean).join(" · "), note: getCampaignNote(campaign)};
    } else {
      const demo = getDemoReport(campaign);
      reportRows = demo.rows;
      cadence = demo.cadence;
      meta = {source: demo.label, title: launch.title, unit: demo.unit, campaignStart: demo.start, campaignEnd: demo.end,
        demo: true, ephemeral: true, answer: demo.answer};
    }
    const csv = "date,value\n" + reportRows.map(r => r.date + "," + r.value).join("\n");
    if (!load(csv, {...meta, campaignId: id}, meta.source, cadence)) throw new Error($("error").textContent || "Неполный ряд.");
    $("campaign-availability").textContent = meta.demo ? "Учебный график готов" : "Отчёт Вордстата готов";
    $("analysis-result").focus({preventScroll:true});
    $("analysis-result").scrollIntoView({block:"start"});
  } catch (error) {
    if (token === loadToken) {
      setError(error.message);
      $("campaign-availability").textContent = "Не удалось построить график. " + error.message;
    }
  } finally { endLoad(token); }
}
$("run-campaign").addEventListener("click", () => runCampaign());
$("live-campaign").addEventListener("click", () => runCampaign(true));
$("creative-example").addEventListener("click", event => {
  const webApp = window.Telegram?.WebApp;
  if (!webApp?.initData || !webApp.openLink || !webApp.isVersionAtLeast?.("6.1")) return;
  try {
    webApp.openLink(event.currentTarget.href);
    event.preventDefault();
  } catch { /* Older clients can still follow the ordinary HTTPS link. */ }
});

function initTelegram() {
  if (WORDSTAT_ENDPOINT) initWordstat();
  if (!window.Telegram?.WebApp) return;
  const app = window.Telegram.WebApp;
  if (!app.initData && (!app.platform || app.platform === "unknown")) return;
  app.ready();
  app.expand();
  const mappings = {
    bg_color: "--ink",
    secondary_bg_color: "--ink2",
    text_color: "--mist",
    hint_color: "--slate",
    button_color: "--blue",
    button_text_color: "--white",
  };
  const applyTelegramTheme = () => {
    if (app.colorScheme === "light" || app.colorScheme === "dark")
      document.documentElement.dataset.telegramTheme = app.colorScheme;
    for (const [key, property] of Object.entries(mappings)) {
      const color = app.themeParams?.[key];
      if (/^#[\da-f]{6}$/i.test(color || ""))
        document.documentElement.style.setProperty(property, color);
    }
    for (const edge of ["top", "bottom"]) {
      const inset = Math.max(
        app.safeAreaInset?.[edge] || 0,
        app.contentSafeAreaInset?.[edge] || 0,
      );
      document.documentElement.style.setProperty(
        `--telegram-safe-${edge}`,
        `${inset}px`,
      );
    }
  };
  applyTelegramTheme();
  app.onEvent?.("themeChanged", applyTelegramTheme);
  app.onEvent?.("safeAreaChanged", applyTelegramTheme);
}

function toast(message) {
  $("toast").textContent = message;
  $("toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.remove("show"), 2400);
}

function switchTab(name) {
  for (const tab of document.querySelectorAll('[role="tab"]')) {
    const selected = tab.id === `tab-${name}`;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
    $(`view-${tab.id.slice(4)}`).hidden = !selected;
  }
  if (name === "history") renderHistory();
  if (name !== "analysis" && telegramBackHandler) {
    const webApp = window.Telegram?.WebApp;
    const back = webApp?.initData ? webApp.BackButton : null;
    back?.hide();
    back?.offClick(telegramBackHandler);
    telegramBackHandler = null;
  }
}

document.querySelectorAll('[role="tab"]').forEach((tab) => {
  tab.addEventListener("click", () => switchTab(tab.id.slice(4)));
  tab.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const tabs = [...document.querySelectorAll('[role="tab"]')];
    const index = tabs.indexOf(tab);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? tabs.length - 1
          : (index + (event.key === "ArrowRight" ? 1 : tabs.length - 1)) %
            tabs.length;
    tabs[next].focus();
    tabs[next].click();
  });
});

function renderHistory() {
  let saved;
  try {
    saved = readHistory();
  } catch {
    saved = [];
  }
  $("history-count").textContent = saved.length;
  $("history-list").replaceChildren();
  if (!saved.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent = "Здесь появятся отчёты, которые вы сохраните вручную.";
    $("history-list").append(empty);
    return;
  }
  saved.forEach((report) => {
    const item = document.createElement("article");
    item.className = "history-item";
    const details = document.createElement("div");
    const title = document.createElement("h3");
    title.textContent = report.name;
    const meta = document.createElement("p");
    meta.textContent = `${prettyDate(report.start)} — ${prettyDate(report.end)} · ${report.rows.length} периодов · сохранён ${new Intl.DateTimeFormat("ru-RU", { dateStyle: "medium" }).format(new Date(report.savedAt))}`;
    details.append(title, meta);
    const actions = document.createElement("div");
    actions.className = "history-actions";
    const open = document.createElement("button");
    open.type = "button";
    open.textContent = "Открыть";
    open.addEventListener("click", () => reopenReport(report));
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "delete-report";
    remove.textContent = "Удалить";
    remove.setAttribute("aria-label", `Удалить отчёт «${report.name}»`);
    remove.addEventListener("click", () => {
      try {
        deleteReport(report.id);
        renderHistory();
        $("tab-history").focus();
        toast("Отчёт удалён с этого устройства.");
      } catch {
        toast("Не удалось удалить отчёт.");
      }
    });
    actions.append(open, remove);
    item.append(details, actions);
    $("history-list").append(item);
  });
}

function reopenReport(report) {
  clearCampaignContext();
  if (wordstatPendingToken === loadToken) $("wordstat-status").textContent = "Открыт сохранённый отчёт.";
  wordstatPendingToken = null;
  ++loadToken;
  rows = report.rows.map((row) => ({ date: row.date, value: row.value }));
  cadence = report.cadence;
  metadata = report.source || {};
  activeReportId = report.id;
  currentSourceLabel = `Сохранённый отчёт · ${report.name}`;
  $("cadence").value = cadence;
  setBusy(false);
  $("source-label").textContent = currentSourceLabel;
  $("start-date").value = report.start;
  $("end-date").value = report.end;
  setError();
  render();
  switchTab("analysis");
  $("tab-analysis").focus();
  const webApp = window.Telegram?.WebApp;
  const back = webApp?.initData ? webApp.BackButton : null;
  if (back?.show) {
    if (telegramBackHandler) back.offClick(telegramBackHandler);
    telegramBackHandler = () => switchTab("history");
    back.onClick(telegramBackHandler);
    back.show();
  }
  window.scrollTo({ top: 0, behavior: "smooth" });
}

$("save-open").addEventListener("click", () => {
  $("report-name").value = "";
  $("save-error").hidden = true;
  $("save-error").textContent = "";
  $("save-dialog").showModal();
  $("report-name").focus();
});
$("save-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (!rows.length || !currentResult || metadata.ephemeral === true) return;
  try {
    const saved = saveReport({
      ephemeral: metadata.ephemeral === true,
      name: $("report-name").value,
      rows,
      cadence,
      start: $("start-date").value,
      end: $("end-date").value,
      source: {
        title: metadata.title || metadata.source || "Загруженный CSV",
        source: metadata.source,
        sourceUrl: metadata.sourceUrl,
        description: metadata.description,
        unit: metadata.unit,
        excludedWeek: metadata.excludedWeek,
      },
    });
    $("save-dialog").close();
    activeReportId = saved.id;
    renderHistory();
    toast("Отчёт сохранён на этом устройстве.");
  } catch (error) {
    $("save-error").hidden = false;
    $("save-error").textContent =
      error.message || "Не удалось сохранить отчёт.";
  }
});
$("save-cancel").addEventListener("click", () => $("save-dialog").close());
$("result-jump").addEventListener("click", () =>
  $("report-summary")
    .closest(".insight-card")
    .scrollIntoView({ behavior: "smooth", block: "center" }),
);
$("copy-summary").addEventListener("click", async () => {
  const text = [$("result-kind").textContent, $("campaign-commentary").textContent, $("report-summary").textContent].filter(Boolean).join("\n");
  try {
    if (navigator.clipboard?.writeText)
      await navigator.clipboard.writeText(text);
    else throw new Error("Clipboard API недоступен");
    toast("Вывод скопирован.");
  } catch {
    const field = document.createElement("textarea");
    field.value = text;
    field.style.position = "fixed";
    field.style.opacity = "0";
    document.body.append(field);
    field.select();
    const copied = document.execCommand("copy");
    field.remove();
    toast(copied ? "Вывод скопирован." : "Не удалось скопировать вывод.");
  }
});

renderHistory();
if (!WORDSTAT_ENDPOINT) initWordstat();
if (document.readyState === "complete") initTelegram();
else window.addEventListener("load", initTelegram, { once: true });
