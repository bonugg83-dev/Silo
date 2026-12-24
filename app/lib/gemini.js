// 구글 Gemini API 호출. lib/claude.js 의 callClaude 와 같은 모양으로 받고 같은 모양으로 돌려준다
// (result, usage 는 Claude 이름으로 바꿔서, turn 은 다음 이어 묻기에 그대로 넘김).
// Gemini는 앞부분이 같으면 알아서 캐시해 싸게 읽는다(암묵적 캐시).

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/models';

export const isGemini = (model) => /^gemini-/.test(model || '');
/**
 * Gemini 키처럼 보이는지만 가볍게 본다 (키 모양은 구글이 바꾸므로 앞글자로 거르지 않음).
 * 띄어쓰기 없는 20자 이상, Claude·GPT 키(sk-)는 아님. 진짜 되는지는 verifyGeminiKey 로 구글에 물어봄
 */
export const isGeminiKey = (k) => /^[A-Za-z0-9._\-]{20,}$/.test(k || '') && !/^sk-/.test(k);

/**
 * 키가 실제로 되는지 구글에 물어봄 (모델 목록 한 줄만, 비용 없음).
 * @returns {Promise<{ok: boolean, reason?: string, offline?: boolean}>}
 */
export async function verifyGeminiKey(key) {
  let res;
  try {
    res = await fetch(`${ENDPOINT}?pageSize=1`, { headers: { 'x-goog-api-key': key } });
  } catch (e) {
    return { ok: false, offline: true, reason: `구글에 연결하지 못했어요: ${e?.message || e}` };
  }
  if (res.ok) return { ok: true };
  const j = await res.json().catch(() => ({}));
  return { ok: false, reason: j?.error?.message || `HTTP ${res.status}` };
}

/**
 * 무료 키인지 유료(결제 연결) 키인지. 구글이 알려 주는 API가 없어서, 유료 키만 되는 3.1 Pro에 한 글자를 물어본다.
 * 무료 키는 한도 0이라 바로 429(free_tier)로 막히고 (2026-12-01 시험), 유료 키는 답이 온다 (0.1원도 안 됨).
 * @returns {Promise<'free'|'paid'|'unknown'>}
 */
