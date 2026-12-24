// OpenAI GPT 호출 (Responses API). lib/claude.js 의 callClaude 와 같은 모양으로 받고 같은 모양으로 돌려준다
// (result, usage 는 Claude 이름으로 바꿔서, turn 은 다음 이어 묻기에 그대로 넘김).
import { withTimeout, sleep } from './gemini.js';

const ENDPOINT = 'https://api.openai.com/v1';

export const isGpt = (model) => /^gpt-/.test(model || '');
/** OpenAI 키처럼 보이는지 (sk-proj-…, sk-svcacct-…, sk-…). Claude 키(sk-ant-)는 아님. 진짜 되는지는 verifyGptKey */
export const isGptKey = (k) => /^sk-(?!ant-)[A-Za-z0-9_-]{20,}$/.test(k || '');

/**
 * 키가 실제로 되는지 OpenAI에 물어봄 (모델 목록, 비용 없음).
 * @returns {Promise<{ok: boolean, reason?: string, offline?: boolean}>}
 */
export async function verifyGptKey(key) {
  let res;
  try {
    res = await fetch(`${ENDPOINT}/models`, { headers: { authorization: `Bearer ${key}` } });
  } catch (e) {
    return { ok: false, offline: true, reason: `OpenAI에 연결하지 못했어요: ${e?.message || e}` };
  }
  if (res.ok) return { ok: true };
  const j = await res.json().catch(() => ({}));
  const reason = j?.error?.message || `HTTP ${res.status}`;
  // 권한을 줄여 만든 키는 모델 목록만 못 볼 수 있음 (교정은 될 수 있으므로 받음)
  if (res.status === 403 && /scope|permission/i.test(reason)) return { ok: true };
  if (res.status === 429 || res.status >= 500) return { ok: false, offline: true, reason };
  return { ok: false, reason };
}

/** 한 번 부를 때 기다리는 최대 시간. 꼼꼼함 '높음'은 생각이 길어 Gemini보다 넉넉히 */
export const GPT_TIMEOUT_MS = 180000;

/** 크레딧·지출 한도: 기다려도 안 풀리는 것 (429로 오지만 분당 한도와 다름) */
const isBilling = (err) => /credit_balance_exhausted|insufficient_quota|(spend|usage)_limit_exceeded/.test(`${err?.code || ''} ${err?.type || ''}`);

/** OpenAI 사용량 → Claude 사용량 이름. input_tokens 에는 캐시에서 읽은 것과 캐시에 쓴 것이 들어 있어 뺀다. 생각 토큰은 output_tokens 에 이미 포함 */
export function usageFromGpt(u = {}) {
  const read = u.input_tokens_details?.cached_tokens || 0;
  const write = u.input_tokens_details?.cache_write_tokens || 0;
  return {
    input_tokens: Math.max(0, (u.input_tokens || 0) - read - write),
    cache_read_input_tokens: read,
    cache_creation_input_tokens: write,
    output_tokens: u.output_tokens || 0,
  };
}

/**
 * @param {object} params  callClaude 와 같음: apiKey, model, effort, images|imageDataUrl, userText, signal, schema, system, bookBlock, prior
 * @param {typeof Error} ErrorClass  ClaudeError (status, retryable 를 받는 오류)
 */
