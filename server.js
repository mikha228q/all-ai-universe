require("dotenv").config();
const express = require("express");
const path = require("path");
const app = express();
app.use(express.json({ limit: "12mb" }));
app.use(express.static(path.join(__dirname, "public")));

const API = "https://openrouter.ai/api/v1";

app.get("/api/status", (_req, res) => {
  res.json({ connected: Boolean(process.env.OPENROUTER_API_KEY), provider: "OpenRouter" });
});

app.get("/api/models", async (_req, res) => {
  try {
    const r = await fetch(`${API}/models`);
    if (!r.ok) throw new Error(`Model catalog returned ${r.status}`);
    const data = await r.json();
    const models = (data.data || []).map(m => ({
      id: m.id,
      name: m.name || m.id,
      description: m.description || "",
      context: m.context_length || null,
      input: m.architecture?.input_modalities || [],
      output: m.architecture?.output_modalities || [],
      pricing: m.pricing || {},
      provider: (m.id.split("/")[0] || "other")
    }));
    res.set("Cache-Control", "public, max-age=300");
    res.json({ models });
  } catch (e) {
    res.status(502).json({ error: "Не удалось загрузить каталог моделей. Проверьте подключение к интернету.", detail: e.message });
  }
});

function safeMessages(messages) {
  if (!Array.isArray(messages) || !messages.length) throw new Error("Добавьте сообщение.");
  return messages.slice(-40).map(m => {
    if (!["user", "assistant", "system"].includes(m.role) || typeof m.content !== "string") {
      throw new Error("Некорректный формат сообщения.");
    }
    return { role: m.role, content: m.content.slice(0, 20000) };
  });
}

async function askModel(model, messages) {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error("Сервис пока не подключён: добавьте OPENROUTER_API_KEY в серверный файл .env.");
  const r = await fetch(`${API}/chat/completions`, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${key}`,
      "Content-Type": "application/json",
      "HTTP-Referer": process.env.APP_URL || "http://localhost:3000",
      "X-Title": process.env.APP_NAME || "ALL AI UNIVERSE"
    },
    body: JSON.stringify({ model, messages, temperature: 0.7 })
  });
  const raw = await r.text();
  let data;
  try { data = JSON.parse(raw); } catch { data = {}; }
  if (!r.ok) throw new Error(data.error?.message || `Провайдер вернул ошибку ${r.status}.`);
  const answer = data.choices?.[0]?.message?.content;
  if (typeof answer !== "string" || !answer.trim()) throw new Error("Модель вернула пустой ответ.");
  return { answer, model: data.model || model, usage: data.usage || null };
}

app.post("/api/chat", async (req, res) => {
  try {
    const model = String(req.body?.model || "");
    if (!model || model.length > 180 || !model.includes("/")) return res.status(400).json({ error: "Выберите модель из каталога." });
    const messages = safeMessages(req.body?.messages);
    const result = await askModel(model, messages);
    res.json(result);
  } catch (e) {
    res.status(400).json({ error: e.message || "Не удалось получить ответ." });
  }
});

app.post("/api/compare", async (req, res) => {
  try {
    const models = Array.isArray(req.body?.models) ? [...new Set(req.body.models)].slice(0, 4) : [];
    const messages = safeMessages(req.body?.messages);
    if (models.length < 2) return res.status(400).json({ error: "Для сравнения выберите минимум две модели." });
    const results = await Promise.all(models.map(async model => {
      try { return { model, ...(await askModel(model, messages)) }; }
      catch (e) { return { model, error: e.message }; }
    }));
    res.json({ results });
  } catch (e) {
    res.status(400).json({ error: e.message || "Ошибка сравнения." });
  }
});

app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`ALL AI UNIVERSE: http://localhost:${port}`));
