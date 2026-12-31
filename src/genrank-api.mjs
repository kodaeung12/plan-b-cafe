// Node-only client shared by both collectors. No credentials are sent to the static site.
import { setTimeout as wait } from 'node:timers/promises';

const api = 'https://www.genrank.com/api/v2';

function expect(condition, message) {
  if (!condition) throw new Error(message);
}

export function createGenRankReader(key, { fetcher = (url, options) => fetch(url, options), pause = wait } = {}) {
  expect(key, 'GENRANK_API_KEY 환경 변수가 필요합니다.');
  let notBefore = 0;
  let gap = 6_100;
  return async (route, params = {}, cost = 1) => {
    expect(/^\/(runs|regions|questions\/(?:[a-z0-9-]+\/)?results)$/.test(route),
      'GenRank API 경로가 올바르지 않습니다.');
    for (let attempt = 1; attempt <= 3; attempt++) {
      if (notBefore > Date.now()) await pause(notBefore - Date.now());
      const startedAt = Date.now();
      const url = `${api}${route}?${new URLSearchParams({ language: 'ko', ...params })}`;
      const response = await fetcher(url, {
        headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(30_000),
      }).catch(() => undefined);
      const limit = Number(response?.headers.get('X-RateLimit-Limit'));
      if (limit > 0) gap = Math.ceil(60_000 / limit) + 150;
      notBefore = startedAt + gap;
      if (!response || response.status >= 500) {
        if (attempt < 3) continue;
        throw new Error('GenRank API에 연결하지 못했습니다.');
      }
      if (response.status === 429 || response.headers.get('X-RateLimit-Remaining') === '0') {
        const reset = Number(response.headers.get('X-RateLimit-Reset')) * 1_000 || Date.now() + 60_000;
        const retryAfter = response.headers.get('Retry-After');
        const retry = Number.isFinite(Number(retryAfter)) ? Date.now() + Number(retryAfter) * 1_000 : Date.parse(retryAfter);
        notBefore = Math.max(notBefore, reset + 350, (retry || 0) + 350);
      }
      if (response.status === 429 && attempt < 3 && ['X-Quota-Remaining', 'X-Quota-Month-Remaining'].every(header => {
        const remaining = response.headers.get(header);
        return remaining === null || Number(remaining) >= cost;
      })) continue;
      expect(response.ok, `GenRank API 요청이 실패했습니다 (HTTP ${response.status}).`);
      expect(!response.headers.has('X-GenRank-Stale'), 'GenRank가 이전 캐시 응답을 반환했습니다.');
      const body = await response.text();
      expect(!body.includes(key), 'GenRank 응답에 인증 정보가 포함되어 저장을 중단합니다.');
      return JSON.parse(body);
    }
  };
}