export async function callGpt(params, ErrorClass) {
  const { apiKey, model, effort, imageDataUrl, userText, signal, schema, system, bookBlock = '', prior = null,
    onWait = null, timeoutMs = GPT_TIMEOUT_MS } = params;
  const images = params.images || (imageDataUrl ? [imageDataUrl] : []);
  if (!apiKey) throw new ErrorClass('설정에서 GPT 키를 넣어 주세요.');
  // 쪽마다 같은 지침과 책 정보까지만 캐시 (그냥 두면 쪽 이미지까지 캐시에 써서 입력 값이 1.25배)
  const cached = (text) => ({ type: 'input_text', text, prompt_cache_breakpoint: { mode: 'explicit' } });
  const user = { role: 'user', content: [
    ...images.map((u) => ({ type: 'input_image', image_url: u, detail: 'auto' })),
    { type: 'input_text', text: userText },
  ] };
  const body = {
    model,
    store: false, // 책 이미지와 답을 OpenAI에 저장해 두지 않음
    prompt_cache_options: { mode: 'explicit' },
    input: [
      { role: 'developer', content: [cached(system), ...(bookBlock ? [cached(bookBlock)] : [])] },
      ...(prior ? [prior.user, ...prior.assistant] : []),
      user,
    ],
    reasoning: { effort: effort || 'high' },
    max_output_tokens: 32000,
    text: { format: { type: 'json_schema', name: 'silo_result', strict: true, schema } },
  };
  const headers = { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` };

  // 바쁨·분당 한도·늦은 답은 한 번만 다시 보낸 뒤 오류로 돌려 다음 AI로 넘긴다 (gemini.js 와 같은 방식)
  let res;
  let json;
  const TRIES = 2;
  for (let attempt = 0; attempt < TRIES; attempt++) {
    const last = attempt === TRIES - 1;
    const t = withTimeout(signal, timeoutMs);
    try {
      res = await fetch(`${ENDPOINT}/responses`, { method: 'POST', headers, body: JSON.stringify(body), signal: t.signal });
      const raw = await res.text(); // 본문을 다 받을 때까지가 한 번 부르기
      try { json = JSON.parse(raw); } catch { json = {}; }
    } catch (e) {
      if (t.timedOut()) {
        const sec = Math.round(timeoutMs / 1000);
        if (last) throw new ErrorClass(`GPT가 ${sec}초 넘게 답하지 않아 끊었어요(두 번 시도함).`, { status: 504, retryable: true });
        onWait?.(`GPT 답이 ${sec}초 넘게 없어 새로 보내는 중`);
        continue;
      }
      if (e?.name === 'AbortError') throw e;
      if (last) throw new ErrorClass(`GPT에 연결하지 못했어요: ${e?.message || e}`, { retryable: true });
      onWait?.('GPT에 연결이 안 돼 2초 뒤 다시 보내는 중');
      await sleep(2000, signal);
      continue;
    } finally {
      t.done();
    }
    if (last || isBilling(json.error) || !(res.status === 429 || res.status >= 500)) break;
    const hint = Number(res.headers.get('retry-after')) * 1000 || 0;
    if (hint > 15000) break; // 오래 기다려야 하면 다음 AI로
    const wait = Math.max(2000, hint);
    onWait?.(`GPT가 ${res.status === 429 ? '분당 한도에 걸려' : '바빠서'} ${Math.round(wait / 1000)}초 뒤 한 번 더 보내는 중`);
    await sleep(wait, signal);
  }
  if (!res.ok) {
    const msg = json.error?.message || `HTTP ${res.status}`;
    if (res.status === 401) throw new ErrorClass('GPT 키가 올바르지 않아요. 설정을 확인해 주세요.', { status: 401 });
    if (isBilling(json.error)) throw new ErrorClass(`OpenAI 크레딧이나 지출 한도를 확인해 주세요: ${msg}`, { status: 402 });
    if (res.status === 403 || res.status === 404) throw new ErrorClass(`GPT 키로 이 모델을 쓸 수 없어요: ${msg}`, { status: res.status });
    const retryAfterMs = Number(res.headers.get('retry-after')) * 1000 || 0;
    throw new ErrorClass(`GPT 오류(${res.status}): ${msg}`, { status: res.status, retryable: res.status >= 500 || res.status === 429, retryAfterMs });
  }
  if (json.status === 'incomplete') {
    if (json.incomplete_details?.reason === 'max_output_tokens') throw new ErrorClass('응답이 너무 길어 잘렸어요. 다시 시도해 주세요.', { retryable: true });
    throw new ErrorClass(`GPT가 이 쪽 처리를 멈췄어요(${json.incomplete_details?.reason || '까닭 모름'}). 이 쪽은 다른 AI로 교정하거나 직접 교정해 주세요.`);
  }
  if (json.status === 'failed') throw new ErrorClass(`GPT 오류: ${json.error?.message || '답을 만들지 못했어요.'}`, { status: 500, retryable: true });
  const output = json.output || [];
  const parts = output.filter((o) => o.type === 'message').flatMap((o) => o.content || []);
  if (parts.some((p) => p.type === 'refusal')) throw new ErrorClass('GPT가 이 쪽 처리를 거절했어요. 이 쪽은 다른 AI로 교정하거나 직접 교정해 주세요.');
  let result;
  try {
    result = JSON.parse(parts.filter((p) => p.type === 'output_text').map((p) => p.text).join(''));
  } catch {
    throw new ErrorClass('응답 형식을 읽지 못했어요. 다시 시도해 주세요.', { retryable: true });
  }
  // 이어 묻기(2차 검증)에는 모델이 준 항목(잠긴 생각 포함)을 그대로 돌려줘야 함 (store: false 라 서버에 남지 않음)
  return { result, usage: usageFromGpt(json.usage), model: json.model || model, turn: { user, assistant: output } };
}
