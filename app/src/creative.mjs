// Match by campaign, since a single press roundup may cover several unrelated ads.
const videoByCampaign = new Map([
  ["sber-185-2026", "9674187c09467a20883b1d2551a99e76"],
  ["archive-351436-2026-11-18", "6b9e769a0750b65c029c87e4298afe9a"],
  ["archive-351387-2026-11-16", "b75ef03816abe47912fed70e4e62173f"],
  ["archive-350760-2026-11-02", "7e9ba08902d0183ab0be361e2142d0cf"],
  ["archive-349445-2026-10-01", "1e911a0b94f277a3a079091c08564c85"],
  ["archive-86727-2026-09-01", "0c0005c79de9c8d8343605dea8f1c43f"],
  ["tbank-barsik-2026", "0c0005c79de9c8d8343605dea8f1c43f"],
  ["archive-79300-2025-10-20", "13cb73ba966b58e132c2d044771d1855"],
  ["archive-331545-2025-03-05", "d99bd5b15a4f716d51fa4580825d9816"],
  ["archive-87217-2026-08-01", "3f3355a4f654eb77c5d95d6bde4a6336"],
  ["archive-347384-2026-07-21", "fe7088ad2553a9bec322a8a8de5102af"],
  ["archive-60590-2023-05-15", "30ba52effb3505c3de8db3fb2ec0e1ac"],
]);

const youtubeByCampaign = new Map([
  ["archive-76669-2025-07-07", "7x7MXpve4DY"],
  ["archive-321881-2024-04-08", "-KJG-oihI4k"],
  ["archive-61627-2023-07-03", "FxVpKZUKdYg"],
  ["archive-310984-2023-03-01", "cDxi2Z3DBpg"],
  ["archive-52590-2022-02-03", "hZwgs-oRkrY"],
  ["archive-50687-2021-10-01", "eolEtFT3_vY"],
  ["archive-48071-2021-04-01", "ot8z1pNEzFc"],
  ["archive-292752-2021-04-01", "hjbvoBzhos0"],
  ["archive-45653-2020-10-15", "E13hSFlF_Jg"],
  ["archive-41884-2019-12-19", "0cTsbGFgFuM"],
  ["archive-34208-2018-11-01", "J7Z_jvFvfEs"],
  ["archive-32673-2018-08-01", "542_DWNiR4c"],
  ["archive-27612-2017-07-17", "B3tSVsjKeBg"],
]);

function publicationLink(raw) {
  if (typeof raw !== "string") return null;
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== "https:" || url.port || url.username || url.password) return null;
  const isSostav = ["sostav.ru", "www.sostav.ru"].includes(url.hostname)
    && /^\/(?:publication\/[\w-]+\.html|blogs\/\d+\/\d+)\/?$/.test(url.pathname);
  const isAdIndex = url.hostname === "adindex.ru"
    && /^\/(?:news\/[\w-]+|case)\/\d{4}\/\d{1,2}\/\d{1,2}\/\d+\.phtml$/.test(url.pathname);
  if (!isSostav && !isAdIndex) return null;
  return {kind: "article", url: url.origin + url.pathname,
    label: "Открыть публикацию о рекламе · " + (isSostav ? "Sostav" : "AdIndex")};
}

export function creativeExample(campaign) {
  if (campaign?.id === "sber-youth-card-2026") return {
    kind: "image", url: "https://adindex.ru/case/351592/img/123123213.jpg",
    label: "Посмотреть кадр кампании · AdIndex",
  };
  if (campaign?.id === "alfabank-entrepreneurs-2026") return {
    kind: "video", url: "https://vkvideo.ru/video_ext.php?oid=-226948064&id=456239900&hash=741daef7e92182bb",
    label: "Смотреть рекламный ролик · VK Видео",
  };
  const videoId = videoByCampaign.get(campaign?.id);
  if (videoId) return {kind: "video", url: "https://rutube.ru/video/" + videoId + "/", label: "Смотреть рекламный ролик · RUTUBE"};
  const youtubeId = youtubeByCampaign.get(campaign?.id);
  if (youtubeId) return {kind: "video", url: "https://www.youtube.com/watch?v=" + youtubeId, label: "Смотреть рекламный ролик · YouTube"};
  const candidates = [campaign?.launch, ...(campaign?.sources ?? []), ...(campaign?.events ?? [])];
  for (const candidate of candidates) {
    const publication = publicationLink(candidate?.url);
    if (publication) return publication;
  }
  return null;
}