export async function geminiTierOf(key) {
  try {
    const res = await fetch(`${ENDPOINT}/gemini-3.1-pro-preview:generateContent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: '1' }] }], generationConfig: { maxOutputTokens: 1 } }),
      signal: AbortSignal.timeout(20000),
    });
    if (res.ok) return 'paid';
    return res.status === 429 && isFreeTierError(await res.text()) ? 'free' : 'unknown';
  } catch {
    return 'unknown';
  }
}
/** 구글 한도 오류 글에 무료 등급 한도라고 적혀 있는지 (generate_content_free_tier_requests, ...FreeTier) */
export const isFreeTierError = (text) => /free[_ -]?tier/i.test(text || '');

function parseDataUrl(dataUrl, ErrorClass) {
  const m = /^data:([^;,]+);base64,(.*)$/.exec(dataUrl);
  if (!m) throw new ErrorClass('이미지 형식을 읽을 수 없어요.');
  return { mimeType: m[1], data: m[2] };
}

/** 한 번 부를 때 기다리는 최대 시간. 3 Flash는 보통 쪽에 6~30초 (2026-12-01 무료 키 시험). 새 모델은 아직 재 보지 못해 넉넉히 */
export const geminiTimeoutMs = (model) => (/^gemini-3-flash/.test(model) ? 60000 : 120000);

/** 바깥 signal(사용자 멈춤)과 시간 제한을 합친 signal */
export function withTimeout(outer, ms) {
  const ctl = new AbortController();
  let timedOut = false;
  const onAbort = () => ctl.abort(outer.reason ?? new DOMException('Aborted', 'AbortError'));
  if (outer?.aborted) onAbort(); else outer?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => { timedOut = true; ctl.abort(new DOMException('Timeout', 'AbortError')); }, ms);
  return {
    signal: ctl.signal,
    timedOut: () => timedOut && !outer?.aborted,
    done: () => { clearTimeout(timer); outer?.removeEventListener('abort', onAbort); },
  };
}

export function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason ?? new DOMException('Aborted', 'AbortError')); return; }
    const t = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    function onAbort() { clearTimeout(t); reject(signal.reason ?? new DOMException('Aborted', 'AbortError')); }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** 구글 오류 본문에서 한도 정보: 하루 한도인지, 얼마 뒤 다시 되는지 */
export function quotaInfo(json) {
  const details = json?.error?.details || [];
  const perDay = details.some((d) => (d.violations || []).some((v) => /PerDay/i.test(v.quotaId || '')));
  const delay = details.find((d) => d.retryDelay)?.retryDelay;
  const retryAfterMs = delay ? Math.round(parseFloat(delay) * 1000) || 0 : 0;
  return { perDay, retryAfterMs };
}

/** Gemini 사용량 → Claude 사용량 이름 (비용 계산·기록을 같이 쓰려고). 생각 토큰은 출력 값으로 받음 */
export function usageFromGemini(u = {}) {
  const cached = u.cachedContentTokenCount || 0;
  return {
    input_tokens: Math.max(0, (u.promptTokenCount || 0) - cached),
    cache_read_input_tokens: cached,
    cache_creation_input_tokens: 0,
    output_tokens: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0),
  };
}

/**
 * @param {object} params  callClaude 와 같음: apiKey, model, effort, images|imageDataUrl, userText, signal, schema, system, bookBlock, prior
 * @param {typeof Error} ErrorClass  ClaudeError (status, retryable 를 받는 오류)
 */
export async function callGemini(params, ErrorClass) {
  const { apiKey, model, effort, imageDataUrl, userText, signal, schema, system, bookBlock = '', prior = null,
    onWait = null, timeoutMs = geminiTimeoutMs(model) } = params;
  const images = params.images || (imageDataUrl ? [imageDataUrl] : []);
  if (!apiKey) throw new ErrorClass('설정에서 Gemini 키를 넣어 주세요.');
  const userParts = [
    ...images.map((u) => ({ inlineData: parseDataUrl(u, ErrorClass) })),
    { text: userText },
  ];
  const contents = [];
  if (prior) contents.push({ role: 'user', parts: prior.user }, { role: 'model', parts: prior.assistant });
  contents.push({ role: 'user', parts: userParts });
  const body = {
    // 지침 + 책 정보는 늘 앞에 같은 글자로 → 다음 쪽부터 캐시로 싸게
    systemInstruction: { parts: [{ text: bookBlock ? `${system}\n\n${bookBlock}` : system }] },
    contents,
    generationConfig: {
      responseMimeType: 'application/json',
      responseJsonSchema: schema,
      maxOutputTokens: 32000,
      thinkingConfig: { thinkingLevel: ['high', 'xhigh', 'max'].includes(effort) ? 'high' : 'low' },
    },
  };
  const headers = { 'content-type': 'application/json', 'x-goog-api-key': apiKey };
  const url = `${ENDPOINT}/${encodeURIComponent(model)}:generateContent`;

  // 무료 키는 구글이 뒤로 미뤄 답이 한없이 늦거나(503·멈춤) 생각이 끝없이 길어질 때가 있다.
  // 그래서 한 번 부를 때 TIMEOUT_MS 까지만 기다리고, 바쁨·분당 한도는 한 번만 다시 보낸 뒤
  // 오류로 돌려서 2순위 AI로 넘기게 한다 (예전: 시간 제한 없이 4번까지 조용히 다시 시도 → 무한 대기처럼 보임)
  let res;
  const TRIES = 2;
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const t = withTimeout(signal, timeoutMs);
    try {
      res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: t.signal });
      // 본문을 다 받을 때까지가 한 번 부르기 (생각이 길면 본문이 늦게 옴)
      res = new Response(await res.arrayBuffer(), { status: res.status, headers: res.headers });
    } catch (e) {
      if (t.timedOut()) {
        // 구글이 요청 하나를 붙잡고 있는 경우가 많아, 새로 보내면 금방 되는 때가 많다 → 한 번은 바로 다시 보냄
        if (attempt < TRIES - 1) {
          onWait?.(`Gemini 답이 ${Math.round(timeoutMs / 1000)}초 넘게 없어 새로 보내는 중`);
          continue;
        }
        throw new ErrorClass(`Gemini가 ${Math.round(timeoutMs / 1000)}초 넘게 답하지 않아 끊었어요. 구글이 바쁘거나 이 키의 한도가 거의 찬 것 같아요(두 번 시도함).`, { status: 504, retryable: true });
      }
      if (e?.name === 'AbortError') throw e;
      if (attempt === TRIES - 1) throw new ErrorClass(`Gemini에 연결하지 못했어요: ${e?.message || e}`, { retryable: true });
      onWait?.('Gemini에 연결이 안 돼 2초 뒤 다시 보내는 중');
      await sleep(2000, signal);
      continue;
    } finally {
      t.done();
    }
    // 하루 한도는 기다려도 안 풀리므로 다시 시도하지 않음 (바로 다음 AI로 넘기게)
    if (res.status === 429 && quotaInfo(await res.clone().json().catch(() => ({}))).perDay) break;
    if ((res.status === 429 || res.status >= 500) && attempt < TRIES - 1) {
      const hint = res.status === 429 ? quotaInfo(await res.clone().json().catch(() => ({}))).retryAfterMs : 0;
      if (hint > 15000) break; // 오래 기다려야 하면 기다리지 않고 다음 AI로
      const wait = Math.max(2000, hint);
      onWait?.(`Gemini가 ${res.status === 429 ? '분당 한도에 걸려' : '바빠서'} ${Math.round(wait / 1000)}초 뒤 한 번 더 보내는 중`);
      await sleep(wait, signal);
      continue;
    }
    break;
  }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = json?.error?.message || `HTTP ${res.status}`;
    if (res.status === 400 && /API key not valid|API_KEY_INVALID/i.test(msg)) throw new ErrorClass('Gemini 키가 올바르지 않아요. 설정을 확인해 주세요.', { status: 401 });
    if (res.status === 403) throw new ErrorClass(`Gemini 키로 이 모델을 쓸 수 없어요: ${msg}`, { status: 403 });
    if (res.status === 429 && /quota|billing/i.test(msg)) throw new ErrorClass(`Gemini 사용 한도(결제)를 확인해 주세요: ${msg}`, { status: 429, ...quotaInfo(json) });
    throw new ErrorClass(`Gemini 오류(${res.status}): ${msg}`, { status: res.status, retryable: res.status >= 500 || res.status === 429 });
  }
  const cand = json.candidates?.[0];
  const reason = cand?.finishReason || json.promptFeedback?.blockReason;
  if (reason === 'MAX_TOKENS') throw new ErrorClass('응답이 너무 길어 잘렸어요. 다시 시도해 주세요.', { retryable: true });
  if (reason === 'RECITATION') throw new ErrorClass('구글이 책 글을 그대로 옮기는 답을 막았어요. 다시 시도하거나 Claude 모델로 교정해 주세요.', { retryable: true });
  if (reason && !['STOP', 'FINISH_REASON_UNSPECIFIED'].includes(reason)) {
    throw new ErrorClass(`Gemini가 이 쪽 처리를 멈췄어요(${reason}). 이 쪽은 Claude 모델로 교정하거나 직접 교정해 주세요.`);
  }
  const parts = cand?.content?.parts || [];
  const text = parts.filter((p) => typeof p.text === 'string' && !p.thought).map((p) => p.text).join('');
  let result;
  try {
    result = JSON.parse(text);
  } catch {
    throw new ErrorClass('응답 형식을 읽지 못했어요. 다시 시도해 주세요.', { retryable: true });
  }
  // 이어 묻기(2차 검증)에는 모델이 준 부분(생각 서명 포함)을 그대로 돌려줘야 함
  return { result, usage: usageFromGemini(json.usageMetadata), model: json.modelVersion || model, turn: { user: userParts, assistant: parts } };
}
