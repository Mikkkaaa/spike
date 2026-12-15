import { getCampaignNote } from "./demo-report.mjs";

export const campaignQuestions = [
  {id: "trend", label: "Как изменился спрос?"},
  {id: "sources", label: "Откуда эти данные?"},
  {id: "effect", label: "Как проверить эффект рекламы?"},
];

const number = new Intl.NumberFormat("ru-RU", {maximumFractionDigits: 2});
const date = new Intl.DateTimeFormat("ru-RU", {day: "numeric", month: "long", year: "numeric", timeZone: "UTC"});
const prettyDate = iso => date.format(new Date(iso + "T00:00:00Z"));
const httpsLink = (label, href) => {
  try { return new URL(href).protocol === "https:" ? [{label, href}] : []; }
  catch { return []; }
};

function trend({meta, result, cadence}) {
  if (meta.demo === true) return {
    text: "Фактическое изменение спроса неизвестно. На графике условные значения для демонстрации расчёта. Чтобы проверить эту кампанию, понадобится ряд запросов из Вордстата за периоды до и после запуска.",
  };
  const {baseline, actual, percent} = result;
  const change = percent === null ? "Процент рассчитать нельзя, поскольку до запуска база была нулевой."
    : percent === 0 ? "Среднее осталось на прежнем уровне."
    : `Среднее ${percent > 0 ? "выросло" : "снизилось"} на ${number.format(Math.abs(percent))}%.`;
  const periods = meta.excludedWeek
    ? "Сравниваем четыре полные недели до и четыре после старта. Неделя запуска пропущена."
    : "Сравниваем периоды до кампании с выбранным периодом на графике.";
  return {text: `По фразе «${meta.title}» среднее число запросов за ${cadence === "month" ? "месяц" : "неделю"} до запуска — ${number.format(baseline)}, за период сравнения — ${number.format(actual)}. ${change} ${periods}`};
}

function sources({campaign, meta}) {
  const {launch} = campaign;
  const launchText = `Старт ${prettyDate(launch.date)} указан в карточке кампании по материалу «${launch.source}».`;
  const links = httpsLink("Публикация о запуске ↗", launch.url);
  if (meta.demo === true) return {
    text: `${launchText} График подготовлен на условных значениях. В публикации нет ряда запросов, показанного на этом графике.`, links,
  };
  links.push(...httpsLink("Открыть Вордстат ↗", meta.sourceUrl || "https://wordstat.yandex.ru/"));
  if (meta.excludedWeek) links.push({label: "Недельные значения (JSON) ↗", href: "./examples/wordstat-three.json"});
  const details = meta.excludedWeek
    ? "Охват — все регионы и устройства. Девять недель, включая неделю старта, можно сверить в приложенном JSON."
    : meta.description || "На графике показаны значения за периоды, доступные в отчёте.";
  return {text: `${launchText} Поисковый ряд по фразе «${meta.title}» взят из Вордстата. ${details}`, links};
}

function effect({campaign, meta}) {
  const note = meta.note || getCampaignNote(campaign);
  if (meta.demo === true) return {text: `Для оценки эффекта пока нет измерений. ${note}`};
  return {text: `${note} Сравните динамику с похожим запросом или регионом, где кампанию не проводили. Один график не показывает, какую часть изменения вызвала реклама.`};
}

const answers = new Map([["trend", trend], ["sources", sources], ["effect", effect]]);

export function answerCampaignQuestion(id, context) {
  if (!context?.campaign?.id || context.meta?.campaignId !== context.campaign.id || !context.result) return null;
  const answer = answers.get(id);
  return answer ? {links: [], ...answer(context)} : null;
}
