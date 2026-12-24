import { expect, test, vi } from 'vitest';
import { handle, type Env } from '../../supabase/functions/ask/index';

const tables = [{ name: 'sales', columns: [{ name: 'region', type: 'string' }], measures: [] }];
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const plan = { visuals: [{ type: 'column' }], notDone: '' };

/** Stands for Supabase (who is asking, how many questions are left) and Groq. */
function env(over: { user?: number; left?: unknown; ai?: Response; key?: string } = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch = vi.fn(async (url: string | URL | Request, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    if (String(url).endsWith('/auth/v1/user')) return json(over.user ?? 200, { id: 'ann' });
    if (String(url).endsWith('/rest/v1/rpc/take_ai_question')) return json(200, 'left' in over ? over.left : 19);
    return over.ai ?? json(200, { choices: [{ message: { content: JSON.stringify(plan) } }] });
  });
  const value: Env = { supabaseUrl: 'https://p.supabase.co', aiKey: 'key' in over ? over.key : 'test-key', fetch };
  return { value, calls };
}
const ask = (body: unknown, auth: string | null = 'Bearer token', method = 'POST') => new Request('https://p.supabase.co/functions/v1/ask', {
  method,
  headers: { apikey: 'publishable', ...(auth ? { authorization: auth } : {}) },
  ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
});
const good = { question: 'sales by region', tables };

test('aSignedInPersonGetsAPlanAndSeesWhatIsLeft', async () => {
  const e = env();
  const res = await handle(ask(good), e.value);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ plan, left: 19 });
  const ai = e.calls.find((c) => c.url.includes('api.groq.com'))!;
  expect(new Headers(ai.init.headers).get('authorization')).toBe('Bearer test-key');
  expect(String(ai.init.body)).toContain('region');
  expect(res.headers.get('access-control-allow-origin')).toBe('*');
});

test('theAiIsHeldToTheExactShapeOfAnAnswer', async () => {
  const e = env();
  await handle(ask(good), e.value);
  const sent = JSON.parse(String(e.calls.find((c) => c.url.includes('api.groq.com'))!.init.body));
  expect(sent.response_format).toMatchObject({ type: 'json_schema', json_schema: { strict: true } });
  // Groq refuses a strict schema unless every object is closed and lists all its properties as required.
  let objects = 0;
  const check = (x: unknown): void => {
    if (typeof x !== 'object' || x === null) return;
    const s = x as { type?: unknown; properties?: object; required?: string[]; additionalProperties?: unknown };
    if (s.type === 'object') {
      objects++;
      expect(s.additionalProperties).toBe(false);
      expect(s.required).toEqual(Object.keys(s.properties!));
    }
    Object.values(x).forEach(check);
  };
  check(sent.response_format.json_schema.schema);
  expect(objects).toBe(3);
});

test('aRequestTooBigForTheAiSaysSo', async () => {
  const res = await handle(ask(good), env({ ai: json(413, {}) }).value);
  expect(res.status).toBe(413);
  expect((await res.json()).error).toContain('too many columns');
});

test('theKeyIsNeverInAReply', async () => {
  const e = env({ ai: json(401, { error: { message: 'Invalid API Key test-key' } }) });
  const res = await handle(ask(good), e.value);
  expect(res.status).toBe(502);
  expect(await res.text()).not.toContain('test-key');
});

test('thePreflightIsAnswered', async () => {
  const res = await handle(ask(null, null, 'OPTIONS'), env().value);
  expect(res.ok).toBe(true);
  expect(res.headers.get('access-control-allow-headers')).toContain('authorization');
});

test.each([
  ['nobody signed in', ask(good, null), {}, 401],
  ['a session that is not valid', ask(good), { user: 401 }, 401],
  ['an empty question', ask({ question: ' ', tables }), {}, 400],
  ['a very long question', ask({ question: 'x'.repeat(501), tables }), {}, 400],
  ['no columns', ask({ question: 'hi', tables: [] }), {}, 400],
  ['too many columns', ask({ question: 'hi', tables: [{ name: 't', columns: Array.from({ length: 151 }, (_, i) => ({ name: `c${i}`, type: 'string' })), measures: [] }] }), {}, 400],
  ['the day’s questions used up', ask(good), { left: -1 }, 429],
  ['no key set up', ask(good), { key: undefined }, 503],
])('refuses %s without calling the AI', async (_name, request, over, status) => {
  const e = env(over);
  const res = await handle(request, e.value);
  expect(res.status).toBe(status);
  expect((await res.json()).error).toBeTruthy();
  expect(e.calls.some((c) => c.url.includes('api.groq.com'))).toBe(false);
});

test('aBusyOrGarbledAiIsSaidPlainly', async () => {
  const busy = await handle(ask(good), env({ ai: json(429, {}) }).value);
  expect(busy.status).toBe(429);
  expect((await busy.json()).error).toContain('busy');
  const fenced = await handle(ask(good), env({ ai: json(200, { choices: [{ message: { content: '```json\n' + JSON.stringify(plan) + '\n```' } }] }) }).value);
  expect(await fenced.json()).toEqual({ plan, left: 19 });
  const garbled = await handle(ask(good), env({ ai: json(200, { choices: [{ message: { content: 'sorry' } }] }) }).value);
  expect(garbled.status).toBe(502);
});
