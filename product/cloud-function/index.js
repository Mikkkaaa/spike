// Yandex Cloud Functions Node.js 22 CommonJS entry point.
exports.handler = async (event, context) => {
  try { return await (await import("./index.mjs")).handler(event, context); }
  catch { return { statusCode: 500, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, body: JSON.stringify({ error: "Пилот временно недоступен." }) }; }
};
