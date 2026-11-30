import { analyze, buildSummary, findHistoricalSignals } from "./analysis.mjs";
import { findGaps, parseCSV } from "./csv.mjs";
import { readHistory, saveReport, deleteReport } from "./history.mjs";
import { WORDSTAT_ENDPOINT } from "./wordstat-config.mjs";

const $ = (id) => document.getElementById(id);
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

function setError(message = "") {
  $("error").hidden = !message;
  $("error").textContent = message;
  if (message) clearReport();
}

function setBusy(busy) {
  $("example-btn").disabled = busy;
  $("csv-file").disabled = busy;
  $("cadence").disabled = busy;
  $("start-date").disabled = busy;
  $("end-date").disabled = busy;
  if ($("wordstat-phrase")) $("wordstat-phrase").disabled = busy;
  if ($("wordstat-load")) $("wordstat-load").disabled = busy;
  if (busy) $("source-label").textContent = "Загружается…";
  else if (!rows.length) $("source-label").textContent = "Источник не выбран";
}

async function initWordstat() {
  if (WORDSTAT_ENDPOINT) {
    if (window.Telegram?.WebApp?.initData) $("wordstat-panel").hidden = false;
    return;
  }
  if (location.protocol !== "http:" || location.hostname !== "127.0.0.1") return;
  try {
    const response = await fetch("/api/health", { headers: { Accept: "application/json" } });
    const payload = response.ok ? await response.json() : null;
    if (payload?.available === true) $("wordstat-panel").hidden = false;
  } catch {
    // Static hosting has no local proxy; keep the optional control hidden.
  }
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

function beginLoad() {
  const token = ++loadToken;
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

function endLoad(token) {
  if (token === loadToken) setBusy(false);
}

function render() {
  if (!rows.length) return;

  try {
    renderRadar();
    const start = $("start-date").value;
    const end = $("end-date").value;
    if (!start || !end)
      throw new Error("Выберите первый и последний период кампании.");
    const result = analyze(rows, start, end, 4);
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
    $("baseline").textContent = format(result.baseline);
    $("period-label").textContent = `${prettyDate(start)} — ${prettyDate(end)}`;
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
      end,
      summaryUnit,
    );
    $("copy-summary").disabled = false;
    $("save-open").disabled = metadata.ephemeral === true;
    $("save-note").textContent = metadata.ephemeral === true
      ? "Данные запроса доступны только в этой сессии и не сохраняются в историю."
      : "Ничего не сохранится без вашего действия";
    $("result-jump").hidden = false;
    drawChart(result, start, end);
  } catch (error) {
    setError(error.message);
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
  const dots = view
    .map(
      (row, index) => `
    <circle cx="${x(index)}" cy="${y(row.value)}" r="6" fill="${row.date >= start ? "var(--chart-actual)" : "var(--chart-past)"}" stroke="${row.date >= start ? "var(--chart-actual)" : "var(--chart-past)"}" stroke-width="12" stroke-opacity="0.01" tabindex="0" role="button" aria-label="${row.date}, ${format(row.value)}; ${row.date >= start ? "кампания" : "до кампании"}" data-date="${row.date}" data-value="${row.value}">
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
      `${point.dataset.date} · ${format(Number(point.dataset.value))} ${metadata.unit || "запросов"} · ${point.dataset.date >= start ? "кампания" : "до кампании"}`;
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
  render();
}

$("example-btn").addEventListener("click", async () => {
  const token = beginLoad();
  try {
    const [csvResponse, metadataResponse] = await Promise.all([
      fetch("./examples/public.csv"),
      fetch("./examples/public.json"),
    ]);
    if (token !== loadToken) return;
    if (!csvResponse.ok || !metadataResponse.ok)
      throw new Error("Не удалось загрузить публичный пример.");

    const [text, sourceMetadata] = await Promise.all([
      csvResponse.text(),
      metadataResponse.json(),
    ]);
    if (token !== loadToken) return;
    const selectedCadence =
      sourceMetadata.cadence === "monthly" ? "month" : "week";
    load(text, sourceMetadata, "Публичный пример", selectedCadence);
  } catch (error) {
    if (token === loadToken) setError(error.message);
  } finally {
    endLoad(token);
  }
});

$("csv-file").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  event.target.value = "";

  const token = beginLoad();
  try {
    const text = await file.text();
    if (token !== loadToken) return;
    load(text, {}, file.name, $("cadence").value);
  } catch (error) {
    if (token === loadToken) setError(error.message);
  } finally {
    endLoad(token);
  }
});

$("start-date").addEventListener("change", render);
$("end-date").addEventListener("change", render);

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
  const text = $("report-summary").textContent;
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
