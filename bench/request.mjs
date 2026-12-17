const base = process.env.APPIUM_URL ?? 'http://127.0.0.1:4723';
export const key = 'element-6066-11e4-a52e-4f735466cecf';

export async function request(path, body, method = body ? 'POST' : 'GET') {
  const response = await fetch(base + path, {
    method,
    headers: {'content-type': 'application/json'},
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(150000),
  });
  const {value} = await response.json();
  if (!response.ok) throw Object.assign(new Error(value.message), {code: value.error});
  return value;
}
