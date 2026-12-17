const langs = ['English', 'Russian', 'Japanese', 'Polish'];
const json = (x, status = 200) => Response.json(x, { status });

async function generate(env, topic, language, level, count, transcript = '') {
  // Проверяем, что привязка AI настроена
  if (!env.AI) throw Error('AI binding not found. Add "ai": { "binding": "AI" } to wrangler.jsonc');

  const explainLang = language === 'Russian' ? 'English' : 'Russian';
  
  let promptContent = '';
  if (transcript) {
    promptContent = `Create ${count} language learning cards for ${language}, CEFR ${level}. Instructions and explanations in ${explainLang}. Use ONLY this user-provided transcript: "${transcript}"`;
  } else {
    promptContent = `Create ${count} language learning cards for ${language}, CEFR ${level}. Instructions and explanations in ${explainLang}. Topic: ${topic}. 
IMPORTANT: Create HIGH-QUALITY, AUTHENTIC-LOOKING examples from popular movies, anime, games, or everyday dialogue. 
Do NOT invent fake URLs. For the "source" field, write ONLY the name of the movie, game, or book (e.g., "Harry Potter", "Naruto", "Everyday Conversation"). 
Make sure the quotes sound natural and native.`;
  }

  const systemPrompt = `You are an expert language teacher. Return ONLY a valid JSON array of objects. 
Each object must have: quote, translation, instruction, options (array of 3 strings), correct (integer 0-2), explanation, word, meaning, source (string, name of source, NOT a URL), image (optional). 
Do not add any markdown, do not add comments. Just pure JSON array.`;

  // Используем мощную бесплатную модель Cloudflare
  const model = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
  
  const response = await env.AI.run(model, {
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user", content: promptContent + "\n\nReturn JSON array now:" }
    ],
    response_format: { type: "json_object" }
  });

  const raw = response.response || '';
  const cleaned = raw.replace(/```json|```/g, '').trim();
  
  let rows = [];
  try {
    // Модель может вернуть чистый массив [...] или объект {"cards": [...]}
    const startArr = cleaned.indexOf('[');
    const endArr = cleaned.lastIndexOf(']');
    if (startArr >= 0 && endArr > startArr) {
      rows = JSON.parse(cleaned.slice(startArr, endArr + 1));
    } else {
      const startObj = cleaned.indexOf('{');
      const endObj = cleaned.lastIndexOf('}');
      const parsed = JSON.parse(cleaned.slice(startObj, endObj + 1));
      rows = Array.isArray(parsed.cards) ? parsed.cards : (Array.isArray(parsed) ? parsed : []);
    }
  } catch (e) {
    throw Error('Failed to parse JSON from AI: ' + cleaned.slice(0, 200));
  }

  // Валидация (адаптирована: проверяем наличие строки source вместо URL)
  return rows
    .filter(x =>
      typeof x.quote === 'string' && x.quote.length <= 180 &&
      Array.isArray(x.options) && x.options.length === 3 &&
      Number.isInteger(x.correct) && x.correct >= 0 && x.correct < 3 &&
      (transcript ? transcript.includes(x.quote) : typeof x.source === 'string' && x.source.length > 0)
    )
    .slice(0, count)
    .map(x => ({
      ...x,
      language,
      level,
      topic,
      grounding: [], // Живой поиск больше не используется
      sourceStatus: transcript ? 'user transcript' : 'AI generated example'
    }));
}

async function archive(env, rows) {
  if (!env.LESSONS) return;
  const old = await env.LESSONS.get('v5-library', 'json') || [];
  const m = new Map([...old, ...rows].map(x => [x.language + '|' + x.quote, x]));
  await env.LESSONS.put('v5-library', JSON.stringify([...m.values()].slice(-3000)));
}

export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    try {
      if (u.pathname === '/api/library') {
        return json({ items: env.LESSONS ? await env.LESSONS.get('v5-library', 'json') || [] : [] });
      }
      
      if (u.pathname === '/api/topic' && req.method === 'POST') {
        if (!env.ACCESS_CODE || req.headers.get('x-access-code') !== env.ACCESS_CODE) {
          return json({ error: 'Enter your private access code' }, 403);
        }
        const b = await req.json();
        if (!langs.includes(b.language) || !['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].includes(b.level)) {
          return json({ error: 'Invalid language or level' }, 400);
        }
        
        const rows = await generate(
          env,
          String(b.topic || ' ').slice(0, 200),
          b.language,
          b.level,
          Math.min(20, Math.max(1, Number(b.count) || 20)),
          String(b.transcript || '').slice(0, 24000)
        );
        
        if (!b.transcript) await archive(env, rows);
        return json({ items: rows });
      }
      
      if (u.pathname.startsWith('/api/')) return json({ error: 'Not found' }, 404);
      return env.ASSETS.fetch(req);
    } catch (e) {
      return json({ error: e.message }, 502);
    }
  },
  
  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      if (!env.LESSONS) return;
      for (const language of langs) {
        const rows = await generate(env, 'Popular films, anime, games and everyday dialogue', language, 'B1', 20);
        await archive(env, rows);
      }
    })());
  }
};
